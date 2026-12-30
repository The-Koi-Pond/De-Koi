use super::super::*;
use super::*;
use chrono::{DateTime, Duration, Utc};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;

const MAX_CHAT_IMPORT_UPLOAD_BYTES: usize = 50 * 1024 * 1024;
const CHAT_IMPORT_TOO_LARGE_MESSAGE: &str = "Chat imports must be 50 MB or smaller";

pub(super) type CharacterLookup = HashMap<String, Option<String>>;

pub(super) struct StChatImportContext {
    pub(super) character_lookup: CharacterLookup,
    pub(super) default_character_id: Option<String>,
    pub(super) timestamp_overrides: Option<(String, String)>,
}

enum LookupMatch {
    Unique(String),
    Ambiguous,
    Missing,
}

pub(crate) fn imported_jsonl_message_role(row: &Value) -> &'static str {
    if let Some(role) = row.get("role").and_then(Value::as_str).map(str::trim) {
        match role.to_ascii_lowercase().as_str() {
            "user" => return "user",
            "assistant" => return "assistant",
            "system" => return "system",
            "narrator" => return "narrator",
            _ => {}
        }
    }
    if bool_option(row.get("is_user")) == Some(true) {
        return "user";
    }
    let extra_type = row
        .get("extra")
        .and_then(|extra| extra.get("type"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if extra_type.is_some_and(|value| value.eq_ignore_ascii_case("narrator")) {
        return "narrator";
    }
    if bool_option(row.get("is_system")) == Some(true) {
        let name = row
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        if extra_type.is_some() || name == "SillyTavern System" {
            return "system";
        }
    }
    "assistant"
}

fn insert_character_lookup_key(lookup: &mut CharacterLookup, key: &str, character_id: &str) {
    let normalized = normalized_st_lookup_key(key);
    if normalized.is_empty() {
        return;
    }
    match lookup.get_mut(&normalized) {
        None => {
            lookup.insert(normalized, Some(character_id.to_string()));
        }
        Some(existing) => {
            if existing.as_deref() != Some(character_id) {
                *existing = None;
            }
        }
    }
}

pub(super) fn add_character_lookup_record(
    lookup: &mut CharacterLookup,
    character: &Value,
    extra_alias: Option<&str>,
) {
    let Some(character_id) = character
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|id| !id.is_empty())
    else {
        return;
    };

    if let Some(name) = character
        .get("data")
        .and_then(|data| data.get("name"))
        .and_then(Value::as_str)
    {
        insert_character_lookup_key(lookup, name, character_id);
    }
    if let Some(name) = character.get("name").and_then(Value::as_str) {
        insert_character_lookup_key(lookup, name, character_id);
    }
    if let Some(filename) = character.get("avatarFilename").and_then(Value::as_str) {
        insert_character_lookup_key(lookup, filename, character_id);
    }
    if let Some(alias) = extra_alias {
        insert_character_lookup_key(lookup, alias, character_id);
    }
}

pub(super) fn character_lookup_from_state(state: &AppState) -> AppResult<CharacterLookup> {
    let mut lookup = HashMap::new();
    for character in state.storage.list("characters")? {
        add_character_lookup_record(&mut lookup, &character, None);
    }
    Ok(lookup)
}

pub(super) fn character_lookup_from_state_for_ids(
    state: &AppState,
    allowed_ids: &[String],
) -> AppResult<CharacterLookup> {
    let allowed: HashSet<&str> = allowed_ids
        .iter()
        .map(|id| id.trim())
        .filter(|id| !id.is_empty())
        .collect();
    let mut lookup = HashMap::new();
    for character in state.storage.list("characters")? {
        let Some(character_id) = character
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|id| !id.is_empty())
        else {
            continue;
        };
        if allowed.contains(character_id) {
            add_character_lookup_record(&mut lookup, &character, None);
        }
    }
    Ok(lookup)
}

fn lookup_character_match(lookup: &CharacterLookup, name: &str) -> LookupMatch {
    let normalized = normalized_st_lookup_key(name);
    if normalized.is_empty() {
        return LookupMatch::Missing;
    }
    match lookup.get(&normalized) {
        Some(Some(id)) => LookupMatch::Unique(id.clone()),
        Some(None) => LookupMatch::Ambiguous,
        None => LookupMatch::Missing,
    }
}

pub(super) fn lookup_character_id(lookup: &CharacterLookup, name: &str) -> Option<String> {
    match lookup_character_match(lookup, name) {
        LookupMatch::Unique(id) => Some(id),
        LookupMatch::Ambiguous | LookupMatch::Missing => None,
    }
}

pub(super) fn resolve_member_character_ids(
    lookup: &CharacterLookup,
    member_names: &[String],
) -> Vec<String> {
    let mut ids = Vec::new();
    for member in member_names {
        if let Some(id) = lookup_character_id(lookup, member) {
            push_unique_string(&mut ids, id);
        }
    }
    ids
}

fn parse_jsonl_rows(text: &str) -> AppResult<Vec<Value>> {
    let mut rows = Vec::new();
    for (index, raw_line) in text.lines().enumerate() {
        let trimmed = raw_line.trim().trim_start_matches('\u{feff}');
        if trimmed.is_empty() {
            continue;
        }
        let parsed = serde_json::from_str::<Value>(trimmed).map_err(|error| {
            AppError::invalid_input(format!("Invalid JSONL on line {}: {error}", index + 1))
        })?;
        if !parsed.is_object() {
            return Err(AppError::invalid_input(format!(
                "Invalid JSONL row on line {}: expected a JSON object",
                index + 1
            )));
        }
        rows.push(parsed);
    }
    if rows.is_empty() {
        return Err(AppError::invalid_input("Chat file is empty"));
    }
    Ok(rows)
}

fn is_jsonl_header_row(row: &Value) -> bool {
    let has_message_payload = row.get("mes").is_some()
        || row.get("content").is_some()
        || row.get("swipes").and_then(Value::as_array).is_some();
    if has_message_payload {
        return false;
    }
    row.get("user_name").is_some()
        || row.get("character_name").is_some()
        || row.get("create_date").is_some()
        || row.get("chat_metadata").is_some()
        || row.get("chat_id").is_some()
}

fn parse_timestamp_utc(value: Option<&Value>) -> Option<DateTime<Utc>> {
    let (iso, _) = timestamp_overrides_from_value(value)?;
    DateTime::parse_from_rfc3339(&iso)
        .ok()
        .map(|dt| dt.with_timezone(&Utc))
}

fn extract_thinking(extra: Option<&Map<String, Value>>) -> Option<String> {
    let extra = extra?;
    for key in ["thinking", "reasoning", "reasoning_content"] {
        if let Some(value) = extra
            .get(key)
            .and_then(Value::as_str)
            .filter(|value| !value.trim().is_empty())
        {
            return Some(value.to_string());
        }
    }
    None
}

fn non_negative_int(value: Option<&Value>, fallback: i64) -> i64 {
    let parsed = match value {
        Some(Value::Number(num)) => num
            .as_i64()
            .or_else(|| num.as_f64().map(|float| float.round() as i64)),
        Some(Value::String(raw)) => raw.trim().parse::<i64>().ok(),
        _ => None,
    };
    parsed.filter(|&number| number >= 0).unwrap_or(fallback)
}

fn author_note_role(value: Option<&Value>) -> &'static str {
    let raw = match value {
        Some(Value::Number(num)) => num.as_i64().unwrap_or(0).to_string(),
        Some(Value::String(raw)) => raw.trim().to_ascii_lowercase(),
        _ => String::new(),
    };
    match raw.as_str() {
        "1" | "user" => "user",
        "2" | "assistant" => "assistant",
        _ => "system",
    }
}

fn apply_authors_note_metadata(chat_object: &mut Map<String, Value>, header: Option<&Value>) {
    let Some(chat_metadata) = header
        .and_then(|row| row.get("chat_metadata"))
        .and_then(Value::as_object)
    else {
        return;
    };
    let Some(note_prompt) = chat_metadata
        .get("note_prompt")
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
    else {
        return;
    };

    let depth = non_negative_int(chat_metadata.get("note_depth"), 4);
    let interval = non_negative_int(chat_metadata.get("note_interval"), 1);
    let role = author_note_role(chat_metadata.get("note_role"));

    let metadata_value = chat_object
        .entry("metadata".to_string())
        .or_insert_with(|| json!({}));
    if !metadata_value.is_object() {
        *metadata_value = json!({});
    }
    let Some(metadata) = metadata_value.as_object_mut() else {
        return;
    };
    metadata
        .entry("authorNotes".to_string())
        .or_insert_with(|| Value::String(note_prompt.to_string()));
    metadata
        .entry("authorNotesDepth".to_string())
        .or_insert_with(|| json!(depth));
    metadata
        .entry("authorNotesInterval".to_string())
        .or_insert_with(|| json!(interval));
    metadata
        .entry("authorNotesRole".to_string())
        .or_insert_with(|| Value::String(role.to_string()));
}

fn resolve_assistant_character_id(
    row: &Value,
    context: &StChatImportContext,
    allowed_roster: Option<&HashSet<String>>,
) -> Option<String> {
    if let Some(explicit_id) = row
        .get("characterId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|id| !id.is_empty())
    {
        if allowed_roster.is_none_or(|roster| roster.contains(explicit_id)) {
            return Some(explicit_id.to_string());
        }
    }

    let mut saw_speaker_hint = false;
    for candidate in [
        row.get("original_avatar").and_then(Value::as_str),
        row.get("name").and_then(Value::as_str),
    ]
    .into_iter()
    .flatten()
    .map(str::trim)
    .filter(|value| !value.is_empty())
    {
        saw_speaker_hint = true;
        match lookup_character_match(&context.character_lookup, candidate) {
            LookupMatch::Unique(id) => return Some(id),
            LookupMatch::Ambiguous => return None,
            LookupMatch::Missing => {}
        }
    }

    if !saw_speaker_hint || allowed_roster.is_none() {
        context.default_character_id.clone()
    } else {
        None
    }
}

fn build_imported_swipes(
    row: &Value,
    raw_content: &str,
    message_created_at: &str,
    message_thinking: Option<&str>,
) -> Option<(Vec<Value>, usize, String)> {
    let raw_swipes = row.get("swipes").and_then(Value::as_array)?;
    if raw_swipes.is_empty() {
        return None;
    }

    let raw_swipe_id = row
        .get("swipe_id")
        .and_then(Value::as_u64)
        .map(|index| index as usize)
        .unwrap_or(0);
    let active_raw_index = raw_swipe_id.min(raw_swipes.len().saturating_sub(1));
    let swipe_info = row.get("swipe_info").and_then(Value::as_array);

    let mut built_swipes = Vec::with_capacity(raw_swipes.len());
    let mut active_index = 0usize;

    for (index, raw_swipe) in raw_swipes.iter().enumerate() {
        let is_active = index == active_raw_index;
        let swipe_text = raw_swipe
            .as_str()
            .or_else(|| raw_swipe.get("content").and_then(Value::as_str))
            .unwrap_or("");
        let content = if is_active {
            if !raw_content.is_empty() {
                raw_content
            } else {
                swipe_text
            }
        } else {
            swipe_text
        };

        if !is_active && content.trim().is_empty() {
            continue;
        }
        if is_active {
            active_index = built_swipes.len();
        }

        let info = swipe_info.and_then(|infos| infos.get(index));
        let info_extra = info
            .and_then(|entry| entry.get("extra"))
            .and_then(Value::as_object);
        let swipe_thinking = extract_thinking(info_extra).or_else(|| {
            is_active
                .then(|| message_thinking.map(ToOwned::to_owned))
                .flatten()
        });

        let swipe_created_at = info
            .and_then(|entry| {
                parse_timestamp_utc(entry.get("send_date").or_else(|| entry.get("createdAt")))
            })
            .map(|dt| Value::String(dt.to_rfc3339()))
            .unwrap_or_else(|| {
                if is_active {
                    Value::String(message_created_at.to_string())
                } else {
                    // Explicit null keeps message_swipes::normalize_swipe_row from
                    // copying the parent message's timestamp onto inactive swipes.
                    Value::Null
                }
            });

        let mut swipe_obj = Map::new();
        swipe_obj.insert("content".to_string(), Value::String(content.to_string()));
        swipe_obj.insert("createdAt".to_string(), swipe_created_at);
        if let Some(thinking) = swipe_thinking {
            swipe_obj.insert("extra".to_string(), json!({ "thinking": thinking }));
        }
        built_swipes.push(Value::Object(swipe_obj));
    }

    if built_swipes.is_empty() {
        return None;
    }
    let active_content = built_swipes
        .get(active_index)
        .and_then(|swipe| swipe.get("content"))
        .and_then(Value::as_str)
        .unwrap_or(raw_content)
        .to_string();
    Some((built_swipes, active_index, active_content))
}

pub(super) fn import_st_chat_text(
    state: &AppState,
    text: &str,
    fallback_name: String,
    inherited: Option<Value>,
    context: StChatImportContext,
) -> AppResult<Value> {
    let rows = parse_jsonl_rows(text)?;
    import_st_chat_rows(state, rows, fallback_name, inherited, context, None)
}

fn import_st_chat_rows(
    state: &AppState,
    rows: Vec<Value>,
    fallback_name: String,
    inherited: Option<Value>,
    context: StChatImportContext,
    allowed_roster: Option<&HashSet<String>>,
) -> AppResult<Value> {
    let has_header = rows.first().is_some_and(is_jsonl_header_row);
    let header = if has_header { rows.first() } else { None };
    let message_rows = if has_header { &rows[1..] } else { &rows[..] };

    let de_koi_header = header
        .and_then(|row| row.get("chat_metadata"))
        .and_then(|meta| meta.get("deKoi"))
        .filter(|de_koi| {
            de_koi.get("format").and_then(Value::as_str) == Some("de-koi-chat-transcript-jsonl")
                && de_koi.get("version").and_then(Value::as_u64) == Some(2)
        });
    let is_de_koi_export = de_koi_header.is_some();
    let de_koi_mode = de_koi_header
        .and_then(|de_koi| de_koi.get("mode"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|mode| matches!(*mode, "conversation" | "roleplay" | "fanfic"));

    let mut chat_object = inherited
        .and_then(|value| value.as_object().cloned())
        .unwrap_or_default();
    chat_object.remove("id");

    let resolved_name = non_empty_string(vec![
        chat_object.get("name"),
        header.and_then(|row| row.get("character_name")),
    ])
    .or_else(|| {
        let trimmed = fallback_name.trim();
        (!trimmed.is_empty()).then(|| trimmed.to_string())
    })
    .unwrap_or_else(|| "Imported Chat".to_string());
    chat_object.insert("name".to_string(), Value::String(resolved_name));

    if let Some(mode) = de_koi_mode {
        chat_object.insert("mode".to_string(), Value::String(mode.to_string()));
    } else if non_empty_string(vec![chat_object.get("mode")]).is_none() {
        chat_object.insert("mode".to_string(), Value::String("roleplay".to_string()));
    }
    crate::storage_commands::game_mode_removal::retire_game_chat_mode(&mut chat_object);

    apply_authors_note_metadata(&mut chat_object, header);

    let header_created_override =
        header.and_then(|row| timestamp_overrides_from_value(row.get("create_date")));
    let st_created_timestamp_override = context
        .timestamp_overrides
        .as_ref()
        .map(|(created, _)| created.clone())
        .or_else(|| {
            header_created_override
                .as_ref()
                .map(|(created, _)| created.clone())
        });

    if let Some((created_at, updated_at)) = context
        .timestamp_overrides
        .as_ref()
        .or(header_created_override.as_ref())
    {
        chat_object.insert("createdAt".to_string(), Value::String(created_at.clone()));
        chat_object.insert("updatedAt".to_string(), Value::String(updated_at.clone()));
    }

    let mut chat_character_ids = string_array_from_value(chat_object.get("characterIds"));

    let fallback_base_ts = st_created_timestamp_override
        .as_deref()
        .and_then(|iso| DateTime::parse_from_rfc3339(iso).ok())
        .map(|dt| dt.with_timezone(&Utc));
    let mut last_message_ts: Option<DateTime<Utc>> = None;
    let mut prepared_messages = Vec::with_capacity(message_rows.len());

    for row in message_rows {
        let raw_content = row
            .get("mes")
            .or_else(|| row.get("content"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let has_content = !raw_content.trim().is_empty();
        let has_non_empty_swipe =
            row.get("swipes")
                .and_then(Value::as_array)
                .is_some_and(|swipes| {
                    swipes.iter().any(|item| {
                        item.as_str()
                            .or_else(|| item.get("content").and_then(Value::as_str))
                            .is_some_and(|text| !text.trim().is_empty())
                    })
                });
        if !has_content && !has_non_empty_swipe {
            continue;
        }

        let role = imported_jsonl_message_role(row);
        let row_extra = row.get("extra").and_then(Value::as_object);
        let explicit_hidden = row_extra
            .and_then(|extra| {
                extra
                    .get("hiddenFromAI")
                    .or_else(|| extra.get("hiddenFromAi"))
            })
            .and_then(Value::as_bool);
        let hidden_from_ai = if is_de_koi_export && row.get("role").is_some() {
            match explicit_hidden {
                Some(hidden) => hidden,
                None => role != "system" && bool_option(row.get("is_system")) == Some(true),
            }
        } else {
            role != "system" && bool_option(row.get("is_system")) == Some(true)
        };

        let character_id = if role == "assistant" {
            let resolved = resolve_assistant_character_id(row, &context, allowed_roster);
            if let Some(ref id) = resolved {
                push_unique_string(&mut chat_character_ids, id.clone());
            }
            resolved
        } else {
            None
        };

        let candidate_ts =
            parse_timestamp_utc(row.get("send_date").or_else(|| row.get("createdAt")))
                .or(fallback_base_ts)
                .unwrap_or_else(Utc::now);
        let message_ts = match last_message_ts {
            Some(prev) if candidate_ts <= prev => prev + Duration::milliseconds(1),
            _ => candidate_ts,
        };
        last_message_ts = Some(message_ts);
        let message_created_at = message_ts.to_rfc3339();

        let message_thinking = extract_thinking(row_extra);
        let mut extra = Map::new();
        extra.insert("displayText".to_string(), Value::Null);
        extra.insert("isGenerated".to_string(), Value::Bool(role == "assistant"));
        extra.insert("tokenCount".to_string(), Value::Null);
        extra.insert("generationInfo".to_string(), Value::Null);
        if hidden_from_ai {
            extra.insert("hiddenFromAI".to_string(), Value::Bool(true));
        }
        if let Some(thinking) = message_thinking.as_ref() {
            extra.insert("thinking".to_string(), Value::String(thinking.clone()));
        }

        let mut message_content = raw_content.to_string();
        let mut swipes_field: Option<(Vec<Value>, usize)> = None;
        if let Some((built_swipes, active_index, active_content)) = build_imported_swipes(
            row,
            raw_content,
            &message_created_at,
            message_thinking.as_deref(),
        ) {
            message_content = active_content;
            if built_swipes.len() > 1 {
                swipes_field = Some((built_swipes, active_index));
            } else if let Some(only_thinking) = built_swipes
                .first()
                .and_then(|swipe| swipe.get("extra"))
                .and_then(|swipe_extra| swipe_extra.get("thinking"))
                .and_then(Value::as_str)
            {
                extra.insert(
                    "thinking".to_string(),
                    Value::String(only_thinking.to_string()),
                );
            }
        }

        let mut message_obj = Map::new();
        message_obj.insert("role".to_string(), Value::String(role.to_string()));
        message_obj.insert("content".to_string(), Value::String(message_content));
        message_obj.insert(
            "characterId".to_string(),
            character_id.map(Value::String).unwrap_or(Value::Null),
        );
        message_obj.insert("extra".to_string(), Value::Object(extra));
        message_obj.insert(
            "createdAt".to_string(),
            Value::String(message_created_at.clone()),
        );
        message_obj.insert("updatedAt".to_string(), Value::String(message_created_at));
        if let Some((swipes, active_index)) = swipes_field {
            message_obj.insert("swipes".to_string(), Value::Array(swipes));
            message_obj.insert("activeSwipeIndex".to_string(), json!(active_index));
        }

        prepared_messages.push(Value::Object(message_obj));
    }

    chat_object.insert("characterIds".to_string(), json!(chat_character_ids));

    let mut created_chat_id: Option<String> = None;
    let mut created_message_ids: Vec<String> = Vec::new();
    let result = (|| -> AppResult<Value> {
        let chat = state.storage.create(
            "chats",
            with_entity_defaults("chats", Value::Object(chat_object))?,
        )?;
        let chat_id = created_record_id(&chat, "chat")?;
        created_chat_id = Some(chat_id.clone());

        for message in &mut prepared_messages {
            if let Some(object) = message.as_object_mut() {
                object.insert("chatId".to_string(), Value::String(chat_id.clone()));
            }
        }

        let created_messages =
            crate::storage_commands::message_swipes::create_messages(state, prepared_messages)?;
        created_message_ids = created_messages
            .iter()
            .filter_map(|message| {
                message
                    .get("id")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned)
            })
            .collect();
        flush_import_writes(state)?;

        Ok(json!({
            "success": true,
            "chatId": chat_id,
            "chat": chat,
            "messagesImported": created_messages.len(),
        }))
    })();

    result.map_err(|error| {
        let mut rollback_errors = Vec::new();
        if !created_message_ids.is_empty() {
            rollback_created_records(
                state,
                "messages",
                &created_message_ids,
                &mut rollback_errors,
            );
        }
        if let Some(chat_id) = created_chat_id.as_deref() {
            rollback_created_records(state, "chats", &[chat_id.to_string()], &mut rollback_errors);
        }
        append_rollback_errors(error, "chat import", rollback_errors)
    })
}

struct ExtractedChatUpload {
    text: String,
    fallback_name: String,
    timestamp_overrides: Option<(String, String)>,
}

fn extract_chat_upload(body: &Value) -> AppResult<ExtractedChatUpload> {
    let explicit_timestamps = timestamp_overrides_from_value(
        body.get("timestampOverrides")
            .or_else(|| body.get("__timestampOverrides")),
    );
    if let Some(file) = body.get("file") {
        let uploaded = decode_uploaded_file_value_with_limit(
            file,
            MAX_CHAT_IMPORT_UPLOAD_BYTES,
            CHAT_IMPORT_TOO_LARGE_MESSAGE,
        )?;
        let text = String::from_utf8(uploaded.bytes)
            .map_err(|_| AppError::invalid_input("Chat file must be valid UTF-8"))?;
        let fallback_name = file_stem(Path::new(&uploaded.name)).replace('_', " ");
        let timestamp_overrides = explicit_timestamps
            .or_else(|| timestamp_overrides_from_value(file.get("lastModified")));
        return Ok(ExtractedChatUpload {
            text,
            fallback_name,
            timestamp_overrides,
        });
    }

    if let Some(text) = body
        .get("jsonl")
        .or_else(|| body.get("content"))
        .or_else(|| body.get("text"))
        .and_then(Value::as_str)
    {
        let fallback_name = non_empty_string(vec![body.get("name"), body.get("filename")])
            .map(|name| file_stem(Path::new(&name)).replace('_', " "))
            .unwrap_or_else(|| "Imported Chat".to_string());
        return Ok(ExtractedChatUpload {
            text: text.to_string(),
            fallback_name,
            timestamp_overrides: explicit_timestamps,
        });
    }

    Err(AppError::invalid_input(
        "Chat file or JSONL content is required",
    ))
}

pub(crate) fn import_st_chat(state: &AppState, body: Value) -> AppResult<Value> {
    let ExtractedChatUpload {
        text,
        fallback_name,
        timestamp_overrides,
    } = extract_chat_upload(&body)?;
    let rows = parse_jsonl_rows(&text)?;
    let character_lookup = character_lookup_from_state(state)?;
    import_st_chat_rows(
        state,
        rows,
        fallback_name,
        None,
        StChatImportContext {
            character_lookup,
            default_character_id: None,
            timestamp_overrides,
        },
        None,
    )
}

pub(crate) fn import_st_chat_into_group(state: &AppState, body: Value) -> AppResult<Value> {
    let target_chat_id = body
        .get("chatId")
        .or_else(|| body.get("fields").and_then(|fields| fields.get("chatId")))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .ok_or_else(|| AppError::invalid_input("chatId is required"))?
        .to_string();

    let ExtractedChatUpload {
        text,
        fallback_name,
        timestamp_overrides,
    } = extract_chat_upload(&body)?;
    let rows = parse_jsonl_rows(&text)?;
    let target_chat = get_required(state, "chats", &target_chat_id)?;
    let target_character_ids = string_array_from_value(target_chat.get("characterIds"));
    let allowed_roster: HashSet<String> = target_character_ids.iter().cloned().collect();
    let character_lookup = character_lookup_from_state_for_ids(state, &target_character_ids)?;

    let existing_group_id = target_chat
        .get("groupId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .map(ToOwned::to_owned);
    let patched_target_group_id = existing_group_id.is_none();
    let group_id = existing_group_id.unwrap_or_else(new_id);

    if patched_target_group_id {
        state
            .storage
            .patch("chats", &target_chat_id, json!({ "groupId": group_id }))?;
    }

    let mut inherited = Map::new();
    let target_name =
        non_empty_string(vec![target_chat.get("name")]).unwrap_or_else(|| fallback_name.clone());
    inherited.insert("name".to_string(), Value::String(target_name));
    if let Some(mode) = non_empty_string(vec![target_chat.get("mode")]) {
        inherited.insert("mode".to_string(), Value::String(mode));
    }
    inherited.insert("groupId".to_string(), Value::String(group_id.clone()));
    inherited.insert("characterIds".to_string(), json!(target_character_ids));
    for key in [
        "personaId",
        "promptPresetId",
        "connectionId",
        "folderId",
        "activeLorebookIds",
        "activeAgentIds",
        "activeToolIds",
    ] {
        if let Some(value) = target_chat.get(key) {
            inherited.insert(key.to_string(), value.clone());
        }
    }
    let mut metadata = metadata_map(&target_chat);
    if !fallback_name.trim().is_empty() {
        metadata.insert(
            "branchName".to_string(),
            Value::String(fallback_name.clone()),
        );
    }
    inherited.insert("metadata".to_string(), Value::Object(metadata));

    let default_character_id =
        (target_character_ids.len() == 1).then(|| target_character_ids[0].clone());

    let result = import_st_chat_rows(
        state,
        rows,
        fallback_name,
        Some(Value::Object(inherited)),
        StChatImportContext {
            character_lookup,
            default_character_id,
            timestamp_overrides,
        },
        Some(&allowed_roster),
    );

    match result {
        Ok(mut imported) => {
            if let Some(object) = imported.as_object_mut() {
                object.insert("groupId".to_string(), Value::String(group_id));
            }
            Ok(imported)
        }
        Err(error) => {
            let mut rollback_errors = Vec::new();
            if patched_target_group_id {
                if let Err(rollback_error) =
                    state
                        .storage
                        .patch("chats", &target_chat_id, json!({ "groupId": Value::Null }))
                {
                    rollback_errors.push(format!(
                        "restore target chat {target_chat_id} groupId: {rollback_error}"
                    ));
                }
            }
            Err(append_rollback_errors(
                error,
                "chat group import",
                rollback_errors,
            ))
        }
    }
}
