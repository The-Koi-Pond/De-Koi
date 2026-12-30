# Clean-Room Specification — Rust Exports, Prompts/Embeddings & Game State Snapshots (TB-7a)

> Clean-room behavioral specification for `#1580` (`TB-7a`).
> Builders MUST implement these files from this spec + existing non-deleted neighbors in `D:\dev\worktrees\De-Koi\provenance-rust-tb7a` ONLY.

## Files Covered (4 files)

1. `src-tauri/src/commands/storage/exports.rs`
2. `src-tauri/src/commands/storage/prompts.rs`
3. `src-tauri/src/commands/storage/game_state_snapshots.rs`
4. `src-tauri/src/commands/storage/commands/game_state_snapshots.rs`

## Important Non-Deleted Sibling Modules

- `src-tauri/src/commands/storage/exports/card_v3.rs` and `src-tauri/src/commands/storage/exports/linked_lorebooks.rs` are ALREADY team-owned and MUST remain untouched. `exports.rs` MUST declare:
  ```rust
  #[path = "exports/card_v3.rs"]
  mod card_v3;
  #[path = "exports/linked_lorebooks.rs"]
  mod linked_lorebooks;
  ```
  and preserve the helper items/imports those submodules rely on (`use super::*;`, etc. — inspect both sibling files in the worktree before finalizing `exports.rs`).
- Inspect callers in `src-tauri/src/commands/storage.rs`, `src-tauri/src/commands/storage/commands/`, `src-tauri/src/http_dispatch.rs`, `src-tauri/src/lib.rs`, and `src-tauri/src/commands/storage/chats.rs` in the worktree to ensure exact `pub(crate)` / `pub async fn` signatures match all call sites.

## Global Constraints

- Follow `cargo fmt` and zero compiler warnings.
- Include thorough `#[cfg(test)] mod tests` in `exports.rs`, `prompts.rs`, and `game_state_snapshots.rs` covering every major contract, edge case, and security boundary.
- Never log or leak API keys / sensitive secrets in error messages or error details (`marinara_security::redact_sensitive_text`, `marinara_security::redact_sensitive_json`).

---

## 1. `src-tauri/src/commands/storage/game_state_snapshots.rs`

Tracker snapshots live in storage collection `"game-state-snapshots"` with `"kind": "tracker"`.
Text fields coerced on save/normalize: `["date", "time", "location", "weather", "temperature"]`.

### Public (`pub(crate)`) API

1. `latest_tracker_snapshot(state: &AppState, chat_id: &str) -> AppResult<Option<Value>>`
   - Lists tracker snapshots (`kind == "tracker"`) for `chat_id` (trimming `chat_id`, returning `AppError::invalid_input("chatId is required")` if blank).
   - Sorts newest-first by `timestamp_millis(row)` descending (`createdAt` RFC3339, falling back to `updatedAt`, else `0`), tie-breaking by `id` (trimmed non-empty) descending. Returns the first row.

2. `select_tracker_snapshot_from_rows(rows: &[Value], chat_id: &str, query: &Value) -> Option<Value>`
   - Filters `rows` where `row_matches_tracker_chat(row, chat_id)` and `tracker_selection_target(row)` is `Some((messageId, swipeIndex))` (where `messageId` is trimmed string — may be empty for bootstrap — and `swipeIndex` is `non_negative_i64_value(row.get("swipeIndex")).unwrap_or(0)`).
   - Sorts newest-first.
   - Reads query fields:
     - `preferLatestVisible`: boolish (`bool`, non-zero i64, `"true"`/`"1"`).
     - `visibleAnchor`: optional `{ messageId, swipeIndex }` target.
     - `fallbackTargets`: optional array of `{ messageId, swipeIndex }` targets.
     - `excludeMessageId`: optional trimmed string.
   - If `preferLatestVisible` is true and `visibleAnchor` has a non-empty `messageId`, return the first newest-first eligible row matching `visibleAnchor` if found.
   - Otherwise define `eligible(row)`:
     - If `fallbackTargets` is non-empty: row's target `(messageId, swipeIndex)` must be in `fallbackTargets`.
     - Else: `excludeMessageId` is empty OR `row.messageId != excludeMessageId`.
   - Among `eligible` rows, prefer the first row whose `committed` is truthy (`bool_value` OR string `"yes"` / `"on"` case-insensitive); if none are committed, fall back to the first `eligible` row.

3. `select_tracker_snapshot(state: &AppState, chat_id: &str, query: &Value) -> AppResult<Option<Value>>`
   - Loads tracker snapshots for `chat_id` and delegates to `select_tracker_snapshot_from_rows`.

4. `bootstrap_tracker_snapshot(state: &AppState, chat_id: &str) -> AppResult<Option<Value>>`
   - Lists tracker snapshots for `chat_id`, sorts newest-first, returns the first where `messageId` is missing/blank (`is_bootstrap_tracker_snapshot`).

5. `tracker_snapshot_for_target(state: &AppState, chat_id: &str, message_id: &str, swipe_index: i64) -> AppResult<Option<Value>>`
   - Lists tracker snapshots matching `(chat_id, message_id)` (`swipe_index` clamped via `.max(0)` and matched against `non_negative_i64_value(row.get("swipeIndex")) == Some(swipe_index)`), sorts newest-first, returns first.

6. `copy_tracker_snapshots_for_message(state: &AppState, source_chat_id: &str, target_chat_id: &str, source_message_id: &str, target_message_id: &str) -> AppResult<Vec<Value>>`
   - Validates non-empty chat IDs and present message IDs; lists snapshots for `(source_chat_id, source_message_id)`; for each object row, clones, removes `"id"`, sets `"chatId" = target_chat_id`, `"messageId" = target_message_id`, and calls `state.storage.create("game-state-snapshots", ...)`.

7. `copy_bootstrap_tracker_snapshot(state: &AppState, source_chat_id: &str, target_chat_id: &str) -> AppResult<Option<Value>>`
   - Validates non-empty chat IDs. Looks up `bootstrap_tracker_snapshot(state, source_chat_id)?`.
   - If `None`, falls back to `state.storage.get("chats", source_chat_id)?` -> `chat.get("gameState")` if `is_bootstrap_tracker_snapshot(game_state)`.
   - If missing or not a non-empty JSON object, returns `Ok(None)`.
   - Clones object, removes `"id"`, sets `"kind": "tracker"`, `"chatId": target_chat_id`, `"messageId": ""`, ensures `"swipeIndex"` defaults to `0`, and creates in `"game-state-snapshots"`.

8. `delete_tracker_snapshots_for_message(state: &AppState, chat_id: &str, message_id: &str) -> AppResult<usize>`
   - Lists snapshots for `(chat_id, message_id)`, deletes each row with a non-empty `"id"`, returns count deleted.

9. `delete_tracker_snapshots_for_chats(state: &AppState, chat_ids: &[String]) -> AppResult<usize>`
   - Validates each chat ID is non-empty, builds a `HashSet`, calls `state.storage.delete_where_matching("game-state-snapshots", |row| chat_id in set && is_tracker_snapshot(row))`.

10. `sync_chat_game_state_to_visible_tracker(state: &AppState, chat_id: &str) -> AppResult<Option<Value>>`
    - Computes `visible_tracker_snapshot(state, chat_id)?`: lists `"messages"` for `chat_id`, sorts ascending by `createdAt`, calls `message_swipes::materialize_messages(state, &mut messages, true)?`, scans in reverse for `"role" == "assistant"` with non-empty `"id"`, computes `swipe_index_value(&message)`, returns first `tracker_snapshot_for_target` match; if none, falls back to `bootstrap_tracker_snapshot(state, chat_id)`.
    - Patches `"chats"` record `chat_id` with `{ "gameState": visible.unwrap_or(Value::Null) }` and returns `visible`.

11. `save_tracker_snapshot(state: &AppState, chat_id: &str, body: Value) -> AppResult<Value>`
    - Normalizes via `normalize_tracker_snapshot(chat_id, body)?`.
    - Validates target message belongs to chat when `messageId` is non-empty: `state.storage.get("messages", message_id)?` must exist (else `AppError::invalid_input("Tracker snapshot target message was not found")`) and its trimmed `"chatId"` must equal `chat_id` (else `AppError::invalid_input("Tracker snapshot target message does not belong to the target chat")`).
    - Lists existing snapshots for `(chat_id, message_id, swipe_index)`, sorts newest-first, deletes all duplicates after the newest (`existing.iter().skip(1)`).
    - If a primary row with an `"id"` exists: preserves its normalized `"createdAt"` when incoming snapshot lacks `"createdAt"`, then calls `state.storage.upsert_with_id("game-state-snapshots", id, Value::Object(snapshot))`.
    - Otherwise calls `state.storage.create("game-state-snapshots", Value::Object(snapshot))`.

12. `normalize_tracker_snapshot(chat_id: &str, body: Value) -> AppResult<Map<String, Value>>`
    - Validates non-empty trimmed `chat_id` and `ensure_object(body)?`.
    - If incoming `"chatId"` is a non-empty string differing from `chat_id`, returns `AppError::invalid_input("Tracker snapshot chatId does not match the target chat")`.
    - Requires `"messageId"` to be present as a string (trimmed; empty string `""` is allowed for bootstrap snapshots; missing/non-string returns `AppError::invalid_input("messageId is required")`).
    - Parses `"swipeIndex"`: `None`/`Null` -> `0`; integer or numeric string -> `.max(0)` (rejects floats, non-numeric strings, overflow with `invalid_input`).
    - Outputs map with:
      - `"kind": "tracker"`, `"chatId"`, `"messageId"`, `"swipeIndex"`.
      - Each of `["date", "time", "location", "weather", "temperature"]` via `coerce_text_value`:
        - Max recursion depth 6.
        - Trimmed non-empty string -> string; number -> `to_string()`; array -> non-empty elements joined with `", "`.
        - Object: first checks priority keys `["name", "label", "title", "value", "text", "description", "summary", "current", "location", "weather", "temperature", "date", "time", "timeOfDay", "condition", "type"]`; else collects string/number entries as `"{key}: {text}"` — if 1 entry returns it, if 2..=3 joins with `", "`, else `None`.
        - Empty/unsupported -> `Value::Null`.
      - `"presentCharacters"`: array (or JSON-encoded string array), defaulting to `[]`.
      - `"recentEvents"`: array (or JSON-encoded string array), defaulting to `[]`.
      - `"playerStats"`: object (or JSON-encoded string object), else `null`.
      - `"personaStats"`: array (or JSON-encoded string array), else `null`.
      - `"manualOverrides"`: object (or JSON-encoded string object), else `null`.
      - `"committed"`: bool via `bool_value` (bool, non-zero i64, `"true"`/`"1"`).
      - `"createdAt"`: included only when incoming `"createdAt"` parses as RFC3339 (normalized via `to_rfc3339()`).

13. `row_matches_tracker_message(row: &Value, chat_id: &str, message_id: &str) -> bool`
14. `row_matches_tracker_chat(row: &Value, chat_id: &str) -> bool`
15. `visible_tracker_snapshot_from_rows(messages: &[Value], snapshots: &[Value], chat_id: &str) -> Option<Value>`
    - Pure in-memory version of `visible_tracker_snapshot`: filters messages for `chat_id`, sorts ascending by `createdAt`, scans assistant messages in reverse matching `(chat_id, message_id, swipe_index)` picking max by `(timestamp_millis, id)`, falling back to bootstrap snapshot for `chat_id`.

---

## 2. `src-tauri/src/commands/storage/commands/game_state_snapshots.rs`

Four `#[tauri::command]` async wrappers delegating via `tauri::async_runtime::spawn_blocking` (mapping join errors to `AppError::new("task_join_error", error.to_string())`):

- `tracker_snapshot_latest(state: State<'_, AppState>, chat_id: String) -> Result<Value, AppError>` -> `latest_tracker_snapshot()?.unwrap_or(Value::Null)`
- `tracker_snapshot_get(state: State<'_, AppState>, chat_id: String, message_id: String, swipe_index: i64) -> Result<Value, AppError>` -> `tracker_snapshot_for_target()?.unwrap_or(Value::Null)`
- `tracker_snapshot_select(state: State<'_, AppState>, chat_id: String, query: Value) -> Result<Value, AppError>` -> `select_tracker_snapshot()?.unwrap_or(Value::Null)`
- `tracker_snapshot_save(state: State<'_, AppState>, chat_id: String, snapshot: Value) -> Result<Value, AppError>` -> `save_tracker_snapshot()`

---

## 3. `src-tauri/src/commands/storage/prompts.rs`

Handles prompt preset tree persistence/duplication/deletion/bundling, lorebook vectorization, embedding connection resolution, and SSRF-safe embedding provider calls.

### Public (`pub(crate)`) API

1. `persist_prepared_prompt_tree(state: &AppState, preset: Value, groups: Vec<Value>, sections: Vec<Value>, variables: Vec<Value>) -> AppResult<Value>`
   - Atomically appends `preset`, `groups`, `sections`, `variables` into `["prompts", "prompt-groups", "prompt-sections", "prompt-variables"]` via `state.storage.update_collections_atomically`, returning the `preset`.

2. `duplicate_prompt_preset(state: &AppState, preset_id: &str) -> AppResult<Value>`
   - Loads `get_required(state, "prompts", preset_id)?`.
   - Removes `"id"`, appends `" Copy"` to `"name"` if present, sets `"isDefault": false`, `"default": false`, clears `"groupOrder"`, `"sectionOrder"`, `"variableOrder"` to `[]`, calls `prepare_created_record`.
   - Duplicates all child rows for `preset_id` from `"prompt-groups"`, `"prompt-sections"`, `"prompt-variables"`:
     - Strips `"id"`, sets `"presetId"` to new preset ID, calls `prepare_created_record`, records `old_id -> new_id` map and created order.
     - For `"prompt-groups"`: remaps `"parentGroupId"` through `group_id_map` (or `Value::Null` if missing/unmapped) and refreshes `"updatedAt"`.
     - For `"prompt-sections"`: remaps `"groupId"` through `group_id_map` (or `Value::Null` if unmapped) when `"groupId"` was a string.
   - Remaps `"groupOrder"`, `"sectionOrder"`, `"variableOrder"` using source preset order mapped through `id_map` (deduplicated) + appending any unreferenced created IDs from fallback order. Updates `"updatedAt"` to `now_iso()`.
   - Persists atomically via `persist_prepared_prompt_tree`.

3. `delete_prompt_preset_children(state: &AppState, preset_id: &str) -> AppResult<()>`
   - Deletes rows with `presetId == preset_id` from `"prompt-variables"`, `"prompt-sections"`, `"prompt-groups"`.

4. `prompt_preset_bundle(state: &AppState, preset_id: &str) -> AppResult<Value>`
   - Returns `Ok(Value::Null)` if preset does not exist.
   - Else returns `{ "preset", "sections", "groups", "choiceBlocks" }` (where `choiceBlocks` is `"prompt-variables"` filtered by `presetId`).

5. `vectorize_lorebook(state: &AppState, lorebook_id: &str, body: Value) -> AppResult<Value>`
   - Reads optional `model`, `onlyMissing` (default `true`), optional `entryIds` (string array filter), optional `connectionId`.
   - Lists `"lorebook-entries"` for `lorebook_id`, optionally filters by `entryIds`, normalizes legacy text bool field `excludeFromVectorization` on entries and lorebook (`get_required(state, "lorebooks", lorebook_id)?`).
   - If lorebook has `excludeFromVectorization == true`, returns `{ success: true, lorebookId, model: requested_model_or_empty, total: 0, vectorized: 0, skipped: entries.len() }`.
   - `total` = count of entries not excluded from vectorization.
   - Collects pending `(entry_id, text)` entries, skipping excluded entries, entries that already have non-empty `embedding` array when `onlyMissing`, entries missing string `id`, and entries whose embedding text is blank.
   - Embedding text joins non-empty parts of `[name, keys_and_secondary_keys_comma_joined, description, content]` with `"\n"` (secondary keys deduplicated across `"secondaryKeys"`, `"secondary_keys"`, `"keysecondary"`).
   - If `pending.is_empty()`, returns early with `vectorized: 0, skipped` without calling any connection or provider!
   - Resolves `(embedding_connection_id, connection)` via `resolve_embedding_connection_for_id_async` (if `connectionId` provided) else `resolve_default_embedding_connection_async`.
   - Resolves `model = embedding_model(&connection, requested_model.as_deref())?` and sets `connection["model"] = model`.
   - Processes `pending` in chunks of `EMBEDDING_BATCH_SIZE` (`50`), calling `embed_texts(&connection, &model, &texts).await?`, patching each entry with `{ embedding, embeddingModel: model, embeddingConnectionId, embeddingUpdatedAt: now_iso() }`.
   - Returns `{ success: true, lorebookId, model, total, vectorized, skipped }`.

6. Embedding connection resolvers:
   - Legacy sidecar ID constant: `"__local_sidecar__"` -> always rejected with `AppError::invalid_input("Local Model (sidecar) embeddings are retired in the refactor. Configure a normal embedding-capable connection.")`.
   - Provider rejections (`AppError::invalid_input`):
     - `"openai_chatgpt"`: `"OpenAI (ChatGPT) does not support embeddings through Codex auth. Configure a separate embedding connection."`
     - `"claude_subscription"`: `"Claude Subscription does not support embeddings through local subscription auth. Configure a separate embedding connection."`
     - `"google_ai_plan"`: `"Google AI Ultra plan does not support embeddings. Configure a separate embedding connection."`
   - `resolve_embedding_connection_for_id(state, connection_id) -> AppResult<(String, Value)>`:
     - Rejects legacy sidecar ID; fetches `connection_secrets::connection_for_runtime(state, connection_id)?`.
     - If `connection.embeddingConnectionId` is non-empty, resolves that dedicated connection instead (checking legacy sidecar, `openai_chatgpt`, `claude_subscription`).
     - Rejects `openai_chatgpt` and `claude_subscription`.
   - `resolve_embedding_connection_for_id_async(state, connection_id) -> AppResult<(String, Value)>`:
     - Same as sync, plus handles `sidecar::is_sidecar_connection_id(...)` on either `connection_id` or `embeddingConnectionId` by returning `(sidecar::SIDECAR_CONNECTION_ID, sidecar::runtime_connection_value(state, true).await?)`.
   - `resolve_explicit_embedding_connection_async(state, connection_id) -> AppResult<(String, Value)>`:
     - Like async resolver, but does NOT follow `embeddingConnectionId` redirection (uses the explicit connection directly).
   - `#[cfg(test)] pub(crate) fn resolve_default_embedding_connection(state) -> AppResult<(String, Value)>`:
     - Filters out legacy sidecar connections, picks in priority: (1) `isDefault && has_embedding_model`, (2) `has_embedding_model`, (3) `isDefault`, (4) first candidate; else `"No embedding connection is configured"`.
   - `resolve_default_embedding_connection_async(state) -> AppResult<(String, Value)>`:
     - Ranks `isDefault` candidates first, then non-default (excluding legacy sidecar). Resolves each via `resolve_embedding_connection_for_id_async`, returning the first resolved connection with `has_embedding_model == true`. If none succeed, returns the last error or `AppError::invalid_input("No embedding connection with an embedding model is configured")`.
   - `resolve_default_embedding_connection_for_request_model_async(state, explicit_model: Option<&str>) -> AppResult<(String, Value)>`:
     - If `explicit_model` is empty/None, delegates to `resolve_default_embedding_connection_async`.
     - Otherwise ranks `isDefault` first then others (excluding legacy sidecar), resolves (async when sidecar or dedicated `embeddingConnectionId`, else sync), returns first `Ok` regardless of `has_embedding_model`; else returns last error or `"No embedding connection is configured"`.
   - `embedding_model(connection: &Value, explicit: Option<&str>) -> AppResult<String>`:
     - Priority: trimmed non-empty `explicit` -> `connection.embeddingModel` -> `connection.model`, else `AppError::invalid_input("Embedding model is required")`.
   - `value_string_array(value: Option<&Value>) -> Vec<String>`:
     - Array -> string items; String -> JSON `Vec<String>` parse fallback to comma-split trimmed non-empty strings; else empty.

7. Embedding HTTP execution (`EMBEDDING_BATCH_SIZE: usize = 50`):
   - `embed_text(connection, model, text) -> AppResult<Vec<f64>>` and `embed_texts(connection, model, texts) -> AppResult<Vec<Vec<f64>>>`:
     - Rejects `"openai_chatgpt"`, `"claude_subscription"`, `"google_ai_plan"`.
     - `"google" | "google_vertex"`: single-input calls to `{base}/v1beta/models/{model}:embedContent` (header `x-goog-api-key`) or for `google_vertex`: `{base_without_trailing_/publishers/google/models}/publishers/google/models/{model}:embedContent` with `marinara_llm::google_vertex_auth_headers_for_credential(api_key).await?`. Default bases: `https://generativelanguage.googleapis.com` / `https://us-central1-aiplatform.googleapis.com/v1/projects/YOUR_PROJECT_ID/locations/us-central1`. Body: `{ "content": { "parts": [{ "text": text }] } }`. Extracts `embedding.values`.
     - `"ollama"`: single-input calls to `{base}/api/embeddings` (default `http://127.0.0.1:11434`), body `{ "model": model, "prompt": text }`, extracts `embedding`.
     - Default (OpenAI-compatible): batched POST `{base}/embeddings` (default `https://api.openai.com/v1`), optional `bearer_auth(api_key)`, body `{ "model": model, "input": texts }`.
     - `embedding_base_url`: prefers `embeddingBaseUrl`, then `baseUrl`, then fallback; strips query/fragment if valid URL, trims trailing `/`.
     - **SSRF & DNS-rebinding guard (`embedding_http_client`)**:
       - Uses flag `EMBEDDING_PROVIDER_LOCAL_URLS_ENABLED` with `provider_local_urls_enabled`, `is_allowed_provider_url`, `provider_url_not_allowed_error`, and `validate_provider_url_resolution`.
       - Pins resolved addresses via `reqwest::Client::builder().connect_timeout(300s).redirect(Policy::none()).resolve_to_addrs(host, addresses)`.
     - **Response ordering & validation (`order_embeddings_by_index`)**:
       - Non-2xx status -> `AppError::with_details("embedding_provider_error", format!("Embedding provider returned HTTP {status}"), redact_sensitive_json(json))`.
       - Requires `data` array; each item must have non-empty numeric `embedding`.
       - Explicit `index` is authoritative: out-of-range (`>= expected`) or duplicate index MUST error with `"embedding_response_error"`.
       - Unindexed items fall back to array position via `get_or_insert`.
       - Missing slots (fewer embeddings than `expected`) MUST error with `"embedding_response_error"`.

---

## 4. `src-tauri/src/commands/storage/exports.rs`

Handles single and bulk exports (native `.dekoi.json`, compatible V2 `.json`, V3/CHARX via `card_v3`, character PNG with `chara` tEXt chunk, lorebooks, compatible profile ZIP, sprite archives) and embedded character lorebook import/reimport.

### Public (`pub(crate)`) API

1. `export_record(state, kind, collection, id, format: Option<&str>) -> AppResult<Value>`
   - Delegates to `export_record_with_options(..., false)`.

2. `export_record_with_options(state, kind, collection, id, format: Option<&str>, include_memories: bool) -> AppResult<Value>`
   - Loads `get_required(state, collection, id)?`.
   - If `CardTarget::from_format(format)` is `Some(target)`: requires `collection == "characters"` (else `invalid_input("Character Card V3 and CHARX exports are only available for characters")`), calls `build_portable_card(state, &record, target, include_memories)?`, builds `{safe_export_name(&card.name, "character")}.{target.extension()}`, returns `binary_download` augmented with `"report": report.to_value()`.
   - If `collection == "messages"`, materializes swipes via `message_swipes::materialize_message(state, &mut record, true)?`.
   - `compatible = format == Some("compatible") && collection != "prompts"`.
   - Returns JSON download (`{ base64, contentType: "application/json", filename }`) with filename `{safe_name}.{json|dekoi.json}` (fallbacks: `"character"`, `"persona"`, `"preset"`, `"record"`).
   - Native envelopes:
     - `"characters"`: `{ type: "marinara_character", version: 1, exportedAt, data: { spec: "chara_card_v2", spec_version: "2.0", data, avatar?, sprites?, gallery?, memories? (when include_memories), metadata: { createdAt, updatedAt, comment } } }`.
       - `portable_character_memories`: lists `"canonical-memories"` where `scope.kind == "character" && scope.id == character_id`, sorts by `id`, assigns sequential `"exportId": "memory-1"`, `"memory-2"`, ..., copies `["kind", "status", "title", "content", "confidence", "tags"]`, remaps `supersedesMemoryId` -> `supersedesExportId` and `supersededByMemoryId` -> `supersededByExportId` only when target is in export set.
     - `"personas"`: `{ type: "marinara_persona", version: 1, exportedAt, data: { ...persona_without_internal_fields, avatar?, sprites?, metadata: { createdAt, updatedAt } } }` (strips `id`, `createdAt`, `updatedAt`, `avatar`, `avatarPath`, `avatarFilePath`, `avatarFilename`, `avatarUpdatedAt`, `isActive`).
     - `"prompts"`: `{ type: "marinara_preset", version: 1, exportedAt, data: { preset, sections, groups, choiceBlocks } }`.
     - Other collections: `{ type: kind, version: 1, exportedAt, data: record }`.
   - Compatible records:
     - `"characters"`: `{ spec: "chara_card_v2", spec_version: "2.0", data }` with `character_book` injected via `card_v3::character_book(state, id, &data, DepthPlacement::ExtensionsOnly)?` when present.
     - `"personas"`: stripped persona object + `"extensions": { "marinara": { "exportedAt": now_iso(), "source": "Marinara Engine compatibility export" } }`.
     - Other: raw record clone.

3. `export_records(state, kind, collection, body: Value) -> AppResult<Value>`
   - Reads `ids` (`string_array_from_value`), `format`, `includeMemories` (default `false`).
   - For `"characters" | "personas" | "prompts"`:
     - If `CardTarget::from_format(format)` is `Some(target)`: requires `collection == "characters"`, exports ZIP (`v3-characters.zip` or `charx-characters.zip`) deduplicating stems (`stem`, `stem_2`, `stem_3`, ...) and merging `ExportReport` into download `"report"`.
     - Else exports ZIP (`compatible-characters.zip` / `de-koi-characters.zip`, `compatible-personas.zip` / `de-koi-personas.zip`, `de-koi-presets.zip`) with `{safe_name}.{json|dekoi.json}` per found record.
   - For other collections: exports ZIP `{kind}.zip` containing `manifest.json` (`type`, `version: 1`, `exportedAt`, `collection`, `count`) and `{collection}/{safe_name}-{safe_id}.json` (materializing swipes for `"messages"`).
   - If 0 matching records found, returns `AppError::not_found("No matching {characters|personas|presets|lorebooks|messages|records} found to export")`.

4. `export_character_png(state, id) -> AppResult<Value>`
   - Builds `compatible_character_card(state, &character)?`.
   - Reads avatar data URL if present (`avatar`, `avatarPath`, or `avatarFilePath` validated under `data_dir/avatars` or `data_dir/gallery`, non-symlink, regular file, `1..=32 MiB`, image extension + valid MIME magic bytes via `media_uploads::validate_image_bytes_for_mime`).
   - Converts avatar to PNG bytes (passing through `data:image/png`, decoding & re-encoding JPEG/WebP/GIF via `image::load_from_memory` -> PNG, returning `AppError::new("png_export_error", ...)` on failure).
   - Injects base64-encoded JSON card as PNG `tEXt` chunk with keyword `"chara"` before `IDAT`/`IEND` (stripping any existing `chara` or `ccv3` `tEXt`/`iTXt` chunks and computing valid CRC32), or generates a 1×1 transparent RGBA PNG with the `chara` chunk if no avatar.
   - Returns `binary_download(..., "image/png", "{safe_name}.png")`.

5. `import_character_embedded_lorebook(state, character_id) -> AppResult<Value>`
   - Reads `character_book` from `data.character_book` or `data.data.character_book`, extracts entries via `imports::lorebook_entries(&book)`. Errors with `invalid_input("Character does not contain an embedded lorebook")` if empty.
   - Finds existing linked lorebook via `data.extensions.importMetadata.embeddedLorebook.lorebookId` (verified linked via `characterId` or `sourceCharacterId`) or fallback query `lorebooks` where `sourceCharacterId == character_id`.
   - Sets `name = "{name} Lorebook"`, `description = "Imported from embedded character book"`, `category = "character"`, `characterId = character_id`, `sourceCharacterId = character_id`.
   - Calls `replace_lorebook_records` if reimporting, else `create_lorebook_records`.
   - Removes duplicate embedded-lorebook import records for `character_id` (matching `category == "character"` and `description == "Imported from embedded character book"` and `id != keep_id`, along with their `lorebook-entries` and `lorebook-folders`).
   - Patches `character.data.extensions.importMetadata.embeddedLorebook = { hasEmbeddedLorebook: true, lorebookId, entriesImported }`.
   - Returns `{ success: true, lorebookId, entriesImported, reimported }`.

6. `export_prompt(state, preset_id) -> AppResult<Value>`
   - Returns `preset_export_envelope` for `get_required(state, "prompts", preset_id)?`.

7. `export_lorebook(state, lorebook_id, format: Option<&str>) -> AppResult<Value>`
   - Compatible format: SillyTavern-compatible JSON `{ name, extensions: { marinara: { exportedAt, source } }, entries: { "0": { uid, key, keysecondary, comment, content, disable, constant, selective, selectiveLogic (0/1/2/3), order (default 100), position (default 0), depth (default 4), probability, scanDepth, matchWholeWords, caseSensitive, role (0/1/2), group, groupWeight, groupOverride, useGroupScoring, preventRecursion, excludeRecursion, delayUntilRecursion, sticky, cooldown, delay }, ... } }`.
   - Native format: `{ type: "marinara_lorebook", version: 1, exportedAt, data: { lorebook, entries, folders } }`.

8. `export_lorebooks(state, body: Value) -> AppResult<Value>`
   - Bulk ZIP of `export_lorebook` results (`compatible-lorebooks.zip` or `de-koi-lorebooks.zip`); errors with `not_found("No matching lorebooks found to export")` if empty.

9. `export_compatible_profile(state)` / `export_compatible_profile_bytes(state) -> AppResult<Vec<u8>>`
   - ZIP (`de-koi-compatible-export.zip`) with `characters/{safe_name}.json` (`compatible_character_export`), `personas/{safe_name}.json` (`compatible_persona_export`), `lorebooks/{safe_name}.json` (`compatible_lorebook_export`).

10. `export_sprite_archive(state, id, body: Value, owner_type: Option<&str>) -> AppResult<Value>`
    - `owner_type`: `None` or `Some("character")` -> Character; `Some("persona")` -> Persona; else `invalid_input("Invalid sprite owner type")`.
    - Validates `id` is a single normal path segment (no empty, `.`, `..`, `/`, `\`, `:`, `\0`); rejects `"personas"` (case-insensitive) for Character owner with `invalid_input("Invalid character id")`.
    - If `body.expressions` is present (`is_some()`) but yields no non-empty strings -> `invalid_input("No sprites selected")`.
    - Scans non-symlink image directories strictly inside canonical `data_dir/sprites`:
      - Character: `[sprites/{id}]`.
      - Persona: `[sprites/personas/{id}, sprites/{id}]` (second only if `!id.eq_ignore_ascii_case("personas")`).
    - Skips symlinks and non-image extensions (allowed: `png`, `jpg`, `jpeg`, `webp`, `gif`, `avif`, `svg`).
    - Deduplicates filenames case-insensitively; sanitizes archive filenames safely and deduplicates collisions (`{stem}-2.{ext}`, ...).
    - If `expressions` requested and any are missing -> `not_found("Missing requested sprites: ...")`.
    - If 0 files matched -> `not_found("No matching sprites found")`.
    - Sorts files by archive filename; writes `manifest.json` (`type: "marinara_sprite_archive"`, `version: 1`, `exportedAt`, `ownerType`, `ownerId`, `count`, `sprites: [{ expression, filename, path }]`) and `{folder_name}/{filename}` bytes (re-verifying non-symlink and inside canonical `data_dir/sprites`).
    - Returns ZIP download `{folder_name}-sprites.zip`.

11. Security & safety invariants for `exports.rs`:
    - `avatar_data_url` MUST reject symlinks, files outside `data_dir/avatars` and `data_dir/gallery`, non-image extensions, 0-byte or `> 32 MiB` files, and files failing `media_uploads::validate_image_bytes_for_mime`.
    - `gallery_for_character` uses `media_uploads::is_inline_image_data_url` or `media_uploads::managed_record_file_path(state, "gallery", record, "filePath", "filename")?` (never raw arbitrary disk paths!).
    - `sprites_for_owner` and `export_sprite_archive` MUST enforce canonical containment under `data_dir/sprites` and reject symlinks.
