# Rust Avatars, Fonts & Storage Command Wrappers Clean-Room Specification (`#1580` — TB-6b)

This specification defines the exact public and `pub(crate)` behavioral, security, filesystem, transaction/rollback, thumbnailing, and Tauri command contracts for 4 Rust modules under `src-tauri/src/commands/storage/`.

## Scope (4 files)

### Group A — Avatars & Fonts (2 files)

1. `src-tauri/src/commands/storage/avatars.rs`
2. `src-tauri/src/commands/storage/fonts.rs`

### Group B — Tauri Command Wrappers (2 files)

3. `src-tauri/src/commands/storage/commands/media.rs`
4. `src-tauri/src/commands/storage/commands/assets.rs`

## Global Constraints

- Exact Rust visibility (`pub(crate)` in `avatars.rs`/`fonts.rs`; `#[tauri::command] pub [async] fn` with exact parameter names/types in `commands/media.rs` and `commands/assets.rs`, since Tauri IPC maps JS camelCase keys to snake_case Rust parameter names!).
- Must pass `cargo test --workspace`, `cargo fmt --check`, and `DISCOVERY_CHECK_ALLOW_MISSING=1 pnpm check:deterministic`.
- Preserve ALL security, rollback, and reference-preservation invariants verbatim.
- No AI attribution anywhere in comments, docs, or code.

---

## Detailed File Specifications

### Group A — Avatars & Fonts

#### 1. `src-tauri/src/commands/storage/avatars.rs`

Constants:

- `AVATAR_THUMBNAIL_SIZES: &[u32] = &[64, 96, 128, 256]`
- `MAX_INLINE_AVATAR_THUMBNAIL_BYTES: usize = 20 * 1024 * 1024`

`pub(crate)` exports:

- `pub(crate) fn update_character_avatar(state: &AppState, collection: &str, id: &str, body: Value) -> AppResult<Value>`:
  - Loads existing record via `shared::get_required(state, collection, id)?`.
  - Persists avatar via `persist_avatar_image_upload(state, &format!("avatars/{}", safe_filename(collection)), id, &body, "avatar")?`.
  - If `collection == "characters"`, creates a `"manual"` character version snapshot (`"Avatar update"`) via `super::characters::create_character_version_snapshot_from_record`; on snapshot error, removes the newly stored file via `remove_copied_file_path` and returns error.
  - Patches `collection`/`id` with `{ avatar, avatarPath, avatarFilePath, avatarFilename, avatarUpdatedAt: now_iso() }`; on patch error, rolls back the character version snapshot (`rollback_character_version_snapshot`) and removes the newly stored file.
  - On success, calls `remove_avatar_file_preserving_persona_snapshots(state, collection, &previous)` and returns updated record.
- `pub(crate) fn remove_character_avatar(state: &AppState, id: &str) -> AppResult<Value>`:
  - Loads character; builds null-patch for non-null fields among `["avatar", "avatarPath", "avatarFilePath", "avatarFilename", "avatarUpdatedAt"]` plus removes `data.extensions.avatarCrop` (via `shared::normalize_character_data_for_storage`). If patch is empty, returns `previous` unchanged.
  - Creates `"manual"` version snapshot (`"Avatar removal"`), patches character (rolling back snapshot on failure), calls `remove_avatar_file(state, "characters", &previous)`, returns updated record.
- `pub(crate) fn remove_avatar_file(state: &AppState, collection: &str, record: &Value)`:
  - Removes avatar thumbnail files (both `{filename}.thumb.png` and legacy `{stem}.png` across `[64, 96, 128, 256]`) and removes managed file under `avatars/{safe_filename(collection)}`.
- `pub(crate) fn remove_character_avatar_file_if_unreferenced(state: &AppState, record: &Value)`:
  - Checks if canonical managed avatar path is referenced by any other row in `"characters"` (excluding `record.id`) or any row in `"character-versions"`. Deletes only if unreferenced; logs warning and skips on scan error.
- `pub(crate) fn remove_avatar_file_preserving_persona_snapshots(state: &AppState, collection: &str, record: &Value)`:
  - If `collection == "personas"`, scans `"messages"` for `extra.personaSnapshot` (handling both JSON object and JSON string `extra`) where `personaId == record.id` AND any of `avatarUrl`/`avatarPath`/`avatar` matches the persona's `avatar`/`avatarPath`/`avatarUrl` OR `avatarFilePath` matches. If referenced (or scan fails), skips deletion; otherwise calls `remove_avatar_file`.
- `pub(crate) fn avatar_thumbnail_file_path(state: &AppState, filename: Option<&str>, absolute_path: Option<&str>, source_url: Option<&str>, size: Option<u32>) -> AppResult<Value>`:
  - Default `size = 128`.
  - If `filename` or `absolute_path` non-blank: resolves canonical source inside `data_dir/avatars` (`absolute_path` takes priority, else `data_dir/avatars/characters/{safe_filename(filename)}`), then calls `avatar_thumbnail_path_for_source`.
  - Else if `source_url` non-blank: extracts inline `data:image/...` (also supporting `<scheme>://data:image/...`), decodes via `decode_image_payload(..., "avatarPath")`, validates resizable MIME (`png/jpeg/jpg/webp/gif`) and `<= 20 MiB`, caches under `data_dir/.avatar-thumbnails/{size}/inline/{sha256_hex(source_url)}.thumb.png`.
  - Else `invalid_input("Avatar filename or path is required")`. Returns `{ path }`.
- `pub(crate) fn avatar_thumbnail_path_for_source(state: &AppState, source: &Path, size: u32) -> AppResult<PathBuf>`:
  - Validates `size` in `[64, 96, 128, 256]` (`invalid_input("Unsupported avatar thumbnail size")`).
  - Canonicalizes source (missing -> `not_found("Avatar asset was not found")`), enforces containment inside `data_dir/avatars` (`invalid_input("Avatar thumbnail source is outside managed avatars")`).
  - Non-resizable extensions (not `png|jpg|jpeg|webp|gif`, e.g. `svg`/`avif`) return `Ok(source)`.
  - Cache target: `data_dir/.avatar-thumbnails/{size}/{relative_dir}/{filename}.thumb.png`. Returns cached target if `target.modified >= source.modified`; else decodes with `image::open`, thumbnails to `(size, size)`, saves PNG to temp `.{filename}.{new_id()}.tmp`, atomically replaces target.
- `pub(crate) fn update_npc_avatar(state: &AppState, chat_id: &str, body: Value) -> AppResult<Value>`:
  - Requires non-empty `name` containing at least one alphanumeric char (`"NPC name is required"` / `"NPC name is invalid"`).
  - Persists via `persist_avatar_image_upload(state, "avatars/npc", &format!("{chat_id}-{name}"), &body, "avatar")?`.
  - Removes older superseded files under `avatars/npc` matching prefix `{safe_filename("{chat_id}-{name}")}-` except `stored.filename`.
  - Returns `{ chatId, name, avatarPath, avatarFilePath, avatarFilename }`.
- `pub(crate) fn remove_npc_avatar_files_matching<F: Fn(&str) -> bool>(state: &AppState, matches: F)`: best-effort removes matching files directly under `data_dir/avatars/npc`.
- `pub(crate) fn remove_npc_avatar_files_for_chats(state: &AppState, chat_ids: &HashSet<String>)`: removes files prefixed with `{chat_id}-`.
- Include unit tests covering avatar upload/removal + snapshot rollback, persona snapshot preservation, character version reference preservation, file + inline avatar thumbnailing & invalidation, and NPC avatar superseding/chat cleanup.

#### 2. `src-tauri/src/commands/storage/fonts.rs`

Constants & statics:

- `FONT_EXTS: &[&str] = &["ttf", "otf", "woff", "woff2"]`
- `MAX_FONT_BYTES: usize = 10 * 1024 * 1024`
- `GOOGLE_FONTS_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"`
- Per-family in-flight download lock (`DOWNLOADING_GOOGLE_FONTS`) + metadata serialization lock (`GOOGLE_FONT_METADATA_LOCK`).

`pub(crate)` exports:

- `pub(crate) async fn fonts_call(state: &AppState, method: &str, rest: &[&str], body: Value) -> AppResult<Value>`:
  - `("GET", [])` -> list installed fonts from `data_dir/fonts` joined with `font-metadata.json`, hiding shadowed single legacy Google font files when sharded Google files exist for the same family, sorted by `family` ascending. Item JSON: `{ filename, family, url: "tauri-api:/fonts/file/{percent_encode_component(filename)}", absolutePath, weight, style, unicodeRange }`. Display name strips style/weight tokens (`regular`, `bold`, `italic`, `light`, `medium`, `semibold`, `black`, `thin`) and replaces `-`/`_` with spaces; infers weight (`thin`->100, `light`->300, `medium`->500, `semibold`->600, `bold`->700, `black`->900, else 400) and style (`italic` else `normal`).
  - `("GET", ["file", filename])` -> reads validated font file via `font_file_path`, returns `{ base64, contentType ("font/ttf"|"font/otf"|"font/woff"|"font/woff2"), filename }`.
  - `("POST", ["open-folder"])` -> opens `data_dir/fonts` (`explorer` on Windows, `open` on macOS, `xdg-open` on Linux, `unsupported_platform` error on Android/iOS), returns `{ ok: true, path }`.
  - `("POST", ["upload"])` -> `upload_font(state, body)`.
  - `("POST", ["google", "download"])` -> validates `family` (1..=100 chars, ASCII alphanumeric + space), acquires per-family `GoogleFontDownloadGuard` (conflict code `"font_download_conflict"`), fetches both CSS2 (`css2?family={encoded}:wght@400&display=swap`) and legacy CSS (`css?family={encoded}:400&display=swap`) with `GOOGLE_FONTS_USER_AGENT`, parses `@font-face` blocks pointing to `https://fonts.gstatic.com/`, chooses whichever CSS returned more faces (preferring CSS2 on tie), downloads & validates `wOF2` magic header & `<= 10 MiB`, atomically swaps managed Google files + updates `font-metadata.json` with full backup/rollback on failure (refusing to overwrite non-Google-managed files or ambiguous legacy single files without Google metadata -> `"font_download_conflict"`), returns `{ filename, family, url, files }`.
  - Fallback -> `AppError::new("route_not_found", format!("fonts route {method} /{} was not found", rest.join("/")))`.
- `pub(crate) fn upload_font(state: &AppState, body: Value) -> AppResult<Value>`:
  - Decodes `body.file` via `shared::decode_uploaded_file_value_with_limit(file, MAX_FONT_BYTES, "Font uploads must be 10 MiB or smaller")`.
  - Validates filename (`1..=200` chars, trimmed, ASCII `[A-Za-z0-9._-]`, no `..`/`/`/`\`, single path component), extension in `FONT_EXTS`, magic signature (`ttf`: `[0,1,0,0]` or `b"true"`, `otf`: `b"OTTO"`, `woff`: `b"wOFF"`, `woff2`: `b"wOF2"`), no existing file (`"font_upload_conflict"`).
  - Writes atomically, verifies via `list_fonts` (removing written file on failure), returns `{ filename, family, url, files: [installed] }`.
- `pub(crate) fn font_file_path(state: &AppState, filename: &str) -> AppResult<PathBuf>`:
  - Strict single normal component check, no `/` / `\` / `:` / `\0` / `.` / `..`, supported extension, exists, canonical path starts with canonical `data_dir/fonts` and is a file.
- Include unit tests covering font upload magic validation & conflict/traversal rejection, `font_file_path` security checks, Google CSS parsing & selection, managed Google font replacement/rollback & non-Google conflict protection, and weight/style/display-name inference.

---

### Group B — Tauri Command Wrappers

#### 3. `src-tauri/src/commands/storage/commands/media.rs`

All 52 `#[tauri::command]` wrapper functions delegating directly to storage submodules (preserving exact function names, `async` qualifiers, and snake_case parameter names):

- Sprites: `sprite_capabilities_command(state)`, `sprite_cleanup_status_command(state)`, `async sprite_generate_sheet_preview(state, body)`, `async sprite_generate_sheet(state, body)`, `sprite_cleanup(state, body)`, `sprite_list(state, character_id, owner_type)`, `sprite_export(state, character_id, owner_type, body)`, `sprite_upload(state, character_id, owner_type, body)`, `sprite_upload_bulk(state, character_id, owner_type, body)`, `sprite_delete(state, character_id, owner_type, expression)`, `sprite_cleanup_saved(state, character_id, owner_type, body)`, `sprite_cleanup_restore(state, character_id, owner_type, body)`.
- Images & Gallery: `avatar_generation_preview_command(state, body)`, `async avatar_generation_command(state, body)`, `async image_generate(state, body)`, `character_gallery_upload(state, character_id, body)`, `persona_gallery_upload(state, persona_id, body)`, `global_gallery_upload(state, folder_id, body)`, `chat_gallery_upload(state, chat_id, body)`, `gallery_file_path(state, filename)`.
- Connections & Auth: `async connection_test(state, id)`, `async connection_test_message(state, id)`, `async connection_test_image(state, id)`, `async connection_models(state, id)`, `async connection_diagnose_claude_subscription(state, id)`, `async connection_openrouter_login_start(state, id)` (`LoginMode::Callback`), `connection_openrouter_login_status(login_id)`, `async connection_openrouter_login_finish(state, login_id, code)`, `google_ai_plan_auth_status(state)`, `async google_ai_plan_login_start(state)` (`LoginMode::Callback`), `google_ai_plan_login_status(login_id)`, `async google_ai_plan_login_finish(state, login_id, code)`, `async google_ai_plan_disconnect(state)`, `connection_save_default_parameters(state, id, params)`.
- Personas, Avatars & Entity Images: `persona_activate(state, id)`, `character_avatar_upload(state, id, body)`, `character_avatar_remove(state, id)`, `avatar_thumbnail_file_path(state, filename, absolute_path, source_url, size)`, `character_restore_version(state, character_id, version_id)`, `persona_avatar_upload(state, id, body)`, `npc_avatar_upload(state, chat_id, body)`, `lorebook_image_upload(state, id, body)`, `agent_image_upload(state, id, body)`, `agent_type_image_upload(state, agent_type, body)`, `connection_image_upload(state, id, body)`.
- LLM & Local Sidecar: `async llm_complete(state, request, cancel_id)`, `async llm_embed(state, body)`, `async llm_stream_channel(state, stream_id, request, on_event: tauri::ipc::Channel<Value>) -> Result<(), AppError>`, `llm_stream_cancel(state, stream_id)`, `async llm_list_models(state, connection_id)`, `async local_sidecar_status(state)`, `local_sidecar_log_tail(state, max_lines)` (default 200), `async local_sidecar_update_config(state, body)`, `async local_sidecar_runtime_install(state, body)`, `async local_sidecar_download_curated(state, body)`, `async local_sidecar_list_huggingface_models(state, body)`, `async local_sidecar_download_custom(state, body)`, `async local_sidecar_download_cancel(state)`, `async local_sidecar_delete_model(state)`, `async local_sidecar_start(state)`, `async local_sidecar_stop(state)`, `async local_sidecar_restart(state)`, `async local_sidecar_test_message(state)`.

#### 4. `src-tauri/src/commands/storage/commands/assets.rs`

All 16 `#[tauri::command]` wrapper functions preserving exact names, `async` qualifiers, and snake_case parameter names:

- Backgrounds: `backgrounds_list(state)`, `backgrounds_tags(state)`, `background_upload(state, body)`, `background_delete(state, filename)`, `background_tags_update(state, filename, tags: Vec<String>)`, `background_rename(state, filename, name)`.
- Fonts: `async fonts_list(state)`, `async fonts_google_download(state, family)`, `async fonts_upload(state, body)`, `async fonts_open_folder(state)`.
- Managed Paths: `background_file_path(state, filename)`, `lorebook_image_file_path(state, filename)`, `managed_asset_thumbnail_file_path(state, kind, path, size)`.
- GIFs: `gif_config(state)`, `gif_update_config(state, body)`, `async gif_search(state, q: Option<String>, limit: Option<u32>, pos: Option<String>)` (populates `ParsedPath { parts: Vec::new(), query }` and calls `http::gifs_search`).
