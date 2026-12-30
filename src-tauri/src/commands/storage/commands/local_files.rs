use base64::{engine::general_purpose, Engine as _};
use marinara_core::AppError;
use rand::{rngs::SysRng, TryRng};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri_plugin_dialog::{DialogExt, FilePath as DialogFilePath};
use tauri_plugin_fs::FsExt;

const SAVE_TOKEN_TTL: Duration = Duration::from_secs(15 * 60);
const MAX_PENDING_SAVE_TOKENS: usize = 64;
const CONTENT_URI_COPY_CHUNK_BYTES: usize = 64 * 1024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDialogFilter {
    pub name: String,
    pub extensions: Vec<String>,
}

#[derive(Clone, Debug)]
enum SaveTarget {
    Path(PathBuf),
    ContentUri { url: tauri::Url, temp_path: PathBuf },
}

#[derive(Clone, Debug)]
struct PendingSaveTarget {
    target: SaveTarget,
    session_id: Option<String>,
    expires_at: Instant,
}

static PENDING_SAVE_TARGETS: LazyLock<Mutex<HashMap<String, PendingSaveTarget>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn generate_random_token() -> Result<String, AppError> {
    let mut bytes = [0u8; 32];
    SysRng
        .try_fill_bytes(&mut bytes)
        .map_err(|_| AppError::new("save_token_error", "Failed to generate save token"))?;
    Ok(general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}

fn lock_pending_targets(
) -> Result<std::sync::MutexGuard<'static, HashMap<String, PendingSaveTarget>>, AppError> {
    PENDING_SAVE_TARGETS
        .lock()
        .map_err(|_| AppError::new("lock_error", "Pending save targets lock poisoned"))
}

fn prune_expired_tokens(targets: &mut HashMap<String, PendingSaveTarget>, now: Instant) {
    targets.retain(|_, entry| entry.expires_at > now);
}

fn issue_save_token(target: SaveTarget) -> Result<String, AppError> {
    let now = Instant::now();
    let token = generate_random_token()?;
    let mut targets = lock_pending_targets()?;
    prune_expired_tokens(&mut targets, now);
    while targets.len() >= MAX_PENDING_SAVE_TOKENS {
        let Some(oldest_key) = targets
            .iter()
            .min_by_key(|(_, entry)| entry.expires_at)
            .map(|(key, _)| key.clone())
        else {
            break;
        };
        targets.remove(&oldest_key);
    }
    targets.insert(
        token.clone(),
        PendingSaveTarget {
            target,
            session_id: None,
            expires_at: now + SAVE_TOKEN_TTL,
        },
    );
    Ok(token)
}

fn validate_identifier<'a>(value: &'a str, error_message: &str) -> Result<&'a str, AppError> {
    let valid = !value.is_empty()
        && value
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_'));
    if valid {
        Ok(value)
    } else {
        Err(AppError::invalid_input(error_message))
    }
}

fn resolve_save_target(
    save_token: &str,
    session_id: &str,
    should_append: bool,
) -> Result<SaveTarget, AppError> {
    let now = Instant::now();
    let mut targets = lock_pending_targets()?;
    prune_expired_tokens(&mut targets, now);
    let entry = targets.get_mut(save_token).ok_or_else(|| {
        AppError::invalid_input("Save token is unknown, expired, or already used")
    })?;
    match entry.session_id.as_deref() {
        None if !should_append => {
            entry.session_id = Some(session_id.to_string());
        }
        None => {
            return Err(AppError::invalid_input(
                "Cannot append before the save session has been started",
            ));
        }
        Some(bound) if bound != session_id => {
            return Err(AppError::invalid_input(
                "Save session id does not match the save token",
            ));
        }
        Some(_) => {}
    }
    Ok(entry.target.clone())
}

fn consume_save_token(save_token: &str, session_id: &str) -> Result<SaveTarget, AppError> {
    let now = Instant::now();
    let mut targets = lock_pending_targets()?;
    prune_expired_tokens(&mut targets, now);
    let mismatched = targets
        .get(save_token)
        .ok_or_else(|| AppError::invalid_input("Save token is unknown, expired, or already used"))?
        .session_id
        .as_deref()
        .is_some_and(|bound| bound != session_id);
    if mismatched {
        return Err(AppError::invalid_input(
            "Save session id does not match the save token",
        ));
    }
    let removed = targets.remove(save_token).ok_or_else(|| {
        AppError::invalid_input("Save token is unknown, expired, or already used")
    })?;
    Ok(removed.target)
}

fn reject_symlink(path: &Path, label: &str) -> Result<(), AppError> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => Err(AppError::invalid_input(format!(
            "{label} cannot be a symbolic link"
        ))),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(AppError::from(error)),
    }
}

fn sibling_file_path(target: &Path, suffix: &str) -> Result<PathBuf, AppError> {
    let parent = target
        .parent()
        .ok_or_else(|| AppError::invalid_input("Save target is missing a parent directory"))?;
    let filename = target
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .ok_or_else(|| AppError::invalid_input("Save target is missing a file name"))?;
    Ok(parent.join(format!(".{filename}.{suffix}")))
}

fn temp_path_for_target(target: &SaveTarget, session_id: &str) -> Result<PathBuf, AppError> {
    match target {
        SaveTarget::Path(path) => sibling_file_path(path, &format!("{session_id}.tmp")),
        SaveTarget::ContentUri { temp_path, .. } => Ok(temp_path.clone()),
    }
}

fn open_temp_file_for_write(path: &Path, should_append: bool) -> Result<File, AppError> {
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
    options.open(path).map_err(AppError::from)
}

fn open_temp_file_for_read(path: &Path) -> Result<File, AppError> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    options.open(path).map_err(AppError::from)
}

fn commit_temp_file(
    temp_path: &Path,
    target_path: &Path,
    session_id: &str,
) -> Result<(), AppError> {
    commit_temp_file_with_rename(temp_path, target_path, session_id, |from, to| {
        fs::rename(from, to)
    })
}

fn commit_temp_file_with_rename<F>(
    temp_path: &Path,
    target_path: &Path,
    session_id: &str,
    mut rename: F,
) -> Result<(), AppError>
where
    F: FnMut(&Path, &Path) -> std::io::Result<()>,
{
    let backup_path = sibling_file_path(target_path, &format!("{session_id}.backup"))?;
    reject_symlink(target_path, "Target save path")?;
    reject_symlink(temp_path, "Temporary save file")?;
    reject_symlink(&backup_path, "Backup save file")?;

    let target_exists = match fs::symlink_metadata(target_path) {
        Ok(_) => true,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(error) => return Err(AppError::from(error)),
    };

    if target_exists {
        rename(target_path, &backup_path).map_err(AppError::from)?;
    }

    match rename(temp_path, target_path) {
        Ok(()) => {
            if target_exists {
                let _ = fs::remove_file(&backup_path);
            }
            Ok(())
        }
        Err(commit_error) => {
            if target_exists {
                if let Err(rollback_error) = rename(&backup_path, target_path) {
                    return Err(AppError::with_details(
                        "io_error",
                        format!(
                            "Failed to commit saved file: {commit_error}; failed to restore previous file: {rollback_error}"
                        ),
                        json!({
                            "commitError": commit_error.to_string(),
                            "rollbackError": rollback_error.to_string(),
                        }),
                    ));
                }
            }
            Err(AppError::from(commit_error))
        }
    }
}

fn commit_content_uri(
    app: &tauri::AppHandle,
    url: &tauri::Url,
    temp_path: &Path,
) -> Result<(), AppError> {
    reject_symlink(temp_path, "Temporary save file")?;
    {
        let mut source = open_temp_file_for_read(temp_path)?;
        let mut options = tauri_plugin_fs::OpenOptions::new();
        options.write(true).truncate(true);
        let mut dest = app
            .fs()
            .open(tauri_plugin_fs::FilePath::Url(url.clone()), options)
            .map_err(|error| {
                AppError::new(
                    "io_error",
                    format!("Failed to open destination file for writing: {error}"),
                )
            })?;
        let mut buffer = [0u8; CONTENT_URI_COPY_CHUNK_BYTES];
        loop {
            let bytes_read = source.read(&mut buffer).map_err(AppError::from)?;
            if bytes_read == 0 {
                break;
            }
            dest.write_all(&buffer[..bytes_read])
                .map_err(AppError::from)?;
        }
        dest.flush().map_err(AppError::from)?;
    }
    let _ = fs::remove_file(temp_path);
    Ok(())
}

fn content_uri_filename(url: &tauri::Url, default_path: Option<&str>) -> String {
    url.path_segments()
        .and_then(|segments| segments.rev().find(|segment| !segment.is_empty()))
        .map(ToOwned::to_owned)
        .or_else(|| {
            default_path
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(ToOwned::to_owned)
        })
        .unwrap_or_default()
}

fn local_file_save_inner<F>(
    save_token: &str,
    base64: &str,
    session_id: &str,
    append: Option<bool>,
    complete: Option<bool>,
    commit_uri: F,
) -> Result<Value, AppError>
where
    F: FnOnce(&tauri::Url, &Path) -> Result<(), AppError>,
{
    let save_token = validate_identifier(save_token, "Save token is invalid")?;
    let session_id = validate_identifier(session_id, "Save session id is invalid")?;
    let should_append = append.unwrap_or(false);
    let should_complete = complete.unwrap_or(false);
    let target = resolve_save_target(save_token, session_id, should_append)?;

    if let SaveTarget::Path(ref path) = target {
        reject_symlink(path, "Target save path")?;
    }
    let temp_path = temp_path_for_target(&target, session_id)?;
    reject_symlink(&temp_path, "Temporary save file")?;

    let bytes = general_purpose::STANDARD
        .decode(base64.trim())
        .map_err(|error| {
            AppError::invalid_input(format!("Saved file content is not valid base64: {error}"))
        })?;

    if let Some(parent) = temp_path.parent() {
        fs::create_dir_all(parent).map_err(AppError::from)?;
    }
    {
        let mut file = open_temp_file_for_write(&temp_path, should_append)?;
        file.write_all(&bytes).map_err(AppError::from)?;
        file.flush().map_err(AppError::from)?;
    }

    if should_complete {
        match &target {
            SaveTarget::Path(target_path) => {
                commit_temp_file(&temp_path, target_path, session_id)?;
            }
            SaveTarget::ContentUri { url, temp_path } => {
                commit_uri(url, temp_path)?;
            }
        }
        consume_save_token(save_token, session_id)?;
    }

    Ok(json!({ "saved": true }))
}

#[tauri::command]
pub async fn local_file_save_pick(
    app: tauri::AppHandle,
    title: Option<String>,
    default_path: Option<String>,
    filters: Option<Vec<SaveDialogFilter>>,
) -> Result<Value, AppError> {
    let mut dialog = app.dialog().file();
    if let Some(title) = title.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
        dialog = dialog.set_title(title);
    }
    if let Some(default_name) = default_path
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
    {
        dialog = dialog.set_file_name(default_name);
    }
    if let Some(filters) = filters {
        for filter in filters {
            let extensions = filter
                .extensions
                .iter()
                .map(|ext| ext.trim().trim_start_matches('.'))
                .filter(|ext| !ext.is_empty())
                .collect::<Vec<_>>();
            if !extensions.is_empty() {
                dialog = dialog.add_filter(filter.name.trim(), &extensions);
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

    let (target, filename) = match selected {
        DialogFilePath::Url(url) if url.scheme() == "content" => {
            let filename = content_uri_filename(&url, default_path.as_deref());
            let nonce = generate_random_token()?;
            let temp_path = std::env::temp_dir().join(format!("de-koi-save-{nonce}.tmp"));
            (SaveTarget::ContentUri { url, temp_path }, filename)
        }
        other => {
            let path = other.into_path().map_err(|error| {
                AppError::invalid_input(format!("Selected save path is invalid: {error}"))
            })?;
            reject_symlink(&path, "Selected save path")?;
            let filename = path
                .file_name()
                .and_then(|name| name.to_str())
                .filter(|name| !name.is_empty())
                .ok_or_else(|| {
                    AppError::invalid_input("Selected save path is missing a file name")
                })?
                .to_string();
            (SaveTarget::Path(path), filename)
        }
    };

    let save_token = issue_save_token(target)?;
    Ok(json!({
        "cancelled": false,
        "saveToken": save_token,
        "filename": filename,
    }))
}

#[tauri::command]
pub fn local_file_save(
    app: tauri::AppHandle,
    save_token: String,
    base64: String,
    session_id: String,
    append: Option<bool>,
    complete: Option<bool>,
) -> Result<Value, AppError> {
    local_file_save_inner(
        &save_token,
        &base64,
        &session_id,
        append,
        complete,
        |url, temp_path| commit_content_uri(&app, url, temp_path),
    )
}

#[tauri::command]
pub fn local_file_save_cleanup(save_token: String, session_id: String) -> Result<Value, AppError> {
    let save_token = validate_identifier(&save_token, "Save token is invalid")?;
    let session_id = validate_identifier(&session_id, "Save session id is invalid")?;
    let target = consume_save_token(save_token, session_id)?;
    let temp_path = temp_path_for_target(&target, session_id)?;
    reject_symlink(&temp_path, "Temporary save file")?;
    match fs::remove_file(&temp_path) {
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
    use std::io::ErrorKind;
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
            .expect("system clock should be after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "de-koi-local-files-{label}-{}-{nonce}",
            std::process::id()
        ));
        fs::create_dir_all(&path).expect("temp directory should be created");
        TempRoot(path)
    }

    fn save_path_chunk(
        save_token: &str,
        bytes: &[u8],
        session_id: &str,
        append: Option<bool>,
        complete: Option<bool>,
    ) -> Result<Value, AppError> {
        let encoded = general_purpose::STANDARD.encode(bytes);
        local_file_save_inner(
            save_token,
            &encoded,
            session_id,
            append,
            complete,
            |_, _| unreachable!("path save test should not commit a content URI"),
        )
    }

    #[test]
    fn chunked_save_writes_temp_commits_exact_bytes_and_rejects_reuse() {
        let root = temp_root("chunked-commit");
        let target = root.0.join("export.json");
        let token = issue_save_token(SaveTarget::Path(target.clone())).expect("token issued");
        let session = "session-1";
        let temp = sibling_file_path(&target, "session-1.tmp").expect("temp path");

        let first = save_path_chunk(&token, b"hello ", session, Some(false), Some(false))
            .expect("first chunk succeeds");
        assert_eq!(first, json!({ "saved": true }));
        assert!(temp.exists(), "temp file should exist before completion");
        assert!(
            !target.exists(),
            "target should not exist before completion"
        );

        let second = save_path_chunk(&token, b"world!", session, Some(true), Some(true))
            .expect("final chunk succeeds");
        assert_eq!(second, json!({ "saved": true }));
        assert!(!temp.exists(), "temp file should be removed after commit");
        assert_eq!(
            fs::read(&target).expect("target should be readable"),
            b"hello world!"
        );

        let reuse = save_path_chunk(&token, b"again", session, Some(false), Some(true))
            .expect_err("reusing consumed token must fail");
        assert_eq!(reuse.code, "invalid_input");
    }

    #[test]
    fn cleanup_removes_temp_without_touching_existing_destination() {
        let root = temp_root("cleanup");
        let target = root.0.join("existing.txt");
        fs::write(&target, b"original-contents").expect("existing target written");
        let token = issue_save_token(SaveTarget::Path(target.clone())).expect("token issued");
        let session = "session-clean";
        let temp = sibling_file_path(&target, "session-clean.tmp").expect("temp path");

        save_path_chunk(&token, b"partial-new", session, Some(false), Some(false))
            .expect("partial chunk succeeds");
        assert!(temp.exists());

        let cleaned =
            local_file_save_cleanup(token.clone(), session.to_string()).expect("cleanup succeeds");
        assert_eq!(cleaned, json!({ "cleaned": true }));
        assert!(!temp.exists(), "temp file should be deleted by cleanup");
        assert_eq!(
            fs::read(&target).expect("existing destination should remain intact"),
            b"original-contents"
        );
    }

    #[test]
    fn rejects_unknown_token_and_mismatched_session_id() {
        let unknown = save_path_chunk(
            "unknown-token-value",
            b"data",
            "session-a",
            Some(false),
            Some(true),
        )
        .expect_err("unknown token should be rejected");
        assert_eq!(unknown.code, "invalid_input");

        let root = temp_root("mismatched-session");
        let target = root.0.join("file.bin");
        let token = issue_save_token(SaveTarget::Path(target.clone())).expect("token issued");

        save_path_chunk(&token, b"chunk1", "session-a", Some(false), Some(false))
            .expect("first chunk binds session-a");

        let mismatch = save_path_chunk(&token, b"chunk2", "session-b", Some(true), Some(true))
            .expect_err("mismatched session id must fail");
        assert_eq!(mismatch.code, "invalid_input");
        assert!(mismatch.message.contains("does not match"));

        let mismatch_cleanup = local_file_save_cleanup(token.clone(), "session-b".to_string())
            .expect_err("cleanup with mismatched session id must fail");
        assert_eq!(mismatch_cleanup.code, "invalid_input");

        let cleanup_ok =
            local_file_save_cleanup(token, "session-a".to_string()).expect("valid cleanup works");
        assert_eq!(cleanup_ok, json!({ "cleaned": true }));
    }

    #[test]
    fn commit_replaces_existing_destination_and_removes_backup() {
        let root = temp_root("replace-existing");
        let target = root.0.join("profile.zip");
        fs::write(&target, b"old-profile").expect("existing destination written");
        let token = issue_save_token(SaveTarget::Path(target.clone())).expect("token issued");
        let session = "session-replace";
        let backup = sibling_file_path(&target, "session-replace.backup").expect("backup path");

        save_path_chunk(&token, b"new-profile", session, Some(false), Some(true))
            .expect("commit replaces existing file");

        assert_eq!(
            fs::read(&target).expect("replaced target readable"),
            b"new-profile"
        );
        assert!(!backup.exists(), "backup file must be deleted on success");
    }

    #[test]
    fn rollback_restore_failure_reports_both_commit_and_rollback_errors() {
        let root = temp_root("rollback-failure");
        let target = root.0.join("important.json");
        let session = "session-rollback";
        let temp = sibling_file_path(&target, "session-rollback.tmp").expect("temp path");
        fs::write(&target, b"previous-version").expect("existing target written");
        fs::write(&temp, b"next-version").expect("temp file written");

        let mut step = 0usize;
        let error = commit_temp_file_with_rename(&temp, &target, session, |from, to| {
            step += 1;
            match step {
                1 => fs::rename(from, to),
                2 => Err(std::io::Error::new(
                    ErrorKind::PermissionDenied,
                    "simulated commit failure",
                )),
                3 => Err(std::io::Error::new(
                    ErrorKind::PermissionDenied,
                    "simulated rollback failure",
                )),
                _ => unreachable!("unexpected extra rename step"),
            }
        })
        .expect_err("commit + rollback failure must return error");

        assert_eq!(error.code, "io_error");
        assert!(error.message.contains("simulated commit failure"));
        assert!(error.message.contains("simulated rollback failure"));
        let details = error.details.expect("error details should be present");
        assert!(details["commitError"]
            .as_str()
            .is_some_and(|msg| msg.contains("simulated commit failure")));
        assert!(details["rollbackError"]
            .as_str()
            .is_some_and(|msg| msg.contains("simulated rollback failure")));
    }
}
