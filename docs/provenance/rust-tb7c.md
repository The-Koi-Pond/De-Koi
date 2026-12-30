# Clean-Room Specification: Rust Imports Subsystem (TB-7c)

## Scope

This specification defines the clean-room rebuild of fifteen Rust production modules in the imports subsystem (`src-tauri/src/commands/storage/`):

1. `src-tauri/src/commands/storage/imports.rs`
2. `src-tauri/src/commands/storage/commands/imports.rs`
3. `src-tauri/src/commands/storage/imports/access.rs`
4. `src-tauri/src/commands/storage/imports/normalization.rs`
5. `src-tauri/src/commands/storage/imports/lorebook_signals.rs`
6. `src-tauri/src/commands/storage/imports/timestamps.rs`
7. `src-tauri/src/commands/storage/imports/payloads.rs`
8. `src-tauri/src/commands/storage/imports/st_preset.rs`
9. `src-tauri/src/commands/storage/imports/marinara_helpers.rs`
10. `src-tauri/src/commands/storage/imports/marinara_assets.rs`
11. `src-tauri/src/commands/storage/imports/marinara_chat_bulk.rs`
12. `src-tauri/src/commands/storage/imports/marinara.rs`
13. `src-tauri/src/commands/storage/imports/bulk_chat.rs`
14. `src-tauri/src/commands/storage/imports/bulk_imports.rs`
15. `src-tauri/src/commands/storage/imports/service.rs`

The sibling non-deleted test files (`marinara_tests.rs`, `service_tests.rs`) and already team-owned helper modules (`bulk_backgrounds.rs`, `bulk_personas.rs`, `bulk_progress.rs`, `bulk_runner.rs`, `bulk_scan.rs`, `character_assets.rs`, `lorebook_normalization.rs`, `lorebook_persistence.rs`, `marinara_memories.rs`, `marinara_rollback.rs`, `rollback.rs`) remain in place and serve as golden verification tests and neighbor contracts.

All rebuilt code must compile cleanly under `cargo test --lib` and `cargo clippy --lib --tests -- -D warnings`, follow `rustfmt --edition 2021`, pass `scripts/check-rust-structure.mjs` and `scripts/check-windows-rust-paths.mjs`, and pass all existing tests in `marinara_tests.rs`, `service_tests.rs`, and the module tests.

---

## 1. `src-tauri/src/commands/storage/imports.rs`

Thin facade over `#[path = "imports/service.rs"] mod service;`:

- `pub(crate) use service::{create_lorebook_records, lorebook_entries, replace_lorebook_records};`
- `pub(crate) fn import_call(state: &AppState, rest: &[&str], body: Value) -> AppResult<Value>`
- `#[cfg(feature = "desktop")] pub(crate) fn directory_listing_for_picked_path(path: std::path::PathBuf) -> AppResult<Value>`
- `#[cfg(feature = "desktop")] pub(crate) fn import_stream_channel(state: &AppState, rest: &[&str], body: Value, on_event: tauri::ipc::Channel<Value>) -> AppResult<()>`
- `pub(crate) fn import_stream_callback(state: &AppState, rest: &[&str], body: Value, emit: impl FnMut(Value) -> AppResult<()>) -> AppResult<()>`

---

## 2. `src-tauri/src/commands/storage/commands/imports.rs`

Desktop Tauri command wrappers (exact function & parameter names):

- `knowledge_sources_list(state)` -> `knowledge::knowledge_sources_call(&state, "GET", &[], Value::Null)`
- `knowledge_source_upload(state, body: Value)` -> `POST /upload`
- `knowledge_source_delete(state, id: String)` -> `DELETE /[id]`
- `knowledge_source_text(state, id: String)` -> `GET /[id]/text`
- `import_marinara(state, envelope: Value)` -> `imports::import_call(&state, &["marinara"], envelope)`
- `import_marinara_file(state, body: Value)` -> `&["marinara-file"]`
- `import_st_character(state, body: Value)` -> `&["st-character"]`
- `import_st_character_batch(state, body: Value)` -> `&["st-character", "batch"]`
- `import_st_character_inspect(state, body: Value)` -> `&["st-character", "inspect"]`
- `import_st_chat(state, body: Value)` -> `&["st-chat"]`
- `import_st_chat_into_group(state, body: Value)` -> `&["st-chat-into-group"]`
- `import_st_preset(state, payload: Value)` -> `&["st-preset"]`
- `import_st_lorebook(state, payload: Value)` -> `&["st-lorebook"]`
- `import_list_directory(state, path: String)` -> `imports::import_call(&state, &["list-directory"], json!({ "path": path }))`
- `async fn import_pick_directory(app: tauri::AppHandle)`:
  - On `android`/`ios` returns `Err(AppError::new("unsupported_platform", "Folder picking is not supported on mobile devices."))`.
  - On desktop opens `app.dialog().file().pick_folder` via `tokio::sync::oneshot::channel()`. If cancelled returns `json!({ "cancelled": true })`. Otherwise converts via `selected.into_path()`, runs `imports::directory_listing_for_picked_path(path)` in `spawn_blocking` (join error -> `"task_join_error"`), inserts `"cancelled": false`, and returns the listing.
- `import_st_bulk_scan(state, payload: Value)` -> `&["st-bulk", "scan"]`
- `import_st_bulk_run(state, payload: Value)` -> `&["st-bulk", "run"]`
- `import_st_bulk_run_events(state, payload: Value, on_event: tauri::ipc::Channel<Value>) -> Result<(), AppError>` -> `imports::import_stream_channel(&state, &["st-bulk", "run"], payload, on_event)`

---

## 3. `src-tauri/src/commands/storage/imports/access.rs`

Filesystem access control, folder token issuance/validation (15-minute TTL), directory listing, and small JSON/path helpers.

### Exports (`pub(super)`)

- `parse_object(raw: &[u8]) -> AppResult<Value>`
- `parse_json_text(raw: &str) -> AppResult<Value>`
- `file_stem(path: &Path) -> String`: file stem or `"Imported"` if empty/missing.
- `modified_at(path: &Path) -> Value`: file mtime epoch milliseconds as JSON string, else `Value::Null`.
- `home_dir() -> PathBuf`: `USERPROFILE` or `HOME` or `current_dir()` or `"."`.
- `resolve_import_folder(body: &Value) -> AppResult<PathBuf>`:
  - Reads trimmed `folderPath` and `folderToken`.
  - If `folderToken` is non-empty: prunes expired tokens (`FOLDER_TOKEN_TTL_MS = 15 * 60 * 1000`), looks up token (missing -> `"Folder token is missing or expired"`), verifies canonical `folderPath` matches token path when provided (`"Folder token does not match folderPath"`), and if `IMPORT_ALLOWED_ROOTS` is configured verifies token path is inside allowed roots (`"folderPath is not allowed. Use the folder picker/browser or set IMPORT_ALLOWED_ROOTS."`).
  - If no `folderToken`: requires non-empty `folderPath` (`"folderPath or folderToken is required"`), canonicalizes as directory (`"Not a directory"`), and requires it to be inside `IMPORT_ALLOWED_ROOTS` (comma-separated canonical dirs).
- `directory_listing(path: PathBuf, picker_selected: bool) -> AppResult<Value>`:
  - Canonicalizes `path` (empty -> `home_dir()`).
  - If `IMPORT_ALLOWED_ROOTS` is non-empty and path is outside allowed roots -> returns `Ok(json!({ "success": false, "error": "Access denied: path outside allowed import roots" }))`.
  - If `!picker_selected && !is_home_contained(&path) && !allowed` -> returns `Ok(json!({ "success": false, "error": "Access denied: path outside home directory" }))`.
  - Lists non-hidden child directory names sorted case-insensitively (propagating `fs::read_dir` errors), issues a folder token (`new_id()`), and returns `json!({ "success": true, "path": path.to_string_lossy(), "folderToken": token, "folders": folders })`.

### Unit Tests

- Denies unpicked paths outside home/allowed roots with `"Access denied: path outside home directory"` and no `folderToken`.
- Authorizes picker-selected path with a `folderToken`.
- `readable_child_folders` propagates read errors on missing directories.

---

## 4. `src-tauri/src/commands/storage/imports/normalization.rs`

Field extraction and SillyTavern character card normalization (`pub(super)`):

- `string_field(value: &Value, key: &str) -> String`
- `string_array(value: Option<&Value>) -> Vec<String>`: array of strings, or JSON-array string (falling back to single-element vec if non-blank non-JSON string), else empty vec.
- `unique_nonempty_strings(values: Vec<String>) -> Vec<String>`: trimmed, deduplicated preserving order.
- `first_string(values: Vec<Option<&Value>>) -> String`: first non-blank trimmed string, else `""`.
- `source_character_data(payload: &Value) -> Value`: unwraps `.data` object when `spec` is `"chara_card_v2" | "chara_card_v3"` or `type == "character"`, else clones `payload`.
- `embedded_lorebook(payload: &Value) -> Option<Value>`: checks `payload.character_book`, `wrapped.character_book`, `payload.data.character_book`; selects candidate with maximum `lorebook_entry_count > 0`.
- `alt_descriptions(data: &Value) -> Value`: checks `extensions.altDescriptions`, `extensions.alt_descriptions`, `altDescriptions`, `alternate_descriptions` (must be array, default `[]`).
- `strip_stale_embedded_lorebook_pointer(data: &mut Value)`: removes `lorebookId` under `/extensions/importMetadata/embeddedLorebook` if object.
- `character_import_extensions(payload, data, embedded) -> Value`:
  - Clones `data.extensions` object (or empty map).
  - Sanitizes `publicProfile.bannerImage`: keeps ONLY if trimmed string starts with `data:image/` OR (`http://`/`https://` AND `marinara_security::is_allowed_outbound_url(banner, false)`); otherwise removes `bannerImage`.
  - Ensures `altDescriptions` entry via `alt_descriptions(data)`.
  - Copies non-blank `_botBrowserSource` into `extensions.botBrowserSource`.
  - Sets `importMetadata.card = { spec (default "chara_card_v2"), specVersion (default "2.0"), format (default "chara_card_v2") }`, and if `embedded` is `Some(book)`, sets `importMetadata.embeddedLorebook = { hasEmbeddedLorebook: true, entries: lorebook_entry_count(book) }`.
- `normalize_character_data(payload, tag_mode, existing_tags) -> Value`:
  - Filters `tags`: `"none"` clears all; `"existing"` retains tags matching `existing_tags` case-insensitively; otherwise keeps all.
  - Builds normalized character data with `name` (fallback `"Imported Character"`), `description`, `personality`, `scenario`, `first_mes`, `mes_example`, `creator_notes`, `system_prompt`, `post_history_instructions`, `tags`, `creator`, `character_version` (fallback `"1.0"`), `alternate_greetings`, `extensions`, `character_book` (or `null`), then strips stale `lorebookId` pointer.
- `number(value: Option<&Value>, fallback: i64) -> i64`, `optional_number(value: Option<&Value>) -> Value`, `bool_field(value: Option<&Value>, fallback: bool) -> bool`.

---

## 5. `src-tauri/src/commands/storage/imports/lorebook_signals.rs`

Signal-based lorebook entry tag and book category auto-detection (`pub(super)`):

- Signal text per entry: lowercased `"{comment-or-name} {content} {key-or-keys joined by space}"`.
- `detect_entry_tag(entry: &Value) -> String`: counts distinct substring signal matches (ties keep earlier tag; 0 matches -> `""`) across:
  - `"location"`: `city, town, village, forest, mountain, river, cave, dungeon, castle, tower, temple, tavern, inn`
  - `"character"`: `personality, backstory, appearance, motivation, fear, goal, trait`
  - `"item"`: `sword, potion, artifact, weapon, armor, ring, amulet, scroll, tome`
  - `"faction"`: `guild, order, alliance, faction, clan, tribe, house, court`
  - `"lore"`: `history, legend, myth, prophecy, ancient, origin, creation, divine`
  - `"magic"`: `spell, enchant, ritual, arcane, mana, rune, conjur, summon`
  - `"creature"`: `dragon, beast, monster, demon, undead, spirit, elemental, golem`
  - `"event"`: `battle, war, festival, ceremony, ritual, tournament, coronation`
- `detect_category(entries: &[Value], name: &str) -> &'static str`: combines lowercased `name` + all entries' signal texts; highest match count wins (ties favor earlier, default `"world"`):
  - `"world"`: `world, realm, kingdom, empire, continent, geography, climate, history, era, age, calendar, religion, magic system, faction, political, economy, trade, war, alliance, treaty, culture`
  - `"character"`: `personality, backstory, motivation, goal, fear, trait, relationship, family, appearance, outfit, skill, ability, power, weakness, likes, dislikes, occupation, class`
  - `"npc"`: `shopkeeper, innkeeper, guard, merchant, villager, bartender, noble, servant, priest, soldier, bandit, traveler, stranger, quest giver, companion, ally, enemy, rival, mentor`
  - `"spellbook"`: `spell, incantation, cantrip, ritual, fireball, heal, magic missile, lightning bolt, summon, enchant, curse, ward, buff, debuff, attack skill, special attack, technique, martial art, combo`

---

## 6. `src-tauri/src/commands/storage/imports/timestamps.rs`

Trusted timestamp parsing and override application (`pub(super)`):

- `timestamp_overrides_from_value(value: Option<&Value>) -> Option<(String, String)>`:
  - Accepts numeric epoch (seconds if `< 1e12`, else milliseconds), all-digit string `>= 10` chars (seconds if `<= 10` digits, else ms), RFC3339, RFC2822, common local datetime formats (`%Y-%m-%dT%H:%M:%S%.f`, `%Y-%m-%dT%H:%M:%S`, `%Y-%m-%dT%H:%M`, space/slash variants, `%B`/`%b %d, %Y` with 24h or 12h AM/PM), UTC date `%Y-%m-%d`, local dates (`%m/%d/%Y`, `%B %d, %Y`, `%b %d, %Y`), and legacy loose format `YYYY-M-D [@] HhMmSs [ms]`.
  - If given a JSON-encoded string, parses JSON and recurses.
  - If given an object `{ createdAt, updatedAt }`: uses both if valid; if only one side is valid, duplicates it to both; if neither is valid, returns `None`.
- `apply_timestamp_overrides(record: &mut Value, body: &Value, payload: &Value)`:
  - Checks `body.timestampOverrides` / `body.__timestampOverrides`, then `body.{createdAt, updatedAt}`, then `payload.metadata.timestamps`.
  - If resolved, sets `record.createdAt` and `record.updatedAt`.
- Includes unit tests for invalid strings, RFC/numeric strings, legacy loose timestamps, common local date/time strings, and partial-valid object fallback.

---

## 7. `src-tauri/src/commands/storage/imports/payloads.rs`

PNG (`tEXt`/`iTXt` `ccv3` > `chara`) and `.charx` ZIP card parsing with strict zip-bomb caps and JSON/upload payload helpers (`pub(super)`):

- Constants:
  - `CHARX_SPRITES_FIELD = "_charxSprites"`
  - `MAX_CHARX_CARD_JSON_BYTES = 5 * 1024 * 1024`
  - `MAX_CHARX_ASSET_BYTES = 50 * 1024 * 1024`
  - `MAX_CHARX_ENTRIES = 512`
  - `MAX_CHARX_ENTRY_DECLARED_BYTES = 64 * 1024 * 1024`
  - `MAX_CHARX_TOTAL_DECLARED_BYTES = 256 * 1024 * 1024`
- `read_zip_entry_with_limit(bytes, name, limit) -> AppResult<Option<Vec<u8>>>`: checks declared `file.size() > limit as u64` AND streams with `file.take((limit as u64).saturating_add(1))`, rejecting oversized entries with `"ZIP entry {name} is too large ({size} bytes; limit is {limit} bytes)"`. Returns `Ok(None)` on `ZipError::FileNotFound`.
- `read_zip_entry_names(bytes) -> AppResult<Vec<String>>` (note: in `zip` v8 `file.name()` returns `Result<Cow<str>, _>` -> `.into_owned()`).
- `zip_entry_name_case_insensitive(names, expected) -> Option<String>`.
- `image_mime_from_path(path) -> &'static str` (`jpg`/`jpeg`, `webp`, `gif`, `avif`, default `image/png`).
- `extract_charx`: validates package limits (`MAX_CHARX_ENTRIES`, entry cap, total cap), tracks `remaining_total` budget across `card.json`, icon avatar (`type=="icon" && name=="main"`, else any `type=="icon"`, else fallback `assets/icon/images/main.{png,webp,jpg}`), `publicProfile.bannerImage`, and `emotion` sprites (deduplicated by URI, capped at `MAX_CHARX_ENTRIES`). Strips any caller-supplied `_charxSprites` and `_avatarDataUrl` from `card.json` before attaching resolved ones. Resolves `embeded://`, `embedded://`, relative zip paths (not `ccdefault:` and not containing `://`), or inline `data:image/` URLs.
- `parse_character_file(filename, bytes) -> AppResult<Value>`:
  - `.png`: extracts `ccv3` or `chara` from PNG `tEXt` or uncompressed `iTXt` chunks (JSON or base64-encoded JSON), removes `_charxSprites`, attaches `_avatarDataUrl = "data:image/png;base64,..."`.
  - `.charx`: delegates to `extract_charx`.
  - JSON: parses object, rejects top-level lorebooks (has `entries` array/object, not explicit `chara_card_v2`/`v3` or `type=="character"`, and no character-specific fields in root or `.data`) with `"Invalid file format. Expected a JSON character card, PNG with embedded character data, or .charx file."`, strips `_charxSprites`.
- `parse_character_file_from_path(filename, _source_path, bytes) -> AppResult<Value>`: for `.png` parses embedded chara and strips `_charxSprites` WITHOUT embedding `_avatarDataUrl`; otherwise delegates to `parse_character_file`.
- `import_payload(body) -> AppResult<Value>`: if `body.file` exists, decodes upload, parses JSON, merges `body.fields` object into payload; else returns `body`.
- Includes unit tests for stripping `_charxSprites` on JSON cards and ZIP package/entry limit enforcement.

---

## 8. `src-tauri/src/commands/storage/imports/st_preset.rs`

SillyTavern prompt preset importer (`pub(super) fn import_st_preset_payload(state: &AppState, raw: Value, file_name: Option<&str>) -> AppResult<Value>`):

- Resolves name: `raw.name` -> `Read-Me`/`README` prompt `{{// ...` line -> `file_name` -> `"SillyTavern Preset"`, prefixed with `"Imported: "`.
- Extracts `variableGroups` from `{{setvar::name::value}}` occurrences across `prompts`.
- Orders prompts via `prompt_order` entry with `character_id == 100001` (or first entry).
- Parses box-drawing group markers (`┌┎⌈⌜` opens group, `└┖⌊⌞` closes group) into `prompt-groups` records and maps inner prompt identifiers to their `groupId`. Skips empty box-drawing delimiter prompts when emitting sections.
- Maps ST markers (`chatHistory` -> `chat_history` / `"Chat History"`, `charDescription`/`charPersonality`/`scenario`/`enhanceDefinitions` -> `character` / `"Character Info"`, `personaDescription` -> `persona` / `"Persona"`, `worldInfoBefore`/`worldInfoAfter` -> `lorebook` / `"World Info"`, `dialogueExamples` -> `dialogue_examples` / `"Chat Examples"`), deduplicating each marker type once.
- Maps sampling parameters (`temperature` [0,2] default 1, `topP` [0,1] <=0 -> 1, `topK` round >=0, `minP` [0,1], `maxTokens` round >=1 default 4096, `maxContext` round >=1 default 128000, `frequencyPenalty`/`presencePenalty` [-2,2], `reasoningEffort` valid enum or null for `"auto"`, `seed` only when `>= 0`, `assistantPrefill`, `squashSystemMessages` default true, `showThoughts` default true, `strictRoleFormatting: true`, `useMaxContext: false`, `singleUserMessage: false`, `stopSequences: []`, `customParameters: {}`, `verbosity: null`, `serviceTier: null`). Preserves `isDefault` / `default` if supplied.
- Applies entity defaults & timestamp overrides, persists atomically via `crate::storage_commands::prompts::persist_prepared_prompt_tree(state, preset, group_records, section_records, Vec::new())?`, and returns `{ success: true, type: "st_preset", presetId, id, sectionsImported, groupsImported, variableGroups, preset }`.

---

## 9. `src-tauri/src/commands/storage/imports/marinara_helpers.rs`

Small Marinara import helper functions (`pub(super)`):

- `data_string_name`, `data_image_string`, `remove_fields`, `hydrate_metadata_timestamps`, `inherit_wrapper_timestamps`, `apply_import_timestamps`, `array_from_envelope`, `remap_imported_child_order`.

---

## 10. `src-tauri/src/commands/storage/imports/marinara_assets.rs`

Sprite and character gallery restoration (`pub(crate) fn restore_sprites`, `pub(super) fn restore_persona_sprites`, `pub(super) fn restore_character_gallery`):

- Restores inline data-URL sprites under `<data_dir>/sprites/<target_id>` (characters) or `<data_dir>/sprites/personas/<target_id>` (personas), rejecting `target_id` containing `/` or `\`, using `decode_image_payload`, `extension_for_image_mime`, `unique_file_path`, and `write_managed_file_atomically`.
- Restores character gallery items into `"gallery"` via `persist_image_bytes` and creates `"character-gallery"` records via `crate::storage_commands::entity_commands::storage_create_inner`, removing the copied file on storage creation error.

---

## 11. `src-tauri/src/commands/storage/imports/marinara_chat_bulk.rs`

`pub(super) fn import_marinara_chat_bulk(state: &AppState, payload: Value) -> AppResult<Value>`:

- Validates `version == 1`, non-empty `chats` array of `{ chat, messages }` objects.
- Remaps `chat.id` -> fresh IDs and `chat.groupId` -> mapped chat ID (if referencing a chat ID in the export) or fresh group ID (sharing one ID per original `groupId`), clears `rowid` and `folderId`.
- Creates chats with `with_entity_defaults("chats", ...)`, normalizes message roles via `super::super::bulk_imports::imported_jsonl_message_role`, batch-creates messages via `crate::storage_commands::message_swipes::create_messages`, flushes writes, and rolls back created messages and chats on failure via `rollback_created_records_collect` + `append_marinara_rollback_errors`.
- Returns `{ success: true, format: "marinara-chat-bulk", count, messagesImported, chats }`.

---

## 12. `src-tauri/src/commands/storage/imports/marinara.rs`

Native `.marinara` ZIP & JSON envelope importer (`pub(super)`):

- Declares submodules `marinara_assets`, `marinara_chat_bulk`, `marinara_helpers`, `marinara_memories`, `marinara_rollback`, and `#[cfg(test)] #[path = "marinara_tests.rs"] mod tests;`.
- Re-exports `pub(super) use marinara_assets::restore_sprites;` and `pub(super) use marinara_rollback::rollback_managed_child_dir;`.
- `import_marinara_file(state, body)`:
  - If UTF-8 JSON with `format == "marinara-chat-bulk"`, dispatches to `import_marinara_chat_bulk`.
  - Otherwise validates ZIP signature (`PK`), rejects `marinara-profile.json` with `PROFILE_IMPORT_GUIDANCE`, enforces `MAX_PACKAGE_ENTRIES = 8`, reads `data.json` (5 MB cap), optionally reads `avatar.<ext>` (20 MB cap) and embeds data URL into `envelope.data.avatar`, merges `timestampOverrides`/`__timestampOverrides` into `data.metadata.timestamps`, and calls `import_marinara_envelope`.
- `import_marinara_envelope(state, envelope)`:
  - Validates `version == 1`, hydrates metadata timestamps & applies envelope-level `timestampOverrides`/`__timestampOverrides`.
  - Dispatches `type`:
    - `"marinara_character"`: supports spec/data cards (with sprites, gallery, canonical memories via `portable_character_memory_bodies` + `canonical_memory::create_memory`, and full rollback of memories/gallery/sprites/character/avatar on error), storage-record shaped exports (parsing stringified `data`, restoring sprites/gallery with rollback), or falls back to `import_st_character_payload`.
    - `"marinara_persona"`: strips managed fields, imports avatar into `"avatars/personas"`, restores persona sprites, rolls back sprites/persona/avatar on error.
    - `"marinara_lorebook"`: normalizes legacy text array/bool fields, prepares lorebook + parented folders + entries, commits atomically via `state.storage.update_collections_atomically(vec!["lorebooks", "lorebook-folders", "lorebook-entries"], ...)`.
    - `"marinara_preset"`: prepares preset + parented groups + sections (remapping `groupId`) + variables (`choiceBlocks` or `variables`), remaps `groupOrder`/`sectionOrder`/`variableOrder`, persists atomically via `prompts::persist_prepared_prompt_tree`.
    - `"marinara_profile"`: returns `PROFILE_IMPORT_GUIDANCE`.
    - Any other type -> `AppError::invalid_input(format!("Unknown Marinara import type: {import_type}"))`.

---

## 13. `src-tauri/src/commands/storage/imports/bulk_chat.rs`

SillyTavern & De-Koi JSONL chat importer (`pub(crate)` / `pub(super)`):

- `pub(crate) fn imported_jsonl_message_role(row: &Value) -> &'static str`: explicit valid `role` (`user`/`assistant`/`system`/`narrator`) -> `is_user` -> `extra.type == "narrator"` -> `is_system && (extra.type.is_some() || name == "SillyTavern System")` -> `"system"` -> fallback `"assistant"`.
- Character lookup maps (`CharacterLookup = HashMap<String, Option<String>>`) with ambiguity marking (`None` when two distinct character IDs share a normalized lookup key): `add_character_lookup_record`, `character_lookup_from_state`, `character_lookup_from_state_for_ids`, `lookup_character_id`, `resolve_member_character_ids`.
- `StChatImportContext { character_lookup, default_character_id, timestamp_overrides }`.
- De-Koi export header detection (`rows.first()?.chat_metadata.deKoi` with `format == "de-koi-chat-transcript-jsonl" && version == 2`): restores mode (`conversation`/`roleplay`/`fanfic`, default `roleplay`) and honors explicit `extra.hiddenFromAI` boolean on rows with `role`.
- Retires legacy game mode via `crate::storage_commands::game_mode_removal::retire_game_chat_mode(&mut chat)`.
- Restores SillyTavern Author's Note from `chat_metadata.{note_prompt, note_depth (default 4, >=0), note_interval (default 1, >=0), note_role (1->user, 2->assistant, else system)}` into `chat.metadata.{authorNotes, authorNotesDepth, authorNotesInterval, authorNotesRole}` (without overwriting existing inherited keys).
- Swipes: handles `swipes`, `swipe_id`, `swipe_info` (dropping empty non-active swipes, using `mes` for active swipe, mapping `extra.reasoning` -> `extra.thinking`, keeping per-swipe `send_date` isolated so message date doesn't leak onto inactive swipes).
- Strictly monotonic message timestamps (`+1ms` when candidate <= previous) in JSONL line order, using `st_created_timestamp_override` or `Utc::now()` as fallback when `send_date` is missing/unparseable.
- `import_st_chat_text`, `import_st_chat`, `import_st_chat_into_group` (scopes lookup to target chat's `characterIds`, patches target `groupId` if missing, and restores target `groupId` + rolls back created chat/messages on error).

---

## 14. `src-tauri/src/commands/storage/imports/bulk_imports.rs`

Hub for the SillyTavern bulk import submodules (`backgrounds`, `chat`, `personas`, `progress`, `runner`, `scan`) plus shared helper functions and comprehensive unit tests:

- Note: `src-tauri/src/commands/storage/imports/bulk_imports.rs` IS listed in `.github/workflows/windows-rust.yml`. Keep the `#[cfg(windows)]` `symlink_file_fixture` test helper so `scripts/check-windows-rust-paths.mjs` continues matching this file.
- Re-exports:
  - `pub(crate) use chat::imported_jsonl_message_role;`
  - `pub(super) use chat::{import_st_chat, import_st_chat_into_group};`
  - `pub(super) use runner::{run_st_bulk_import, run_st_bulk_import_channel};`
  - `pub(super) use scan::scan_st_folder;`
- Private helpers used by submodules (`super::*`):
  - `bool_option(value: Option<&Value>) -> Option<bool>`
  - `non_empty_string(values: Vec<Option<&Value>>) -> Option<String>`
  - `normalized_st_lookup_key(value: &str) -> String` (file stem alphanumeric lowercase)
  - `push_unique_string(values: &mut Vec<String>, value: impl Into<String>)`
- Unit test suite covering: legacy preset folders & group metadata scanning, structured candidate validation, ambiguous multi-user ST data dir rejection (scan + run), persona avatar alias deduplication & lowercase alias discovery, symlink escape skipping on scan/run, legacy boolean category selections, invalid `characterTagImportMode` rejection, character lookup read failure rollback, chat branch grouping & group chat speaker linking, default/inherited chat mode, monotonic message timestamps, file `lastModified` override, chat rollback on message write failure, `import_st_chat_into_group` roster scoping & rollback & malformed JSONL rejection, Marinara JSONL roles/characterIds/blank-row ignoring, De-Koi header hidden flag & mode restoration, hidden ST messages & multi-swipe reasoning/dates & Author's Note, ambiguous speaker unlinking, persona avatar rollback, stale selected item continuation with progress events, non-image background rejection, and background filename collision numbering/exhaustion.

---

## 15. `src-tauri/src/commands/storage/imports/service.rs`

Top-level import router and ST character / lorebook / preset / streaming orchestrator:

- Declares all `imports/*` submodules (`access`, `bulk_imports`, `character_assets`, `lorebook_normalization`, `lorebook_persistence`, `lorebook_signals`, `marinara`, `normalization`, `payloads`, `rollback`, `st_preset`, `timestamps`) plus `#[cfg(test)] #[path = "service_tests.rs"] mod tests;`.
- Re-exports `pub(crate) use lorebook_normalization::lorebook_entries;` and `pub(crate) use lorebook_persistence::{create_lorebook_records, replace_lorebook_records};`.
- Upload cap: `MAX_CHARACTER_IMPORT_UPLOAD_BYTES = 75 * 1024 * 1024`, error `"Character imports must be 75 MB or smaller"`.
- `import_st_character_payload`: strips reserved `_avatarSourcePath` / `_avatarFileCopySourcePath`, normalizes card with `tagImportMode`, persists avatar, creates character, materializes public profile banner (`materialize_imported_public_profile_banner`), restores CHARX sprites, optionally imports embedded lorebook (`importEmbeddedLorebook`, default true; supports `"false"` string or bool) and patches `extensions.importMetadata.embeddedLorebook.lorebookId`, flushes writes, and rolls back lorebook/banner/gallery/sprites/character/avatar on any error.
- `pub(crate) fn import_st_character`, `import_st_character_batch` (with `fileTimestamps` matching by name), `inspect_st_character_batch`.
- `pub(crate) fn import_call(state, rest, body)` routing: `"marinara"`, `"marinara-file"`, `"st-character"`, `["st-character", "batch"]`, `["st-character", "inspect"]`, `"st-chat"`, `"st-chat-into-group"`, `"st-preset"`, `"st-lorebook"`, `"list-directory"`, `["st-bulk", "scan"]`, `["st-bulk", "run"]`, else `route_not_found`.
- `#[cfg(feature = "desktop")] pub(crate) fn directory_listing_for_picked_path(path)`
- `#[cfg(feature = "desktop")] pub(crate) fn import_stream_channel` and `pub(crate) fn import_stream_callback` supporting `["st-bulk", "run"] | ["st-bulk", "run-stream"]`, else `stream_not_supported`.
