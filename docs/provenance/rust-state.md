# Clean-Room Specification: Rust `AppState`, Worker Leases, Stream Cancellations & Startup Migrations

## Scope

This specification defines the clean-room rebuild of `src-tauri/src/state.rs` (which may optionally organize internal helpers into focused submodules under `src-tauri/src/state/`, such as `leases.rs` and `migrations.rs`, while preserving the exact `crate::state::AppState` public module boundary).

---

## 1. Public & Crate-Internal API (`crate::state::AppState`)

`AppState` derives `Clone` (cheap shallow clone sharing `Arc`-wrapped state) and exposes these exact public fields:

- `pub storage: FileStorage`
- `pub backgrounds: AssetService`
- `pub data_dir: PathBuf`
- `pub resource_dir: Option<PathBuf>`
- `pub default_data_roots: Vec<PathBuf>`

### 1.1 Constructors & Environment Discovery

- `#[cfg(feature = "desktop")] pub fn new(app: &AppHandle) -> AppResult<Self>`:
  - Resolves `data_dir` via `app.path().app_data_dir()` (mapping errors to `AppError::new("data_dir_error", error.to_string())`).
  - Resolves `default_data_roots`: `[<resource_dir>/resources/default-data (if resource_dir ok), <CARGO_MANIFEST_DIR>/resources/default-data]`.
  - Resolves `resource_dir` via `app.path().resource_dir().ok()`.
  - Delegates to `from_data_dir_with_resource_dir`.
- `pub fn from_data_dir(data_dir: impl Into<PathBuf>, default_data_roots: Vec<PathBuf>) -> AppResult<Self>`:
  - Calls `from_data_dir_with_resource_dir(data_dir, default_data_roots, None)`.
- `pub fn from_data_dir_with_resource_dir(data_dir: impl Into<PathBuf>, default_data_roots: Vec<PathBuf>, resource_dir: Option<PathBuf>) -> AppResult<Self>`:
  - Creates `data_dir` if missing (`std::fs::create_dir_all`).
  - Initializes `FileStorage::new(data_dir.join("data"))?` and `AssetService::new(data_dir.join("backgrounds"))?`.
  - Filters `default_data_roots` down to paths that currently exist on disk (`root.exists()`).
  - Seeds bundled defaults: calls `seed_bundled_defaults(&storage, root)?` for every existing default root; if none exist, calls `seed_bundled_defaults(&storage, Path::new(""))?`.
  - Constructs `AppState` and runs the ordered startup migration sequence (Section 4).
- `pub fn server_resource_dir() -> Option<PathBuf>`:
  - Reads `DE_KOI_RESOURCE_DIR`, falling back to `MARINARA_RESOURCE_DIR`; ignores empty values.
- `pub fn server_default_roots() -> Vec<PathBuf>`:
  - Returns candidate roots in priority order:
    1. If `server_resource_dir()` is `Some(dir)`: `dir/resources/default-data`, `dir/default-data`.
    2. If `std::env::current_exe()` has parent `exe_dir`: `exe_dir/resources/default-data`, `exe_dir/../share/de-koi/resources/default-data`.
    3. `<CARGO_MANIFEST_DIR>/resources/default-data`.

### 1.2 Background Asset Lookup

- `pub fn background_path(&self, path: &str) -> AppResult<PathBuf>`:
  - Computes managed path via `PathBuf::from(self.backgrounds.absolute_path_string(path)?)`.
  - If `managed.exists()`, returns `Ok(managed)`.
  - Otherwise checks `self.bundled_background_path(path)?`; if `Some(bundled)`, returns `Ok(bundled)`.
  - Otherwise returns `Ok(managed)`.
- `pub fn bundled_background_path(&self, path: &str) -> AppResult<Option<PathBuf>>`:
  - Validates `path` with `marinara_security::assert_relative_safe_path(path)?`.
  - Iterates `self.default_data_roots` in order; for each `<root>/backgrounds` that exists, verifies `assert_inside_dir(&bg_root, &relative)?` and returns `Ok(Some(candidate))` on the first existing regular file (`candidate.is_file()`). Returns `Ok(None)` if not found.

### 1.3 Caches & Serialization Locks

- `pub(crate) fn semantic_vectors(&self) -> AppResult<std::sync::MutexGuard<'_, SemanticVectorCache>>`:
  - Locks the shared `SemanticVectorCache`; on poison returns `AppError::new("lock_error", "Semantic vector cache lock poisoned")`.
- `pub(crate) fn query_embeddings(&self) -> AppResult<std::sync::MutexGuard<'_, QueryEmbeddingCache>>`:
  - Locks the shared `QueryEmbeddingCache`; on poison returns `AppError::new("lock_error", "Query embedding cache lock poisoned")`.
- `pub(crate) fn begin_query_embedding(&self, key: QueryEmbeddingKey) -> Option<QueryEmbeddingTicket>`:
  - Delegates to `QueryEmbeddingTicket::begin(&self.query_embeddings, key)`.
- `pub(crate) fn with_background_jobs_lock<T>(&self, operation: impl FnOnce() -> AppResult<T>) -> AppResult<T>`:
  - Acquires `background_jobs_lock` (poison -> `background_worker_lease_error`) and runs `operation()`.
- `pub(crate) fn with_message_mutations_lock<T>(&self, operation: impl FnOnce() -> AppResult<T>) -> AppResult<T>`:
  - Acquires `message_mutations_lock` (poison -> `AppError::new("lock_error", "Message mutation lock poisoned")`) and runs `operation()`.

---

## 2. Worker Leases

All three lease types serialize single-runtime ownership with TTL expiration, active-operation reference counting, and deferred release (an in-flight operation must keep the lease alive until it completes, and panic unwinding must always decrement `active_operations` via an RAII drop guard).

### 2.1 Memory Maintenance Worker Lease (TTL: 120 s)

- Error codes: lock poisoned -> `memory_maintenance_lease_error` (`"Memory maintenance worker lease is unavailable"`), lost/invalid lease -> `memory_maintenance_lease_lost` (`"Automatic memory maintenance is owned by another runtime"`).
- `pub(crate) fn acquire_memory_maintenance_worker(&self, worker_id: &str, lease_id: Option<&str>) -> AppResult<Option<String>>`:
  - When `lease_id` is `Some(req)`: renews only if an active lease exists with matching `worker_id` and `lease_id`, AND NOT (`expires_at <= now && active_operations == 0`). On renewal, sets `expires_at = now + 120s` and `release_requested = false`, returning `Ok(Some(lease_id))`; otherwise `Ok(None)`.
  - When `lease_id` is `None`: returns `Ok(None)` if an active lease exists with `expires_at > now || active_operations > 0`. Otherwise allocates a fresh `new_id()`, stores the lease (`expires_at = now + 120s`, `active_operations = 0`, `release_requested = false`), and returns `Ok(Some(new_lease_id))`.
- `pub(crate) fn release_memory_maintenance_worker(&self, worker_id: &str, lease_id: &str) -> AppResult<bool>`:
  - Returns `Ok(false)` if no lease exists or `worker_id`/`lease_id` do not match.
  - If `active_operations == 0`, removes the lease immediately; otherwise sets `release_requested = true`. Returns `Ok(true)`.
- `pub(crate) fn assert_memory_maintenance_lease(&self, lease_id: &str) -> AppResult<()>`:
  - Succeeds iff an active lease exists with `current.lease_id == lease_id && current.expires_at > Instant::now()`; otherwise returns `memory_maintenance_lease_lost`.
- `pub(crate) fn with_memory_maintenance_lease<T>(&self, lease_id: &str, operation: impl FnOnce() -> AppResult<T>) -> AppResult<T>`:
  - Checks active lease exists with `current.lease_id == lease_id && current.expires_at > Instant::now()`, else returns `memory_maintenance_lease_lost`.
  - Increments `active_operations` before dropping lock and executing `operation()`.
  - Via an RAII drop guard (panic-safe), decrements `active_operations` when `operation()` finishes and clears the lease if `active_operations == 0 && release_requested`.

### 2.2 Memory Capture Worker Lease (TTL: 30 s)

- Error codes: lock poisoned -> `memory_capture_lease_error` (`"Memory capture worker lease is unavailable"`), lost/invalid lease -> `memory_capture_lease_lost` (`"Automatic memory capture is owned by another runtime"`).
- `pub(crate) fn acquire_memory_capture_worker(&self, worker_id: &str, lease_id: Option<&str>) -> AppResult<Option<String>>`: same renewal/acquire rules as memory maintenance with 30 s TTL.
- `pub(crate) fn release_memory_capture_worker(&self, worker_id: &str, lease_id: &str) -> AppResult<bool>`: same immediate-or-deferred release rules.
- `pub(crate) fn with_memory_capture_lease<T>(&self, lease_id: &str, operation: impl FnOnce() -> AppResult<T>) -> AppResult<T>`: same lease check and RAII active-operation guard.

### 2.3 Per-Queue Background Worker Leases (TTL: 30 s)

- Keyed by queue name (`HashMap<String, BackgroundWorkerLease>`).
- Error codes: lock poisoned -> `background_worker_lease_error` (`"Background worker leases are unavailable"`), lost/invalid lease -> `background_worker_lease_lost` (`"This background queue is owned by another runtime"`).
- `pub(crate) fn acquire_background_worker(&self, queue: &str, worker_id: &str, lease_id: Option<&str>) -> AppResult<Option<String>>`:
  - When `lease_id` is `Some(req)`: renews only if a lease exists for `queue` with matching `worker_id` and `lease_id`, `!current.release_requested`, and NOT (`expires_at <= now && active_operations == 0`). Sets `expires_at = now + 30s` and returns `Ok(Some(lease_id))`; else `Ok(None)`.
  - When `lease_id` is `None`: returns `Ok(None)` if a lease exists for `queue` with `expires_at > now || active_operations > 0`. Otherwise inserts a fresh lease with `new_id()` and 30 s TTL and returns `Ok(Some(lease_id))`.
- `pub(crate) fn release_background_worker(&self, queue: &str, worker_id: &str, lease_id: &str) -> AppResult<bool>`:
  - Returns `Ok(false)` if no matching `(queue, worker_id, lease_id)` lease exists.
  - Removes immediately if `active_operations == 0`, else sets `release_requested = true`. Returns `Ok(true)`.
- `pub(crate) fn with_background_worker_lease<T>(&self, queue: &str, lease_id: &str, operation: impl FnOnce() -> AppResult<T>) -> AppResult<T>`:
  - Rejects with `background_worker_lease_lost` if no lease exists for `queue`, or `lease_id` mismatches, or `release_requested` is true, or `expires_at <= Instant::now()`.
  - Increments `active_operations`, runs `operation()` under an RAII drop guard that decrements `active_operations` and removes the queue entry if `active_operations == 0 && release_requested`.

---

## 3. LLM Stream Cancellation Registry

- Lock poison error: `AppError::new("llm_stream_cancel_error", "LLM stream cancellation registry is unavailable")`.
- Pending cancel TTL: `60s`. Pruning keeps entries where `now.saturating_duration_since(created_at) < 60s` (safe against future timestamps without panicking).
- `pub fn register_llm_stream(&self, stream_id: &str) -> AppResult<watch::Receiver<bool>>`:
  - Prunes expired pending cancellations.
  - Checks/removes `stream_id` from `pending`: `starts_cancelled = pending.remove(stream_id).is_some()`.
  - Creates `watch::channel(starts_cancelled)` and inserts `tx` into `active` under `stream_id`.
  - If `stream_id` was NOT already in `active` (`newly_active`), calls `self.storage.begin_foreground_activity()`.
  - Returns `Ok(rx)`.
- `pub fn unregister_llm_stream(&self, stream_id: &str)`:
  - Removes `stream_id` from both `active` and `pending`.
  - If it was removed from `active`, calls `self.storage.end_foreground_activity()`.
- `pub fn cancel_llm_stream(&self, stream_id: &str) -> AppResult<bool>`:
  - Prunes expired pending cancellations.
  - If `stream_id` is in `active`, sends `true` on its `watch::Sender<bool>` and returns `Ok(true)`.
  - Otherwise records `(stream_id, Instant::now())` in `pending` and returns `Ok(false)`.

---

## 4. Startup Migrations

### 4.1 One-Shot Migration Gating

- Flags live in `app-settings` row id `"startup-migrations"`, under `row["value"]` (accepting either a JSON object or a stringified JSON object; missing/malformed defaults to empty map).
- A migration key is considered applied iff `flags.get(key) == Some(&Value::Bool(true))`.
- `run_startup_migration_once(storage, key, migration)`:
  - If already applied, emits `log_span("startup", "startup.migration", started_at, "ok", { "migrationKey": key, "migrationStatus": "skipped" })` and returns `Ok(())`.
  - Otherwise runs `migration(storage)`; ONLY on `Ok(())` marks `flags[key] = true` via `storage.upsert_with_id("app-settings", "startup-migrations", json!({ "value": Value::Object(flags) }))?`. Failed runs are NOT marked applied so the next startup retries.
  - Emits `log_span("startup", "startup.migration", started_at, "ok" | "error", { "migrationKey": key, "migrationStatus": "run", "errorCode"?: error.code })`.

### 4.2 Exact Ordered Execution Sequence

During `from_data_dir_with_resource_dir`, after `seed_defaults`:

1. **`characterVersionInlineMediaV3`** (soft-fail):
   - Runs `startup_migrations::migrate_character_version_inline_media(storage, &state.data_dir)`.
   - On `Ok(())`: runs `cleanup_orphaned_character_version_media(&state.storage, &state.data_dir)?` (runs on every startup once ready) and sets `character_version_media_ready = true`.
   - On `Err(error)`: logs a warning (`code=...`) and sets `character_version_media_ready = false` (does NOT fail startup).
2. **`characterVersionRetentionV1`** (only when `character_version_media_ready`; hard-fail):
   - Runs `prune_character_versions(&state, None)?` and logs summary metrics.
3. **`storageJsonFieldsV1`** and **`localMediaReferencesV1`**:
   - When `character_version_media_ready == true`: each runs through `run_startup_migration_once` with `include_character_versions = true`.
   - When `character_version_media_ready == false`: each runs directly WITHOUT setting the completion marker, with `include_character_versions = false` (so unrelated collections still get repaired while `character-versions` waits for inline-media migration to succeed).
4. **`messagePromptSnapshotCompactionV1`** (hard-fail): compacts legacy prompt snapshots on `messages`.
5. **`nestedMessageSwipesV1`** (hard-fail): calls `message_swipes::migrate_nested_message_swipes`.
6. **`agentRunRowsV1`** (hard-fail): normalizes `agent-runs` rows using `agents` config metadata.
7. **`legacyChatGroupRootsV1`** (hard-fail): backfills `groupId` on ungrouped root chats referenced by sibling chats' `groupId`.
8. **`legacyChatGalleryFilesV1`** (hard-fail): recovers legacy `gallery/<chatId>/*` image files into flat `gallery/` with `gallery` storage records.
9. **`inlineImageReferencesV1`** (hard-fail): calls `startup_migrations::migrate_inline_image_references(storage, &state.data_dir)`.
10. **`orphanedMemoryJobsV1`** (hard-fail): calls `chats::prune_orphaned_memory_jobs(storage)`.
11. **`orphanedKnowledgeEdgesV1`** (hard-fail): calls `knowledge_edges::prune_orphaned_edges(storage)`.
12. **`lorebookSelectiveLogicV1`** (hard-fail): calls `startup_migrations::keep_all_secondary_keys_for_authored_lorebook_entries`.
13. **`cardRegexApplyModeV1`** (hard-fail): calls `startup_migrations::restore_card_regex_apply_modes`.
14. **`storedCopyTrimV1`** (soft-fail, logs warning): calls `stored_copy_trim::trim_stored_copies(&state)`.
15. **`compactStoredVectorsV1`** (soft-fail, logs warning): calls `stored_vector::compact_stored_vectors(storage)`.
16. **`removeGameModeV1`** (soft-fail, logs warning): calls `game_mode_removal::remove_game_mode_data(&state)`.
17. **`retireGameAssetLibraryV1`** (soft-fail, logs warning): calls `game_mode_removal::retire_game_asset_library(&state)`.

### 4.3 Migration Details

- **`migrate_storage_json_fields(storage, include_character_versions)`**:
  - Iterates `contracts::startup_json_repair_collections()` (skipping `"character-versions"` when `!include_character_versions`).
  - For `"characters"`: ensures `row["data"]` is a JSON object (if string, parses JSON and keeps if object else `{}`; if non-object or absent, sets `{}`).
  - For `"game-state-snapshots"`: repairs `personaStats` before typed JSON repair — leaves `null` or array untouched; parses stringified JSON array/null; blank string or invalid/non-array value becomes `null`.
  - For all non-`"characters"` collections: calls `repair_typed_json_fields_for_startup(collection, object)?`.
  - Calls `storage.replace_all(collection, normalized_rows)?` ONLY if at least one row changed.
- **`compact_message_prompt_snapshots(storage)`**:
  - For each object row in `"messages"`, runs `normalize_typed_json_fields("messages", object)?` and `compact_message_legacy_prompt_snapshots(object)`. Writes back via `replace_all` only if any row changed.
- **`migrate_agent_run_rows(storage)`**:
  - Builds config lookup via `agent_run_config_info_from_rows(storage.list("agents")?)`, runs `normalize_agent_run_row_fields(&mut row, &configs)` on every row in `"agent-runs"`, writes back only if any row changed.
- **`migrate_legacy_chat_group_roots(storage)`**:
  - Collects all non-empty trimmed `groupId` values referenced across `"chats"`.
  - For any chat row whose non-empty trimmed `id` is in that set AND whose own `groupId` is missing or blank, sets `groupId = id`. Writes back only if any row changed.
- **`migrate_local_media_references(storage, data_dir, include_character_versions)`**:
  - Processes 8 collections (skipping `"character-versions"` when `!include_character_versions`):
    - `"characters"` -> `avatars/characters`, primary `avatarPath`, mirrors `["avatar", "avatarUrl"]`, filePath `avatarFilePath`, filename `avatarFilename`, stored as `file_path_asset_url`.
    - `"character-versions"` -> `avatars/characters`, same fields/value.
    - `"personas"` -> `avatars/personas`, same fields/value.
    - `"character-groups"` -> `avatars/character-groups`, same fields/value.
    - `"persona-groups"` -> `avatars/persona-groups`, same fields/value.
    - `"lorebooks"` -> `lorebooks/images`, primary `imagePath`, mirrors `["imageUrl"]`, filePath `imageFilePath`, filename `imageFilename`, stored as `marinara-lorebook-image:<percent_encoded_filename>`.
    - `"agents"` -> `entity-images/agents`, primary `imagePath`, mirrors `["imageUrl"]`, filePath `imageFilePath`, filename `imageFilename`, stored as `file_path_asset_url`.
    - `"connections"` -> `entity-images/connections`, same fields/value as agents.
  - Also processes `"chats"` `metadata.background` -> `backgrounds`, stored as the managed filename only.
  - Local path detection ignores empty, `data:`, `blob:`, `tauri-api:`, `marinara-`, `https://`, and `http://` (except `http://asset.localhost/`). Recognizes `asset://localhost/<percent-encoded>`, `http://asset.localhost/<percent-encoded>`, `file://<percent-encoded>` (stripping leading `/` before `X:` on Windows), and absolute filesystem paths (`/`, `\\`, `X:\`, `X:/`).
  - Supported image extensions (case-insensitive): `png`, `jpg`, `jpeg`, `webp`, `gif`, `avif`, `svg`.
  - If source is a regular file with a supported extension:
    - If already canonical-inside `<data_dir>/<folder>`, reuses in place; otherwise copies into `<data_dir>/<folder>` using `safe_filename(hint)` (hint priority: `data.name`, `name`, `id`, source filename, collection name; appending source extension if missing) and `unique_file_path`.
    - For folders starting with `"avatars/"`, runs `optimize_managed_avatar_file(&target)` (logging warning on failure rather than aborting startup).
    - Updates primary field, any mirror fields already present on the object, filePath field, and filename field. Writes back only if any row changed.
- **`recover_legacy_chat_gallery_files(storage, data_dir)`**:
  - Scans `<data_dir>/gallery` for subdirectories whose trimmed name matches an existing chat ID in `"chats"`.
  - For each supported image file inside `<data_dir>/gallery/<chat_id>/`:
    - Skips if an existing `"gallery"` row for that `chatId` already references `legacyFilePath == "<chat_id>/<filename>"` or `filePath == <source_path>`.
    - Copies file to `<data_dir>/gallery/<unique safe_filename(chat_id-filename)>`, creates `"gallery"` record (`chatId`, `filePath`, `filename`, `url: file_path_asset_url(&target)`, `legacyFilePath`, and `null` for `prompt`/`provider`/`model`/`width`/`height`). If `storage.create` fails, removes the copied target file and returns the error.
    - Removes the legacy source file (logging warning on error) and attempts `fs::remove_dir` on the subdir if now empty.
  - Calls `storage.flush()?` after scanning.
