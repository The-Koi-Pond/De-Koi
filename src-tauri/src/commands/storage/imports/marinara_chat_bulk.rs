use super::super::bulk_imports::imported_jsonl_message_role;
use super::super::rollback::{created_record_id, flush_import_writes};
use super::marinara_rollback::{append_marinara_rollback_errors, rollback_created_records_collect};
use crate::state::AppState;
use crate::storage_commands::message_swipes::create_messages;
use crate::storage_commands::shared::with_entity_defaults;
use marinara_core::{ensure_object, new_id, AppError, AppResult};
use serde_json::{json, Map, Value};
use std::collections::HashMap;

struct PreparedBulkChat {
    chat: Map<String, Value>,
    new_id: String,
    messages: Vec<Value>,
}

fn parse_bulk_chat_entry(entry: &Value) -> AppResult<(Map<String, Value>, Vec<Value>)> {
    let object = entry
        .as_object()
        .ok_or_else(|| AppError::invalid_input("Each bulk chat entry must be a JSON object"))?;

    let (chat, raw_messages) = if let Some(chat_value) = object.get("chat") {
        let chat = chat_value
            .as_object()
            .cloned()
            .ok_or_else(|| AppError::invalid_input("Bulk chat entry chat must be a JSON object"))?;
        let messages = match object.get("messages") {
            None | Some(Value::Null) => Vec::new(),
            Some(Value::Array(items)) => items.clone(),
            Some(_) => {
                return Err(AppError::invalid_input(
                    "Bulk chat entry messages must be an array",
                ));
            }
        };
        (chat, messages)
    } else {
        let mut chat = object.clone();
        let messages = match chat.remove("messages") {
            None | Some(Value::Null) => Vec::new(),
            Some(Value::Array(items)) => items,
            Some(_) => {
                return Err(AppError::invalid_input(
                    "Bulk chat entry messages must be an array",
                ));
            }
        };
        (chat, messages)
    };

    if raw_messages.iter().any(|message| !message.is_object()) {
        return Err(AppError::invalid_input(
            "Each bulk chat message must be a JSON object",
        ));
    }
    Ok((chat, raw_messages))
}

pub(super) fn import_marinara_chat_bulk(state: &AppState, payload: Value) -> AppResult<Value> {
    if payload.get("version").and_then(Value::as_i64) != Some(1) {
        return Err(AppError::invalid_input(
            "Unsupported Marinara chat bulk export version",
        ));
    }
    let raw_chats = payload
        .get("chats")
        .and_then(Value::as_array)
        .filter(|chats| !chats.is_empty())
        .ok_or_else(|| {
            AppError::invalid_input(
                "Marinara chat bulk export must contain a non-empty chats array",
            )
        })?;

    let mut prepared_entries = Vec::with_capacity(raw_chats.len());
    let mut chat_id_map: HashMap<String, String> = HashMap::new();
    for entry in raw_chats {
        let (chat, messages) = parse_bulk_chat_entry(entry)?;
        let fresh_id = new_id();
        if let Some(old_id) = chat
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|id| !id.is_empty())
        {
            chat_id_map.insert(old_id.to_string(), fresh_id.clone());
        }
        prepared_entries.push(PreparedBulkChat {
            chat,
            new_id: fresh_id,
            messages,
        });
    }

    let mut group_id_map: HashMap<String, String> = HashMap::new();
    let mut chats_to_create = Vec::with_capacity(prepared_entries.len());
    for mut entry in prepared_entries {
        if let Some(old_group_id) = entry
            .chat
            .get("groupId")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .map(ToOwned::to_owned)
        {
            let mapped_group_id = chat_id_map.get(&old_group_id).cloned().unwrap_or_else(|| {
                group_id_map
                    .entry(old_group_id)
                    .or_insert_with(new_id)
                    .clone()
            });
            entry
                .chat
                .insert("groupId".to_string(), Value::String(mapped_group_id));
        }
        entry.chat.remove("rowid");
        entry.chat.remove("folderId");
        entry
            .chat
            .insert("id".to_string(), Value::String(entry.new_id));
        let normalized_chat = with_entity_defaults("chats", Value::Object(entry.chat))?;
        chats_to_create.push((normalized_chat, entry.messages));
    }

    let mut created_chat_ids = Vec::new();
    let mut created_message_ids = Vec::new();
    let mut created_chats = Vec::with_capacity(chats_to_create.len());
    let mut messages_imported = 0usize;

    let result = (|| -> AppResult<Value> {
        for (chat_payload, raw_messages) in chats_to_create {
            let created_chat = state.storage.create("chats", chat_payload)?;
            let chat_id = created_record_id(&created_chat, "chat")?;
            created_chat_ids.push(chat_id.clone());

            let mut message_batch = Vec::with_capacity(raw_messages.len());
            for raw_message in raw_messages {
                let mut message = ensure_object(raw_message)?;
                message.remove("id");
                message.remove("rowid");
                message.remove("swipeCount");
                message.remove("swipePreviews");
                message.insert("chatId".to_string(), Value::String(chat_id.clone()));
                let role = imported_jsonl_message_role(&Value::Object(message.clone()));
                message.insert("role".to_string(), Value::String(role.to_string()));
                message_batch.push(Value::Object(message));
            }

            if !message_batch.is_empty() {
                let created_messages = create_messages(state, message_batch)?;
                for created_message in &created_messages {
                    if let Some(message_id) = created_message.get("id").and_then(Value::as_str) {
                        created_message_ids.push(message_id.to_string());
                    }
                }
                messages_imported += created_messages.len();
            }

            created_chats.push(created_chat);
        }

        flush_import_writes(state)?;
        Ok(json!({
            "success": true,
            "format": "marinara-chat-bulk",
            "count": created_chats.len(),
            "messagesImported": messages_imported,
            "chats": created_chats,
        }))
    })();

    result.map_err(|error| {
        let mut rollback_errors = Vec::new();
        if !created_message_ids.is_empty() {
            rollback_created_records_collect(
                state,
                "messages",
                &created_message_ids,
                &mut rollback_errors,
            );
        }
        if !created_chat_ids.is_empty() {
            rollback_created_records_collect(
                state,
                "chats",
                &created_chat_ids,
                &mut rollback_errors,
            );
        }
        append_marinara_rollback_errors(error, "Marinara chat bulk import", rollback_errors)
    })
}
