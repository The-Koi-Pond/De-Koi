use super::assets::{legacy_profile_gallery_asset_for_path, normalize_legacy_profile_asset_paths};
use super::{
    disable_imported_extensions, filter_safe_regex_scripts, normalize_app_settings_for_import,
    normalize_character_data_field, normalize_connections_for_import,
    normalize_prompt_override_rows, reconcile_message_swipe_replacements, redact_imported_agents,
    ProfileImportMode, ProfileImportProgress,
};
use crate::state::AppState;
use crate::storage_commands::{
    character_version_media::{
        normalize_character_version_media, rollback_character_version_media_files,
    },
    character_version_retention::{
        preview_character_version_pruning, prune_character_versions, CharacterVersionPruneReport,
    },
    game_mode_removal, game_state_snapshots, shared,
};
use marinara_core::{new_id, AppError, AppResult};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

const LEGACY_TABLE_MAPPINGS: &[(&str, &str)] = &[
    ("characters", "characters"),
    ("character_groups", "character-groups"),
    ("character_card_versions", "character-versions"),
    ("personas", "personas"),
    ("persona_groups", "persona-groups"),
    ("lorebooks", "lorebooks"),
    ("lorebook_entries", "lorebook-entries"),
    ("lorebook_folders", "lorebook-folders"),
    ("prompt_presets", "prompts"),
    ("prompt_groups", "prompt-groups"),
    ("prompt_sections", "prompt-sections"),
    ("choice_blocks", "prompt-variables"),
    ("prompt_overrides", "prompt-overrides"),
    ("chat_presets", "chat-presets"),
    ("agent_configs", "agents"),
    ("agent_runs", "agent-runs"),
    ("agent_memory", "agent-memory"),
    ("custom_themes", "themes"),
    ("installed_extensions", "extensions"),
    ("api_connections", "connections"),
    ("api_connection_folders", "connection-folders"),
    ("chats", "chats"),
    ("chat_folders", "chat-folders"),
    ("messages", "messages"),
    ("custom_tools", "custom-tools"),
    ("regex_scripts", "regex-scripts"),
    ("app_settings", "app-settings"),
    ("chat_images", "gallery"),
    ("character_images", "character-gallery"),
    ("background_metadata", "background-metadata"),
    ("knowledge_sources", "knowledge-sources"),
    ("game_state_snapshots", "game-state-snapshots"),
];

const LEGACY_AUXILIARY_TABLES: &[&str] = &[
    "lorebook_character_links",
    "lorebook_persona_links",
    "memory_chunks",
    "conversation_notes",
    "ooc_influences",
    "message_swipes",
];

const LEGACY_ARRAY_FIELDS: &[&str] = &[
    "characters",
    "personas",
    "agents",
    "themes",
    "lorebooks",
    "presets",
];

const LOREBOOK_TEXT_ARRAY_FIELDS: &[&str] = &["tags", "characterIds", "personaIds"];
const LOREBOOK_TEXT_BOOL_FIELDS: &[&str] = &[
    "isGlobal",
    "enabled",
    "recursiveScanning",
    "excludeFromVectorization",
];
const LOREBOOK_ENTRY_TEXT_BOOL_FIELDS: &[&str] = &[
    "enabled",
    "constant",
    "selective",
    "matchWholeWords",
    "caseSensitive",
    "useRegex",
    "preventRecursion",
    "locked",
    "excludeFromVectorization",
];
const LOREBOOK_ENTRY_TEXT_ARRAY_FIELDS: &[&str] = &[
    "characterFilterIds",
    "characterTagFilters",
    "generationTriggerFilters",
    "additionalMatchingSources",
    "activationConditions",
];

const GAME_STATE_SNAPSHOT_ALIASES: &[(&str, &str)] = &[
    ("chatId", "chat_id"),
    ("messageId", "message_id"),
    ("swipeIndex", "swipe_index"),
    ("presentCharacters", "present_characters"),
    ("recentEvents", "recent_events"),
    ("playerStats", "player_stats"),
    ("personaStats", "persona_stats"),
    ("manualOverrides", "manual_overrides"),
    ("createdAt", "created_at"),
];

fn invalid_legacy_array(message: impl Into<String>, field: &str, index: Option<usize>) -> AppError {
    let mut details = json!({
        "sourceFormat": "invalid-legacy-array",
        "field": field,
    });
    if let Some(index) = index {
        details["index"] = json!(index);
    }
    AppError::with_details("invalid_input", message, details)
}

fn trimmed_non_empty_str<'a>(object: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    object
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn normalize_legacy_avatar_base64(object: &mut Map<String, Value>) {
    let Some(raw_value) = object.remove("avatarBase64") else {
        return;
    };
    let Some(raw) = raw_value.as_str().map(str::trim).filter(|s| !s.is_empty()) else {
        return;
    };
    let data_url = if raw
        .get(..5)
        .is_some_and(|head| head.eq_ignore_ascii_case("data:"))
    {
        raw.to_string()
    } else {
        format!("data:image/png;base64,{raw}")
    };
    for field in ["avatar", "avatarPath", "avatarUrl"] {
        object.insert(field.to_string(), Value::String(data_url.clone()));
    }
}

fn extract_nested_children(
    parent: &mut Map<String, Value>,
    parent_id: &str,
    child_field: &str,
    foreign_key: &str,
    outer_field: &str,
    outer_index: usize,
    output: &mut Vec<Value>,
) -> AppResult<()> {
    let Some(raw_children) = parent.remove(child_field) else {
        return Ok(());
    };
    if raw_children.is_null() {
        return Ok(());
    }
    let children = raw_children.as_array().ok_or_else(|| {
        invalid_legacy_array(
            format!("Legacy profile `{outer_field}` entry {outer_index} `{child_field}` must be a JSON array"),
            outer_field,
            Some(outer_index),
        )
    })?;
    for child in children {
        let mut child_obj = child.as_object().cloned().ok_or_else(|| {
            invalid_legacy_array(
                format!(
                    "Legacy profile `{outer_field}` entry {outer_index} `{child_field}` items must be JSON objects"
                ),
                outer_field,
                Some(outer_index),
            )
        })?;
        if trimmed_non_empty_str(&child_obj, foreign_key).is_none() {
            child_obj.insert(
                foreign_key.to_string(),
                Value::String(parent_id.to_string()),
            );
        }
        output.push(Value::Object(child_obj));
    }
    Ok(())
}

pub(super) fn legacy_array_profile_tables(
    data: &Map<String, Value>,
) -> AppResult<Option<Map<String, Value>>> {
    if !LEGACY_ARRAY_FIELDS
        .iter()
        .any(|field| data.contains_key(*field))
    {
        return Ok(None);
    }

    let mut tables = Map::new();

    if let Some(raw) = data.get("characters") {
        let rows = raw.as_array().ok_or_else(|| {
            invalid_legacy_array(
                "Legacy profile `characters` must be a JSON array",
                "characters",
                None,
            )
        })?;
        let mut converted = Vec::with_capacity(rows.len());
        for (index, row) in rows.iter().enumerate() {
            let mut obj = row.as_object().cloned().ok_or_else(|| {
                invalid_legacy_array(
                    format!("Legacy profile `characters` entry {index} must be a JSON object"),
                    "characters",
                    Some(index),
                )
            })?;
            normalize_legacy_avatar_base64(&mut obj);
            converted.push(Value::Object(obj));
        }
        tables.insert("characters".to_string(), Value::Array(converted));
    }

    if let Some(raw) = data.get("personas") {
        let rows = raw.as_array().ok_or_else(|| {
            invalid_legacy_array(
                "Legacy profile `personas` must be a JSON array",
                "personas",
                None,
            )
        })?;
        let mut converted = Vec::with_capacity(rows.len());
        for (index, row) in rows.iter().enumerate() {
            let mut obj = row.as_object().cloned().ok_or_else(|| {
                invalid_legacy_array(
                    format!("Legacy profile `personas` entry {index} must be a JSON object"),
                    "personas",
                    Some(index),
                )
            })?;
            normalize_legacy_avatar_base64(&mut obj);
            converted.push(Value::Object(obj));
        }
        tables.insert("personas".to_string(), Value::Array(converted));
    }

    if let Some(raw) = data.get("agents") {
        let rows = raw.as_array().ok_or_else(|| {
            invalid_legacy_array(
                "Legacy profile `agents` must be a JSON array",
                "agents",
                None,
            )
        })?;
        let mut converted = Vec::with_capacity(rows.len());
        for (index, row) in rows.iter().enumerate() {
            if !row.is_object() {
                return Err(invalid_legacy_array(
                    format!("Legacy profile `agents` entry {index} must be a JSON object"),
                    "agents",
                    Some(index),
                ));
            }
            converted.push(row.clone());
        }
        tables.insert("agent_configs".to_string(), Value::Array(converted));
    }

    if let Some(raw) = data.get("themes") {
        let rows = raw.as_array().ok_or_else(|| {
            invalid_legacy_array(
                "Legacy profile `themes` must be a JSON array",
                "themes",
                None,
            )
        })?;
        let mut converted = Vec::with_capacity(rows.len());
        for (index, row) in rows.iter().enumerate() {
            if !row.is_object() {
                return Err(invalid_legacy_array(
                    format!("Legacy profile `themes` entry {index} must be a JSON object"),
                    "themes",
                    Some(index),
                ));
            }
            converted.push(row.clone());
        }
        tables.insert("custom_themes".to_string(), Value::Array(converted));
    }

    if let Some(raw) = data.get("lorebooks") {
        let rows = raw.as_array().ok_or_else(|| {
            invalid_legacy_array(
                "Legacy profile `lorebooks` must be a JSON array",
                "lorebooks",
                None,
            )
        })?;
        let mut lorebooks = Vec::with_capacity(rows.len());
        let mut entries = Vec::new();
        let mut folders = Vec::new();
        for (index, row) in rows.iter().enumerate() {
            let mut obj = row.as_object().cloned().ok_or_else(|| {
                invalid_legacy_array(
                    format!("Legacy profile `lorebooks` entry {index} must be a JSON object"),
                    "lorebooks",
                    Some(index),
                )
            })?;
            let id = match trimmed_non_empty_str(&obj, "id") {
                Some(existing) => existing.to_string(),
                None => {
                    let generated = new_id();
                    obj.insert("id".to_string(), Value::String(generated.clone()));
                    generated
                }
            };
            extract_nested_children(
                &mut obj,
                &id,
                "entries",
                "lorebookId",
                "lorebooks",
                index,
                &mut entries,
            )?;
            extract_nested_children(
                &mut obj,
                &id,
                "folders",
                "lorebookId",
                "lorebooks",
                index,
                &mut folders,
            )?;
            lorebooks.push(Value::Object(obj));
        }
        tables.insert("lorebooks".to_string(), Value::Array(lorebooks));
        tables.insert("lorebook_entries".to_string(), Value::Array(entries));
        tables.insert("lorebook_folders".to_string(), Value::Array(folders));
    }

    if let Some(raw) = data.get("presets") {
        let rows = raw.as_array().ok_or_else(|| {
            invalid_legacy_array(
                "Legacy profile `presets` must be a JSON array",
                "presets",
                None,
            )
        })?;
        let mut presets = Vec::with_capacity(rows.len());
        let mut groups = Vec::new();
        let mut sections = Vec::new();
        let mut choices = Vec::new();
        for (index, row) in rows.iter().enumerate() {
            let mut obj = row.as_object().cloned().ok_or_else(|| {
                invalid_legacy_array(
                    format!("Legacy profile `presets` entry {index} must be a JSON object"),
                    "presets",
                    Some(index),
                )
            })?;
            let id = match trimmed_non_empty_str(&obj, "id") {
                Some(existing) => existing.to_string(),
                None => {
                    let generated = new_id();
                    obj.insert("id".to_string(), Value::String(generated.clone()));
                    generated
                }
            };
            extract_nested_children(
                &mut obj,
                &id,
                "groups",
                "presetId",
                "presets",
                index,
                &mut groups,
            )?;
            extract_nested_children(
                &mut obj,
                &id,
                "sections",
                "presetId",
                "presets",
                index,
                &mut sections,
            )?;
            extract_nested_children(
                &mut obj,
                &id,
                "choices",
                "presetId",
                "presets",
                index,
                &mut choices,
            )?;
            presets.push(Value::Object(obj));
        }
        tables.insert("prompt_presets".to_string(), Value::Array(presets));
        tables.insert("prompt_groups".to_string(), Value::Array(groups));
        tables.insert("prompt_sections".to_string(), Value::Array(sections));
        tables.insert("choice_blocks".to_string(), Value::Array(choices));
    }

    Ok(Some(tables))
}

fn validate_legacy_tables(tables: &Map<String, Value>) -> AppResult<()> {
    for (table, _) in LEGACY_TABLE_MAPPINGS {
        if let Some(value) = tables.get(*table) {
            if !value.is_array() {
                return Err(AppError::invalid_input(format!(
                    "Legacy profile table `{table}` must be a JSON array"
                )));
            }
        }
    }
    for table in LEGACY_AUXILIARY_TABLES {
        if let Some(value) = tables.get(*table) {
            if !value.is_array() {
                return Err(AppError::invalid_input(format!(
                    "Legacy profile table `{table}` must be a JSON array"
                )));
            }
        }
    }
    Ok(())
}

struct LegacyAuxiliaryIndexes {
    lorebook_characters: HashMap<String, Vec<String>>,
    lorebook_personas: HashMap<String, Vec<String>>,
    chat_memories: HashMap<String, Vec<Value>>,
    chat_notes: HashMap<String, Vec<Value>>,
    chat_influences: HashMap<String, Vec<Value>>,
    message_swipes: HashMap<String, Vec<Value>>,
}

fn non_empty_field(object: &Map<String, Value>, primary: &str, alias: &str) -> Option<String> {
    trimmed_non_empty_str(object, primary)
        .or_else(|| trimmed_non_empty_str(object, alias))
        .map(ToOwned::to_owned)
}

fn memory_has_embedding(object: &Map<String, Value>) -> bool {
    match object.get("embedding") {
        Some(Value::Array(values)) => !values.is_empty(),
        Some(Value::String(raw)) => serde_json::from_str::<Value>(raw)
            .ok()
            .and_then(|value| value.as_array().map(|items| !items.is_empty()))
            .unwrap_or(false),
        _ => false,
    }
}

fn build_auxiliary_indexes(tables: &Map<String, Value>) -> LegacyAuxiliaryIndexes {
    let mut lorebook_characters: HashMap<String, Vec<String>> = HashMap::new();
    if let Some(rows) = tables
        .get("lorebook_character_links")
        .and_then(Value::as_array)
    {
        for row in rows {
            let Some(obj) = row.as_object() else { continue };
            let Some(lb_id) = non_empty_field(obj, "lorebookId", "lorebook_id") else {
                continue;
            };
            let Some(char_id) = non_empty_field(obj, "characterId", "character_id") else {
                continue;
            };
            lorebook_characters.entry(lb_id).or_default().push(char_id);
        }
    }

    let mut lorebook_personas: HashMap<String, Vec<String>> = HashMap::new();
    if let Some(rows) = tables
        .get("lorebook_persona_links")
        .and_then(Value::as_array)
    {
        for row in rows {
            let Some(obj) = row.as_object() else { continue };
            let Some(lb_id) = non_empty_field(obj, "lorebookId", "lorebook_id") else {
                continue;
            };
            let Some(persona_id) = non_empty_field(obj, "personaId", "persona_id") else {
                continue;
            };
            lorebook_personas.entry(lb_id).or_default().push(persona_id);
        }
    }

    let mut chat_memories: HashMap<String, Vec<Value>> = HashMap::new();
    if let Some(rows) = tables.get("memory_chunks").and_then(Value::as_array) {
        for row in rows {
            let Some(mut obj) = row.as_object().cloned() else {
                continue;
            };
            let Some(chat_id) = non_empty_field(&obj, "chatId", "chat_id") else {
                continue;
            };
            let has_embedding = memory_has_embedding(&obj);
            obj.insert("hasEmbedding".to_string(), Value::Bool(has_embedding));
            obj.insert(
                "embeddingStatus".to_string(),
                Value::String(
                    if has_embedding {
                        "vectorized"
                    } else {
                        "unavailable"
                    }
                    .to_string(),
                ),
            );
            chat_memories
                .entry(chat_id)
                .or_default()
                .push(Value::Object(obj));
        }
    }

    let mut chat_notes: HashMap<String, Vec<Value>> = HashMap::new();
    if let Some(rows) = tables.get("conversation_notes").and_then(Value::as_array) {
        for row in rows {
            let Some(mut obj) = row.as_object().cloned() else {
                continue;
            };
            let Some(target_chat_id) = non_empty_field(&obj, "targetChatId", "target_chat_id")
            else {
                continue;
            };
            obj.insert(
                "targetChatId".to_string(),
                Value::String(target_chat_id.clone()),
            );
            obj.remove("target_chat_id");
            if let Some(source_chat_id) = non_empty_field(&obj, "sourceChatId", "source_chat_id") {
                obj.insert("sourceChatId".to_string(), Value::String(source_chat_id));
            }
            obj.remove("source_chat_id");
            if !obj.contains_key("createdAt") {
                if let Some(created_at) = obj.remove("created_at") {
                    obj.insert("createdAt".to_string(), created_at);
                }
            }
            obj.insert("type".to_string(), Value::String("note".to_string()));
            chat_notes
                .entry(target_chat_id)
                .or_default()
                .push(Value::Object(obj));
        }
    }

    let mut chat_influences: HashMap<String, Vec<Value>> = HashMap::new();
    if let Some(rows) = tables.get("ooc_influences").and_then(Value::as_array) {
        for row in rows {
            let Some(mut obj) = row.as_object().cloned() else {
                continue;
            };
            let Some(target_chat_id) = non_empty_field(&obj, "targetChatId", "target_chat_id")
            else {
                continue;
            };
            obj.insert(
                "targetChatId".to_string(),
                Value::String(target_chat_id.clone()),
            );
            obj.remove("target_chat_id");
            if let Some(source_chat_id) = non_empty_field(&obj, "sourceChatId", "source_chat_id") {
                obj.insert("sourceChatId".to_string(), Value::String(source_chat_id));
            }
            obj.remove("source_chat_id");
            if !obj.contains_key("createdAt") {
                if let Some(created_at) = obj.remove("created_at") {
                    obj.insert("createdAt".to_string(), created_at);
                }
            }
            obj.insert("type".to_string(), Value::String("influence".to_string()));
            if !obj.contains_key("consumed") || obj.get("consumed").is_some_and(Value::is_null) {
                obj.insert("consumed".to_string(), Value::Bool(false));
            }
            let mut value = Value::Object(obj);
            shared::normalize_legacy_text_bool_fields(&mut value, &["consumed"]);
            chat_influences
                .entry(target_chat_id)
                .or_default()
                .push(value);
        }
    }

    let mut message_swipes: HashMap<String, Vec<Value>> = HashMap::new();
    if let Some(rows) = tables.get("message_swipes").and_then(Value::as_array) {
        for row in rows {
            let Some(obj) = row.as_object() else { continue };
            let Some(msg_id) = non_empty_field(obj, "messageId", "message_id") else {
                continue;
            };
            message_swipes.entry(msg_id).or_default().push(row.clone());
        }
        for swipes in message_swipes.values_mut() {
            swipes.sort_by_key(|swipe| {
                shared::non_negative_i64_value(swipe.get("index")).unwrap_or(0)
            });
        }
    }

    LegacyAuxiliaryIndexes {
        lorebook_characters,
        lorebook_personas,
        chat_memories,
        chat_notes,
        chat_influences,
        message_swipes,
    }
}

fn merge_unique_ids(
    existing: Option<&Value>,
    row_single: Option<&str>,
    linked: Option<&Vec<String>>,
) -> Vec<Value> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let mut push = |id: &str| {
        let trimmed = id.trim();
        if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
            out.push(Value::String(trimmed.to_string()));
        }
    };
    if let Some(items) = existing.and_then(Value::as_array) {
        for item in items {
            if let Some(id) = item.as_str() {
                push(id);
            }
        }
    }
    if let Some(single) = row_single {
        push(single);
    }
    if let Some(links) = linked {
        for id in links {
            push(id);
        }
    }
    out
}

fn normalize_legacy_lorebooks(
    rows: &mut [Value],
    char_links: &HashMap<String, Vec<String>>,
    persona_links: &HashMap<String, Vec<String>>,
) {
    for row in rows {
        shared::normalize_legacy_text_array_fields(row, LOREBOOK_TEXT_ARRAY_FIELDS);
        shared::normalize_legacy_text_bool_fields(row, LOREBOOK_TEXT_BOOL_FIELDS);
        let Some(object) = row.as_object_mut() else {
            continue;
        };
        let id = trimmed_non_empty_str(object, "id").map(ToOwned::to_owned);
        let row_char_id = trimmed_non_empty_str(object, "characterId").map(ToOwned::to_owned);
        let row_persona_id = trimmed_non_empty_str(object, "personaId").map(ToOwned::to_owned);

        let char_ids = merge_unique_ids(
            object.get("characterIds"),
            row_char_id.as_deref(),
            id.as_ref().and_then(|lb_id| char_links.get(lb_id)),
        );
        if !char_ids.is_empty() || object.contains_key("characterIds") {
            object.insert("characterIds".to_string(), Value::Array(char_ids));
        }

        let persona_ids = merge_unique_ids(
            object.get("personaIds"),
            row_persona_id.as_deref(),
            id.as_ref().and_then(|lb_id| persona_links.get(lb_id)),
        );
        if !persona_ids.is_empty() || object.contains_key("personaIds") {
            object.insert("personaIds".to_string(), Value::Array(persona_ids));
        }
    }
}

fn normalize_legacy_lorebook_entries(rows: &mut [Value]) {
    for row in rows {
        shared::normalize_legacy_text_bool_fields(row, LOREBOOK_ENTRY_TEXT_BOOL_FIELDS);
        shared::normalize_legacy_text_array_fields(row, LOREBOOK_ENTRY_TEXT_ARRAY_FIELDS);
    }
}

fn normalize_legacy_app_settings_keys(rows: &mut [Value]) {
    for row in rows {
        let Some(object) = row.as_object_mut() else {
            continue;
        };
        let migrated_key = object
            .remove("key")
            .and_then(|value| value.as_str().map(str::trim).map(ToOwned::to_owned))
            .filter(|value| !value.is_empty());
        if trimmed_non_empty_str(object, "id").is_none() {
            if let Some(key) = migrated_key {
                object.insert("id".to_string(), Value::String(key));
            }
        }
    }
}

fn normalize_legacy_chats(rows: &mut [Value], aux: &LegacyAuxiliaryIndexes) -> (usize, usize) {
    let mut attached_notes = 0usize;
    let mut attached_influences = 0usize;
    for row in rows {
        let Some(object) = row.as_object_mut() else {
            continue;
        };
        let Some(chat_id) = trimmed_non_empty_str(object, "id").map(ToOwned::to_owned) else {
            continue;
        };
        if let Some(memories) = aux.chat_memories.get(&chat_id) {
            let mut existing = match object.get("memories") {
                Some(Value::Array(items)) => items.clone(),
                Some(Value::String(raw)) => serde_json::from_str::<Value>(raw)
                    .ok()
                    .and_then(|v| v.as_array().cloned())
                    .unwrap_or_default(),
                _ => Vec::new(),
            };
            existing.extend(memories.iter().cloned());
            object.insert("memories".to_string(), Value::Array(existing));
        }

        let notes = aux.chat_notes.get(&chat_id);
        let influences = aux.chat_influences.get(&chat_id);
        if notes.is_some() || influences.is_some() {
            let mut existing = match object.get("notes") {
                Some(Value::Array(items)) => items.clone(),
                Some(Value::String(raw)) => serde_json::from_str::<Value>(raw)
                    .ok()
                    .and_then(|v| v.as_array().cloned())
                    .unwrap_or_default(),
                _ => Vec::new(),
            };
            if let Some(notes) = notes {
                attached_notes += notes.len();
                existing.extend(notes.iter().cloned());
            }
            if let Some(influences) = influences {
                attached_influences += influences.len();
                existing.extend(influences.iter().cloned());
            }
            object.insert("notes".to_string(), Value::Array(existing));
        }
    }
    (attached_notes, attached_influences)
}

fn normalize_legacy_messages(rows: &mut [Value], aux: &LegacyAuxiliaryIndexes) {
    for row in rows {
        let msg_id = row
            .as_object()
            .and_then(|obj| trimmed_non_empty_str(obj, "id"))
            .map(ToOwned::to_owned);
        if let Some(msg_id) = msg_id {
            if let Some(swipes) = aux.message_swipes.get(&msg_id) {
                if let Some(object) = row.as_object_mut() {
                    object.insert("swipes".to_string(), Value::Array(swipes.clone()));
                }
                shared::materialize_message_swipe_fields(row);
            }
        }
    }
}

fn normalize_legacy_game_state_snapshots(rows: Vec<Value>) -> Vec<Value> {
    let mut normalized_rows = Vec::new();
    for row in rows {
        let Some(mut object) = row.as_object().cloned() else {
            continue;
        };
        let original_id = trimmed_non_empty_str(&object, "id").map(ToOwned::to_owned);
        for (target, legacy) in GAME_STATE_SNAPSHOT_ALIASES {
            let legacy_value = object.remove(*legacy);
            if !object.contains_key(*target) {
                if let Some(value) = legacy_value {
                    object.insert((*target).to_string(), value);
                }
            }
        }
        let Some(chat_id) = trimmed_non_empty_str(&object, "chatId").map(ToOwned::to_owned) else {
            continue;
        };
        if !object.contains_key("messageId") || object.get("messageId").is_some_and(Value::is_null)
        {
            object.insert("messageId".to_string(), Value::String(String::new()));
        }
        let swipe_index = shared::non_negative_i64_value(object.get("swipeIndex")).unwrap_or(0);
        object.insert("swipeIndex".to_string(), json!(swipe_index));

        if let Ok(mut normalized) =
            game_state_snapshots::normalize_tracker_snapshot(&chat_id, Value::Object(object))
        {
            if let Some(id) = original_id {
                normalized.insert("id".to_string(), Value::String(id));
            }
            normalized_rows.push(Value::Object(normalized));
        }
    }
    normalized_rows
}

fn url_needs_gallery_replacement(url: Option<&str>) -> bool {
    let Some(raw) = url.map(str::trim).filter(|value| !value.is_empty()) else {
        return true;
    };
    let lower = raw.to_ascii_lowercase();
    if lower.starts_with("data:image/") {
        return true;
    }
    !(lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("asset://")
        || lower.starts_with("marinara-"))
}

fn extract_filename_from_path(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.to_ascii_lowercase().starts_with("data:") {
        return None;
    }
    let without_query = trimmed.split(['?', '#']).next().unwrap_or("");
    without_query
        .split(['/', '\\'])
        .rfind(|segment| !segment.is_empty() && *segment != "." && *segment != "..")
        .map(ToOwned::to_owned)
}

fn normalize_legacy_gallery_rows(
    state: &AppState,
    staging_root: Option<&Path>,
    rows: &mut [Value],
) {
    for row in rows {
        let Some(object) = row.as_object_mut() else {
            continue;
        };
        let resolved = ["filePath", "path", "url", "filename"]
            .into_iter()
            .filter_map(|key| trimmed_non_empty_str(object, key))
            .find_map(|candidate| {
                legacy_profile_gallery_asset_for_path(state, staging_root, candidate)
            });

        if let Some(asset) = resolved {
            if url_needs_gallery_replacement(object.get("url").and_then(Value::as_str)) {
                object.insert("url".to_string(), Value::String(asset.asset_url));
            }
            object.insert("filePath".to_string(), Value::String(asset.absolute_path));
            if trimmed_non_empty_str(object, "filename").is_none() {
                object.insert("filename".to_string(), Value::String(asset.filename));
            }
        } else if trimmed_non_empty_str(object, "url").is_none()
            && trimmed_non_empty_str(object, "filename").is_none()
        {
            let fallback_name = ["filePath", "path", "url"]
                .into_iter()
                .filter_map(|key| trimmed_non_empty_str(object, key))
                .find_map(extract_filename_from_path);
            if let Some(filename) = fallback_name {
                object.insert("filename".to_string(), Value::String(filename));
            }
        }
    }
}

struct LegacyImportPlan {
    replacements: Vec<(&'static str, Vec<Value>)>,
    imported: Map<String, Value>,
    version_character_ids: HashSet<String>,
    preview_version_rows: Vec<Value>,
}

fn build_legacy_import_plan(
    state: &AppState,
    tables: &Map<String, Value>,
    restored_assets: usize,
    staging_root: Option<&Path>,
    mode: ProfileImportMode,
    progress: &mut ProfileImportProgress<'_>,
    created_version_media: &mut Vec<PathBuf>,
) -> AppResult<LegacyImportPlan> {
    validate_legacy_tables(tables)?;

    let total_input_rows: usize = LEGACY_TABLE_MAPPINGS
        .iter()
        .filter_map(|(table, _)| tables.get(*table).and_then(Value::as_array))
        .map(Vec::len)
        .sum();
    if mode == ProfileImportMode::Commit {
        progress.begin(
            restored_assets + total_input_rows + 1,
            "assets",
            "Preparing profile import",
        )?;
        if restored_assets > 0 {
            progress.advance(
                "assets",
                "files",
                "Restoring profile assets",
                restored_assets,
            )?;
        }
    }

    let aux = build_auxiliary_indexes(tables);
    let agent_config_rows = match tables.get("agent_configs").and_then(Value::as_array) {
        Some(rows) => rows.clone(),
        None => state.storage.list("agents")?,
    };
    let agent_configs = shared::agent_run_config_info_from_rows(agent_config_rows);

    let mut replacements: Vec<(&'static str, Vec<Value>)> = Vec::new();
    let mut imported = Map::new();
    let mut version_character_ids = HashSet::new();
    let mut preview_version_rows = Vec::new();
    let mut unsupported_prompt_overrides = 0usize;
    let mut attached_conversation_notes = 0usize;
    let mut attached_ooc_influences = 0usize;

    for (table, collection) in LEGACY_TABLE_MAPPINGS {
        let Some(raw_rows) = tables.get(*table).and_then(Value::as_array) else {
            continue;
        };
        let input_count = raw_rows.len();
        let mut rows: Vec<Value> = raw_rows
            .iter()
            .filter(|row| !row.is_null())
            .cloned()
            .collect();

        match *collection {
            "app-settings" => {
                normalize_legacy_app_settings_keys(&mut rows);
                rows = normalize_app_settings_for_import(state, rows, mode)?;
            }
            "agents" => {
                redact_imported_agents(&mut rows);
            }
            "regex-scripts" => {
                rows = filter_safe_regex_scripts(rows);
            }
            "characters" => {
                for row in &mut rows {
                    normalize_character_data_field(row);
                }
            }
            "character-versions" => {
                for row in &mut rows {
                    normalize_legacy_profile_asset_paths(state, staging_root, row);
                }
                if mode == ProfileImportMode::Commit {
                    for row in &mut rows {
                        let object = row.as_object_mut().ok_or_else(|| {
                            AppError::invalid_input(
                                "Character version record must be a JSON object",
                            )
                        })?;
                        if let Some(character_id) = trimmed_non_empty_str(object, "characterId") {
                            version_character_ids.insert(character_id.to_string());
                        }
                        normalize_character_version_media(
                            &state.data_dir,
                            object,
                            created_version_media,
                        )?;
                    }
                } else {
                    for row in &rows {
                        if !row.is_object() {
                            return Err(AppError::invalid_input(
                                "Character version record must be a JSON object",
                            ));
                        }
                    }
                    preview_version_rows = rows.clone();
                }
            }
            "prompt-overrides" => {
                let (normalized, unsupported) = normalize_prompt_override_rows(rows);
                rows = normalized;
                unsupported_prompt_overrides += unsupported;
            }
            "agent-runs" => {
                for row in &mut rows {
                    shared::normalize_agent_run_row_fields(row, &agent_configs);
                }
            }
            "lorebooks" => {
                normalize_legacy_lorebooks(
                    &mut rows,
                    &aux.lorebook_characters,
                    &aux.lorebook_personas,
                );
            }
            "lorebook-entries" => {
                normalize_legacy_lorebook_entries(&mut rows);
            }
            "chats" => {
                let (notes_count, influences_count) = normalize_legacy_chats(&mut rows, &aux);
                attached_conversation_notes += notes_count;
                attached_ooc_influences += influences_count;
            }
            "messages" => {
                normalize_legacy_messages(&mut rows, &aux);
            }
            "game-state-snapshots" => {
                rows = normalize_legacy_game_state_snapshots(rows);
            }
            "gallery" | "character-gallery" => {
                normalize_legacy_gallery_rows(state, staging_root, &mut rows);
            }
            "extensions" => {
                disable_imported_extensions(&mut rows);
            }
            _ => {}
        }

        if *collection != "characters" {
            for row in &mut rows {
                if let Some(object) = row.as_object_mut() {
                    shared::normalize_typed_json_fields(collection, object)?;
                }
            }
        }

        if *collection == "connections" {
            rows = normalize_connections_for_import(state, rows, mode)?;
        }

        if *collection != "character-versions" {
            for row in &mut rows {
                normalize_legacy_profile_asset_paths(state, staging_root, row);
            }
        }

        let normalized_count = rows.len();
        imported.insert((*collection).to_string(), json!(normalized_count));
        replacements.push((*collection, rows));

        if mode == ProfileImportMode::Commit {
            progress.advance_counted(
                "collections",
                *collection,
                format!("Importing {}", collection.replace('-', " ")),
                input_count,
                Some(normalized_count),
            )?;
        }
    }

    reconcile_message_swipe_replacements(&mut replacements, &mut imported)?;
    game_mode_removal::drop_game_mode_rows_from_profile_import(&mut replacements, &mut imported);

    if unsupported_prompt_overrides > 0 {
        imported.insert(
            "unsupportedPromptOverrides".to_string(),
            json!(unsupported_prompt_overrides),
        );
    }
    if attached_conversation_notes > 0 {
        imported.insert(
            "conversation-notes".to_string(),
            json!(attached_conversation_notes),
        );
    }
    if attached_ooc_influences > 0 {
        imported.insert("ooc-influences".to_string(), json!(attached_ooc_influences));
    }
    imported.insert("files".to_string(), json!(restored_assets));
    if let Some(prompts_count) = imported.get("prompts").cloned() {
        imported.insert("presets".to_string(), prompts_count);
    }

    Ok(LegacyImportPlan {
        replacements,
        imported,
        version_character_ids,
        preview_version_rows,
    })
}

pub(super) fn preview_legacy_profile_tables(
    state: &AppState,
    tables: &Map<String, Value>,
    restored_assets: usize,
) -> AppResult<Value> {
    let mut progress = ProfileImportProgress::disabled();
    let mut created_version_media = Vec::new();
    let plan = build_legacy_import_plan(
        state,
        tables,
        restored_assets,
        None,
        ProfileImportMode::Preview,
        &mut progress,
        &mut created_version_media,
    )?;
    let retention = preview_character_version_pruning(&plan.preview_version_rows);
    Ok(json!({
        "success": true,
        "preview": true,
        "imported": Value::Object(plan.imported),
        "versionRetention": {
            "affectedCharacters": retention.affected_characters,
            "retainedPinned": retention.retained_pinned,
            "wouldPrune": retention.pruned_rows,
        }
    }))
}

pub(super) fn import_legacy_profile_tables_with_progress<F>(
    state: &AppState,
    tables: &Map<String, Value>,
    restored_assets: usize,
    staging_root: Option<&Path>,
    progress: &mut ProfileImportProgress<'_>,
    install_assets: F,
) -> AppResult<Value>
where
    F: FnOnce() -> AppResult<()>,
{
    let mut created_version_media = Vec::new();
    let commit_result = (|| -> AppResult<(Map<String, Value>, HashSet<String>)> {
        let plan = build_legacy_import_plan(
            state,
            tables,
            restored_assets,
            staging_root,
            ProfileImportMode::Commit,
            progress,
            &mut created_version_media,
        )?;
        progress.prepare("write", "Writing profile data")?;
        if plan.replacements.is_empty() {
            install_assets()?;
        } else {
            state
                .storage
                .replace_all_many_and_then(plan.replacements, install_assets)?;
        }
        Ok((plan.imported, plan.version_character_ids))
    })();

    let (imported, version_character_ids) = match commit_result {
        Ok(result) => result,
        Err(error) => {
            if let Err(rollback_error) =
                rollback_character_version_media_files(&state.storage, &created_version_media)
            {
                log::warn!(
                    "failed to roll back character version media after legacy import error: {rollback_error}"
                );
            }
            return Err(error);
        }
    };

    let retention = if version_character_ids.is_empty() {
        CharacterVersionPruneReport::default()
    } else {
        match prune_character_versions(state, Some(&version_character_ids)) {
            Ok(report) => report,
            Err(error) => {
                log::warn!(
                    "legacy profile import committed but character version pruning failed: {error}"
                );
                CharacterVersionPruneReport::default()
            }
        }
    };

    progress.advance_untracked_after_commit("write", "write", "Profile import complete", 1);

    Ok(json!({
        "success": true,
        "imported": Value::Object(imported),
        "versionRetention": {
            "affectedCharacters": retention.affected_characters,
            "retainedPinned": retention.retained_pinned,
            "pruned": retention.pruned_rows,
        }
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    const TINY_PNG_B64: &str =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";

    static LEGACY_TEST_SEQ: AtomicU64 = AtomicU64::new(1);

    struct TempDir(PathBuf);

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn temp_state(label: &str) -> (TempDir, AppState) {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock after epoch")
            .as_nanos();
        let seq = LEGACY_TEST_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("dekoi-legacy-unit-{label}-{nonce}-{seq}"));
        fs::create_dir_all(&dir).expect("temp dir should create");
        let state = AppState::from_data_dir(dir.clone(), Vec::new()).expect("state should init");
        (TempDir(dir), state)
    }

    #[test]
    fn game_state_snapshots_maps_snake_case_defaults_swipe_index_and_skips_missing_chat_id() {
        let rows = vec![
            json!({
                "id": "snap-1",
                "chat_id": "chat-42",
                "message_id": "msg-7",
                "swipe_index": "3",
                "present_characters": "[\"Koi\"]",
                "recent_events": ["Swam"],
                "player_stats": "{\"hp\":10}",
                "persona_stats": "[{\"name\":\"Calm\",\"value\":9}]",
                "manual_overrides": "{\"location\":\"Pond\"}",
                "created_at": "2026-06-01T12:00:00Z"
            }),
            json!({
                "id": "snap-default-swipe",
                "chat_id": "chat-42",
                "swipe_index": -5
            }),
            json!({
                "id": "snap-no-chat",
                "message_id": "msg-9"
            }),
        ];

        let normalized = normalize_legacy_game_state_snapshots(rows);
        assert_eq!(normalized.len(), 2);

        assert_eq!(normalized[0]["id"], "snap-1");
        assert_eq!(normalized[0]["chatId"], "chat-42");
        assert_eq!(normalized[0]["messageId"], "msg-7");
        assert_eq!(normalized[0]["swipeIndex"], 3);
        assert_eq!(normalized[0]["presentCharacters"], json!(["Koi"]));
        assert_eq!(normalized[0]["recentEvents"], json!(["Swam"]));
        assert_eq!(normalized[0]["playerStats"], json!({ "hp": 10 }));
        assert_eq!(
            normalized[0]["personaStats"],
            json!([{ "name": "Calm", "value": 9 }])
        );
        assert_eq!(
            normalized[0]["manualOverrides"],
            json!({ "location": "Pond" })
        );

        assert_eq!(normalized[1]["id"], "snap-default-swipe");
        assert_eq!(normalized[1]["chatId"], "chat-42");
        assert_eq!(normalized[1]["messageId"], "");
        assert_eq!(normalized[1]["swipeIndex"], 0);
    }

    #[test]
    fn character_card_versions_externalize_media_roll_back_on_error_and_report_retention() {
        let (_guard, state) = temp_state("char-versions");
        let inline_png = format!("data:image/png;base64,{TINY_PNG_B64}");

        // 1. Mid-import error after first version externalizes media must roll back created file.
        let mut failing_tables = Map::new();
        failing_tables.insert(
            "character_card_versions".to_string(),
            json!([
                {
                    "id": "v-good",
                    "characterId": "char-1",
                    "avatarPath": inline_png
                },
                "not-an-object"
            ]),
        );
        let mut progress = ProfileImportProgress::disabled();
        let err = import_legacy_profile_tables_with_progress(
            &state,
            &failing_tables,
            0,
            None,
            &mut progress,
            || Ok(()),
        )
        .unwrap_err();
        assert_eq!(err.code, "invalid_input");
        let versions_dir = state.data_dir.join("avatars/characters/versions");
        if versions_dir.exists() {
            assert_eq!(
                fs::read_dir(&versions_dir).unwrap().count(),
                0,
                "rolled-back version media files should be removed"
            );
        }

        // 2. Preview & commit with >50 unpinned + 1 pinned reports wouldPrune / pruned and externalizes media.
        let mut versions = Vec::new();
        for index in 0..53 {
            versions.push(json!({
                "id": format!("v-{index}"),
                "characterId": "char-1",
                "version": format!("1.{index}"),
                "createdAt": format!("2026-01-{:02}T00:{:02}:00Z", (index % 28) + 1, index % 60),
                "pinned": index == 0,
                "avatarPath": if index == 52 { inline_png.clone() } else { String::new() }
            }));
        }
        let mut tables = Map::new();
        tables.insert(
            "character_card_versions".to_string(),
            Value::Array(versions),
        );

        let preview = preview_legacy_profile_tables(&state, &tables, 0).unwrap();
        assert_eq!(preview["versionRetention"]["affectedCharacters"], 1);
        assert_eq!(preview["versionRetention"]["retainedPinned"], 1);
        assert_eq!(preview["versionRetention"]["wouldPrune"], 2);
        if versions_dir.exists() {
            assert_eq!(fs::read_dir(&versions_dir).unwrap().count(), 0);
        }

        let mut progress = ProfileImportProgress::disabled();
        let committed = import_legacy_profile_tables_with_progress(
            &state,
            &tables,
            0,
            None,
            &mut progress,
            || Ok(()),
        )
        .unwrap();
        assert_eq!(committed["versionRetention"]["affectedCharacters"], 1);
        assert_eq!(committed["versionRetention"]["retainedPinned"], 1);
        assert_eq!(committed["versionRetention"]["pruned"], 2);

        let stored = state.storage.list("character-versions").unwrap();
        assert_eq!(stored.len(), 51);
        let newest = stored.iter().find(|r| r["id"] == "v-52").unwrap();
        assert!(!newest["avatarPath"]
            .as_str()
            .unwrap()
            .starts_with("data:image/"));
        assert!(newest["avatarFilename"]
            .as_str()
            .unwrap()
            .starts_with("version-"));
    }

    #[test]
    fn agent_runs_enrich_from_configs_and_prompt_overrides_remap_and_deduplicate() {
        let (_guard, state) = temp_state("runs-and-overrides");

        let mut tables = Map::new();
        tables.insert(
            "agent_configs".to_string(),
            json!([
                { "id": "cfg-1", "type": "world-state", "name": "World State Custom" }
            ]),
        );
        tables.insert(
            "agent_runs".to_string(),
            json!([
                {
                    "id": "run-1",
                    "agent_config_id": "cfg-1",
                    "chat_id": "chat-1",
                    "success": "true",
                    "tokens_used": "120",
                    "duration_ms": "450",
                    "result_data": "{\"ok\":true}"
                }
            ]),
        );
        tables.insert(
            "prompt_overrides".to_string(),
            json!([
                {
                    "key": "sprites.singlePortrait",
                    "template": "First portrait ${defaultPrompt}",
                    "enabled": "true"
                },
                {
                    "key": "sprite.portraitSingle",
                    "template": "Duplicate after remap",
                    "enabled": "true"
                },
                {
                    "id": "sprites.expressionSheet",
                    "template": "   ",
                    "enabled": "true"
                },
                {
                    "key": "unknown.retired.key",
                    "template": "Dropped",
                    "enabled": "false"
                }
            ]),
        );

        let mut progress = ProfileImportProgress::disabled();
        let result = import_legacy_profile_tables_with_progress(
            &state,
            &tables,
            0,
            None,
            &mut progress,
            || Ok(()),
        )
        .unwrap();

        assert_eq!(result["imported"]["agent-runs"], 1);
        assert_eq!(result["imported"]["prompt-overrides"], 1);
        assert_eq!(result["imported"]["unsupportedPromptOverrides"], 3);

        let run = state.storage.get("agent-runs", "run-1").unwrap().unwrap();
        assert_eq!(run["agentType"], "world-state");
        assert_eq!(run["agentName"], "World State Custom");
        assert_eq!(run["success"], true);
        assert_eq!(run["tokensUsed"], 120);
        assert_eq!(run["durationMs"], 450);
        assert_eq!(run["resultData"], json!({ "ok": true }));

        let overrides = state.storage.list("prompt-overrides").unwrap();
        assert_eq!(overrides.len(), 1);
        assert_eq!(overrides[0]["id"], "sprite.portraitSingle");
        assert_eq!(overrides[0]["key"], "sprite.portraitSingle");
        assert_eq!(overrides[0]["template"], "First portrait ${defaultPrompt}");
        assert_eq!(overrides[0]["enabled"], true);
    }

    #[test]
    fn multibyte_utf8_avatar_base64_and_legacy_array_personas_agents_themes_and_assets() {
        let (_guard, state) = temp_state("legacy-array-extras");
        let existing_asset = state.data_dir.join("avatars/existing.png");
        fs::create_dir_all(existing_asset.parent().unwrap()).unwrap();
        fs::write(&existing_asset, b"keep-existing").unwrap();

        let payload = json!({
            "type": "marinara_profile",
            "data": {
                "personas": [{
                    "id": "p-1",
                    "name": "UTF8 Persona",
                    "avatarPath": "/stale/old.png",
                    "avatarBase64": "你好"
                }],
                "agents": [{
                    "id": "ag-1",
                    "type": "custom",
                    "name": "Legacy Agent",
                    "spotifyAccessToken": "secret-token"
                }],
                "themes": [{
                    "id": "th-1",
                    "name": "Pond Night"
                }],
                "assets": [{
                    "path": "avatars/from-top-level.png",
                    "base64": "YWJj"
                }]
            }
        });

        let result = super::super::profile_call(
            &state,
            "POST",
            &["import"],
            &crate::storage_commands::shared::ParsedPath::new("/profile/import"),
            payload,
        )
        .unwrap();
        assert_eq!(result["sourceFormat"], "legacy-array");
        assert_eq!(result["imported"]["personas"], 1);
        assert_eq!(result["imported"]["agents"], 1);
        assert_eq!(result["imported"]["themes"], 1);
        assert_eq!(result["imported"]["files"], 1);

        let persona = state.storage.get("personas", "p-1").unwrap().unwrap();
        assert_eq!(persona["avatarPath"], "data:image/png;base64,你好");
        assert_eq!(persona["avatar"], "data:image/png;base64,你好");
        assert_eq!(persona["avatarUrl"], "data:image/png;base64,你好");
        assert!(persona.get("avatarBase64").is_none());

        let agent = state.storage.get("agents", "ag-1").unwrap().unwrap();
        assert!(agent.get("spotifyAccessToken").is_none());
        assert!(state.storage.get("themes", "th-1").unwrap().is_some());
        assert_eq!(
            fs::read(state.data_dir.join("avatars/from-top-level.png")).unwrap(),
            b"abc"
        );
        assert_eq!(fs::read(&existing_asset).unwrap(), b"keep-existing");
    }

    #[test]
    fn legacy_messages_clear_stale_swipes_links_memories_settings_and_progress_swallow() {
        let (_guard, state) = temp_state("legacy-misc");
        state
            .storage
            .replace_all(
                "message-swipes",
                vec![json!({ "id": "stale::swipe::0", "messageId": "old", "index": 0 })],
            )
            .unwrap();
        let existing_asset = state.data_dir.join("avatars/preserve.png");
        fs::create_dir_all(existing_asset.parent().unwrap()).unwrap();
        fs::write(&existing_asset, b"keep-me").unwrap();

        let mut tables = Map::new();
        tables.insert(
            "lorebooks".to_string(),
            json!([{ "id": "lb-p", "name": "Persona Book" }]),
        );
        tables.insert(
            "lorebook_persona_links".to_string(),
            json!([{ "lorebookId": "lb-p", "personaId": "pers-1" }]),
        );
        tables.insert(
            "chats".to_string(),
            json!([{ "id": "c-1", "name": "Chat", "mode": "roleplay", "metadata": {}, "characterIds": [] }]),
        );
        tables.insert(
            "memory_chunks".to_string(),
            json!([{ "id": "m-1", "chatId": "c-1", "content": "No vector yet" }]),
        );
        tables.insert(
            "messages".to_string(),
            json!([{ "id": "msg-only", "chatId": "c-1", "role": "user", "content": "Hi" }]),
        );
        tables.insert(
            "app_settings".to_string(),
            json!([
                { "key": "   ", "value": "blank-key" },
                { "key": "valid-key", "value": "ok" }
            ]),
        );

        let mut seen_phases = Vec::new();
        let mut emit = |ev: Value| -> AppResult<()> {
            let phase = ev["data"]["phase"].as_str().unwrap_or("").to_string();
            let item = ev["data"]
                .get("item")
                .and_then(Value::as_str)
                .map(str::to_string);
            seen_phases.push((phase.clone(), item.clone()));
            if phase == "write" && item.as_deref() == Some("write") {
                return Err(AppError::new("closed", "post-commit listener closed"));
            }
            Ok(())
        };
        let mut progress = ProfileImportProgress::new(&mut emit);

        let res = import_legacy_profile_tables_with_progress(
            &state,
            &tables,
            0,
            None,
            &mut progress,
            || Ok(()),
        )
        .expect("post-commit progress error must be swallowed");
        assert_eq!(res["success"], true);

        // Stale message-swipes cleared when messages imported without message_swipes.
        assert!(state.storage.list("message-swipes").unwrap().is_empty());
        // Existing live asset preserved when no files were restored.
        assert_eq!(fs::read(&existing_asset).unwrap(), b"keep-me");
        // Lorebook persona link attached.
        let lb = state.storage.get("lorebooks", "lb-p").unwrap().unwrap();
        assert_eq!(lb["personaIds"], json!(["pers-1"]));
        // Unvectorized memory chunk marked unavailable.
        let chat = state.storage.get("chats", "c-1").unwrap().unwrap();
        assert_eq!(chat["memories"][0]["hasEmbedding"], false);
        assert_eq!(chat["memories"][0]["embeddingStatus"], "unavailable");
        // Blank app_settings key must NOT synthesize an id; valid key migrates to id.
        let settings = state.storage.list("app-settings").unwrap();
        let blank_row = settings.iter().find(|r| r["value"] == "blank-key").unwrap();
        assert!(blank_row.get("id").is_none());
        assert!(blank_row.get("key").is_none());
        assert!(state
            .storage
            .get("app-settings", "valid-key")
            .unwrap()
            .is_some());
        // Progress events emitted for collections and write, and no assets/files advance when restored_assets == 0.
        assert!(seen_phases.iter().any(|(p, _)| p == "collections"));
        assert!(seen_phases
            .iter()
            .any(|(p, i)| p == "write" && i.as_deref() == Some("write")));
        assert!(!seen_phases
            .iter()
            .any(|(p, i)| p == "assets" && i.as_deref() == Some("files")));
    }

    #[test]
    fn post_commit_prune_failure_does_not_fail_import_or_rollback_assets() {
        let (_guard, state) = temp_state("prune-failure-no-split-brain");
        let mut tables = Map::new();
        tables.insert(
            "character_card_versions".to_string(),
            json!([{ "id": "v-1", "characterId": "char-prune-err" }]),
        );
        crate::storage_commands::character_version_retention::force_character_version_prune_failure(
            &state,
        );
        let mut progress = ProfileImportProgress::disabled();
        let res = import_legacy_profile_tables_with_progress(
            &state,
            &tables,
            0,
            None,
            &mut progress,
            || Ok(()),
        )
        .expect("post-commit prune error must not fail an already-committed legacy import");
        assert_eq!(res["success"], true);
        assert_eq!(res["versionRetention"]["pruned"], 0);
        assert!(state
            .storage
            .get("character-versions", "v-1")
            .unwrap()
            .is_some());
    }
}
