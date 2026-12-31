# Clean-Room Specification: Rust Profile Export, Import, Managed Assets & Legacy Migration

## Scope

This specification defines the clean-room rebuild of the Rust profile storage subsystem under `src-tauri/src/commands/storage/`:

1. `src-tauri/src/commands/storage/profile.rs` (coordinator, exports, file/upload intake, native collection import/preview, progress reporting, ReDoS regex guard, prompt-override normalization)
2. `src-tauri/src/commands/storage/profile/assets.rs` (managed asset scanning, validation, streaming size budgets, transactional staging/install/rollback, legacy asset path rewriting)
3. `src-tauri/src/commands/storage/profile/legacy.rs` (legacy `fileStorage.tables` and legacy top-level array migration, table-to-collection mapping, normalization, character-version retention)
4. `src-tauri/src/commands/storage/profile/zip_import.rs` (v1 profile ZIP reader for `marinara-profile.json` archives)

The sibling submodule `src-tauri/src/commands/storage/profile/v2/` (`mod.rs`, `chunks.rs`, `export.rs`, `manifest.rs`, `reader.rs`, `sources.rs`) is already team-owned and remains untouched. The rebuilt files must satisfy every `pub(super)` interface that `profile/v2/` imports and every `pub(crate)` interface that external modules (`http_server.rs`, `http_dispatch.rs`, `backup.rs`, `commands/profile.rs`) call.

---

## 1. Module Layout & External Contracts

### 1.1 Submodules Declared by `profile.rs`

`src-tauri/src/commands/storage/profile.rs` declares:

- `#[path = "profile/assets.rs"] mod assets;`
- `#[path = "profile/legacy.rs"] mod legacy;`
- `#[path = "profile/v2/mod.rs"] mod v2;`
- `#[path = "profile/zip_import.rs"] mod zip_import;`

(And any black-box / behavioral test submodule such as `#[cfg(test)] #[path = "profile/blackbox_tests.rs"] mod blackbox_tests;`.)

### 1.2 Public `pub(crate)` API of `profile`

External callers depend on these exact types and function signatures:

- `pub(crate) struct ProfileExportDownload`:
  - `pub(crate) bytes: Vec<u8>`
  - `pub(crate) filename: &'static str`
  - `pub(crate) content_type: &'static str`
- `pub(crate) fn profile_snapshot(state: &AppState) -> AppResult<Value>`
- `pub(crate) fn profile_backup_snapshot(state: &AppState) -> AppResult<Value>`
- `pub(crate) fn export_profile(state: &AppState, format: Option<&str>) -> AppResult<Value>`
- `pub(crate) fn export_profile_download(state: &AppState, format: Option<&str>) -> AppResult<ProfileExportDownload>`
- `pub(crate) fn profile_call(state: &AppState, method: &str, rest: &[&str], route: &ParsedPath, body: Value) -> AppResult<Value>`
- `pub(crate) fn preview_profile_file(state: &AppState, path: &Path) -> AppResult<Value>`
- `pub(crate) fn preview_profile_file_path(state: &AppState, value: &str) -> AppResult<Value>`
- `pub(crate) fn preview_profile_opened_file(state: &AppState, file: File) -> AppResult<Value>`
- `pub(crate) fn import_profile_file(state: &AppState, path: &Path) -> AppResult<Value>`
- `pub(crate) fn import_profile_file_with_preview_fingerprint(state: &AppState, path: &Path, preview_fingerprint: Option<&str>) -> AppResult<Value>`
- `pub(crate) fn import_profile_file_with_preview_fingerprint_and_progress(state: &AppState, path: &Path, preview_fingerprint: Option<&str>, emit: impl FnMut(Value) -> AppResult<()>) -> AppResult<Value>`
- `pub(crate) fn import_profile_file_path_with_progress(state: &AppState, value: &str, preview_fingerprint: Option<&str>, emit: impl FnMut(Value) -> AppResult<()>) -> AppResult<Value>`
- `pub(crate) fn import_profile_opened_file_with_progress(state: &AppState, file: File, preview_fingerprint: Option<&str>, emit: impl FnMut(Value) -> AppResult<()>) -> AppResult<Value>`
- `pub(crate) fn preview_profile_upload(state: &AppState, filename: &str, base64: &str) -> AppResult<Value>`
- `pub(crate) fn import_profile_upload(state: &AppState, filename: &str, base64: &str) -> AppResult<Value>`

### 1.3 Internal `pub(super)` Contracts Required by `profile/v2/`

The existing `profile/v2/` modules import these exact items from `super::` and `profile::assets::`:

From `profile` (`super::` in `v2/mod.rs`):

- `ProfileImportSourceFormat` enum with at least `V2`, `RefactorNative`, `LegacyFileStorage`, `LegacyArray`.
- `ProfileImportProgress<'a>` with:
  - `pub(super) fn disabled() -> Self`
  - `pub(super) fn prepare(&mut self, phase: &'static str, label: impl Into<String>) -> AppResult<()>`
  - `pub(super) fn begin(&mut self, total: usize, phase: &'static str, label: impl Into<String>) -> AppResult<()>`
  - `pub(super) fn advance(&mut self, phase: &'static str, item: impl Into<String>, label: impl Into<String>, count: usize) -> AppResult<()>`
  - `pub(super) fn advance_untracked(&mut self, phase: &'static str, item: impl Into<String>, label: impl Into<String>, count: usize) -> AppResult<()>`
  - `pub(super) fn advance_untracked_after_commit(&mut self, phase: &'static str, item: impl Into<String>, label: impl Into<String>, count: usize)`
  - `pub(super) fn advance_counted(&mut self, phase: &'static str, item: impl Into<String>, label: impl Into<String>, processed_count: usize, imported_count: Option<usize>) -> AppResult<()>`
- `pub(super) fn preview_profile_collections_with_restored_assets(state: &AppState, collections: &Map<String, Value>, restored_assets: usize) -> AppResult<Value>`
- `pub(super) fn import_profile_collections_with_restored_assets_with_progress<F: FnOnce() -> AppResult<()>>(state: &AppState, collections: &Map<String, Value>, restored_assets: usize, progress: &mut ProfileImportProgress<'_>, install_assets: F) -> AppResult<Value>`
- `pub(super) fn finish_profile_import_assets(restored_assets: RestoredProfileAssets, result: AppResult<Value>) -> AppResult<Value>`
- `pub(super) fn with_profile_import_metadata(value: Value, source_format: ProfileImportSourceFormat) -> Value`

From `profile::assets` (imported by `v2/mod.rs`, `v2/reader.rs`, `v2/export.rs`, `v2/sources.rs`):

- `pub(super) const MAX_PROFILE_ASSET_BYTES: u64 = 256 * 1024 * 1024;`
- `pub(super) const PROFILE_ARCHIVE_TOTAL_UNCOMPRESSED_LIMIT_BYTES: u64 = 1024 * 1024 * 1024;`
- `pub(super) struct ProfileExportAsset { pub relative: PathBuf, pub absolute: PathBuf, pub bytes: u64 }`
- `pub(super) fn visit_profile_export_assets(state: &AppState, visit: impl FnMut(ProfileExportAsset) -> AppResult<()>) -> AppResult<usize>`
- `pub(super) fn safe_profile_asset_path(value: &str) -> AppResult<PathBuf>`
- `pub(super) fn preview_profile_zip_assets<R: Read + Seek>(archive: &mut zip::ZipArchive<R>, raw_assets: Option<&Value>, names: &[String], profile_prefix: &str) -> AppResult<(usize, Vec<Value>)>`
- `pub(super) fn restore_profile_zip_assets<R: Read + Seek>(state: &AppState, archive: &mut zip::ZipArchive<R>, names: &[String], profile_prefix: &str, raw_assets: Option<&Value>) -> AppResult<RestoredProfileAssets>`
- `RestoredProfileAssets` methods:
  - `pub(super) fn restored(&self) -> usize`
  - `pub(super) fn warnings(&self) -> &[Value]`
  - `pub(super) fn staging_root(&self) -> Option<&Path>`
  - `pub(super) fn install(&mut self) -> AppResult<()>`
  - `pub(super) fn commit(self)`
  - `pub(super) fn rollback(self) -> AppResult<()>`

---

## 2. Export Behavior & Routes

### 2.1 `profile_call` Dispatch

Handles HTTP/Tauri sub-routes under `/profile`:

- `("GET", ["export"])` -> `export_profile(state, route.query.get("format").map(String::as_str))`
- `("POST", ["import", "preview"])` -> preview a JSON profile envelope (`body`)
- `("POST", ["import"])` -> commit a JSON profile envelope (`body`)
- Any other method/path -> `AppError::new("route_not_found", format!("Unknown profile route: {method} /{}", rest.join("/")))`

### 2.2 Snapshot & Secret Redaction

Both `profile_snapshot` and `profile_backup_snapshot` return a JSON object:

```json
{
  "type": "marinara_profile",
  "version": 1,
  "exportedAt": "<now_iso()>",
  "runtime": "tauri",
  "data": {
    "collections": { ... },
    "assets": [ ... ]
  }
}
```

- `collections` iterates `contracts::profile_collections()` in canonical order and uses redacted export readers for sensitive collections:
  - `"connections"` -> `connection_secrets::connections_for_export(state)`
  - `"custom-tools"` -> `custom_tools::custom_tools_for_export(state)`
  - `"app-settings"` -> `connection_secrets::app_settings_for_export(state)`
  - `"chats"` -> `connection_secrets::chats_for_export(state)`
  - `"agents"` -> `connection_secrets::agents_for_export(state)`
  - all other collections -> `state.storage.list(collection)`
- `profile_snapshot` includes inline base64-encoded asset objects `{ "path": "<posix relative>", "base64": "<std base64>" }`.
- `profile_backup_snapshot` includes manifest-only asset objects `{ "path": "<posix relative>", "size": <u64 bytes> }` (no inline bytes).

### 2.3 Format Selection & JSON Size Limit

`export_profile(state, format)`:

- `None` or `Some("native")`: builds `profile_snapshot(state)`. Serializes to JSON bytes to measure size; if `> 256 * 1024 * 1024` (256 MiB), returns `AppError::with_details("PROFILE_EXPORT_JSON_TOO_LARGE", "This profile is too large for the JSON profile exporter. Export it as a profile ZIP instead.", { "fallbackFormat": "zip", "estimatedBytes": <len>, "limitBytes": 268435456 })`. Otherwise returns the snapshot JSON value.
- `Some("compatible")`: delegates to `super::exports::export_compatible_profile(state)`.
- `Some("zip")`: delegates to `v2::export_profile_v2_download(state)`.
- Any other value: `AppError::invalid_input("Profile export format must be native, compatible, or zip.")`.

`export_profile_download(state, format)`:

- `None` or `Some("native")` -> `ProfileExportDownload { bytes: serde_json::to_vec(&snapshot)?, filename: "de-koi-profile.json", content_type: "application/json" }`.
- `Some("compatible")` -> `ProfileExportDownload { bytes: super::exports::export_compatible_profile_bytes(state)?, filename: "de-koi-compatible-export.zip", content_type: "application/zip" }`.
- `Some("zip")` -> `ProfileExportDownload { bytes: v2::export_profile_v2_bytes(state)?, filename: "de-koi-profile.zip", content_type: "application/zip" }`.
- Any other value: same `invalid_input` error.

---

## 3. File, Opened-File, and Upload Intake

### 3.1 Supported Formats & Errors

Supported extensions (case-insensitive): `.json`, `.zip`, `.db`, `.sqlite`, `.sqlite3`.

- Unsupported extension or unknown sniffed content -> `AppError::invalid_input("Profile import must be a .json, .zip, or legacy SQLite .db/.sqlite/.sqlite3 file")`.
- SQLite formats (`.db`, `.sqlite`, `.sqlite3`, or sniffed header `SQLite format 3\0`) -> `AppError::with_details` with:
  - code: `"legacy_sqlite_profile_unsupported"`
  - message: `"Legacy SQLite profile database import is not supported yet. First copy marinara-engine.db and any companion files to a separate backup folder. Then open the old app with the legacy database, export a profile JSON or ZIP, and import that export into De-Koi."`
  - details: `{ "sourceFormat": "legacy-sqlite", "supportedImportFormats": ["json", "zip"], "legacyFilename": "marinara-engine.db", "guidance": "Back up marinara-engine.db and any companion files first. Then use the old app to export a profile JSON or ZIP from the legacy database, and import that export into De-Koi." }`.
- Invalid JSON parsing -> `AppError::invalid_input(format!("Invalid profile JSON: {error}"))`.
- Invalid base64 in upload -> `AppError::invalid_input(format!("Invalid profile upload data: {error}"))`.

### 3.2 Path Validation & Nameless Opened-File Sniffing

- Path-based entrypoints trim surrounding whitespace on string paths (`preview_profile_file_path`, `import_profile_file_path_with_progress`).
- Empty path -> `AppError::invalid_input("Profile file path is required")`.
- Non-file path (missing or directory) -> `AppError::invalid_input("Profile import path is not a file")`.
- Opened-file entrypoints (`preview_profile_opened_file`, `import_profile_opened_file_with_progress`, used for Android `content://` URIs) read up to the first 512 bytes and sniff format:
  - Starts with `PK\x03\x04` or `PK\x05\x06` -> `"zip"`
  - Starts with `SQLite format 3\0` -> `"sqlite3"`
  - First non-ASCII-whitespace byte is `{` or `[` -> `"json"`
  - Anything else -> unsupported-file `invalid_input` error.
    The sniffed head bytes are chained back ahead of the remainder of the `File` when copying the snapshot.

### 3.3 Snapshot Copy & Preview Fingerprint Verification

Both file-path and opened-file preview/commit operations copy the input stream into a uniquely named temp file inside `<data_dir>/.profile-upload-imports/` (using `OpenOptions::create_new(true)` with retry up to 1000 attempts, failing with code `"profile_temp_file_unavailable"` if exhausted), computing lowercase hex SHA-256 while streaming (`"sha256:<64 hex chars>"`), and always remove the temp file afterward (even on error).

- **Preview** attaches `"fileFingerprint": "<fingerprint>"` to the returned JSON object.
- **Commit** checks `preview_fingerprint` (trimmed, ignored if `None` or empty): if it does not match the snapshot's SHA-256 fingerprint, fails immediately before parsing or writing with:
  - code: `"profile_file_changed"`
  - message: `"Profile file changed after preview. Select the file again before importing."`
  - details: `{ "expectedFingerprint": expected, "actualFingerprint": actual }`.
- **ZIP Dispatch**: If the extension/sniffed type is `"zip"`, check `v2::is_profile_v2_archive(&snapshot_path)`. If true, route to `v2::preview_profile_v2` or `v2::import_profile_v2_with_progress`; otherwise route to v1 `zip_import`.
- **Base64 Upload** (`preview_profile_upload` / `import_profile_upload`): decodes standard base64, inspects `filename` extension. JSON parses directly from bytes; ZIP writes to a unique temp file in `<data_dir>/.profile-upload-imports/`, routes v2 vs v1, and removes the temp file after.

---

## 4. Envelope Detection, Metadata & Warnings

### 4.1 Envelope Shape

Top-level JSON must have `"type": "marinara_profile"` and an object `"data"`; otherwise fail with `AppError::invalid_input("Invalid Marinara profile export")`.

Detection order on `data`:

1. **`data.collections` present** -> format `refactor-native`:
   - If `data.collections` is not an object -> `profile_format_error("Profile export data.collections must be an object", "invalid-refactor-native")` (or `"Profile ZIP data.collections must be an object"` for ZIP).
2. **`data.fileStorage.tables` present** -> format `legacy-modern-fileStorage`:
   - If not an object -> `profile_format_error("Profile export data.fileStorage.tables must be an object", "invalid-legacy-modern-fileStorage")` (or `"Profile ZIP ..."` for ZIP).
   - Assets come from `data.fileStorage.files` (for ZIP, falls back to `data.assets`).
3. **Legacy top-level arrays present** (any of `characters`, `personas`, `agents`, `themes`, `lorebooks`, `presets` under `data`) -> format `legacy-array`:
   - Assets come from `data.fileStorage.files` or `data.assets`.
4. **None of the above** -> `profile_format_error("Profile export must contain data.collections, data.fileStorage.tables, or legacy profile arrays", "unknown")` (or `"Profile ZIP must contain ..."` for ZIP).

`profile_format_error` returns `AppError::with_details("invalid_input", message, { "sourceFormat": source_format, "expectedFormats": ["refactor-native", "legacy-modern-fileStorage", "legacy-array"] })`.

### 4.2 Result Metadata & Aliases

Every preview/commit response object includes:

- `"success": true`
- `"preview": true` (on preview only)
- `"imported"`: object mapping each imported collection name to its row count, plus `"files": <restored_asset_count>`, optional `"unsupportedPromptOverrides"` (if > 0), optional `"conversation-notes"` / `"ooc-influences"` (legacy, if > 0), and `"presets"` aliased to the same count as `"prompts"` whenever `"prompts"` is present.
- `"sourceFormat"`: `"profile-v2"` | `"refactor-native"` | `"legacy-modern-fileStorage"` | `"legacy-array"`
- `"converted"`: `{ "applied": false }` for `profile-v2` and `refactor-native`; `{ "applied": true, "from": "<sourceFormat>", "to": "refactor-collections" }` for legacy formats.
- `"warnings"`: omitted when empty; array of warning objects when non-empty.

---

## 5. Native Collection Validation, Normalization & Commit

### 5.1 Strict Native Envelope Validation (`validate_native_profile_import`)

Before previewing or committing a `refactor-native` JSON or v1 ZIP envelope:

- `data.assets` MUST exist (else `invalid_input`: `"Native profile export is missing data.assets"`) and MUST be a JSON array (else `invalid_input`: `"Profile export data.assets must be a JSON array"`).
- Every collection in `contracts::profile_collections()` MUST exist in `collections` (except `"message-swipes"`, which is optional for backward compatibility with older exports) and MUST be a JSON array:
  - Missing required collection -> `invalid_input`: `format!("Native profile export is missing collection `{collection}`")`.
  - Present non-array collection -> `invalid_input`: `format!("Profile collection `{collection}` must be a JSON array")`.

Note: `preview_profile_collections_with_restored_assets` and `import_profile_collections_with_restored_assets_with_progress` themselves (also called by v2 and tests) support partial collection maps safely: absent collections are skipped (leaving existing user data untouched), present empty arrays clear that collection, and present non-arrays are rejected with `Profile collection \`{collection}\` must be a JSON array`.

### 5.2 Per-Collection Normalization (Native)

For each collection in `contracts::profile_collections()` present in `collections`:

1. Drop `Value::Null` entries from the row vector.
2. `"prompt-overrides"`:
   - Keep only object rows with a non-empty trimmed `key` (falling back to `id`).
   - Resolve key through `prompt_overrides::resolve_import_prompt_override_key(&key)`; if `None`, increment `unsupported_prompt_overrides` and skip.
   - Require non-empty trimmed `template` string; else increment `unsupported_prompt_overrides` and skip.
   - Deduplicate by resolved key (first wins); duplicates increment `unsupported_prompt_overrides` and skip.
   - Set both `id` and `key` to the resolved key; coerce `"enabled"` via `normalize_legacy_text_bool_fields`.
3. JSON field normalization:
   - `"characters"`: ensure `data` is a JSON object (if string, parse JSON and keep if object else `{}`; if missing or non-object, set `{}`).
   - All other collections: call `normalize_typed_json_fields(collection, object)?`.
4. `"connections"`:
   - On `Commit`: transform every row via `connection_secrets::prepare_connection_for_external_create(state, row)?` (drops masked secret placeholders, encrypts plaintext keys if present).
   - On `Preview`: verify every row is a JSON object (else `invalid_input`: `"Profile collection \`connections\` rows must be JSON objects"`) WITHOUT calling secret-key creation or mutating disk state.
5. `"app-settings"`:
   - Strip any imported row whose `id` satisfies `connection_secrets::is_reserved_app_settings_id`.
   - On `Commit`: append existing reserved rows currently stored in `state.storage.list("app-settings")?` so local device secrets/keys are never wiped.
6. `"extensions"`: force `"enabled": false` on every object row so imported JS/CSS never auto-runs without explicit user opt-in.
7. `"agents"`: run `connection_secrets::redact_agent_row_for_export(row)` on every row.
8. `"regex-scripts"`: drop any row whose `findRegex` is a string that fails the static ReDoS safety check:
   - Empty string is safe; non-string or absent `findRegex` is left untouched.
   - Reject if Unicode char length > 1000.
   - Reject trailing backslash, unclosed `[...]` character class (supporting leading `^`, leading `]`, and `\` escapes), unclosed/unbalanced `(...)` (supporting non-capturing/lookaround `(?...)` and named capture `(?<name>...)`).
   - Track star-height per atom/group: a quantified atom (`*`, `+`, `?`, `{n}`, `{n,}`, `{n,m}`, with optional lazy/possessive `?`/`+`) has height 1; a group's height is `inner_max_height + (1 if quantified else 0)`. Reject whenever any group or top-level star-height exceeds `1`.
   - Validate `{...}` quantifiers: must have closing `}`, non-empty ASCII digits for lower bound `lo <= 100`, optional `,` + finite upper bound `hi <= 100` (unbounded `{n,}` has infinite `hi` and is rejected).
9. Message swipe sidecar normalization:
   - If `"messages"` is present and `"message-swipes"` was not in `collections`, schedule an empty replacement for `"message-swipes"` so stale sidecars are cleared.
   - Call `message_swipes::normalize_message_rows_and_sidecars(messages, sidecars)?` and update both replacements and the `"message-swipes"` imported count.
10. Game-mode cleanup: call `crate::storage_commands::game_mode_removal::drop_game_mode_rows_from_profile_import(&mut replacements, &mut imported)`.

### 5.3 Atomic Commit & Rollback

On commit:

1. Stage all assets into a temporary staging directory under `<data_dir>` first (before any storage write).
2. Build the full replacement plan (so any validation/normalization error fails before touching storage or live assets).
3. Emit `progress.prepare("write", "Writing profile data")?`.
4. Call `state.storage.replace_all_many_and_then(plan.replacements, install_assets)?` so storage commits atomically with asset installation.
5. `finish_profile_import_assets`:
   - On `Ok`: `restored_assets.commit()` removes temp staging/backup dirs; attaches non-empty warnings to result.
   - On `Err`: `restored_assets.rollback()` restores any backed-up live assets and deletes newly installed ones. If rollback itself fails, returns `AppError::new("profile_import_rollback_failed", format!("{error}; additionally failed to roll back profile assets: {rollback_error}"))`.
6. Emit post-commit progress via `advance_untracked_after_commit` (delivery failures are logged as warnings and NEVER fail an already-committed import).

---

## 6. Managed Assets (`profile/assets.rs`)

### 6.1 Managed Directories & Path Validation

Allowed managed asset roots (relative to `data_dir`):
`avatars`, `sprites`, `backgrounds`, `entity-images`, `gallery`, `fonts`, `knowledge-sources`, `lorebooks/images`, `voice-notes`.

- `normalize_profile_path`: replaces `\` with `/`.
- `safe_profile_asset_path(value)`:
  - Normalizes backslashes to `/`.
  - Rejects absolute paths, `.` / `..` / prefix / root components, empty segments, any segment starting with `.`, empty result, or paths that do not start with one of the 9 allowed roots.
  - All rejections return `AppError::invalid_input("Invalid profile asset path")`.
- Skipped legacy/retired asset paths (ignored silently during JSON and ZIP import/preview, NOT rejected and NOT counted as warnings):
  - Any path under one of the 9 allowed roots containing a `.cleanup-backups` segment (and no empty/`..` segments).
  - Any path starting with `game-assets/` with at least 2 segments and no empty/`..` segments.
- Arbitrary dotfiles/hidden directories (e.g. `avatars/.secret`) are STILL rejected by `safe_profile_asset_path`.

### 6.2 Asset Scanning & Deterministic Export Visitor

- `profile_assets` (inline base64) and `profile_assets_manifest` (`size` in bytes): walk the 9 managed directories recursively, skipping missing roots, symlinks (directories and files), non-UTF-8 filenames, and dot-prefixed entries (`.marker`, `.cleanup-backups`, etc.). Paths are emitted with forward slashes (`/`).
- `visit_profile_export_assets`: walks the 9 directories in sorted lexical order, sorting directory entries by filename at every level, skipping symlinks and dot-prefixed entries, validating each file via `safe_profile_asset_path`, and invoking the visitor with `ProfileExportAsset { relative, absolute, bytes }`. Returns total visited file count.

### 6.3 Size Budgets & Streaming Enforcement

- `MAX_PROFILE_ASSET_BYTES = 256 * 1024 * 1024` (256 MiB per asset).
- `PROFILE_ARCHIVE_TOTAL_UNCOMPRESSED_LIMIT_BYTES = 1024 * 1024 * 1024` (1 GiB aggregate across all assets in an import).
- **Inline base64 assets** (JSON or ZIP manifest entries carrying `base64`, or `data` when legacy data field is enabled):
  - Strip optional `data:...,` prefix and trim whitespace.
  - Check encoded string length against `max_base64_encoded_len(limit)` (`(limit / 3) * 4 + (if limit % 3 == 0 { 0 } else { 4 })`) BEFORE decoding; reject with `AppError::invalid_input` mentioning `"is too large"`.
  - Decode standard base64 (`AppError::invalid_input(format!("Invalid profile asset data: {error}"))` on bad base64), then verify `decoded_len <= limit` (`Profile asset {name} is too large ({size} bytes; limit is {limit} bytes)`).
  - Add decoded byte length to aggregate counter; reject on overflow or exceeding aggregate cap (`Profile archive assets exceed the total uncompressed limit after {name} ({size} bytes; limit is {limit} bytes)`).
- **ZIP entry assets**:
  - Check declared entry size against `per_entry_limit`, charge declared size against `aggregate_limit`, compute `remaining_budget = aggregate_limit.saturating_sub(total_before_entry)`, and stream-copy using `per_entry_limit.min(remaining_budget)` as the hard streaming cap.
  - While streaming in chunks, cap each `read()` to `min(buffer.len(), (hard_limit - written) + 1)` so at most `hard_limit + 1` bytes are ever decompressed from a zip bomb, and check `written + read > hard_limit` BEFORE writing to the sink/file so zero over-budget bytes are written.
  - If actual copied bytes exceed declared size, charge the excess `(copied - declared_size)` against `aggregate_limit`.
  - Read errors return `AppError::invalid_input(format!("Could not read profile asset {entry_name}: {error}"))`.
- **Missing asset entries**:
  - Manifest must be a JSON array (`"Profile assets manifest must be an array"`), and each element must have a non-empty trimmed string `"path"` (`"Profile asset entry {index} is missing path"`).
  - If a JSON asset entry lacks `base64` (or `data` in legacy mode), emit warning `{ "type": "missing_asset", "path": path, "message": "Profile asset {path} is missing base64 data. Imported the rest of the profile without that asset." }` and continue.
  - If a ZIP asset entry lacks inline data AND no matching ZIP entry exists (case-insensitive lookup trying `<profile_prefix>/<normalized_path>` first, then `<normalized_path>`), emit warning `{ "type": "missing_asset", "path": path, "message": "Profile ZIP is missing {path}. Imported the rest of the profile without that asset." }` and continue.
  - When `raw_assets` is `None`, return `RestoredProfileAssets` with `restored = 0`, no transaction, no warnings (existing live assets remain untouched).

### 6.4 Transactional Asset Install & Rollback

- Creates two unique hidden sibling directories inside `data_dir`: `.profile-import-staging-<pid>-<nonce>-<attempt>` and `.profile-import-backup-<pid>-<nonce>-<attempt>`.
- All assets are written/streamed into `staging_root` first.
- `install()`: walks `staging_root` (ignoring symlinks); for each staged file, if the live target path exists (checked via `symlink_metadata` without following), moves the live target to `backup_root/<relative>`, then renames the staged file into `data_dir/<relative>`. Existing unmanaged or unmentioned files in managed directories are preserved (merge semantics). If any step fails, rolls back immediately (removing installed files in reverse order, restoring backed-up files in reverse order); if rollback fails, returns `profile_asset_rollback_failed`.
- `commit()`: marks finished and removes both `staging_root` and `backup_root`.
- `rollback()` / `Drop`: if not finished, removes installed files, restores backed-up files, cleans up `staging_root` (and `backup_root` when rollback succeeds).
- Directory removal uses a brief retry loop (up to 6 attempts with exponential backoff starting at 20 ms) on Windows transient lock errors (`ERROR_ACCESS_DENIED` 5, `ERROR_SHARING_VIOLATION` 32, `ERROR_DIR_NOT_EMPTY` 145), without retrying permanent errors.

### 6.5 Legacy Asset Path Rewriting

- Recursively walks JSON objects, arrays, and stringified JSON strings containing known old asset URL markers (`/api/avatars/file/`, `/api/backgrounds/file/`, `/api/gallery/file/`, `/api/sprites/file/`, `/api/agents/images/file/`, `agents/images/`, `/api/connections/images/file/`, `connections/images/`, and variants without leading `/api/`).
- Checks fields: `avatar`, `avatarPath`, `avatarUrl`, `imagePath`, `imageUrl`, `background`, `backgroundUrl`, `sprite`, `spritePath`, `spriteUrl`.
- Maps old URL/path prefixes (stripping query/hash and leading `/`, ignoring `data:`, `http://`, `https://`, `asset:`, `marinara-`):
  - `api/avatars/file/`, `avatars/file/`, `avatars/` -> `avatars/<tail>` -> inline `data:<mime>;base64,...` (if regular non-symlink file <= 32 MiB) + populates `avatarFilePath` and `avatarFilename` if absent.
  - `api/backgrounds/file/`, `backgrounds/file/`, `backgrounds/` -> `backgrounds/<tail>` -> `marinara-background:<percent_encoded_tail>`.
  - `api/gallery/file/`, `gallery/file/`, `gallery/` -> `gallery/<tail>` -> inline data URL (general fallback; gallery rows also handled explicitly by `legacy_profile_gallery_asset_for_path`).
  - `api/sprites/file/`, `sprites/file/`, `sprites/` -> `sprites/<tail>` -> inline data URL.
  - `api/agents/images/file/`, `agents/images/file/`, `agents/images/` -> `entity-images/agents/<tail>` -> `file_path_asset_url(&installed_path)` + populates `imageFilePath` and `imageFilename` if absent.
  - `api/connections/images/file/`, `connections/images/file/`, `connections/images/` -> `entity-images/connections/<tail>` -> `file_path_asset_url(&installed_path)` + populates `imageFilePath` and `imageFilename` if absent.
  - `api/lorebook-images/file/`, `lorebooks/images/file/`, `lorebooks/images/` -> `lorebooks/images/<tail>` -> `marinara-lorebook-image:<percent_encoded_tail>` + populates `imageFilePath` and `imageFilename` if absent.
- Reads bytes from `staging_root` if present there, else `state.data_dir`, verifying non-symlink regular file whose canonical path stays inside its allowed root, while always writing the post-install `state.data_dir` path into `*FilePath` / `file_path_asset_url`.
- `legacy_profile_gallery_asset_for_path`: resolves `gallery/...` paths existing in `staging_root` or `data_dir` into `{ asset_url: file_path_asset_url(&installed_path), absolute_path, filename }`.

---

## 7. Legacy Table & Legacy Array Migration (`profile/legacy.rs`)

### 7.1 Legacy Top-Level Array Conversion (`legacy_array_profile_tables`)

Recognizes optional top-level arrays under `data`:

- `characters` -> table `characters` (normalizes `avatarBase64` into `avatar`, `avatarPath`, `avatarUrl`; adds `data:image/png;base64,` prefix if not already starting with `data:`, removes `avatarBase64`).
- `personas` -> table `personas` (same `avatarBase64` normalization).
- `agents` -> table `agent_configs`.
- `themes` -> table `custom_themes`.
- `lorebooks` -> splits nested `entries` and `folders` arrays out of each parent row into `lorebook_entries` and `lorebook_folders`, assigning a generated `id` on parent if missing/blank and backfilling `lorebookId` on child rows if missing/blank.
- `presets` -> splits nested `groups`, `sections`, `choices` arrays out into `prompt_groups`, `prompt_sections`, `choice_blocks`, assigning `id` on parent if missing/blank and backfilling `presetId` on child rows if missing/blank.
- Non-array field or non-object row fails with `AppError::with_details("invalid_input", ..., { "sourceFormat": "invalid-legacy-array", "field": <field>, "index"?: <index> })`.
- Returns `Ok(None)` if none of the 6 fields are present.

### 7.2 Legacy Table-to-Collection Map

32 primary tables mapped in order:
`characters -> characters`, `character_groups -> character-groups`, `character_card_versions -> character-versions`, `personas -> personas`, `persona_groups -> persona-groups`, `lorebooks -> lorebooks`, `lorebook_entries -> lorebook-entries`, `lorebook_folders -> lorebook-folders`, `prompt_presets -> prompts`, `prompt_groups -> prompt-groups`, `prompt_sections -> prompt-sections`, `choice_blocks -> prompt-variables`, `prompt_overrides -> prompt-overrides`, `chat_presets -> chat-presets`, `agent_configs -> agents`, `agent_runs -> agent-runs`, `agent_memory -> agent-memory`, `custom_themes -> themes`, `installed_extensions -> extensions`, `api_connections -> connections`, `api_connection_folders -> connection-folders`, `chats -> chats`, `chat_folders -> chat-folders`, `messages -> messages`, `custom_tools -> custom-tools`, `regex_scripts -> regex-scripts`, `app_settings -> app-settings`, `chat_images -> gallery`, `character_images -> character-gallery`, `background_metadata -> background-metadata`, `knowledge_sources -> knowledge-sources`, `game_state_snapshots -> game-state-snapshots`.

6 auxiliary tables validated as arrays if present:
`lorebook_character_links`, `lorebook_persona_links`, `memory_chunks`, `conversation_notes`, `ooc_influences`, `message_swipes`.

Any present non-array primary or auxiliary table rejects the import with `AppError::invalid_input(format!("Legacy profile table \`{table}\` must be a JSON array"))` without modifying storage. Absent primary tables are skipped (partial-profile preservation); present empty tables explicitly clear their collection.

### 7.3 Per-Collection Legacy Transforms

1. Drop `Value::Null` rows.
2. `app-settings`: migrate non-empty trimmed `key` -> `id` if `id` is missing/blank; always remove `key`; strip reserved IDs and preserve existing reserved rows on Commit.
3. `agents`: redact secrets via `connection_secrets::redact_agent_row_for_export`.
4. `regex-scripts`: drop unsafe ReDoS patterns.
5. `characters`: ensure `data` is a JSON object (parse stringified JSON object or default to `{}`).
6. `character-versions`: on Commit, validate each row is a JSON object (`"Character version record must be a JSON object"`) and externalize inline media via `normalize_character_version_media(&state.data_dir, object, created_version_media)`. On any error before commit succeeds, roll back created version media files via `rollback_character_version_media_files(&state.storage, &created_version_media)`. After commit succeeds, enforce retention via `character_version_retention::prune_character_versions(state, Some(&version_character_ids))` and include `"versionRetention": { "affectedCharacters", "retainedPinned", "pruned" }`. On Preview, report `"versionRetention": { "affectedCharacters", "retainedPinned", "wouldPrune" }` via `preview_character_version_pruning` without writing any files.
7. `prompt-overrides`: same normalization as native (`unsupportedPromptOverrides` count).
8. `agent-runs`: compute `agent_run_config_info_from_rows(agent_configs)` and call `normalize_agent_run_row_fields`.
9. `lorebooks`: merge `lorebook_character_links` / `lorebook_persona_links` plus row-level `characterId`/`personaId`, coerce text arrays (`tags`, `characterIds`, `personaIds`) and text booleans (`isGlobal`, `enabled`, `recursiveScanning`, `excludeFromVectorization`), and union unique IDs into `characterIds`/`personaIds`.
10. `lorebook-entries`: coerce text booleans (`enabled`, `constant`, `selective`, `matchWholeWords`, `caseSensitive`, `useRegex`, `preventRecursion`, `locked`, `excludeFromVectorization`) and text arrays (`characterFilterIds`, `characterTagFilters`, `generationTriggerFilters`, `additionalMatchingSources`, `activationConditions`).
11. `chats`:
    - Attach `memory_chunks` grouped by `chatId` onto `row["memories"]`, setting `hasEmbedding` (non-empty `embedding` array) and `embeddingStatus` (`"vectorized"` or `"unavailable"`).
    - Attach normalized `conversation_notes` (`type: "note"`) and `ooc_influences` (`type: "influence"`, with `consumed` bool defaulting `false`) grouped by `targetChatId`/`target_chat_id` onto `row["notes"]`, appending to any existing array; report non-zero counts under `imported["conversation-notes"]` and `imported["ooc-influences"]`.
12. `messages`: attach `message_swipes` grouped by `messageId`, sorted by `index`, onto `row["swipes"]` and call `materialize_message_swipe_fields`. Also schedule `message-swipes` replacement + `normalize_message_swipe_replacements`.
13. `game-state-snapshots`: map snake_case aliases (`chat_id`, `message_id`, `swipe_index`, `present_characters`, `recent_events`, `player_stats`, `persona_stats`, `manual_overrides`, `created_at`) to camelCase when target absent, default `messageId` to `""` and `swipeIndex` to non-negative `i64` (default `0`), skip rows without `chatId` or failing `game_state_snapshots::normalize_tracker_snapshot`, preserving original `id` if present.
14. `gallery` / `character-gallery`: resolve gallery asset from `filePath`/`path`/`url`/`filename` (including bare filename -> `gallery/<name>`), replacing blank, `data:image/`, or legacy-path `url` with `asset_url`, setting `filePath` and backfilling `filename`. If no asset file found and both `url` and `filename` are blank, extract `filename` from non-`data:` `filePath`/`path`/`url`.
15. `extensions`: force `enabled: false`.
16. Generic JSON field normalization (`normalize_typed_json_fields` for non-character collections), connection normalization (Commit vs Preview), and recursive `normalize_legacy_profile_asset_paths` on every row.
17. Drop game-mode rows via `game_mode_removal::drop_game_mode_rows_from_profile_import`, add `files` count and `presets` alias.

---

## 8. v1 Profile ZIP Import (`profile/zip_import.rs`)

- Opens ZIP archive (`"Could not read profile ZIP: {error}"`), collects all entry names.
- Finds `marinara-profile.json` at root or under a folder prefix (`<prefix>/marinara-profile.json`), normalizing `\` and leading `/`. Missing -> `AppError::invalid_input("Profile ZIP is missing marinara-profile.json")`.
- Reads `marinara-profile.json` with a 1 GiB cap (`MAX_PROFILE_JSON_BYTES = 1024 * 1024 * 1024`), rejecting early if declared size exceeds cap (`"marinara-profile.json in profile ZIP is too large"`) and streaming JSON parse via `BufReader::new(entry.take(MAX_PROFILE_JSON_BYTES))`.
- Validates `"type": "marinara_profile"` and object `"data"`, extracts asset manifest from `data.fileStorage.files` falling back to `data.assets`, and dispatches `data.collections` (`RefactorNative`), `data.fileStorage.tables` (`LegacyFileStorage`), or `legacy_array_profile_tables` (`LegacyArray`).
- Uses `preview_profile_zip_assets` / `restore_profile_zip_assets` with the discovered `profile_prefix` and entry names list, passing `staging_root` to legacy normalization so staged assets are readable before install.

---

## 9. Progress Events (`ProfileImportProgress`)

When a progress callback is supplied, each emitted event is:

```json
{
  "type": "progress",
  "data": {
    "phase": "<phase>",
    "label": "<label>",
    "current": <usize>,
    "total": <usize >= 1>,
    "imported": { "<item>": <count>, ... },
    "item": "<optional item>"
  }
}
```

- `prepare(phase, label)`: emits without advancing `current` or setting `item`.
- `begin(total, phase, label)`: resets `current = 0`, `total = total.max(1)`, clears `imported`, emits without `item`.
- `advance` / `advance_counted`: saturating-adds `processed_count` clamped to `total`, updates `imported[item]` if `imported_count` is `Some`, emits with `item`.
- `advance_untracked`: advances `current` without inserting into `imported`.
- `advance_untracked_after_commit`: calls `advance_untracked` and logs any emission error via `log::warn!` instead of returning `Err`.
- Labels for collections use `format!("Importing {}", collection.replace('-', " "))`.
- Total items for native/legacy commit = `restored_assets + total_input_rows + 1` (the `+ 1` accounts for the final `"write"` step).
