use super::{
    connection_secrets, contracts, custom_tools, exports, game_mode_removal, message_swipes,
    prompt_overrides, shared, shared::ParsedPath,
};
use crate::state::AppState;
use base64::engine::general_purpose;
use marinara_core::{now_iso, now_millis, AppError, AppResult};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::{BufReader, Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

#[path = "profile/assets.rs"]
mod assets;
#[path = "profile/legacy.rs"]
mod legacy;
#[path = "profile/v2/mod.rs"]
mod v2;
#[path = "profile/zip_import.rs"]
mod zip_import;

#[cfg(test)]
#[path = "profile/blackbox_tests.rs"]
mod blackbox_tests;

use self::assets::{
    preview_profile_json_assets, profile_assets, profile_assets_manifest,
    restore_profile_json_assets, RestoredProfileAssets,
};
use self::legacy::{
    import_legacy_profile_tables_with_progress, legacy_array_profile_tables,
    preview_legacy_profile_tables,
};

const MAX_PROFILE_EXPORT_JSON_BYTES: usize = 256 * 1024 * 1024;
const PROFILE_UPLOAD_TEMP_DIR: &str = ".profile-upload-imports";
const MAX_REGEX_PATTERN_CHARS: usize = 1000;
const MAX_REGEX_QUANTIFIER_BOUND: u64 = 100;

static PROFILE_TEMP_FILE_SEQUENCE: AtomicU64 = AtomicU64::new(1);

pub(crate) struct ProfileExportDownload {
    pub(crate) bytes: Vec<u8>,
    pub(crate) filename: &'static str,
    pub(crate) content_type: &'static str,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum ProfileImportSourceFormat {
    V2,
    RefactorNative,
    LegacyFileStorage,
    LegacyArray,
}

impl ProfileImportSourceFormat {
    fn as_str(self) -> &'static str {
        match self {
            Self::V2 => "profile-v2",
            Self::RefactorNative => "refactor-native",
            Self::LegacyFileStorage => "legacy-modern-fileStorage",
            Self::LegacyArray => "legacy-array",
        }
    }

    fn is_legacy(self) -> bool {
        matches!(self, Self::LegacyFileStorage | Self::LegacyArray)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum ProfileImportMode {
    Preview,
    Commit,
}

struct ProfileImportProgress<'a> {
    emit: Option<&'a mut (dyn FnMut(Value) -> AppResult<()> + 'a)>,
    current: usize,
    total: usize,
    imported: Map<String, Value>,
}

impl<'a> ProfileImportProgress<'a> {
    fn disabled() -> Self {
        Self {
            emit: None,
            current: 0,
            total: 1,
            imported: Map::new(),
        }
    }

    fn new<F>(emit: &'a mut F) -> Self
    where
        F: FnMut(Value) -> AppResult<()>,
    {
        Self {
            emit: Some(emit),
            current: 0,
            total: 1,
            imported: Map::new(),
        }
    }

    fn prepare(&mut self, phase: &'static str, label: impl Into<String>) -> AppResult<()> {
        self.emit_event(phase, label.into(), None)
    }

    fn begin(
        &mut self,
        total: usize,
        phase: &'static str,
        label: impl Into<String>,
    ) -> AppResult<()> {
        self.current = 0;
        self.total = total.max(1);
        self.imported.clear();
        self.emit_event(phase, label.into(), None)
    }

    fn advance(
        &mut self,
        phase: &'static str,
        item: impl Into<String>,
        label: impl Into<String>,
        count: usize,
    ) -> AppResult<()> {
        self.advance_counted(phase, item, label, count, Some(count))
    }

    fn advance_untracked(
        &mut self,
        phase: &'static str,
        item: impl Into<String>,
        label: impl Into<String>,
        count: usize,
    ) -> AppResult<()> {
        self.advance_counted(phase, item, label, count, None)
    }

    fn advance_untracked_after_commit(
        &mut self,
        phase: &'static str,
        item: impl Into<String>,
        label: impl Into<String>,
        count: usize,
    ) {
        if let Err(error) = self.advance_untracked(phase, item, label, count) {
            log::warn!("profile import completed but progress delivery failed: {error}");
        }
    }

    fn advance_counted(
        &mut self,
        phase: &'static str,
        item: impl Into<String>,
        label: impl Into<String>,
        processed_count: usize,
        imported_count: Option<usize>,
    ) -> AppResult<()> {
        let item = item.into();
        self.current = self.current.saturating_add(processed_count).min(self.total);
        if let Some(count) = imported_count {
            self.imported.insert(item.clone(), json!(count));
        }
        self.emit_event(phase, label.into(), Some(item))
    }

    fn emit_event(
        &mut self,
        phase: &'static str,
        label: String,
        item: Option<String>,
    ) -> AppResult<()> {
        let Some(emit) = self.emit.as_deref_mut() else {
            return Ok(());
        };
        let mut data = Map::new();
        data.insert("phase".to_string(), Value::String(phase.to_string()));
        data.insert("label".to_string(), Value::String(label));
        data.insert("current".to_string(), json!(self.current));
        data.insert("total".to_string(), json!(self.total.max(1)));
        data.insert("imported".to_string(), Value::Object(self.imported.clone()));
        if let Some(item) = item {
            data.insert("item".to_string(), Value::String(item));
        }
        emit(json!({
            "type": "progress",
            "data": Value::Object(data),
        }))
    }
}

fn export_collections_map(state: &AppState) -> AppResult<Map<String, Value>> {
    let mut collections = Map::new();
    for collection in contracts::profile_collections() {
        let rows = match collection {
            "connections" => connection_secrets::connections_for_export(state)?,
            "custom-tools" => custom_tools::custom_tools_for_export(state)?,
            "app-settings" => connection_secrets::app_settings_for_export(state)?,
            "chats" => connection_secrets::chats_for_export(state)?,
            "agents" => connection_secrets::agents_for_export(state)?,
            _ => state.storage.list(collection)?,
        };
        collections.insert(collection.to_string(), Value::Array(rows));
    }
    Ok(collections)
}

fn build_snapshot_envelope(collections: Map<String, Value>, assets: Vec<Value>) -> Value {
    json!({
        "type": "marinara_profile",
        "version": 1,
        "exportedAt": now_iso(),
        "runtime": "tauri",
        "data": {
            "collections": Value::Object(collections),
            "assets": Value::Array(assets),
        }
    })
}

pub(crate) fn profile_snapshot(state: &AppState) -> AppResult<Value> {
    let collections = export_collections_map(state)?;
    let assets = profile_assets(state)?;
    Ok(build_snapshot_envelope(collections, assets))
}

pub(crate) fn profile_backup_snapshot(state: &AppState) -> AppResult<Value> {
    let collections = export_collections_map(state)?;
    let assets = profile_assets_manifest(state)?;
    Ok(build_snapshot_envelope(collections, assets))
}

fn native_profile_export_payload(state: &AppState) -> AppResult<(Value, Vec<u8>)> {
    let snapshot = profile_snapshot(state)?;
    let serialized = serde_json::to_vec(&snapshot)?;
    if serialized.len() > MAX_PROFILE_EXPORT_JSON_BYTES {
        return Err(AppError::with_details(
            "PROFILE_EXPORT_JSON_TOO_LARGE",
            "This profile is too large for the JSON profile exporter. Export it as a profile ZIP instead.",
            json!({
                "fallbackFormat": "zip",
                "estimatedBytes": serialized.len(),
                "limitBytes": MAX_PROFILE_EXPORT_JSON_BYTES,
            }),
        ));
    }
    Ok((snapshot, serialized))
}

pub(crate) fn export_profile(state: &AppState, format: Option<&str>) -> AppResult<Value> {
    match format {
        None | Some("native") => Ok(native_profile_export_payload(state)?.0),
        Some("compatible") => exports::export_compatible_profile(state),
        Some("zip") => v2::export_profile_v2_download(state),
        Some(_) => Err(AppError::invalid_input(
            "Profile export format must be native, compatible, or zip.",
        )),
    }
}

pub(crate) fn export_profile_download(
    state: &AppState,
    format: Option<&str>,
) -> AppResult<ProfileExportDownload> {
    match format {
        None | Some("native") => {
            let (_, bytes) = native_profile_export_payload(state)?;
            Ok(ProfileExportDownload {
                bytes,
                filename: "de-koi-profile.json",
                content_type: "application/json",
            })
        }
        Some("compatible") => Ok(ProfileExportDownload {
            bytes: exports::export_compatible_profile_bytes(state)?,
            filename: "de-koi-compatible-export.zip",
            content_type: "application/zip",
        }),
        Some("zip") => Ok(ProfileExportDownload {
            bytes: v2::export_profile_v2_bytes(state)?,
            filename: "de-koi-profile.zip",
            content_type: "application/zip",
        }),
        Some(_) => Err(AppError::invalid_input(
            "Profile export format must be native, compatible, or zip.",
        )),
    }
}

pub(crate) fn profile_call(
    state: &AppState,
    method: &str,
    rest: &[&str],
    route: &ParsedPath,
    body: Value,
) -> AppResult<Value> {
    match (method, rest) {
        ("GET", ["export"]) => export_profile(state, route.query.get("format").map(String::as_str)),
        ("POST", ["import", "preview"]) => preview_profile_json_envelope(state, &body),
        ("POST", ["import"]) => {
            let mut progress = ProfileImportProgress::disabled();
            import_profile_json_envelope_with_progress(state, &body, &mut progress)
        }
        _ => Err(AppError::new(
            "route_not_found",
            format!("Unknown profile route: {method} /{}", rest.join("/")),
        )),
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum ProfileFileKind {
    Json,
    Zip,
    Sqlite,
}

fn unsupported_profile_file_error() -> AppError {
    AppError::invalid_input(
        "Profile import must be a .json, .zip, or legacy SQLite .db/.sqlite/.sqlite3 file",
    )
}

fn legacy_sqlite_profile_error() -> AppError {
    AppError::with_details(
        "legacy_sqlite_profile_unsupported",
        "Legacy SQLite profile database import is not supported yet. First copy marinara-engine.db and any companion files to a separate backup folder. Then open the old app with the legacy database, export a profile JSON or ZIP, and import that export into De-Koi.",
        json!({
            "sourceFormat": "legacy-sqlite",
            "supportedImportFormats": ["json", "zip"],
            "legacyFilename": "marinara-engine.db",
            "guidance": "Back up marinara-engine.db and any companion files first. Then use the old app to export a profile JSON or ZIP from the legacy database, and import that export into De-Koi.",
        }),
    )
}

fn classify_extension(filename: &str) -> AppResult<ProfileFileKind> {
    let ext = Path::new(filename)
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase);
    match ext.as_deref() {
        Some("json") => Ok(ProfileFileKind::Json),
        Some("zip") => Ok(ProfileFileKind::Zip),
        Some("db" | "sqlite" | "sqlite3") => Ok(ProfileFileKind::Sqlite),
        _ => Err(unsupported_profile_file_error()),
    }
}

fn sniff_opened_file_kind(head: &[u8]) -> AppResult<ProfileFileKind> {
    if head.starts_with(b"PK\x03\x04") || head.starts_with(b"PK\x05\x06") {
        return Ok(ProfileFileKind::Zip);
    }
    if head.starts_with(b"SQLite format 3\0") {
        return Ok(ProfileFileKind::Sqlite);
    }
    if let Some(&first) = head.iter().find(|byte| !byte.is_ascii_whitespace()) {
        if first == b'{' || first == b'[' {
            return Ok(ProfileFileKind::Json);
        }
    }
    Err(unsupported_profile_file_error())
}

struct TempProfileSnapshot {
    path: PathBuf,
    fingerprint: String,
}

impl Drop for TempProfileSnapshot {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

fn create_unique_temp_profile_file(data_dir: &Path, extension: &str) -> AppResult<(PathBuf, File)> {
    let temp_dir = data_dir.join(PROFILE_UPLOAD_TEMP_DIR);
    fs::create_dir_all(&temp_dir)?;
    let pid = std::process::id();
    let nonce = now_millis();
    for attempt in 0..1000u32 {
        let seq = PROFILE_TEMP_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let candidate = temp_dir.join(format!(
            "profile-import-{pid}-{nonce}-{seq:016x}-{attempt}.{extension}"
        ));
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(file) => return Ok((candidate, file)),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.into()),
        }
    }
    Err(AppError::new(
        "profile_temp_file_unavailable",
        "Could not allocate a temporary file for profile import",
    ))
}

fn sha256_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn copy_reader_to_snapshot<R: Read>(
    data_dir: &Path,
    extension: &str,
    mut reader: R,
) -> AppResult<TempProfileSnapshot> {
    let (path, mut file) = create_unique_temp_profile_file(data_dir, extension)?;
    let copy_result = (|| -> AppResult<String> {
        let mut hasher = Sha256::new();
        let mut buffer = [0u8; 64 * 1024];
        loop {
            let read = reader.read(&mut buffer)?;
            if read == 0 {
                break;
            }
            file.write_all(&buffer[..read])?;
            hasher.update(&buffer[..read]);
        }
        file.flush()?;
        Ok(format!(
            "sha256:{}",
            sha256_hex(hasher.finalize().as_slice())
        ))
    })();
    match copy_result {
        Ok(fingerprint) => Ok(TempProfileSnapshot { path, fingerprint }),
        Err(error) => {
            drop(file);
            let _ = fs::remove_file(&path);
            Err(error)
        }
    }
}

fn snapshot_profile_file(
    state: &AppState,
    path: &Path,
) -> AppResult<(TempProfileSnapshot, ProfileFileKind)> {
    let metadata = fs::metadata(path)
        .map_err(|_| AppError::invalid_input("Profile import path is not a file"))?;
    if !metadata.is_file() {
        return Err(AppError::invalid_input("Profile import path is not a file"));
    }
    let kind = classify_extension(&path.to_string_lossy())?;
    if kind == ProfileFileKind::Sqlite {
        return Err(legacy_sqlite_profile_error());
    }
    let extension = match kind {
        ProfileFileKind::Json => "json",
        ProfileFileKind::Zip => "zip",
        ProfileFileKind::Sqlite => unreachable!(),
    };
    let file = File::open(path)?;
    let snapshot = copy_reader_to_snapshot(&state.data_dir, extension, file)?;
    Ok((snapshot, kind))
}

fn snapshot_opened_profile_file(
    state: &AppState,
    mut file: File,
) -> AppResult<(TempProfileSnapshot, ProfileFileKind)> {
    let mut head = [0u8; 512];
    let mut head_len = 0usize;
    while head_len < head.len() {
        let read = file.read(&mut head[head_len..])?;
        if read == 0 {
            break;
        }
        head_len += read;
    }
    let kind = sniff_opened_file_kind(&head[..head_len])?;
    if kind == ProfileFileKind::Sqlite {
        return Err(legacy_sqlite_profile_error());
    }
    let extension = match kind {
        ProfileFileKind::Json => "json",
        ProfileFileKind::Zip => "zip",
        ProfileFileKind::Sqlite => unreachable!(),
    };
    let chained = Cursor::new(&head[..head_len]).chain(file);
    let snapshot = copy_reader_to_snapshot(&state.data_dir, extension, chained)?;
    Ok((snapshot, kind))
}

fn verify_preview_fingerprint(expected: Option<&str>, actual: &str) -> AppResult<()> {
    let Some(expected) = expected.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(());
    };
    if expected != actual {
        return Err(AppError::with_details(
            "profile_file_changed",
            "Profile file changed after preview. Select the file again before importing.",
            json!({
                "expectedFingerprint": expected,
                "actualFingerprint": actual,
            }),
        ));
    }
    Ok(())
}

fn attach_file_fingerprint(mut value: Value, fingerprint: &str) -> Value {
    if let Some(object) = value.as_object_mut() {
        object.insert(
            "fileFingerprint".to_string(),
            Value::String(fingerprint.to_string()),
        );
    }
    value
}

fn parse_profile_json_file(path: &Path) -> AppResult<Value> {
    let file = File::open(path)?;
    serde_json::from_reader(BufReader::new(file))
        .map_err(|error| AppError::invalid_input(format!("Invalid profile JSON: {error}")))
}

fn preview_snapshot(
    state: &AppState,
    snapshot: &TempProfileSnapshot,
    kind: ProfileFileKind,
) -> AppResult<Value> {
    let result = match kind {
        ProfileFileKind::Json => {
            let envelope = parse_profile_json_file(&snapshot.path)?;
            preview_profile_json_envelope(state, &envelope)?
        }
        ProfileFileKind::Zip => {
            if v2::is_profile_v2_archive(&snapshot.path) {
                v2::preview_profile_v2(state, &snapshot.path)?
            } else {
                zip_import::preview_profile_zip(state, &snapshot.path)?
            }
        }
        ProfileFileKind::Sqlite => return Err(legacy_sqlite_profile_error()),
    };
    Ok(attach_file_fingerprint(result, &snapshot.fingerprint))
}

fn import_snapshot_with_progress(
    state: &AppState,
    snapshot: &TempProfileSnapshot,
    kind: ProfileFileKind,
    preview_fingerprint: Option<&str>,
    progress: &mut ProfileImportProgress<'_>,
) -> AppResult<Value> {
    verify_preview_fingerprint(preview_fingerprint, &snapshot.fingerprint)?;
    match kind {
        ProfileFileKind::Json => {
            let envelope = parse_profile_json_file(&snapshot.path)?;
            import_profile_json_envelope_with_progress(state, &envelope, progress)
        }
        ProfileFileKind::Zip => {
            if v2::is_profile_v2_archive(&snapshot.path) {
                v2::import_profile_v2_with_progress(state, &snapshot.path, progress)
            } else {
                zip_import::import_profile_zip_with_progress(state, &snapshot.path, progress)
            }
        }
        ProfileFileKind::Sqlite => Err(legacy_sqlite_profile_error()),
    }
}

fn parse_trimmed_profile_path(value: &str) -> AppResult<PathBuf> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(AppError::invalid_input("Profile file path is required"));
    }
    Ok(PathBuf::from(trimmed))
}

pub(crate) fn preview_profile_file(state: &AppState, path: &Path) -> AppResult<Value> {
    let (snapshot, kind) = snapshot_profile_file(state, path)?;
    preview_snapshot(state, &snapshot, kind)
}

pub(crate) fn preview_profile_file_path(state: &AppState, value: &str) -> AppResult<Value> {
    let path = parse_trimmed_profile_path(value)?;
    preview_profile_file(state, &path)
}

pub(crate) fn preview_profile_opened_file(state: &AppState, file: File) -> AppResult<Value> {
    let (snapshot, kind) = snapshot_opened_profile_file(state, file)?;
    preview_snapshot(state, &snapshot, kind)
}

pub(crate) fn import_profile_file(state: &AppState, path: &Path) -> AppResult<Value> {
    import_profile_file_with_preview_fingerprint(state, path, None)
}

pub(crate) fn import_profile_file_with_preview_fingerprint(
    state: &AppState,
    path: &Path,
    preview_fingerprint: Option<&str>,
) -> AppResult<Value> {
    let (snapshot, kind) = snapshot_profile_file(state, path)?;
    let mut progress = ProfileImportProgress::disabled();
    import_snapshot_with_progress(state, &snapshot, kind, preview_fingerprint, &mut progress)
}

pub(crate) fn import_profile_file_with_preview_fingerprint_and_progress(
    state: &AppState,
    path: &Path,
    preview_fingerprint: Option<&str>,
    mut emit: impl FnMut(Value) -> AppResult<()>,
) -> AppResult<Value> {
    let (snapshot, kind) = snapshot_profile_file(state, path)?;
    let mut progress = ProfileImportProgress::new(&mut emit);
    import_snapshot_with_progress(state, &snapshot, kind, preview_fingerprint, &mut progress)
}

pub(crate) fn import_profile_file_path_with_progress(
    state: &AppState,
    value: &str,
    preview_fingerprint: Option<&str>,
    emit: impl FnMut(Value) -> AppResult<()>,
) -> AppResult<Value> {
    let path = parse_trimmed_profile_path(value)?;
    import_profile_file_with_preview_fingerprint_and_progress(
        state,
        &path,
        preview_fingerprint,
        emit,
    )
}

pub(crate) fn import_profile_opened_file_with_progress(
    state: &AppState,
    file: File,
    preview_fingerprint: Option<&str>,
    mut emit: impl FnMut(Value) -> AppResult<()>,
) -> AppResult<Value> {
    let (snapshot, kind) = snapshot_opened_profile_file(state, file)?;
    let mut progress = ProfileImportProgress::new(&mut emit);
    import_snapshot_with_progress(state, &snapshot, kind, preview_fingerprint, &mut progress)
}

fn decode_profile_upload_bytes(base64: &str) -> AppResult<Vec<u8>> {
    use base64::Engine as _;
    general_purpose::STANDARD
        .decode(base64.trim())
        .map_err(|error| AppError::invalid_input(format!("Invalid profile upload data: {error}")))
}

pub(crate) fn preview_profile_upload(
    state: &AppState,
    filename: &str,
    base64: &str,
) -> AppResult<Value> {
    let kind = classify_extension(filename)?;
    if kind == ProfileFileKind::Sqlite {
        return Err(legacy_sqlite_profile_error());
    }
    let bytes = decode_profile_upload_bytes(base64)?;
    match kind {
        ProfileFileKind::Json => {
            let envelope: Value = serde_json::from_slice(&bytes).map_err(|error| {
                AppError::invalid_input(format!("Invalid profile JSON: {error}"))
            })?;
            preview_profile_json_envelope(state, &envelope)
        }
        ProfileFileKind::Zip => {
            let snapshot = copy_reader_to_snapshot(&state.data_dir, "zip", Cursor::new(bytes))?;
            if v2::is_profile_v2_archive(&snapshot.path) {
                v2::preview_profile_v2(state, &snapshot.path)
            } else {
                zip_import::preview_profile_zip(state, &snapshot.path)
            }
        }
        ProfileFileKind::Sqlite => unreachable!(),
    }
}

pub(crate) fn import_profile_upload(
    state: &AppState,
    filename: &str,
    base64: &str,
) -> AppResult<Value> {
    let kind = classify_extension(filename)?;
    if kind == ProfileFileKind::Sqlite {
        return Err(legacy_sqlite_profile_error());
    }
    let bytes = decode_profile_upload_bytes(base64)?;
    let mut progress = ProfileImportProgress::disabled();
    match kind {
        ProfileFileKind::Json => {
            let envelope: Value = serde_json::from_slice(&bytes).map_err(|error| {
                AppError::invalid_input(format!("Invalid profile JSON: {error}"))
            })?;
            import_profile_json_envelope_with_progress(state, &envelope, &mut progress)
        }
        ProfileFileKind::Zip => {
            let snapshot = copy_reader_to_snapshot(&state.data_dir, "zip", Cursor::new(bytes))?;
            if v2::is_profile_v2_archive(&snapshot.path) {
                v2::import_profile_v2_with_progress(state, &snapshot.path, &mut progress)
            } else {
                zip_import::import_profile_zip_with_progress(state, &snapshot.path, &mut progress)
            }
        }
        ProfileFileKind::Sqlite => unreachable!(),
    }
}

fn profile_format_error(message: impl Into<String>, source_format: &str) -> AppError {
    AppError::with_details(
        "invalid_input",
        message,
        json!({
            "sourceFormat": source_format,
            "expectedFormats": [
                "refactor-native",
                "legacy-modern-fileStorage",
                "legacy-array"
            ],
        }),
    )
}

fn with_profile_import_metadata(
    mut value: Value,
    source_format: ProfileImportSourceFormat,
) -> Value {
    if let Some(object) = value.as_object_mut() {
        object.insert(
            "sourceFormat".to_string(),
            Value::String(source_format.as_str().to_string()),
        );
        let converted = if source_format.is_legacy() {
            json!({
                "applied": true,
                "from": source_format.as_str(),
                "to": "refactor-collections",
            })
        } else {
            json!({ "applied": false })
        };
        object.insert("converted".to_string(), converted);
    }
    value
}

fn attach_profile_warnings(mut value: Value, warnings: Vec<Value>) -> Value {
    if !warnings.is_empty() {
        if let Some(object) = value.as_object_mut() {
            object.insert("warnings".to_string(), Value::Array(warnings));
        }
    }
    value
}

fn validate_native_profile_import(
    data: &Map<String, Value>,
    collections: &Map<String, Value>,
) -> AppResult<()> {
    let raw_assets = data
        .get("assets")
        .ok_or_else(|| AppError::invalid_input("Native profile export is missing data.assets"))?;
    if !raw_assets.is_array() {
        return Err(AppError::invalid_input(
            "Profile export data.assets must be a JSON array",
        ));
    }
    for collection in contracts::profile_collections() {
        match collections.get(collection) {
            Some(value) if value.is_array() => {}
            Some(_) => {
                return Err(AppError::invalid_input(format!(
                    "Profile collection `{collection}` must be a JSON array"
                )));
            }
            None if collection == "message-swipes" => {}
            None => {
                return Err(AppError::invalid_input(format!(
                    "Native profile export is missing collection `{collection}`"
                )));
            }
        }
    }
    Ok(())
}

fn validate_json_envelope(envelope: &Value) -> AppResult<&Map<String, Value>> {
    if envelope.get("type").and_then(Value::as_str) != Some("marinara_profile") {
        return Err(AppError::invalid_input("Invalid Marinara profile export"));
    }
    envelope
        .get("data")
        .and_then(Value::as_object)
        .ok_or_else(|| AppError::invalid_input("Invalid Marinara profile export"))
}

fn preview_profile_json_envelope(state: &AppState, envelope: &Value) -> AppResult<Value> {
    let data = validate_json_envelope(envelope)?;

    if let Some(raw_collections) = data.get("collections") {
        let collections = raw_collections.as_object().ok_or_else(|| {
            profile_format_error(
                "Profile export data.collections must be an object",
                "invalid-refactor-native",
            )
        })?;
        validate_native_profile_import(data, collections)?;
        let (asset_count, warnings) = preview_profile_json_assets(data.get("assets"), false)?;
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
                "Profile export data.fileStorage.tables must be an object",
                "invalid-legacy-modern-fileStorage",
            )
        })?;
        let raw_assets = data.get("fileStorage").and_then(|fs| fs.get("files"));
        let (asset_count, warnings) = preview_profile_json_assets(raw_assets, true)?;
        let result = preview_legacy_profile_tables(state, tables, asset_count)?;
        return Ok(attach_profile_warnings(
            with_profile_import_metadata(result, ProfileImportSourceFormat::LegacyFileStorage),
            warnings,
        ));
    }

    if let Some(tables) = legacy_array_profile_tables(data)? {
        let raw_assets = data
            .get("fileStorage")
            .and_then(|fs| fs.get("files"))
            .or_else(|| data.get("assets"));
        let (asset_count, warnings) = preview_profile_json_assets(raw_assets, true)?;
        let result = preview_legacy_profile_tables(state, &tables, asset_count)?;
        return Ok(attach_profile_warnings(
            with_profile_import_metadata(result, ProfileImportSourceFormat::LegacyArray),
            warnings,
        ));
    }

    Err(profile_format_error(
        "Profile export must contain data.collections, data.fileStorage.tables, or legacy profile arrays",
        "unknown",
    ))
}

fn import_profile_json_envelope_with_progress(
    state: &AppState,
    envelope: &Value,
    progress: &mut ProfileImportProgress<'_>,
) -> AppResult<Value> {
    let data = validate_json_envelope(envelope)?;

    if let Some(raw_collections) = data.get("collections") {
        let collections = raw_collections.as_object().ok_or_else(|| {
            profile_format_error(
                "Profile export data.collections must be an object",
                "invalid-refactor-native",
            )
        })?;
        validate_native_profile_import(data, collections)?;
        progress.prepare("assets", "Restoring profile assets")?;
        let mut restored = restore_profile_json_assets(state, data.get("assets"), false)?;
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
                "Profile export data.fileStorage.tables must be an object",
                "invalid-legacy-modern-fileStorage",
            )
        })?;
        let raw_assets = data.get("fileStorage").and_then(|fs| fs.get("files"));
        progress.prepare("assets", "Restoring profile assets")?;
        let mut restored = restore_profile_json_assets(state, raw_assets, true)?;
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
        let raw_assets = data
            .get("fileStorage")
            .and_then(|fs| fs.get("files"))
            .or_else(|| data.get("assets"));
        progress.prepare("assets", "Restoring profile assets")?;
        let mut restored = restore_profile_json_assets(state, raw_assets, true)?;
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
        "Profile export must contain data.collections, data.fileStorage.tables, or legacy profile arrays",
        "unknown",
    ))
}

fn normalize_prompt_override_rows(rows: Vec<Value>) -> (Vec<Value>, usize) {
    let mut normalized = Vec::new();
    let mut seen_keys = HashSet::new();
    let mut unsupported = 0usize;
    for mut row in rows {
        let Some(object) = row.as_object() else {
            continue;
        };
        let raw_key = object
            .get("key")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .or_else(|| {
                object
                    .get("id")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
            });
        let Some(raw_key) = raw_key else {
            continue;
        };
        let Some(resolved_key) = prompt_overrides::resolve_import_prompt_override_key(raw_key)
        else {
            unsupported += 1;
            continue;
        };
        let has_template = object
            .get("template")
            .and_then(Value::as_str)
            .map(str::trim)
            .is_some_and(|value| !value.is_empty());
        if !has_template {
            unsupported += 1;
            continue;
        }
        if !seen_keys.insert(resolved_key.clone()) {
            unsupported += 1;
            continue;
        }
        if let Some(object) = row.as_object_mut() {
            object.insert("id".to_string(), Value::String(resolved_key.clone()));
            object.insert("key".to_string(), Value::String(resolved_key));
        }
        shared::normalize_legacy_text_bool_fields(&mut row, &["enabled"]);
        normalized.push(row);
    }
    (normalized, unsupported)
}

fn normalize_character_data_field(row: &mut Value) {
    let Some(object) = row.as_object_mut() else {
        return;
    };
    let normalized = match object.get("data") {
        Some(Value::Object(_)) => return,
        Some(Value::String(raw)) => serde_json::from_str::<Value>(raw)
            .ok()
            .filter(Value::is_object)
            .unwrap_or_else(|| Value::Object(Map::new())),
        _ => Value::Object(Map::new()),
    };
    object.insert("data".to_string(), normalized);
}

fn normalize_connections_for_import(
    state: &AppState,
    rows: Vec<Value>,
    mode: ProfileImportMode,
) -> AppResult<Vec<Value>> {
    match mode {
        ProfileImportMode::Preview => {
            for row in &rows {
                if !row.is_object() {
                    return Err(AppError::invalid_input(
                        "Profile collection `connections` rows must be JSON objects",
                    ));
                }
            }
            Ok(rows)
        }
        ProfileImportMode::Commit => rows
            .into_iter()
            .map(|row| connection_secrets::prepare_connection_for_external_create(state, row))
            .collect(),
    }
}

fn normalize_app_settings_for_import(
    state: &AppState,
    mut rows: Vec<Value>,
    mode: ProfileImportMode,
) -> AppResult<Vec<Value>> {
    rows.retain(|row| {
        let is_reserved = row
            .get("id")
            .and_then(Value::as_str)
            .is_some_and(connection_secrets::is_reserved_app_settings_id);
        !is_reserved
    });
    if mode == ProfileImportMode::Commit {
        let existing_reserved = state
            .storage
            .list("app-settings")?
            .into_iter()
            .filter(|row| {
                row.get("id")
                    .and_then(Value::as_str)
                    .is_some_and(connection_secrets::is_reserved_app_settings_id)
            });
        rows.extend(existing_reserved);
    }
    Ok(rows)
}

fn disable_imported_extensions(rows: &mut [Value]) {
    for row in rows {
        if let Some(object) = row.as_object_mut() {
            object.insert("enabled".to_string(), Value::Bool(false));
        }
    }
}

fn redact_imported_agents(rows: &mut [Value]) {
    for row in rows {
        connection_secrets::redact_agent_row_for_export(row);
    }
}

fn filter_safe_regex_scripts(rows: Vec<Value>) -> Vec<Value> {
    rows.into_iter()
        .filter(|row| match row.get("findRegex") {
            Some(Value::String(pattern)) => is_safe_regex_pattern(pattern),
            _ => true,
        })
        .collect()
}

fn reconcile_message_swipe_replacements(
    replacements: &mut Vec<(&'static str, Vec<Value>)>,
    imported: &mut Map<String, Value>,
) -> AppResult<()> {
    let Some(messages_idx) = replacements
        .iter()
        .position(|(collection, _)| *collection == "messages")
    else {
        return Ok(());
    };
    let swipes_idx = replacements
        .iter()
        .position(|(collection, _)| *collection == "message-swipes");

    let messages = std::mem::take(&mut replacements[messages_idx].1);
    let sidecars = match swipes_idx {
        Some(idx) => std::mem::take(&mut replacements[idx].1),
        None => Vec::new(),
    };

    let (normalized_messages, normalized_sidecars) =
        message_swipes::normalize_message_rows_and_sidecars(messages, sidecars)?;

    imported.insert("messages".to_string(), json!(normalized_messages.len()));
    imported.insert(
        "message-swipes".to_string(),
        json!(normalized_sidecars.len()),
    );
    replacements[messages_idx].1 = normalized_messages;
    match swipes_idx {
        Some(idx) => replacements[idx].1 = normalized_sidecars,
        None => replacements.push(("message-swipes", normalized_sidecars)),
    }
    Ok(())
}

#[derive(Clone, Copy, Debug)]
struct RegexGroupFrame {
    max_height: usize,
    last_atom_height: Option<usize>,
}

fn parse_quantifier_bound(digits: &[char]) -> Option<u64> {
    if digits.is_empty() || !digits.iter().all(|ch| ch.is_ascii_digit()) {
        return None;
    }
    let mut value = 0u64;
    for ch in digits {
        value = value
            .checked_mul(10)?
            .checked_add((*ch as u64) - ('0' as u64))?;
        if value > MAX_REGEX_QUANTIFIER_BOUND {
            return None;
        }
    }
    Some(value)
}

fn parse_brace_quantifier(chars: &[char], start: usize) -> Option<usize> {
    let mut close = start + 1;
    while close < chars.len() && chars[close] != '}' {
        close += 1;
    }
    if close >= chars.len() {
        return None;
    }
    let inner = &chars[start + 1..close];
    if let Some(comma) = inner.iter().position(|ch| *ch == ',') {
        let lo = parse_quantifier_bound(&inner[..comma])?;
        let hi_slice = &inner[comma + 1..];
        // Unbounded `{n,}` has infinite upper bound and is rejected.
        let hi = parse_quantifier_bound(hi_slice)?;
        if hi < lo {
            return None;
        }
    } else {
        let _exact = parse_quantifier_bound(inner)?;
    }
    Some(close + 1)
}

fn consume_group_prefix(chars: &[char], start: usize) -> Option<usize> {
    let len = chars.len();
    if start >= len || chars[start] != '?' {
        return Some(start);
    }
    let mut i = start + 1;
    if i >= len {
        return None;
    }
    match chars[i] {
        ':' | '=' | '!' => Some(i + 1),
        '<' => {
            i += 1;
            if i >= len {
                return None;
            }
            if matches!(chars[i], '=' | '!') {
                return Some(i + 1);
            }
            let name_start = i;
            while i < len && chars[i] != '>' {
                if matches!(chars[i], '<' | '(' | ')') {
                    return None;
                }
                i += 1;
            }
            if i >= len || i == name_start {
                return None;
            }
            Some(i + 1)
        }
        'i' | 'm' | 's' | 'u' | 'x' | 'g' | 'd' | 'v' | '-' => {
            while i < len
                && matches!(
                    chars[i],
                    'i' | 'm' | 's' | 'u' | 'x' | 'g' | 'd' | 'v' | '-'
                )
            {
                i += 1;
            }
            if i < len && chars[i] == ':' {
                i += 1;
            }
            Some(i)
        }
        _ => None,
    }
}

fn is_safe_regex_pattern(pattern: &str) -> bool {
    if pattern.is_empty() {
        return true;
    }
    let chars: Vec<char> = pattern.chars().collect();
    if chars.len() > MAX_REGEX_PATTERN_CHARS {
        return false;
    }
    let len = chars.len();
    let mut stack = vec![RegexGroupFrame {
        max_height: 0,
        last_atom_height: None,
    }];
    let mut i = 0usize;

    while i < len {
        match chars[i] {
            '\\' => {
                i += 1;
                if i >= len {
                    return false;
                }
                i += 1;
                stack.last_mut().expect("root frame").last_atom_height = Some(0);
            }
            '[' => {
                i += 1;
                if i < len && chars[i] == '^' {
                    i += 1;
                }
                if i < len && chars[i] == ']' {
                    i += 1;
                }
                let mut closed = false;
                while i < len {
                    if chars[i] == '\\' {
                        i += 1;
                        if i >= len {
                            return false;
                        }
                        i += 1;
                        continue;
                    }
                    if chars[i] == ']' {
                        i += 1;
                        closed = true;
                        break;
                    }
                    i += 1;
                }
                if !closed {
                    return false;
                }
                stack.last_mut().expect("root frame").last_atom_height = Some(0);
            }
            '(' => {
                let Some(next) = consume_group_prefix(&chars, i + 1) else {
                    return false;
                };
                i = next;
                stack.push(RegexGroupFrame {
                    max_height: 0,
                    last_atom_height: None,
                });
            }
            ')' => {
                i += 1;
                if stack.len() <= 1 {
                    return false;
                }
                let finished = stack.pop().expect("group frame");
                let parent = stack.last_mut().expect("parent frame");
                parent.last_atom_height = Some(finished.max_height);
                parent.max_height = parent.max_height.max(finished.max_height);
            }
            '|' => {
                i += 1;
                stack.last_mut().expect("root frame").last_atom_height = None;
            }
            '*' | '+' | '?' => {
                let frame = stack.last_mut().expect("root frame");
                let Some(prev_height) = frame.last_atom_height else {
                    return false;
                };
                let next_height = prev_height + 1;
                if next_height > 1 {
                    return false;
                }
                frame.last_atom_height = Some(next_height);
                frame.max_height = frame.max_height.max(next_height);
                i += 1;
                if i < len && matches!(chars[i], '?' | '+') {
                    i += 1;
                }
            }
            '{' => {
                let Some(next) = parse_brace_quantifier(&chars, i) else {
                    return false;
                };
                let frame = stack.last_mut().expect("root frame");
                let Some(prev_height) = frame.last_atom_height else {
                    return false;
                };
                let next_height = prev_height + 1;
                if next_height > 1 {
                    return false;
                }
                frame.last_atom_height = Some(next_height);
                frame.max_height = frame.max_height.max(next_height);
                i = next;
                if i < len && matches!(chars[i], '?' | '+') {
                    i += 1;
                }
            }
            _ => {
                i += 1;
                stack.last_mut().expect("root frame").last_atom_height = Some(0);
            }
        }
    }

    stack.len() == 1 && stack[0].max_height <= 1
}

struct NativeImportPlan {
    replacements: Vec<(&'static str, Vec<Value>)>,
    imported: Map<String, Value>,
}

fn build_native_import_plan(
    state: &AppState,
    collections: &Map<String, Value>,
    restored_assets: usize,
    mode: ProfileImportMode,
    progress: &mut ProfileImportProgress<'_>,
) -> AppResult<NativeImportPlan> {
    let mut total_input_rows = 0usize;
    for collection in contracts::profile_collections() {
        let Some(value) = collections.get(collection) else {
            continue;
        };
        let rows = value.as_array().ok_or_else(|| {
            AppError::invalid_input(format!(
                "Profile collection `{collection}` must be a JSON array"
            ))
        })?;
        total_input_rows += rows.len();
    }

    if mode == ProfileImportMode::Commit {
        progress.begin(
            restored_assets + total_input_rows + 1,
            "assets",
            "Preparing profile import",
        )?;
        if restored_assets > 0 {
            progress.advance(
                "assets",
                "files",
                "Restoring profile assets",
                restored_assets,
            )?;
        }
    }

    let mut replacements: Vec<(&'static str, Vec<Value>)> = Vec::new();
    let mut imported = Map::new();
    let mut unsupported_prompt_overrides = 0usize;

    for collection in contracts::profile_collections() {
        let Some(raw_value) = collections.get(collection) else {
            continue;
        };
        let raw_rows = raw_value.as_array().ok_or_else(|| {
            AppError::invalid_input(format!(
                "Profile collection `{collection}` must be a JSON array"
            ))
        })?;
        let input_count = raw_rows.len();
        let mut rows: Vec<Value> = raw_rows
            .iter()
            .filter(|row| !row.is_null())
            .cloned()
            .collect();

        if collection == "prompt-overrides" {
            let (normalized, unsupported) = normalize_prompt_override_rows(rows);
            rows = normalized;
            unsupported_prompt_overrides += unsupported;
        }

        if collection == "characters" {
            for row in &mut rows {
                normalize_character_data_field(row);
            }
        } else {
            for row in &mut rows {
                if let Some(object) = row.as_object_mut() {
                    shared::normalize_typed_json_fields(collection, object)?;
                }
            }
        }

        match collection {
            "connections" => {
                rows = normalize_connections_for_import(state, rows, mode)?;
            }
            "app-settings" => {
                rows = normalize_app_settings_for_import(state, rows, mode)?;
            }
            "extensions" => {
                disable_imported_extensions(&mut rows);
            }
            "agents" => {
                redact_imported_agents(&mut rows);
            }
            "regex-scripts" => {
                rows = filter_safe_regex_scripts(rows);
            }
            _ => {}
        }

        let normalized_count = rows.len();
        imported.insert(collection.to_string(), json!(normalized_count));
        replacements.push((collection, rows));

        if mode == ProfileImportMode::Commit {
            progress.advance_counted(
                "collections",
                collection,
                format!("Importing {}", collection.replace('-', " ")),
                input_count,
                Some(normalized_count),
            )?;
        }
    }

    reconcile_message_swipe_replacements(&mut replacements, &mut imported)?;
    game_mode_removal::drop_game_mode_rows_from_profile_import(&mut replacements, &mut imported);

    if unsupported_prompt_overrides > 0 {
        imported.insert(
            "unsupportedPromptOverrides".to_string(),
            json!(unsupported_prompt_overrides),
        );
    }
    imported.insert("files".to_string(), json!(restored_assets));
    if let Some(prompts_count) = imported.get("prompts").cloned() {
        imported.insert("presets".to_string(), prompts_count);
    }

    Ok(NativeImportPlan {
        replacements,
        imported,
    })
}

fn preview_profile_collections_with_restored_assets(
    state: &AppState,
    collections: &Map<String, Value>,
    restored_assets: usize,
) -> AppResult<Value> {
    let mut progress = ProfileImportProgress::disabled();
    let plan = build_native_import_plan(
        state,
        collections,
        restored_assets,
        ProfileImportMode::Preview,
        &mut progress,
    )?;
    Ok(json!({
        "success": true,
        "preview": true,
        "imported": Value::Object(plan.imported),
    }))
}

fn import_profile_collections_with_restored_assets_with_progress<F>(
    state: &AppState,
    collections: &Map<String, Value>,
    restored_assets: usize,
    progress: &mut ProfileImportProgress<'_>,
    install_assets: F,
) -> AppResult<Value>
where
    F: FnOnce() -> AppResult<()>,
{
    let plan = build_native_import_plan(
        state,
        collections,
        restored_assets,
        ProfileImportMode::Commit,
        progress,
    )?;
    progress.prepare("write", "Writing profile data")?;
    if plan.replacements.is_empty() {
        install_assets()?;
    } else {
        state
            .storage
            .replace_all_many_and_then(plan.replacements, install_assets)?;
    }
    progress.advance_untracked_after_commit("write", "write", "Profile import complete", 1);
    Ok(json!({
        "success": true,
        "imported": Value::Object(plan.imported),
    }))
}

fn finish_profile_import_assets(
    restored_assets: RestoredProfileAssets,
    result: AppResult<Value>,
) -> AppResult<Value> {
    match result {
        Ok(value) => {
            let warnings = restored_assets.warnings().to_vec();
            restored_assets.commit();
            Ok(attach_profile_warnings(value, warnings))
        }
        Err(error) => {
            if let Err(rollback_error) = restored_assets.rollback() {
                return Err(AppError::new(
                    "profile_import_rollback_failed",
                    format!(
                        "{error}; additionally failed to roll back profile assets: {rollback_error}"
                    ),
                ));
            }
            Err(error)
        }
    }
}

#[cfg(test)]
mod unit_tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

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
        let seq = PROFILE_TEMP_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("dekoi-profile-unit-{label}-{nonce}-{seq}"));
        fs::create_dir_all(&dir).expect("temp dir should create");
        let state = AppState::from_data_dir(dir.clone(), Vec::new()).expect("state should init");
        (TempDir(dir), state)
    }

    #[test]
    fn redos_guard_handles_nested_quantifiers_bounds_classes_named_captures_and_safe_patterns() {
        // Safe patterns
        assert!(is_safe_regex_pattern(""));
        assert!(is_safe_regex_pattern(r"\bhello\b"));
        assert!(is_safe_regex_pattern(r"a+?b*?c??"));
        assert!(is_safe_regex_pattern(r"a++"));
        assert!(is_safe_regex_pattern(r"a{1,100}"));
        assert!(is_safe_regex_pattern(r"a{100}"));
        assert!(is_safe_regex_pattern(r"(a|b)+"));
        assert!(is_safe_regex_pattern(r"(a+|b+)"));
        assert!(is_safe_regex_pattern(r"(?:foo|bar){1,5}?"));
        assert!(is_safe_regex_pattern(r"(?<word>[a-z]+)"));
        assert!(is_safe_regex_pattern(r"(?<=pre)word(?!post)"));
        assert!(is_safe_regex_pattern(r"(?i)hello+"));
        // Character classes with leading `]`, negated `^]`, escaped `\]`, and literal quantifiers inside
        assert!(is_safe_regex_pattern(r"[]a]+"));
        assert!(is_safe_regex_pattern(r"[^]a]+"));
        assert!(is_safe_regex_pattern(r"[a\]b]+"));
        assert!(is_safe_regex_pattern(r"[(a+)+]"));
        assert!(is_safe_regex_pattern(&"a".repeat(MAX_REGEX_PATTERN_CHARS)));

        // Unsafe / rejected patterns
        assert!(!is_safe_regex_pattern(r"(a+)+$"));
        assert!(!is_safe_regex_pattern(r"(?:a*)+"));
        assert!(!is_safe_regex_pattern(r"((a)+)+"));
        assert!(!is_safe_regex_pattern(r"((a+))?"));
        assert!(!is_safe_regex_pattern(r"(?<word>[a-z]+)+"));
        assert!(!is_safe_regex_pattern(r"(a+){1,2}"));
        assert!(!is_safe_regex_pattern(r"a{1,101}"));
        assert!(!is_safe_regex_pattern(r"a{101}"));
        assert!(!is_safe_regex_pattern(r"a{1,}"));
        assert!(!is_safe_regex_pattern(r"a{0,}"));
        assert!(!is_safe_regex_pattern(r"a{5,2}"));
        assert!(!is_safe_regex_pattern(r"a{abc}"));
        assert!(!is_safe_regex_pattern(r"a{1"));
        assert!(!is_safe_regex_pattern(r"abc\"));
        assert!(!is_safe_regex_pattern(r"[abc"));
        assert!(!is_safe_regex_pattern(r"[abc\"));
        assert!(!is_safe_regex_pattern(r"(abc"));
        assert!(!is_safe_regex_pattern(r"abc)"));
        assert!(!is_safe_regex_pattern(r"(?<unclosed"));
        assert!(!is_safe_regex_pattern(r"(?<>a)"));
        assert!(!is_safe_regex_pattern(
            &"a".repeat(MAX_REGEX_PATTERN_CHARS + 1)
        ));
    }

    #[test]
    fn connections_preview_does_not_create_secret_key_file_on_disk() {
        let (_guard, state) = temp_state("connections-preview-no-key");
        let mut collections = Map::new();
        collections.insert(
            "connections".to_string(),
            json!([
                {
                    "id": "conn-1",
                    "name": "OpenAI",
                    "provider": "openai",
                    "apiKey": "sk-plaintext-preview-secret"
                }
            ]),
        );

        let preview =
            preview_profile_collections_with_restored_assets(&state, &collections, 0).unwrap();
        assert_eq!(preview["preview"], true);
        assert_eq!(preview["imported"]["connections"], 1);
        assert!(
            !state
                .data_dir
                .join("secrets/connection-master.key")
                .exists(),
            "preview must never create the connection secret master key on disk"
        );
        assert!(!state.data_dir.join("secrets").exists());

        // Non-object connection row is still rejected during preview.
        let mut bad_collections = Map::new();
        bad_collections.insert("connections".to_string(), json!(["not-an-object"]));
        let err = preview_profile_collections_with_restored_assets(&state, &bad_collections, 0)
            .unwrap_err();
        assert_eq!(err.code, "invalid_input");
        assert!(!state
            .data_dir
            .join("secrets/connection-master.key")
            .exists());
    }

    #[test]
    fn storage_rolls_back_when_install_assets_fails_and_bad_message_swipes_reject() {
        let (_guard, state) = temp_state("rollback-and-swipes");
        state
            .storage
            .replace_all(
                "characters",
                vec![json!({ "id": "orig-char", "name": "Original", "data": {} })],
            )
            .unwrap();
        state
            .storage
            .replace_all(
                "message-swipes",
                vec![json!({ "id": "orig-swipe", "messageId": "m0", "index": 0 })],
            )
            .unwrap();

        // 1. Failing install_assets rolls back the collection replacement.
        let mut collections = Map::new();
        collections.insert(
            "characters".to_string(),
            json!([{ "id": "new-char", "name": "New", "data": {} }]),
        );
        let mut progress = ProfileImportProgress::disabled();
        let err = import_profile_collections_with_restored_assets_with_progress(
            &state,
            &collections,
            1,
            &mut progress,
            || {
                Err(AppError::new(
                    "asset_install_failed",
                    "simulated disk error",
                ))
            },
        )
        .unwrap_err();
        assert_eq!(err.code, "asset_install_failed");
        assert!(state
            .storage
            .get("characters", "orig-char")
            .unwrap()
            .is_some());
        assert!(state
            .storage
            .get("characters", "new-char")
            .unwrap()
            .is_none());

        // 2. Non-array message-swipes rejects without wiping existing rows.
        let mut bad_swipes = Map::new();
        bad_swipes.insert("characters".to_string(), json!([]));
        bad_swipes.insert("message-swipes".to_string(), json!({ "not": "array" }));
        let mut progress = ProfileImportProgress::disabled();
        let err = import_profile_collections_with_restored_assets_with_progress(
            &state,
            &bad_swipes,
            0,
            &mut progress,
            || Ok(()),
        )
        .unwrap_err();
        assert_eq!(err.code, "invalid_input");
        assert!(state
            .storage
            .get("characters", "orig-char")
            .unwrap()
            .is_some());
        assert_eq!(state.storage.list("message-swipes").unwrap().len(), 1);
    }

    #[test]
    fn zip_upload_opened_file_sniffing_path_progress_agent_redaction_and_empty_replacements() {
        use base64::Engine as _;

        let (_src_guard, src) = temp_state("intake-src");
        let (_dst_guard, dst) = temp_state("intake-dst");

        src.storage
            .replace_all(
                "agents",
                vec![json!({
                    "id": "ag-secret",
                    "name": "DJ",
                    "type": "music-dj",
                    "spotifyAccessToken": "live-access",
                    "settings": { "spotifyRefreshToken": "live-refresh", "volume": 80 }
                })],
            )
            .unwrap();
        let zip_dl = export_profile_download(&src, Some("zip")).unwrap();
        let zip_b64 = general_purpose::STANDARD.encode(&zip_dl.bytes);

        // 1. Base64 .zip upload preview & commit.
        let up_prev = preview_profile_upload(&dst, "profile.zip", &zip_b64).unwrap();
        assert_eq!(up_prev["preview"], true);
        assert_eq!(up_prev["sourceFormat"], "profile-v2");
        let up_imp = import_profile_upload(&dst, "profile.zip", &zip_b64).unwrap();
        assert_eq!(up_imp["success"], true);
        assert!(dst.storage.get("agents", "ag-secret").unwrap().is_some());

        // 2. Opened-file ZIP magic sniffing (PK\x03\x04) on nameless blob.
        let nameless_zip = src.data_dir.join("picked_zip_blob");
        fs::write(&nameless_zip, &zip_dl.bytes).unwrap();
        let sniffed_prev =
            preview_profile_opened_file(&dst, File::open(&nameless_zip).unwrap()).unwrap();
        assert_eq!(sniffed_prev["sourceFormat"], "profile-v2");
        let sniffed_fp = sniffed_prev["fileFingerprint"].as_str().unwrap();
        let sniffed_imp = import_profile_opened_file_with_progress(
            &dst,
            File::open(&nameless_zip).unwrap(),
            Some(sniffed_fp),
            |_| Ok(()),
        )
        .unwrap();
        assert_eq!(sniffed_imp["success"], true);

        // 3. import_profile_file_path_with_progress + agent secret redaction on direct native import.
        let mut native_cols = Map::new();
        for c in contracts::profile_collections() {
            native_cols.insert(c.to_string(), Value::Array(Vec::new()));
        }
        native_cols.insert(
            "agents".to_string(),
            json!([{
                "id": "ag-imported",
                "name": "Imported Agent",
                "type": "music-dj",
                "spotifyAccessToken": "leak-top",
                "settings": { "spotifyRefreshToken": "leak-nested", "keep": true }
            }]),
        );
        let native_file = src.data_dir.join("native-agents.json");
        fs::write(
            &native_file,
            serde_json::to_vec(&json!({
                "type": "marinara_profile",
                "version": 1,
                "data": { "collections": native_cols, "assets": [] }
            }))
            .unwrap(),
        )
        .unwrap();
        let mut progress_events = Vec::new();
        let path_str = format!("  {}  ", native_file.to_string_lossy());
        let path_res = import_profile_file_path_with_progress(&dst, &path_str, None, |ev| {
            progress_events.push(ev);
            Ok(())
        })
        .unwrap();
        assert_eq!(path_res["success"], true);
        assert!(!progress_events.is_empty());
        let ag = dst.storage.get("agents", "ag-imported").unwrap().unwrap();
        assert!(ag.get("spotifyAccessToken").is_none());
        assert!(ag["settings"].get("spotifyRefreshToken").is_none());
        assert_eq!(ag["settings"]["keep"], true);

        // 4. Assets-only legacy profile (empty replacements) succeeds AND AppState reopens cleanly.
        let assets_only_dir = std::env::temp_dir().join(format!(
            "dekoi-profile-assets-only-{}",
            PROFILE_TEMP_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed)
        ));
        let _assets_only_guard = TempDir(assets_only_dir.clone());
        {
            let state = AppState::from_data_dir(assets_only_dir.clone(), Vec::new()).unwrap();
            let assets_only_env = json!({
                "type": "marinara_profile",
                "data": {
                    "fileStorage": {
                        "tables": {},
                        "files": [{
                            "path": "avatars/only.png",
                            "base64": general_purpose::STANDARD.encode(b"only-asset")
                        }]
                    }
                }
            });
            let res = profile_call(
                &state,
                "POST",
                &["import"],
                &ParsedPath::new("/profile/import"),
                assets_only_env,
            )
            .unwrap();
            assert_eq!(res["success"], true);
            assert_eq!(res["imported"]["files"], 1);
            assert_eq!(
                fs::read(state.data_dir.join("avatars/only.png")).unwrap(),
                b"only-asset"
            );
        }
        // Reopening AppState on the same data_dir must succeed without failing on an empty tx manifest.
        let reopened = AppState::from_data_dir(assets_only_dir, Vec::new())
            .expect("AppState should reopen cleanly after assets-only import");
        assert!(reopened.data_dir.join("avatars/only.png").is_file());
    }
}
