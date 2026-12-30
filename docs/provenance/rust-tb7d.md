# Clean-Room Specification: Rust Storage Hub, Contracts, HTTP/Translation, Knowledge/Personas, and Command Wrappers (TB-7d)

## Scope

This specification defines the clean-room rebuild of eleven compact Rust backend modules in `src-tauri/src/commands/`:

1. `src-tauri/src/commands/storage.rs`
2. `src-tauri/src/commands/storage/contracts.rs`
3. `src-tauri/src/commands/storage/generation.rs`
4. `src-tauri/src/commands/storage/http.rs`
5. `src-tauri/src/commands/storage/knowledge.rs`
6. `src-tauri/src/commands/storage/personas.rs`
7. `src-tauri/src/commands/storage/translation.rs`
8. `src-tauri/src/commands/storage/commands/local_files.rs`
9. `src-tauri/src/commands/storage/commands/chats.rs`
10. `src-tauri/src/commands/storage/commands/bot_browser.rs`
11. `src-tauri/src/commands/storage/commands/deki.rs`

All code must compile cleanly under `cargo test --lib` and `cargo clippy --lib --tests -- -D warnings`, follow `rustfmt --edition 2021`, and preserve existing Tauri command signatures, JSON wire shapes, error codes, SSRF/path-safety guards, and unit tests.

---

## 1. `src-tauri/src/commands/storage.rs`

Module hub for `crate::commands::storage`.

### Imports & Re-exports

- Import (available via `use super::*;` to child modules):
  - `crate::state::AppState`
  - `base64::{engine::general_purpose, Engine as _}`
  - `marinara_core::{ensure_object, new_id, now_iso, now_millis, AppError, AppResult}`
  - `serde_json::{json, Map, Value}`
  - `std::collections::HashMap`
  - `std::fs`
  - `std::path::Path`
  - `std::time::Duration`

### Submodule Declarations (`pub(crate) mod`)

Every submodule uses an explicit `#[path = "storage/<file>"]` attribute:

- `admin` (`storage/admin.rs`)
- `agents` (`storage/agents.rs`)
- `avatars` (`storage/avatars.rs`)
- `background_jobs` (`storage/background_jobs.rs`)
- `backgrounds` (`storage/backgrounds.rs`)
- `backup` (`storage/backup.rs`)
- `bot_browser` (`storage/bot_browser/mod.rs`)
- `canonical_memory` (`storage/canonical_memory.rs`)
- `character_version_media` (`storage/character_version_media.rs`)
- `character_version_retention` (`storage/character_version_retention.rs`)
- `characters` (`storage/characters.rs`)
- `chat_memory` (`storage/chat_memory.rs`)
- `chats` (`storage/chats.rs`)
- `connection_secrets` (`storage/connection_secrets.rs`)
- `contracts` (`storage/contracts.rs`)
- `custom_tools` (`storage/custom_tools.rs`)
- `customization` (`storage/customization.rs`)
- `deki` (`storage/deki.rs`)
- `entity_images` (`storage/entity_images.rs`)
- `exports` (`storage/exports.rs`)
- `fanfic_research` (`storage/fanfic_research.rs`)
- `fonts` (`storage/fonts.rs`)
- `game_mode_removal` (`storage/game_mode_removal.rs`)
- `game_state_snapshots` (`storage/game_state_snapshots.rs`)
- `generation` (`storage/generation.rs`)
- `google_ai_plan_login` (`storage/google_ai_plan_login.rs`)
- `http` (`storage/http.rs`)
- `images` (`storage/images.rs`)
- `imports` (`storage/imports.rs`)
- `integrations` (`storage/integrations.rs`)
- `knowledge` (`storage/knowledge.rs`)
- `knowledge_edges` (`storage/knowledge_edges.rs`)
- `llm` (`storage/llm.rs`)
- `lorebook_images` (`storage/lorebook_images.rs`)
- `managed_thumbnails` (`storage/managed_thumbnails.rs`)
- `media_uploads` (`storage/media_uploads.rs`)
- `memory_capture` (`storage/memory_capture.rs`)
- `memory_maintenance` (`storage/memory_maintenance.rs`)
- `message_search` (`storage/message_search.rs`)
- `message_swipes` (`storage/message_swipes.rs`)
- `openrouter_login` (`storage/openrouter_login.rs`)
- `personas` (`storage/personas.rs`)
- `profile` (`storage/profile.rs`)
- `prompt_overrides` (`storage/prompt_overrides.rs`)
- `prompts` (`storage/prompts.rs`)
- `shared` (`storage/shared.rs`)
- `sidecar` (`storage/sidecar.rs`)
- `sprites` (`storage/sprites.rs`)
- `startup_migrations` (`storage/startup_migrations.rs`)
- `stored_copy_trim` (`storage/stored_copy_trim.rs`)
- `stored_vector` (`storage/stored_vector.rs`)
- `translation` (`storage/translation.rs`)
- `updates` (`storage/updates.rs`)
- `web_research` (`storage/web_research.rs`)
- `web_search` (`storage/web_search.rs`)

### Desktop Tauri Command Submodules (`#[cfg(feature = "desktop")] pub mod`)

- `agent_commands` (`storage/commands/agents.rs`)
- `asset_commands` (`storage/commands/assets.rs`)
- `background_job_commands` (`storage/commands/background_jobs.rs`)
- `backup_commands` (`storage/commands/backup.rs`)
- `bot_browser_commands` (`storage/commands/bot_browser.rs`)
- `chat_commands` (`storage/commands/chats.rs`)
- `customization_commands` (`storage/commands/customization.rs`)
- `deki_commands` (`storage/commands/deki.rs`)
- `entity_commands` (`storage/commands/entities.rs`)
- `fanfic_research_commands` (`storage/commands/fanfic_research.rs`)
- `game_state_snapshot_commands` (`storage/commands/game_state_snapshots.rs`)
- `import_commands` (`storage/commands/imports.rs`)
- `integration_commands` (`storage/commands/integrations.rs`)
- `local_file_commands` (`storage/commands/local_files.rs`)
- `media_commands` (`storage/commands/media.rs`)
- `memory_commands` (`storage/commands/memory.rs`)
- `profile_commands` (`storage/commands/profile.rs`)
- `update_commands` (`storage/commands/updates.rs`)
- `web_research_commands` (`storage/commands/web_research.rs`)

### Helper: `pub(crate) fn write_managed_file_atomically(path: &Path, bytes: &[u8]) -> AppResult<()>`

- Requires a parent directory (`"Managed file path is missing a parent directory"`) and UTF-8 filename (`"Managed file path is missing a file name"`), returning `AppError::invalid_input(...)` if either is missing.
- Creates parent directories (`fs::create_dir_all(parent)?`).
- Writes `bytes` to a sibling temp path `parent.join(format!(".{filename}.tmp-{}-{}", now_millis(), new_id()))`, opens it for read+write and calls `sync_all()`, then `fs::rename(&tmp, path)`.
- On any error in the write/sync/rename sequence, removes `&tmp` best-effort (`let _ = fs::remove_file(&tmp);`) before returning the error.

---

## 2. `src-tauri/src/commands/storage/contracts.rs`

Static registry of storage collection contracts used by storage CRUD, startup JSON repair, profile sync, and delete cleanup.

### Types (`pub(crate)`)

- `#[derive(Clone, Copy, Debug, Eq, PartialEq)] pub(crate) enum TypedJsonKind`:
  - `JsonArray`, `NullableJsonArray`, `JsonObject`, `NullableJsonObject`, `Boolish`
- `#[derive(Clone, Copy, Debug, Eq, PartialEq)] pub(crate) struct TypedJsonField { pub(crate) name: &'static str, pub(crate) kind: TypedJsonKind }`
- `#[derive(Clone, Copy, Debug, Eq, PartialEq)] pub(crate) enum DeleteCleanup`:
  - `ActivateDefaultChatPreset`, `ClearChatFolder`, `ClearConnectionFolder`, `ClearGalleryFolder`, `ClearLorebookLibraryFolder`, `ClearLorebookReferences`, `ClearPresetFolder`, `DeleteCharacterGallery`, `DeleteCharacterVersions`, `DeleteLorebookChildren`, `DeleteMessageTrackerSnapshots`, `DeletePersonaGallery`, `DeletePromptChildren`, `RemoveOwnedMedia`
- `#[derive(Clone, Copy, Debug, Eq, PartialEq)] pub(crate) struct StorageCollectionContract`:
  - `pub(crate) name: &'static str`
  - `pub(crate) profile: bool`
  - `pub(crate) startup_json_repair: bool`
  - `pub(crate) create_default_fields: &'static [&'static str]`
  - `pub(crate) typed_json_fields: &'static [TypedJsonField]`
  - `pub(crate) delete_cleanup: &'static [DeleteCleanup]`

### Registry (`pub(crate) const COLLECTIONS: &[StorageCollectionContract]`)

Note: `scripts/check-storage-contracts.mjs` parses `pub(crate) const COLLECTIONS:` with `/contract\(\s*"([^"]+)"/g`, so every entry in `COLLECTIONS` must be constructed with a `const fn contract(name: &'static str, ...)` helper call.

Every collection entry with exact `(name, profile, startup_json_repair, create_default_fields, typed_json_fields, delete_cleanup)`:

1. `"characters"`: `profile=true`, `repair=true`, defaults=`["data", "comment", "avatarPath"]`, fields=`[]`, cleanup=`[DeleteCharacterVersions, RemoveOwnedMedia, DeleteCharacterGallery]`
2. `"character-groups"`: `true`, `true`, `[]`, `[array("characterIds")]`, `[]`
3. `"character-versions"`: `true`, `false`, `[]`, `[]`, `[RemoveOwnedMedia]`
4. `"personas"`: `true`, `true`, defaults=`["description", "comment", "personality", "scenario", "backstory", "appearance", "avatarPath", "isActive", "tags", "altDescriptions", "avatarCrop"]`, fields=`[array("tags"), array("altDescriptions"), boolish("isActive"), boolish("active"), nullable_object("avatarCrop"), nullable_object("personaStats")]`, cleanup=`[RemoveOwnedMedia, DeletePersonaGallery]`
5. `"persona-groups"`: `true`, `true`, `[]`, `[array("personaIds")]`, `[]`
6. `"lorebooks"`: `true`, `true`, defaults=`["description", "category", "imagePath", "scanDepth", "tokenBudget", "recursiveScanning", "maxRecursionDepth", "characterId", "characterIds", "personaId", "personaIds", "chatId", "scope", "isGlobal", "enabled", "excludeFromVectorization", "tags", "folderId", "generatedBy", "sourceAgentId"]`, fields=`[array("tags"), array("characterIds"), array("personaIds"), object("scope")]`, cleanup=`[DeleteLorebookChildren, ClearLorebookReferences, RemoveOwnedMedia]`
7. `"lorebook-library-folders"`: `true`, `false`, defaults=`["collapsed", "sortOrder", "order"]`, fields=`[boolish("collapsed")]`, cleanup=`[ClearLorebookLibraryFolder]`
8. `"lorebook-entries"`: `true`, `true`, `[]`, fields=`[array("keys"), array("secondaryKeys"), array("characterFilterIds"), array("characterTagFilters"), array("generationTriggerFilters"), array("additionalMatchingSources"), array("activationConditions"), boolish("enabled"), boolish("constant"), boolish("selective"), boolish("matchWholeWords"), boolish("caseSensitive"), boolish("useRegex"), boolish("preventRecursion"), boolish("excludeRecursion"), boolish("delayUntilRecursion"), boolish("groupOverride"), boolish("useGroupScoring"), boolish("locked"), boolish("excludeFromVectorization"), nullable_object("relationships"), nullable_object("dynamicState"), nullable_object("schedule")]`, `[]`
9. `"lorebook-folders"`: `true`, `false`, `[]`, `[]`, `[]`
10. `"prompts"`: `true`, `true`, defaults=`["description", "sectionOrder", "groupOrder", "variableGroups", "variableValues", "parameters", "defaultChoices", "isDefault", "folderId"]`, fields=`[array("sectionOrder"), array("groupOrder"), array("variableOrder"), object("variableValues"), object("parameters"), object("defaultChoices"), array("variableGroups"), boolish("isDefault"), boolish("default")]`, cleanup=`[DeletePromptChildren]`
11. `"preset-folders"`: `true`, `false`, defaults=`["collapsed", "sortOrder", "order"]`, fields=`[boolish("collapsed")]`, cleanup=`[ClearPresetFolder]`
12. `"prompt-groups"`: `true`, `false`, `[]`, `[]`, `[]`
13. `"prompt-sections"`: `true`, `true`, `[]`, `[nullable_object("markerConfig")]`, `[]`
14. `"prompt-variables"`: `true`, `true`, `[]`, `[array("options")]`, `[]`
15. `"prompt-overrides"`: `true`, `false`, `[]`, `[]`, `[]`
16. `"chat-presets"`: `true`, `true`, defaults=`["settings", "isDefault", "default", "isActive", "active"]`, fields=`[object("parameters"), object("settings"), boolish("isDefault"), boolish("default"), boolish("isActive"), boolish("active")]`, cleanup=`[ActivateDefaultChatPreset]`
17. `"agents"`: `true`, `true`, defaults=`["enabled", "credit", "imagePath"]`, fields=`[object("settings")]`, cleanup=`[RemoveOwnedMedia]`
18. `"agent-runs"`: `true`, `false`, `[]`, `[]`, `[]`
19. `"agent-memory"`: `true`, `false`, `[]`, `[]`, `[]`
20. `"themes"`: `true`, `false`, `[]`, `[]`, `[]`
21. `"extensions"`: `true`, `false`, `[]`, `[]`, `[]`
22. `"plugin-memory"`: `true`, `false`, `[]`, `[]`, `[]`
23. `"extension-data-retention"`: `true`, `false`, `[]`, `[]`, `[]`
24. `"background-jobs"`: `profile=false`, `repair=false`, `[]`, `[]`, `[]`
25. `"memory-capture-jobs"`: `true`, `false`, `[]`, `[array("sourceMessageIds"), array("sourceMessages")]`, `[]`
26. `"story-consolidation-jobs"`: `true`, `false`, `[]`, `[array("sourceMessageIds"), array("sourceEpisodeIds"), array("sourceMessages"), array("sourceEpisodes")]`, `[]`
27. `"memory-maintenance-jobs"`: `true`, `false`, `[]`, `[object("target"), array("recentFingerprints"), nullable_object("lastResult")]`, `[]`
28. `"canonical-memories"`: `true`, `false`, `[]`, `[object("scope"), object("provenance"), array("tags"), object("payload")]`, `[]`
29. `"memory-knowledge-edges"`: `true`, `false`, `[]`, `[object("holder"), array("provenance")]`, `[]`
30. `"memory-index-rows"`: `true`, `false`, `[]`, `[array("lexicalTokens")]`, `[]` (note: `vector` is intentionally excluded because it is stored as an encoded string)
31. `"music-dj-playlists"`: `true`, `false`, `[]`, `[]`, `[]`
32. `"connections"`: `true`, `true`, defaults=`["enabled", "imagePath"]`, fields=`[nullable_object("defaultParameters"), nullable_object("capabilities"), nullable_object("providerMetadata"), boolish("isDefault"), boolish("default"), boolish("useForRandom"), boolish("defaultForAgents"), boolish("useOwnSamplingSettings")]`, cleanup=`[RemoveOwnedMedia]`
33. `"connection-folders"`: `true`, `false`, defaults=`["color", "collapsed", "sortOrder", "order"]`, `[]`, cleanup=`[ClearConnectionFolder]`
34. `"chats"`: `true`, `true`, defaults=`["metadata", "gameState", "characterIds"]`, fields=`[array("characterIds"), array("activeLorebookIds"), array("activeAgentIds"), array("activeToolIds"), array("memories"), array("notes"), nullable_object("metadata"), nullable_object("gameState")]`, `[]`
35. `"chat-folders"`: `true`, `false`, defaults=`["color", "collapsed", "sortOrder", "order"]`, fields=`[boolish("collapsed")]`, cleanup=`[ClearChatFolder]`
36. `"messages"`: `true`, `false`, defaults=`["extra"]`, fields=`[array("swipes"), array("images"), array("attachments"), nullable_object("extra")]`, cleanup=`[DeleteMessageTrackerSnapshots]`
37. `"deki-sessions"`: `true`, `true`, `[]`, `[nullable_object("compaction")]`, `[]`
38. `"deki-messages"`: `true`, `true`, `[]`, `[nullable_object("action"), nullable_object("actionApplication"), array("workspaceTrace"), array("workspaceHistory")]`, `[]`
39. `"message-swipes"`: `true`, `true`, `[]`, `[nullable_object("extra")]`, `[]`
40. `"custom-tools"`: `true`, `true`, `[]`, `[object("parametersSchema")]`, `[]`
41. `"regex-scripts"`: `true`, `true`, `[]`, `[array("placement"), array("trimStrings"), array("targetCharacterIds")]`, `[]`
42. `"app-settings"`: `true`, `false`, `[]`, `[]`, `[]`
43. `"gallery"`: `true`, `false`, `[]`, `[]`, `[RemoveOwnedMedia]`
44. `"character-gallery"`: `true`, `false`, `[]`, `[]`, `[RemoveOwnedMedia]`
45. `"persona-gallery"`: `true`, `false`, `[]`, `[]`, `[RemoveOwnedMedia]`
46. `"global-gallery"`: `true`, `false`, `[]`, `[]`, `[RemoveOwnedMedia]`
47. `"gallery-folders"`: `true`, `false`, `[]`, `[]`, `[ClearGalleryFolder]`
48. `"background-metadata"`: `true`, `false`, `[]`, `[]`, `[]`
49. `"sprites"`: `true`, `false`, `[]`, `[]`, `[]`
50. `"knowledge-sources"`: `true`, `false`, `[]`, `[]`, `[]`
51. `"game-state-snapshots"`: `true`, `true`, `[]`, `[array("presentCharacters"), array("recentEvents"), nullable_object("playerStats"), nullable_object("metadata"), nullable_array("personaStats")]`, `[]`

### Lookup Functions (`pub(crate)`)

- `collection_contract(collection: &str) -> Option<&'static StorageCollectionContract>`
- `profile_collections() -> impl Iterator<Item = &'static str>` (where `contract.profile` is true)
- `startup_json_repair_collections() -> impl Iterator<Item = &'static str>` (where `contract.startup_json_repair` is true)

### Unit Tests

- Verify all collection names in `COLLECTIONS` are unique.
- Verify core contracts (`connections`, `lorebooks`, `personas`, `memory-knowledge-edges`) report expected `profile`, `startup_json_repair`, `create_default_fields`, `typed_json_fields`, and `delete_cleanup`.

---

## 3. `src-tauri/src/commands/storage/generation.rs`

Connection health checks and test messages.

### Public API (`pub(crate)`)

- `pub(crate) async fn test_connection(state: &AppState, id: &str) -> AppResult<Value>`
  - Delegates directly to `super::llm::connection_auth_check(state, id).await`.
- `pub(crate) async fn test_message(state: &AppState, id: &str) -> AppResult<Value>`
  - Records `Instant::now()`.
  - If `super::sidecar::is_sidecar_connection_id(id)` is true, delegates to `super::sidecar::test_message(state).await`.
  - Otherwise loads runtime connection via `connection_secrets::connection_for_runtime(state, id)?`, parses `defaultParameters` (JSON object directly, or JSON-encoded object string, else `{}`), builds a `marinara_llm::LlmRequest` with one `user` message `"hi"` (`name: None`, `images: Vec::new()`, `tool_call_id: None`, `tool_calls: None`, `provider_metadata: None`, `tools: Vec::new()`), calls `marinara_llm::complete(request).await?`, and returns `json!({ "success": true, "response": response, "latencyMs": started.elapsed().as_millis() })`.

---

## 4. `src-tauri/src/commands/storage/http.rs`

SSRF-hardened remote JSON/binary fetching, managed local asset loading (`asset://localhost/...` and `http://asset.localhost/...`), and encrypted GIPHY API key config + GIF search.

Note: `src-tauri/src/commands/storage/http.rs` is listed in `.github/workflows/windows-rust.yml`, so `#[cfg(unix)]` (`libc::O_NOFOLLOW`) and `#[cfg(windows)]` (`FILE_FLAG_OPEN_REPARSE_POINT = 0x0020_0000`) are permitted here.

### Constants

- `MAX_BINARY_RESPONSE_BYTES: u64 = 25 * 1024 * 1024`
- `MAX_BINARY_REDIRECTS: usize = 5`
- `MAX_JSON_RESPONSE_BYTES: usize = 10 * 1024 * 1024`
- `GIPHY_SETTINGS_KEY = "giphy"`
- `GIPHY_API_KEY_ENCRYPTED_FIELD = "apiKeyEncrypted"`
- `GIPHY_API_KEY_FIELD = "apiKey"`
- `GIPHY_API_KEY_MAX_LEN: usize = 256`

### Public API (`pub(crate)`)

1. `pub(crate) async fn http_json(url: &str) -> AppResult<Value>`
   - Validates outbound URL with `marinara_security::is_allowed_outbound_url(url, false)` (returns `AppError::invalid_input(format!("Outbound URL is not allowed: {url}"))` if disallowed) and parses with `reqwest::Url::parse`.
   - Follows up to `MAX_BINARY_REDIRECTS` redirects manually (`reqwest::redirect::Policy::none()`, 30s timeout, `accept: application/json`), resolving and pinning non-IP hostnames via `tokio::net::lookup_host` + `client_builder.resolve_to_addrs(host, addresses)` while rejecting any resolved IP where `marinara_security::is_local_or_reserved_ip(addr.ip())` is true.
   - Re-validates every `Location` header (resolved via `current_url.join(location)`) through the same SSRF guard. Exceeding redirect limit returns `AppError::invalid_input("Remote URL exceeded redirect limit")`.
   - Streams response chunks with cap `MAX_JSON_RESPONSE_BYTES` (returns `AppError::new("upstream_json_error", "Upstream JSON response exceeded maximum allowed size")` if exceeded).
   - Non-success HTTP status returns `AppError::with_details("upstream_request_failed", format!("Upstream returned {status}"), json!({ "body": text.chars().take(500).collect::<String>() }))`.
   - Parses JSON with `serde_json::from_slice`, mapping errors to `AppError::new("upstream_json_error", ...)`.
   - Client build error -> `"http_client_error"`; send error -> `"upstream_request_failed"`.

2. `pub(crate) async fn http_binary(url: &str, fallback_mime: &str) -> AppResult<Value>`
   - Same SSRF validation, DNS resolution/pinning, and manual redirect loop (60s timeout, max 5 redirects).
   - Non-success status -> `AppError::new("upstream_request_failed", format!("Upstream returned {status}"))`.
   - Extracts `content-type` header (or `fallback_mime`), normalizes MIME type before `;` lowercased, and requires `image/*`, `audio/*`, `video/*`, `application/octet-stream`, or `binary/octet-stream` (else `AppError::invalid_input(format!("Unsupported remote content type: {mime_type}"))`).
   - Enforces `MAX_BINARY_RESPONSE_BYTES` on both `content_length()` and actual `response.bytes().await` length (`AppError::invalid_input("Remote file is too large")`, body read error -> `"upstream_body_error"`).
   - Returns `json!({ "base64": general_purpose::STANDARD.encode(bytes), "mimeType": mime_type })`.

3. `pub(crate) async fn load_url_binary_for_state(state: &AppState, url: &str, fallback_mime: &str) -> AppResult<Value>`
   - Attempts local managed asset loading first if `url` starts with `asset://localhost/` or `http://asset.localhost/`; if it matches a managed local asset URL, loads and returns it (or returns its error); otherwise falls back to `http_binary(url, fallback_mime).await`.
   - **Local Asset URL validation & TOCTOU safety:**
     - Strips query `?` and fragment `#`; requires non-empty path.
     - Rejects NUL bytes or `.`/`..` path components after percent-decoding. If encoded path contains no `/`, decoded path must be absolute; if it contains `/`, every `/` segment after percent-decoding must be non-empty, not `.` or `..`, and contain neither `/` nor `\`.
     - Canonicalizes candidate path (missing -> `AppError::new("local_asset_not_found", ...)`) and `state.data_dir`.
     - Must be inside canonical `state.data_dir` (`"Managed local asset URL is outside the app data directory"`) AND inside one of the allowed canonicalized subdirs: `avatars`, `backgrounds`, `fonts`, `gallery`, `knowledge-sources`, `lorebooks/images`, `sprites`, `voice-notes` (`"Managed local asset URL is outside allowed media directories"`).
     - Captures `same_file::Handle::from_path(&canonical_path)`, opens file with no-follow flag (`O_NOFOLLOW` on unix, `FILE_FLAG_OPEN_REPARSE_POINT` on windows), compares `same_file::Handle::from_file(file.try_clone()?)` against expected handle (mismatch -> `AppError::invalid_input("Managed local asset changed before it could be read")`), checks `!metadata.file_type().is_symlink() && metadata.is_file()` (else `AppError::invalid_input("Managed local asset URL does not point to a file")`), enforces `MAX_BINARY_RESPONSE_BYTES` on metadata and bounded `file.take(MAX_BINARY_RESPONSE_BYTES + 1)` read (`"Local asset file is too large"`).
     - Determines MIME type from extension (`jpg`/`jpeg` -> `image/jpeg`, `png` -> `image/png`, `webp` -> `image/webp`, `gif` -> `image/gif`, `avif` -> `image/avif`, `svg` -> `image/svg+xml`, `bmp` -> `image/bmp`, `mp3` -> `audio/mpeg`, `wav` -> `audio/wav`, `ogg` -> `audio/ogg`, `webm` -> `video/webm`, `mp4` -> `video/mp4`, default `fallback_mime`).
     - Returns `json!({ "base64": ..., "mimeType": ... })`.

4. `pub(crate) fn giphy_config(state: &AppState) -> AppResult<Value>`
   - Reads stored GIPHY API key from `app-settings` record `"giphy"` (prefers encrypted `apiKeyEncrypted` decrypted with `connection_secrets::SECRET_DOMAIN_GIPHY`, falls back to legacy plaintext `apiKey`; validates length <= 256 and no whitespace without mutating malformed records) and environment (`GIPHY_API_KEY` or `VITE_GIPHY_API_KEY`, trimmed non-empty).
   - `source`: `"stored"` if stored key present, else `"env"` if env key present, else `"missing"`.
   - Returns `json!({ "hasApiKey": stored.is_some() || env.is_some(), "apiKey": if stored.is_some() { json!(connection_secrets::API_KEY_MASK) } else { Value::Null }, "source": source, "envConfigured": env.is_some() })`.

5. `pub(crate) fn giphy_update_config(state: &AppState, body: Value) -> AppResult<Value>`
   - Requires JSON object with string `apiKey` (else `AppError::invalid_input("apiKey is required")`).
   - Trimmed empty string deletes `app-settings`/`"giphy"` and returns `giphy_config(state)`.
   - Non-empty string validates length <= 256 and no whitespace (else `AppError::invalid_input("Paste only the GIPHY API key, without spaces or line breaks.")`), encrypts via `connection_secrets::encrypt_secret_with_aad(state, api_key, connection_secrets::SECRET_DOMAIN_GIPHY)?`, upserts `{ "apiKeyEncrypted": ... }` into `app-settings`/`"giphy"`, and returns `giphy_config(state)`.

6. `pub(crate) async fn gifs_search(state: &AppState, route: &ParsedPath) -> AppResult<Value>`
   - Resolves effective GIPHY key (stored then env; missing -> `AppError::new("external_service_unavailable", "GIF search requires a GIPHY API key")`).
   - Reads query params: `q` (default `""`), `limit` (default `20`, capped at `50`), `pos` (offset, default `0`).
   - Calls `https://api.giphy.com/v1/gifs/{trending|search}` with 15s timeout, `Policy::none()`, query params `api_key`, `limit`, `offset`, `rating=r`, plus `q` when non-empty. Redacts sensitive text from request/decode errors (`gif_request_failed`, `gif_response_error`).
   - Maps `data` items into `{ id, title, preview (fixed_height_small.url || fixed_height.url || ""), url (original.url || fixed_height.url || ""), width (fixed_height.width parsed u32 default 200), height (fixed_height.height parsed u32 default 200) }`, and computes `next` as `(offset + count).to_string()` if `offset + count < total_count` else `""`.
   - Returns `json!({ "results": results, "next": next })`.

### Unit Tests

Include thorough unit tests covering:

- Local asset URL parsing (valid relative/absolute shapes, malformed traversal/encoded-slash/evil-host shapes).
- TOCTOU handle mismatch & file replacement detection.
- Unix symlink inside managed directory reading canonical target (`#[cfg(unix)]`).
- SSRF blocking of local/reserved hosts (`169.254.169.254`, `localhost`, `127.0.0.1`, `10.0.0.5`, `192.168.1.1`, `[::1]`).
- Redirect revalidation blocking reserved locations & allowing public relative locations.
- DNS resolution skipping IP literals and rejecting `localhost`.
- GIPHY config encryption/masking, clear, env fallback on malformed encrypted/plaintext stored keys (without repair writes), and clearing exposing env fallback (guarding env vars with a `Mutex`).

---

## 5. `src-tauri/src/commands/storage/knowledge.rs`

Knowledge source file storage (`<data_dir>/knowledge-sources/` + `meta.json`) and text extraction.

### Public API (`pub(crate)`)

- `pub(crate) fn knowledge_meta_path(state: &AppState) -> PathBuf` -> `state.data_dir.join("knowledge-sources").join("meta.json")`
- `pub(crate) fn read_knowledge_meta(state: &AppState) -> AppResult<Map<String, Value>>` -> returns empty `Map` if `meta.json` doesn't exist, else parses JSON object.
- `pub(crate) fn write_knowledge_meta(state: &AppState, meta: &Map<String, Value>) -> AppResult<()>` -> creates parent dir and writes pretty JSON.
- `pub(crate) fn knowledge_sources_call(state: &AppState, method: &str, rest: &[&str], body: Value) -> AppResult<Value>`:
  - Ensures `<data_dir>/knowledge-sources` exists.
  - `("GET", [])`: lists metadata values sorted descending by `uploadedAt` string.
  - `("POST", ["upload"])`: decodes file via `decode_uploaded_file(&body)?`, validates lowercase extension in `[".txt", ".md", ".csv", ".json", ".xml", ".html", ".htm", ".log", ".yaml", ".yml", ".tsv", ".pdf"]` (else `AppError::invalid_input(format!("Unsupported knowledge source type: {ext}"))`), writes `{id}{ext}`, records `{ id, originalName, filename, size, uploadedAt }` in `meta.json`, returns entry.
  - `("DELETE", [id])`: validates `filename` inside `dir` via `marinara_security::assert_inside_dir(&dir, Path::new(filename))` BEFORE mutating metadata or deleting; removes file best-effort, deletes entry from `meta.json`, returns `json!({ "success": true })`. Missing entry -> `AppError::not_found("Knowledge source not found")`.
  - `("GET", [id, "text"])`: looks up entry (missing -> `not_found("Knowledge source not found")`), gets `filename` (missing -> `not_found("Knowledge source file missing")`), checks `assert_inside_dir(&dir, Path::new(filename))`, extracts text (for `.pdf`, calls `pdf_extract::extract_text(path).unwrap_or_else(|_| "[PDF text extraction failed]".to_string())`; otherwise reads bytes and converts UTF-8 lossily), returns `json!({ "id": id, "originalName": ..., "text": text })`.
  - Any other route -> `AppError::new("route_not_found", format!("Unknown knowledge-sources route: {method} /{}", rest.join("/")))`.

### Unit Tests

- Reject metadata filename path escape (`../outside.txt`) on both `GET /[id]/text` and `DELETE /[id]` without leaking contents or deleting the outside file or mutating metadata.

---

## 6. `src-tauri/src/commands/storage/personas.rs`

Persona duplication (with managed avatar copy) and single-active persona toggling.

### Public API (`pub(crate)`)

- `pub(crate) fn duplicate_persona(state: &AppState, id: &str) -> AppResult<Value>`
  - Loads required persona record from `"personas"` (`get_required`).
  - Checks managed avatar file via `media_uploads::managed_record_file_path(state, "avatars/personas", &record, "avatarFilePath", "avatarFilename")?`.
    - If found: copies file using `media_uploads::persist_image_file_copy(state, "avatars/personas", filename_hint, &avatar_path)?` where `filename_hint` is non-blank `avatarFilename` or `id`. Updates `avatarPath`, `avatarFilePath`, `avatarFilename` (and `avatar` if the key already existed in the record).
    - If not found but either `avatarFilePath` or `avatarFilename` was non-null: clears `avatarFilePath` and `avatarFilename` to `Value::Null`.
  - Removes `id`, appends `" Copy"` to `name` if present as string, sets `isActive: false` and `active: false`, and calls `state.storage.create("personas", record)`.
- `pub(crate) fn activate_persona(state: &AppState, id: &str) -> AppResult<Value>`
  - Verifies target persona exists (`get_required`).
  - Lists all `"personas"` records; for each with string `id`, computes target `active = persona_id == id`.
  - Evaluates boolish `isActive` and `active` (`Bool`, case-insensitive string `"true"|"1"|"yes"|"on"`, non-zero non-NaN number). Also checks whether either field is present and non-boolean (legacy flag).
  - Patches only records whose `isActive != active || active_alias != active || has_legacy_active_flag` with `json!({ "isActive": active, "active": active })`.
  - Returns updated `get_required(state, "personas", id)`.

---

## 7. `src-tauri/src/commands/storage/translation.rs`

Multi-provider text translation (`ai`, `deeplx`, `deepl`, `google`) with DeepLX SSRF protection.

### Constants

- `TRANSLATION_TEXT_MAX_CHARS: usize = 50_000`
- `DEEPLX_LOCAL_URLS_ENABLED_FLAG: &str = "DEEPLX_LOCAL_URLS_ENABLED"`

### Public API (`pub(crate)`)

- `pub(crate) async fn translate_text(state: &AppState, body: Value) -> AppResult<Value>`
  - Parses required `text` (`text.chars().count() <= 50_000`, else `AppError::invalid_input(format!("text must be {TRANSLATION_TEXT_MAX_CHARS} characters or fewer"))`), required `provider` (`"ai" | "deeplx" | "deepl" | "google"` trimmed; any other value returns `AppError::invalid_input(format!("Unsupported translation provider: {other}. Expected ai, deeplx, deepl, or google."))` with NO silent fallback), and required trimmed `targetLanguage`.
  - Dispatches to:
    - **`ai`**: requires `connectionId`, resolves runtime connection via `connection_secrets::connection_for_runtime`, builds `marinara_llm::LlmRequest` with system prompt `"You are a translator. Translate accurately, preserving markdown, formatting, names, and action asterisks. Output only the translated text."`, user prompt `"Translate the following text to {target_language}:\n\n{text}"`, `parameters: json!({ "temperature": 0.3 })`, returns trimmed completion string.
    - **`deeplx`**: requires `deeplxUrl`, validates http/https URL with hostname and no query/fragment, appends `"translate"` path segment (popping trailing empty segment first). Checks `provider_local_urls_enabled("DEEPLX_LOCAL_URLS_ENABLED")`; checks `marinara_security::is_allowed_outbound_url(url.as_str(), allow_local_urls)` and DNS resolution/pinning when `!allow_local_urls` (error mentions `DEEPLX_LOCAL_URLS_ENABLED=true` and redacts sensitive text). POSTs `{ "text": text, "source_lang": "auto", "target_lang": target_language.to_ascii_uppercase() }` with 15s timeout and `Policy::none()`, extracts `data` or `alternatives[0]` string (default `""`). Errors use `"translation_client_error"` / `"translation_failed"`.
    - **`deepl`**: requires `deeplApiKey`; uses `https://api-free.deepl.com/v2/translate` if key ends with `:fx`, else `https://api.deepl.com/v2/translate`; POSTs with `Authorization: DeepL-Auth-Key {api_key}` and `{ "text": [text], "target_lang": target_language.to_ascii_uppercase() }` (15s timeout); extracts `translations[0].text` (default `""`).
    - **`google`**: rejects `text.len() > 5000` (`AppError::invalid_input("Text too long for Google Translate. Use DeepL or AI translation for longer text.")`), GETs `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl={enc_lang}&dt=t&q={enc_text}` using `super::images::percent_encode_component` (15s timeout), concatenates `segment[0]` strings from top-level array `[0]`.
  - Returns `json!({ "translatedText": translated })`.

### Unit Tests

- Missing provider, unknown provider (no google fallback), blank targetLanguage, text exceeding `TRANSLATION_TEXT_MAX_CHARS`.
- DeepLX URL appends `/translate`.
- DeepLX rejects private (`192.168.1.20:1188`) and loopback (`127.0.0.1:1188`) without opt-in (error includes `DEEPLX_LOCAL_URLS_ENABLED`), and allows loopback with opt-in (`resolved_addresses.is_none()`).

---

## 8. `src-tauri/src/commands/storage/commands/local_files.rs`

Desktop/mobile Tauri commands for token-gated chunked local file saving with atomic commit & rollback, supporting filesystem paths and Android `content://` URIs.

Note: This file is NOT in `.github/workflows/windows-rust.yml`. Do NOT use `#[cfg(windows)]` in this file. `#[cfg(unix)]` with `libc::O_NOFOLLOW` when opening temp files is fine and matches the existing behavior.

### Public Types & Tauri Commands (`pub`)

- `#[derive(Debug, Deserialize)] #[serde(rename_all = "camelCase")] pub struct SaveDialogFilter { pub name: String, pub extensions: Vec<String> }`
- `#[tauri::command] pub async fn local_file_save_pick(app: tauri::AppHandle, title: Option<String>, default_path: Option<String>, filters: Option<Vec<SaveDialogFilter>>) -> Result<Value, AppError>`
  - Configures `app.dialog().file()` with trimmed non-empty `title`, `default_path` (`set_file_name`), and `filters` (extensions trimmed and leading `.` stripped).
  - Opens save file dialog via `tokio::sync::oneshot::channel()`. If cancelled, returns `json!({ "cancelled": true })`.
  - If `DialogFilePath::Url(url)` with `url.scheme() == "content"`: derives filename from last non-empty URI path segment (or `default_path` fallback or `""`), issues a `ContentUri` save token with a random `de-koi-save-{nonce}.tmp` path in `std::env::temp_dir()`.
  - Otherwise converts via `other.into_path()`, extracts filename, rejects symlink destination (`fs::symlink_metadata`), requires filename present, and issues a `Path` save token.
  - Tokens: 32 random bytes from `rand::rngs::SysRng` encoded `URL_SAFE_NO_PAD`, stored in `LazyLock<Mutex<HashMap<String, PendingSaveTarget>>>` with 15-minute TTL (`SAVE_TOKEN_TTL`) and capacity cap `MAX_PENDING_SAVE_TOKENS = 64` (evicting expired entries, and if still full, evicting the oldest `expires_at`).
  - Returns `json!({ "cancelled": false, "saveToken": save_token, "filename": filename })`.
- `#[tauri::command] pub fn local_file_save(app: tauri::AppHandle, save_token: String, base64: String, session_id: String, append: Option<bool>, complete: Option<bool>) -> Result<Value, AppError>`
  - Validates `save_token` and `session_id` are non-empty ASCII alphanumeric/`-`/`_` identifiers (`"Save token is invalid"`, `"Save session id is invalid"`).
  - Resolves save target:
    - If no `session_id` bound yet and `!should_append`, binds `session_id`.
    - If no `session_id` bound yet and `should_append`, errors (`"Cannot append before the save session has been started"`).
    - If bound to a different `session_id`, errors (`"Save session id does not match the save token"`).
    - Unknown/expired/used token errors (`"Save token is unknown, expired, or already used"`).
  - Temp path for `Path(target)`: sibling `.{filename}.{session_id}.tmp` (rejecting symlinks on target and temp).
  - Decodes trimmed base64 (`"Saved file content is not valid base64: ..."`), creates parent dirs, opens temp file (`create_new(true)` on first chunk, `append(true)` on subsequent chunks, `O_NOFOLLOW` on unix), writes and flushes.
  - If `complete.unwrap_or(false)`:
    - For `Path(target)`: atomic commit via backup sibling `.{filename}.{session_id}.backup` (rejecting symlinks on target, temp, backup; moving existing target to backup, renaming temp to target, deleting backup on success; on rename failure restoring backup to target — if restore also fails, returning `AppError::with_details("io_error", "Failed to commit saved file: {commit_error}; failed to restore previous file: {rollback_error}", json!({ "commitError": ..., "rollbackError": ... }))`).
    - For `ContentUri { url, temp_path }`: copies temp file in 64 KiB chunks into `app.fs().open(tauri_plugin_fs::FilePath::Url(url.clone()), OpenOptions::new().write(true).truncate(true))`, flushes, removes temp file.
    - Consumes save token so it is single-use.
  - Returns `json!({ "saved": true })`.
- `#[tauri::command] pub fn local_file_save_cleanup(save_token: String, session_id: String) -> Result<Value, AppError>`
  - Validates token & session id, consumes token (enforcing matching session id if one was bound), rejects symlink on temp path, removes temp file -> `json!({ "cleaned": true })` if removed, `json!({ "cleaned": false })` if `NotFound`.

### Unit Tests

- Chunked save writes temp, commits exact bytes on final chunk, removes temp, rejects token reuse.
- Cleanup removes temp without touching existing destination file.
- Rejects unknown token and mismatched session id.
- Successful commit replaces existing destination and removes backup.
- Rollback restore failure reports both commit failure and rollback failure (`code == "io_error"`).

---

## 9. `src-tauri/src/commands/storage/commands/chats.rs`

Thin desktop Tauri command wrappers delegating to `super::{chat_memory, chats, message_search, shared}`.

### Exact Tauri Commands (`#[tauri::command] pub`)

All signatures and parameter names must match exactly (Tauri derives JS camelCase arg names from Rust snake_case params):

1. `chat_memories_list(state: State<'_, AppState>, chat_id: String, limit: Option<u32>, order: Option<String>, exclude_recent_message_ids: Option<Vec<String>>, exclude_recent_start_at: Option<String>) -> Result<Value, AppError>` -> `chat_memory::list_chat_memories_excluding_recent`
2. `async fn chat_memory_create(state, chat_id: String, body: Value)` -> `chat_memory::create_chat_memory`
3. `chat_memory_delete(state, chat_id: String, memory_id: String)` -> `chat_memory::delete_chat_memory`
4. `async fn chat_memory_update(state, chat_id: String, memory_id: String, body: Value)` -> `chat_memory::update_chat_memory`
5. `chat_memory_soft_delete(state, chat_id: String, memory_id: String)` -> `chat_memory::soft_delete_chat_memory`
6. `async fn chat_memory_restore(state, chat_id: String, memory_id: String)` -> `chat_memory::restore_chat_memory`
7. `chat_memory_pin(state, chat_id: String, memory_id: String, pinned: bool)` -> `chat_memory::pin_chat_memory`
8. `async fn chat_memory_correct(state, chat_id: String, memory_id: String, body: Value)` -> `chat_memory::correct_chat_memory`
9. `chat_memories_clear(state, chat_id: String)` -> `chat_memory::clear_chat_memories`
10. `async fn chat_memories_refresh(state, chat_id: String, source_message_ids: Option<Vec<String>>)` -> `chat_memory::refresh_chat_memories_for_source_messages`
11. `chat_memory_capture_preview(state, body: Value)` -> `chat_memory::preview_chat_memory_capture`
12. `async fn chat_memory_capture_commit(state, body: Value)` -> `chat_memory::commit_chat_memory_capture`
13. `async fn chat_memories_migrate(state, chat_id: String)` -> `chat_memory::migrate_chat_memories`
14. `async fn chat_memory_indexes_rebuild(state, chat_id: String)` -> `chat_memory::rebuild_chat_memory_indexes`
15. `chat_memories_export(state, chat_id: String)` -> `chat_memory::export_chat_memories`
16. `async fn chat_memories_import(state, chat_id: String, body: Value, replace: Option<bool>)` -> `chat_memory::import_chat_memories`
17. `chat_notes_list(state, chat_id: String)` -> `chats::list_chat_notes`
18. `chat_note_delete(state, chat_id: String, note_id: String)` -> `chats::delete_chat_note`
19. `chat_notes_clear(state, chat_id: String)` -> `chats::clear_chat_notes`
20. `async fn chat_group_delete(state, group_id: String, delete_memories: Option<bool>)` -> `tauri::async_runtime::spawn_blocking` calling `chats::delete_chat_group_with_options(&state, &group_id, true)` if `delete_memories.unwrap_or(false)` else `chats::delete_chat_group(&state, &group_id)`, mapping join error to `AppError::new("task_join_error", ...)`
21. `chat_autonomous_unread_mark(state, chat_id: String, body: Value)` -> `chats::mark_autonomous_unread`
22. `chat_autonomous_unread_clear(state, chat_id: String)` -> `chats::clear_autonomous_unread`
23. `chat_summary_maps_patch(state, chat_id: String, patch: Value)` -> `chats::patch_chat_summary_maps`
24. `chat_messages_bulk_delete(state, chat_id: String, message_ids: Vec<String>)` -> `chats::bulk_delete_messages(&state, &chat_id, json!({ "messageIds": message_ids }))`
25. `chat_message_count(state, chat_id: String)` -> `Ok(json!({ "count": state.storage.count_messages_for_chat(&chat_id)? }))`
26. `chat_sibling_conversation_context(state, body: Value)` -> `chats::sibling_conversation_context`
27. `async fn chat_messages_search(state, body: Value)` -> `spawn_blocking` calling `message_search::search_messages(&state, body)`
28. `chat_branch(state, chat_id: String, up_to_message_id: Option<String>)` -> `chats::branch_chat(&state, &chat_id, json!({ "upToMessageId": up_to_message_id }))`
29. `chat_message_swipes(state, chat_id: String, message_id: String)` -> `chats::message_swipes(&state, "GET", &chat_id, &message_id, Value::Null)`
30. `chat_message_add_swipe(state, chat_id: String, message_id: String, body: Value)` -> `Ok(shared::project_timeline_message(chats::message_swipes(&state, "POST", &chat_id, &message_id, body)?))`
31. `chat_message_update_content_if_unchanged(state, chat_id: String, message_id: String, expected_content: String, content: String)` -> `chats::update_message_content_if_unchanged`
32. `async fn chat_message_set_active_swipe(state, chat_id: String, message_id: String, index: i64)` -> `spawn_blocking` returning `Ok(shared::project_timeline_message(chats::set_active_swipe(&state, &chat_id, &message_id, json!({ "index": index }))?))`
33. `chat_message_delete_swipe(state, chat_id: String, message_id: String, index: String)` -> `Ok(shared::project_timeline_message(chats::delete_swipe(&state, &chat_id, &message_id, &index)?))`
34. `async fn chat_evict_prompt_snapshots(state, chat_id: String, keep_last: Option<i64>)` -> `spawn_blocking` calling `chats::evict_prompt_snapshots(&state, &chat_id, keep_last.unwrap_or(2).max(0) as usize)`
35. `chat_connect(state, chat_id: String, target_chat_id: String)` -> `chats::connect_chats`
36. `chat_disconnect(state, chat_id: String)` -> `chats::disconnect_connected_chat`

---

## 10. `src-tauri/src/commands/storage/commands/bot_browser.rs`

Desktop Tauri command wrappers for bot browser GET/POST routes.

### Exact Tauri Commands (`#[tauri::command] pub async`)

- Helper `bot_browser_route(path: &str) -> shared::ParsedPath`: strips leading `/` and optional `"bot-browser/"` prefix, constructs `shared::ParsedPath::new(local)`.
- `bot_browser_get(state: State<'_, AppState>, path: String) -> Result<Value, AppError>`: calls `bot_browser::bot_browser_call(&state, "GET", &rest, &route, Value::Null).await`.
- `bot_browser_post(state: State<'_, AppState>, path: String, body: Option<Value>) -> Result<Value, AppError>`: calls `bot_browser::bot_browser_call(&state, "POST", &rest, &route, body.unwrap_or(Value::Null)).await`.

---

## 11. `src-tauri/src/commands/storage/commands/deki.rs`

Desktop Tauri command wrappers for Deki embedded runtime prompts and workspace controls.

### Exact Tauri Commands (`#[tauri::command] pub async`)

All delegate with `&deki::DekiRuntimeOwner::Embedded`:

1. `deki_prompt(state: State<'_, AppState>, request: Value) -> Result<Value, AppError>` -> `deki::deki_prompt`
2. `deki_prompt_events(state: State<'_, AppState>, request: Value, on_event: tauri::ipc::Channel<Value>) -> Result<Value, AppError>` -> constructs `deki::DekiEventSink::new(move |event| { let _ = on_event.send(event); })` and calls `deki::deki_prompt_with_events`
3. `professor_mari_prompt(state: State<'_, AppState>, request: Value) -> Result<Value, AppError>` -> `deki::deki_prompt`
4. `deki_workspace_status(state: State<'_, AppState>, session_id: String, connection_id: Option<String>) -> Result<Value, AppError>` -> `deki::deki_workspace_status`
5. `deki_workspace_abort(state: State<'_, AppState>, session_id: String) -> Result<Value, AppError>` -> `deki::deki_workspace_abort`
6. `deki_workspace_approve(state: State<'_, AppState>, session_id: String, id: String) -> Result<Value, AppError>` -> `deki::deki_workspace_approve`
7. `deki_workspace_reject(state: State<'_, AppState>, session_id: String, id: String) -> Result<Value, AppError>` -> `deki::deki_workspace_reject`
