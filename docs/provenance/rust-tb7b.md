# Clean-Room Specification — Rust Integrations, Agents, Custom Tools & Seed Defaults (TB-7b)

> Clean-room behavioral specification for `#1580` (`TB-7b`).
> Builders MUST implement these files from this spec + existing non-deleted neighbors in `D:\dev\worktrees\De-Koi\provenance-rust-tb7b` ONLY.

## Files Covered (8 files)

1. `src-tauri/src/commands/storage/integrations/tts.rs`
2. `src-tauri/src/commands/storage/integrations/discord.rs`
3. `src-tauri/src/commands/storage/integrations.rs`
4. `src-tauri/src/commands/storage/commands/integrations.rs`
5. `src-tauri/src/commands/storage/agents.rs`
6. `src-tauri/src/commands/storage/commands/agents.rs`
7. `src-tauri/src/commands/storage/custom_tools.rs`
8. `src-tauri/src/seed_defaults.rs`

## Important Non-Deleted Sibling Modules

- `integrations.rs` MUST keep:
  - `#[path = "integrations/discord.rs"] mod discord;`
  - `#[path = "integrations/music.rs"] mod music;`
  - `#[path = "integrations/music_settings.rs"] mod music_settings;`
  - `#[path = "integrations/music_spotify.rs"] mod music_spotify;`
  - `#[path = "integrations/tts.rs"] mod tts;`
  - `pub(crate) use tts::{voice_note_dir_for_chat, VOICE_NOTES_DIR};`
- `integrations/tts.rs` MUST keep:
  - `#[path = "tts_delivery_tag.rs"] mod delivery_tag;`
  - `#[path = "tts_transcribe.rs"] mod transcribe;`
  - `#[path = "tts_voice_note.rs"] mod voice_note;`
  - `pub(crate) use voice_note::{voice_note_dir_for_chat, VOICE_NOTES_DIR};`
  - Inspect `tts_transcribe.rs`, `tts_voice_note.rs`, and `tts_delivery_tag.rs` in the worktree to preserve every helper item they access via `super::*` (e.g. `load_config`, `configured_base_url`, `tts_http_client_for_url`, `tts_request_timeout_ms`, `openai_headers`, `provider_error_detail`, `speak`, etc.).

## Global Constraints

- Follow `cargo fmt` and zero compiler warnings.
- Include thorough `#[cfg(test)] mod tests` in `tts.rs`, `discord.rs`, `agents.rs`, `custom_tools.rs`, and `seed_defaults.rs`.
- Never log or leak API keys / secrets; redact error strings via `marinara_security::redact_sensitive_text`.

---

## 1. `src-tauri/src/commands/storage/integrations.rs` & `commands/integrations.rs`

### `integrations.rs` (`pub(crate)`)

- `tts_call(state, method, rest, body)` -> delegates to `tts::tts_call`.
- `music_call(state, method, rest, body)`:
  - `rest.first()` == `Some("settings")` -> `music_spotify::settings(state)`
  - `rest.first()` == `Some("update-settings")` -> `music_spotify::update_settings(state, body)`
  - If `music_spotify::is_spotify_request(&body)` -> `music_spotify::music_call(state, rest.first().copied().unwrap_or("status"), body).await`
  - Else -> `music::music_call(state, method, rest, body).await`.
- `spotify_callback_page(state, query)` -> `music_spotify::callback_page(state, query).await`
- `check_spotify_redirect_uri_config()` -> `music_spotify::check_redirect_uri_config()`
- `migrate_legacy_spotify_sign_in(state)` -> `music_spotify::migrate_legacy_sign_in(state)`
- `discord_webhook_send(body)` -> `discord::discord_webhook_send(body).await`
- `is_valid_discord_webhook_url(raw)` -> `discord::is_valid_discord_webhook_url(raw)`

### `commands/integrations.rs` (`#[tauri::command]`)

Preserve exact command names and signatures matching `src-tauri/src/lib.rs`:

- `tts_config` (`GET ["config"]`), `tts_update_config` (`PUT ["config"]`), `tts_voices` (`GET ["voices"]`), `tts_speak` (`POST ["speak"]`), `tts_voice_note` (`POST ["voice-note"]`), `stt_transcribe` (`POST ["transcribe"]`)
- `translate_text_command` -> `translation::translate_text(&state, input).await`
- `discord_webhook_send` -> `integrations::discord_webhook_send(body).await`
- Music commands (`music_status`, `music_search_candidates`, `music_play`, `music_pause`, `music_stop`, `music_set_volume`, `music_fresh_pick`, `music_resume`, `music_playback_state`, `music_settings`, `music_update_settings`, `music_sign_in_start`, `music_sign_in_status`, `music_sign_in_finish`, `music_disconnect`, `music_playlists`, `music_devices`) routing to `integrations::music_call`.

---

## 2. `src-tauri/src/commands/storage/integrations/discord.rs`

- Constants: `DISCORD_CONTENT_LIMIT = 2_000`, `DISCORD_USERNAME_LIMIT = 80`, `DISCORD_MIN_INTERVAL = 1_200ms`, `DISCORD_MAX_RETRY_AFTER = 60s`, `DISCORD_MAX_ATTEMPTS = 5`.
- `is_valid_discord_webhook_url(raw: &str) -> bool`:
  - Trimmed string must start with `"https://discord.com/api/webhooks/"` or `"https://discordapp.com/api/webhooks/"`, followed by exactly `<digits>/<alnum_or_dash_or_underscore>` (no third path segment, neither empty).
- `discord_webhook_send(body: Value) -> AppResult<Value>`:
  - Validates `webhookUrl` via `is_valid_discord_webhook_url` AND `marinara_security::is_allowed_outbound_url(url, false)` (else `AppError::invalid_input("Invalid Discord webhook URL")`).
  - Builds JSON payload:
    - `content` (required, trimmed; if char count > 2000, truncate to 1997 chars + `"..."`).
    - Optional trimmed non-empty `username` (truncated to 80 chars).
    - Optional trimmed non-empty `avatarUrl` -> validated via `is_allowed_outbound_url(&avatar_url, false)` (else `invalid_input("Invalid Discord avatar URL")`), inserted as `"avatar_url"`.
    - ALWAYS sets `"allowed_mentions": { "parse": [] }` to prevent pings.
  - Per-webhook serialized async queue (`OnceLock<StdMutex<HashMap<String, Arc<tokio::sync::Mutex<QueueState>>>>>`) enforcing minimum 1200ms spacing between sends.
  - Uses `reqwest::Client` with 30s timeout. Retries HTTP `429` up to 5 total attempts honoring `Retry-After` seconds header (finite, `>= 0`, clamped to 60s, fallback 1200ms).
  - Non-2xx returns `AppError::with_details("discord_webhook_failed", format!("Discord webhook returned HTTP {status}"), json!({ "body": redact_sensitive_text(&body).chars().take(500).collect::<String>() }))`.
  - Network errors return `AppError::new("discord_webhook_request_error", redact_sensitive_text(&error.to_string()))`.
  - Success returns `json!({ "success": true })`.

---

## 3. `src-tauri/src/commands/storage/integrations/tts.rs`

- Constants:
  - `TTS_SETTINGS_KEY = "tts"`, `TTS_API_KEY_MASK = "\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}"`, `TTS_API_KEY_ENCRYPTED_FIELD = "apiKeyEncrypted"`.
  - `MAX_TTS_AUDIO_BYTES = 20 * 1024 * 1024`, timeouts: default `60_000ms`, clamped `[1_000, 1_800_000]`.
  - `TTS_PROVIDER_LOCAL_URLS_ENABLED_FLAG = "TTS_PROVIDER_LOCAL_URLS_ENABLED"`. Local URLs allowed when env flag enabled OR `source == "pockettts"`.
  - Fallback voices:
    - OpenAI: `["alloy", "ash", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer"]`.
    - PocketTTS: `["alba", "anna", "azelma", "bill_boerst", "caro_davy", "charles", "cosette", "eponine", "eve", "fantine", "george", "jane", "jean", "javert", "marius", "mary", "michael", "paul", "peter_yearsley", "stuart_bell", "vera"]`.
    - NanoGPT ElevenLabs: 43 standard voices (`Adam`, `Alice`, `Antoni`, `Aria`, `Arnold`, `Bella`, `Bill`, `Brian`, `Callum`, `Charlie`, `Charlotte`, `Chris`, `Daniel`, `Domi`, `Dorothy`, `Drew`, `Elli`, `Emily`, `Eric`, `Ethan`, `Fin`, `Freya`, `George`, `Gigi`, `Giovanni`, `Grace`, `James`, `Jeremy`, `Jessica`, `Joseph`, `Josh`, `Laura`, `Liam`, `Lily`, `Matilda`, `Matthew`, `Michael`, `Nicole`, `Rachel`, `River`, `Roger`, `Ryan`, `Sam`, `Sarah`, `Thomas`, `Will`).
- `tts_call(state, method, rest, body)`: routes `GET /config`, `PUT /config`, `GET /voices`, `POST /speak`, `POST /transcribe`, `POST /voice-note`; unknown returns `AppError::new("route_not_found", ...)`.
- Config persistence (`app-settings` id `"tts"`):
  - `default_config()` includes `enabled`, `source` (`"openai"`), `baseUrl` (`"https://api.openai.com/v1"`), `voicesPath`, `speechInputProvider`, `sttModel`, `apiKey`, `voice` (`"alloy"`), `model` (`"tts-1"`), `audioFormat` (`"mp3"`), `requestTimeoutMs` (`60000`), `speed` (`1.0`), `elevenLabsStability` (`0.5`), `elevenLabsLanguageCode`, `voiceMode` (`"single"`), `voiceAssignments` (`[]`), `npcDefaultVoicesEnabled`, `npcDefaultMaleVoices` (`[]`), `npcDefaultFemaleVoices` (`[]`), `autoplayRP`, `autoplayConvo`, `autoplayGame`, `autoplayStreaming`, `dialogueOnly`, `dialogueScope` (`"all"`), `dialogueCharacterName`, `fanficSoundEffects`, `voiceCallThinkingSounds` (`true`).
  - Encrypts non-empty `apiKey` into `apiKeyEncrypted` using `connection_secrets::encrypt_secret_with_aad(state, api_key, connection_secrets::SECRET_DOMAIN_TTS)` and clears plaintext `apiKey` before storage.
  - `get_config`: removes `apiKeyEncrypted`, masks non-empty `apiKey` with `TTS_API_KEY_MASK`.
  - `put_config`: when `apiKey == TTS_API_KEY_MASK`, preserves existing decrypted key ONLY when both `source` (case-insensitive) AND `connection_secrets::url_origin_key(&base)` match existing config (anti-exfiltration guard); otherwise clears `apiKey`. Returns `Ok(Value::Null)`.
- `voices(state)`:
  - If disabled -> fallback voices.
  - If `elevenlabs` + NanoGPT base URL (`contains("nano-gpt.com")`) -> NanoGPT ElevenLabs list with `fromProvider: true`, category `"NanoGPT ElevenLabs"`.
  - If `elevenlabs` -> paginated GET `{root}/v2/voices?page_size=100&include_total_count=false&voice_type={default|non-default}` (up to 20 pages per type, deduped by `id`, stopping on repeated `next_page_token` or `!has_more`), with `xi-api-key` header; falls back with `providerError`/`providerErrorCode` on failure.
  - If `pockettts` -> fallback voices (category `"PocketTTS built-in"`).
  - Else OpenAI-compatible GET `{base}/{voicesPath || "audio/voices"}` (+ `?model=...` when non-blank), parses array / `.voices` / `.data`, falls back with error fields on failure.
- `speak(state, body)`:
  - Requires `text` (`<= 4096` chars, else `invalid_input("TTS text is too long")`).
  - If `body.kind == "sound_effect"` (does NOT require `config.enabled`): validates optional `durationSeconds` in `0.5..=30.0`, requires `source == "elevenlabs"` and non-NanoGPT and non-empty `apiKey`, POSTs `{root}/v1/sound-generation?output_format=mp3_44100_128` with `{ text, model_id: "eleven_text_to_sound_v2", prompt_influence: 0.5, duration_seconds? }`.
  - Otherwise requires `config.enabled == true`.
  - Validates ElevenLabs `apiKey` and `voice` non-empty.
  - Normalizes model aliases (NanoGPT: `eleven_v3`/`elevenlabs-v3`/`elevenlabs_v3`/`elevenlabs_tts_v3` -> `"Elevenlabs-V3"`, `eleven_turbo_v2_5`/`eleven_flash_v2_5` -> `"Elevenlabs-Turbo-V2.5"`; ElevenLabs: `tts_v3`/`elevenlabs_v3`/`elevenlabs_tts_v3` -> `"eleven_v3"`).
  - Clamps `speed` to `[0.25, 4.0]`.
  - For ElevenLabs, applies `delivery_tag::delivery_tag_for_voice` + `delivery_tag::tag_each_sentence` + `build_elevenlabs_text_input(text, tone)` (comma-separated tags, stripping brackets/quotes, skipping `<`/`>` and reserved tags `main`/`side`/`extra`/`action`/`thought`/`whisper*`).
  - Sends provider request using SSRF-pinned client (`validate_provider_url_with_resolution` + `build_pinned_http_client`):
    - `pockettts`: multipart POST `{base}/tts` (`text`, `voice_url`, `output_format`), optional Bearer auth.
    - `elevenlabs` (non-NanoGPT): POST `{root}/v1/text-to-speech/{percent_encode(voice)}?output_format=mp3_44100_128` with `xi-api-key` and `{ text, model_id, voice_settings: { stability, speed }, language_code? }`.
    - OpenAI / NanoGPT: POST `{base}/audio/speech` (or `{nano_gpt_v1_base}/audio/speech`) with `{ model, input, voice, speed, response_format, instructions? }` (NanoGPT sets both `Authorization: Bearer` and `x-api-key`).
  - Streams response enforcing `MAX_TTS_AUDIO_BYTES` (20 MiB), checks 2xx status and audio content-type (`audio/*` or `application/octet-stream`), returns `{ audioBase64, contentType }`.

---

## 4. `src-tauri/src/commands/storage/agents.rs` & `commands/agents.rs`

### `agents.rs` (`pub(crate)`)

- Built-in agent catalog (24 agents): `continuity`, `echo-chamber`, `prompt-reviewer`, `world-state`, `expression`, `quest`, `background`, `character-tracker`, `persona-stats`, `custom-tracker`, `illustrator`, `lorebook-keeper`, `card-evolution-auditor`, `combat`, `html`, `chat-summary`, `music-dj` (name `"Music Player"`), `editor`, `knowledge-retrieval`, `knowledge-router`, `schedule-planner`, `response-orchestrator`, `autonomous-messenger`, `cyoa`. All `enabled_by_default: false`, credit `"Marinara Dev Team"`, default `maxTokens: 4096`.
  - Default `runInterval`: `5` for `director`, `illustrator`, `chat-summary`; `8` for `lorebook-keeper`, `card-evolution-auditor`.
  - Default `injectAsSection: true` for `director`, `world-state`, `quest`, `character-tracker`, `persona-stats`, `custom-tracker`, `secret-plot-driver`.
  - Default `useChatActiveLorebooks: true` for `knowledge-retrieval`, `knowledge-router`.
  - Default `enabledTools`: tracker agents -> `["update_game_state"]`; `combat` -> `["roll_dice", "update_game_state"]`; `continuity`/`lorebook-keeper`/`knowledge-retrieval` -> `["search_lorebook"]`; `expression` -> `["set_expression"]`; `director` -> `["trigger_event"]`; `music-dj` -> `["music_get_current_playback", "music_resolve_candidates", "music_play", "music_set_volume", "music_feedback"]`.
- `is_built_in_agent_type(agent_type: &str) -> bool`.
- `normalize_agent_record_for_read(value: &mut Value)` & `normalize_agent_rows_for_read(rows: &mut [Value])`: calls `connection_secrets::redact_agent_row_for_export(value)` and renames legacy `music-dj` `"Assistant DJ"` to `"Music Player"`.
- `list_agent_runs_for_chat(state, chat_id) -> AppResult<Vec<Value>>`: merges `"agent-runs"` matching `chatId` and legacy `chat_id`, deduplicated by `id`.
- `toggle_agent_type(state, agent_type)` / `patch_agent_type(state, agent_type, body)` / `update_agent_image_by_type(state, agent_type, body)`:
  - Finds existing config by `"type"` or `"agentType"`. If missing and not built-in, returns `AppError::not_found(format!("Unknown built-in agent type: {agent_type}"))`.
  - For built-ins, merges defaults + existing + patch (deep-merging `settings` whether object or JSON string), preserves `"type"`, normalizes legacy `"Assistant DJ"` -> `"Music Player"`.
- `agent_cadence_status(state, agent_type, chat_id) -> AppResult<Value>`:
  - Computes `runInterval` (clamped `[1, 100]`, defaulting via `default_run_interval`), finds latest successful run matching `agent_type` or `agent_config_ids` (including `"builtin:{agent_type}"`).
  - Locates `last_run.messageId` in `messages_for_chat(state, chat_id)?`: if found, counts assistant messages strictly after it (`lastRunMessageFound: true`); if not found, sets `assistantMessagesSinceLastRun = Some(run_interval)` (`lastRunMessageFound: false`).
  - Computes `remaining = if last_run.is_none() || run_interval <= 1 { 0 } else { (run_interval - (since.unwrap_or(0) + 1)).max(0) }`, `runsNextAssistantMessage = remaining == 0`.
- `agent_memory(state, method, agent_type, chat_id, body) -> AppResult<Value>`:
  - `GET`: requires existing config (else `not_found("Agent is not configured")`), returns `{ agentConfigId, memory }` (decoding JSON-string values when valid JSON).
  - `PATCH`: creates/hydrates config if needed, requires `body.patch` object. For `"secret-plot-driver"`, strictly validates & normalizes allowed fields (`overarchingArc` null/trimmed non-empty string/object, `sceneDirections` array of strings or `{ direction, fulfilled? }`, `recentlyFulfilled` array of strings, `staleDetected` bool, `pacing` in `["slow", "exploration", "building", "climactic", "cooldown"]`, rejecting unknown fields or empty patches). Upserts each key into `"agent-memory"` (deduplicating any duplicate rows), returning `{ agentConfigId, memory }`.
  - `DELETE`: deletes matching `"agent-memory"` rows if config exists, returns `{ "deleted": true }`.
  - Other methods -> `AppError::new("method_not_allowed", ...)`.
- `clear_agent_runs_and_memory_for_chat(state, chat_id) -> AppResult<Value>`:
  - Preserves `secret-plot-driver`'s `overarchingArc` across wipe if present, deletes all `agent-runs` and `agent-memory` for `chat_id` (matching `chatId` or `chat_id`), restores `overarchingArc`, returns `{ deletedRuns, deletedMemory, preservedSecretPlotArc }`.
- `delete_agent_bookkeeping_for_chat(state, chat_id) -> AppResult<()>`: deletes all `agent-runs` and `agent-memory` for `chat_id` without preserving arc.
- `echo_messages(state, method, chat_id) -> AppResult<Value>`: `GET` lists `agent-runs` with `resultType`/`result_type == "echo_message"`; `DELETE` deletes them and returns `{ "deleted": count }`.

### `commands/agents.rs` (`#[tauri::command]`)

Exact command wrappers matching `lib.rs`: `custom_tool_execute`, `custom_tool_capabilities`, `agent_patch_by_type`, `agent_toggle_by_type`, `agent_cadence_status`, `admin_expunge_command`, `admin_clear_all_command`, `agent_memory_get`, `agent_memory_patch`, `agent_memory_clear`, `agent_runs_clear_for_chat`, `agent_runs_list_for_chat`, `agent_echo_messages_clear`.

---

## 5. `src-tauri/src/commands/storage/custom_tools.rs`

- `custom_tool_capabilities() -> Value`: `{ "staticResults": true, "webhooks": true, "scriptExecutionEnabled": false }`.
- `custom_tools_for_export(state)` / `redact_custom_tool_webhook_urls(&mut Value)` / `redact_custom_tool_webhook_url(&mut Value)`: replaces any object key whose ASCII-alphanumeric lowercased form equals `"webhookurl"` with `Value::Null`.
- `execute_custom_tool(state, body) -> AppResult<Value>`:
  - Finds enabled tool in `"custom-tools"` matching `toolName` (`enabled` defaults to `true`, supports bool/string/number via `string_bool`).
  - `"static"` (default): returns `{ success: true, result: staticResult }` (errors if missing/blank).
  - `"script"`: returns `AppError::with_details("custom_tool_script_unsupported", ..., json!({ "executionType": "script", "migration": "convert-to-webhook-or-static" }))`.
  - `"webhook"`:
    - Validates `webhookUrl` via `WEBHOOK_LOCAL_URLS_ENABLED` env flag (`1`/`true`/`yes`/`on`): `https` always allowed (non-local unless flag); `http` ONLY allowed when flag enabled AND resolves ONLY to local/reserved IPs (`is_local_or_reserved_ip` — public `http` is ALWAYS rejected!). Rejects non-http(s) schemes and `is_allowed_outbound_url` failures.
    - DNS-pins resolved addresses via `tokio::net::lookup_host` + `reqwest::Client::builder().timeout(30s).redirect(Policy::none()).resolve_to_addrs(...)`.
    - Manually follows up to 5 redirects (`CUSTOM_TOOL_WEBHOOK_MAX_REDIRECTS`), re-validating every redirect target against the same SSRF/HTTPS/local policy (`custom_tool_redirect_limit` on excess).
    - Posts `{ "tool": tool_name, "arguments": arguments }`.
    - Streams response with strict 512 KiB cap (`CUSTOM_TOOL_WEBHOOK_MAX_RESPONSE_BYTES`, returning `"custom_tool_response_too_large"`).
    - Non-2xx returns `"custom_tool_webhook_failed"` with body truncated to 1000 chars.
    - Success returns `{ "success": true, "result": text }`.

---

## 6. `src-tauri/src/seed_defaults.rs`

- `pub fn seed_bundled_defaults(storage: &FileStorage, default_data: &Path) -> AppResult<()>`:
  1. `remove_legacy_deki_character_records`: deletes legacy IDs (`"__professor_mari__"` & `"professor-mari"` in `characters`, `"__professor_mari_chat__"` in `chats`, `"professor-mari-welcome"` in `messages`, `"professor-mari-assistant-prompt"` in `app-settings`) ONLY when the collection JSON file on disk is `<= 4 MiB` (or missing).
  2. `remove_obsolete_connection_metadata`: removes `"roleplayProsePilot"` from `providerMetadata` on any connection row that has it.
  3. `seed_prompt_presets`:
     - Loads `default_data/db/default-preset-v2.json` if present, else embedded `include_str!("../resources/default-data/db/default-preset-v2.json")`.
     - Seeds `preset_universal_v2` (`"De-Koi Universal Preset V2"`, author `"De-Koi"`) if not already present by ID or `(name, author)`, plus any missing `prompt-groups`, `prompt-sections`, `prompt-variables` by ID.
     - Refreshes unmodified Universal V2 rows on upgrade:
       - `defaultChoices.contentBoundary` (when matching managed historical SFW or Adult/legacy boundary strings) and adds missing `defaultChoices.eroticTone`.
       - Inserts `"section_v2_erotic_tone"` after `"section_v2_agency_boundaries"` in `sectionOrder`, and `"choice_v2_erotic_tone"` after `"choice_v2_content_boundary"` in `variableOrder` if missing.
       - Refreshes `section_v2_agency_boundaries` when matching historical/legacy text, and refreshes exact matches of the 3 previous Universal V2 section texts (`section_v2_agency_boundaries`, `section_v2_world_autonomy`, `section_v2_context_contract`) without overwriting user-edited text.
       - Refreshes managed `boundary_mature_dark`/`boundary_sfw` options in `choice_v2_content_boundary`, plus `visibilityRule` and option `description` metadata across bundled choice blocks.
     - Sets `isDefault: true` on `preset_universal_v2` and clears `isDefault: false` on legacy bundled presets (`"7huDl_SOx3a5EZtMeKqSR"` or legacy De-Koi/Marinara default preset names).
  4. `seed_default_chat_presets`: ensures `"default-chat-preset-conversation"` and `"default-chat-preset-roleplay"` exist (`isDefault: true`, `default: true`), and ensures at least one active preset exists per mode.
  5. `seed_default_regex_scripts`: seeds `"default-clean-html"` (order 0, `promptOnly: true`, regex `[ \t]?<(?!--)(?!\/?(?:font|lie|filter)\b)(?:"[^"]*"|'[^']*'|[^'">])*>`) and `"default-collapse-newlines"` (order 10, `promptOnly: false`, regex `\n{3,}` -> `"\n\n"`) if missing.
  6. `seed_default_ui_settings`: ensures `app-settings` `"ui"` object has default image dimensions (`imageBackgroundWidth: 1280`, `imageBackgroundHeight: 720`, `imagePortraitWidth: 1024`, `imagePortraitHeight: 1024`, `imageSelfieWidth: 896`, `imageSelfieHeight: 1152`) without overwriting existing keys, setting `updatedAt: now_iso()` when changed or created.
