use marinara_core::{new_id, now_millis, AppError, AppResult};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex, PoisonError};
use std::time::UNIX_EPOCH;

const FOLDER_TOKEN_TTL_MS: u128 = 15 * 60 * 1000;

struct FolderTokenEntry {
    path: PathBuf,
    expires_at: u128,
}

static FOLDER_TOKENS: LazyLock<Mutex<HashMap<String, FolderTokenEntry>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub(super) fn parse_object(raw: &[u8]) -> AppResult<Value> {
    let text = std::str::from_utf8(raw)
        .map_err(|_| AppError::invalid_input("Invalid UTF-8 JSON payload"))?;
    parse_json_text(text)
}

pub(super) fn parse_json_text(raw: &str) -> AppResult<Value> {
    let trimmed = raw.trim_start_matches('\u{feff}');
    let parsed: Value = serde_json::from_str(trimmed)
        .map_err(|error| AppError::invalid_input(format!("Invalid JSON: {error}")))?;
    if parsed.is_object() {
        Ok(parsed)
    } else {
        Err(AppError::invalid_input("Expected a JSON object"))
    }
}

pub(super) fn file_stem(path: &Path) -> String {
    path.file_stem()
        .map(|stem| stem.to_string_lossy().to_string())
        .filter(|stem| !stem.trim().is_empty())
        .unwrap_or_else(|| "Imported".to_string())
}

pub(super) fn modified_at(path: &Path) -> Value {
    fs::metadata(path)
        .ok()
        .and_then(|meta| meta.modified().ok())
        .and_then(|modified| modified.duration_since(UNIX_EPOCH).ok())
        .map(|duration| Value::String(duration.as_millis().to_string()))
        .unwrap_or(Value::Null)
}

pub(super) fn home_dir() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .filter(|value| !value.is_empty())
        .or_else(|| std::env::var_os("HOME").filter(|value| !value.is_empty()))
        .map(PathBuf::from)
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_else(|| PathBuf::from("."))
}

fn allowed_import_roots() -> Option<Vec<PathBuf>> {
    let raw = std::env::var("IMPORT_ALLOWED_ROOTS").ok()?;
    let entries = raw
        .split(',')
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .collect::<Vec<_>>();
    if entries.is_empty() {
        return None;
    }
    let canonical = entries
        .into_iter()
        .filter_map(|entry| fs::canonicalize(entry).ok())
        .collect();
    Some(canonical)
}

fn is_home_contained(path: &Path) -> bool {
    fs::canonicalize(home_dir())
        .ok()
        .is_some_and(|home| path.starts_with(home))
}

fn issue_folder_token(path: PathBuf) -> String {
    let token = new_id();
    let now = now_millis();
    let mut store = FOLDER_TOKENS.lock().unwrap_or_else(PoisonError::into_inner);
    store.retain(|_, entry| entry.expires_at > now);
    store.insert(
        token.clone(),
        FolderTokenEntry {
            path,
            expires_at: now.saturating_add(FOLDER_TOKEN_TTL_MS),
        },
    );
    token
}

fn readable_child_folders(path: &Path) -> AppResult<Vec<String>> {
    let mut folders = Vec::new();
    for entry in fs::read_dir(path)? {
        let Ok(entry) = entry else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        if entry.path().is_dir() {
            folders.push(name);
        }
    }
    folders.sort_by_key(|name| name.to_ascii_lowercase());
    Ok(folders)
}

pub(super) fn resolve_import_folder(body: &Value) -> AppResult<PathBuf> {
    let folder_path = body
        .get("folderPath")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    let folder_token = body
        .get("folderToken")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    let allowed_roots = allowed_import_roots();

    if !folder_token.is_empty() {
        let now = now_millis();
        let token_path = {
            let mut store = FOLDER_TOKENS.lock().unwrap_or_else(PoisonError::into_inner);
            store.retain(|_, entry| entry.expires_at > now);
            store.get(folder_token).map(|entry| entry.path.clone())
        }
        .ok_or_else(|| AppError::invalid_input("Folder token is missing or expired"))?;

        if !folder_path.is_empty() {
            let requested = fs::canonicalize(folder_path)
                .map_err(|_| AppError::invalid_input("Folder token does not match folderPath"))?;
            if requested != token_path {
                return Err(AppError::invalid_input(
                    "Folder token does not match folderPath",
                ));
            }
        }
        if allowed_roots
            .as_ref()
            .is_some_and(|roots| !roots.iter().any(|root| token_path.starts_with(root)))
        {
            return Err(AppError::invalid_input(
                "folderPath is not allowed. Use the folder picker/browser or set IMPORT_ALLOWED_ROOTS.",
            ));
        }
        if !token_path.is_dir() {
            return Err(AppError::invalid_input("Not a directory"));
        }
        return Ok(token_path);
    }

    if folder_path.is_empty() {
        return Err(AppError::invalid_input(
            "folderPath or folderToken is required",
        ));
    }
    let canonical =
        fs::canonicalize(folder_path).map_err(|_| AppError::invalid_input("Not a directory"))?;
    if !canonical.is_dir() {
        return Err(AppError::invalid_input("Not a directory"));
    }
    if !allowed_roots
        .as_ref()
        .is_some_and(|roots| roots.iter().any(|root| canonical.starts_with(root)))
    {
        return Err(AppError::invalid_input(
            "folderPath is not allowed. Use the folder picker/browser or set IMPORT_ALLOWED_ROOTS.",
        ));
    }
    Ok(canonical)
}

pub(super) fn directory_listing(path: PathBuf, picker_selected: bool) -> AppResult<Value> {
    let requested = if path.as_os_str().is_empty() {
        home_dir()
    } else {
        path
    };
    let canonical = fs::canonicalize(&requested)?;
    if !canonical.is_dir() {
        return Err(AppError::invalid_input("Not a directory"));
    }

    let allowed_roots = allowed_import_roots();
    let allowed = allowed_roots
        .as_ref()
        .is_some_and(|roots| roots.iter().any(|root| canonical.starts_with(root)));
    if allowed_roots.is_some() && !allowed {
        return Ok(json!({
            "success": false,
            "error": "Access denied: path outside allowed import roots"
        }));
    }
    if !picker_selected && !is_home_contained(&canonical) && !allowed {
        return Ok(json!({
            "success": false,
            "error": "Access denied: path outside home directory"
        }));
    }

    let folders = readable_child_folders(&canonical)?;
    let token = issue_folder_token(canonical.clone());
    Ok(json!({
        "success": true,
        "path": canonical.to_string_lossy(),
        "folderToken": token,
        "folders": folders,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage_commands::shared::PROCESS_ENV_TEST_LOCK;
    use std::ffi::OsString;
    use std::time::SystemTime;

    struct ScopedEnv {
        saved: Vec<(&'static str, Option<OsString>)>,
    }

    impl ScopedEnv {
        fn apply(vars: &[(&'static str, Option<&Path>)]) -> Self {
            let saved = vars
                .iter()
                .map(|(name, value)| {
                    let previous = std::env::var_os(name);
                    match value {
                        Some(path) => std::env::set_var(name, path),
                        None => std::env::remove_var(name),
                    }
                    (*name, previous)
                })
                .collect();
            Self { saved }
        }
    }

    impl Drop for ScopedEnv {
        fn drop(&mut self) {
            for (name, previous) in self.saved.drain(..).rev() {
                match previous {
                    Some(value) => std::env::set_var(name, value),
                    None => std::env::remove_var(name),
                }
            }
        }
    }

    fn temp_dir(label: &str) -> PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "de-koi-import-access-{label}-{}-{nonce}",
            std::process::id()
        ));
        fs::create_dir_all(&path).expect("temp directory should be created");
        path
    }

    #[test]
    fn directory_listing_denies_unpicked_paths_outside_home_directory() {
        let _env_lock = PROCESS_ENV_TEST_LOCK.blocking_lock();
        let fake_home = temp_dir("home");
        let outside = temp_dir("outside");
        let _scoped_env = ScopedEnv::apply(&[
            ("USERPROFILE", Some(&fake_home)),
            ("HOME", Some(&fake_home)),
            ("IMPORT_ALLOWED_ROOTS", None),
        ]);

        let listing = directory_listing(outside.clone(), false)
            .expect("unpicked directory outside home should return structured denial");

        assert_eq!(listing.get("success"), Some(&Value::Bool(false)));
        assert_eq!(
            listing.get("error").and_then(Value::as_str),
            Some("Access denied: path outside home directory")
        );
        assert!(listing.get("folderToken").is_none());

        let _ = fs::remove_dir_all(fake_home);
        let _ = fs::remove_dir_all(outside);
    }

    #[test]
    fn directory_listing_authorizes_picker_selected_path_with_folder_token() {
        let _env_lock = PROCESS_ENV_TEST_LOCK.blocking_lock();
        let fake_home = temp_dir("picker-home");
        let picked = temp_dir("picker-outside");
        fs::create_dir_all(picked.join("Beta")).expect("child folder should be created");
        fs::create_dir_all(picked.join("alpha")).expect("child folder should be created");
        fs::create_dir_all(picked.join(".hidden")).expect("hidden folder should be created");
        let _scoped_env = ScopedEnv::apply(&[
            ("USERPROFILE", Some(&fake_home)),
            ("HOME", Some(&fake_home)),
            ("IMPORT_ALLOWED_ROOTS", None),
        ]);

        let listing = directory_listing(picked.clone(), true)
            .expect("picker-selected directory should be authorized");

        assert_eq!(listing.get("success"), Some(&Value::Bool(true)));
        let token = listing
            .get("folderToken")
            .and_then(Value::as_str)
            .expect("picker-selected directory should issue a folder token");
        assert!(!token.trim().is_empty());
        assert_eq!(listing.get("folders"), Some(&json!(["alpha", "Beta"])));

        let resolved = resolve_import_folder(&json!({ "folderToken": token }))
            .expect("issued folder token should resolve back to the picked folder");
        assert_eq!(
            resolved,
            fs::canonicalize(&picked).expect("picked folder should canonicalize")
        );

        let _ = fs::remove_dir_all(fake_home);
        let _ = fs::remove_dir_all(picked);
    }

    #[test]
    fn readable_child_folders_propagates_read_errors_on_missing_directories() {
        let missing = temp_dir("missing-parent").join("does-not-exist");
        let error = readable_child_folders(&missing)
            .expect_err("missing directory should propagate read_dir error");
        assert_eq!(error.code, "io_error");

        if let Some(parent) = missing.parent() {
            let _ = fs::remove_dir_all(parent);
        }
    }
}
