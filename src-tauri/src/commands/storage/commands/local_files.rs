use base64::{engine::general_purpose, Engine as _};
use marinara_core::AppError;
use rand::{rngs::SysRng, TryRng};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::ffi::OsString;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex, PoisonError};
use std::time::{Duration, Instant};
use tauri_plugin_dialog::DialogExt;

const SAVE_TOKEN_TTL: Duration = Duration::from_secs(15 * 60);
const MAX_PENDING_SAVE_TOKENS: usize = 64;

#[derive(Debug, Clone)]
struct PendingSaveTarget {
    target_path: PathBuf,
    expires_at: Instant,
    session_id: Option<String>,
}

static PENDING_SAVE_TARGETS: LazyLock<Mutex<HashMap<String, PendingSaveTarget>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDialogFilter {
    pub name: String,
    pub extensions: Vec<String>,
}

fn ensure_save_token(token: &str) -> Result<&str, AppError> {
    let trimmed = token.trim();
    if trimmed.is_empty()
        || !trimmed
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err(AppError::invalid_input("Save token is invalid"));
    }
    Ok(trimmed)
}

fn ensure_session_id(session_id: &str) -> Result<&str, AppError> {
    let trimmed = session_id.trim();
    if trimmed.is_empty()
        || !trimmed
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err(AppError::invalid_input("Save session id is invalid"));
    }
    Ok(trimmed)
}

fn reject_symlink_path(path: &Path, label: &str) -> Result<(), AppError> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => Err(AppError::invalid_input(format!(
            "{label} cannot be a symbolic link"
        ))),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(AppError::from(error)),
    }
}

fn issue_save_token(target_path: PathBuf) -> Result<String, AppError> {
    if target_path.file_name().is_none() {
        return Err(AppError::invalid_input(
            "Save path must include a file name",
        ));
    }
    reject_symlink_path(&target_path, "Save destination")?;
    let mut raw = [0u8; 32];
    SysRng
        .try_fill_bytes(&mut raw)
        .map_err(|_| AppError::new("io_error", "Failed to generate save token"))?;
    let token = general_purpose::URL_SAFE_NO_PAD.encode(raw);
    let now = Instant::now();
    let mut targets = PENDING_SAVE_TARGETS
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    targets.retain(|_, entry| entry.expires_at > now);
    if targets.len() >= MAX_PENDING_SAVE_TOKENS {
        if let Some(oldest_key) = targets
            .iter()
            .min_by_key(|(_, entry)| entry.expires_at)
            .map(|(key, _)| key.clone())
        {
            targets.remove(&oldest_key);
        }
    }
    targets.insert(
        token.clone(),
        PendingSaveTarget {
            target_path,
            expires_at: now + SAVE_TOKEN_TTL,
            session_id: None,
        },
    );
    Ok(token)
}

fn resolve_save_target_for_write(
    token: &str,
    session_id: &str,
    should_append: bool,
) -> Result<PathBuf, AppError> {
    let now = Instant::now();
    let mut targets = PENDING_SAVE_TARGETS
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    targets.retain(|_, entry| entry.expires_at > now);
    let entry = targets.get_mut(token).ok_or_else(|| {
        AppError::invalid_input("Save token is unknown, expired, or already used")
    })?;
    match &entry.session_id {
        None if !should_append => {
            entry.session_id = Some(session_id.to_string());
        }
        None => {
            return Err(AppError::invalid_input(
                "Cannot append before the save session has been started",
            ));
        }
        Some(existing) if existing == session_id => {}
        Some(_) => {
            return Err(AppError::invalid_input(
                "Save session id does not match the save token",
            ));
        }
    }
    Ok(entry.target_path.clone())
}

fn consume_save_token(token: &str, session_id: &str) -> Result<PathBuf, AppError> {
    let now = Instant::now();
    let mut targets = PENDING_SAVE_TARGETS
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    targets.retain(|_, entry| entry.expires_at > now);
    if let Some(entry) = targets.get(token) {
        if entry
            .session_id
            .as_deref()
            .is_some_and(|existing| existing != session_id)
        {
            return Err(AppError::invalid_input(
                "Save session id does not match the save token",
            ));
        }
    }
    targets
        .remove(token)
        .map(|entry| entry.target_path)
        .ok_or_else(|| AppError::invalid_input("Save token is unknown, expired, or already used"))
}

fn temp_save_path(path: &Path, session_id: &str) -> Result<PathBuf, AppError> {
    session_file_path(path, session_id, ".tmp")
}

fn session_file_path(path: &Path, session_id: &str, suffix: &str) -> Result<PathBuf, AppError> {
    let filename = path
        .file_name()
        .ok_or_else(|| AppError::invalid_input("Save path must include a file name"))?;
    let mut session_filename = OsString::from(".");
    session_filename.push(filename);
    session_filename.push(".");
    session_filename.push(session_id);
    session_filename.push(suffix);
    Ok(path.with_file_name(session_filename))
}

fn rollback_commit_failure(
    backup_path: &Path,
    target_path: &Path,
    commit_error: std::io::Error,
) -> AppError {
    match fs::rename(backup_path, target_path) {
        Ok(()) => AppError::from(commit_error),
        Err(rollback_error) => AppError::with_details(
            "io_error",
            format!(
                "Failed to commit saved file: {commit_error}; failed to restore previous file: {rollback_error}"
            ),
            json!({
                "commitError": commit_error.to_string(),
                "rollbackError": rollback_error.to_string(),
            }),
        ),
    }
}

fn backup_save_path(path: &Path, session_id: &str) -> Result<PathBuf, AppError> {
    session_file_path(path, session_id, ".backup")
}

fn commit_temp_save(
    temp_path: &Path,
    target_path: &Path,
    session_id: &str,
) -> Result<(), AppError> {
    commit_temp_save_with(temp_path, target_path, session_id, |from, to| {
        fs::rename(from, to)
    })
}

fn commit_temp_save_with(
    temp_path: &Path,
    target_path: &Path,
    session_id: &str,
    rename_temp_to_target: impl FnOnce(&Path, &Path) -> io::Result<()>,
) -> Result<(), AppError> {
    reject_symlink_path(target_path, "Save destination")?;
    reject_symlink_path(temp_path, "Temporary save file")?;
    if let Some(parent) = target_path.parent() {
        fs::create_dir_all(parent).map_err(AppError::from)?;
    }

    let backup_path = backup_save_path(target_path, session_id)?;
    reject_symlink_path(&backup_path, "Temporary backup file")?;
    if backup_path.exists() {
        let _ = fs::remove_file(&backup_path);
    }

    let had_target = target_path.exists();
    if had_target {
        fs::rename(target_path, &backup_path).map_err(AppError::from)?;
    }

    match rename_temp_to_target(temp_path, target_path) {
        Ok(()) => {
            if had_target {
                let _ = fs::remove_file(&backup_path);
            }
            Ok(())
        }
        Err(error) => {
            if had_target {
                return Err(rollback_commit_failure(&backup_path, target_path, error));
            }
            Err(AppError::from(error))
        }
    }
}

fn open_temp_file_for_chunk(temp_path: &Path, should_append: bool) -> Result<fs::File, AppError> {
    reject_symlink_path(temp_path, "Temporary save file")?;
    let mut options = OpenOptions::new();
    if should_append {
        options.write(true).append(true);
    } else {
        options.write(true).create_new(true);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    options.open(temp_path).map_err(AppError::from)
}

#[tauri::command]
pub async fn local_file_save_pick(
    app: tauri::AppHandle,
    title: Option<String>,
    default_path: Option<String>,
    filters: Option<Vec<SaveDialogFilter>>,
) -> Result<Value, AppError> {
    let mut dialog = app.dialog().file();
    if let Some(title) = title
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        dialog = dialog.set_title(title);
    }
    if let Some(default_path) = default_path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        dialog = dialog.set_file_name(default_path);
    }
    if let Some(filters) = filters {
        for filter in filters {
            let extensions: Vec<&str> = filter
                .extensions
                .iter()
                .map(|ext| ext.trim().trim_start_matches('.'))
                .filter(|ext| !ext.is_empty())
                .collect();
            if !extensions.is_empty() {
                dialog = dialog.add_filter(filter.name, &extensions);
            }
        }
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    dialog.save_file(move |file_path| {
        let _ = tx.send(file_path);
    });
    let Some(selected) = rx.await.ok().flatten() else {
        return Ok(json!({ "cancelled": true }));
    };
    let target_path = selected.into_path().map_err(|error| {
        AppError::invalid_input(format!("Selected save path is invalid: {error}"))
    })?;
    let filename = target_path
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_default();
    let save_token = issue_save_token(target_path)?;
    Ok(json!({
        "cancelled": false,
        "saveToken": save_token,
        "filename": filename,
    }))
}

#[tauri::command]
pub fn local_file_save(
    save_token: String,
    base64: String,
    session_id: String,
    append: Option<bool>,
    complete: Option<bool>,
) -> Result<Value, AppError> {
    let token = ensure_save_token(&save_token)?;
    let session_id = ensure_session_id(&session_id)?;
    let should_append = append.unwrap_or(false);
    let target_path = resolve_save_target_for_write(token, session_id, should_append)?;
    reject_symlink_path(&target_path, "Save destination")?;
    let temp_path = temp_save_path(&target_path, session_id)?;
    let bytes = general_purpose::STANDARD
        .decode(base64.trim())
        .map_err(|error| {
            AppError::invalid_input(format!("Saved file content is not valid base64: {error}"))
        })?;
    if let Some(parent) = temp_path.parent() {
        fs::create_dir_all(parent).map_err(AppError::from)?;
    }
    let mut file = open_temp_file_for_chunk(&temp_path, should_append)?;
    file.write_all(&bytes).map_err(AppError::from)?;
    file.flush().map_err(AppError::from)?;
    drop(file);
    if complete.unwrap_or(false) {
        commit_temp_save(&temp_path, &target_path, session_id)?;
        let _ = consume_save_token(token, session_id);
    }
    Ok(json!({ "saved": true }))
}

#[tauri::command]
pub fn local_file_save_cleanup(save_token: String, session_id: String) -> Result<Value, AppError> {
    let token = ensure_save_token(&save_token)?;
    let session_id = ensure_session_id(&session_id)?;
    let target_path = consume_save_token(token, session_id)?;
    let expected_temp_path = temp_save_path(&target_path, session_id)?;
    reject_symlink_path(&expected_temp_path, "Temporary save file")?;
    match fs::remove_file(&expected_temp_path) {
        Ok(()) => Ok(json!({ "cleaned": true })),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Ok(json!({ "cleaned": false }))
        }
        Err(error) => Err(AppError::from(error)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TempRoot(PathBuf);

    impl Drop for TempRoot {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn temp_root(label: &str) -> TempRoot {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after unix epoch")
            .as_nanos();
        let root = std::env::temp_dir().join(format!("de-koi-local-file-save-{label}-{nonce}"));
        fs::create_dir_all(&root).expect("temp root should be created");
        TempRoot(root)
    }

    #[test]
    fn chunked_save_commits_exact_bytes_on_final_chunk_and_consumes_token() {
        let root = temp_root("commit");
        let target = root.0.join("export.bin");
        let token = issue_save_token(target.clone()).expect("token should issue");

        local_file_save(
            token.clone(),
            general_purpose::STANDARD.encode(b"abc"),
            "session-1".to_string(),
            Some(false),
            Some(false),
        )
        .expect("first chunk should write to temp");
        assert!(
            !target.exists(),
            "destination should not exist before commit"
        );

        local_file_save(
            token.clone(),
            general_purpose::STANDARD.encode(b"def"),
            "session-1".to_string(),
            Some(true),
            Some(true),
        )
        .expect("final chunk should commit");

        assert_eq!(
            fs::read(&target).expect("target should be readable"),
            b"abcdef"
        );
        assert!(
            !temp_save_path(&target, "session-1")
                .expect("temp path should be valid")
                .exists(),
            "temp file should be renamed away"
        );

        let reuse_error = local_file_save(
            token,
            general_purpose::STANDARD.encode(b"again"),
            "session-1".to_string(),
            Some(false),
            Some(true),
        )
        .expect_err("completed save token must be single-use");
        assert_eq!(reuse_error.code, "invalid_input");
    }

    #[test]
    fn cleanup_removes_temp_without_touching_existing_destination() {
        let root = temp_root("cleanup");
        let target = root.0.join("export.bin");
        fs::write(&target, b"original").expect("original destination should be written");
        let token = issue_save_token(target.clone()).expect("token should issue");

        local_file_save(
            token.clone(),
            general_purpose::STANDARD.encode(b"partial"),
            "session-2".to_string(),
            Some(false),
            Some(false),
        )
        .expect("partial chunk should write to temp");

        local_file_save_cleanup(token, "session-2".to_string())
            .expect("cleanup should remove temp");

        assert_eq!(
            fs::read(&target).expect("target should be readable"),
            b"original"
        );
        assert!(
            !temp_save_path(&target, "session-2")
                .expect("temp path should be valid")
                .exists(),
            "temp file should be removed"
        );
    }

    #[test]
    fn rejects_unknown_save_token_and_mismatched_session() {
        let root = temp_root("mismatch");
        let target = root.0.join("export.bin");
        let token = issue_save_token(target.clone()).expect("token should issue");

        let unknown_err = local_file_save(
            "not-a-real-token".to_string(),
            general_purpose::STANDARD.encode(b"x"),
            "session-a".to_string(),
            Some(false),
            Some(true),
        )
        .expect_err("unknown token must fail");
        assert_eq!(unknown_err.code, "invalid_input");

        local_file_save(
            token.clone(),
            general_purpose::STANDARD.encode(b"abc"),
            "session-a".to_string(),
            Some(false),
            Some(false),
        )
        .expect("first chunk should succeed");

        let mismatch_err = local_file_save_cleanup(token.clone(), "session-b".to_string())
            .expect_err("mismatched session must be rejected");
        assert_eq!(mismatch_err.code, "invalid_input");

        local_file_save_cleanup(token, "session-a".to_string())
            .expect("matching session cleanup should succeed");
    }

    #[test]
    fn successful_commit_replaces_existing_destination() {
        let root = temp_root("replace");
        let target = root.0.join("export.bin");
        fs::write(&target, b"original").expect("original destination should be written");
        let token = issue_save_token(target.clone()).expect("token should issue");

        local_file_save(
            token,
            general_purpose::STANDARD.encode(b"replacement"),
            "session-3".to_string(),
            Some(false),
            Some(true),
        )
        .expect("complete save should replace existing destination");

        assert_eq!(
            fs::read(&target).expect("target should be readable"),
            b"replacement"
        );
        assert!(
            !backup_save_path(&target, "session-3")
                .expect("backup path should be valid")
                .exists(),
            "backup should be removed after a successful commit"
        );
    }

    #[test]
    fn rollback_restore_failure_is_reported() {
        let root = temp_root("rollback");
        let target = root.0.join("export.bin");
        let temp = temp_save_path(&target, "session-4").expect("temp path should be valid");
        fs::write(&target, b"original").expect("original destination should be written");
        fs::write(&temp, b"replacement").expect("temp destination should be written");

        let error =
            commit_temp_save_with(&temp, &target, "session-4", |_temp_path, target_path| {
                fs::create_dir(target_path)
                    .expect("target directory should block rollback restore");
                Err(io::Error::other("injected commit failure"))
            })
            .expect_err("rollback restore failure should be reported");

        assert_eq!(error.code, "io_error");
        assert!(
            error
                .message
                .contains("Failed to commit saved file: injected commit failure"),
            "commit failure should be preserved"
        );
        assert!(
            error.message.contains("failed to restore previous file"),
            "rollback restore failure should be reported"
        );
    }
}
