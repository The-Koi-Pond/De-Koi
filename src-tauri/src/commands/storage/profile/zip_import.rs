use super::assets::{
    normalize_profile_path, preview_profile_zip_assets, restore_profile_zip_assets,
};
use super::legacy::{
    import_legacy_profile_tables_with_progress, legacy_array_profile_tables,
    preview_legacy_profile_tables,
};
use super::{
    attach_profile_warnings, finish_profile_import_assets,
    import_profile_collections_with_restored_assets_with_progress,
    preview_profile_collections_with_restored_assets, profile_format_error,
    validate_native_profile_import, with_profile_import_metadata, ProfileImportProgress,
    ProfileImportSourceFormat,
};
use crate::state::AppState;
use marinara_core::{AppError, AppResult};
use serde_json::{Map, Value};
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::Path;

const MAX_PROFILE_JSON_BYTES: u64 = 1024 * 1024 * 1024;
const PROFILE_JSON_FILENAME: &str = "marinara-profile.json";

fn open_profile_zip(path: &Path) -> AppResult<(zip::ZipArchive<File>, Vec<String>)> {
    let file = File::open(path)?;
    let archive = zip::ZipArchive::new(file)
        .map_err(|error| AppError::invalid_input(format!("Could not read profile ZIP: {error}")))?;
    let names = archive
        .file_names()
        .map(|name| name.map(|value| value.into_owned()))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| AppError::invalid_input(format!("Could not read profile ZIP: {error}")))?;
    Ok((archive, names))
}

fn find_profile_json_entry(names: &[String]) -> AppResult<(String, String)> {
    let mut nested_match: Option<(String, String)> = None;
    for name in names {
        let normalized = normalize_profile_path(name);
        let trimmed = normalized.trim_start_matches('/');
        if trimmed.eq_ignore_ascii_case(PROFILE_JSON_FILENAME) {
            return Ok((name.clone(), String::new()));
        }
        if let Some((prefix, filename)) = trimmed.rsplit_once('/') {
            if filename.eq_ignore_ascii_case(PROFILE_JSON_FILENAME) && nested_match.is_none() {
                nested_match = Some((name.clone(), prefix.to_string()));
            }
        }
    }
    nested_match
        .ok_or_else(|| AppError::invalid_input("Profile ZIP is missing marinara-profile.json"))
}

struct BoundedProfileJsonReader<R> {
    inner: R,
    read: u64,
    limit: u64,
    exceeded: bool,
}

impl<R: Read> Read for BoundedProfileJsonReader<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let remaining_plus_one = self.limit.saturating_sub(self.read).saturating_add(1);
        let cap = (buf.len() as u64).min(remaining_plus_one) as usize;
        let n = self.inner.read(&mut buf[..cap])?;
        self.read = self.read.saturating_add(n as u64);
        if self.read > self.limit {
            self.exceeded = true;
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "marinara-profile.json in profile ZIP is too large",
            ));
        }
        Ok(n)
    }
}

fn read_bounded_profile_json<R: Read>(
    reader: R,
    declared_size: u64,
    max_bytes: u64,
) -> AppResult<Value> {
    if declared_size > max_bytes {
        return Err(AppError::invalid_input(
            "marinara-profile.json in profile ZIP is too large",
        ));
    }
    let mut bounded = BoundedProfileJsonReader {
        inner: reader,
        read: 0,
        limit: max_bytes,
        exceeded: false,
    };
    let parsed = {
        let mut buf_reader = BufReader::new(&mut bounded);
        serde_json::from_reader(&mut buf_reader)
    };
    if bounded.exceeded {
        return Err(AppError::invalid_input(
            "marinara-profile.json in profile ZIP is too large",
        ));
    }
    let value: Value = parsed
        .map_err(|error| AppError::invalid_input(format!("Invalid profile JSON: {error}")))?;
    let mut drain_buf = [0u8; 8192];
    loop {
        match bounded.read(&mut drain_buf) {
            Ok(0) => break,
            Ok(_) => {}
            Err(_) if bounded.exceeded => {
                return Err(AppError::invalid_input(
                    "marinara-profile.json in profile ZIP is too large",
                ));
            }
            Err(error) => {
                return Err(AppError::invalid_input(format!(
                    "Invalid profile JSON: {error}"
                )));
            }
        }
    }
    Ok(value)
}

fn read_profile_json_from_zip(
    archive: &mut zip::ZipArchive<File>,
    entry_name: &str,
) -> AppResult<Value> {
    let entry = archive
        .by_name(entry_name)
        .map_err(|error| AppError::invalid_input(format!("Could not read profile ZIP: {error}")))?;
    let declared_size = entry.size();
    read_bounded_profile_json(entry, declared_size, MAX_PROFILE_JSON_BYTES)
}

fn validate_profile_envelope(envelope: &Value) -> AppResult<&Map<String, Value>> {
    if envelope.get("type").and_then(Value::as_str) != Some("marinara_profile") {
        return Err(AppError::invalid_input("Invalid Marinara profile export"));
    }
    envelope
        .get("data")
        .and_then(Value::as_object)
        .ok_or_else(|| AppError::invalid_input("Invalid Marinara profile export"))
}

fn legacy_zip_raw_assets(data: &Map<String, Value>) -> Option<&Value> {
    data.get("fileStorage")
        .and_then(|value| value.get("files"))
        .or_else(|| data.get("assets"))
}

pub(super) fn preview_profile_zip(state: &AppState, path: &Path) -> AppResult<Value> {
    let (mut archive, names) = open_profile_zip(path)?;
    let (entry_name, profile_prefix) = find_profile_json_entry(&names)?;
    let envelope = read_profile_json_from_zip(&mut archive, &entry_name)?;
    let data = validate_profile_envelope(&envelope)?;

    if let Some(raw_collections) = data.get("collections") {
        let collections = raw_collections.as_object().ok_or_else(|| {
            profile_format_error(
                "Profile ZIP data.collections must be an object",
                "invalid-refactor-native",
            )
        })?;
        validate_native_profile_import(data, collections)?;
        let (asset_count, warnings) =
            preview_profile_zip_assets(&mut archive, data.get("assets"), &names, &profile_prefix)?;
        let result =
            preview_profile_collections_with_restored_assets(state, collections, asset_count)?;
        return Ok(attach_profile_warnings(
            with_profile_import_metadata(result, ProfileImportSourceFormat::RefactorNative),
            warnings,
        ));
    }

    if let Some(raw_tables) = data.get("fileStorage").and_then(|fs| fs.get("tables")) {
        let tables = raw_tables.as_object().ok_or_else(|| {
            profile_format_error(
                "Profile ZIP data.fileStorage.tables must be an object",
                "invalid-legacy-modern-fileStorage",
            )
        })?;
        let (asset_count, warnings) = preview_profile_zip_assets(
            &mut archive,
            legacy_zip_raw_assets(data),
            &names,
            &profile_prefix,
        )?;
        let result = preview_legacy_profile_tables(state, tables, asset_count)?;
        return Ok(attach_profile_warnings(
            with_profile_import_metadata(result, ProfileImportSourceFormat::LegacyFileStorage),
            warnings,
        ));
    }

    if let Some(tables) = legacy_array_profile_tables(data)? {
        let (asset_count, warnings) = preview_profile_zip_assets(
            &mut archive,
            legacy_zip_raw_assets(data),
            &names,
            &profile_prefix,
        )?;
        let result = preview_legacy_profile_tables(state, &tables, asset_count)?;
        return Ok(attach_profile_warnings(
            with_profile_import_metadata(result, ProfileImportSourceFormat::LegacyArray),
            warnings,
        ));
    }

    Err(profile_format_error(
        "Profile ZIP must contain data.collections, data.fileStorage.tables, or legacy profile arrays",
        "unknown",
    ))
}

pub(super) fn import_profile_zip_with_progress(
    state: &AppState,
    path: &Path,
    progress: &mut ProfileImportProgress<'_>,
) -> AppResult<Value> {
    progress.prepare("validate", "Reading profile ZIP archive")?;
    let (mut archive, names) = open_profile_zip(path)?;
    let (entry_name, profile_prefix) = find_profile_json_entry(&names)?;
    let envelope = read_profile_json_from_zip(&mut archive, &entry_name)?;
    let data = validate_profile_envelope(&envelope)?;

    if let Some(raw_collections) = data.get("collections") {
        let collections = raw_collections.as_object().ok_or_else(|| {
            profile_format_error(
                "Profile ZIP data.collections must be an object",
                "invalid-refactor-native",
            )
        })?;
        validate_native_profile_import(data, collections)?;
        progress.prepare("assets", "Restoring profile assets")?;
        let mut restored = restore_profile_zip_assets(
            state,
            &mut archive,
            &names,
            &profile_prefix,
            data.get("assets"),
        )?;
        let restored_count = restored.restored();
        let result = import_profile_collections_with_restored_assets_with_progress(
            state,
            collections,
            restored_count,
            progress,
            || restored.install(),
        );
        return finish_profile_import_assets(restored, result).map(|value| {
            with_profile_import_metadata(value, ProfileImportSourceFormat::RefactorNative)
        });
    }

    if let Some(raw_tables) = data.get("fileStorage").and_then(|fs| fs.get("tables")) {
        let tables = raw_tables.as_object().ok_or_else(|| {
            profile_format_error(
                "Profile ZIP data.fileStorage.tables must be an object",
                "invalid-legacy-modern-fileStorage",
            )
        })?;
        progress.prepare("assets", "Restoring profile assets")?;
        let mut restored = restore_profile_zip_assets(
            state,
            &mut archive,
            &names,
            &profile_prefix,
            legacy_zip_raw_assets(data),
        )?;
        let restored_count = restored.restored();
        let staging_root = restored.staging_root().map(Path::to_path_buf);
        let result = import_legacy_profile_tables_with_progress(
            state,
            tables,
            restored_count,
            staging_root.as_deref(),
            progress,
            || restored.install(),
        );
        return finish_profile_import_assets(restored, result).map(|value| {
            with_profile_import_metadata(value, ProfileImportSourceFormat::LegacyFileStorage)
        });
    }

    if let Some(tables) = legacy_array_profile_tables(data)? {
        progress.prepare("assets", "Restoring profile assets")?;
        let mut restored = restore_profile_zip_assets(
            state,
            &mut archive,
            &names,
            &profile_prefix,
            legacy_zip_raw_assets(data),
        )?;
        let restored_count = restored.restored();
        let staging_root = restored.staging_root().map(Path::to_path_buf);
        let result = import_legacy_profile_tables_with_progress(
            state,
            &tables,
            restored_count,
            staging_root.as_deref(),
            progress,
            || restored.install(),
        );
        return finish_profile_import_assets(restored, result).map(|value| {
            with_profile_import_metadata(value, ProfileImportSourceFormat::LegacyArray)
        });
    }

    Err(profile_format_error(
        "Profile ZIP must contain data.collections, data.fileStorage.tables, or legacy profile arrays",
        "unknown",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage_commands::contracts;
    use serde_json::json;
    use std::fs;
    use std::io::{Cursor, Write};
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};
    use zip::write::SimpleFileOptions;

    static ZIP_TEST_SEQ: AtomicU64 = AtomicU64::new(1);

    struct TempDir(PathBuf);

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn temp_state(label: &str) -> (TempDir, AppState) {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock after epoch")
            .as_nanos();
        let seq = ZIP_TEST_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("dekoi-zip-unit-{label}-{nonce}-{seq}"));
        fs::create_dir_all(&dir).expect("temp dir should create");
        let state = AppState::from_data_dir(dir.clone(), Vec::new()).expect("state should init");
        (TempDir(dir), state)
    }

    fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let file = File::create(path).unwrap();
        let mut writer = zip::ZipWriter::new(file);
        let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        for (name, bytes) in entries {
            writer.start_file(*name, opts).unwrap();
            writer.write_all(bytes).unwrap();
        }
        writer.finish().unwrap();
    }

    fn full_native_collections() -> Map<String, Value> {
        let mut map = Map::new();
        for collection in contracts::profile_collections() {
            map.insert(collection.to_string(), Value::Array(Vec::new()));
        }
        map
    }

    #[test]
    fn v1_refactor_native_zip_preview_and_commit_with_missing_asset_warning() {
        let (_guard, state) = temp_state("v1-native");
        let mut cols = full_native_collections();
        cols.insert(
            "characters".to_string(),
            json!([{ "id": "zip-char", "name": "Zippy", "data": { "name": "Zippy" } }]),
        );
        let envelope = json!({
            "type": "marinara_profile",
            "version": 1,
            "data": {
                "collections": Value::Object(cols),
                "assets": [
                    { "path": "avatars/present.png" },
                    { "path": "avatars/absent.png" }
                ]
            }
        });
        let zip_path = state.data_dir.join("native-v1.zip");
        write_zip(
            &zip_path,
            &[
                ("marinara-profile.json", envelope.to_string().as_bytes()),
                ("avatars/present.png", b"png-data"),
            ],
        );

        let preview = preview_profile_zip(&state, &zip_path).unwrap();
        assert_eq!(preview["preview"], true);
        assert_eq!(preview["sourceFormat"], "refactor-native");
        assert_eq!(preview["converted"]["applied"], false);
        assert_eq!(preview["imported"]["characters"], 1);
        assert_eq!(preview["imported"]["files"], 1);
        assert_eq!(preview["warnings"][0]["type"], "missing_asset");
        assert_eq!(preview["warnings"][0]["path"], "avatars/absent.png");
        assert!(state
            .storage
            .get("characters", "zip-char")
            .unwrap()
            .is_none());

        let mut progress = ProfileImportProgress::disabled();
        let committed = import_profile_zip_with_progress(&state, &zip_path, &mut progress).unwrap();
        assert_eq!(committed["success"], true);
        assert_eq!(committed["sourceFormat"], "refactor-native");
        assert_eq!(committed["warnings"][0]["path"], "avatars/absent.png");
        assert!(state
            .storage
            .get("characters", "zip-char")
            .unwrap()
            .is_some());
        assert_eq!(
            fs::read(state.data_dir.join("avatars/present.png")).unwrap(),
            b"png-data"
        );
    }

    #[test]
    fn v1_legacy_array_zip_preview_and_commit() {
        let (_guard, state) = temp_state("v1-legacy-array");
        let envelope = json!({
            "type": "marinara_profile",
            "data": {
                "characters": [{ "id": "arr-1", "name": "Legacy", "data": "{}" }],
                "assets": [{ "path": "backgrounds/lake.png" }]
            }
        });
        let zip_path = state.data_dir.join("legacy-array.zip");
        write_zip(
            &zip_path,
            &[
                (
                    "bundle/marinara-profile.json",
                    envelope.to_string().as_bytes(),
                ),
                ("bundle/backgrounds/lake.png", b"lake-bytes"),
            ],
        );

        let preview = preview_profile_zip(&state, &zip_path).unwrap();
        assert_eq!(preview["sourceFormat"], "legacy-array");
        assert_eq!(preview["converted"]["applied"], true);
        assert_eq!(preview["imported"]["characters"], 1);
        assert_eq!(preview["imported"]["files"], 1);

        let mut progress = ProfileImportProgress::disabled();
        let committed = import_profile_zip_with_progress(&state, &zip_path, &mut progress).unwrap();
        assert_eq!(committed["success"], true);
        assert_eq!(committed["sourceFormat"], "legacy-array");
        assert!(state.storage.get("characters", "arr-1").unwrap().is_some());
        assert_eq!(
            fs::read(state.data_dir.join("backgrounds/lake.png")).unwrap(),
            b"lake-bytes"
        );
    }

    #[test]
    fn v1_zip_rejects_missing_json_invalid_zip_and_unknown_format() {
        let (_guard, state) = temp_state("v1-errors");

        // Invalid ZIP bytes
        let corrupt = state.data_dir.join("not-a-zip.zip");
        fs::write(&corrupt, b"not a zip archive").unwrap();
        assert_eq!(
            preview_profile_zip(&state, &corrupt).unwrap_err().code,
            "invalid_input"
        );

        // Missing marinara-profile.json
        let no_json = state.data_dir.join("no-json.zip");
        write_zip(&no_json, &[("avatars/a.png", b"img")]);
        let err = preview_profile_zip(&state, &no_json).unwrap_err();
        assert_eq!(err.code, "invalid_input");
        assert!(err.message.contains("missing marinara-profile.json"));

        // Unknown format
        let unknown = state.data_dir.join("unknown.zip");
        write_zip(
            &unknown,
            &[(
                "marinara-profile.json",
                br#"{"type":"marinara_profile","data":{}}"#,
            )],
        );
        let err = preview_profile_zip(&state, &unknown).unwrap_err();
        assert_eq!(err.code, "invalid_input");
        assert_eq!(err.details.unwrap()["sourceFormat"], "unknown");
    }

    #[test]
    fn bounded_profile_json_rejects_declared_and_forged_oversized_payloads() {
        // Declared size > limit fails immediately.
        let err = read_bounded_profile_json(Cursor::new(b"{}"), 100, 64).unwrap_err();
        assert_eq!(err.code, "invalid_input");
        assert!(err.message.contains("too large"));

        // Forged small declared size whose actual JSON exceeds limit fails as too large.
        let big_json = format!("{{\"k\":\"{}\"}}", "x".repeat(128));
        let err = read_bounded_profile_json(Cursor::new(big_json.as_bytes()), 10, 64).unwrap_err();
        assert_eq!(err.code, "invalid_input");
        assert!(err.message.contains("too large"));

        // Small valid JSON padded with trailing spaces past limit fails as too large.
        let padded = format!("{{}}{}", " ".repeat(128));
        let err = read_bounded_profile_json(Cursor::new(padded.as_bytes()), 2, 64).unwrap_err();
        assert_eq!(err.code, "invalid_input");
        assert!(err.message.contains("too large"));

        // Honest payload within cap parses cleanly.
        let ok = read_bounded_profile_json(Cursor::new(br#"{"ok":true}"#), 11, 64).unwrap();
        assert_eq!(ok["ok"], true);
    }
}
