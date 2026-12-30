# Rust Core, Assets & Storage Media Clean-Room Specification (`#1580` — TB-6a)

This specification defines the exact public and `pub(crate)` behavioral, security, filesystem, image-processing, and error contracts for 7 Rust modules across `src-tauri/crates/core/`, `src-tauri/crates/assets/`, and `src-tauri/src/commands/storage/`.

## Scope (7 files)

### Group A — Workspace Crates (`core` & `assets`, 2 files)

1. `src-tauri/crates/core/src/lib.rs`
2. `src-tauri/crates/assets/src/lib.rs`

### Group B — Storage Media & Image Modules (`src-tauri/src/commands/storage/`, 5 files)

3. `src-tauri/src/commands/storage/backgrounds.rs`
4. `src-tauri/src/commands/storage/images.rs`
5. `src-tauri/src/commands/storage/lorebook_images.rs`
6. `src-tauri/src/commands/storage/managed_thumbnails.rs`
7. `src-tauri/src/commands/storage/media_uploads.rs`

## Global Constraints

- Exact Rust visibility (`pub` in crates, `pub(crate)` in `src-tauri/src/commands/storage/`) and signatures required by all existing callers and workspace tests.
- Must pass `cargo test --workspace`, `cargo fmt --check`, and `DISCOVERY_CHECK_ALLOW_MISSING=1 pnpm check:deterministic` (including `check:windows-rust-paths` and `check:rust-structure`).
- Preserve ALL security invariants verbatim:
  - Symlink rejection and canonical path containment (`assert_inside_dir`, `assert_relative_safe_path`, `fs::symlink_metadata`, `is_path_inside_dir`).
  - SVG active-content XSS filter (XML numeric entity decoding, dangerous elements across XML namespaces, `on*=` event handlers, `javascript:`/`vbscript:`/`data:text/html`/`data:image/svg+xml`/`data:application/xhtml+xml`, `animate`/`set` `href`, `<!ENTITY`, `<?xml-stylesheet`).
  - Background upload triple-match validation (file extension, MIME content type, AND `image::guess_format` + `load_from_memory_with_format`).
  - Image decode bounds on generated backgrounds (`8192` max edge, `50_000_000` max pixels, `256 MiB` alloc limit).
  - Atomic file writes (`write_managed_file_atomically` or temp-file + replace on Windows/Unix).
- No AI attribution anywhere in comments, docs, or code.

---

## Detailed File Specifications

### Group A — Workspace Crates

#### 1. `src-tauri/crates/core/src/lib.rs`

Public exports:

- `pub type AppResult<T> = Result<T, AppError>;`
- `#[derive(Debug, Clone, Serialize)] pub struct AppError { pub code: String, pub message: String, #[serde(skip_serializing_if = "Option::is_none")] pub details: Option<Value> }`
  - `AppError::new(code: impl Into<String>, message: impl Into<String>) -> Self` (`details: None`)
  - `AppError::with_details(code: impl Into<String>, message: impl Into<String>, details: impl Into<Value>) -> Self`
  - `AppError::invalid_input(message: impl Into<String>) -> Self` (`code = "invalid_input"`)
  - `AppError::not_found(message: impl Into<String>) -> Self` (`code = "not_found"`)
  - `AppError::conflict(message: impl Into<String>) -> Self` (`code = "conflict"`)
  - `AppError::io(error: std::io::Error) -> Self` (`code = "io_error"`, `message = error.to_string()`, `details = Some(error.kind().to_string().into())`)
- Trait impls on `AppError`:
  - `Display`: `write!(f, "{}: {}", self.code, self.message)`
  - `std::error::Error`
  - `From<std::io::Error>` -> `Self::io(value)`
  - `From<serde_json::Error>` -> `Self::new("json_error", value.to_string())`
- Utility functions:
  - `pub fn new_id() -> String` — `Uuid::new_v4().to_string()`
  - `pub fn now_millis() -> u128` — `SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or_default()`
  - `pub fn now_iso() -> String` — `chrono::Utc::now().to_rfc3339()`
  - `pub fn ensure_object(value: Value) -> AppResult<serde_json::Map<String, Value>>` — `Object(map) => Ok(map)`, `Null => Ok(Map::new())`, else `Err(AppError::invalid_input("Expected a JSON object payload"))`.

#### 2. `src-tauri/crates/assets/src/lib.rs`

Constants:

- `MANAGED_GAME_ASSET_CATEGORIES = &["music", "sfx", "ambient", "sprites", "backgrounds"]`
- `MAX_TEXT_ASSET_BYTES = 10 * 1024 * 1024` (10 MiB)
- `MAX_MEDIA_ASSET_BYTES = 75 * 1024 * 1024` (75 MiB)
- Generated background cover-resize: `1280 x 720` (`FilterType::Lanczos3`), `MAX_GENERATED_BACKGROUND_DIMENSION = 8192`, `MAX_GENERATED_BACKGROUND_PIXELS = 50_000_000`, `MAX_GENERATED_BACKGROUND_ALLOC_BYTES = 256 * 1024 * 1024`, resize extensions: `["png", "jpg", "jpeg", "webp"]`.
- Allowed extensions:
  - `RASTER_IMAGE_EXTENSIONS`: `["png", "jpg", "jpeg", "webp", "gif", "avif"]`
  - `SPRITE_IMAGE_EXTENSIONS`: `["png", "jpg", "jpeg", "webp", "gif", "avif", "svg"]`
  - `AUDIO_EXTENSIONS`: `["mp3", "ogg", "wav", "flac", "m4a", "aac", "opus", "webm"]`
  - `TEXT_EXTENSIONS`: `["txt", "md", "markdown", "json", "jsonl", "yaml", "yml", "csv", "log", "js", "ts", "tsx", "css", "html"]`

`#[derive(Clone)] pub struct AssetService { root: PathBuf }`
Public methods:

- `pub fn new(root: impl Into<PathBuf>) -> AppResult<Self>`: creates dir if needed and canonicalizes `root`.
- `pub fn root(&self) -> &Path`
- `pub fn seed_missing_from(&self, seed_root: &Path) -> AppResult<()>`: recursively copies missing files/dirs from `seed_root` into `self.root`, skipping symlinks (`fs::symlink_metadata`) and not overwriting existing files.
- `pub fn absolute_path(&self, path: &str) -> AppResult<PathBuf>`: `assert_inside_dir(&self.root, &assert_relative_safe_path(path)?)`.
- `pub fn absolute_path_string(&self, path: &str) -> AppResult<String>`
- `pub fn list(&self, subfolder: Option<&str>) -> AppResult<Vec<Value>>`: lists entries in `subfolder` (or root if `None`/blank), returns `Ok(Vec::new())` if dir doesn't exist, skips symlinks / dotfiles / `manifest.json` / `meta.json`, sorts folders before files then by `name` lexicographically. Each entry JSON: `{ path, absolutePath, name, type: "folder"|"file", isDirectory, ext (".png" or ""), size (0 for dirs), modified (RFC3339) }`.
- `pub fn tree(&self) -> AppResult<Value>`: recursive tree rooted at `"game-assets"`. Folder node: `{ name, path, type: "folder", children, size: 0, modified, absolutePath, native?: true (if top-level managed category), description?: string }`. Skips symlinks, dotfiles, `manifest.json`, and `meta.json`.
- `pub fn manifest(&self) -> AppResult<Value>`: `{ scannedAt, count, root, assets, byCategory }`. Scans files under managed categories (`segments.len() >= 2`) with supported manifest extensions (audio for music/sfx/ambient, sprite images for sprites, raster images for backgrounds). Music tag rule: if `category == "music"` and `segments.len() == 3` and `segments[1]` is `"exploration"` (`"tense"`), `"dialogue"` (`"calm"`), `"combat"` (`"intense"`), or `"travel_rest"` (`"calm"`), tag is `music:{state}:custom:{intensity}:{name}`; otherwise `stem_path.replace('/', ":")`. Entry JSON: `{ tag, category, subcategory, name, path, absolutePath, ext }`.
- `pub fn manifest_with_backgrounds(&self, backgrounds: &AssetService) -> AppResult<Value>`: includes `backgroundRoot` and appends raster images from `backgrounds` under tag `backgrounds:user:{stem_path_colon}`, `path: "__user_bg__/{rel}"`, `subcategory: "user"` or `"user/{dir}"`, `managedSource: "backgrounds"` (skipping tags already in `assets`).
- `pub fn set_folder_description(&self, path: &str, description: &str) -> AppResult<Value>`: requires existing directory; stores trimmed non-empty description in root `meta.json` under `rel` key (or removes key & deletes empty `meta.json`), cleans legacy per-folder `meta.json`'s `"description"` key; returns `{ path, description }`. Reading description checks root `meta.json` first, falling back to folder's `meta.json`.
- `pub fn read_text(&self, path: &str) -> AppResult<String>` / `pub fn write_text(&self, path: &str, content: &str) -> AppResult<()>`: validates `TEXT_EXTENSIONS` (`"Only text asset files can be edited as text"`) and `MAX_TEXT_ASSET_BYTES` (`"Text asset is too large to read"` / `"Text asset is too large to write"`).
- `pub fn create_folder(&self, path: &str) -> AppResult<()>`: rejects existing path with `AppError::conflict("Asset folder already exists")`.
- `pub fn remove_folder(&self, path: &str, recursive: bool) -> AppResult<()>`: rejects root (`"Game asset root folder cannot be deleted"`) and top-level managed categories (`"Managed game asset category folders cannot be deleted"`), requires existing dir (`not_found` / `invalid_input`), deletes dir and prunes root `meta.json` subtree (`rel` and `rel/...`).
- `pub fn remove_file(&self, path: &str) -> AppResult<()>`: rejects root/managed categories, requires existing file (`not_found` / `invalid_input`), deletes file.
- `pub fn rename(&self, path: &str, new_name: &str) -> AppResult<Value>`: rejects `/` / `\` / empty (`"Invalid asset name"`), sanitizes filename, checks `assert_inside_dir`, rejects existing target with `conflict("Asset already exists")`, renames, moves root `meta.json` subtree if folder, returns `{ path }`.
- `pub fn copy_to_folder(&self, path: &str, target_folder: &str) -> AppResult<Value>` / `pub fn move_to_folder(&self, path: &str, target_folder: &str) -> AppResult<Value>`: rejects copying/moving a folder into itself or subfolder, ensures unique target path (`stem-1.ext` .. `stem-9999.ext`), updates root `meta.json` subtree on folder move, returns `{ path }`.
- `pub fn write_upload(&self, category: &str, subcategory: Option<&str>, file: &Value) -> AppResult<Value>`:
  - Validates `category` in `MANAGED_GAME_ASSET_CATEGORIES` (`"Invalid game asset category"`).
  - Extracts & sanitizes `file.name`, validates extension against category's allowed media list OR `TEXT_EXTENSIONS` (`"Can't upload .{ext} files to {category}"`).
  - Validates optional `subcategory` via `assert_relative_safe_path` BEFORE image decoding!
  - Decodes `file.base64` with `STANDARD`. For text uploads: enforces `<= MAX_TEXT_ASSET_BYTES` (`"Text asset is too large to upload"`) and valid UTF-8 (`"Text asset upload must be valid UTF-8"`). For media uploads: enforces `<= MAX_MEDIA_ASSET_BYTES` (`"Uploaded file is too large"`).
  - If `category == "backgrounds"`, not a text upload, and any `/`/`\`-split segment of `subcategory` equals `"generated"` (exact segment, no whitespace trimming): cover-resizes image to `1280x720` (`Lanczos3`), checking format in PNG/JPEG/WebP (`"Generated background uploads support PNG, JPEG, and WebP"`), reading header dimensions first (`> 8192` or `> 50_000_000` pixels -> `"Generated background dimensions are too large"`), applying decode limits (`256 MiB`).
  - Writes to unique target under `category[/subcategory]` and returns `{ uploaded: true, item }`.
- `pub fn delete_many(&self, paths: &[String]) -> Value`: returns `{ succeeded, failed: [{ path, error }] }`.
- `pub fn copy_many(&self, paths: &[String], target_folder: &str) -> Value` / `pub fn move_many(&self, paths: &[String], target_folder: &str) -> Value`: returns `{ succeeded, failed: [{ path, error }], targetFolder }`.
- `pub fn file_info(&self, path: &str) -> AppResult<Value>`: `{ name, path, absolutePath, size, format (lowercase ext or null), modified, created, width?, height? }` (populates `width`/`height` via `image::image_dimensions` for raster images).
- Include comprehensive `#[cfg(test)] mod tests` covering every invariant above (text/media uploads, symlink escape rejection, generated background cover resize & bounds, folder metadata CRUD/rename/move/delete, manifest music tags & user backgrounds, bulk operations).

---

### Group B — Storage Media & Image Modules (`src-tauri/src/commands/storage/`)

#### 3. `src-tauri/src/commands/storage/backgrounds.rs`

`pub(crate)` exports:

- `pub(crate) fn backgrounds_call(state: &AppState, method: &str, rest: &[&str], body: Value) -> AppResult<Value>`
  - Routes:
    - `("GET", [])` -> list user backgrounds (`state.backgrounds.list(None)`, skipping folders) joined with `"background-metadata"` rows by `filename`, followed by built-in backgrounds from `state.default_data_roots` (`<root>/backgrounds`, read-only, sorted, supported background extensions only, user filename hides built-in of same name, tags loaded from optional `<dir>/meta.json`, includes `editable: false, deletable: false, renameable: false`, `source: "built_in"`).
    - `("GET", ["tags"])` -> sorted deduplicated `Vec<String>` of tags across `"background-metadata"` (`BTreeSet`).
    - `("GET", ["file-path", encoded])` -> `{ path: state.background_path(&decode_path(encoded))?.to_string_lossy() }`.
    - `("POST", ["upload"])` -> `decode_uploaded_image_file(&body)?`, triple-validate (`supported_background_extension`: png/jpg/jpeg/webp/gif; `supported_background_content_type_extension`: image/png, image/jpeg, image/jpg, image/webp, image/gif; `image::guess_format` + `image::load_from_memory_with_format`; all three must agree treating `jpeg == jpg`; else `AppError::invalid_input("Background uploads support PNG, JPEG, GIF, and WebP files")`). Write atomically with safe unique filename, upsert `"background-metadata"`, return `{ success: true, filename, url: "marinara-background:{filename}", originalName, tags: [], item }`.
    - `("PATCH", [id, "rename"])` -> decode `id`, require `name`, compute safe rename filename (preserving current ext if requested has none), remove managed thumbnails (`ManagedThumbnailKind::Background`), rename file to unique path, migrate `"background-metadata"` (deleting old row if it had an `id`, preserving `originalName` and `tags`), return `{ success: true, oldFilename, filename, url, item }`.
    - `("PATCH", [id, "tags"])` -> decode `id`, verify actual background file exists on disk BEFORE touching metadata (`AppError::not_found("Background was not found")`), normalize tags (trimmed lowercase, keep `[a-z0-9 _-]`, non-empty, `<= 40` chars, deduplicated preserving order), upsert metadata, return `{ tags, item }`.
    - `("DELETE", [id])` -> decode `id`, remove managed thumbnails, `state.backgrounds.remove_file(&filename)?`, delete metadata row if present, return `{ deleted: true, filename }`.
    - Fallback -> `AppError::new("route_not_found", format!("Unknown backgrounds route: {method} /{}", rest.join("/")))`.
- `pub(crate) fn import_background_file(state: &AppState, source: &Path) -> AppResult<String>`: validates supported background extension on filename, reads bytes, writes atomically into backgrounds library, upserts `"background-metadata"` with `source: "user"`, returns stored filename.
- Background item JSON shape: `{ id: filename, filename, name: filename, path: filename, absolutePath, url: "marinara-background:{filename}", originalName, tags, source: "user"|"built_in", type: "file", isDirectory: false, size, modified }` (built-in omits `modified` and adds `editable: false, deletable: false, renameable: false`).
- Include unit tests covering upload validation (PNG ok, SVG/AVIF/spoofed MIME/corrupt bytes rejected), tag update on missing file rejected without creating metadata, rename migrating metadata & thumbnails, delete cleaning thumbnails & metadata, and built-in background listing & user override.

#### 4. `src-tauri/src/commands/storage/images.rs`

Submodule wiring & re-exports (MUST match exact paths & names):

- `#[path = "images/codex_subscription.rs"] mod codex_subscription;`
- `#[path = "images/providers/mod.rs"] mod providers;`
- `pub(crate) use providers::{ automatic1111_sdapi_url as image_sdapi_url, connection_base_url as image_connection_base_url, generate_image_with_connection, generate_image_with_options, image_extension_from_mime_type, image_model as image_generation_model, image_source as image_generation_source, is_openai_gpt_image_model, ImageGenerationOptions };`

`pub(crate)` exports:

- `pub(crate) struct ImagePromptOverride { pub(crate) prompt: String, pub(crate) negative_prompt: Option<String>, pub(crate) has_negative_prompt: bool }`
- `pub(crate) fn avatar_generation_prompt_id(name: &str) -> String`: lowercase alphanumeric or `-`, trimmed of `-`, prefixed with `"avatar-"`.
- `pub(crate) fn avatar_generation_prompt(body: &Value) -> String`: `"Portrait avatar of {name}. {appearance}. Centered bust portrait, expressive face, clean background, high detail, polished character art."` (fallbacks `"Character"`, `"distinctive character portrait"`).
- `pub(crate) fn image_dimension(body: &Value, key: &str, fallback: u64) -> u64`: `u64` in `128..=4096` else `fallback`.
- `pub(crate) fn avatar_generation_preview(state: &AppState, body: Value) -> AppResult<Value>`: validates `connectionId` has `provider == "image_generation"` (`"Selected connection is not an image-generation connection"`), compiles avatar prompt using connection `defaultParameters.imageGeneration` defaults (for `automatic1111`/`drawthings` -> `"automatic1111"`, `comfyui`/`runpod_comfyui` -> `"comfyui"`, `novelai` -> `"novelai"`) and style profile (priority: `body.styleProfileId` -> `connection_defaults.style_profile_id` -> `body.styleProfiles.defaultProfileId` -> `"auto"`, looked up in `body.styleProfiles.profiles` by slugged id else built-in profiles: `anime`, `danbooru`, `realistic`, `photorealistic`, `cinematic`, `digital-painting`/`digital_painting`, `painterly`, `z-image-turbo`/`z_image_turbo`, default/auto). Merges positive parts (`positive_tags`, `avatar_subject_tags`, `prompt_prefix`, `avatar_generation_prompt`) with `", "` and negative parts (`negative_tags`, `negative_prompt_prefix`, `body.negativePrompt ?? body.negative_prompt`) with `", "`. Returns `{ items: [{ id, kind: "avatar", title: "Avatar: {name}", prompt, negativePrompt, width (default 768), height (default 1024) }] }`.
- `pub(crate) fn image_prompt_override(body: &Value, id: &str) -> Option<ImagePromptOverride>`: searches `body.promptOverrides` array for matching `item.id == id` with non-empty trimmed `prompt`; reads `negativePrompt` or `negative_prompt` (setting `has_negative_prompt: true` whenever string field is present even if empty).
- `pub(crate) fn prompt_override(body: &Value, id: &str) -> Option<String>`
- `pub(crate) fn negative_prompt_override(body: &Value, id: &str) -> Option<String>`: `Some(negative_prompt.unwrap_or_default())` when `has_negative_prompt`, else `None`.
- `pub(crate) fn image_generation_options(body: &Value) -> ImageGenerationOptions`: reads `negativePrompt`/`negative_prompt`, `referenceImage` + `referenceImages` (trimmed non-empty), `transparentBackground`/`transparent_background`/`nativeTransparentPng` (default `false`), `apply_prompt_defaults: true`.
- `pub(crate) fn percent_encode_component(value: &str) -> String`: RFC 3986 unreserved (`A-Za-z0-9-_.~`) preserved, other bytes `%XX` uppercase hex.
- `pub(crate) async fn avatar_generation(state: &AppState, body: Value) -> AppResult<Value>`: validates `provider == "image_generation"`, compiles prompt, applies `prompt_override` and `negative_prompt_override`, sets `options.apply_prompt_defaults = false`, calls `generate_image_with_options` (default `768x1024`), returns `{ image: "data:{mime};base64,{base64}", base64, mimeType, ext, prompt }`.
- `pub(crate) async fn generate_image(state: &AppState, body: Value) -> AppResult<Value>`: requires `connectionId` and `prompt`, defaults `1024x1024`, calls `generate_image_with_options`, returns `{ base64, mimeType, ext, image, provider, model }`.
- `pub(crate) async fn test_image_generation(state: &AppState, id: &str) -> AppResult<Value>`: validates `provider == "image_generation"` (`"Not an image-generation connection"`), runs `generate_image_with_connection(&connection, "koi pond with colorful koi fish, water lilies, and gentle ripples", 512, 512)`, returns `{ success: true, base64, mimeType, ext, latencyMs, prompt }` on Ok or `{ success: false, base64: null, mimeType: null, latencyMs, prompt, error }` on Err.
- Include unit tests covering `avatar_prompt_compilation` with style profiles & defaults, prompt overrides (including empty negative override clearing defaults), `percent_encode_component`, and `image_dimension` clamping.

#### 5. `src-tauri/src/commands/storage/lorebook_images.rs`

`pub(crate)` exports:

- Constant: `LOREBOOK_IMAGE_PREFIX = "marinara-lorebook-image:"`
- `pub(crate) fn update_lorebook_image(state: &AppState, lorebook_id: &str, body: Value) -> AppResult<Value>`: loads existing lorebook (`not_found("lorebooks/{lorebook_id} was not found")`), calls `persist_image_upload(state, "lorebooks/images", lorebook_id, &body, "image")`, patches `"lorebooks"` record with `{ imagePath: "marinara-lorebook-image:{percent_encode_component(filename)}", imageFilePath, imageFilename, imageUpdatedAt: now_iso() }`, removes previous image file & thumbnails, returns updated record.
- `pub(crate) fn remove_lorebook_image_file(state: &AppState, record: &Value)`: removes managed thumbnails (`ManagedThumbnailKind::Lorebook`) if `imageFilename` present, then calls `remove_managed_record_file(state, "lorebooks/images", record, "imageFilePath", "imageFilename")`.
- `pub(crate) fn lorebook_image_file_path(state: &AppState, encoded_filename: &str) -> AppResult<Value>`: decodes path, sanitizes via `safe_filename`, checks `state.data_dir/lorebooks/images/<filename>` exists and is file (else `not_found("Lorebook image was not found")`), returns `{ path }`.
- `pub(crate) struct DuplicatedLorebookImage { pub(crate) fields: Option<Value>, pub(crate) copied_file: Option<String> }`
- `pub(crate) fn duplicate_lorebook_image(state: &AppState, record: &Value) -> AppResult<DuplicatedLorebookImage>`: looks up `managed_record_file_path(state, "lorebooks/images", record, "imageFilePath", "imageFilename")`. If `None`: if any of `imagePath`, `imageFilePath`, `imageFilename` was non-null, returns `fields: Some({ imagePath: null, imageFilePath: null, imageFilename: null }), copied_file: None`; else `fields: None, copied_file: None`. If `Some(source)`: copies via `persist_image_file_copy(state, "lorebooks/images", hint, &source)` (hint = `imageFilename` or `"lorebook-copy"`), returns new fields + `copied_file: Some(stored.absolute_path)`.

#### 6. `src-tauri/src/commands/storage/managed_thumbnails.rs`

Constants & `pub(crate)` exports:

- `MANAGED_THUMBNAIL_SIZES = &[64, 128, 256, 512]`
- `#[derive(Clone, Copy)] pub(crate) enum ManagedThumbnailKind { Background, Gallery, Lorebook }`
  - `pub(crate) fn parse(value: &str) -> AppResult<Self>`: `"background" | "gallery" | "lorebook"`, else `AppError::not_found("Managed thumbnail type was not found")`.
  - Source roots: `Background` -> `data_dir/backgrounds` plus each existing `<default_data_root>/backgrounds`; `Gallery` -> `data_dir/gallery`; `Lorebook` -> `data_dir/lorebooks/images`.
  - Source resolution: `Background` -> `state.background_path(path)`; `Gallery` -> `data_dir/gallery/{safe_filename(path)}`; `Lorebook` -> `lorebook_images::lorebook_image_file_path(state, path)`.
- `pub(crate) fn managed_asset_thumbnail_file_path(state: &AppState, kind: &str, path: &str, size: Option<u32>) -> AppResult<Value>`: parses `kind`, defaults `size` to `256`, returns `{ path }`.
- `pub(crate) fn managed_thumbnail_path(state: &AppState, kind: ManagedThumbnailKind, path: &str, size: u32) -> AppResult<PathBuf>`:
  - Rejects sizes not in `[64, 128, 256, 512]` (`invalid_input("Unsupported managed thumbnail size")`).
  - Canonicalizes source and verifies it lies inside one of `kind.source_roots(state)` (missing -> `not_found("Managed thumbnail source was not found")`; outside -> `invalid_input("Managed thumbnail source is outside managed assets")`).
  - Non-resizable extensions (not `png|jpg|jpeg|webp|gif|avif`, e.g. `svg`) return `Ok(source)` directly.
  - `avif` returns `Err(invalid_input("AVIF managed thumbnails are unsupported by the current image decoder"))`.
  - Target cache path: `data_dir/.managed-thumbnails/<kind>/<size>/<relative_dir>/<filename>.thumb.png`.
  - Cache hit if `target.modified >= source.modified`. Otherwise decodes via `image::open`, writes `.thumbnail(size, size)` as PNG to temp file `.{filename}.{new_id()}.tmp`, atomically replaces target (handling Windows existing target).
- `pub(crate) fn remove_managed_thumbnail_files(state: &AppState, kind: ManagedThumbnailKind, path: &str)`: best-effort removes cached thumbnails across all 4 sizes, logging warnings on failure.
- Include unit tests covering generation, freshness cache hit/invalidation, cleanup across sizes, invalid size/kind, AVIF rejection, non-resizable pass-through, and built-in background thumbnailing.

#### 7. `src-tauri/src/commands/storage/media_uploads.rs`

Constants & `pub(crate)` exports:

- `MAX_STORED_AVATAR_EDGE = 1024`, `INVALID_IMAGE_CODE = "invalid_image"`, `INVALID_IMAGE_MESSAGE = "That file isn't an image De-Koi can use. Pick a PNG, JPG, WEBP or GIF file."`.
- `pub(crate) struct StoredManagedImage { pub(crate) asset_url: String, pub(crate) absolute_path: String, pub(crate) filename: String }`
- `pub(crate) fn persist_image_upload(state, folder, id, body, field_name) -> AppResult<StoredManagedImage>`
- `pub(crate) fn persist_avatar_image_upload(state, folder, id, body, field_name) -> AppResult<StoredManagedImage>` (resizes PNG/JPEG/WebP down to `<= 1024px` max edge via `optimize_avatar_image_bytes`, logging warning and keeping original bytes if decode fails)
- `pub(crate) fn persist_image_file_copy(state, folder, filename_hint, source_path) -> AppResult<StoredManagedImage>`
- `pub(crate) fn persist_image_bytes(state, folder, filename_hint, bytes, mime) -> AppResult<StoredManagedImage>`
- `pub(crate) fn optimize_avatar_image_bytes(bytes: &[u8], mime: &str) -> AppResult<Vec<u8>>`: resizes only PNG/JPEG/WebP when `width > 1024 || height > 1024` via `.thumbnail(1024, 1024)`; non-matching MIME (GIF/SVG/AVIF) or already small returns original bytes untouched.
- `pub(crate) fn optimize_managed_avatar_file(path: &Path) -> AppResult<bool>`: returns `Ok(true)` if resized and replaced atomically, `Ok(false)` if unchanged/unsupported/undecodable.
- `pub(crate) fn file_path_asset_url(path: &Path) -> String`: `http://asset.localhost/{encoded}` on `cfg!(windows)`, `asset://localhost/{encoded}` elsewhere; percent-encodes everything except `A-Za-z0-9-_.!~*'()`.
- `pub(crate) fn is_inline_image_data_url(value: &str) -> bool`: ASCII case-insensitive prefix `data:image/` after `trim_start()`.
- `pub(crate) fn remove_managed_record_file(state, folder, record, path_key, filename_key)` (logs stderr warning on error) and `pub(crate) fn remove_managed_record_file_checked(...) -> AppResult<()>` (`code = "storage_file_delete_failed"` on remove failure).
- `pub(crate) fn remove_copied_file_path(path: Option<&str>, context: &str)`
- `pub(crate) fn managed_record_file_path(state, folder, record, path_key, filename_key) -> AppResult<Option<PathBuf>>`: resolves `path_key` (absolute or relative inside `data_dir/folder`), falling back to `filename_key`, enforcing `is_path_inside_dir` via `fs::canonicalize`.
- `pub(crate) fn gallery_file_path(state: &AppState, filename: &str) -> AppResult<Value>`: rejects empty/`.`/`..`/`/`/`\`/`:`/`\0`, rejects symlinks (`fs::symlink_metadata`) and non-files, enforces `is_path_inside_dir`, else `AppError::not_found("Gallery asset was not found")`.
- `pub(crate) fn decode_image_payload(value: &str, field_name: &str) -> AppResult<(String, Vec<u8>)>`: supports `data:<mime>;...,<base64>` (case-insensitive `data:`) or raw base64 (defaulting MIME to `"image/png"`), validates decoded bytes via `validate_image_bytes_for_mime`.
- `pub(crate) fn validate_image_bytes_for_mime(mime: Option<&str>, bytes: &[u8]) -> AppResult<()>`: empty -> `invalid_image`; `image/svg+xml` -> UTF-8 with `<svg` root after optional BOM / XML PIs `<?...?>` / comments `<!--...-->` / `<!...>` AND `!svg_contains_active_content(text)` (rejects `<!entity`, `<?xml-stylesheet`, numeric-entity-decoded or whitespace-compacted `javascript:`/`vbscript:`/`data:text/html`/`data:image/svg+xml`/`data:application/xhtml+xml`, unclosed comments, local tag names `script`/`foreignobject`/`iframe`/`embed`/`object`/`applet`/`meta`/`base` across any namespace prefix, `on[a-z]+\s*=` event handler attributes outside quotes, and `animate`/`set` tags with `href` in raw or entity-decoded text); raster -> `image::guess_format(bytes)`.
- `pub(crate) fn extension_for_image_mime(mime: &str) -> Option<&'static str>` (`jpg`, `webp`, `gif`, `avif`, `png`, `svg`).
- `pub(crate) fn extension_from_filename(filename: &str) -> Option<&'static str>`.
- `pub(crate) fn safe_filename(value: &str) -> String`: replaces chars outside `[A-Za-z0-9._-]` with `_`, trims `_`, falls back to `new_id()`.
- `pub(crate) fn unique_file_path(target: &Path) -> AppResult<PathBuf>`: `stem-1.ext` .. `stem-9999.ext`, else `invalid_input("Could not allocate image filename")`.
- Include comprehensive unit tests covering raster/SVG validation (safe SVG accepted; scripts, namespaced `<s:script>`, `foreignObject`, `onload`, entity-encoded `javascript:`, `<animate href>`, `<!ENTITY`, `<?xml-stylesheet` rejected), avatar resizing, `gallery_file_path` traversal/symlink rejection, `file_path_asset_url` encoding, and `managed_record_file_path` containment.

## CI Error Code Clarification (`media_uploads.rs`)

- Invalid or undecodable images (empty bytes, unsafe SVG, unrecognized format in `validate_image_bytes_for_mime`, and unreadable/undecodable raster bytes in `optimize_avatar_image_bytes`) MUST return error code `"invalid_image"` with message `"That file isn't an image De-Koi can use. Pick a PNG, JPG, WEBP or GIF file."` (with `json!({ "detail": error.to_string() })` details on decode errors in `optimize_avatar_image_bytes`).
- Re-encode errors in `optimize_avatar_image_bytes` return code `"avatar_resize_error"`.
- `remove_managed_record_file_checked`: must resolve candidate paths inside the canonical managed `folder` directory (`canonical != canonical_dir` and `canonical.starts_with(&canonical_dir)`) WITHOUT filtering out non-file entries (such as a directory blocking the expected file path), and pass that resolved path to `fs::remove_file(&path)` so unremovable/directory paths surface an error (`storage_file_delete_failed`) rather than silently succeeding. `managed_record_file_path` continues returning only existing regular files (`is_file()`).
- `managed_thumbnails::remove_managed_thumbnail_files`: for every size in `MANAGED_THUMBNAIL_SIZES`, removes BOTH the current `<filename>.thumb.png` cache file AND the legacy `<filename>` cache file (same parent dir, without `.thumb.png` suffix), ignoring `NotFound`.
