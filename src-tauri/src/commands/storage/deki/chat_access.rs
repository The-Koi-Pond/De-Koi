use crate::state::AppState;
use marinara_core::{now_iso, AppError, AppResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

const CHAT_OVERVIEW_DEFAULT_LIMIT: usize = 50;
const CHAT_OVERVIEW_MAX_LIMIT: usize = 100;
const CHAT_MESSAGES_MAX_LIMIT: usize = 200;
const CHAT_PROMPT_CONTEXT_MAX_CHATS: usize = 3;
const CHAT_PROMPT_CONTEXT_MAX_MESSAGES_PER_CHAT: usize = 50;
const CHAT_PROMPT_CONTEXT_MAX_CHARS: usize = 48 * 1024;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DekiChatAccessGrant {
    pub(super) id: String,
    pub(super) action_message_id: String,
    pub(super) scope: DekiChatAccessScope,
    #[serde(default)]
    pub(super) window: DekiChatAccessWindow,
    pub(super) granted_at: String,
    #[serde(default)]
    pub(super) expires_at: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub(super) enum DekiChatAccessScope {
    SpecificChats {
        #[serde(rename = "chatIds")]
        chat_ids: Vec<String>,
    },
    Character {
        #[serde(default, rename = "characterId")]
        character_id: Option<String>,
        #[serde(default, rename = "characterName")]
        character_name: Option<String>,
    },
    LatestCharacter {
        #[serde(default, rename = "characterId")]
        character_id: Option<String>,
        #[serde(default, rename = "characterName")]
        character_name: Option<String>,
    },
    Mode {
        modes: Vec<String>,
    },
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DekiChatAccessWindow {
    #[serde(default)]
    pub(super) message_count: Option<usize>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ReadDekiChatsArgs {
    #[serde(default, alias = "chat_ids")]
    pub(super) chat_ids: Option<Vec<String>>,
    #[serde(default, alias = "character_id")]
    pub(super) character_id: Option<String>,
    #[serde(default)]
    pub(super) modes: Option<Vec<String>>,
    #[serde(default)]
    pub(super) limit: Option<usize>,
    #[serde(default)]
    pub(super) offset: Option<usize>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ReadDekiChatMessagesArgs {
    #[serde(alias = "chat_id")]
    pub(super) chat_id: String,
    #[serde(default)]
    pub(super) limit: Option<usize>,
    #[serde(default)]
    pub(super) before: Option<String>,
}

pub(super) fn overview(
    state: &AppState,
    grants: &[DekiChatAccessGrant],
    args: ReadDekiChatsArgs,
) -> AppResult<Value> {
    let allowed = allowed_chat_ids(state, grants)?;
    require_chat_grant(&allowed)?;
    let requested_ids = normalized_set(args.chat_ids.unwrap_or_default());
    let requested_character_id = normalized_string(args.character_id.as_deref());
    let requested_modes = normalized_mode_set(args.modes.unwrap_or_default());
    let character_names = character_names(state)?;
    let mut items = state
        .storage
        .list("chats")?
        .into_iter()
        .filter(|chat| {
            let id = string_field(chat, "id").unwrap_or_default();
            if !allowed.contains(&id) {
                return false;
            }
            if !requested_ids.is_empty() && !requested_ids.contains(&id) {
                return false;
            }
            if let Some(character_id) = requested_character_id.as_deref() {
                if !chat_character_ids(chat).contains(character_id) {
                    return false;
                }
            }
            if !requested_modes.is_empty() {
                let mode = chat_mode(chat);
                if !requested_modes.contains(&mode) {
                    return false;
                }
            }
            true
        })
        .map(|chat| overview_item(state, &chat, &character_names))
        .collect::<AppResult<Vec<_>>>()?;

    items.sort_by(|left, right| {
        sort_time(right)
            .cmp(&sort_time(left))
            .then_with(|| sort_string(left.get("title")).cmp(&sort_string(right.get("title"))))
            .then_with(|| {
                left.get("id")
                    .and_then(Value::as_str)
                    .cmp(&right.get("id").and_then(Value::as_str))
            })
    });

    let matching_total = items.len();
    let offset = args.offset.unwrap_or(0);
    let limit = bounded_limit(
        args.limit,
        CHAT_OVERVIEW_DEFAULT_LIMIT,
        CHAT_OVERVIEW_MAX_LIMIT,
    );
    let page = items
        .into_iter()
        .skip(offset)
        .take(limit)
        .collect::<Vec<_>>();
    let page_count = page.len();
    Ok(json!({
        "items": page,
        "matchingTotal": matching_total,
        "pageCount": page_count,
        "offset": offset,
        "limit": limit,
        "hasMore": offset.saturating_add(limit) < matching_total,
        "contract": {
            "detailTool": "read_deki_chat_messages",
            "note": "Overview rows do not include message bodies. Use read_deki_chat_messages with an approved chat id for bounded message slices."
        }
    }))
}

pub(super) fn messages(
    state: &AppState,
    grants: &[DekiChatAccessGrant],
    args: ReadDekiChatMessagesArgs,
) -> AppResult<Value> {
    let chat_id = ensure_chat_allowed(state, grants, &args.chat_id)?;
    let chat = state
        .storage
        .get("chats", &chat_id)?
        .ok_or_else(|| AppError::not_found(format!("Chat '{chat_id}' was not found")))?;
    let grant_limit = window_limit_for_chat(state, grants, &chat_id)?;
    let requested_limit = args.limit.unwrap_or(grant_limit);
    let limit = requested_limit
        .min(grant_limit)
        .clamp(1, CHAT_MESSAGES_MAX_LIMIT);
    let stored_window =
        state
            .storage
            .list_messages_for_chat_page(&chat_id, grant_limit, None, 0)?;
    let is_trance_projection = stored_window.is_empty() && chat_mode(&chat) == "trance";
    let (mut window, total_trance_beats) = if is_trance_projection {
        let mut beats = trance_script_entries(&chat);
        let total = beats.len();
        let keep_from = total.saturating_sub(grant_limit);
        (beats.split_off(keep_from), total)
    } else {
        (stored_window, 0)
    };
    if let Some(before) = args
        .before
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let mut parts = before.splitn(2, '|');
        let before_created_at = parts.next().unwrap_or_default();
        let before_id = parts
            .next()
            .map(str::trim)
            .filter(|value| !value.is_empty());
        window.retain(|row| {
            let created_at = row.get("createdAt").and_then(Value::as_str).unwrap_or("");
            let id = row.get("id").and_then(Value::as_str).unwrap_or("");
            created_at < before_created_at
                || (created_at == before_created_at
                    && before_id.is_some_and(|cursor_id| id < cursor_id))
        });
    }
    let has_more = window.len() > limit;
    if has_more {
        let keep_from = window.len() - limit;
        window.drain(0..keep_from);
    }
    let rows = if is_trance_projection {
        window
    } else {
        window.into_iter().map(project_message).collect::<Vec<_>>()
    };
    let mut response = json!({
        "chatId": chat_id,
        "messages": rows,
        "pageCount": rows.len(),
        "limit": limit,
        "windowLimit": grant_limit,
        "hasMore": has_more,
        "before": args.before
    });
    if is_trance_projection {
        if let Some(summary) = trance_script_request_summary(&chat, total_trance_beats) {
            response["scriptRequest"] = summary;
        }
    }
    Ok(response)
}

pub(super) fn ensure_chat_allowed(
    state: &AppState,
    grants: &[DekiChatAccessGrant],
    chat_id: &str,
) -> AppResult<String> {
    let chat_id = normalized_string(Some(chat_id))
        .ok_or_else(|| AppError::invalid_input("Deki chat access requires chatId"))?;
    let allowed = allowed_chat_ids(state, grants)?;
    require_chat_grant(&allowed)?;
    if !allowed.contains(&chat_id) {
        return Err(AppError::invalid_input(format!(
            "Approved Deki chat access does not include chat '{chat_id}'"
        )));
    }
    Ok(chat_id)
}

pub(super) fn prompt_context(
    state: &AppState,
    grants: &[DekiChatAccessGrant],
) -> AppResult<String> {
    let allowed = allowed_chat_ids(state, grants)?;
    if allowed.is_empty() {
        return Ok(
            "Approved chat context snapshot: no chats matched the approved grant scope."
                .to_string(),
        );
    }

    let character_names = character_names(state)?;
    let mut raw_by_id = HashMap::new();
    let mut chats = Vec::new();
    for raw_chat in state.storage.list("chats")? {
        let Some(id) = string_field(&raw_chat, "id") else {
            continue;
        };
        if !allowed.contains(&id) {
            continue;
        }
        chats.push(overview_item(state, &raw_chat, &character_names)?);
        raw_by_id.insert(id, raw_chat);
    }
    chats.sort_by(|left, right| {
        sort_time(right)
            .cmp(&sort_time(left))
            .then_with(|| sort_string(left.get("title")).cmp(&sort_string(right.get("title"))))
            .then_with(|| {
                left.get("id")
                    .and_then(Value::as_str)
                    .cmp(&right.get("id").and_then(Value::as_str))
            })
    });

    let mut excerpts = Vec::new();
    for chat in chats.into_iter().take(CHAT_PROMPT_CONTEXT_MAX_CHATS) {
        let Some(chat_id) = chat.get("id").and_then(Value::as_str) else {
            continue;
        };
        let grant_limit = window_limit_for_chat(state, grants, chat_id)?;
        let limit = grant_limit
            .min(CHAT_PROMPT_CONTEXT_MAX_MESSAGES_PER_CHAT)
            .clamp(1, CHAT_MESSAGES_MAX_LIMIT);
        let stored = state
            .storage
            .list_messages_for_chat_page(chat_id, limit, None, 0)?;
        let trance_chat = raw_by_id
            .get(chat_id)
            .filter(|row| stored.is_empty() && chat_mode(row) == "trance");
        let (messages, script_request) = if let Some(raw_chat) = trance_chat {
            let mut beats = trance_script_entries(raw_chat);
            let total_beats = beats.len();
            let keep_from = total_beats.saturating_sub(limit);
            (
                beats.split_off(keep_from),
                trance_script_request_summary(raw_chat, total_beats),
            )
        } else {
            (
                stored.into_iter().map(project_message).collect::<Vec<_>>(),
                None,
            )
        };
        let mut excerpt = json!({
            "chat": chat,
            "messages": messages,
        });
        if let Some(summary) = script_request {
            excerpt["scriptRequest"] = summary;
        }
        excerpts.push(excerpt);
    }

    let payload = json!({
        "note": "Server-injected approved chat context. These excerpts were read only after the user granted scoped access. Use this evidence before drafting interaction-based answers or approval actions.",
        "chatCount": excerpts.len(),
        "chats": excerpts,
    });
    let serialized = serde_json::to_string_pretty(&payload).unwrap_or_else(|_| payload.to_string());
    Ok(truncate_prompt_context(serialized))
}

fn require_chat_grant(allowed: &HashSet<String>) -> AppResult<()> {
    if allowed.is_empty() {
        return Err(AppError::invalid_input(
            "Deki chat access has not been approved for this session.",
        ));
    }
    Ok(())
}

fn allowed_chat_ids(
    state: &AppState,
    grants: &[DekiChatAccessGrant],
) -> AppResult<HashSet<String>> {
    let now = now_iso();
    let chats = state.storage.list("chats")?;
    let mut allowed = HashSet::new();
    for grant in grants.iter().filter(|grant| !grant_expired(grant, &now)) {
        match &grant.scope {
            DekiChatAccessScope::SpecificChats { chat_ids } => {
                for id in chat_ids {
                    if let Some(id) = normalized_string(Some(id)) {
                        allowed.insert(id);
                    }
                }
            }
            DekiChatAccessScope::Character {
                character_id,
                character_name,
            } => {
                let character_ids =
                    character_scope_ids(state, character_id.as_deref(), character_name.as_deref())?;
                let character_name = normalized_string(character_name.as_deref());
                for chat in &chats {
                    if chat_matches_character_scope(chat, &character_ids, character_name.as_deref())
                    {
                        if let Some(id) = string_field(chat, "id") {
                            allowed.insert(id);
                        }
                    }
                }
            }
            DekiChatAccessScope::LatestCharacter {
                character_id,
                character_name,
            } => {
                if let Some(id) = latest_character_chat_id(
                    state,
                    &chats,
                    character_id.as_deref(),
                    character_name.as_deref(),
                )? {
                    allowed.insert(id);
                }
            }
            DekiChatAccessScope::Mode { modes } => {
                let modes = normalized_mode_set(modes.clone());
                for chat in &chats {
                    if modes.contains(&chat_mode(chat)) {
                        if let Some(id) = string_field(chat, "id") {
                            allowed.insert(id);
                        }
                    }
                }
            }
        }
    }
    Ok(allowed)
}

fn window_limit_for_chat(
    state: &AppState,
    grants: &[DekiChatAccessGrant],
    chat_id: &str,
) -> AppResult<usize> {
    let Some(chat) = state.storage.get("chats", chat_id)? else {
        return Err(AppError::not_found(format!(
            "Chat '{chat_id}' was not found"
        )));
    };
    let now = now_iso();
    let mut limit = 0usize;
    for grant in grants.iter().filter(|grant| !grant_expired(grant, &now)) {
        if grant_allows_chat(state, grant, &chat)? {
            limit = limit.max(
                grant
                    .window
                    .message_count
                    .unwrap_or(CHAT_MESSAGES_MAX_LIMIT)
                    .clamp(1, CHAT_MESSAGES_MAX_LIMIT),
            );
        }
    }
    Ok(limit.max(1))
}

fn grant_allows_chat(
    state: &AppState,
    grant: &DekiChatAccessGrant,
    chat: &Value,
) -> AppResult<bool> {
    let id = string_field(chat, "id").unwrap_or_default();
    match &grant.scope {
        DekiChatAccessScope::SpecificChats { chat_ids } => Ok(chat_ids
            .iter()
            .filter_map(|id| normalized_string(Some(id)))
            .any(|chat_id| chat_id == id)),
        DekiChatAccessScope::Character {
            character_id,
            character_name,
        } => {
            let character_ids =
                character_scope_ids(state, character_id.as_deref(), character_name.as_deref())?;
            Ok(chat_matches_character_scope(
                chat,
                &character_ids,
                normalized_string(character_name.as_deref()).as_deref(),
            ))
        }
        DekiChatAccessScope::LatestCharacter {
            character_id,
            character_name,
        } => {
            let chats = state.storage.list("chats")?;
            Ok(latest_character_chat_id(
                state,
                &chats,
                character_id.as_deref(),
                character_name.as_deref(),
            )?
            .is_some_and(|latest_id| latest_id == id))
        }
        DekiChatAccessScope::Mode { modes } => {
            Ok(normalized_mode_set(modes.clone()).contains(&chat_mode(chat)))
        }
    }
}

fn latest_character_chat_id(
    state: &AppState,
    chats: &[Value],
    character_id: Option<&str>,
    character_name: Option<&str>,
) -> AppResult<Option<String>> {
    let character_ids = character_scope_ids(state, character_id, character_name)?;
    let character_name = normalized_string(character_name);
    let mut matches = chats
        .iter()
        .filter(|chat| {
            chat_matches_character_scope(chat, &character_ids, character_name.as_deref())
        })
        .collect::<Vec<_>>();
    matches.sort_by(|left, right| {
        sort_time(right)
            .cmp(&sort_time(left))
            .then_with(|| sort_string(left.get("title")).cmp(&sort_string(right.get("title"))))
            .then_with(|| {
                left.get("id")
                    .and_then(Value::as_str)
                    .cmp(&right.get("id").and_then(Value::as_str))
            })
    });
    Ok(matches.first().and_then(|chat| string_field(chat, "id")))
}

fn grant_expired(grant: &DekiChatAccessGrant, now: &str) -> bool {
    grant
        .expires_at
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .is_some_and(|expires_at| expires_at <= now)
}

fn character_scope_ids(
    state: &AppState,
    character_id: Option<&str>,
    character_name: Option<&str>,
) -> AppResult<HashSet<String>> {
    let mut ids = HashSet::new();
    if let Some(character_id) = normalized_string(character_id) {
        ids.insert(character_id);
    }
    let Some(character_name) = normalized_key(character_name) else {
        return Ok(ids);
    };
    for row in state.storage.list("characters")? {
        let Some(id) = string_field(&row, "id") else {
            continue;
        };
        let row_name = string_field(&row, "name")
            .or_else(|| row.get("data").and_then(|data| string_field(data, "name")));
        let id_matches = normalized_key(Some(&id)).is_some_and(|value| value == character_name);
        let name_matches = row_name
            .as_deref()
            .and_then(|name| normalized_key(Some(name)))
            .is_some_and(|value| value == character_name);
        if id_matches || name_matches {
            ids.insert(id);
        }
    }
    Ok(ids)
}

fn chat_matches_character_scope(
    chat: &Value,
    character_ids: &HashSet<String>,
    character_name: Option<&str>,
) -> bool {
    let chat_character_ids = chat_character_ids(chat);
    if !character_ids.is_empty()
        && chat_character_ids
            .iter()
            .any(|character_id| character_ids.contains(character_id))
    {
        return true;
    }
    let Some(character_name) = normalized_key(character_name) else {
        return false;
    };
    let guide_name = (chat_mode(chat) == "trance")
        .then(|| {
            trance_state_object(chat).and_then(|trance| {
                trance
                    .get("guideName")
                    .and_then(Value::as_str)
                    .and_then(|value| normalized_string(Some(value)))
            })
        })
        .flatten();
    [
        string_field(chat, "name"),
        string_field(chat, "title"),
        guide_name,
    ]
    .into_iter()
    .flatten()
    .any(|value| normalized_key(Some(&value)).is_some_and(|value| value == character_name))
}

fn overview_item(
    state: &AppState,
    chat: &Value,
    character_names: &HashMap<String, String>,
) -> AppResult<Value> {
    let id = string_field(chat, "id").unwrap_or_default();
    let character_ids = chat_character_ids(chat);
    let participants = character_ids
        .iter()
        .filter_map(|id| {
            character_names
                .get(id)
                .cloned()
                .or_else(|| Some(id.clone()))
        })
        .take(8)
        .collect::<Vec<_>>();
    let stored_count = state.storage.count_messages_for_chat(&id)?;
    let message_count = if stored_count == 0 && chat_mode(chat) == "trance" {
        trance_script_entries(chat).len()
    } else {
        stored_count
    };
    Ok(json!({
        "id": id,
        "mode": chat_mode(chat),
        "title": chat_title(chat, &id),
        "characterIds": character_ids,
        "participantHints": participants,
        "createdAt": string_field(chat, "createdAt"),
        "updatedAt": string_field(chat, "updatedAt"),
        "messageCount": message_count,
    }))
}

fn parse_json_object(value: Option<&Value>) -> Option<Map<String, Value>> {
    match value? {
        Value::Object(map) => Some(map.clone()),
        Value::String(raw) => serde_json::from_str::<Value>(raw)
            .ok()
            .and_then(|parsed| parsed.as_object().cloned()),
        _ => None,
    }
}

fn trance_state_object(chat: &Value) -> Option<Map<String, Value>> {
    let metadata = parse_json_object(chat.get("metadata"))?;
    parse_json_object(metadata.get("trance"))
}

fn trance_raw_beats_or_lines(script: &Map<String, Value>) -> Vec<(String, Option<String>)> {
    let mut entries = Vec::new();
    if let Some(beats) = script.get("beats").and_then(Value::as_array) {
        for beat in beats {
            if let Some(text) = beat
                .get("text")
                .and_then(Value::as_str)
                .and_then(|value| normalized_string(Some(value)))
            {
                let phase = beat
                    .get("phase")
                    .and_then(Value::as_str)
                    .and_then(|value| normalized_string(Some(value)));
                entries.push((text, phase));
            }
        }
    }
    if entries.is_empty() {
        if let Some(lines) = script.get("lines").and_then(Value::as_array) {
            for line in lines {
                if let Some(text) = line
                    .get("text")
                    .and_then(Value::as_str)
                    .and_then(|value| normalized_string(Some(value)))
                {
                    let phase = line
                        .get("phase")
                        .and_then(Value::as_str)
                        .and_then(|value| normalized_string(Some(value)));
                    entries.push((text, phase));
                }
            }
        }
    }
    entries
}

fn trance_script_timestamp(chat: &Value, trance: &Map<String, Value>) -> String {
    if let Some(updated_at) = string_field(chat, "updatedAt") {
        return updated_at;
    }
    if let Some(chapters) = trance.get("chapters").and_then(Value::as_array) {
        for chapter in chapters.iter().rev() {
            if let Some(script) = parse_json_object(chapter.get("script")) {
                if let Some(created_at) = script
                    .get("createdAt")
                    .and_then(Value::as_str)
                    .and_then(|value| normalized_string(Some(value)))
                {
                    return created_at;
                }
            }
        }
    }
    if let Some(script) = parse_json_object(trance.get("script")) {
        if let Some(created_at) = script
            .get("createdAt")
            .and_then(Value::as_str)
            .and_then(|value| normalized_string(Some(value)))
        {
            return created_at;
        }
    }
    string_field(chat, "createdAt").unwrap_or_default()
}

fn trance_script_entries(chat: &Value) -> Vec<Value> {
    let Some(trance) = trance_state_object(chat) else {
        return Vec::new();
    };
    let chat_id = string_field(chat, "id").unwrap_or_default();
    let primary_character_id = chat
        .get("characterIds")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .find_map(|id| normalized_string(Some(id)));
    let timestamp = trance_script_timestamp(chat, &trance);
    let mut rows = Vec::new();

    let push_row = |rows: &mut Vec<Value>,
                    text: String,
                    phase: Option<String>,
                    chapter_number: Option<u64>,
                    chapter_title: Option<&str>| {
        let mut item = Map::new();
        item.insert(
            "id".to_string(),
            json!(format!("trance-beat-{:04}", rows.len() + 1)),
        );
        item.insert("chatId".to_string(), json!(chat_id));
        item.insert("role".to_string(), json!("assistant"));
        if let Some(character_id) = primary_character_id.as_ref() {
            item.insert("characterId".to_string(), json!(character_id));
        }
        item.insert("content".to_string(), json!(text));
        if let Some(phase) = phase {
            item.insert("phase".to_string(), json!(phase));
        }
        if let Some(number) = chapter_number {
            item.insert("chapterNumber".to_string(), json!(number));
        }
        if let Some(title) = chapter_title.filter(|value| !value.is_empty()) {
            item.insert("chapterTitle".to_string(), json!(title));
        }
        if !timestamp.is_empty() {
            item.insert("createdAt".to_string(), json!(timestamp));
        }
        rows.push(Value::Object(item));
    };

    if let Some(chapters) = trance.get("chapters").and_then(Value::as_array) {
        let valid_chapters = chapters
            .iter()
            .filter_map(|chapter| parse_json_object(Some(chapter)))
            .collect::<Vec<_>>();
        if !valid_chapters.is_empty() {
            let multi_chapter = valid_chapters.len() > 1;
            for (index, chapter) in valid_chapters.iter().enumerate() {
                let Some(script) = parse_json_object(chapter.get("script")) else {
                    continue;
                };
                let number = chapter
                    .get("number")
                    .and_then(Value::as_u64)
                    .filter(|value| *value > 0)
                    .unwrap_or((index + 1) as u64);
                let title = chapter
                    .get("title")
                    .and_then(Value::as_str)
                    .and_then(|value| normalized_string(Some(value)));
                for (text, phase) in trance_raw_beats_or_lines(&script) {
                    push_row(
                        &mut rows,
                        text,
                        phase,
                        multi_chapter.then_some(number),
                        multi_chapter.then_some(title.as_deref()).flatten(),
                    );
                }
            }
            if !rows.is_empty() {
                return rows;
            }
        }
    }

    if let Some(script) = parse_json_object(trance.get("script")) {
        for (text, phase) in trance_raw_beats_or_lines(&script) {
            push_row(&mut rows, text, phase, None, None);
        }
    }
    rows
}

fn trance_script_request_summary(chat: &Value, total_beats: usize) -> Option<Value> {
    let trance = trance_state_object(chat)?;
    let request = parse_json_object(trance.get("request")).unwrap_or_default();
    let chapter_count = trance
        .get("chapters")
        .and_then(Value::as_array)
        .map(|chapters| {
            chapters
                .iter()
                .filter(|chapter| parse_json_object(chapter.get("script")).is_some())
                .count()
        })
        .filter(|count| *count > 0)
        .unwrap_or(if total_beats > 0 { 1 } else { 0 });
    let mut summary = Map::new();
    for field in ["style", "type", "ending", "idea", "basis"] {
        if let Some(value) = request
            .get(field)
            .and_then(Value::as_str)
            .and_then(|raw| normalized_string(Some(raw)))
        {
            summary.insert(field.to_string(), json!(value));
        }
    }
    if let Some(minutes) = request.get("minutes").and_then(Value::as_u64) {
        summary.insert("minutes".to_string(), json!(minutes));
    }
    if let Some(pitch) = parse_json_object(request.get("pitch")) {
        if let Some(title) = pitch
            .get("title")
            .and_then(Value::as_str)
            .and_then(|raw| normalized_string(Some(raw)))
        {
            summary.insert("pitchTitle".to_string(), json!(title));
        }
        if let Some(pitch_summary) = pitch
            .get("summary")
            .and_then(Value::as_str)
            .and_then(|raw| normalized_string(Some(raw)))
        {
            summary.insert("pitchSummary".to_string(), json!(pitch_summary));
        }
    }
    if let Some(guide_name) = trance
        .get("guideName")
        .and_then(Value::as_str)
        .and_then(|raw| normalized_string(Some(raw)))
    {
        summary.insert("guideName".to_string(), json!(guide_name));
    }
    summary.insert("chapterCount".to_string(), json!(chapter_count));
    summary.insert("totalBeats".to_string(), json!(total_beats));
    (!summary.is_empty()).then_some(Value::Object(summary))
}

fn project_message(message: Value) -> Value {
    let mut item = Map::new();
    copy_field(&message, &mut item, "id");
    copy_field(&message, &mut item, "chatId");
    copy_field(&message, &mut item, "role");
    copy_field(&message, &mut item, "characterId");
    copy_field(&message, &mut item, "content");
    copy_field(&message, &mut item, "createdAt");
    copy_field(&message, &mut item, "updatedAt");
    Value::Object(item)
}

fn copy_field(source: &Value, target: &mut Map<String, Value>, field: &str) {
    if let Some(value) = source.get(field) {
        target.insert(field.to_string(), value.clone());
    }
}

fn character_names(state: &AppState) -> AppResult<HashMap<String, String>> {
    let mut names = HashMap::new();
    for row in state.storage.list("characters")? {
        let Some(id) = string_field(&row, "id") else {
            continue;
        };
        let name = string_field(&row, "name")
            .or_else(|| row.get("data").and_then(|data| string_field(data, "name")))
            .unwrap_or_else(|| id.clone());
        names.insert(id, name);
    }
    Ok(names)
}

fn chat_title(chat: &Value, fallback: &str) -> String {
    string_field(chat, "name")
        .or_else(|| string_field(chat, "title"))
        .unwrap_or_else(|| fallback.to_string())
}

fn chat_mode(chat: &Value) -> String {
    string_field(chat, "mode").unwrap_or_else(|| "conversation".to_string())
}

fn chat_character_ids(chat: &Value) -> HashSet<String> {
    chat.get("characterIds")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter_map(|id| normalized_string(Some(id)))
        .collect()
}

fn normalized_set(values: Vec<String>) -> HashSet<String> {
    values
        .iter()
        .filter_map(|value| normalized_string(Some(value)))
        .collect()
}

fn normalized_mode_set(values: Vec<String>) -> HashSet<String> {
    values
        .iter()
        .filter_map(|value| normalized_string(Some(value)))
        .map(|value| match value.to_ascii_lowercase().as_str() {
            "visual-novel" => "visual_novel".to_string(),
            "fic" | "fics" => "fanfic".to_string(),
            "script" | "scripts" => "trance".to_string(),
            other => other.to_string(),
        })
        .collect()
}

fn normalized_string(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

fn normalized_key(value: Option<&str>) -> Option<String> {
    normalized_string(value).map(|value| value.to_ascii_lowercase())
}

fn string_field(row: &Value, key: &str) -> Option<String> {
    row.get(key)
        .and_then(Value::as_str)
        .and_then(|value| normalized_string(Some(value)))
}

fn sort_string(value: Option<&Value>) -> String {
    value
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_ascii_lowercase()
}

fn sort_time(row: &Value) -> String {
    row.get("updatedAt")
        .or_else(|| row.get("createdAt"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn truncate_prompt_context(value: String) -> String {
    if value.chars().count() <= CHAT_PROMPT_CONTEXT_MAX_CHARS {
        return value;
    }
    let mut truncated = value
        .chars()
        .take(CHAT_PROMPT_CONTEXT_MAX_CHARS)
        .collect::<String>();
    truncated.push_str(
        "\n\n[Approved chat context truncated before prompting to stay within Deki's context budget.]",
    );
    truncated
}

fn bounded_limit(value: Option<usize>, default: usize, max: usize) -> usize {
    value.unwrap_or(default).clamp(1, max)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("de-koi-deki-chat-access-{label}-{nonce}"));
        if path.exists() {
            std::fs::remove_dir_all(&path).expect("stale temp dir should be removable");
        }
        AppState::from_data_dir(path, Vec::new()).expect("test app state should initialize")
    }

    fn seed_chats(state: &AppState) {
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "char-rina",
                    "data": { "name": "Rina" }
                }),
            )
            .expect("seed character");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-rina",
                    "name": "Rina RP",
                    "mode": "roleplay",
                    "characterIds": ["char-rina"],
                    "createdAt": "2026-06-01T10:00:00.000Z",
                    "updatedAt": "2026-06-01T10:02:00.000Z"
                }),
            )
            .expect("seed chat");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-other",
                    "name": "Other",
                    "mode": "conversation",
                    "characterIds": ["char-other"],
                    "createdAt": "2026-06-01T10:00:00.000Z"
                }),
            )
            .expect("seed chat");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-rina",
                    "role": "user",
                    "content": "hello rina",
                    "createdAt": "2026-06-01T10:01:00.000Z",
                    "extra": { "cachedPrompt": [{ "role": "system", "content": "secret prompt" }] }
                }),
            )
            .expect("seed message");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-2",
                    "chatId": "chat-other",
                    "role": "user",
                    "content": "unapproved",
                    "createdAt": "2026-06-01T10:01:00.000Z"
                }),
            )
            .expect("seed message");
    }

    fn character_grant() -> DekiChatAccessGrant {
        DekiChatAccessGrant {
            id: "grant-1".to_string(),
            action_message_id: "message-action".to_string(),
            scope: DekiChatAccessScope::Character {
                character_id: Some("char-rina".to_string()),
                character_name: Some("Rina".to_string()),
            },
            window: DekiChatAccessWindow {
                message_count: Some(5),
            },
            granted_at: "2026-06-01T10:00:00.000Z".to_string(),
            expires_at: None,
        }
    }

    #[test]
    fn overview_requires_an_approved_grant_and_omits_message_bodies() {
        let state = test_state("overview");
        seed_chats(&state);

        let error = overview(
            &state,
            &[],
            ReadDekiChatsArgs {
                chat_ids: None,
                character_id: None,
                modes: None,
                limit: None,
                offset: None,
            },
        )
        .expect_err("missing grant should reject");
        assert_eq!(error.code, "invalid_input");

        let result = overview(
            &state,
            &[character_grant()],
            ReadDekiChatsArgs {
                chat_ids: None,
                character_id: None,
                modes: None,
                limit: None,
                offset: None,
            },
        )
        .expect("approved overview should read");
        assert_eq!(result["matchingTotal"], json!(1));
        assert_eq!(result["items"][0]["id"], json!("chat-rina"));
        let serialized = serde_json::to_string(&result).expect("serialize overview");
        assert!(!serialized.contains("hello rina"));
        assert!(!serialized.contains("secret prompt"));
    }

    #[test]
    fn message_reads_are_bounded_to_the_approved_chat_scope() {
        let state = test_state("messages");
        seed_chats(&state);
        let grants = vec![character_grant()];

        let result = messages(
            &state,
            &grants,
            ReadDekiChatMessagesArgs {
                chat_id: "chat-rina".to_string(),
                limit: Some(50),
                before: None,
            },
        )
        .expect("approved chat messages should read");
        assert_eq!(result["limit"], json!(5));
        assert_eq!(result["messages"][0]["content"], json!("hello rina"));
        assert!(result["messages"][0].get("extra").is_none());

        let error = messages(
            &state,
            &grants,
            ReadDekiChatMessagesArgs {
                chat_id: "chat-other".to_string(),
                limit: None,
                before: None,
            },
        )
        .expect_err("unapproved chat should reject");
        assert_eq!(error.code, "invalid_input");
    }

    #[test]
    fn exact_chat_authorization_is_reusable_for_scoped_private_data() {
        let state = test_state("exact-chat-authorization");
        seed_chats(&state);
        let grants = vec![character_grant()];

        assert_eq!(
            ensure_chat_allowed(&state, &grants, "  chat-rina  ")
                .expect("covered chat should authorize"),
            "chat-rina"
        );
        assert!(ensure_chat_allowed(&state, &grants, "chat-other").is_err());
        assert!(ensure_chat_allowed(&state, &[], "chat-rina").is_err());
    }

    #[test]
    fn prompt_context_injects_only_approved_bounded_message_content() {
        let state = test_state("prompt-context");
        seed_chats(&state);

        let context = prompt_context(&state, &[character_grant()])
            .expect("approved prompt context should build");

        assert!(context.contains("Server-injected approved chat context"));
        assert!(context.contains("chat-rina"));
        assert!(context.contains("hello rina"));
        assert!(!context.contains("unapproved"));
        assert!(!context.contains("secret prompt"));
    }

    #[test]
    fn character_name_only_grants_resolve_matching_character_chats() {
        let state = test_state("name-only");
        seed_chats(&state);
        let grants = vec![DekiChatAccessGrant {
            id: "grant-name".to_string(),
            action_message_id: "message-action".to_string(),
            scope: DekiChatAccessScope::Character {
                character_id: None,
                character_name: Some("rina".to_string()),
            },
            window: DekiChatAccessWindow {
                message_count: Some(5),
            },
            granted_at: "2026-06-01T10:00:00.000Z".to_string(),
            expires_at: None,
        }];

        let result = overview(
            &state,
            &grants,
            ReadDekiChatsArgs {
                chat_ids: None,
                character_id: None,
                modes: None,
                limit: None,
                offset: None,
            },
        )
        .expect("name-only character grant should read matching chats");

        assert_eq!(result["matchingTotal"], json!(1));
        assert_eq!(result["items"][0]["id"], json!("chat-rina"));
    }

    #[test]
    fn latest_character_grants_only_resolve_the_newest_matching_chat() {
        let state = test_state("latest-character");
        seed_chats(&state);
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-rina-new",
                    "name": "Rina RP newer",
                    "mode": "roleplay",
                    "characterIds": ["char-rina"],
                    "createdAt": "2026-06-02T10:00:00.000Z",
                    "updatedAt": "2026-06-02T10:02:00.000Z"
                }),
            )
            .expect("seed newer chat");
        let grants = vec![DekiChatAccessGrant {
            id: "grant-latest".to_string(),
            action_message_id: "message-action".to_string(),
            scope: DekiChatAccessScope::LatestCharacter {
                character_id: Some("char-rina".to_string()),
                character_name: Some("Rina".to_string()),
            },
            window: DekiChatAccessWindow {
                message_count: None,
            },
            granted_at: "2026-06-01T10:00:00.000Z".to_string(),
            expires_at: None,
        }];

        let result = overview(
            &state,
            &grants,
            ReadDekiChatsArgs {
                chat_ids: None,
                character_id: None,
                modes: None,
                limit: None,
                offset: None,
            },
        )
        .expect("latest character grant should read one matching chat");

        assert_eq!(result["matchingTotal"], json!(1));
        assert_eq!(result["items"][0]["id"], json!("chat-rina-new"));
        assert_eq!(
            window_limit_for_chat(&state, &grants, "chat-rina-new")
                .expect("window limit should resolve"),
            CHAT_MESSAGES_MAX_LIMIT
        );
        let error = messages(
            &state,
            &grants,
            ReadDekiChatMessagesArgs {
                chat_id: "chat-rina".to_string(),
                limit: None,
                before: None,
            },
        )
        .expect_err("older matching chat should not be covered by latest-character grant");
        assert_eq!(error.code, "invalid_input");
    }

    #[test]
    fn trance_mode_grants_project_beats_chapters_legacy_lines_and_respect_window_bounds() {
        let state = test_state("trance-access");
        seed_chats(&state);
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "script-beats",
                    "name": "Rina - Script",
                    "mode": "trance",
                    "characterIds": ["char-rina"],
                    "createdAt": "2026-06-03T10:00:00.000Z",
                    "updatedAt": "2026-06-03T10:05:00.000Z",
                    "metadata": {
                        "trance": {
                            "version": 1,
                            "request": {
                                "style": "scene",
                                "type": "kinky",
                                "ending": "wrap",
                                "minutes": 20,
                                "idea": "backstage mirror",
                                "pitch": { "title": "Backstage", "summary": "Quiet tension." }
                            },
                            "script": {
                                "beats": [
                                    { "text": "Beat one outside window." },
                                    { "text": "Beat two inside window." },
                                    { "text": "Beat three inside window." },
                                    { "text": "Beat four ending line." }
                                ],
                                "lines": [],
                                "exits": { "gentle": [], "calm": [] },
                                "connectionId": "secret-conn-id",
                                "createdAt": "2026-06-03T10:05:00.000Z"
                            },
                            "runs": []
                        }
                    }
                }),
            )
            .expect("seed beat script");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "script-chapters",
                    "name": "Multi-Part Script",
                    "mode": "trance",
                    "characterIds": ["char-rina"],
                    "createdAt": "2026-06-02T10:00:00.000Z",
                    "updatedAt": "2026-06-02T10:05:00.000Z",
                    "metadata": {
                        "trance": {
                            "version": 1,
                            "request": { "style": "scene", "type": "gentle", "ending": "wrap", "minutes": 10, "idea": "rain" },
                            "script": { "beats": [{ "text": "Chapter 1 beat." }], "lines": [], "exits": { "gentle": [], "calm": [] }, "createdAt": "2026-06-02T10:01:00.000Z" },
                            "chapters": [
                                {
                                    "id": "ch-1",
                                    "number": 1,
                                    "title": "Arrival",
                                    "script": { "beats": [{ "text": "Chapter 1 beat." }], "lines": [], "exits": { "gentle": [], "calm": [] }, "createdAt": "2026-06-02T10:01:00.000Z" }
                                },
                                {
                                    "id": "ch-2",
                                    "number": 2,
                                    "title": "After",
                                    "script": { "beats": [{ "text": "Chapter 2 beat." }], "lines": [], "exits": { "gentle": [], "calm": [] }, "createdAt": "2026-06-02T10:05:00.000Z" }
                                }
                            ],
                            "runs": []
                        }
                    }
                }),
            )
            .expect("seed multi-chapter script");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "script-legacy",
                    "name": "Legacy Script",
                    "mode": "trance",
                    "characterIds": ["char-rina"],
                    "createdAt": "2026-06-01T09:00:00.000Z",
                    "updatedAt": "2026-06-01T09:05:00.000Z",
                    "metadata": {
                        "trance": {
                            "version": 1,
                            "request": { "style": "trance", "type": "gentle", "ending": "wake", "minutes": 10 },
                            "script": {
                                "lines": [
                                    { "phase": "induction", "text": "Legacy line one." },
                                    { "phase": "deepener", "text": "Legacy line two." }
                                ],
                                "exits": { "gentle": ["Up."], "calm": ["Safe."] },
                                "createdAt": "2026-06-01T09:05:00.000Z"
                            },
                            "runs": []
                        }
                    }
                }),
            )
            .expect("seed legacy script");

        let grants = vec![DekiChatAccessGrant {
            id: "grant-trance".to_string(),
            action_message_id: "message-action".to_string(),
            scope: DekiChatAccessScope::Mode {
                modes: vec!["trance".to_string()],
            },
            window: DekiChatAccessWindow {
                message_count: Some(3),
            },
            granted_at: "2026-06-03T11:00:00.000Z".to_string(),
            expires_at: None,
        }];

        let listed = overview(
            &state,
            &grants,
            ReadDekiChatsArgs {
                chat_ids: None,
                character_id: None,
                modes: Some(vec!["scripts".to_string()]),
                limit: None,
                offset: None,
            },
        )
        .expect("trance mode overview should list scripts");
        assert_eq!(listed["matchingTotal"], json!(3));
        assert_eq!(listed["items"][0]["id"], json!("script-beats"));
        assert_eq!(listed["items"][0]["messageCount"], json!(4));
        assert_eq!(listed["items"][1]["id"], json!("script-chapters"));
        assert_eq!(listed["items"][1]["messageCount"], json!(2));
        assert_eq!(listed["items"][2]["id"], json!("script-legacy"));
        assert_eq!(listed["items"][2]["messageCount"], json!(2));
        let overview_json = serde_json::to_string(&listed).expect("serialize overview");
        assert!(!overview_json.contains("Beat four ending line."));
        assert!(!overview_json.contains("secret-conn-id"));

        let page = messages(
            &state,
            &grants,
            ReadDekiChatMessagesArgs {
                chat_id: "script-beats".to_string(),
                limit: Some(2),
                before: None,
            },
        )
        .expect("trance beats should project");
        assert_eq!(page["pageCount"], json!(2));
        assert_eq!(page["hasMore"], json!(true));
        assert_eq!(page["messages"][0]["id"], json!("trance-beat-0003"));
        assert_eq!(
            page["messages"][1]["content"],
            json!("Beat four ending line.")
        );
        assert_eq!(page["scriptRequest"]["pitchTitle"], json!("Backstage"));
        assert_eq!(page["scriptRequest"]["totalBeats"], json!(4));
        assert!(page["scriptRequest"].get("connectionId").is_none());

        let earlier = messages(
            &state,
            &grants,
            ReadDekiChatMessagesArgs {
                chat_id: "script-beats".to_string(),
                limit: Some(2),
                before: Some("2026-06-03T10:05:00.000Z|trance-beat-0003".to_string()),
            },
        )
        .expect("trance cursor pagination should stay within grant window");
        assert_eq!(earlier["pageCount"], json!(1));
        assert_eq!(earlier["hasMore"], json!(false));
        assert_eq!(earlier["messages"][0]["id"], json!("trance-beat-0002"));

        let chapters_page = messages(
            &state,
            &grants,
            ReadDekiChatMessagesArgs {
                chat_id: "script-chapters".to_string(),
                limit: None,
                before: None,
            },
        )
        .expect("multi-chapter script should project");
        assert_eq!(chapters_page["scriptRequest"]["chapterCount"], json!(2));
        assert_eq!(chapters_page["messages"][0]["chapterNumber"], json!(1));
        assert_eq!(
            chapters_page["messages"][0]["chapterTitle"],
            json!("Arrival")
        );
        assert_eq!(chapters_page["messages"][1]["chapterNumber"], json!(2));
        assert_eq!(
            chapters_page["messages"][1]["content"],
            json!("Chapter 2 beat.")
        );

        let legacy_page = messages(
            &state,
            &grants,
            ReadDekiChatMessagesArgs {
                chat_id: "script-legacy".to_string(),
                limit: None,
                before: None,
            },
        )
        .expect("legacy line script should project");
        assert_eq!(legacy_page["messages"][0]["phase"], json!("induction"));
        assert_eq!(
            legacy_page["messages"][1]["content"],
            json!("Legacy line two.")
        );

        let context = prompt_context(&state, &grants).expect("trance prompt context should build");
        assert!(context.contains("Beat four ending line."));
        assert!(context.contains("Chapter 2 beat."));
        assert!(context.contains("Legacy line two."));
        assert!(!context.contains("Beat one outside window."));
        assert!(!context.contains("hello rina"));
        assert!(!context.contains("secret-conn-id"));
    }
}
