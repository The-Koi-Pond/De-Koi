use super::message_swipes;
use super::shared::{json_object_value, non_negative_i64_value, swipe_index_value};
use crate::state::AppState;
use chrono::{DateTime, Utc};
use marinara_core::{ensure_object, AppError, AppResult};
use serde_json::{json, Map, Value};
use std::cmp::Ordering;
use std::collections::HashSet;

const SNAPSHOT_COLLECTION: &str = "game-state-snapshots";
const TRACKER_KIND: &str = "tracker";
const TRACKER_TEXT_FIELDS: [&str; 5] = ["date", "time", "location", "weather", "temperature"];
const MAX_COERCE_DEPTH: usize = 6;
const PRIORITY_TEXT_KEYS: [&str; 16] = [
    "name",
    "label",
    "title",
    "value",
    "text",
    "description",
    "summary",
    "current",
    "location",
    "weather",
    "temperature",
    "date",
    "time",
    "timeOfDay",
    "condition",
    "type",
];

fn required_trimmed_chat_id(chat_id: &str) -> AppResult<&str> {
    let trimmed = chat_id.trim();
    if trimmed.is_empty() {
        return Err(AppError::invalid_input("chatId is required"));
    }
    Ok(trimmed)
}

fn trimmed_non_empty_str(value: Option<&Value>) -> Option<&str> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn is_tracker_snapshot(row: &Value) -> bool {
    row.get("kind").and_then(Value::as_str).map(str::trim) == Some(TRACKER_KIND)
}

fn is_bootstrap_tracker_snapshot(value: &Value) -> bool {
    let Some(object) = value.as_object() else {
        return false;
    };
    if object.is_empty() {
        return false;
    }
    match object.get("messageId") {
        None | Some(Value::Null) => true,
        Some(Value::String(raw)) => raw.trim().is_empty(),
        Some(_) => false,
    }
}

fn parse_timestamp_millis(value: Option<&Value>) -> Option<i64> {
    let raw = trimmed_non_empty_str(value)?;
    DateTime::parse_from_rfc3339(raw)
        .ok()
        .map(|timestamp| timestamp.timestamp_millis())
}

fn normalized_rfc3339(value: Option<&Value>) -> Option<String> {
    let raw = trimmed_non_empty_str(value)?;
    DateTime::parse_from_rfc3339(raw)
        .ok()
        .map(|timestamp| timestamp.with_timezone(&Utc).to_rfc3339())
}

fn timestamp_millis(row: &Value) -> i64 {
    parse_timestamp_millis(row.get("createdAt"))
        .or_else(|| parse_timestamp_millis(row.get("updatedAt")))
        .unwrap_or(0)
}

fn compare_snapshots_newest_first(a: &Value, b: &Value) -> Ordering {
    timestamp_millis(b).cmp(&timestamp_millis(a)).then_with(|| {
        trimmed_non_empty_str(b.get("id"))
            .unwrap_or("")
            .cmp(trimmed_non_empty_str(a.get("id")).unwrap_or(""))
    })
}

fn bool_value(value: Option<&Value>) -> bool {
    match value {
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number.as_i64().is_some_and(|n| n != 0),
        Some(Value::String(raw)) => {
            matches!(raw.trim().to_ascii_lowercase().as_str(), "true" | "1")
        }
        _ => false,
    }
}

fn is_committed_snapshot(row: &Value) -> bool {
    let value = row.get("committed");
    if bool_value(value) {
        return true;
    }
    value
        .and_then(Value::as_str)
        .is_some_and(|raw| matches!(raw.trim().to_ascii_lowercase().as_str(), "yes" | "on"))
}

fn tracker_selection_target(row: &Value) -> Option<(String, i64)> {
    let object = row.as_object()?;
    let message_id = match object.get("messageId") {
        Some(Value::String(raw)) => raw.trim().to_string(),
        Some(Value::Null) | None => String::new(),
        Some(_) => return None,
    };
    let swipe_index = non_negative_i64_value(object.get("swipeIndex")).unwrap_or(0);
    Some((message_id, swipe_index))
}

fn list_tracker_snapshots_for_chat(state: &AppState, chat_id: &str) -> AppResult<Vec<Value>> {
    let chat_id = required_trimmed_chat_id(chat_id)?;
    let mut filters = Map::new();
    filters.insert("chatId".to_string(), Value::String(chat_id.to_string()));
    filters.insert("kind".to_string(), Value::String(TRACKER_KIND.to_string()));
    state.storage.list_where(SNAPSHOT_COLLECTION, &filters)
}

fn list_tracker_snapshots_for_message(
    state: &AppState,
    chat_id: &str,
    message_id: &str,
) -> AppResult<Vec<Value>> {
    let chat_id = required_trimmed_chat_id(chat_id)?;
    let message_id = message_id.trim();
    if message_id.is_empty() {
        return Ok(list_tracker_snapshots_for_chat(state, chat_id)?
            .into_iter()
            .filter(is_bootstrap_tracker_snapshot)
            .collect());
    }
    let mut filters = Map::new();
    filters.insert("chatId".to_string(), Value::String(chat_id.to_string()));
    filters.insert("kind".to_string(), Value::String(TRACKER_KIND.to_string()));
    filters.insert(
        "messageId".to_string(),
        Value::String(message_id.to_string()),
    );
    state.storage.list_where(SNAPSHOT_COLLECTION, &filters)
}

fn json_array_value(value: Option<&Value>) -> Option<Value> {
    match value? {
        Value::Array(_) => value.cloned(),
        Value::String(raw) => serde_json::from_str::<Value>(raw)
            .ok()
            .filter(Value::is_array),
        _ => None,
    }
}

fn parse_swipe_index(value: Option<&Value>) -> AppResult<i64> {
    match value {
        None | Some(Value::Null) => Ok(0),
        Some(Value::Number(number)) => {
            if let Some(index) = number.as_i64() {
                Ok(index.max(0))
            } else if let Some(index) = number.as_u64() {
                i64::try_from(index)
                    .map(|value| value.max(0))
                    .map_err(|_| AppError::invalid_input("swipeIndex is out of range"))
            } else {
                Err(AppError::invalid_input("swipeIndex must be an integer"))
            }
        }
        Some(Value::String(raw)) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Err(AppError::invalid_input("swipeIndex must be an integer"));
            }
            trimmed
                .parse::<i64>()
                .map(|index| index.max(0))
                .map_err(|_| AppError::invalid_input("swipeIndex must be an integer"))
        }
        Some(_) => Err(AppError::invalid_input("swipeIndex must be an integer")),
    }
}

fn coerce_text_value(value: Option<&Value>, depth: usize) -> Option<String> {
    if depth >= MAX_COERCE_DEPTH {
        return None;
    }
    match value? {
        Value::String(raw) => {
            let trimmed = raw.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        }
        Value::Number(number) => Some(number.to_string()),
        Value::Array(items) => {
            let parts = items
                .iter()
                .filter_map(|item| coerce_text_value(Some(item), depth + 1))
                .collect::<Vec<_>>();
            (!parts.is_empty()).then(|| parts.join(", "))
        }
        Value::Object(map) => {
            for key in PRIORITY_TEXT_KEYS {
                if let Some(text) = coerce_text_value(map.get(key), depth + 1) {
                    return Some(text);
                }
            }
            let mut entries = Vec::new();
            for (key, item) in map {
                if !matches!(item, Value::String(_) | Value::Number(_)) {
                    continue;
                }
                if let Some(text) = coerce_text_value(Some(item), depth + 1) {
                    let trimmed_key = key.trim();
                    if !trimmed_key.is_empty() {
                        entries.push(format!("{trimmed_key}: {text}"));
                    }
                }
            }
            match entries.len() {
                1 => entries.into_iter().next(),
                2..=3 => Some(entries.join(", ")),
                _ => None,
            }
        }
        Value::Null | Value::Bool(_) => None,
    }
}

pub(crate) fn row_matches_tracker_chat(row: &Value, chat_id: &str) -> bool {
    let chat_id = chat_id.trim();
    !chat_id.is_empty()
        && is_tracker_snapshot(row)
        && trimmed_non_empty_str(row.get("chatId")) == Some(chat_id)
}

pub(crate) fn row_matches_tracker_message(row: &Value, chat_id: &str, message_id: &str) -> bool {
    let message_id = message_id.trim();
    row_matches_tracker_chat(row, chat_id)
        && row
            .get("messageId")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or_default()
            == message_id
}

pub(crate) fn latest_tracker_snapshot(state: &AppState, chat_id: &str) -> AppResult<Option<Value>> {
    let mut rows = list_tracker_snapshots_for_chat(state, chat_id)?;
    rows.sort_by(compare_snapshots_newest_first);
    Ok(rows.into_iter().next())
}

pub(crate) fn select_tracker_snapshot_from_rows(
    rows: &[Value],
    chat_id: &str,
    query: &Value,
) -> Option<Value> {
    let chat_id = chat_id.trim();
    if chat_id.is_empty() {
        return None;
    }

    let mut candidates = rows
        .iter()
        .filter(|row| row_matches_tracker_chat(row, chat_id))
        .filter_map(|row| tracker_selection_target(row).map(|target| (row, target)))
        .collect::<Vec<_>>();
    candidates.sort_by(|a, b| compare_snapshots_newest_first(a.0, b.0));

    let prefer_latest_visible = bool_value(query.get("preferLatestVisible"));
    let visible_anchor = query
        .get("visibleAnchor")
        .and_then(tracker_selection_target);
    let fallback_targets = query
        .get("fallbackTargets")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(tracker_selection_target)
                .collect::<HashSet<_>>()
        })
        .unwrap_or_default();
    let exclude_message_id = query
        .get("excludeMessageId")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");

    if prefer_latest_visible {
        if let Some(anchor) = visible_anchor.filter(|(message_id, _)| !message_id.is_empty()) {
            if let Some((row, _)) = candidates.iter().find(|(_, target)| target == &anchor) {
                return Some((*row).clone());
            }
        }
    }

    let eligible = candidates
        .into_iter()
        .filter(|(_, target)| {
            if !fallback_targets.is_empty() {
                fallback_targets.contains(target)
            } else {
                exclude_message_id.is_empty() || target.0 != exclude_message_id
            }
        })
        .map(|(row, _)| row)
        .collect::<Vec<_>>();

    eligible
        .iter()
        .find(|row| is_committed_snapshot(row))
        .or_else(|| eligible.first())
        .map(|row| (*row).clone())
}

pub(crate) fn select_tracker_snapshot(
    state: &AppState,
    chat_id: &str,
    query: &Value,
) -> AppResult<Option<Value>> {
    let chat_id = required_trimmed_chat_id(chat_id)?;
    let rows = list_tracker_snapshots_for_chat(state, chat_id)?;
    Ok(select_tracker_snapshot_from_rows(&rows, chat_id, query))
}

pub(crate) fn bootstrap_tracker_snapshot(
    state: &AppState,
    chat_id: &str,
) -> AppResult<Option<Value>> {
    let mut rows = list_tracker_snapshots_for_chat(state, chat_id)?;
    rows.sort_by(compare_snapshots_newest_first);
    Ok(rows.into_iter().find(is_bootstrap_tracker_snapshot))
}

pub(crate) fn tracker_snapshot_for_target(
    state: &AppState,
    chat_id: &str,
    message_id: &str,
    swipe_index: i64,
) -> AppResult<Option<Value>> {
    let swipe_index = swipe_index.max(0);
    let mut rows = list_tracker_snapshots_for_message(state, chat_id, message_id)?
        .into_iter()
        .filter(|row| non_negative_i64_value(row.get("swipeIndex")) == Some(swipe_index))
        .collect::<Vec<_>>();
    rows.sort_by(compare_snapshots_newest_first);
    Ok(rows.into_iter().next())
}

pub(crate) fn copy_tracker_snapshots_for_message(
    state: &AppState,
    source_chat_id: &str,
    target_chat_id: &str,
    source_message_id: &str,
    target_message_id: &str,
) -> AppResult<Vec<Value>> {
    let source_chat_id = required_trimmed_chat_id(source_chat_id)?;
    let target_chat_id = required_trimmed_chat_id(target_chat_id)?;
    let source_message_id = source_message_id.trim();
    if source_message_id.is_empty() {
        return Err(AppError::invalid_input("sourceMessageId is required"));
    }
    let target_message_id = target_message_id.trim();
    if target_message_id.is_empty() {
        return Err(AppError::invalid_input("targetMessageId is required"));
    }

    let rows = list_tracker_snapshots_for_message(state, source_chat_id, source_message_id)?;
    let mut copied = Vec::new();
    for row in rows {
        let Some(mut object) = row.as_object().cloned() else {
            continue;
        };
        object.remove("id");
        object.insert(
            "chatId".to_string(),
            Value::String(target_chat_id.to_string()),
        );
        object.insert(
            "messageId".to_string(),
            Value::String(target_message_id.to_string()),
        );
        copied.push(
            state
                .storage
                .create(SNAPSHOT_COLLECTION, Value::Object(object))?,
        );
    }
    Ok(copied)
}

pub(crate) fn copy_bootstrap_tracker_snapshot(
    state: &AppState,
    source_chat_id: &str,
    target_chat_id: &str,
) -> AppResult<Option<Value>> {
    let source_chat_id = required_trimmed_chat_id(source_chat_id)?;
    let target_chat_id = required_trimmed_chat_id(target_chat_id)?;

    let source_snapshot = match bootstrap_tracker_snapshot(state, source_chat_id)? {
        Some(snapshot) => Some(snapshot),
        None => state
            .storage
            .get("chats", source_chat_id)?
            .and_then(|chat| chat.get("gameState").cloned())
            .filter(is_bootstrap_tracker_snapshot),
    };

    let Some(mut object) = source_snapshot
        .and_then(|snapshot| snapshot.as_object().cloned())
        .filter(|object| !object.is_empty())
    else {
        return Ok(None);
    };

    object.remove("id");
    object.insert("kind".to_string(), Value::String(TRACKER_KIND.to_string()));
    object.insert(
        "chatId".to_string(),
        Value::String(target_chat_id.to_string()),
    );
    object.insert("messageId".to_string(), Value::String(String::new()));
    let swipe_index = non_negative_i64_value(object.get("swipeIndex")).unwrap_or(0);
    object.insert("swipeIndex".to_string(), json!(swipe_index));

    let created = state
        .storage
        .create(SNAPSHOT_COLLECTION, Value::Object(object))?;
    Ok(Some(created))
}

pub(crate) fn delete_tracker_snapshots_for_message(
    state: &AppState,
    chat_id: &str,
    message_id: &str,
) -> AppResult<usize> {
    let rows = list_tracker_snapshots_for_message(state, chat_id, message_id)?;
    let mut deleted = 0usize;
    for row in rows {
        if let Some(id) = trimmed_non_empty_str(row.get("id")) {
            if state.storage.delete(SNAPSHOT_COLLECTION, id)? {
                deleted += 1;
            }
        }
    }
    Ok(deleted)
}

pub(crate) fn delete_tracker_snapshots_for_chats(
    state: &AppState,
    chat_ids: &[String],
) -> AppResult<usize> {
    let mut target_chat_ids = HashSet::with_capacity(chat_ids.len());
    for chat_id in chat_ids {
        target_chat_ids.insert(required_trimmed_chat_id(chat_id)?.to_string());
    }
    if target_chat_ids.is_empty() {
        return Ok(0);
    }
    state
        .storage
        .delete_where_matching(SNAPSHOT_COLLECTION, |row| {
            is_tracker_snapshot(row)
                && trimmed_non_empty_str(row.get("chatId"))
                    .is_some_and(|chat_id| target_chat_ids.contains(chat_id))
        })
}

fn visible_tracker_snapshot(state: &AppState, chat_id: &str) -> AppResult<Option<Value>> {
    let chat_id = required_trimmed_chat_id(chat_id)?;
    let mut messages = state.storage.list_messages_for_chat(chat_id)?;
    messages.sort_by(|a, b| {
        let a_time = a.get("createdAt").and_then(Value::as_str).unwrap_or("");
        let b_time = b.get("createdAt").and_then(Value::as_str).unwrap_or("");
        a_time.cmp(b_time)
    });
    message_swipes::materialize_messages(state, &mut messages, true)?;

    for message in messages.iter().rev() {
        if message.get("role").and_then(Value::as_str) != Some("assistant") {
            continue;
        }
        let Some(message_id) = trimmed_non_empty_str(message.get("id")) else {
            continue;
        };
        let swipe_index = swipe_index_value(message);
        if let Some(snapshot) =
            tracker_snapshot_for_target(state, chat_id, message_id, swipe_index)?
        {
            return Ok(Some(snapshot));
        }
    }

    bootstrap_tracker_snapshot(state, chat_id)
}

pub(crate) fn sync_chat_game_state_to_visible_tracker(
    state: &AppState,
    chat_id: &str,
) -> AppResult<Option<Value>> {
    let chat_id = required_trimmed_chat_id(chat_id)?;
    let visible = visible_tracker_snapshot(state, chat_id)?;
    state.storage.patch(
        "chats",
        chat_id,
        json!({ "gameState": visible.clone().unwrap_or(Value::Null) }),
    )?;
    Ok(visible)
}

pub(crate) fn visible_tracker_snapshot_from_rows(
    messages: &[Value],
    snapshots: &[Value],
    chat_id: &str,
) -> Option<Value> {
    let chat_id = chat_id.trim();
    if chat_id.is_empty() {
        return None;
    }

    let mut chat_messages = messages
        .iter()
        .filter(|message| trimmed_non_empty_str(message.get("chatId")) == Some(chat_id))
        .collect::<Vec<_>>();
    chat_messages.sort_by(|a, b| {
        let a_time = a.get("createdAt").and_then(Value::as_str).unwrap_or("");
        let b_time = b.get("createdAt").and_then(Value::as_str).unwrap_or("");
        a_time.cmp(b_time)
    });

    for message in chat_messages.into_iter().rev() {
        if message.get("role").and_then(Value::as_str) != Some("assistant") {
            continue;
        }
        let Some(message_id) = trimmed_non_empty_str(message.get("id")) else {
            continue;
        };
        let swipe_index = swipe_index_value(message);
        if let Some(snapshot) = snapshots
            .iter()
            .filter(|row| {
                row_matches_tracker_message(row, chat_id, message_id)
                    && non_negative_i64_value(row.get("swipeIndex")) == Some(swipe_index)
            })
            .min_by(|a, b| compare_snapshots_newest_first(a, b))
        {
            return Some(snapshot.clone());
        }
    }

    snapshots
        .iter()
        .filter(|row| row_matches_tracker_chat(row, chat_id) && is_bootstrap_tracker_snapshot(row))
        .min_by(|a, b| compare_snapshots_newest_first(a, b))
        .cloned()
}

pub(crate) fn normalize_tracker_snapshot(
    chat_id: &str,
    body: Value,
) -> AppResult<Map<String, Value>> {
    let chat_id = required_trimmed_chat_id(chat_id)?;
    let object = ensure_object(body)?;

    if let Some(incoming_chat_id) = trimmed_non_empty_str(object.get("chatId")) {
        if incoming_chat_id != chat_id {
            return Err(AppError::invalid_input(
                "Tracker snapshot chatId does not match the target chat",
            ));
        }
    }

    let message_id = object
        .get("messageId")
        .and_then(Value::as_str)
        .map(str::trim)
        .ok_or_else(|| AppError::invalid_input("messageId is required"))?
        .to_string();

    let swipe_index = parse_swipe_index(object.get("swipeIndex"))?;

    let mut normalized = Map::new();
    normalized.insert("kind".to_string(), Value::String(TRACKER_KIND.to_string()));
    normalized.insert("chatId".to_string(), Value::String(chat_id.to_string()));
    normalized.insert("messageId".to_string(), Value::String(message_id));
    normalized.insert("swipeIndex".to_string(), json!(swipe_index));

    for field in TRACKER_TEXT_FIELDS {
        let coerced = coerce_text_value(object.get(field), 0)
            .map(Value::String)
            .unwrap_or(Value::Null);
        normalized.insert(field.to_string(), coerced);
    }

    normalized.insert(
        "presentCharacters".to_string(),
        json_array_value(object.get("presentCharacters"))
            .unwrap_or_else(|| Value::Array(Vec::new())),
    );
    normalized.insert(
        "recentEvents".to_string(),
        json_array_value(object.get("recentEvents")).unwrap_or_else(|| Value::Array(Vec::new())),
    );
    normalized.insert(
        "playerStats".to_string(),
        json_object_value(object.get("playerStats")).unwrap_or(Value::Null),
    );
    normalized.insert(
        "personaStats".to_string(),
        json_array_value(object.get("personaStats")).unwrap_or(Value::Null),
    );
    normalized.insert(
        "manualOverrides".to_string(),
        json_object_value(object.get("manualOverrides")).unwrap_or(Value::Null),
    );
    normalized.insert(
        "committed".to_string(),
        Value::Bool(bool_value(object.get("committed"))),
    );

    if let Some(created_at) = normalized_rfc3339(object.get("createdAt")) {
        normalized.insert("createdAt".to_string(), Value::String(created_at));
    }

    Ok(normalized)
}

pub(crate) fn save_tracker_snapshot(
    state: &AppState,
    chat_id: &str,
    body: Value,
) -> AppResult<Value> {
    let chat_id = required_trimmed_chat_id(chat_id)?;
    let mut snapshot = normalize_tracker_snapshot(chat_id, body)?;

    let message_id = snapshot
        .get("messageId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let swipe_index = snapshot
        .get("swipeIndex")
        .and_then(Value::as_i64)
        .unwrap_or(0);

    if !message_id.is_empty() {
        let target_message = state.storage.get("messages", &message_id)?.ok_or_else(|| {
            AppError::invalid_input("Tracker snapshot target message was not found")
        })?;
        if trimmed_non_empty_str(target_message.get("chatId")) != Some(chat_id) {
            return Err(AppError::invalid_input(
                "Tracker snapshot target message does not belong to the target chat",
            ));
        }
    }

    let mut existing = list_tracker_snapshots_for_message(state, chat_id, &message_id)?
        .into_iter()
        .filter(|row| non_negative_i64_value(row.get("swipeIndex")) == Some(swipe_index))
        .collect::<Vec<_>>();
    existing.sort_by(compare_snapshots_newest_first);

    for duplicate in existing.iter().skip(1) {
        if let Some(duplicate_id) = trimmed_non_empty_str(duplicate.get("id")) {
            state.storage.delete(SNAPSHOT_COLLECTION, duplicate_id)?;
        }
    }

    if let Some(primary) = existing.first() {
        if let Some(primary_id) = trimmed_non_empty_str(primary.get("id")) {
            if !snapshot.contains_key("createdAt") {
                if let Some(existing_created_at) = normalized_rfc3339(primary.get("createdAt")) {
                    snapshot.insert("createdAt".to_string(), Value::String(existing_created_at));
                }
            }
            return state.storage.upsert_with_id(
                SNAPSHOT_COLLECTION,
                primary_id,
                Value::Object(snapshot),
            );
        }
    }

    state
        .storage
        .create(SNAPSHOT_COLLECTION, Value::Object(snapshot))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after unix epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("marinara-tracker-snapshots-{label}-{nonce}"));
        if path.exists() {
            std::fs::remove_dir_all(&path).expect("stale temp dir should be removable");
        }
        AppState::from_data_dir(path, Vec::new()).expect("test app state should initialize")
    }

    fn seed_chat_and_message(state: &AppState, chat_id: &str, message_id: &str, created_at: &str) {
        if state.storage.get("chats", chat_id).unwrap().is_none() {
            state
                .storage
                .create("chats", json!({ "id": chat_id, "name": chat_id }))
                .expect("chat should seed");
        }
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": message_id,
                    "chatId": chat_id,
                    "role": "assistant",
                    "content": message_id,
                    "createdAt": created_at
                }),
            )
            .expect("message should seed");
    }

    #[test]
    fn normalize_tracker_snapshot_coerces_text_and_structured_fields() {
        let normalized = normalize_tracker_snapshot(
            " chat-1 ",
            json!({
                "chatId": "chat-1",
                "messageId": " msg-1 ",
                "swipeIndex": "2",
                "date": { "value": "Day 4" },
                "time": 1430,
                "location": ["Old Harbor", { "name": "Pier 3" }],
                "weather": { "sky": "overcast", "wind": 12 },
                "temperature": { "a": 1, "b": 2, "c": 3, "d": 4 },
                "presentCharacters": "[\"Aria\",\"Kael\"]",
                "recentEvents": "[\"Arrived at pier\"]",
                "playerStats": "{\"hp\":10}",
                "personaStats": "[{\"name\":\"Focus\",\"value\":8}]",
                "manualOverrides": "{\"location\":\"Pier 3\"}",
                "committed": "1",
                "createdAt": "2026-04-01T12:30:00Z"
            }),
        )
        .expect("snapshot should normalize");

        assert_eq!(normalized["kind"], json!("tracker"));
        assert_eq!(normalized["chatId"], json!("chat-1"));
        assert_eq!(normalized["messageId"], json!("msg-1"));
        assert_eq!(normalized["swipeIndex"], json!(2));
        assert_eq!(normalized["date"], json!("Day 4"));
        assert_eq!(normalized["time"], json!("1430"));
        assert_eq!(normalized["location"], json!("Old Harbor, Pier 3"));
        assert_eq!(normalized["weather"], json!("sky: overcast, wind: 12"));
        assert_eq!(normalized["temperature"], Value::Null);
        assert_eq!(normalized["presentCharacters"], json!(["Aria", "Kael"]));
        assert_eq!(normalized["recentEvents"], json!(["Arrived at pier"]));
        assert_eq!(normalized["playerStats"], json!({ "hp": 10 }));
        assert_eq!(
            normalized["personaStats"],
            json!([{ "name": "Focus", "value": 8 }])
        );
        assert_eq!(
            normalized["manualOverrides"],
            json!({ "location": "Pier 3" })
        );
        assert_eq!(normalized["committed"], json!(true));
        assert_eq!(normalized["createdAt"], json!("2026-04-01T12:30:00+00:00"));
    }

    #[test]
    fn normalize_tracker_snapshot_rejects_invalid_inputs_and_caps_recursion() {
        assert_eq!(
            normalize_tracker_snapshot("   ", json!({ "messageId": "" }))
                .expect_err("blank chat id should fail")
                .code,
            "invalid_input"
        );
        assert_eq!(
            normalize_tracker_snapshot(
                "chat-1",
                json!({ "chatId": "chat-2", "messageId": "msg-1" })
            )
            .expect_err("mismatched chatId should fail")
            .code,
            "invalid_input"
        );
        assert_eq!(
            normalize_tracker_snapshot("chat-1", json!({}))
                .expect_err("missing messageId should fail")
                .code,
            "invalid_input"
        );
        assert_eq!(
            normalize_tracker_snapshot("chat-1", json!({ "messageId": "", "swipeIndex": 1.5 }))
                .expect_err("float swipeIndex should fail")
                .code,
            "invalid_input"
        );
        assert_eq!(
            normalize_tracker_snapshot("chat-1", json!({ "messageId": "", "swipeIndex": "abc" }))
                .expect_err("non-numeric swipeIndex should fail")
                .code,
            "invalid_input"
        );

        let deeply_nested = json!({
            "messageId": "",
            "swipeIndex": -3,
            "location": { "value": { "value": { "value": { "value": { "value": { "value": "Too deep" } } } } } },
            "createdAt": "not-a-timestamp"
        });
        let normalized = normalize_tracker_snapshot("chat-1", deeply_nested)
            .expect("bootstrap with clamped swipe should normalize");
        assert_eq!(normalized["swipeIndex"], json!(0));
        assert_eq!(normalized["location"], Value::Null);
        assert!(!normalized.contains_key("createdAt"));
        assert_eq!(normalized["presentCharacters"], json!([]));
        assert_eq!(normalized["recentEvents"], json!([]));
        assert_eq!(normalized["playerStats"], Value::Null);
        assert_eq!(normalized["personaStats"], Value::Null);
        assert_eq!(normalized["manualOverrides"], Value::Null);
        assert_eq!(normalized["committed"], json!(false));
    }

    #[test]
    fn save_tracker_snapshot_validates_target_message_and_deduplicates_existing_rows() {
        let state = test_state("save-dedupe");
        seed_chat_and_message(&state, "chat-1", "msg-1", "2026-04-01T10:00:00Z");
        seed_chat_and_message(&state, "chat-2", "msg-2", "2026-04-01T10:00:00Z");

        assert_eq!(
            save_tracker_snapshot(&state, "chat-1", json!({ "messageId": "missing" }))
                .expect_err("missing message should fail")
                .code,
            "invalid_input"
        );
        assert_eq!(
            save_tracker_snapshot(&state, "chat-1", json!({ "messageId": "msg-2" }))
                .expect_err("message in other chat should fail")
                .code,
            "invalid_input"
        );

        state
            .storage
            .create(
                SNAPSHOT_COLLECTION,
                json!({
                    "id": "snap-older",
                    "kind": "tracker",
                    "chatId": "chat-1",
                    "messageId": "msg-1",
                    "swipeIndex": 0,
                    "location": "Old",
                    "createdAt": "2026-04-01T10:01:00Z"
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                SNAPSHOT_COLLECTION,
                json!({
                    "id": "snap-newer",
                    "kind": "tracker",
                    "chatId": "chat-1",
                    "messageId": "msg-1",
                    "swipeIndex": 0,
                    "location": "Newer",
                    "createdAt": "2026-04-01T10:05:00Z"
                }),
            )
            .unwrap();

        let saved = save_tracker_snapshot(
            &state,
            "chat-1",
            json!({
                "messageId": "msg-1",
                "swipeIndex": 0,
                "location": "Updated"
            }),
        )
        .expect("save should upsert newest and prune duplicates");

        assert_eq!(saved["id"], json!("snap-newer"));
        assert_eq!(saved["location"], json!("Updated"));
        assert_eq!(saved["createdAt"], json!("2026-04-01T10:05:00+00:00"));
        assert!(state
            .storage
            .get(SNAPSHOT_COLLECTION, "snap-older")
            .unwrap()
            .is_none());
        assert_eq!(state.storage.list(SNAPSHOT_COLLECTION).unwrap().len(), 1);
    }

    #[test]
    fn select_tracker_snapshot_prefers_visible_anchor_then_committed_fallback() {
        let rows = vec![
            json!({
                "id": "s-1",
                "kind": "tracker",
                "chatId": "chat-1",
                "messageId": "msg-1",
                "swipeIndex": 0,
                "location": "Committed Earlier",
                "committed": "yes",
                "createdAt": "2026-04-01T10:00:00Z"
            }),
            json!({
                "id": "s-2",
                "kind": "tracker",
                "chatId": "chat-1",
                "messageId": "msg-2",
                "swipeIndex": 0,
                "location": "Uncommitted Later",
                "committed": false,
                "createdAt": "2026-04-01T10:05:00Z"
            }),
            json!({
                "id": "s-other-kind",
                "kind": "other",
                "chatId": "chat-1",
                "messageId": "msg-2",
                "swipeIndex": 0,
                "location": "Ignored",
                "committed": true,
                "createdAt": "2026-04-01T10:10:00Z"
            }),
        ];

        let visible = select_tracker_snapshot_from_rows(
            &rows,
            "chat-1",
            &json!({
                "preferLatestVisible": true,
                "visibleAnchor": { "messageId": "msg-2", "swipeIndex": 0 },
                "fallbackTargets": [{ "messageId": "msg-1", "swipeIndex": 0 }]
            }),
        )
        .expect("visible anchor should be returned");
        assert_eq!(visible["id"], json!("s-2"));

        let committed_fallback = select_tracker_snapshot_from_rows(
            &rows,
            "chat-1",
            &json!({
                "preferLatestVisible": false,
                "fallbackTargets": [
                    { "messageId": "msg-2", "swipeIndex": 0 },
                    { "messageId": "msg-1", "swipeIndex": 0 }
                ]
            }),
        )
        .expect("committed fallback should win over newer uncommitted");
        assert_eq!(committed_fallback["id"], json!("s-1"));

        let excluded = select_tracker_snapshot_from_rows(
            &rows,
            "chat-1",
            &json!({ "excludeMessageId": "msg-1" }),
        )
        .expect("uncommitted remaining row should be returned when committed is excluded");
        assert_eq!(excluded["id"], json!("s-2"));
    }

    #[test]
    fn copy_delete_and_sync_tracker_snapshots_work_end_to_end() {
        let state = test_state("copy-delete-sync");
        seed_chat_and_message(&state, "chat-src", "m-1", "2026-04-01T10:00:00Z");
        seed_chat_and_message(&state, "chat-src", "m-2", "2026-04-01T10:05:00Z");
        state
            .storage
            .create("chats", json!({ "id": "chat-dst", "name": "Dst" }))
            .unwrap();
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-inline-boot",
                    "name": "Inline Boot",
                    "gameState": { "location": "Inline Camp", "messageId": "" }
                }),
            )
            .unwrap();

        save_tracker_snapshot(
            &state,
            "chat-src",
            json!({ "messageId": "", "location": "Bootstrap Camp" }),
        )
        .unwrap();
        save_tracker_snapshot(
            &state,
            "chat-src",
            json!({ "messageId": "m-1", "swipeIndex": 0, "location": "Town" }),
        )
        .unwrap();
        save_tracker_snapshot(
            &state,
            "chat-src",
            json!({ "messageId": "m-2", "swipeIndex": 0, "location": "Forest" }),
        )
        .unwrap();

        let synced = sync_chat_game_state_to_visible_tracker(&state, "chat-src")
            .expect("sync should succeed")
            .expect("visible snapshot should exist");
        assert_eq!(synced["location"], json!("Forest"));

        let copied =
            copy_tracker_snapshots_for_message(&state, "chat-src", "chat-dst", "m-1", "m-dst-1")
                .expect("copy should succeed");
        assert_eq!(copied.len(), 1);
        assert_eq!(copied[0]["chatId"], json!("chat-dst"));
        assert_eq!(copied[0]["messageId"], json!("m-dst-1"));

        let copied_boot = copy_bootstrap_tracker_snapshot(&state, "chat-inline-boot", "chat-dst")
            .expect("inline bootstrap fallback copy should succeed")
            .expect("bootstrap snapshot should be created");
        assert_eq!(copied_boot["location"], json!("Inline Camp"));
        assert_eq!(copied_boot["chatId"], json!("chat-dst"));
        assert_eq!(copied_boot["messageId"], json!(""));

        assert_eq!(
            delete_tracker_snapshots_for_message(&state, "chat-src", "m-2")
                .expect("message snapshot delete should succeed"),
            1
        );
        let after_delete = sync_chat_game_state_to_visible_tracker(&state, "chat-src")
            .expect("resync should succeed")
            .expect("previous turn snapshot should now be visible");
        assert_eq!(after_delete["location"], json!("Town"));

        let deleted_chat_rows =
            delete_tracker_snapshots_for_chats(&state, &["chat-src".to_string()])
                .expect("chat snapshot delete should succeed");
        assert_eq!(deleted_chat_rows, 2);
        assert!(latest_tracker_snapshot(&state, "chat-src")
            .unwrap()
            .is_none());
        assert!(latest_tracker_snapshot(&state, "chat-dst")
            .unwrap()
            .is_some());
    }

    #[test]
    fn visible_tracker_snapshot_from_rows_respects_active_swipe_and_bootstrap_fallback() {
        let messages = vec![
            json!({
                "id": "m-1",
                "chatId": "chat-1",
                "role": "assistant",
                "activeSwipeIndex": 1,
                "createdAt": "2026-04-01T10:00:00Z"
            }),
            json!({
                "id": "m-2",
                "chatId": "chat-1",
                "role": "user",
                "createdAt": "2026-04-01T10:05:00Z"
            }),
        ];
        let snapshots = vec![
            json!({
                "id": "boot-1",
                "kind": "tracker",
                "chatId": "chat-1",
                "messageId": "",
                "swipeIndex": 0,
                "location": "Start"
            }),
            json!({
                "id": "s-swipe-0",
                "kind": "tracker",
                "chatId": "chat-1",
                "messageId": "m-1",
                "swipeIndex": 0,
                "location": "Swipe 0"
            }),
            json!({
                "id": "s-swipe-1",
                "kind": "tracker",
                "chatId": "chat-1",
                "messageId": "m-1",
                "swipeIndex": 1,
                "location": "Swipe 1"
            }),
        ];

        let visible = visible_tracker_snapshot_from_rows(&messages, &snapshots, "chat-1")
            .expect("swipe 1 snapshot should match");
        assert_eq!(visible["location"], json!("Swipe 1"));

        let fallback = visible_tracker_snapshot_from_rows(
            &[json!({
                "id": "m-1",
                "chatId": "chat-1",
                "role": "assistant",
                "activeSwipeIndex": 2,
                "createdAt": "2026-04-01T10:00:00Z"
            })],
            &snapshots,
            "chat-1",
        )
        .expect("bootstrap snapshot should be returned when swipe has no snapshot");
        assert_eq!(fallback["location"], json!("Start"));
    }
}
