# Rust Sprites Clean-Room Specification (`#1580` — TB-6c)

This specification defines the exact `pub(crate)` behavioral, image-processing, cleanup, restore-point, process-tree, Windows/Unix safety, and security contracts for `src-tauri/src/commands/storage/sprites.rs`.

## Scope (1 file)

- `src-tauri/src/commands/storage/sprites.rs`

## Global Constraints

- Exact `pub(crate)` visibility and signatures required by `commands/media.rs`, `exports.rs`, `characters.rs`, `personas.rs`, and `storage.rs`.
- This file is on the `check-windows-rust-paths` Windows-sensitive list: preserve cross-platform Windows/Unix process-tree termination (Windows Job Object via `kernel32` FFI with `taskkill` fallback + `0x08000000` `CREATE_NO_WINDOW`; Unix `process_group(0)` + `kill(-pgid, SIGKILL)`), `same_file::is_same_file` case-insensitive disk protection, and atomic writes (`write_managed_file_atomically`).
- Must pass `cargo test --lib storage_commands::sprites` + `cargo test --workspace`, `cargo fmt --check`, and `DISCOVERY_CHECK_ALLOW_MISSING=1 pnpm check:deterministic`.
- No AI attribution anywhere in comments, docs, or code.

---

## Detailed Specification (`src-tauri/src/commands/storage/sprites.rs`)

### Constants

- `SPRITE_EXTENSIONS = &["png", "jpg", "jpeg", "gif", "webp", "avif", "svg"]`
- `CLEANUP_EXTENSIONS = &["png", "jpg", "jpeg", "webp"]`
- Decode guards: `MAX_SPRITE_IMAGE_DIMENSION = 8192`, `MAX_SPRITE_IMAGE_PIXELS = 50_000_000`, `MAX_SPRITE_IMAGE_ALLOC_BYTES = 256 * 1024 * 1024`.
- Restore points: `SPRITE_CLEANUP_RESTORE_POINTS_DIR = ".cleanup-restore-points"`, `SPRITE_CLEANUP_RESTORE_POINT_LIMIT = 5`.
- Registered prompt keys: `"sprite.portraitSingle"`, `"sprite.expressionSheet"`, `"sprite.fullBodySingle"`, `"sprite.fullBodySheet"`, `"sprite.fullBodyExpressionSheet"`.
- Timeouts: `SPRITE_GENERATION_DEFAULT_TIMEOUT_MS = 300_000` (overridable via `SPRITE_GENERATION_TIMEOUT_MS` / `IMAGE_GEN_TIMEOUT_MS`), `BACKGROUNDREMOVER_DEFAULT_TIMEOUT_MS = 600_000` (overridable via `BACKGROUNDREMOVER_TIMEOUT_MS`), poll interval `50ms`.

### `pub(crate)` Types & Functions

1. `#[derive(Clone, Copy, Eq, PartialEq)] pub(crate) enum SpriteOwnerKind { Character, Persona }`
   - Parses `None | Some("character") => Character`, `Some("persona") => Persona`, else `invalid_input("Invalid sprite owner type")`.
   - Directory: `Character` -> `data_dir/sprites/<id>` (rejects `id.eq_ignore_ascii_case("personas")` with `invalid_input("Invalid character id")` and validates single safe path segment); `Persona` -> migrates legacy `data_dir/sprites/<id>` into `data_dir/sprites/personas/<id>` only if unambiguous (not `"personas"`, exists, no character with same id, no filename conflicts on merge) then returns `data_dir/sprites/personas/<id>`.
2. `pub(crate) fn sprite_capabilities(state: &AppState) -> AppResult<Value>`:
   - `{ imageProcessingAvailable: true, spriteGenerationAvailable: true, backgroundRemovalAvailable: true, reason: null, cleanupEngine, backgroundRemover }`.
3. `pub(crate) fn sprite_cleanup_status(state: &AppState) -> AppResult<Value>`:
   - `{ available: true, engine, installed, source, reason, cleanupEngine, backgroundRemover }`.
4. `pub(crate) async fn generate_sprite_sheet_preview(state: &AppState, body: Value) -> AppResult<Value>`:
   - Validates `connectionId` has `provider == "image_generation"` (`"Image generation connection not found or could not be decrypted"`), `appearance` non-empty, `expressions` non-empty (`"At least one expression is required"`).
   - Builds `SpritePlan`: `cols` clamped `1..=6` (default 2), `rows` clamped `1..=6` (default 3), `spriteType` default `"expressions"`, `fullBodyExpressionMode` bool (only when `spriteType == "full-body"`), `expressions` capped at `cols * rows`.
   - Canvas: base cell `512x512` (or `512x768` for `full-body`); for OpenAI GPT-image models (`is_openai_gpt_image_model(model)`) when `full-body || !is_gpt_image_2_model(model)`, maps aspect ratio `>1.12` -> `1536x1024`, `<0.88` -> `1024x1536`, else `1024x1024` with cell dimensions divided by `cols`/`rows`.
   - `generate_individually`: `sprite_type != "full-body" && !single_portrait && is_openai_gpt_image_model(model) && !is_gpt_image_2_model(model)`.
   - Applies registered prompt overrides (`prompt_overrides::resolve_registered_prompt_override`), `nativeTransparentPng` replacement (with flat `#ffffff` fallback clause for `gpt-image-2*`), review `promptOverrides` (preserving negative-prompt presence), and mandatory grid layout prompt + negative prompt contract for sheet generations.
   - Returns `{ items: [{ id, kind: "sprite", title, prompt, negativePrompt, width, height }] }`.
5. `pub(crate) async fn generate_sprite_sheet(state: &AppState, body: Value) -> AppResult<Value>`:
   - Bounds total generation + optional `noBackground` cleanup by `SpriteGenerationDeadline` (multiplied by `expressions.len().max(1)` for individual generation; error code `"sprite_generation_timeout"`).
   - Individual mode: generates each expression at `1024x1024`, collects `cells` & `failedExpressions`; if all fail returns `AppError::new("sprite_generation_failed", "All expression generations failed")`; returns `{ sheetBase64: "", cells, failedExpressions }`.
   - Sheet mode: generates one sheet at `sheet_width x sheet_height`, optionally cleans background, slices into `cols x rows` cells via `decode_sprite_image` + `crop_imm` + PNG base64; returns `{ sheetBase64, cells }`.
6. `pub(crate) fn cleanup_generated_sprites(state: &AppState, body: Value) -> AppResult<Value>`:
   - Requires non-empty `cells`; cleans each base64 cell using requested `engine` (`"auto"` / `"backgroundremover"` / `"builtin"`) and `cleanupStrength` (`0..=100`, default `35`); returns `{ cells, engine, externalCleanupProcessed, backgroundRemoverProcessed, builtinProcessed }`.
7. `pub(crate) fn list_sprites(state: &AppState, character_id: &str, owner_type: Option<&str>) -> AppResult<Value>`:
   - Creates dir if missing, lists files matching `SPRITE_EXTENSIONS` sorted by `expression` ascending; item JSON `{ expression, filename, absolutePath, ownerId, ownerType, size, cacheKey (mtime millis or len), url: "{file_path_asset_url}?v={cacheKey}" }`.
8. `pub(crate) fn upload_sprite(state: &AppState, character_id: &str, body: Value, owner_type: Option<&str>) -> AppResult<Value>`:
   - Normalizes `expression` (`[a-z0-9_-]`, other chars `_`), decodes `body.image` via `decode_image_payload`.
   - If `keepRestorePoint == true`, stages replaced files (matching normalized OR raw trimmed expression) into `.cleanup-restore-points/<millis>-<uuid>/` BEFORE writing, then writes atomically, removes replaced files (checking `same_file::is_same_file` for case-insensitive filesystems, error code `"sprite_old_file_not_removed"`), writes `manifest.json` with `cleanedSha256`, prunes to 5 keeping new id, adds `restorePointId` to returned sprite info. Cleans staged restore point on write error.
9. `pub(crate) fn upload_sprites(state: &AppState, character_id: &str, body: Value, owner_type: Option<&str>) -> AppResult<Value>`:
   - Pre-validates all items; if any fail returns `{ imported: 0, failed, sprites }` without writing.
   - Atomically writes each file with full rollback on error (`"sprite_batch_write_failed"` / `"sprite_batch_rollback_failed"`), removes replaced files keeping all written paths, returns `{ imported, failed: [], sprites }`.
10. `pub(crate) fn clean_saved_sprites(state: &AppState, character_id: &str, body: Value, owner_type: Option<&str>) -> AppResult<Value>`:
    - Rejects missing dir (`"No sprites found"`) or no matching targets (`"No matching sprites found"`).
    - Rejects non-cleanup extensions (`avif` -> specific AVIF message; others -> `"Only PNG, JPEG, and WEBP sprites can be background-cleaned"`).
    - Copies originals into new restore point, writes cleaned `{expression}.png` atomically, removes old non-PNG file if path differed, records `cleanedSha256` in `manifest.json`, prunes to 5, returns `{ processed, failed, restorePointId, engine, externalCleanupProcessed, backgroundRemoverProcessed, builtinProcessed, sprites }`.
11. `pub(crate) fn restore_sprite_cleanup_point(state: &AppState, character_id: &str, body: Value, owner_type: Option<&str>) -> AppResult<Value>`:
    - Validates `restorePointId` (`[A-Za-z0-9-]`), reads `manifest.json`.
    - Unless `overwriteChanged == true`, compares SHA-256 of current `cleanedFilename` against `cleanedSha256`; if any changed/deleted, returns `{ restored: 0, failed: [], changedSince, sprites }` without overwriting.
    - Copies originals back (validating safe filenames), removes `cleanedFilename` if different from `originalFilename`, removes restore point dir when `restored > 0 && failed.is_empty()`, returns error `"sprite_restore_failed"` if `restored == 0 && !failed.is_empty()`.
12. `pub(crate) fn delete_sprite(state: &AppState, character_id: &str, expression: &str, owner_type: Option<&str>) -> AppResult<Value>`:
    - Prefers exact stem match (`expression.trim()`), else normalized expression; falls back to deleting legacy `"sprites"` storage records for `Character` if no file matched; returns `{ deleted }`.
13. `pub(crate) fn remove_owned_sprite_dir(state: &AppState, owner_kind: SpriteOwnerKind, owner_id: &str)`:
    - Best-effort removal WITHOUT triggering persona legacy migration; validates safe segment, rejects `"personas"` for `Character`, rejects symlinks, enforces canonical containment strictly inside `data_dir/sprites`.

### Built-In Matte Cleanup & External `backgroundremover` Runtime

- Built-in cleanup (`cleanup_image`): estimates border matte via median of bright low-spread border pixels, BFS flood-fills border-connected matte pixels (`hard_cutoff`, `soft_cutoff`, `luma_floor`, `spread_limit`), second pass for broad horizontal/vertical gutters (`>= 34%` row/col width), sets matte alpha to `0`, and de-fringes/color-bleeds halo pixels bordering matte toward nearest opaque foreground neighbors.
- External `backgroundremover` resolution order: bundled runtime (`state.resource_dir` + `CARGO_MANIFEST_DIR/resources/background-remover`, platform subdirs `{os}-{arch}`, `{os}`, `common`, root) -> `BACKGROUNDREMOVER_COMMAND` -> `BACKGROUNDREMOVER_PYTHON` (`-m backgroundremover.cmd.cli`) -> local venv `data_dir/background-remover/.venv` -> `PATH`.
- Runs in drop-cleaned temp work & capture dirs (`stdout.log`/`stderr.log`), sets `KMP_DUPLICATE_LIB_OK=TRUE` (default) and `U2NET_HOME`/`U2NET_PATH`/`U2NETP_PATH` to `data_dir/background-remover/models`, tracks process tree (Windows Job Object / Unix process group) for clean timeout termination, and retries ONCE after clearing managed model cache if failure detail indicates corrupt model cache (`unpicklingerror`, `pytorchstreamreader`, `unexpected eof`, etc.).
- Include thorough unit tests covering decode guards, upload/batch rollback/replace, restore-point SHA-256 overwrite guard & pruning, persona legacy migration & `remove_owned_sprite_dir`, prompt compilation/layout/transparent overrides, built-in matte cleanup, and `backgroundremover` status/timeout/corrupt-cache retry.
