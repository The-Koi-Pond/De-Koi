use super::{
    agents, avatars, canonical_memory, character_version_media, characters, chats,
    connection_secrets, contracts, customization, entity_images, game_state_snapshots,
    integrations, knowledge_edges, lorebook_images, managed_thumbnails, media_uploads,
    memory_maintenance, message_swipes, personas, prompts, shared, sprites,
};
use crate::builtins::is_protected_record;
use crate::performance_diagnostics::{approx_json_bytes, log_span};
use crate::state::AppState;
use marinara_core::{ensure_object, new_id, now_iso, AppError};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::time::Instant;
#[cfg(feature = "desktop")]
use tauri::State;

type LorebookEntryAtomicRows<'a> = (&'a mut Vec<Value>, &'a mut Vec<Value>);
type LorebookMetadataAtomicRows<'a> = (&'a mut Vec<Value>, &'a mut Vec<Value>, &'a mut Vec<Value>);
type LorebookDeleteAtomicRows<'a> = (
    &'a mut Vec<Value>,
    &'a mut Vec<Value>,
    &'a mut Vec<Value>,
    &'a mut Vec<Value>,
    &'a mut Vec<Value>,
);
type LorebookFolderDeleteAtomicRows<'a> =
    (&'a mut Vec<Value>, &'a mut Vec<Value>, &'a mut Vec<Value>);
type ChatFolderDeleteAtomicRows<'a> = (&'a mut Vec<Value>, &'a mut Vec<Value>);

#[derive(Clone)]
struct LorebookFolderReorderRow {
    lorebook_id: Option<String>,
    parent_id: Option<String>,
    order: i64,
}

struct StorageWhereIn {
    field: String,
    values: HashSet<String>,
}

#[path = "entities/delete.rs"]
mod delete;
#[path = "entities/duplicate.rs"]
mod duplicate;
#[path = "entities/list_helpers.rs"]
mod list_helpers;
#[path = "entities/normalization.rs"]
mod normalization;
#[path = "entities/support.rs"]
mod support;

#[cfg(test)]
use delete::chat_folder_delete_atomic_rows;
pub(crate) use delete::{
    connection_folder_reorder_inner, connection_move_inner, delete_chats_with_options,
    delete_entity, delete_entity_with_options, lorebook_entry_reorder_inner,
    lorebook_folder_reorder_inner,
};
pub(crate) use duplicate::duplicate_entity;

use delete::*;
use duplicate::*;
use list_helpers::*;
use normalization::*;
use support::*;

#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn storage_list(
    state: State<'_, AppState>,
    entity: String,
    options: Option<Value>,
) -> Result<Value, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || storage_list_inner(&state, entity, options))
        .await
        .map_err(|error| AppError::new("task_join_error", error.to_string()))?
}

pub(crate) fn storage_list_inner(
    state: &AppState,
    entity: String,
    options: Option<Value>,
) -> Result<Value, AppError> {
    let started_at = Instant::now();
    let read_mode = storage_read_mode(options.as_ref());
    let result = storage_list_inner_impl(state, entity.clone(), options);
    log_storage_operation(&entity, "list", read_mode, started_at, &result);
    result
}
fn storage_list_inner_impl(
    state: &AppState,
    entity: String,
    options: Option<Value>,
) -> Result<Value, AppError> {
    validate_storage_entity(&entity)?;
    customization::repair_invalid_activation_flags(state, &entity)?;
    if options
        .as_ref()
        .and_then(|value| value.get("limit"))
        .and_then(Value::as_u64)
        .is_some_and(|limit| limit > 100)
        && entity != "messages"
        && entity != "chats"
    {
        return Err(AppError::invalid_input(
            "storage_list page limit cannot exceed 100",
        ));
    }
    let where_in = storage_where_in(options.as_ref())?;
    let filters = options
        .as_ref()
        .and_then(|value| value.get("filters"))
        .and_then(Value::as_object);
    let projection_fields = shared::projection_fields(options.as_ref());
    let empty_filters = filters.is_none_or(|filters| filters.is_empty());
    if where_in.is_some() && !empty_filters {
        return Err(AppError::invalid_input(
            "storage_list whereIn cannot be combined with filters",
        ));
    }
    let has_search = shared::has_storage_search(options.as_ref());
    if entity == "chats" && where_in.is_none() && empty_filters && !has_search {
        if let Some(fields) = projection_fields
            .as_ref()
            .filter(|fields| !fields.is_empty())
        {
            let order_by = options
                .as_ref()
                .and_then(|value| value.get("orderBy"))
                .and_then(Value::as_str)
                .map(str::trim);
            let limit = options
                .as_ref()
                .and_then(|value| value.get("limit"))
                .and_then(Value::as_u64)
                .map(|value| value as usize);
            if order_by == Some("updatedAt") && limit.is_some() {
                let descending = options
                    .as_ref()
                    .and_then(|value| value.get("descending"))
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                return Ok(Value::Array(state.storage.list_chat_summaries(
                    fields,
                    shared::projection_field_selections(options.as_ref()),
                    descending,
                    limit,
                )?));
            }
        }
    }
    let mut rows = match (entity.as_str(), filters, where_in.as_ref()) {
        (_, _, Some(where_in)) if where_in.values.is_empty() => Vec::new(),
        (_, _, Some(where_in))
            if has_search
                && projection_fields
                    .as_ref()
                    .is_some_and(|fields| !fields.is_empty()) =>
        {
            let search_projection_fields = shared::search_projection_fields(options.as_ref());
            let search_projection_field_selections =
                shared::search_projection_field_selections(options.as_ref());
            let read_projection_fields = storage_list_projection_fields_for_read(
                &entity,
                &search_projection_fields,
                options.as_ref(),
            );
            state.storage.list_projected_where_in(
                &entity,
                &where_in.field,
                &where_in.values,
                &read_projection_fields,
                &search_projection_field_selections,
            )?
        }
        (_, _, Some(where_in))
            if projection_fields
                .as_ref()
                .is_some_and(|fields| !fields.is_empty()) =>
        {
            let read_projection_fields = storage_list_projection_fields_for_read(
                &entity,
                projection_fields.as_deref().unwrap_or(&[]),
                options.as_ref(),
            );
            state.storage.list_projected_where_in(
                &entity,
                &where_in.field,
                &where_in.values,
                &read_projection_fields,
                shared::projection_field_selections(options.as_ref()),
            )?
        }
        (_, _, Some(where_in)) => {
            state
                .storage
                .list_where_in(&entity, &where_in.field, &where_in.values)?
        }
        ("messages", Some(filters), None)
            if filters.len() == 1 && filters.get("chatId").and_then(Value::as_str).is_some() =>
        {
            let chat_id = filters
                .get("chatId")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if !has_search {
                if let Some((limit, before, raw_offset)) = message_page_options(options.as_ref()) {
                    if let Some(fields) = projection_fields
                        .as_ref()
                        .filter(|fields| !fields.is_empty())
                    {
                        state.storage.list_messages_for_chat_page_projected(
                            chat_id,
                            limit,
                            before.as_deref(),
                            raw_offset,
                            &message_projection_fields_for_materialization(
                                fields,
                                options.as_ref(),
                            ),
                            shared::projection_field_selections(options.as_ref()),
                        )?
                    } else {
                        state.storage.list_messages_for_chat_page(
                            chat_id,
                            limit,
                            before.as_deref(),
                            raw_offset,
                        )?
                    }
                } else if message_id_projection_only(options.as_ref()) {
                    state.storage.list_message_ids_for_chat(chat_id)?
                } else if let Some(fields) = projection_fields
                    .as_ref()
                    .filter(|fields| !fields.is_empty())
                {
                    state.storage.list_messages_for_chat_projected(
                        chat_id,
                        &message_projection_fields_for_materialization(fields, options.as_ref()),
                        shared::projection_field_selections(options.as_ref()),
                    )?
                } else {
                    state.storage.list_messages_for_chat(chat_id)?
                }
            } else {
                state.storage.list_messages_for_chat(chat_id)?
            }
        }
        (_, _, None)
            if empty_filters
                && has_search
                && projection_fields
                    .as_ref()
                    .is_some_and(|fields| !fields.is_empty()) =>
        {
            let search_projection_fields = shared::search_projection_fields(options.as_ref());
            let search_projection_field_selections =
                shared::search_projection_field_selections(options.as_ref());
            let read_projection_fields = storage_list_projection_fields_for_read(
                &entity,
                &search_projection_fields,
                options.as_ref(),
            );
            state.storage.list_projected(
                &entity,
                &read_projection_fields,
                &search_projection_field_selections,
            )?
        }
        (_, _, None)
            if empty_filters
                && !has_search
                && projection_fields
                    .as_ref()
                    .is_some_and(|fields| !fields.is_empty()) =>
        {
            let read_projection_fields = storage_list_projection_fields_for_read(
                &entity,
                projection_fields.as_deref().unwrap_or(&[]),
                options.as_ref(),
            );
            state.storage.list_projected(
                &entity,
                &read_projection_fields,
                shared::projection_field_selections(options.as_ref()),
            )?
        }
        (_, Some(filters), None)
            if !filters.is_empty()
                && has_search
                && projection_fields
                    .as_ref()
                    .is_some_and(|fields| !fields.is_empty()) =>
        {
            let search_projection_fields = shared::search_projection_fields(options.as_ref());
            let search_projection_field_selections =
                shared::search_projection_field_selections(options.as_ref());
            let read_projection_fields = storage_list_projection_fields_for_read(
                &entity,
                &search_projection_fields,
                options.as_ref(),
            );
            state.storage.list_projected_where(
                &entity,
                filters,
                &read_projection_fields,
                &search_projection_field_selections,
            )?
        }
        (_, Some(filters), None)
            if !filters.is_empty()
                && !has_search
                && projection_fields
                    .as_ref()
                    .is_some_and(|fields| !fields.is_empty()) =>
        {
            let read_projection_fields = storage_list_projection_fields_for_read(
                &entity,
                projection_fields.as_deref().unwrap_or(&[]),
                options.as_ref(),
            );
            state.storage.list_projected_where(
                &entity,
                filters,
                &read_projection_fields,
                shared::projection_field_selections(options.as_ref()),
            )?
        }
        (_, Some(filters), None) if !filters.is_empty() => {
            state.storage.list_where(&entity, filters)?
        }
        _ => state.storage.list(&entity)?,
    };
    if entity == "app-settings" {
        rows.retain(|row| {
            !row.get("id")
                .and_then(Value::as_str)
                .is_some_and(connection_secrets::is_reserved_app_settings_id)
        });
    }
    let message_materialization = message_swipes::MessageSwipeMaterialization::for_message_output(
        options.as_ref(),
        has_search,
    );
    let materialized_message_swipes_for_search = entity == "messages" && has_search;
    if materialized_message_swipes_for_search {
        message_swipes::materialize_messages_for_output(state, &mut rows, message_materialization)?;
    }
    shared::apply_storage_search(&mut rows, options.as_ref());

    let order_by = options
        .as_ref()
        .and_then(|value| value.get("orderBy"))
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty());
    let descending = options
        .as_ref()
        .and_then(|value| value.get("descending"))
        .and_then(Value::as_bool)
        .unwrap_or(false);

    rows.sort_by(|a, b| {
        let ordering = match order_by {
            Some(field) => compare_json_values(a.get(field), b.get(field)),
            None => compare_json_values(
                a.get("sortOrder")
                    .or_else(|| a.get("order"))
                    .or_else(|| a.get("createdAt")),
                b.get("sortOrder")
                    .or_else(|| b.get("order"))
                    .or_else(|| b.get("createdAt")),
            ),
        };
        let ordering = if descending {
            ordering.reverse()
        } else {
            ordering
        };
        ordering.then_with(|| {
            let id_ordering = compare_json_values(a.get("id"), b.get("id"));
            if descending {
                id_ordering.reverse()
            } else {
                id_ordering
            }
        })
    });

    if entity == "messages" {
        apply_message_pagination(&mut rows, options.as_ref());
        if !materialized_message_swipes_for_search {
            message_swipes::materialize_messages_for_output(
                state,
                &mut rows,
                message_materialization,
            )?;
        }
        for row in &mut rows {
            if !message_materialization.include_swipes {
                if let Some(object) = row.as_object_mut() {
                    object.remove("swipes");
                }
            }
            shared::synthesize_legacy_prompt_snapshot(row);
        }
        return Ok(Value::Array(shared::project_list_rows(
            rows,
            options.as_ref(),
        )));
    }

    if entity == "agents" {
        agents::normalize_agent_rows_for_read(&mut rows);
    }

    if entity == "connections" {
        connection_secrets::mask_connection_rows_for_read(&mut rows);
    }

    if let (Some(order_field), Some(before)) = (
        order_by,
        options
            .as_ref()
            .and_then(|value| value.get("before"))
            .and_then(Value::as_str),
    ) {
        if let Some((cursor_value, cursor_id)) = before.rsplit_once('|') {
            if rows
                .iter()
                .any(|row| row.get(order_field).is_some_and(|value| !value.is_string()))
            {
                return Err(AppError::invalid_input(
                    "storage_list before cursor requires a string orderBy field",
                ));
            }
            rows.retain(|row| {
                let value_ordering = compare_json_values(
                    row.get(order_field),
                    Some(&Value::String(cursor_value.into())),
                );
                let cursor_ordering = value_ordering.then_with(|| {
                    compare_json_values(row.get("id"), Some(&Value::String(cursor_id.into())))
                });
                if descending {
                    cursor_ordering.is_lt()
                } else {
                    cursor_ordering.is_gt()
                }
            });
        }
    }

    if let Some(limit) = options
        .as_ref()
        .and_then(|value| value.get("limit"))
        .and_then(Value::as_u64)
        .map(|value| value as usize)
    {
        rows.truncate(limit);
    }

    Ok(Value::Array(shared::project_list_rows(
        rows,
        options.as_ref(),
    )))
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn lorebook_entries_list_by_lorebook_ids(
    state: State<'_, AppState>,
    lorebook_ids: Vec<String>,
) -> Result<Value, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        lorebook_entries_list_by_lorebook_ids_inner(&state, lorebook_ids)
    })
    .await
    .map_err(|error| AppError::new("task_join_error", error.to_string()))?
}

pub(crate) fn lorebook_entries_list_by_lorebook_ids_inner(
    state: &AppState,
    lorebook_ids: Vec<String>,
) -> Result<Value, AppError> {
    let lorebook_ids: HashSet<String> = lorebook_ids
        .into_iter()
        .map(|id| id.trim().to_string())
        .filter(|id| !id.is_empty())
        .collect();
    if lorebook_ids.is_empty() {
        return Ok(Value::Array(Vec::new()));
    }
    let mut rows = state
        .storage
        .list_where_in("lorebook-entries", "lorebookId", &lorebook_ids)?;
    rows.sort_by(|a, b| {
        compare_json_values(
            a.get("sortOrder")
                .or_else(|| a.get("order"))
                .or_else(|| a.get("createdAt")),
            b.get("sortOrder")
                .or_else(|| b.get("order"))
                .or_else(|| b.get("createdAt")),
        )
    });
    Ok(Value::Array(rows))
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn storage_get(
    state: State<'_, AppState>,
    entity: String,
    id: String,
    options: Option<Value>,
) -> Result<Value, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || storage_get_inner(&state, entity, id, options))
        .await
        .map_err(|error| AppError::new("task_join_error", error.to_string()))?
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn prompt_preset_bundle(
    state: State<'_, AppState>,
    preset_id: String,
) -> Result<Value, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || prompts::prompt_preset_bundle(&state, &preset_id))
        .await
        .map_err(|error| AppError::new("task_join_error", error.to_string()))?
}

pub(crate) fn storage_get_inner(
    state: &AppState,
    entity: String,
    id: String,
    options: Option<Value>,
) -> Result<Value, AppError> {
    let started_at = Instant::now();
    let read_mode = storage_read_mode(options.as_ref());
    let result = storage_get_inner_impl(state, entity.clone(), id, options);
    log_storage_operation(&entity, "get", read_mode, started_at, &result);
    result
}
fn storage_get_inner_impl(
    state: &AppState,
    entity: String,
    id: String,
    options: Option<Value>,
) -> Result<Value, AppError> {
    validate_storage_entity(&entity)?;
    if entity == "app-settings" && connection_secrets::is_reserved_app_settings_id(&id) {
        return Err(AppError::invalid_input(
            "Reserved app settings cannot be accessed through generic storage commands",
        ));
    }
    let projection_fields = shared::projection_fields(options.as_ref());
    let mut value = if let Some(fields) = projection_fields
        .as_ref()
        .filter(|fields| !fields.is_empty())
    {
        let read_fields = storage_get_projection_fields_for_read(&entity, fields, options.as_ref());
        state
            .storage
            .get_projected(
                &entity,
                &id,
                &read_fields,
                shared::projection_field_selections(options.as_ref()),
            )?
            .unwrap_or(Value::Null)
    } else {
        state.storage.get(&entity, &id)?.unwrap_or(Value::Null)
    };
    if entity == "messages" {
        message_swipes::materialize_message_for_output(
            state,
            &mut value,
            message_swipes::MessageSwipeMaterialization::for_message_output(
                options.as_ref(),
                false,
            ),
        )?;
    }
    if entity == "agents" {
        agents::normalize_agent_record_for_read(&mut value);
    }
    if entity == "connections" {
        connection_secrets::mask_connection_for_read(&mut value);
    }
    Ok(shared::project_record(value, options.as_ref()))
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn storage_create(
    state: State<'_, AppState>,
    entity: String,
    value: Value,
) -> Result<Value, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || storage_create_inner(&state, entity, value))
        .await
        .map_err(|error| AppError::new("task_join_error", error.to_string()))?
}

pub(crate) fn storage_create_inner(
    state: &AppState,
    entity: String,
    value: Value,
) -> Result<Value, AppError> {
    let started_at = Instant::now();
    let result = storage_create_inner_impl(state, entity.clone(), value);
    log_storage_operation(&entity, "create", "write", started_at, &result);
    result
}
fn storage_create_inner_impl(
    state: &AppState,
    entity: String,
    value: Value,
) -> Result<Value, AppError> {
    validate_storage_entity(&entity)?;
    reject_message_swipe_mutation(&entity)?;
    if entity == "app-settings"
        && value
            .get("id")
            .and_then(Value::as_str)
            .is_some_and(connection_secrets::is_reserved_app_settings_id)
    {
        return Err(AppError::invalid_input(
            "Reserved app settings cannot be created through generic storage commands",
        ));
    }
    if entity == "character-versions" {
        character_version_media::reject_inline_character_version_media(&value)?;
        validate_character_version_write(&value, true)?;
    }
    validate_chat_folder_for_create(state, &entity, &value)?;
    validate_connection_folder_for_create(state, &entity, &value)?;
    validate_library_folder_for_create(state, &entity, &value)?;
    validate_library_item_folder_for_create(state, &entity, &value)?;
    validate_lorebook_entry_folder_for_create(state, &entity, &value)?;
    validate_lorebook_folder_for_create(state, &entity, &value)?;
    validate_gallery_folder_for_create(state, &entity, &value)?;
    if entity == "extensions" {
        let prepared = prepare_entity_for_create(state, &entity, value)?;
        customization::validate_extension_create(&prepared)?;
        return state.storage.create(&entity, prepared);
    }
    if entity == "messages" {
        return Ok(shared::project_timeline_message(
            message_swipes::create_message(
                state,
                prepare_entity_for_create(state, &entity, value)?,
            )?,
        ));
    }
    if entity == "chat-folders" {
        return create_chat_folder(state, value);
    }
    if entity == "connection-folders" {
        return create_connection_folder(state, value);
    }
    if entity == "lorebook-folders" {
        return create_lorebook_folder_with_append_order(state, value);
    }
    let should_remove_prepared_gallery_file = gallery_create_persists_inline_image(&entity, &value);
    let prepared = prepare_entity_for_create(state, &entity, value)?;
    if entity == "themes" {
        customization::validate_theme_create(&prepared)?;
    }
    if entity == "lorebook-entries" {
        return create_lorebook_entry_with_character_book_sync(state, prepared);
    }
    let create_result = if should_remove_prepared_gallery_file {
        state.storage.create_immediate(&entity, prepared.clone())
    } else {
        state.storage.create(&entity, prepared.clone())
    };
    let created = match create_result {
        Ok(created) => created,
        Err(error) => {
            if should_remove_prepared_gallery_file {
                remove_gallery_file(state, &prepared);
            }
            return Err(error);
        }
    };
    if entity == "character-versions" {
        prune_character_version_write(state, &created)?;
    }
    if entity == "connections" {
        clear_other_default_connections(state, &created)?;
        clear_other_default_agent_connections(state, &created)?;
        let mut masked = created;
        connection_secrets::mask_connection_for_read(&mut masked);
        return Ok(masked);
    }
    Ok(created)
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn storage_update(
    state: State<'_, AppState>,
    entity: String,
    id: String,
    patch: Value,
) -> Result<Value, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || storage_update_inner(&state, entity, id, patch))
        .await
        .map_err(|error| AppError::new("task_join_error", error.to_string()))?
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn chat_update_if_unchanged(
    state: State<'_, AppState>,
    chat_id: String,
    expected: Value,
    patch: Value,
) -> Result<Value, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        chat_update_if_unchanged_inner(&state, chat_id, expected, patch)
    })
    .await
    .map_err(|error| AppError::new("task_join_error", error.to_string()))?
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn app_settings_update_if_unchanged(
    state: State<'_, AppState>,
    id: String,
    expected_value: Value,
    value: Value,
) -> Result<Value, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        app_settings_update_if_unchanged_inner(&state, id, expected_value, value)
    })
    .await
    .map_err(|error| AppError::new("task_join_error", error.to_string()))?
}

/// Replaces an app-settings row's `value` only if it still equals
/// `expected_value`, the value the caller read. The comparison and the write
/// happen under the storage write lock, so a concurrent settings write is never
/// silently replaced: the caller gets `updated: false` with the current record
/// and can re-apply its change on top of it.
pub(crate) fn app_settings_update_if_unchanged_inner(
    state: &AppState,
    id: String,
    expected_value: Value,
    value: Value,
) -> Result<Value, AppError> {
    if connection_secrets::is_reserved_app_settings_id(&id) {
        return Err(AppError::invalid_input(
            "Reserved app settings cannot be modified through generic storage commands",
        ));
    }
    let patch = shared::normalize_update_patch("app-settings", json!({ "value": value }))?;
    let next_value = patch.get("value").cloned().unwrap_or(Value::Null);
    let updated = state.storage.patch_if("app-settings", &id, |row| {
        if row.get("value").cloned().unwrap_or(Value::Null) != expected_value {
            return Ok(false);
        }
        row.insert("value".to_string(), next_value.clone());
        Ok(true)
    })?;
    let was_updated = updated.is_some();
    let record = match updated {
        Some(record) => record,
        None => state
            .storage
            .get("app-settings", &id)?
            .ok_or_else(|| AppError::not_found(format!("app-settings/{id} was not found")))?,
    };
    Ok(json!({ "updated": was_updated, "record": record }))
}

/// The review states a stored Lorebook Keeper proposal moves between once a
/// client decides it (the engine writes the others when it stores the run).
const KEEPER_REVIEW_STATUSES: &[&str] = &["pending", "applying", "applied", "rejected"];

/// One requested move of a stored Keeper proposal's review status.
pub(crate) struct KeeperReviewUpdate {
    pub run_id: String,
    pub update_index: usize,
    pub expected_statuses: Vec<String>,
    pub status: String,
    /// Required to claim (`applying`); the claim's owner passes it again to settle or release.
    pub claim_id: Option<String>,
    /// Lets another client take over an `applying` claim at least this old (its tab is gone).
    pub stale_after_ms: Option<u64>,
}

#[cfg(feature = "desktop")]
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn agent_run_keeper_review_update(
    state: State<'_, AppState>,
    run_id: String,
    update_index: usize,
    expected_statuses: Vec<String>,
    status: String,
    claim_id: Option<String>,
    stale_after_ms: Option<u64>,
) -> Result<Value, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        agent_run_keeper_review_update_inner(
            &state,
            KeeperReviewUpdate {
                run_id,
                update_index,
                expected_statuses,
                status,
                claim_id,
                stale_after_ms,
            },
        )
    })
    .await
    .map_err(|error| AppError::new("task_join_error", error.to_string()))?
}

fn epoch_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0)
}

/// Moves one Lorebook Keeper proposal stored on an agent run (its
/// `resultData.updates[update_index].reviewStatus`) to `status`, only if it is
/// still one of `expected_statuses`. The check and the write happen under the
/// storage write lock, so two clients deciding the same proposal can't both
/// win: the loser gets `updated: false` and the status it lost to.
///
/// An `applying` proposal is claimed by one client (`claim_id`). Only that
/// client can move it on, unless the claim is older than `stale_after_ms`
/// (the client is gone), so two approvals never apply it at the same time.
pub(crate) fn agent_run_keeper_review_update_inner(
    state: &AppState,
    request: KeeperReviewUpdate,
) -> Result<Value, AppError> {
    let KeeperReviewUpdate {
        run_id,
        update_index,
        expected_statuses,
        status,
        claim_id,
        stale_after_ms,
    } = request;
    let known = |value: &str| KEEPER_REVIEW_STATUSES.contains(&value);
    if !known(&status) {
        return Err(AppError::invalid_input(format!(
            "Unknown Lorebook Keeper review status: {status}"
        )));
    }
    if expected_statuses.is_empty() || !expected_statuses.iter().all(|value| known(value)) {
        return Err(AppError::invalid_input(
            "expectedStatuses must list known Lorebook Keeper review statuses",
        ));
    }
    let claim_id = claim_id.filter(|value| !value.trim().is_empty());
    if status == "applying" && claim_id.is_none() {
        return Err(AppError::invalid_input(
            "Claiming a Lorebook Keeper proposal needs a claimId",
        ));
    }
    let now = epoch_ms();
    let mut current = String::new();
    let updated = state.storage.patch_if("agent-runs", &run_id, |row| {
        let proposal = row
            .get_mut("resultData")
            .and_then(Value::as_object_mut)
            .and_then(|data| data.get_mut("updates"))
            .and_then(Value::as_array_mut)
            .and_then(|updates| updates.get_mut(update_index))
            .and_then(Value::as_object_mut)
            .ok_or_else(|| {
                AppError::not_found(format!(
                    "agent-runs/{run_id} has no Lorebook Keeper proposal {update_index}"
                ))
            })?;
        current = proposal
            .get("reviewStatus")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        if !expected_statuses
            .iter()
            .any(|expected| expected == &current)
        {
            return Ok(false);
        }
        if current == "applying" {
            let owns_claim = claim_id.is_some()
                && proposal.get("reviewClaimId").and_then(Value::as_str) == claim_id.as_deref();
            let claimed_at = proposal
                .get("reviewClaimedAt")
                .and_then(Value::as_u64)
                .unwrap_or(0);
            let claim_is_stale = stale_after_ms
                .is_some_and(|stale_after| now.saturating_sub(claimed_at) >= stale_after);
            if !owns_claim && !claim_is_stale {
                return Ok(false);
            }
        }
        proposal.insert("reviewStatus".to_string(), Value::String(status.clone()));
        if status == "applying" {
            let claim = claim_id.clone().unwrap_or_default();
            proposal.insert("reviewClaimId".to_string(), Value::String(claim));
            proposal.insert("reviewClaimedAt".to_string(), json!(now));
        } else {
            proposal.remove("reviewClaimId");
            proposal.remove("reviewClaimedAt");
        }
        Ok(true)
    })?;
    Ok(match updated {
        Some(_) => json!({ "updated": true, "status": status }),
        None => json!({ "updated": false, "status": current }),
    })
}

fn validate_conditional_chat_update_scope(label: &str, value: &Value) -> Result<(), AppError> {
    let fields = value.as_object().ok_or_else(|| {
        AppError::invalid_input(format!("Conditional chat {label} must be an object"))
    })?;
    for (field, field_value) in fields {
        match field.as_str() {
            "promptPresetId" => {}
            "metadata" => {
                let metadata = field_value.as_object().ok_or_else(|| {
                    AppError::invalid_input(format!(
                        "Conditional chat {label} metadata must be an object"
                    ))
                })?;
                for metadata_field in metadata.keys() {
                    if !matches!(
                        metadata_field.as_str(),
                        "activeAgentIds"
                            | "background"
                            | "agentConnectionOverrides"
                            | "agentRunIntervalOverrides"
                            | "enableAgents"
                            | "enableMemoryRecall"
                            | "fanficEditor"
                            | "fanficLedger"
                            | "fanficQuality"
                            | "roleplayCampaign"
                            | "roleplayContinuityDirector"
                            | "roleplayWorkflowApplication"
                            | "roleplayWorldTick"
                    ) {
                        return Err(AppError::invalid_input(format!(
                            "Conditional chat {label} does not support metadata.{metadata_field}"
                        )));
                    }
                }
            }
            _ => {
                return Err(AppError::invalid_input(format!(
                    "Conditional chat {label} does not support {field}"
                )));
            }
        }
    }
    Ok(())
}

pub(crate) fn chat_update_if_unchanged_inner(
    state: &AppState,
    chat_id: String,
    expected: Value,
    patch: Value,
) -> Result<Value, AppError> {
    validate_conditional_chat_update_scope("expected values", &expected)?;
    validate_conditional_chat_update_scope("patch", &patch)?;
    validate_chat_folder_for_patch(state, "chats", &chat_id, &patch)?;
    let normalized_patch = shared::normalize_update_patch("chats", patch)?;
    let normalized_patch = normalize_chat_for_update("chats", normalized_patch)?;
    patch_chat_record_if_unchanged(state, &chat_id, expected, normalized_patch)
}

pub(crate) fn storage_update_inner(
    state: &AppState,
    entity: String,
    id: String,
    patch: Value,
) -> Result<Value, AppError> {
    let started_at = Instant::now();
    let result = storage_update_inner_impl(state, entity.clone(), id, patch);
    log_storage_operation(&entity, "update", "write", started_at, &result);
    result
}
fn storage_update_inner_impl(
    state: &AppState,
    entity: String,
    id: String,
    patch: Value,
) -> Result<Value, AppError> {
    validate_storage_entity(&entity)?;
    reject_message_swipe_mutation(&entity)?;
    if entity == "app-settings" && connection_secrets::is_reserved_app_settings_id(&id) {
        return Err(AppError::invalid_input(
            "Reserved app settings cannot be modified through generic storage commands",
        ));
    }
    if let Some(patch_id) = patch.get("id").and_then(Value::as_str) {
        if patch_id != id {
            return Err(AppError::invalid_input(
                "Entity id cannot be changed through storage_update",
            ));
        }
    } else if patch.get("id").is_some() {
        return Err(AppError::invalid_input(
            "Entity id cannot be changed through storage_update",
        ));
    }
    if entity == "character-versions" {
        character_version_media::reject_inline_character_version_media(&patch)?;
        validate_character_version_write(&patch, false)?;
        if patch
            .as_object()
            .is_some_and(|object| object.contains_key("characterId"))
        {
            let existing = state
                .storage
                .get(&entity, &id)?
                .ok_or_else(|| AppError::new("not_found", "Character version not found"))?;
            let existing_owner = existing
                .get("characterId")
                .and_then(Value::as_str)
                .filter(|owner| !owner.is_empty());
            let requested_owner = patch
                .get("characterId")
                .and_then(Value::as_str)
                .filter(|owner| !owner.is_empty());
            if requested_owner != existing_owner {
                return Err(AppError::invalid_input(
                    "Character version characterId cannot be changed or removed",
                ));
            }
        }
    }
    if entity == "messages" {
        let updated = chats::patch_message_update_with_memory_prune(state, &id, patch)?;
        return Ok(shared::project_timeline_message(updated));
    }
    if entity == "characters" {
        return characters::update_character(state, &id, patch);
    }
    if entity == "chat-presets" {
        return patch_chat_preset(state, &id, patch);
    }
    if entity == "chat-folders" {
        return patch_chat_folder(state, &id, patch);
    }
    validate_chat_folder_for_patch(state, &entity, &id, &patch)?;
    validate_connection_folder_for_patch(state, &entity, &patch)?;
    validate_library_folder_for_patch(state, &entity, &patch)?;
    validate_library_item_folder_for_patch(state, &entity, &patch)?;
    validate_lorebook_entry_folder_for_patch(state, &entity, &id, &patch)?;
    validate_lorebook_folder_for_patch(state, &entity, &id, &patch)?;
    validate_gallery_folder_for_patch(state, &entity, &patch)?;
    if entity == "extensions" {
        let patch = shared::normalize_extension_for_update(patch)?;
        return state.storage.patch_with(
            &entity,
            &id,
            patch,
            customization::enforce_extension_update,
        );
    }
    let normalized_patch = shared::normalize_update_patch(&entity, patch)?;
    let normalized_patch = normalize_chat_for_update(&entity, normalized_patch)?;
    let normalized_patch = normalize_library_folder_for_update(&entity, normalized_patch)?;
    let normalized_patch = normalize_library_item_folder_for_update(&entity, normalized_patch)?;
    let normalized_patch = normalize_lorebook_entry_for_update(&entity, normalized_patch)?;
    if entity == "lorebook-entries" {
        return update_lorebook_entry_with_character_book_sync(state, &id, normalized_patch);
    }
    if entity == "lorebooks" {
        return update_lorebook_with_character_book_sync(state, &id, normalized_patch);
    }
    let unpins_character_version = if entity == "character-versions"
        && normalized_patch.get("pinned") == Some(&Value::Bool(false))
    {
        state
            .storage
            .get(&entity, &id)?
            .is_some_and(|row| row.get("pinned") == Some(&Value::Bool(true)))
    } else {
        false
    };
    let updates_chat_memories = entity == "chats" && normalized_patch.get("memories").is_some();
    let updated = if entity == "themes" {
        state.storage.patch_with(
            &entity,
            &id,
            normalized_patch,
            customization::enforce_theme_update,
        )?
    } else if entity == "connections" {
        connection_secrets::patch_connection(state, &id, normalized_patch)?
    } else if entity == "chats" {
        patch_chat_record(state, &id, normalized_patch)?
    } else {
        state.storage.patch(&entity, &id, normalized_patch)?
    };
    if unpins_character_version {
        prune_character_version_write(state, &updated)?;
    }
    if entity == "connections" {
        clear_other_default_connections(state, &updated)?;
        clear_other_default_agent_connections(state, &updated)?;
    }
    if updates_chat_memories {
        let mut scope_kinds = updated
            .get("memories")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|memory| {
                if memory.get("scopeType").and_then(Value::as_str) == Some("scene") {
                    "scene"
                } else {
                    "chat"
                }
            })
            .collect::<HashSet<_>>();
        if scope_kinds.is_empty() {
            scope_kinds.insert("chat");
        }
        for kind in scope_kinds {
            memory_maintenance::jobs::enqueue_memory_maintenance(
                state,
                memory_maintenance::jobs::target(
                    memory_maintenance::contracts::CleanupStore::Chat,
                    kind,
                    &id,
                ),
                memory_maintenance::jobs::Trigger::Command,
            )?;
        }
    }
    Ok(updated)
}

fn prune_character_version_write(state: &AppState, row: &Value) -> Result<(), AppError> {
    let character_id = row
        .get("characterId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            AppError::invalid_input("Character version requires a non-empty characterId")
        })?;
    let ids = std::collections::HashSet::from([character_id.to_string()]);
    crate::storage_commands::character_version_retention::prune_character_versions(
        state,
        Some(&ids),
    )
    .map(|_| ())
}

fn validate_character_version_write(
    value: &Value,
    require_character_id: bool,
) -> Result<(), AppError> {
    let object = value
        .as_object()
        .ok_or_else(|| AppError::invalid_input("Character version must be an object"))?;
    if object
        .get("pinned")
        .is_some_and(|value| !value.is_boolean())
    {
        return Err(AppError::invalid_input(
            "Character version pinned must be a boolean",
        ));
    }
    if require_character_id
        && object
            .get("characterId")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .is_none()
    {
        return Err(AppError::invalid_input(
            "Character version requires a non-empty characterId",
        ));
    }
    Ok(())
}

pub(crate) fn prepare_entity_for_create(
    state: &AppState,
    entity: &str,
    value: Value,
) -> Result<Value, AppError> {
    if entity == "messages" {
        return shared::with_message_create_defaults(value);
    }
    if entity == "extensions" {
        let value = shared::normalize_extension_for_create(value)?;
        return shared::with_entity_defaults(entity, value);
    }
    let value = shared::with_entity_defaults(entity, value)?;
    match entity {
        "connections" => connection_secrets::prepare_connection_for_external_create(state, value),
        "chats" => normalize_chat_for_create(value),
        "lorebook-entries" => normalize_lorebook_entry_for_create(value),
        "chat-folders" => chat_folder_defaults_for_create(value),
        "connection-folders" => connection_folder_defaults_for_create(state, value),
        "lorebook-library-folders" | "preset-folders" => library_folder_defaults_for_create(value),
        "lorebooks" | "prompts" => normalize_library_item_folder_for_create(entity, value),
        "gallery" | "character-gallery" | "persona-gallery" | "global-gallery" => {
            gallery_defaults_for_create(state, value)
        }
        _ => Ok(value),
    }
}

fn storage_read_mode(options: Option<&Value>) -> &'static str {
    if shared::projection_fields(options).is_some_and(|fields| !fields.is_empty()) {
        "projected"
    } else {
        "full"
    }
}

fn storage_result_row_count(value: &Value) -> usize {
    match value {
        Value::Array(rows) => rows.len(),
        Value::Null => 0,
        _ => 1,
    }
}

fn log_storage_operation(
    collection: &str,
    operation: &str,
    read_mode: &str,
    started_at: Instant,
    result: &Result<Value, AppError>,
) {
    // Keep diagnostics metadata-only. Do not add raw options, filters, IDs,
    // request bodies, row payloads, secrets, or full paths to this log.
    let mut fields = Map::new();
    fields.insert("collection".to_string(), json!(collection));
    fields.insert("operation".to_string(), json!(operation));
    fields.insert("readMode".to_string(), json!(read_mode));
    fields.insert("cacheHit".to_string(), json!("unknown"));
    match result {
        Ok(value) => {
            fields.insert(
                "rowCount".to_string(),
                json!(storage_result_row_count(value)),
            );
            fields.insert("approxBytes".to_string(), json!(approx_json_bytes(value)));
            log_span("storage", "storage.operation", started_at, "ok", fields);
        }
        Err(error) => {
            fields.insert("errorCode".to_string(), json!(&error.code));
            log_span("storage", "storage.operation", started_at, "error", fields);
        }
    }
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn storage_delete_chats(
    state: State<'_, AppState>,
    ids: Vec<String>,
    delete_memories: Option<bool>,
) -> Result<Value, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        delete_chats_with_options(&state, &ids, delete_memories.unwrap_or(false))
    })
    .await
    .map_err(|error| AppError::new("task_join_error", error.to_string()))?
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn storage_delete(
    state: State<'_, AppState>,
    entity: String,
    id: String,
    force: Option<bool>,
    delete_memories: Option<bool>,
) -> Result<Value, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if delete_memories.unwrap_or(false) {
            delete_entity_with_options(&state, &entity, &id, force.unwrap_or(false), true)
        } else {
            delete_entity(&state, &entity, &id, force.unwrap_or(false))
        }
    })
    .await
    .map_err(|error| AppError::new("task_join_error", error.to_string()))?
}

pub(crate) fn regex_script_reorder_inner(
    state: &AppState,
    ordered_ids: Vec<String>,
) -> Result<Value, AppError> {
    let ordered_ids = normalize_ordered_storage_ids(ordered_ids, "Regex script reorder")?;
    state
        .storage
        .update_collections_atomically(vec!["regex-scripts"], move |collections| {
            let [scripts] = collections else {
                return Err(AppError::new(
                    "storage_error",
                    "Regex script reorder expected the regex script collection",
                ));
            };
            if scripts.collection() != "regex-scripts" {
                return Err(AppError::new(
                    "storage_error",
                    "Regex script reorder received an unexpected collection",
                ));
            }
            patch_reorder_rows(scripts.rows_mut(), "regex-scripts", &ordered_ids, None)?;
            Ok(Value::Array(scripts.rows().to_vec()))
        })
}

pub(crate) fn prompt_nested_reorder_inner(
    state: &AppState,
    preset_id: &str,
    kind: &str,
    ordered_ids: Vec<String>,
) -> Result<Value, AppError> {
    let preset_id = preset_id.trim().to_string();
    if preset_id.is_empty() {
        return Err(AppError::invalid_input("presetId is required"));
    }
    let (collection, order_field) = prompt_nested_reorder_contract(kind)?;
    let ordered_ids = normalize_ordered_storage_ids(ordered_ids, "Prompt nested reorder")?;
    state
        .storage
        .update_collections_atomically(vec![collection, "prompts"], move |collections| {
            let [children, presets] = collections else {
                return Err(AppError::new(
                    "storage_error",
                    "Prompt nested reorder expected child and prompt collections",
                ));
            };
            if children.collection() != collection || presets.collection() != "prompts" {
                return Err(AppError::new(
                    "storage_error",
                    "Prompt nested reorder received an unexpected collection",
                ));
            }
            patch_reorder_rows(
                children.rows_mut(),
                collection,
                &ordered_ids,
                Some((&preset_id, "presetId")),
            )?;
            patch_prompt_order_row(presets.rows_mut(), &preset_id, order_field, &ordered_ids)?;
            Ok(Value::Array(
                children
                    .rows()
                    .iter()
                    .filter(|row| {
                        row.get("presetId").and_then(Value::as_str) == Some(preset_id.as_str())
                    })
                    .cloned()
                    .collect(),
            ))
        })
}

pub(crate) fn prompt_set_default_inner(
    state: &AppState,
    preset_id: &str,
) -> Result<Value, AppError> {
    let preset_id = preset_id.trim().to_string();
    if preset_id.is_empty() {
        return Err(AppError::invalid_input("presetId is required"));
    }
    state
        .storage
        .update_collections_atomically(vec!["prompts"], move |collections| {
            let [prompts] = collections else {
                return Err(AppError::new(
                    "storage_error",
                    "Prompt default update expected the prompt collection",
                ));
            };
            if prompts.collection() != "prompts" {
                return Err(AppError::new(
                    "storage_error",
                    "Prompt default update received an unexpected collection",
                ));
            }
            patch_single_default_row(prompts.rows_mut(), "prompts", &preset_id)
        })
}

pub(crate) fn chat_preset_set_active_inner(
    state: &AppState,
    preset_id: &str,
) -> Result<Value, AppError> {
    let preset_id = preset_id.trim().to_string();
    if preset_id.is_empty() {
        return Err(AppError::invalid_input("presetId is required"));
    }
    state
        .storage
        .update_collections_atomically(vec!["chat-presets"], move |collections| {
            let [presets] = collections else {
                return Err(AppError::new(
                    "storage_error",
                    "Chat preset active update expected the chat preset collection",
                ));
            };
            if presets.collection() != "chat-presets" {
                return Err(AppError::new(
                    "storage_error",
                    "Chat preset active update received an unexpected collection",
                ));
            }
            let mode = presets
                .rows()
                .iter()
                .find(|row| row.get("id").and_then(Value::as_str) == Some(preset_id.as_str()))
                .and_then(|row| row.get("mode"))
                .and_then(Value::as_str)
                .ok_or_else(|| {
                    AppError::not_found(format!("chat-presets/{preset_id} was not found"))
                })?
                .to_string();
            patch_single_active_chat_preset_row(presets.rows_mut(), &preset_id, &mode)
        })
}

pub(crate) fn chat_folder_reorder_inner(
    state: &AppState,
    mode: &str,
    ordered_ids: Vec<String>,
) -> Result<Value, AppError> {
    let mode = mode.trim().to_string();
    if mode.is_empty() {
        return Err(AppError::invalid_input("mode is required"));
    }
    let ordered_ids = normalize_ordered_storage_ids(ordered_ids, "Chat folder reorder")?;
    state
        .storage
        .update_collections_atomically(vec!["chat-folders"], move |collections| {
            let [folders] = collections else {
                return Err(AppError::new(
                    "storage_error",
                    "Chat folder reorder expected the chat folder collection",
                ));
            };
            if folders.collection() != "chat-folders" {
                return Err(AppError::new(
                    "storage_error",
                    "Chat folder reorder received an unexpected collection",
                ));
            }
            validate_owner_scoped_reorder_rows(
                folders.rows(),
                "chat-folders",
                &ordered_ids,
                "mode",
                &mode,
            )?;
            patch_reorder_rows(
                folders.rows_mut(),
                "chat-folders",
                &ordered_ids,
                Some((&mode, "mode")),
            )?;
            Ok(Value::Array(
                folders
                    .rows()
                    .iter()
                    .filter(|row| row.get("mode").and_then(Value::as_str) == Some(mode.as_str()))
                    .cloned()
                    .collect(),
            ))
        })
}
fn prompt_nested_reorder_contract(kind: &str) -> Result<(&'static str, &'static str), AppError> {
    match kind.trim() {
        "groups" => Ok(("prompt-groups", "groupOrder")),
        "sections" => Ok(("prompt-sections", "sectionOrder")),
        "variables" => Ok(("prompt-variables", "variableOrder")),
        _ => Err(AppError::invalid_input(
            "Unsupported prompt nested reorder kind",
        )),
    }
}

fn normalize_ordered_storage_ids(ids: Vec<String>, label: &str) -> Result<Vec<String>, AppError> {
    let mut seen = HashSet::with_capacity(ids.len());
    let mut normalized = Vec::with_capacity(ids.len());
    for raw in ids {
        let id = raw.trim().to_string();
        if id.is_empty() || !seen.insert(id.clone()) {
            return Err(AppError::invalid_input(format!(
                "{label} must include each id exactly once"
            )));
        }
        normalized.push(id);
    }
    if normalized.is_empty() {
        return Err(AppError::invalid_input(format!(
            "{label} must include at least one id"
        )));
    }
    Ok(normalized)
}

fn validate_owner_scoped_reorder_rows(
    rows: &[Value],
    collection: &str,
    ordered_ids: &[String],
    owner_field: &str,
    owner_id: &str,
) -> Result<(), AppError> {
    let existing_ids = rows
        .iter()
        .filter(|row| row.get(owner_field).and_then(Value::as_str) == Some(owner_id))
        .filter_map(|row| row.get("id").and_then(Value::as_str).map(ToOwned::to_owned))
        .collect::<HashSet<_>>();
    let ordered_id_set = ordered_ids.iter().cloned().collect::<HashSet<_>>();
    if existing_ids != ordered_id_set {
        return Err(AppError::invalid_input(format!(
            "{collection} reorder must include every existing item in {owner_id} exactly once"
        )));
    }
    Ok(())
}
fn patch_reorder_rows(
    rows: &mut [Value],
    collection: &str,
    ordered_ids: &[String],
    required_owner: Option<(&str, &str)>,
) -> Result<(), AppError> {
    for id in ordered_ids {
        let row = rows
            .iter()
            .find(|row| row.get("id").and_then(Value::as_str) == Some(id.as_str()))
            .ok_or_else(|| AppError::not_found(format!("{collection}/{id} was not found")))?;
        if let Some((owner_id, owner_field)) = required_owner {
            if row.get(owner_field).and_then(Value::as_str) != Some(owner_id) {
                return Err(AppError::invalid_input(format!(
                    "{collection}/{id} does not belong to {owner_id}"
                )));
            }
        }
    }
    let now = now_iso();
    for (index, id) in ordered_ids.iter().enumerate() {
        let row = rows
            .iter_mut()
            .find(|row| row.get("id").and_then(Value::as_str) == Some(id.as_str()))
            .ok_or_else(|| AppError::not_found(format!("{collection}/{id} was not found")))?;
        let Some(object) = row.as_object_mut() else {
            return Err(AppError::invalid_input("Stored record is not an object"));
        };
        object.insert("order".to_string(), json!(index));
        object.insert("sortOrder".to_string(), json!(index));
        object.insert("updatedAt".to_string(), Value::String(now.clone()));
    }
    Ok(())
}

fn patch_single_default_row(
    rows: &mut [Value],
    collection: &str,
    selected_id: &str,
) -> Result<Value, AppError> {
    if !rows
        .iter()
        .any(|row| row.get("id").and_then(Value::as_str) == Some(selected_id))
    {
        return Err(AppError::not_found(format!(
            "{collection}/{selected_id} was not found"
        )));
    }
    let now = now_iso();
    let mut selected = None;
    for row in rows {
        let Some(object) = row.as_object_mut() else {
            return Err(AppError::invalid_input("Stored record is not an object"));
        };
        let is_selected = object.get("id").and_then(Value::as_str) == Some(selected_id);
        object.insert("isDefault".to_string(), Value::Bool(is_selected));
        object.insert("default".to_string(), Value::Bool(is_selected));
        object.insert("updatedAt".to_string(), Value::String(now.clone()));
        if is_selected {
            selected = Some(Value::Object(object.clone()));
        }
    }
    selected.ok_or_else(|| AppError::not_found(format!("{collection}/{selected_id} was not found")))
}

fn patch_single_active_chat_preset_row(
    rows: &mut [Value],
    selected_id: &str,
    mode: &str,
) -> Result<Value, AppError> {
    let now = now_iso();
    let mut selected = None;
    for row in rows {
        if row.get("mode").and_then(Value::as_str) != Some(mode) {
            continue;
        }
        let Some(object) = row.as_object_mut() else {
            return Err(AppError::invalid_input("Stored record is not an object"));
        };
        let is_selected = object.get("id").and_then(Value::as_str) == Some(selected_id);
        object.insert("isActive".to_string(), Value::Bool(is_selected));
        object.insert("active".to_string(), Value::Bool(is_selected));
        object.insert("updatedAt".to_string(), Value::String(now.clone()));
        if is_selected {
            selected = Some(Value::Object(object.clone()));
        }
    }
    selected.ok_or_else(|| AppError::not_found(format!("chat-presets/{selected_id} was not found")))
}
fn patch_prompt_order_row(
    rows: &mut [Value],
    preset_id: &str,
    order_field: &str,
    ordered_ids: &[String],
) -> Result<(), AppError> {
    let row = rows
        .iter_mut()
        .find(|row| row.get("id").and_then(Value::as_str) == Some(preset_id))
        .ok_or_else(|| AppError::not_found(format!("prompts/{preset_id} was not found")))?;
    let Some(object) = row.as_object_mut() else {
        return Err(AppError::invalid_input("Stored record is not an object"));
    };
    object.insert(
        order_field.to_string(),
        Value::Array(
            ordered_ids
                .iter()
                .map(|id| Value::String(id.clone()))
                .collect(),
        ),
    );
    object.insert("updatedAt".to_string(), Value::String(now_iso()));
    Ok(())
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub fn regex_script_reorder(
    state: State<'_, AppState>,
    ordered_ids: Vec<String>,
) -> Result<Value, AppError> {
    regex_script_reorder_inner(&state, ordered_ids)
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub fn prompt_nested_reorder(
    state: State<'_, AppState>,
    preset_id: String,
    kind: String,
    ordered_ids: Vec<String>,
) -> Result<Value, AppError> {
    prompt_nested_reorder_inner(&state, &preset_id, &kind, ordered_ids)
}
#[cfg(feature = "desktop")]
#[tauri::command]
pub fn prompt_set_default(
    state: State<'_, AppState>,
    preset_id: String,
) -> Result<Value, AppError> {
    prompt_set_default_inner(&state, &preset_id)
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub fn chat_preset_set_active(
    state: State<'_, AppState>,
    preset_id: String,
) -> Result<Value, AppError> {
    chat_preset_set_active_inner(&state, &preset_id)
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub fn chat_folder_reorder(
    state: State<'_, AppState>,
    mode: String,
    ordered_ids: Vec<String>,
) -> Result<Value, AppError> {
    chat_folder_reorder_inner(&state, &mode, ordered_ids)
}
#[cfg(feature = "desktop")]
#[tauri::command]
pub fn connection_folder_reorder(
    state: State<'_, AppState>,
    ordered_ids: Vec<String>,
) -> Result<Value, AppError> {
    connection_folder_reorder_inner(&state, ordered_ids)
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub fn lorebook_entry_reorder(
    state: State<'_, AppState>,
    lorebook_id: String,
    ordered_ids: Vec<String>,
    folder_id: Option<String>,
) -> Result<Value, AppError> {
    lorebook_entry_reorder_inner(&state, &lorebook_id, ordered_ids, folder_id)
}
#[cfg(feature = "desktop")]
#[tauri::command]
pub fn lorebook_folder_reorder(
    state: State<'_, AppState>,
    lorebook_id: String,
    ordered_ids: Vec<String>,
    parent_folder_id: Option<String>,
) -> Result<Value, AppError> {
    lorebook_folder_reorder_inner(&state, &lorebook_id, ordered_ids, parent_folder_id)
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub fn connection_move(
    state: State<'_, AppState>,
    connection_id: String,
    folder_id: Option<String>,
) -> Result<Value, AppError> {
    connection_move_inner(&state, &connection_id, folder_id)
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn storage_duplicate(
    state: State<'_, AppState>,
    entity: String,
    id: String,
) -> Result<Value, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || duplicate_entity(&state, &entity, &id))
        .await
        .map_err(|error| AppError::new("task_join_error", error.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage_commands::knowledge_edges;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("marinara-entities-{label}-{nonce}"));
        if path.exists() {
            std::fs::remove_dir_all(&path).expect("stale temp dir should be removable");
        }
        AppState::from_data_dir(path, Vec::new()).expect("test app state should initialize")
    }

    #[test]
    fn conditional_chat_update_accepts_campaign_metadata() {
        let campaign =
            json!({ "metadata": { "roleplayCampaign": { "version": 1, "status": "playing" } } });
        validate_conditional_chat_update_scope("expected values", &campaign)
            .expect("a campaign's read saves with a conditional update");
        validate_conditional_chat_update_scope("patch", &campaign)
            .expect("a campaign's read saves with a conditional update");
        assert!(validate_conditional_chat_update_scope(
            "patch",
            &json!({ "metadata": { "somethingElse": 1 } })
        )
        .is_err());
    }

    #[test]
    fn conditional_chat_patch_rejects_stale_owned_values_and_preserves_unrelated_metadata() {
        let state = test_state("conditional-chat-patch");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "mode": "roleplay",
                    "promptPresetId": null,
                    "metadata": {
                        "roleplayContinuityDirector": { "revision": 2, "enabled": true },
                        "roleplayWorkflowApplication": null,
                        "tags": ["keep"]
                    }
                }),
            )
            .expect("chat should seed");

        let applied = patch_chat_record_if_unchanged(
            &state,
            "chat-1",
            json!({
                "promptPresetId": null,
                "metadata": {
                    "roleplayContinuityDirector": { "revision": 2, "enabled": true },
                    "roleplayWorkflowApplication": null
                }
            }),
            json!({
                "promptPresetId": "preset-longform",
                "metadata": {
                    "roleplayContinuityDirector": { "revision": 3, "enabled": true },
                    "roleplayWorkflowApplication": { "profileId": "longform-continuity" }
                }
            }),
        )
        .expect("matching conditional patch should not fail");
        assert_eq!(applied["updated"], true);
        assert_eq!(applied["chat"]["metadata"]["tags"], json!(["keep"]));

        state
            .storage
            .patch(
                "chats",
                "chat-1",
                json!({ "metadata": {
                    "roleplayContinuityDirector": { "revision": 4, "enabled": false },
                    "roleplayWorkflowApplication": { "profileId": "longform-continuity" },
                    "tags": ["keep"]
                }}),
            )
            .expect("concurrent Director edit should seed");
        let stale = patch_chat_record_if_unchanged(
            &state,
            "chat-1",
            json!({
                "metadata": {
                    "roleplayContinuityDirector": { "revision": 3, "enabled": true }
                }
            }),
            json!({
                "metadata": {
                    "roleplayContinuityDirector": { "revision": 4, "enabled": true },
                    "roleplayWorkflowApplication": null
                }
            }),
        )
        .expect("stale conditional patch should not fail");
        assert_eq!(stale["updated"], false);
        assert_eq!(
            stale["chat"]["metadata"]["roleplayContinuityDirector"]["enabled"],
            false
        );
        assert_eq!(stale["chat"]["metadata"]["tags"], json!(["keep"]));
    }

    #[test]
    fn conditional_chat_patch_requires_the_exact_stored_director_value_for_cas() {
        let state = test_state("conditional-chat-director-exact-cas");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "mode": "roleplay",
                    "metadata": {
                        "roleplayContinuityDirector": {
                            "version": 1,
                            "revision": 2,
                            "enabled": true,
                            "refreshMode": "cadence",
                            "refreshEveryAssistantTurns": 10,
                            "currentArc": { "id": "arc-1", "text": "Keep the archive" },
                            "openThreads": [{ "id": "thread-1", "text": "Who changed the map?" }],
                            "beats": [{ "id": "beat-1", "text": "Reveal the stair" }]
                        }
                    }
                }),
            )
            .expect("chat should seed");

        let current_director = json!({
            "version": 1,
            "revision": 2,
            "enabled": true,
            "refreshMode": "cadence",
            "refreshEveryAssistantTurns": 10,
            "currentArc": { "id": "arc-1", "text": "Keep the archive" },
            "openThreads": [{ "id": "thread-1", "text": "Who changed the map?" }],
            "beats": [{ "id": "beat-1", "text": "Reveal the stair" }]
        });
        let applied = patch_chat_record_if_unchanged(
            &state,
            "chat-1",
            json!({
                "metadata": {
                    "roleplayContinuityDirector": current_director
                }
            }),
            json!({ "metadata": { "enableMemoryRecall": true } }),
        )
        .expect("matching Director configuration should not fail");

        assert_eq!(applied["updated"], true);
        assert_eq!(
            applied["chat"]["metadata"]["roleplayContinuityDirector"]["beats"][0]["text"],
            "Reveal the stair"
        );

        let partial = patch_chat_record_if_unchanged(
            &state,
            "chat-1",
            json!({
                "metadata": {
                    "roleplayContinuityDirector": { "revision": 2, "enabled": true }
                }
            }),
            json!({ "metadata": { "enableMemoryRecall": false } }),
        )
        .expect("a partial Director expectation should be treated as stale");

        assert_eq!(partial["updated"], false);
        assert_eq!(partial["chat"]["metadata"]["enableMemoryRecall"], true);
    }

    #[test]
    fn conditional_settings_update_applies_only_over_the_value_it_read() {
        let state = test_state("conditional-settings-update");
        state
            .storage
            .create(
                "app-settings",
                json!({ "id": "deki", "value": { "activeSessionId": "session-a" } }),
            )
            .expect("settings should seed");

        let applied = app_settings_update_if_unchanged_inner(
            &state,
            "deki".to_string(),
            json!({ "activeSessionId": "session-a" }),
            json!({ "activeSessionId": "session-b" }),
        )
        .expect("matching settings should update");
        assert_eq!(applied["updated"], true);
        assert_eq!(applied["record"]["value"]["activeSessionId"], "session-b");

        // A writer that read the old value must not replace the newer one.
        let stale = app_settings_update_if_unchanged_inner(
            &state,
            "deki".to_string(),
            json!({ "activeSessionId": "session-a" }),
            json!({ "activeSessionId": "session-c" }),
        )
        .expect("a stale write reports the current record");
        assert_eq!(stale["updated"], false);
        assert_eq!(stale["record"]["value"]["activeSessionId"], "session-b");
        assert_eq!(
            state.storage.get("app-settings", "deki").unwrap().unwrap()["value"]["activeSessionId"],
            "session-b"
        );
    }

    fn seed_keeper_run(state: &AppState) {
        state
            .storage
            .create(
                "agent-runs",
                json!({
                    "id": "run-1",
                    "agentType": "lorebook-keeper",
                    "resultData": { "updates": [
                        { "entryName": "Archivist koi", "reviewStatus": "pending" },
                        { "entryName": "Lantern", "reviewStatus": "pending" }
                    ] }
                }),
            )
            .expect("keeper run should seed");
    }

    fn keeper_review_request(
        index: usize,
        expected: &[&str],
        status: &str,
        claim_id: Option<&str>,
        stale_after_ms: Option<u64>,
    ) -> KeeperReviewUpdate {
        KeeperReviewUpdate {
            run_id: "run-1".to_string(),
            update_index: index,
            expected_statuses: expected.iter().map(|value| value.to_string()).collect(),
            status: status.to_string(),
            claim_id: claim_id.map(ToOwned::to_owned),
            stale_after_ms,
        }
    }

    fn keeper_review(
        state: &AppState,
        index: usize,
        expected: &[&str],
        status: &str,
        claim_id: Option<&str>,
    ) -> Value {
        agent_run_keeper_review_update_inner(
            state,
            keeper_review_request(index, expected, status, claim_id, Some(300_000)),
        )
        .expect("review update should run")
    }

    #[test]
    fn keeper_review_lets_only_one_decision_win() {
        let state = test_state("keeper-review-claim");
        seed_keeper_run(&state);

        // One tab claims the proposal to apply it; a stale tab's reject then loses.
        let claim = keeper_review(
            &state,
            0,
            &["pending", "applying"],
            "applying",
            Some("tab-a"),
        );
        assert_eq!(claim, json!({ "updated": true, "status": "applying" }));
        let stale_reject = keeper_review(&state, 0, &["pending"], "rejected", None);
        assert_eq!(
            stale_reject,
            json!({ "updated": false, "status": "applying" })
        );
        // A second approval can't claim it while tab A's claim is live, nor settle it.
        let second_claim = keeper_review(
            &state,
            0,
            &["pending", "applying"],
            "applying",
            Some("tab-b"),
        );
        assert_eq!(
            second_claim,
            json!({ "updated": false, "status": "applying" })
        );
        let not_owner = keeper_review(&state, 0, &["applying"], "applied", Some("tab-b"));
        assert_eq!(not_owner["updated"], false);
        let applied = keeper_review(&state, 0, &["applying"], "applied", Some("tab-a"));
        assert_eq!(applied["updated"], true);

        let run = state.storage.get("agent-runs", "run-1").unwrap().unwrap();
        let proposal = &run["resultData"]["updates"][0];
        assert_eq!(proposal["reviewStatus"], "applied");
        assert_eq!(proposal["entryName"], "Archivist koi");
        assert!(proposal.get("reviewClaimId").is_none());
        // The other proposal on the run is untouched.
        assert_eq!(run["resultData"]["updates"][1]["reviewStatus"], "pending");
    }

    #[test]
    fn keeper_review_lets_a_stale_claim_be_taken_over() {
        let state = test_state("keeper-review-stale-claim");
        seed_keeper_run(&state);
        keeper_review(&state, 0, &["pending"], "applying", Some("tab-a"));

        // Tab A closed mid-approval: once its claim is old enough another tab takes over.
        let fresh = agent_run_keeper_review_update_inner(
            &state,
            keeper_review_request(
                0,
                &["pending", "applying"],
                "applying",
                Some("tab-b"),
                Some(60_000),
            ),
        )
        .unwrap();
        assert_eq!(fresh["updated"], false);
        let takeover = agent_run_keeper_review_update_inner(
            &state,
            keeper_review_request(
                0,
                &["pending", "applying"],
                "applying",
                Some("tab-b"),
                Some(0),
            ),
        )
        .unwrap();
        assert_eq!(takeover["updated"], true);
        // The new owner settles it; the old one no longer can.
        assert_eq!(
            keeper_review(&state, 0, &["applying"], "pending", Some("tab-a"))["updated"],
            false
        );
        assert_eq!(
            keeper_review(&state, 0, &["applying"], "applied", Some("tab-b"))["updated"],
            true
        );
    }

    #[test]
    fn keeper_review_rejects_unknown_statuses_and_missing_proposals() {
        let state = test_state("keeper-review-invalid");
        seed_keeper_run(&state);

        for request in [
            keeper_review_request(0, &["pending"], "approved", None, None),
            keeper_review_request(0, &["skipped"], "rejected", None, None),
            keeper_review_request(0, &[], "rejected", None, None),
            keeper_review_request(0, &["pending"], "applying", None, None),
        ] {
            let error = agent_run_keeper_review_update_inner(&state, request)
                .expect_err("invalid requests are refused");
            assert_eq!(error.code, "invalid_input");
        }
        let missing = agent_run_keeper_review_update_inner(
            &state,
            keeper_review_request(7, &["pending"], "rejected", None, None),
        )
        .expect_err("a missing proposal is refused");
        assert_eq!(missing.code, "not_found");
        assert_eq!(
            state.storage.get("agent-runs", "run-1").unwrap().unwrap()["resultData"]["updates"][0]
                ["reviewStatus"],
            "pending"
        );
    }

    #[test]
    fn conditional_settings_update_reports_a_missing_row() {
        let state = test_state("conditional-settings-missing");

        let error = app_settings_update_if_unchanged_inner(
            &state,
            "deki".to_string(),
            Value::Null,
            json!({ "activeSessionId": "session-a" }),
        )
        .expect_err("a missing settings row is not a stale write");

        assert_eq!(error.code, "not_found");
    }

    #[test]
    fn conditional_chat_patch_reports_a_missing_chat() {
        let state = test_state("conditional-chat-missing");

        let error = chat_update_if_unchanged_inner(
            &state,
            "missing-chat".to_string(),
            json!({ "promptPresetId": null }),
            json!({ "promptPresetId": "preset-longform" }),
        )
        .expect_err("missing chats must not look like stale writes");

        assert_eq!(error.code, "not_found");
    }

    #[test]
    fn conditional_chat_world_tick_review_saves_only_against_the_state_it_read() {
        let state = test_state("conditional-chat-world-tick");
        state
            .storage
            .create(
                "chats",
                json!({ "id": "chat-1", "mode": "roleplay", "metadata": { "tags": ["keep"] } }),
            )
            .expect("chat should seed");
        let unset = json!({ "metadata": { "roleplayWorldTick": null } });

        let first = chat_update_if_unchanged_inner(
            &state,
            "chat-1".to_string(),
            unset.clone(),
            json!({ "metadata": { "roleplayWorldTick": { "version": 1, "revision": 1 } } }),
        )
        .expect("a time skip review can be opened");
        assert_eq!(first["updated"], json!(true));
        assert_eq!(first["chat"]["metadata"]["tags"], json!(["keep"]));

        // A second window that read the chat before the review opened must not overwrite it.
        let second = chat_update_if_unchanged_inner(
            &state,
            "chat-1".to_string(),
            unset,
            json!({ "metadata": { "roleplayWorldTick": { "version": 1, "revision": 9 } } }),
        )
        .expect("a stale write reports the current chat");
        assert_eq!(second["updated"], json!(false));
        assert_eq!(
            second["chat"]["metadata"]["roleplayWorldTick"]["revision"],
            json!(1)
        );
    }

    #[test]
    fn conditional_chat_background_is_set_only_while_the_chat_has_none() {
        let state = test_state("conditional-chat-background");
        state
            .storage
            .create(
                "chats",
                json!({ "id": "chat-1", "mode": "roleplay", "metadata": { "enableAgents": true } }),
            )
            .expect("chat should seed");
        let unset = json!({ "metadata": { "background": null } });

        // A missing background counts as null, so the first generated background lands.
        let first = chat_update_if_unchanged_inner(
            &state,
            "chat-1".to_string(),
            unset.clone(),
            json!({ "metadata": { "background": "rainy-harbor.png" } }),
        )
        .expect("first background applies");
        assert_eq!(first["updated"], json!(true));
        assert_eq!(
            first["chat"]["metadata"]["background"],
            json!("rainy-harbor.png")
        );
        assert_eq!(first["chat"]["metadata"]["enableAgents"], json!(true));

        // A second client that also read an empty chat loses and leaves the first one's choice.
        let second = chat_update_if_unchanged_inner(
            &state,
            "chat-1".to_string(),
            unset,
            json!({ "metadata": { "background": "rainy-harbor-1.png" } }),
        )
        .expect("second attempt reports the current chat");
        assert_eq!(second["updated"], json!(false));
        let stored = state
            .storage
            .get("chats", "chat-1")
            .expect("chat reads")
            .expect("chat exists");
        assert_eq!(stored["metadata"]["background"], json!("rainy-harbor.png"));
    }

    #[test]
    fn conditional_chat_fanfic_quality_runs_append_only_against_the_runs_read() {
        let state = test_state("conditional-chat-fanfic-quality");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "mode": "fanfic",
                    "metadata": { "fanfic": { "version": 1 }, "fanficQuality": { "runs": [{ "id": "a" }] } }
                }),
            )
            .expect("chat should seed");
        let read = json!({ "metadata": { "fanficQuality": { "runs": [{ "id": "a" }] } } });

        let first = chat_update_if_unchanged_inner(
            &state,
            "chat-1".to_string(),
            read.clone(),
            json!({ "metadata": { "fanficQuality": { "runs": [{ "id": "a" }, { "id": "b" }] } } }),
        )
        .expect("the first save applies");
        assert_eq!(first["updated"], json!(true));
        assert_eq!(first["chat"]["metadata"]["fanfic"], json!({ "version": 1 }));

        // A second tab that read the same runs loses instead of dropping run "b".
        let second = chat_update_if_unchanged_inner(
            &state,
            "chat-1".to_string(),
            read,
            json!({ "metadata": { "fanficQuality": { "runs": [{ "id": "a" }, { "id": "c" }] } } }),
        )
        .expect("the stale save reports the current chat");
        assert_eq!(second["updated"], json!(false));
        assert_eq!(
            second["chat"]["metadata"]["fanficQuality"]["runs"],
            json!([{ "id": "a" }, { "id": "b" }])
        );
    }

    #[test]
    fn conditional_chat_fanfic_ledger_first_write_and_stale_write() {
        let state = test_state("conditional-chat-fanfic-ledger");
        state
            .storage
            .create(
                "chats",
                json!({ "id": "chat-1", "mode": "fanfic", "metadata": { "fanfic": { "version": 1 } } }),
            )
            .expect("chat should seed");
        let unread = json!({ "metadata": { "fanficLedger": null } });

        let first = chat_update_if_unchanged_inner(
            &state,
            "chat-1".to_string(),
            unread.clone(),
            json!({ "metadata": { "fanficLedger": { "version": 1, "entries": [{ "chapter": 1 }] } } }),
        )
        .expect("the first ledger save applies");
        assert_eq!(first["updated"], json!(true));
        assert_eq!(first["chat"]["metadata"]["fanfic"], json!({ "version": 1 }));

        // A second tab that also saw no ledger loses instead of overwriting chapter 1's entry.
        let second = chat_update_if_unchanged_inner(
            &state,
            "chat-1".to_string(),
            unread,
            json!({ "metadata": { "fanficLedger": { "version": 1, "entries": [{ "chapter": 9 }] } } }),
        )
        .expect("the stale save reports the current chat");
        assert_eq!(second["updated"], json!(false));
        assert_eq!(
            second["chat"]["metadata"]["fanficLedger"]["entries"],
            json!([{ "chapter": 1 }])
        );
    }

    #[test]
    fn conditional_chat_fanfic_editor_reports_save_against_the_reports_read() {
        let state = test_state("conditional-chat-fanfic-editor");
        state
            .storage
            .create(
                "chats",
                json!({ "id": "chat-1", "mode": "fanfic", "metadata": { "fanfic": { "version": 1 } } }),
            )
            .expect("chat should seed");
        let unread = json!({ "metadata": { "fanficEditor": null } });
        let first = chat_update_if_unchanged_inner(
            &state,
            "chat-1".to_string(),
            unread.clone(),
            json!({ "metadata": { "fanficEditor": { "version": 1, "reports": [{ "chapter": 1 }] } } }),
        )
        .expect("the first editor save applies");
        assert_eq!(first["updated"], json!(true));

        let second = chat_update_if_unchanged_inner(
            &state,
            "chat-1".to_string(),
            unread,
            json!({ "metadata": { "fanficEditor": { "version": 1, "reports": [{ "chapter": 2 }] } } }),
        )
        .expect("the stale save reports the current chat");
        assert_eq!(second["updated"], json!(false));
        assert_eq!(
            second["chat"]["metadata"]["fanficEditor"]["reports"],
            json!([{ "chapter": 1 }])
        );
    }

    #[test]
    fn conditional_chat_patch_rejects_fields_with_unshared_update_side_effects() {
        let state = test_state("conditional-chat-patch-scope");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "mode": "roleplay",
                    "metadata": {}
                }),
            )
            .expect("chat should seed");

        let error = chat_update_if_unchanged_inner(
            &state,
            "chat-1".to_string(),
            json!({}),
            json!({ "memories": [{ "id": "memory-1" }] }),
        )
        .expect_err("conditional workflow patches must reject general chat fields");

        assert_eq!(error.code, "invalid_input");
    }

    #[test]
    fn delete_character_soft_deletes_only_its_canonical_memories_and_indexes() {
        let state = test_state("delete-character-canonical-memories");
        for character_id in ["char-1", "char-2"] {
            state
                .storage
                .create(
                    "characters",
                    json!({ "id": character_id, "data": { "name": character_id } }),
                )
                .expect("character should seed");
            let memory_id = format!("memory-{character_id}");
            let memory = canonical_memory::create_memory(
                &state,
                json!({
                    "id": memory_id,
                    "kind": "fact",
                    "status": "active",
                    "scope": { "kind": "character", "id": character_id },
                    "content": format!("{character_id} remembers Miso."),
                    "confidence": 1.0,
                    "provenance": {
                        "messageIds": ["message-1"],
                        "characterId": character_id
                    },
                    "tags": []
                }),
            )
            .expect("memory should seed");
            canonical_memory::upsert_memory_index_row(
                &state,
                json!({
                    "id": format!("index-{character_id}"),
                    "memoryId": memory_id,
                    "provider": "lexical",
                    "model": "de-koi-lexical-v1",
                    "dimensions": 64,
                    "contentHash": format!("content-{character_id}"),
                    "projectionHash": format!("projection-{character_id}"),
                    "canonicalUpdatedAt": memory["updatedAt"],
                    "vector": [0.1, 0.2]
                }),
            )
            .expect("index should seed");
        }
        for character_id in ["char-1", "char-2"] {
            knowledge_edges::upsert_edge(&state, json!({
                "memoryId": "memory-char-2",
                "holder": { "kind": "character", "id": character_id },
                "stance": "knows",
                "status": "active",
                "provenance": [{ "kind": "user_edit", "author": "user", "messageIds": [], "createdAt": "2026-08-30T12:00:00.000Z" }]
            })).expect("edge should seed");
        }

        delete_entity(&state, "characters", "char-1", false).expect("character should delete");

        assert_eq!(
            canonical_memory::get_memory(&state, "memory-char-1").unwrap()["status"],
            json!("deleted")
        );
        assert_eq!(
            canonical_memory::get_memory(&state, "memory-char-2").unwrap()["status"],
            json!("active")
        );
        let remaining_index_rows = state
            .storage
            .list("memory-index-rows")
            .expect("indexes should list");
        assert_eq!(remaining_index_rows.len(), 2);
        assert!(remaining_index_rows
            .iter()
            .all(|row| row["memoryId"] == json!("memory-char-2")));
        assert!(remaining_index_rows
            .iter()
            .any(|row| row["id"] == json!("index-char-2")));
        let edges = knowledge_edges::query_edges(&state, json!({ "memoryIds": ["memory-char-2"] }))
            .expect("edges should list");
        let edges = edges.as_array().unwrap();
        assert_eq!(
            edges
                .iter()
                .find(|edge| edge["holder"]["id"] == "char-1")
                .unwrap()["invalidatedReason"],
            json!("holder_deleted")
        );
        assert_eq!(
            edges
                .iter()
                .find(|edge| edge["holder"]["id"] == "char-2")
                .unwrap()["status"],
            json!("active")
        );
    }

    #[test]
    fn storage_list_applies_stable_generic_before_cursor() {
        let state = test_state("generic-before-cursor");
        for (id, created_at) in [
            ("newest", "2026-07-11T00:00:03Z"),
            ("cursor", "2026-07-11T00:00:02Z"),
            ("older", "2026-07-11T00:00:01Z"),
        ] {
            state
                .storage
                .create(
                    "global-gallery",
                    json!({ "id": id, "createdAt": created_at, "filePath": format!("{id}.png") }),
                )
                .expect("gallery row should save");
        }

        let result = storage_list_inner(
            &state,
            "global-gallery".to_string(),
            Some(json!({
                "orderBy": "createdAt",
                "descending": true,
                "limit": 2,
                "before": "2026-07-11T00:00:02Z|cursor"
            })),
        )
        .expect("paged gallery should list");

        let ids = result
            .as_array()
            .expect("storage_list returns rows")
            .iter()
            .filter_map(|row| row.get("id").and_then(Value::as_str))
            .collect::<Vec<_>>();
        assert_eq!(ids, vec!["older"]);
    }

    #[test]
    fn storage_list_rejects_generic_page_limits_over_one_hundred() {
        let state = test_state("generic-page-limit");
        let error = storage_list_inner(
            &state,
            "global-gallery".to_string(),
            Some(json!({ "orderBy": "createdAt", "limit": 101 })),
        )
        .expect_err("oversized generic page should reject");

        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains("100"));
    }

    #[test]
    fn generic_character_version_create_enforces_retention_but_update_does_not() {
        let state = test_state("generic-version-retention");
        for index in 0..50 {
            state
                .storage
                .create(
                    "character-versions",
                    json!({
                        "id": format!("old-{index:02}"), "characterId": "char-1",
                        "createdAt": format!("2025-01-01T00:{index:02}:00Z"), "pinned": false
                    }),
                )
                .unwrap();
        }
        storage_create_inner(
            &state,
            "character-versions".into(),
            json!({
                "id": "new", "characterId": "char-1", "createdAt": "2026-01-01T00:00:00Z"
            }),
        )
        .unwrap();
        assert_eq!(state.storage.list("character-versions").unwrap().len(), 50);
        assert!(state
            .storage
            .get("character-versions", "old-00")
            .unwrap()
            .is_none());

        state
            .storage
            .create(
                "character-versions",
                json!({
                    "id": "update-target", "characterId": "char-1",
                    "createdAt": "2024-01-01T00:00:00Z", "pinned": true
                }),
            )
            .unwrap();
        crate::storage_commands::character_version_retention::force_character_version_prune_failure(
            &state,
        );
        storage_update_inner(
            &state,
            "character-versions".into(),
            "update-target".into(),
            json!({"reason": "metadata edit"}),
        )
        .unwrap();
        assert_eq!(state.storage.list("character-versions").unwrap().len(), 51);
        assert!(state
            .storage
            .get("character-versions", "update-target")
            .unwrap()
            .is_some());
        let ids = std::collections::HashSet::from(["char-1".to_string()]);
        assert_eq!(
            crate::storage_commands::character_version_retention::prune_character_versions(
                &state,
                Some(&ids)
            )
            .unwrap_err()
            .code,
            "forced_character_version_prune_failure"
        );
    }

    #[test]
    fn unpinning_character_version_prunes_only_its_character_history() {
        let state = test_state("unpin-version-retention");
        for character_id in ["char-1", "char-2"] {
            for index in 0..51 {
                state
                    .storage
                    .create(
                        "character-versions",
                        json!({
                            "id": format!("{character_id}-version-{index:02}"),
                            "characterId": character_id,
                            "createdAt": format!("2025-01-01T00:{index:02}:00Z"),
                            "pinned": index == 0
                        }),
                    )
                    .unwrap();
            }
        }

        storage_update_inner(
            &state,
            "character-versions".into(),
            "char-1-version-00".into(),
            json!({ "pinned": false }),
        )
        .unwrap();

        let versions = state.storage.list("character-versions").unwrap();
        assert_eq!(
            versions
                .iter()
                .filter(|version| version["characterId"] == "char-1")
                .count(),
            50
        );
        assert_eq!(
            versions
                .iter()
                .filter(|version| version["characterId"] == "char-2")
                .count(),
            51
        );
        assert!(state
            .storage
            .get("character-versions", "char-1-version-00")
            .unwrap()
            .is_none());
        assert!(state
            .storage
            .get("character-versions", "char-2-version-00")
            .unwrap()
            .is_some());
    }

    #[test]
    fn character_version_update_rejects_changing_owner() {
        let state = test_state("version-owner-change");
        state
            .storage
            .create(
                "character-versions",
                json!({"id":"v1","characterId":"char-1"}),
            )
            .unwrap();
        let error = storage_update_inner(
            &state,
            "character-versions".into(),
            "v1".into(),
            json!({"characterId":"char-2"}),
        )
        .unwrap_err();
        assert_eq!(error.code, "invalid_input");
        assert_eq!(
            state
                .storage
                .get("character-versions", "v1")
                .unwrap()
                .unwrap()["characterId"],
            "char-1"
        );
    }

    #[test]
    fn character_version_update_rejects_clearing_owner() {
        let state = test_state("version-owner-clear");
        state
            .storage
            .create(
                "character-versions",
                json!({"id":"v1","characterId":"char-1"}),
            )
            .unwrap();
        for patch in [json!({"characterId":""}), json!({"characterId":null})] {
            let error =
                storage_update_inner(&state, "character-versions".into(), "v1".into(), patch)
                    .unwrap_err();
            assert_eq!(error.code, "invalid_input");
        }
    }

    #[test]
    fn character_version_update_cannot_move_into_full_destination() {
        let state = test_state("version-owner-full-destination");
        state
            .storage
            .create(
                "character-versions",
                json!({"id":"source","characterId":"char-1"}),
            )
            .unwrap();
        for index in 0..50 {
            state
                .storage
                .create(
                    "character-versions",
                    json!({"id":format!("dest-{index}"),"characterId":"char-2"}),
                )
                .unwrap();
        }
        let error = storage_update_inner(
            &state,
            "character-versions".into(),
            "source".into(),
            json!({"characterId":"char-2"}),
        )
        .unwrap_err();
        assert_eq!(error.code, "invalid_input");
        assert_eq!(
            state
                .storage
                .list("character-versions")
                .unwrap()
                .iter()
                .filter(|row| row["characterId"] == "char-2")
                .count(),
            50
        );
    }

    #[test]
    fn direct_character_version_mutations_reject_inline_avatar_media() {
        const TINY_PNG: &str =
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
        let state = test_state("reject-inline-character-version");
        let inline = format!("data:image/png;base64,{TINY_PNG}");
        let create_error = storage_create_inner(
            &state,
            "character-versions".to_string(),
            json!({ "id": "version-inline", "avatarPath": inline }),
        )
        .expect_err("direct create should reject inline media");
        assert_eq!(create_error.code, "inline_character_version_media");

        state
            .storage
            .create(
                "character-versions",
                json!({ "id": "version-managed", "avatarPath": "asset://localhost/version.png" }),
            )
            .expect("managed fixture should persist");
        let update_error = storage_update_inner(
            &state,
            "character-versions".to_string(),
            "version-managed".to_string(),
            json!({ "avatarUrl": inline }),
        )
        .expect_err("direct update should reject inline media");
        assert_eq!(update_error.code, "inline_character_version_media");
    }

    fn small_png_bytes() -> Vec<u8> {
        vec![
            137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1,
            8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 218, 99, 252, 207,
            192, 80, 15, 0, 5, 131, 2, 127, 149, 57, 153, 178, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66,
            96, 130,
        ]
    }

    fn filenames_in_dir(path: &std::path::Path) -> Vec<String> {
        let mut names = std::fs::read_dir(path)
            .expect("directory should be readable")
            .map(|entry| {
                entry
                    .expect("directory entry should read")
                    .file_name()
                    .to_string_lossy()
                    .to_string()
            })
            .collect::<Vec<_>>();
        names.sort();
        names
    }

    fn ids_for_lorebook(state: &AppState, collection: &str, lorebook_id: &str) -> Vec<String> {
        let mut filters = Map::new();
        filters.insert(
            "lorebookId".to_string(),
            Value::String(lorebook_id.to_string()),
        );
        state
            .storage
            .list_where(collection, &filters)
            .expect("collection should be readable")
            .into_iter()
            .filter_map(|row| row.get("id").and_then(Value::as_str).map(str::to_string))
            .collect()
    }

    fn default_for_agents(state: &AppState, id: &str) -> bool {
        state
            .storage
            .get("connections", id)
            .expect("connection should read")
            .and_then(|row| row.get("defaultForAgents").and_then(Value::as_bool))
            .unwrap_or(false)
    }
    #[test]
    fn storage_agent_reads_normalize_legacy_music_dj_label() {
        let state = test_state("agent-read-legacy-music-dj-label");
        state
            .storage
            .upsert_with_id(
                "agents",
                "legacy-music-dj",
                json!({
                    "id": "legacy-music-dj",
                    "type": "music-dj",
                    "name": "Assistant DJ",
                    "enabled": true,
                    "settings": {}
                }),
            )
            .expect("legacy music player config should write");

        let listed =
            storage_list_inner(&state, "agents".to_string(), None).expect("agents should list");
        assert_eq!(
            listed[0].get("name").and_then(Value::as_str),
            Some("Music Player")
        );

        let fetched = storage_get_inner(
            &state,
            "agents".to_string(),
            "legacy-music-dj".to_string(),
            None,
        )
        .expect("agent should read");
        assert_eq!(
            fetched.get("name").and_then(Value::as_str),
            Some("Music Player")
        );
    }

    fn create_record(state: &AppState, collection: &str, value: Value) {
        state
            .storage
            .create(collection, value)
            .expect("record should be created");
    }

    fn read_record(state: &AppState, collection: &str, id: &str) -> Value {
        state
            .storage
            .get(collection, id)
            .expect("record should read")
            .expect("record should exist")
    }

    fn create_lorebook(state: &AppState, id: &str) {
        create_record(state, "lorebooks", json!({ "id": id, "name": id }));
    }

    fn create_lorebook_folder(
        state: &AppState,
        id: &str,
        lorebook_id: &str,
        parent_id: Option<&str>,
        order: Option<i64>,
    ) {
        let mut folder = json!({ "id": id, "lorebookId": lorebook_id, "name": id });
        let folder_object = folder
            .as_object_mut()
            .expect("folder fixture should be an object");
        if let Some(parent_id) = parent_id {
            folder_object.insert("parentFolderId".to_string(), json!(parent_id));
        }
        if let Some(order) = order {
            folder_object.insert("order".to_string(), json!(order));
            folder_object.insert("sortOrder".to_string(), json!(order));
        }
        create_record(state, "lorebook-folders", folder);
    }

    fn lorebook_folder(state: &AppState, id: &str) -> Value {
        read_record(state, "lorebook-folders", id)
    }

    fn assert_lorebook_folder_order(state: &AppState, id: &str, order: i64) {
        let folder = lorebook_folder(state, id);
        assert_eq!(folder["order"], json!(order));
        assert_eq!(folder["sortOrder"], json!(order));
    }
    fn create_lorebook_entry(
        state: &AppState,
        id: &str,
        lorebook_id: &str,
        folder_id: Option<&str>,
        order: i64,
    ) {
        let mut entry = json!({
            "id": id,
            "lorebookId": lorebook_id,
            "name": id,
            "content": id,
            "order": order,
            "sortOrder": order
        });
        if let Some(folder_id) = folder_id {
            entry
                .as_object_mut()
                .expect("entry fixture should be an object")
                .insert("folderId".to_string(), json!(folder_id));
        }
        create_record(state, "lorebook-entries", entry);
    }

    fn lorebook_entry(state: &AppState, id: &str) -> Value {
        read_record(state, "lorebook-entries", id)
    }

    fn assert_lorebook_entry_order(state: &AppState, id: &str, order: i64) {
        let entry = lorebook_entry(state, id);
        assert_eq!(entry["order"], json!(order));
        assert_eq!(entry["sortOrder"], json!(order));
    }

    #[test]
    fn extension_create_validates_and_defaults_at_storage_boundary() {
        let state = test_state("extension-create-contract");

        let blank_name = storage_create_inner(
            &state,
            "extensions".to_string(),
            json!({ "name": "", "css": "body {}", "enabled": true }),
        )
        .expect_err("blank extension name should reject");
        assert_eq!(blank_name.code, "invalid_input");

        let whitespace_name = storage_create_inner(
            &state,
            "extensions".to_string(),
            json!({ "name": "   ", "css": "body {}", "enabled": true }),
        )
        .expect_err("whitespace extension name should reject");
        assert_eq!(whitespace_name.code, "invalid_input");

        let oversized_css = storage_create_inner(
            &state,
            "extensions".to_string(),
            json!({ "name": "Huge CSS", "css": "x".repeat(256 * 1024 + 1) }),
        )
        .expect_err("oversized extension CSS should reject");
        assert_eq!(oversized_css.code, "invalid_input");

        let created = storage_create_inner(
            &state,
            "extensions".to_string(),
            json!({
                "name": "Theme Tweaks",
                "css": "body { color: red; }",
                "extra": "strip me"
            }),
        )
        .expect("valid extension should create");

        assert_eq!(created["name"], "Theme Tweaks");
        assert_eq!(created["description"], "");
        assert_eq!(created["enabled"], false);
        assert_eq!(created["css"], "body { color: red; }");
        assert!(created.get("id").is_some());
        assert!(created.get("createdAt").is_some());
        assert!(created.get("updatedAt").is_some());
        assert!(created.get("installedAt").and_then(Value::as_str).is_some());
        assert!(created.get("extra").is_none());
    }

    #[test]
    fn extension_create_preserves_package_manifest_metadata() {
        let state = test_state("extension-create-manifest-metadata");

        let created = storage_create_inner(
            &state,
            "extensions".to_string(),
            json!({
                "name": "Soft Reading Mode",
                "description": "Calmer reading",
                "css": "body { line-height: 1.65; }",
                "enabled": true,
                "packageId": "soft-reading-mode",
                "packageVersion": "1.0.0",
                "manifestVersion": 1,
                "compatibility": { "deKoi": ">=1.6.0 <2.0.0" },
                "permissions": ["ui:styles", "storage:plugin-memory"],
                "uiContributions": { "slots": ["settings", "overlay"] },
                "source": "package",
                "unknownManifestField": "strip me"
            }),
        )
        .expect("valid package extension should create");

        assert_eq!(created["packageId"], "soft-reading-mode");
        assert_eq!(created["packageVersion"], "1.0.0");
        assert_eq!(created["manifestVersion"], 1);
        assert_eq!(created["compatibility"]["deKoi"], ">=1.6.0 <2.0.0");
        assert_eq!(
            created["permissions"],
            json!(["ui:styles", "storage:plugin-memory"])
        );
        assert_eq!(
            created["uiContributions"]["slots"],
            json!(["settings", "overlay"])
        );
        assert_eq!(created["source"], "package");
        assert!(created.get("unknownManifestField").is_none());
    }

    #[test]
    fn extension_create_preserves_ui_contributions_without_slots() {
        let state = test_state("extension-create-ui-no-slots");

        let created = storage_create_inner(
            &state,
            "extensions".to_string(),
            json!({
                "name": "No Slots",
                "manifestVersion": 1,
                "uiContributions": {}
            }),
        )
        .expect("uiContributions without slots should preserve without synthesizing slots");

        assert_eq!(created["uiContributions"], json!({}));
    }
    #[test]
    fn extension_create_rejects_unsupported_manifest_metadata() {
        let state = test_state("extension-create-bad-manifest-metadata");

        let bad_permission = storage_create_inner(
            &state,
            "extensions".to_string(),
            json!({
                "name": "Bad",
                "manifestVersion": 1,
                "permissions": ["storage:connections"]
            }),
        )
        .expect_err("unsupported permission should reject");
        assert_eq!(bad_permission.code, "invalid_input");

        let bad_manifest_version = storage_create_inner(
            &state,
            "extensions".to_string(),
            json!({
                "name": "Bad Version",
                "manifestVersion": 2
            }),
        )
        .expect_err("unsupported manifest version should reject");
        assert_eq!(bad_manifest_version.code, "invalid_input");

        let bad_slot = storage_create_inner(
            &state,
            "extensions".to_string(),
            json!({
                "name": "Bad Slot",
                "manifestVersion": 1,
                "uiContributions": { "slots": ["shell-root"] }
            }),
        )
        .expect_err("unsupported UI slot should reject");
        assert_eq!(bad_slot.code, "invalid_input");

        let bad_package_id = storage_create_inner(
            &state,
            "extensions".to_string(),
            json!({
                "name": "Bad Package Id",
                "manifestVersion": 1,
                "packageId": "bad id"
            }),
        )
        .expect_err("unsupported package id should reject");
        assert_eq!(bad_package_id.code, "invalid_input");
    }
    #[test]
    fn extension_update_validates_supported_patch_fields_only() {
        let state = test_state("extension-update-contract");
        storage_create_inner(
            &state,
            "extensions".to_string(),
            json!({
                "id": "ext-1",
                "name": "Theme Tweaks",
                "description": "Original",
                "css": "body {}",
                "js": "console.info('ok')",
                "enabled": false,
                "installedAt": "2026-06-14T12:00:00Z"
            }),
        )
        .expect("valid extension should seed");

        let unsupported_only = storage_update_inner(
            &state,
            "extensions".to_string(),
            "ext-1".to_string(),
            json!({ "installedAt": "2026-06-15T12:00:00Z" }),
        )
        .expect_err("unsupported-only extension patch should reject");
        assert_eq!(unsupported_only.code, "invalid_input");

        let invalid_enabled = storage_update_inner(
            &state,
            "extensions".to_string(),
            "ext-1".to_string(),
            json!({ "enabled": "yes" }),
        )
        .expect_err("non-boolean enabled should reject");
        assert_eq!(invalid_enabled.code, "invalid_input");

        let whitespace_name = storage_update_inner(
            &state,
            "extensions".to_string(),
            "ext-1".to_string(),
            json!({ "name": "   " }),
        )
        .expect_err("whitespace extension name update should reject");
        assert_eq!(whitespace_name.code, "invalid_input");

        let updated = storage_update_inner(
            &state,
            "extensions".to_string(),
            "ext-1".to_string(),
            json!({
                "description": "Updated",
                "css": null,
                "enabled": true,
                "unknown": "strip me"
            }),
        )
        .expect("valid extension patch should update");

        assert_eq!(updated["description"], "Updated");
        assert_eq!(updated["css"], Value::Null);
        assert_eq!(updated["enabled"], true);
        assert_eq!(updated["name"], "Theme Tweaks");
        assert_eq!(updated["installedAt"], "2026-06-14T12:00:00Z");
        assert!(updated.get("unknown").is_none());
    }

    #[test]
    fn customization_mutations_reject_or_clear_fake_active_flags() {
        let state = test_state("customization-active-content-contract");

        let invalid_active_theme = storage_create_inner(
            &state,
            "themes".to_string(),
            json!({ "id": "empty-theme", "name": "Empty", "css": " ", "isActive": true }),
        )
        .expect_err("an empty theme cannot be created active");
        assert_eq!(invalid_active_theme.code, "invalid_input");

        storage_create_inner(
            &state,
            "themes".to_string(),
            json!({ "id": "theme-1", "name": "Valid", "css": "body { color: teal; }" }),
        )
        .expect("valid theme should seed");
        let direct_activation = storage_update_inner(
            &state,
            "themes".to_string(),
            "theme-1".to_string(),
            json!({ "isActive": true }),
        )
        .expect_err("generic storage updates must not bypass atomic theme activation");
        assert_eq!(direct_activation.code, "invalid_input");

        super::super::customization::theme_set_active(&state, Some("theme-1"))
            .expect("valid theme should activate through the atomic command");
        let cleared_theme = storage_update_inner(
            &state,
            "themes".to_string(),
            "theme-1".to_string(),
            json!({ "css": "" }),
        )
        .expect("invalidating active theme content should deactivate it");
        assert_eq!(cleared_theme["isActive"], false);
        assert_eq!(cleared_theme["active"], false);

        storage_create_inner(
            &state,
            "extensions".to_string(),
            json!({ "id": "dead-extension", "name": "Dead", "css": " ", "enabled": false }),
        )
        .expect("disabled legacy extension should remain editable");
        let dead_enable = storage_update_inner(
            &state,
            "extensions".to_string(),
            "dead-extension".to_string(),
            json!({ "enabled": true }),
        )
        .expect_err("an extension without runnable content cannot be enabled");
        assert_eq!(dead_enable.code, "invalid_input");

        storage_create_inner(
            &state,
            "extensions".to_string(),
            json!({ "id": "live-extension", "name": "Live", "css": "body {}", "enabled": true }),
        )
        .expect("valid enabled extension should seed");
        let cleared_extension = storage_update_inner(
            &state,
            "extensions".to_string(),
            "live-extension".to_string(),
            json!({ "css": null }),
        )
        .expect("removing the last runnable payload should disable the extension");
        assert_eq!(cleared_extension["enabled"], false);
    }

    #[test]
    fn customization_lists_repair_stale_legacy_activation_flags() {
        let state = test_state("customization-list-repair");
        state
            .storage
            .create(
                "themes",
                json!({ "id": "legacy-theme", "name": "Legacy", "css": " ", "isActive": true, "active": true }),
            )
            .expect("legacy theme should seed below the command boundary");
        state
            .storage
            .create(
                "extensions",
                json!({ "id": "legacy-extension", "name": "Legacy", "css": null, "js": "", "enabled": true }),
            )
            .expect("legacy extension should seed below the command boundary");

        let themes = storage_list_inner(&state, "themes".to_string(), None)
            .expect("theme listing should repair stale activation");
        let extensions = storage_list_inner(&state, "extensions".to_string(), None)
            .expect("extension listing should repair stale enablement");

        assert_eq!(themes[0]["isActive"], false);
        assert_eq!(themes[0]["active"], false);
        assert_eq!(extensions[0]["enabled"], false);
        assert_eq!(
            state
                .storage
                .get("themes", "legacy-theme")
                .expect("theme should read")
                .expect("theme should remain")["isActive"],
            false
        );
        assert_eq!(
            state
                .storage
                .get("extensions", "legacy-extension")
                .expect("extension should read")
                .expect("extension should remain")["enabled"],
            false
        );
    }

    #[test]
    fn extension_contract_does_not_apply_to_plugin_memory_rows() {
        let state = test_state("extension-contract-plugin-memory-negative");

        let created = storage_create_inner(
            &state,
            "plugin-memory".to_string(),
            json!({
                "id": "plugin-1:key",
                "pluginId": "plugin-1",
                "key": "scratch",
                "css": "x".repeat(256 * 1024 + 1)
            }),
        )
        .expect("plugin memory is not an installed extension row");

        assert_eq!(created["pluginId"], "plugin-1");
        assert!(created["css"].as_str().is_some());
    }

    #[test]
    fn storage_create_message_returns_default_extra_and_persists_initial_swipe() {
        let state = test_state("message-create-default-extra");
        let created = storage_create_inner(
            &state,
            "messages".to_string(),
            json!({
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first"
            }),
        )
        .expect("message should create");
        let expected_extra = json!({
            "displayText": null,
            "isGenerated": true,
            "tokenCount": null,
            "generationInfo": null
        });

        assert_eq!(created["activeSwipeIndex"], json!(0));
        assert_eq!(created["swipeCount"], json!(1));
        assert_eq!(created["extra"], expected_extra);
        let sidecars = state
            .storage
            .list(message_swipes::COLLECTION)
            .expect("message swipe sidecars should list");
        assert_eq!(sidecars.len(), 1);
        assert_eq!(sidecars[0]["content"], json!("first"));
        assert_eq!(sidecars[0]["extra"], expected_extra);
    }

    #[test]
    fn storage_create_message_rejects_malformed_extra_before_defaulting() {
        for (label, extra) in [
            ("array-extra", json!([])),
            ("scalar-extra", json!(42)),
            ("invalid-json-extra", json!("{not-json")),
        ] {
            let state = test_state(label);
            let error = storage_create_inner(
                &state,
                "messages".to_string(),
                json!({
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "first",
                    "extra": extra
                }),
            )
            .expect_err("malformed message extra should reject");

            assert_eq!(error.code, "invalid_input");
            assert!(
                error
                    .message
                    .contains("extra must be a JSON object or null"),
                "unexpected error message: {}",
                error.message
            );
        }
    }

    #[test]
    fn chat_metadata_patch_rejects_invalid_discord_webhook_url() {
        let state = test_state("chat-metadata-invalid-discord-webhook");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({ "id": "chat-a", "name": "Chat A", "metadata": {} }),
        )
        .expect("chat should seed");

        let error = storage_update_inner(
            &state,
            "chats".to_string(),
            "chat-a".to_string(),
            json!({ "metadata": { "discordWebhookUrl": "not-a-discord-webhook" } }),
        )
        .expect_err("invalid Discord webhook metadata should reject");

        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains("Invalid Discord webhook URL"));
    }

    #[test]
    fn chat_metadata_create_rejects_invalid_discord_webhook_url() {
        let state = test_state("chat-metadata-create-invalid-webhook");

        let error = storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-a",
                "name": "Chat A",
                "metadata": { "discordWebhookUrl": "not-a-discord-webhook" }
            }),
        )
        .expect_err("invalid Discord webhook metadata should reject on create");

        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains("Invalid Discord webhook URL"));
        assert!(
            state
                .storage
                .get("chats", "chat-a")
                .expect("chat lookup should succeed")
                .is_none(),
            "invalid chat metadata should not persist"
        );
    }

    #[test]
    fn chat_metadata_create_normalizes_discord_webhook_url() {
        let state = test_state("chat-metadata-create-normalize-webhook");

        let created = storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-a",
                "name": "Chat A",
                "metadata": {
                    "discordWebhookUrl": "  https://discord.com/api/webhooks/123456789/token_AB-12  ",
                    "theme": "kept"
                }
            }),
        )
        .expect("valid Discord webhook metadata should create");

        assert_eq!(
            created["metadata"]["discordWebhookUrl"],
            json!("https://discord.com/api/webhooks/123456789/token_AB-12")
        );
        assert_eq!(created["metadata"]["theme"], json!("kept"));

        let cleared = storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-b",
                "name": "Chat B",
                "metadata": {
                    "discordWebhookUrl": null,
                    "theme": "kept"
                }
            }),
        )
        .expect("null Discord webhook metadata should clear on create");
        assert!(!cleared["metadata"]
            .as_object()
            .expect("metadata should stay an object")
            .contains_key("discordWebhookUrl"));

        let blank = storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-c",
                "name": "Chat C",
                "metadata": { "discordWebhookUrl": "   " }
            }),
        )
        .expect("blank Discord webhook metadata should clear on create");
        assert!(!blank["metadata"]
            .as_object()
            .expect("metadata should stay an object")
            .contains_key("discordWebhookUrl"));
    }

    #[test]
    fn chat_metadata_patch_clears_discord_webhook_url() {
        let state = test_state("chat-metadata-patch-clear-webhook");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-a",
                "name": "Chat A",
                "metadata": {
                    "discordWebhookUrl": "https://discord.com/api/webhooks/123456789/token_AB-12",
                    "theme": "kept"
                }
            }),
        )
        .expect("chat should seed");

        let updated = storage_update_inner(
            &state,
            "chats".to_string(),
            "chat-a".to_string(),
            json!({ "metadata": { "discordWebhookUrl": null } }),
        )
        .expect("null Discord webhook metadata should clear");

        assert!(!updated["metadata"]
            .as_object()
            .expect("metadata should stay an object")
            .contains_key("discordWebhookUrl"));
        assert_eq!(updated["metadata"]["theme"], json!("kept"));

        let restored = storage_update_inner(
            &state,
            "chats".to_string(),
            "chat-a".to_string(),
            json!({
                "metadata": {
                    "discordWebhookUrl": " https://discordapp.com/api/webhooks/123456789/token_AB-12 "
                }
            }),
        )
        .expect("valid Discord webhook metadata should update");
        assert_eq!(
            restored["metadata"]["discordWebhookUrl"],
            json!("https://discordapp.com/api/webhooks/123456789/token_AB-12")
        );

        let cleared = storage_update_inner(
            &state,
            "chats".to_string(),
            "chat-a".to_string(),
            json!({ "metadata": { "discordWebhookUrl": "  " } }),
        )
        .expect("blank Discord webhook metadata should clear");
        assert!(!cleared["metadata"]
            .as_object()
            .expect("metadata should stay an object")
            .contains_key("discordWebhookUrl"));
    }

    #[test]
    fn chat_metadata_create_normalizes_inactive_character_ids() {
        let state = test_state("chat-metadata-create-inactive-characters");

        let created = storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-a",
                "name": "Chat A",
                "characterIds": ["char-a", "char-b"],
                "metadata": {
                    "theme": "kept",
                    "inactiveCharacterIds": [" char-a ", "missing", "char-a", "char-b"]
                }
            }),
        )
        .expect("valid inactive character metadata should create");

        assert_eq!(
            created["metadata"]["inactiveCharacterIds"],
            json!(["char-a", "char-b"])
        );
        assert_eq!(created["metadata"]["theme"], json!("kept"));

        let error = storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-b",
                "name": "Chat B",
                "characterIds": ["char-a"],
                "metadata": { "inactiveCharacterIds": ["char-a", 3] }
            }),
        )
        .expect_err("non-string inactive character ids should reject on create");

        assert_eq!(error.code, "invalid_input");
    }

    #[test]
    fn chat_metadata_patch_normalizes_inactive_character_ids() {
        let state = test_state("chat-metadata-inactive-characters");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-a",
                "name": "Chat A",
                "characterIds": ["char-a", "char-b"],
                "metadata": { "theme": "kept" }
            }),
        )
        .expect("chat should seed");

        let updated = storage_update_inner(
            &state,
            "chats".to_string(),
            "chat-a".to_string(),
            json!({ "metadata": { "inactiveCharacterIds": [" char-a ", "missing", "char-a", "char-b"] } }),
        )
        .expect("valid inactive character metadata should update");

        assert_eq!(
            updated["metadata"]["inactiveCharacterIds"],
            json!(["char-a", "char-b"])
        );
        assert_eq!(updated["metadata"]["theme"], json!("kept"));

        let error = storage_update_inner(
            &state,
            "chats".to_string(),
            "chat-a".to_string(),
            json!({ "metadata": { "inactiveCharacterIds": ["char-a", 3] } }),
        )
        .expect_err("non-string inactive character ids should reject");
        assert_eq!(error.code, "invalid_input");
    }

    #[test]
    fn chat_metadata_patch_prunes_stored_inactive_ids_after_character_patch() {
        let state = test_state("chat-character-patch-prunes-inactive");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-a",
                "name": "Chat A",
                "characterIds": ["char-a", "char-b"],
                "metadata": {
                    "inactiveCharacterIds": ["char-b"],
                    "theme": "kept"
                }
            }),
        )
        .expect("chat should seed");

        let updated = storage_update_inner(
            &state,
            "chats".to_string(),
            "chat-a".to_string(),
            json!({ "characterIds": ["char-a"] }),
        )
        .expect("character-only patch should prune stale inactive ids");

        assert_eq!(updated["characterIds"], json!(["char-a"]));
        assert_eq!(updated["metadata"]["inactiveCharacterIds"], json!([]));
        assert_eq!(updated["metadata"]["theme"], json!("kept"));
    }

    #[test]
    fn chat_metadata_patch_normalizes_inactive_ids_against_patched_character_ids() {
        let state = test_state("chat-metadata-inactive-patched-characters");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-a",
                "name": "Chat A",
                "characterIds": ["char-a", "char-b"],
                "metadata": {}
            }),
        )
        .expect("chat should seed");

        let updated = storage_update_inner(
            &state,
            "chats".to_string(),
            "chat-a".to_string(),
            json!({
                "characterIds": ["char-c"],
                "metadata": { "inactiveCharacterIds": ["char-a", "char-c"] }
            }),
        )
        .expect("same patch should use the patched chat membership");

        assert_eq!(updated["characterIds"], json!(["char-c"]));
        assert_eq!(
            updated["metadata"]["inactiveCharacterIds"],
            json!(["char-c"])
        );
    }

    #[test]
    fn generic_message_content_update_prunes_stale_chat_memories() {
        let state = test_state("generic-message-edit-memory-prune");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-1",
                "name": "Memory chat",
                "memories": [
                    {
                        "id": "keep-before",
                        "messageIds": ["message-before"],
                        "lastMessageAt": "2026-06-01T09:00:00.000Z"
                    },
                    {
                        "id": "drop-edited",
                        "messageIds": ["message-1"],
                        "lastMessageAt": "2026-06-01T10:00:00.000Z"
                    },
                    {
                        "id": "drop-newer",
                        "messageIds": ["message-after"],
                        "lastMessageAt": "2026-06-01T10:01:00.000Z"
                    }
                ]
            }),
        )
        .expect("chat should seed");
        storage_create_inner(
            &state,
            "messages".to_string(),
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "old visible text",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "swipes": [{ "content": "old visible text" }]
            }),
        )
        .expect("message should seed");

        storage_update_inner(
            &state,
            "messages".to_string(),
            "message-1".to_string(),
            json!({ "content": "new visible text" }),
        )
        .expect("message edit should update");
        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should exist");
        let memory_ids = chat["memories"]
            .as_array()
            .expect("memories should be an array")
            .iter()
            .filter_map(|memory| memory.get("id").and_then(Value::as_str))
            .collect::<Vec<_>>();

        assert_eq!(memory_ids, vec!["keep-before"]);
    }

    #[test]
    fn projected_message_list_reflects_a_just_added_swipe() {
        let state = test_state("projected-list-after-add-swipe");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({ "id": "chat-1", "name": "Swipe chat" }),
        )
        .expect("chat should seed");
        storage_create_inner(
            &state,
            "messages".to_string(),
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "activeSwipeIndex": 0,
                "swipes": [{ "content": "first" }]
            }),
        )
        .expect("message should seed");
        // Warm every read path the client uses before the regeneration lands.
        let timeline_options = json!({
            "filters": { "chatId": "chat-1" },
            "limit": 20,
            "fields": ["id", "chatId", "role", "content", "activeSwipeIndex", "swipeCount", "extra", "createdAt"]
        });
        storage_list_inner(
            &state,
            "messages".to_string(),
            Some(timeline_options.clone()),
        )
        .expect("timeline list should read");

        let added = chats::message_swipes(
            &state,
            "POST",
            "chat-1",
            "message-1",
            json!({ "content": "second" }),
        )
        .expect("swipe should be added");
        assert_eq!(added["activeSwipeIndex"], json!(1));

        for options in [
            timeline_options,
            json!({ "filters": { "chatId": "chat-1" } }),
            json!({
                "filters": { "chatId": "chat-1" },
                "orderBy": "createdAt",
                "descending": true,
                "limit": 24,
                "fields": ["id", "chatId", "role", "content", "activeSwipeIndex", "swipeCount", "createdAt"]
            }),
        ] {
            let listed = storage_list_inner(&state, "messages".to_string(), Some(options.clone()))
                .expect("messages should list");
            let row = listed
                .as_array()
                .and_then(|rows| rows.iter().find(|row| row["id"] == json!("message-1")))
                .cloned()
                .unwrap_or_else(|| panic!("message-1 missing for {options}"));
            assert_eq!(
                row["activeSwipeIndex"],
                json!(1),
                "stale active swipe for {options}"
            );
            assert_eq!(
                row["content"],
                json!("second"),
                "stale content for {options}"
            );
        }
    }

    #[test]
    fn generic_message_metadata_update_stays_journal_backed_without_rewriting_swipes() {
        let state = test_state("generic-message-metadata-journal");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({ "id": "chat-1", "name": "Metadata chat" }),
        )
        .expect("chat should seed");
        let prompt_snapshot = json!({
            "messages": [{ "role": "user", "content": "hello" }],
            "parameters": {},
            "generationInfo": {}
        });
        storage_create_inner(
            &state,
            "messages".to_string(),
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "visible text",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "activeSwipeIndex": 0,
                "swipes": [{
                    "content": "visible text",
                    "extra": { "generationPromptSnapshot": prompt_snapshot.clone() }
                }]
            }),
        )
        .expect("message should seed");
        let collections = state.storage.root().join("collections");
        let messages_path = collections.join("messages.json");
        let swipes_path = collections.join("message-swipes.json");
        let messages_before = std::fs::read(&messages_path).expect("messages should be readable");
        let swipes_before = std::fs::read(&swipes_path).expect("swipes should be readable");

        let updated = storage_update_inner(
            &state,
            "messages".to_string(),
            "message-1".to_string(),
            json!({
                "extra": {
                    "generationPromptSnapshot": prompt_snapshot.clone(),
                    "memoryCapture": { "status": "completed" }
                }
            }),
        )
        .expect("metadata-only message update should succeed");
        let mut stored = state
            .storage
            .get("messages", "message-1")
            .expect("message should read")
            .expect("message should exist");
        message_swipes::materialize_message(&state, &mut stored, true)
            .expect("message swipes should materialize");

        assert_eq!(
            updated["extra"]["generationPromptSnapshot"],
            prompt_snapshot
        );
        assert_eq!(
            stored["extra"]["memoryCapture"]["status"],
            json!("completed")
        );
        assert_eq!(
            std::fs::read(&messages_path).expect("messages should remain readable"),
            messages_before,
            "metadata-only updates must not rewrite the large messages primary"
        );
        assert_eq!(
            std::fs::read(&swipes_path).expect("swipes should remain readable"),
            swipes_before,
            "unchanged swipe-owned metadata must not rewrite sidecars"
        );
        assert!(
            collections.join("messages.pending.jsonl").is_file(),
            "the acknowledged metadata patch should remain durable in the collection journal"
        );

        let changed_prompt_snapshot = json!({
            "messages": [{ "role": "user", "content": "changed prompt" }],
            "parameters": {},
            "generationInfo": {}
        });
        let changed = storage_update_inner(
            &state,
            "messages".to_string(),
            "message-1".to_string(),
            json!({
                "extra": {
                    "generationPromptSnapshot": changed_prompt_snapshot.clone(),
                    "memoryCapture": { "status": "completed" }
                }
            }),
        )
        .expect("changed swipe-owned metadata should use the atomic path");
        assert_eq!(
            changed["extra"]["generationPromptSnapshot"],
            changed_prompt_snapshot
        );
        assert!(
            !collections.join("messages.pending.jsonl").exists(),
            "the atomic swipe update should materialize the earlier parent journal"
        );
    }

    #[test]
    fn generic_message_content_update_malformed_memories_fail_before_message_write() {
        let state = test_state("generic-message-edit-malformed-preflight");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Memory chat",
                    "memories": "{not valid json"
                }),
            )
            .expect("chat should seed");
        storage_create_inner(
            &state,
            "messages".to_string(),
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "old visible text",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "swipes": [{ "content": "old visible text" }]
            }),
        )
        .expect("message should seed");

        let error = storage_update_inner(
            &state,
            "messages".to_string(),
            "message-1".to_string(),
            json!({ "content": "new visible text" }),
        )
        .expect_err("malformed memories should fail before message write");
        let message = state
            .storage
            .get("messages", "message-1")
            .expect("message should read")
            .expect("message should exist");

        assert_eq!(error.code, "invalid_input");
        assert_eq!(message["content"], json!("old visible text"));
    }

    #[test]
    fn generic_message_content_update_rolls_back_when_memory_cleanup_fails() {
        let state = test_state("generic-message-edit-atomic-failure");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Memory chat",
                    "memories": [
                        {
                            "id": "keep-before",
                            "messageIds": ["message-before"],
                            "lastMessageAt": "2026-06-01T09:00:00.000Z"
                        },
                        {
                            "id": "__fail_after_message_mutation__",
                            "messageIds": ["message-before"],
                            "lastMessageAt": "2026-06-01T09:30:00.000Z"
                        },
                        {
                            "id": "drop-edited",
                            "messageIds": ["message-1"],
                            "lastMessageAt": "2026-06-01T10:00:00.000Z"
                        },
                        {
                            "id": "drop-newer",
                            "lastMessageAt": "2026-06-01T10:01:00.000Z"
                        }
                    ]
                }),
            )
            .expect("chat should seed");
        storage_create_inner(
            &state,
            "messages".to_string(),
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "old visible text",
                "createdAt": "2026-06-01T10:00:00.000Z",
                "swipes": [{ "content": "old visible text" }]
            }),
        )
        .expect("message should seed");

        let error = storage_update_inner(
            &state,
            "messages".to_string(),
            "message-1".to_string(),
            json!({ "content": "new visible text" }),
        )
        .expect_err("cleanup failure should abort generic message edit");
        let message = state
            .storage
            .get("messages", "message-1")
            .expect("message should read")
            .expect("message should exist");
        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should exist");
        let memory_ids = chat["memories"]
            .as_array()
            .expect("memories should be an array")
            .iter()
            .filter_map(|memory| memory.get("id").and_then(Value::as_str))
            .collect::<Vec<_>>();

        assert_eq!(error.code, "invalid_input");
        assert_eq!(message["content"], json!("old visible text"));
        assert_eq!(
            memory_ids,
            vec![
                "keep-before",
                "__fail_after_message_mutation__",
                "drop-edited",
                "drop-newer"
            ]
        );
    }

    fn seed_linked_character_book(state: &AppState) {
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "character-1",
                    "name": "Mira",
                    "data": {
                        "name": "Mira",
                        "character_book": {
                            "extensions": {
                                "sillytavern": {
                                    "source": "card",
                                    "preserved": true
                                }
                            },
                            "entries": [
                                {
                                    "name": "Old",
                                    "comment": "Old",
                                    "content": "old text",
                                    "keys": ["old"],
                                    "secondary_keys": []
                                }
                            ]
                        },
                        "extensions": {
                            "importMetadata": {
                                "embeddedLorebook": {
                                    "hasEmbeddedLorebook": true,
                                    "lorebookId": "linked-book",
                                    "entriesImported": 1
                                }
                            }
                        }
                    }
                }),
            )
            .expect("character should seed");
        state
            .storage
            .create(
                "lorebooks",
                json!({
                    "id": "linked-book",
                    "name": "Mira Lorebook",
                    "category": "character",
                    "sourceCharacterId": "character-1"
                }),
            )
            .expect("lorebook should seed");
    }

    fn character_book_entries(state: &AppState) -> Vec<Value> {
        state
            .storage
            .get("characters", "character-1")
            .expect("character should read")
            .and_then(|character| {
                character
                    .pointer("/data/character_book/entries")
                    .and_then(Value::as_array)
                    .cloned()
            })
            .unwrap_or_default()
    }

    fn first_character_book_entry(state: &AppState) -> Value {
        character_book_entries(state)
            .into_iter()
            .next()
            .expect("character book should have an entry")
    }

    fn character_book_header(state: &AppState) -> Value {
        let mut book = state
            .storage
            .get("characters", "character-1")
            .expect("character should read")
            .and_then(|character| {
                character
                    .pointer("/data/character_book")
                    .and_then(Value::as_object)
                    .cloned()
            })
            .expect("character book should exist");
        book.remove("entries");
        Value::Object(book)
    }

    fn entry_exists(state: &AppState, id: &str) -> bool {
        state
            .storage
            .get("lorebook-entries", id)
            .expect("entry lookup should not fail")
            .is_some()
    }

    fn cleanup_registered(collection: &str, cleanup: contracts::DeleteCleanup) -> bool {
        contracts::collection_contract(collection)
            .expect("collection should be registered")
            .delete_cleanup
            .contains(&cleanup)
    }

    #[test]
    fn creating_linked_lorebook_entry_syncs_character_book() {
        let state = test_state("linked-character-book-entry-create");
        seed_linked_character_book(&state);

        storage_create_inner(
            &state,
            "lorebook-entries".to_string(),
            json!({
                "lorebookId": "linked-book",
                "name": "Moon",
                "content": "moon text",
                "keys": ["moon"],
                "secondaryKeys": ["silver"],
                "order": 4,
                "position": "after_char"
            }),
        )
        .expect("entry create should sync");

        let entry = first_character_book_entry(&state);
        assert_eq!(entry.get("name").and_then(Value::as_str), Some("Moon"));
        assert_eq!(
            entry.get("content").and_then(Value::as_str),
            Some("moon text")
        );
        assert_eq!(entry["keys"], json!(["moon"]));
        assert_eq!(entry["secondary_keys"], json!(["silver"]));
        assert_eq!(
            entry.get("insertion_order").and_then(Value::as_i64),
            Some(4)
        );
        assert_eq!(
            entry.get("position").and_then(Value::as_str),
            Some("after_char")
        );
    }

    #[test]
    fn numeric_after_char_position_syncs_to_character_book() {
        let state = test_state("linked-character-book-numeric-position");
        seed_linked_character_book(&state);

        storage_create_inner(
            &state,
            "lorebook-entries".to_string(),
            json!({
                "lorebookId": "linked-book",
                "name": "Depth",
                "content": "numeric position",
                "keys": ["depth"],
                "position": 1
            }),
        )
        .expect("entry create should sync numeric position");

        let entry = first_character_book_entry(&state);
        assert_eq!(
            entry.get("position").and_then(Value::as_str),
            Some("after_char")
        );
    }

    #[test]
    fn linked_lorebook_entry_create_is_atomic_when_character_book_sync_fails() {
        let state = test_state("linked-character-book-entry-create-atomic");
        seed_linked_character_book(&state);
        state
            .storage
            .patch(
                "characters",
                "character-1",
                json!({
                    "data": {
                        "name": "Mira",
                        "character_book": "malformed",
                        "extensions": {
                            "importMetadata": {
                                "embeddedLorebook": {
                                    "hasEmbeddedLorebook": true,
                                    "lorebookId": "linked-book",
                                    "entriesImported": 1
                                }
                            }
                        }
                    }
                }),
            )
            .expect("malformed linked character book should seed");

        let error = storage_create_inner(
            &state,
            "lorebook-entries".to_string(),
            json!({
                "id": "entry-atomic",
                "lorebookId": "linked-book",
                "name": "Atomic",
                "content": "should not persist",
                "keys": ["atomic"]
            }),
        )
        .expect_err("malformed linked character book should reject the entry create");

        assert_eq!(error.code, "invalid_input");
        assert!(!entry_exists(&state, "entry-atomic"));
    }

    #[test]
    fn linked_lorebook_metadata_update_is_atomic_when_character_book_sync_fails() {
        let state = test_state("linked-character-book-metadata-update-atomic");
        seed_linked_character_book(&state);
        state
            .storage
            .patch(
                "characters",
                "character-1",
                json!({
                    "data": {
                        "name": "Mira",
                        "character_book": "malformed",
                        "extensions": {
                            "importMetadata": {
                                "embeddedLorebook": {
                                    "hasEmbeddedLorebook": true,
                                    "lorebookId": "linked-book",
                                    "entriesImported": 1
                                }
                            }
                        }
                    }
                }),
            )
            .expect("malformed linked character book should seed");

        let error = storage_update_inner(
            &state,
            "lorebooks".to_string(),
            "linked-book".to_string(),
            json!({
                "name": "Should Roll Back"
            }),
        )
        .expect_err("malformed linked character book should reject the metadata update");

        assert_eq!(error.code, "invalid_input");
        let lorebook = state
            .storage
            .get("lorebooks", "linked-book")
            .expect("lorebook should read")
            .expect("lorebook should still exist");
        assert_eq!(
            lorebook.get("name").and_then(Value::as_str),
            Some("Mira Lorebook")
        );
    }

    #[test]
    fn updating_linked_lorebook_entry_syncs_character_book() {
        let state = test_state("linked-character-book-entry-update");
        seed_linked_character_book(&state);
        storage_create_inner(
            &state,
            "lorebook-entries".to_string(),
            json!({
                "id": "entry-1",
                "lorebookId": "linked-book",
                "name": "Moon",
                "content": "moon text",
                "keys": ["moon"]
            }),
        )
        .expect("entry should seed through create");

        storage_update_inner(
            &state,
            "lorebook-entries".to_string(),
            "entry-1".to_string(),
            json!({
                "name": "Sun",
                "content": "sun text",
                "keys": ["sun"],
                "enabled": false
            }),
        )
        .expect("entry update should sync");

        let entry = first_character_book_entry(&state);
        assert_eq!(entry.get("name").and_then(Value::as_str), Some("Sun"));
        assert_eq!(
            entry.get("content").and_then(Value::as_str),
            Some("sun text")
        );
        assert_eq!(entry["keys"], json!(["sun"]));
        assert_eq!(entry.get("enabled").and_then(Value::as_bool), Some(false));
    }

    #[test]
    fn updating_linked_lorebook_metadata_syncs_character_book_header() {
        let state = test_state("linked-character-book-metadata-update");
        seed_linked_character_book(&state);
        state
            .storage
            .create(
                "lorebook-entries",
                json!({
                    "id": "entry-1",
                    "lorebookId": "linked-book",
                    "name": "Moon",
                    "content": "moon text",
                    "keys": ["moon"]
                }),
            )
            .expect("entry should seed");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "character-other",
                    "name": "Other",
                    "data": {
                        "name": "Other",
                        "character_book": {
                            "name": "Other Header",
                            "entries": []
                        },
                        "extensions": {
                            "importMetadata": {
                                "embeddedLorebook": {
                                    "hasEmbeddedLorebook": true,
                                    "lorebookId": "other-book",
                                    "entriesImported": 0
                                }
                            }
                        }
                    }
                }),
            )
            .expect("unrelated linked character should seed");

        storage_update_inner(
            &state,
            "lorebooks".to_string(),
            "linked-book".to_string(),
            json!({
                "name": "Updated Mira Lorebook",
                "description": "Fresh linked header",
                "scanDepth": 7,
                "tokenBudget": 333,
                "recursiveScanning": true
            }),
        )
        .expect("lorebook metadata update should sync");

        assert_eq!(
            character_book_header(&state),
            json!({
                "name": "Updated Mira Lorebook",
                "description": "Fresh linked header",
                "scan_depth": 7,
                "token_budget": 333,
                "recursive_scanning": true,
                "extensions": {
                    "sillytavern": {
                        "source": "card",
                        "preserved": true
                    }
                }
            })
        );
        let entry = first_character_book_entry(&state);
        assert_eq!(entry.get("name").and_then(Value::as_str), Some("Moon"));
        assert_eq!(
            entry.get("content").and_then(Value::as_str),
            Some("moon text")
        );
        let other = state
            .storage
            .get("characters", "character-other")
            .expect("other character should read")
            .expect("other character should exist");
        assert_eq!(
            other
                .pointer("/data/character_book/name")
                .and_then(Value::as_str),
            Some("Other Header")
        );
    }

    #[test]
    fn moving_entry_out_of_linked_lorebook_removes_it_from_character_book() {
        let state = test_state("linked-character-book-entry-move");
        seed_linked_character_book(&state);
        state
            .storage
            .create("lorebooks", json!({ "id": "other-book", "name": "Other" }))
            .expect("target lorebook should seed");
        storage_create_inner(
            &state,
            "lorebook-entries".to_string(),
            json!({
                "id": "entry-1",
                "lorebookId": "linked-book",
                "name": "Moon",
                "content": "moon text",
                "keys": ["moon"]
            }),
        )
        .expect("entry should seed through create");

        storage_update_inner(
            &state,
            "lorebook-entries".to_string(),
            "entry-1".to_string(),
            json!({ "lorebookId": "other-book" }),
        )
        .expect("moving entry should sync source lorebook");

        assert!(character_book_entries(&state).is_empty());
    }

    #[test]
    fn deleting_linked_lorebook_entry_syncs_character_book() {
        let state = test_state("linked-character-book-entry-delete");
        seed_linked_character_book(&state);
        storage_create_inner(
            &state,
            "lorebook-entries".to_string(),
            json!({
                "id": "entry-1",
                "lorebookId": "linked-book",
                "name": "Moon",
                "content": "moon text",
                "keys": ["moon"]
            }),
        )
        .expect("entry should seed through create");

        delete_entity(&state, "lorebook-entries", "entry-1", false)
            .expect("entry delete should sync");

        assert!(character_book_entries(&state).is_empty());
    }

    #[test]
    fn lorebook_entry_create_and_update_validate_folder_ownership() {
        let state = test_state("lorebook-entry-folder-ownership");
        create_lorebook(&state, "book");
        create_lorebook(&state, "other");
        create_lorebook_folder(&state, "folder-book", "book", None, None);
        create_lorebook_folder(&state, "folder-other", "other", None, None);

        let created = storage_create_inner(
            &state,
            "lorebook-entries".to_string(),
            json!({
                "id": "entry-valid",
                "lorebookId": " book ",
                "folderId": " folder-book ",
                "name": "Valid",
                "content": "valid"
            }),
        )
        .expect("entry should accept folder in same lorebook");
        assert_eq!(created["lorebookId"], "book");
        assert_eq!(created["folderId"], "folder-book");

        let missing_folder = storage_create_inner(
            &state,
            "lorebook-entries".to_string(),
            json!({
                "id": "entry-missing",
                "lorebookId": "book",
                "folderId": "missing-folder",
                "name": "Missing",
                "content": "missing"
            }),
        )
        .expect_err("missing lorebook entry folder should reject create");
        assert_eq!(missing_folder.code, "invalid_input");

        let cross_lorebook = storage_create_inner(
            &state,
            "lorebook-entries".to_string(),
            json!({
                "id": "entry-cross",
                "lorebookId": "book",
                "folderId": "folder-other",
                "name": "Cross",
                "content": "cross"
            }),
        )
        .expect_err("cross-lorebook entry folder should reject create");
        assert_eq!(cross_lorebook.code, "invalid_input");

        let update_cross_lorebook = storage_update_inner(
            &state,
            "lorebook-entries".to_string(),
            "entry-valid".to_string(),
            json!({ "folderId": "folder-other" }),
        )
        .expect_err("cross-lorebook entry folder should reject update");
        assert_eq!(update_cross_lorebook.code, "invalid_input");

        let move_with_stale_folder = storage_update_inner(
            &state,
            "lorebook-entries".to_string(),
            "entry-valid".to_string(),
            json!({ "lorebookId": "other" }),
        )
        .expect_err("moving entry across lorebooks should not keep stale folderId");
        assert_eq!(move_with_stale_folder.code, "invalid_input");

        let trimmed_owner = storage_update_inner(
            &state,
            "lorebook-entries".to_string(),
            "entry-valid".to_string(),
            json!({ "lorebookId": " book " }),
        )
        .expect("padded lorebookId should normalize before storage");
        assert_eq!(trimmed_owner["lorebookId"], "book");

        let cleared = storage_update_inner(
            &state,
            "lorebook-entries".to_string(),
            "entry-valid".to_string(),
            json!({ "folderId": null }),
        )
        .expect("clearing folderId should stay valid");
        assert!(cleared.get("folderId").is_none_or(Value::is_null));
    }

    #[test]
    fn lorebook_entry_create_and_update_clamp_role() {
        let state = test_state("lorebook-entry-role-clamp");
        create_lorebook(&state, "book");

        let created = storage_create_inner(
            &state,
            "lorebook-entries".to_string(),
            json!({
                "id": "entry-invalid-role",
                "lorebookId": "book",
                "name": "Invalid Role",
                "content": "invalid",
                "role": "tool"
            }),
        )
        .expect("entry create should clamp invalid role");
        assert_eq!(created["role"], "system");

        let numeric = storage_update_inner(
            &state,
            "lorebook-entries".to_string(),
            "entry-invalid-role".to_string(),
            json!({ "role": 2 }),
        )
        .expect("entry update should accept numeric assistant role");
        assert_eq!(numeric["role"], "assistant");

        let invalid = storage_update_inner(
            &state,
            "lorebook-entries".to_string(),
            "entry-invalid-role".to_string(),
            json!({ "role": " narrator " }),
        )
        .expect("entry update should clamp invalid role");
        assert_eq!(invalid["role"], "system");

        let defaulted = storage_create_inner(
            &state,
            "lorebook-entries".to_string(),
            json!({
                "id": "entry-default-role",
                "lorebookId": "book",
                "name": "Default Role",
                "content": "default"
            }),
        )
        .expect("entry create should default missing role");
        assert_eq!(defaulted["role"], "system");
    }

    #[test]
    fn lorebook_entry_searchable_patch_clears_stored_embedding() {
        for (label, patch) in [
            ("name", json!({ "name": "Fresh name" })),
            ("description", json!({ "description": "Fresh description" })),
            ("content", json!({ "content": "Fresh content" })),
            ("keys", json!({ "keys": ["fresh"] })),
            (
                "secondary-keys",
                json!({ "secondaryKeys": ["fresh-secondary"] }),
            ),
            (
                "exclude-vectorization",
                json!({ "excludeFromVectorization": true }),
            ),
        ] {
            let state = test_state(&format!("lorebook-entry-embedding-{label}"));
            create_lorebook(&state, "book");
            storage_create_inner(
                &state,
                "lorebook-entries".to_string(),
                json!({
                    "id": "entry-vector",
                    "lorebookId": "book",
                    "name": "Old name",
                    "content": "Old content",
                    "keys": ["old"],
                    "secondaryKeys": ["old-secondary"],
                    "excludeFromVectorization": false,
                    "embedding": [0.1, 0.2],
                    "embeddingModel": "old-model",
                    "embeddingConnectionId": "old-connection",
                    "embeddingUpdatedAt": "2026-01-01T00:00:00Z"
                }),
            )
            .expect("entry should seed");

            let updated = storage_update_inner(
                &state,
                "lorebook-entries".to_string(),
                "entry-vector".to_string(),
                patch,
            )
            .expect("searchable patch should update entry");

            assert!(updated.get("embedding").is_none_or(Value::is_null));
            assert!(updated.get("embeddingModel").is_none_or(Value::is_null));
            assert!(updated
                .get("embeddingConnectionId")
                .is_none_or(Value::is_null));
            assert!(updated.get("embeddingUpdatedAt").is_none_or(Value::is_null));
        }
    }

    #[test]
    fn lorebook_entry_non_searchable_patch_preserves_stored_embedding() {
        let state = test_state("lorebook-entry-embedding-preserve");
        create_lorebook(&state, "book");
        storage_create_inner(
            &state,
            "lorebook-entries".to_string(),
            json!({
                "id": "entry-vector",
                "lorebookId": "book",
                "name": "Vector name",
                "content": "Vector content",
                "embedding": [0.1, 0.2],
                "embeddingModel": "old-model",
                "embeddingConnectionId": "old-connection",
                "embeddingUpdatedAt": "2026-01-01T00:00:00Z"
            }),
        )
        .expect("entry should seed");

        let updated = storage_update_inner(
            &state,
            "lorebook-entries".to_string(),
            "entry-vector".to_string(),
            json!({ "enabled": false }),
        )
        .expect("non-searchable patch should update entry");

        assert_eq!(updated["embedding"], json!([0.1, 0.2]));
        assert_eq!(updated["embeddingModel"], "old-model");
        assert_eq!(updated["embeddingConnectionId"], "old-connection");
        assert_eq!(updated["embeddingUpdatedAt"], "2026-01-01T00:00:00Z");
    }

    #[test]
    fn generic_storage_commands_reject_unsupported_entities() {
        let state = test_state("unsupported-entity");

        let create_error = storage_create_inner(
            &state,
            "typo-collection".to_string(),
            json!({ "id": "row-1" }),
        )
        .expect_err("unsupported create should be rejected");
        assert_eq!(create_error.code, "invalid_input");
        assert!(create_error
            .message
            .contains("Unsupported storage entity: typo-collection"));
        assert!(!state
            .data_dir
            .join("data")
            .join("collections")
            .join("typo-collection.json")
            .exists());

        storage_list_inner(&state, "typo-collection".to_string(), None)
            .expect_err("unsupported list should be rejected");
        storage_get_inner(
            &state,
            "typo-collection".to_string(),
            "row-1".to_string(),
            None,
        )
        .expect_err("unsupported get should be rejected");
        storage_update_inner(
            &state,
            "typo-collection".to_string(),
            "row-1".to_string(),
            json!({ "name": "Nope" }),
        )
        .expect_err("unsupported update should be rejected");
        delete_entity(&state, "typo-collection", "row-1", false)
            .expect_err("unsupported delete should be rejected");
    }

    #[test]
    fn generic_storage_commands_still_accept_supported_entities() {
        let state = test_state("supported-entity");

        storage_create_inner(
            &state,
            "characters".to_string(),
            json!({ "id": "char-1", "data": { "name": "Rina" } }),
        )
        .expect("supported create should succeed");

        let read = storage_get_inner(&state, "characters".to_string(), "char-1".to_string(), None)
            .expect("supported get should succeed");
        assert_eq!(read["id"], "char-1");
    }

    #[test]
    fn storage_list_where_in_reads_projected_character_rows() {
        let state = test_state("where-in-character-projection");
        state
            .storage
            .replace_all(
                "characters",
                vec![
                    json!({
                        "id": "char-c",
                        "createdAt": "2026-01-03T00:00:00Z",
                        "data": {
                            "name": "Cora",
                            "description": "not requested",
                            "extensions": { "fav": false, "nameColor": "#abcdef" }
                        }
                    }),
                    json!({
                        "id": "char-b",
                        "createdAt": "2026-01-02T00:00:00Z",
                        "data": { "name": "Bex", "extensions": { "fav": true } }
                    }),
                    json!({
                        "id": "char-a",
                        "createdAt": "2026-01-01T00:00:00Z",
                        "avatarPath": "data:image/png;base64,large-avatar",
                        "avatarFilePath": "C:\\Marinara\\avatars\\characters\\char-a.png",
                        "avatarFilename": "char-a.png",
                        "data": {
                            "name": "Ari",
                            "description": "not requested",
                            "extensions": { "fav": true, "nameColor": "#123456" }
                        }
                    }),
                ],
            )
            .expect("characters should seed");

        let result = storage_list_inner(
            &state,
            "characters".to_string(),
            Some(json!({
                "whereIn": {
                    "field": "id",
                    "values": ["char-c", "char-a", "char-a"]
                },
                "fields": ["id", "data", "avatarPath", "avatarFilePath", "avatarFilename", "createdAt"],
                "fieldSelections": { "data": ["name", "extensions.fav"] },
                "orderBy": "id"
            })),
        )
        .expect("whereIn projected list should succeed");

        let rows = result.as_array().expect("storage_list returns an array");
        let ids: Vec<_> = rows
            .iter()
            .filter_map(|row| row.get("id").and_then(Value::as_str))
            .collect();
        assert_eq!(ids, vec!["char-a", "char-c"]);
        assert_eq!(
            rows[0],
            json!({
                "id": "char-a",
                "data": {
                    "name": "Ari",
                    "extensions": { "fav": true }
                },
                "avatarFilePath": "C:\\Marinara\\avatars\\characters\\char-a.png",
                "avatarFilename": "char-a.png",
                "createdAt": "2026-01-01T00:00:00Z"
            })
        );
        assert_eq!(
            rows[1],
            json!({
                "id": "char-c",
                "data": {
                    "name": "Cora",
                    "extensions": { "fav": false }
                },
                "createdAt": "2026-01-03T00:00:00Z"
            })
        );
    }

    #[test]
    fn storage_list_recent_chats_uses_sqlite_summary_read_model() {
        let state = test_state("recent-chat-summaries-sqlite-read-model");
        state
            .storage
            .replace_all(
                "chats",
                vec![
                    json!({
                        "id": "older",
                        "name": "Older",
                        "mode": "chat",
                        "createdAt": "2026-01-01T00:00:00Z",
                        "updatedAt": "2026-01-02T00:00:00Z",
                        "metadata": { "pinned": false, "tags": ["slow"], "secret": "omit" }
                    }),
                    json!({
                        "id": "newest",
                        "name": "Newest",
                        "mode": "roleplay",
                        "createdAt": "2026-01-01T00:00:00Z",
                        "updatedAt": "2026-01-04T00:00:00Z",
                        "metadata": { "pinned": true, "tags": ["hot"], "secret": "omit" }
                    }),
                    json!({
                        "id": "middle",
                        "name": "Middle",
                        "mode": "fanfic",
                        "createdAt": "2026-01-01T00:00:00Z",
                        "updatedAt": "2026-01-03T00:00:00Z",
                        "metadata": { "pinned": false, "tags": ["warm"], "secret": "omit" }
                    }),
                ],
            )
            .expect("chats should seed");
        let sqlite_path = state.storage.root().join("storage.sqlite3");
        std::fs::remove_file(&sqlite_path).expect("test should remove eager read model");

        let result = storage_list_inner(
            &state,
            "chats".to_string(),
            Some(json!({
                "fields": ["id", "name", "mode", "updatedAt", "metadata"],
                "fieldSelections": { "metadata": ["pinned", "tags"] },
                "orderBy": "updatedAt",
                "descending": true,
                "limit": 2
            })),
        )
        .expect("recent chat summary list should succeed");

        assert_eq!(
            result,
            json!([
                {
                    "id": "newest",
                    "name": "Newest",
                    "mode": "roleplay",
                    "updatedAt": "2026-01-04T00:00:00Z",
                    "metadata": { "pinned": true, "tags": ["hot"] }
                },
                {
                    "id": "middle",
                    "name": "Middle",
                    "mode": "fanfic",
                    "updatedAt": "2026-01-03T00:00:00Z",
                    "metadata": { "pinned": false, "tags": ["warm"] }
                }
            ])
        );
        assert!(
            sqlite_path.is_file(),
            "covered recent chat summary command should rebuild the SQLite read model"
        );
    }
    #[test]
    fn storage_list_filtered_projected_rows_keep_sort_and_nested_selection() {
        let state = test_state("storage-list-filtered-projected");
        state
            .storage
            .replace_all(
                "characters",
                vec![
                    json!({
                        "id": "char-b",
                        "folderId": "folder-a",
                        "sortOrder": 2,
                        "data": {
                            "name": "Bina",
                            "description": "large prompt not requested",
                            "extensions": { "fav": true, "nameColor": "#abcdef" }
                        },
                        "avatar": "large avatar payload not requested"
                    }),
                    json!({
                        "id": "char-skip",
                        "folderId": "folder-b",
                        "sortOrder": 0,
                        "data": {
                            "name": "Skip",
                            "description": "large prompt not requested",
                            "extensions": { "fav": false, "nameColor": "#123456" }
                        },
                        "avatar": "large avatar payload not requested"
                    }),
                    json!({
                        "id": "char-a",
                        "folderId": "folder-a",
                        "sortOrder": 1,
                        "data": {
                            "name": "Ari",
                            "description": "large prompt not requested",
                            "extensions": { "fav": false, "nameColor": "#654321" }
                        },
                        "avatar": "large avatar payload not requested"
                    }),
                ],
            )
            .expect("characters should seed");

        let result = storage_list_inner(
            &state,
            "characters".to_string(),
            Some(json!({
                "filters": { "folderId": "folder-a" },
                "fields": ["id", "data"],
                "fieldSelections": { "data": ["name", "extensions.fav"] }
            })),
        )
        .expect("filtered projected list should succeed");

        assert_eq!(
            result,
            json!([
                {
                    "id": "char-a",
                    "data": { "name": "Ari", "extensions": { "fav": false } }
                },
                {
                    "id": "char-b",
                    "data": { "name": "Bina", "extensions": { "fav": true } }
                }
            ])
        );
    }
    #[test]
    fn storage_list_accepts_mixed_legacy_sort_value_types() {
        assert_ne!(
            compare_json_values(Some(&json!(1)), Some(&json!("legacy"))),
            std::cmp::Ordering::Equal,
            "different JSON types need a deterministic order for a total comparator"
        );
        assert_ne!(
            compare_json_values(Some(&json!([1])), Some(&json!([2]))),
            std::cmp::Ordering::Equal,
            "distinct arrays need a deterministic order"
        );
        assert_ne!(
            compare_json_values(Some(&json!({ "rank": 1 })), Some(&json!({ "rank": 2 }))),
            std::cmp::Ordering::Equal,
            "distinct objects need a deterministic order"
        );

        let state = test_state("storage-list-mixed-sort-types");
        let rows = (0..24)
            .map(|index| {
                let sort_order = if index % 3 == 0 {
                    json!(index)
                } else {
                    json!(format!("legacy-{index:02}"))
                };
                json!({
                    "id": format!("row-{index:02}"),
                    "sortOrder": sort_order
                })
            })
            .collect();
        state
            .storage
            .replace_all("characters", rows)
            .expect("mixed legacy rows should seed");

        let result = storage_list_inner(&state, "characters".to_string(), None)
            .expect("mixed legacy sort values should not panic");

        assert_eq!(result.as_array().map(Vec::len), Some(24));
    }
    #[test]
    fn storage_list_where_in_projected_rows_sort_by_unrequested_field() {
        let state = test_state("where-in-character-sort-projection");
        state
            .storage
            .replace_all(
                "characters",
                vec![
                    json!({
                        "id": "char-c",
                        "createdAt": "2026-01-03T00:00:00Z",
                        "data": { "name": "Cora" }
                    }),
                    json!({
                        "id": "char-a",
                        "createdAt": "2026-01-01T00:00:00Z",
                        "data": { "name": "Ari" }
                    }),
                ],
            )
            .expect("characters should seed");

        let explicit_sort = storage_list_inner(
            &state,
            "characters".to_string(),
            Some(json!({
                "whereIn": {
                    "field": "id",
                    "values": ["char-c", "char-a"]
                },
                "fields": ["id"],
                "orderBy": "createdAt"
            })),
        )
        .expect("projected whereIn list should sort by unrequested orderBy field");

        assert_eq!(
            explicit_sort,
            json!([
                { "id": "char-a" },
                { "id": "char-c" }
            ])
        );

        let default_sort = storage_list_inner(
            &state,
            "characters".to_string(),
            Some(json!({
                "whereIn": {
                    "field": "id",
                    "values": ["char-c", "char-a"]
                },
                "fields": ["id"]
            })),
        )
        .expect("projected whereIn list should sort by unrequested default field");

        assert_eq!(default_sort, explicit_sort);
    }

    #[test]
    fn storage_list_where_in_rejects_non_string_values() {
        let state = test_state("where-in-invalid-values");

        let error = storage_list_inner(
            &state,
            "characters".to_string(),
            Some(json!({
                "whereIn": {
                    "field": "id",
                    "values": ["char-a", 42]
                }
            })),
        )
        .expect_err("non-string whereIn values should reject");

        assert_eq!(error.code, "invalid_input");
        assert!(error
            .message
            .contains("storage_list whereIn.values must contain only strings"));
    }

    #[test]
    fn storage_list_messages_filters_before_ordering_and_limit() {
        let state = test_state("message-filter-order-limit-contract");
        let mut messages = Vec::new();
        for index in 0..7 {
            messages.push(json!({
                "id": format!("owned-{index}"),
                "chatId": "chat-1",
                "role": "assistant",
                "characterId": "char-a",
                "content": format!("owned {index}"),
                "createdAt": format!("2026-01-01T00:0{index}:00Z")
            }));
        }
        messages.extend([
            json!({
                "id": "owned-latest",
                "chatId": "chat-1",
                "role": "assistant",
                "characterId": "char-a",
                "content": "latest owned",
                "createdAt": "2026-01-01T00:10:00Z"
            }),
            json!({
                "id": "unowned-newer",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "ambiguous newer",
                "createdAt": "2026-01-01T00:11:00Z"
            }),
            json!({
                "id": "wrong-role-newer",
                "chatId": "chat-1",
                "role": "user",
                "characterId": "char-a",
                "content": "user newer",
                "createdAt": "2026-01-01T00:12:00Z"
            }),
            json!({
                "id": "wrong-chat-newer",
                "chatId": "chat-2",
                "role": "assistant",
                "characterId": "char-a",
                "content": "other chat newer",
                "createdAt": "2026-01-01T00:13:00Z"
            }),
        ]);
        state
            .storage
            .replace_all("messages", messages)
            .expect("messages should seed");

        let result = storage_list_inner(
            &state,
            "messages".to_string(),
            Some(json!({
                "filters": {
                    "chatId": "chat-1",
                    "role": "assistant",
                    "characterId": "char-a"
                },
                "fields": ["id", "content", "characterId", "createdAt"],
                "orderBy": "createdAt",
                "descending": true,
                "limit": 3
            })),
        )
        .expect("filtered message list should apply filters before recency limit");

        let ids: Vec<_> = result
            .as_array()
            .expect("storage_list returns message rows")
            .iter()
            .filter_map(|row| row.get("id").and_then(Value::as_str))
            .collect();
        assert_eq!(ids, vec!["owned-5", "owned-6", "owned-latest"]);
    }
    #[test]
    fn storage_list_where_in_projected_messages_materializes_swipe_summary() {
        let state = test_state("where-in-message-projection-materialization");
        state
            .storage
            .replace_all(
                "messages",
                vec![json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "createdAt": "2026-01-01T00:00:00Z",
                    "activeSwipeIndex": 1,
                    "extra": { "hiddenFromAI": true }
                })],
            )
            .expect("message should seed");
        state
            .storage
            .replace_all(
                message_swipes::COLLECTION,
                vec![
                    json!({
                        "id": "message-1::swipe::0",
                        "chatId": "chat-1",
                        "messageId": "message-1",
                        "index": 0,
                        "content": "first sidecar",
                        "extra": { "thinking": "first sidecar thought" }
                    }),
                    json!({
                        "id": "message-1::swipe::1",
                        "chatId": "chat-1",
                        "messageId": "message-1",
                        "index": 1,
                        "content": "active sidecar",
                        "characterId": "character-1",
                        "extra": { "thinking": "active sidecar thought" }
                    }),
                ],
            )
            .expect("sidecar swipes should seed");

        let result = storage_list_inner(
            &state,
            "messages".to_string(),
            Some(json!({
                "whereIn": {
                    "field": "id",
                    "values": ["message-1"]
                },
                "fields": ["extra", "swipeCount", "swipePreviews"],
                "fieldSelections": { "extra": ["hiddenFromAI", "thinking"] }
            })),
        )
        .expect("projected whereIn message list should materialize sidecars");

        assert_eq!(
            result,
            json!([
                {
                    "extra": {
                        "hiddenFromAI": true,
                        "thinking": "active sidecar thought"
                    },
                    "swipeCount": 2,
                    "swipePreviews": [
                        { "content": "first sidecar" },
                        { "content": "active sidecar", "characterId": "character-1" }
                    ]
                }
            ])
        );
    }

    #[test]
    fn storage_list_where_in_message_id_projection_honors_filter() {
        let state = test_state("where-in-message-id-projection");
        state
            .storage
            .replace_all(
                "messages",
                vec![
                    json!({ "id": "message-a", "chatId": "chat-1", "createdAt": "2026-01-01T00:00:00Z" }),
                    json!({ "id": "message-b", "chatId": "chat-1", "createdAt": "2026-01-02T00:00:00Z" }),
                    json!({ "id": "message-c", "chatId": "chat-2", "createdAt": "2026-01-03T00:00:00Z" }),
                ],
            )
            .expect("messages should seed");

        let result = storage_list_inner(
            &state,
            "messages".to_string(),
            Some(json!({
                "whereIn": {
                    "field": "id",
                    "values": ["message-b"]
                },
                "fields": ["id"]
            })),
        )
        .expect("whereIn id projection should list matching message ids");

        assert_eq!(result, json!([{ "id": "message-b" }]));
        assert!(!message_id_projection_only(Some(&json!({
            "whereIn": {
                "field": "id",
                "values": ["message-b"]
            },
            "fields": ["id"]
        }))));
    }

    #[test]
    fn lorebook_entries_list_by_lorebook_ids_reads_matching_books_once() {
        let state = test_state("lorebook-entries-where-in");
        state
            .storage
            .replace_all(
                "lorebook-entries",
                vec![
                    json!({ "id": "entry-b", "lorebookId": "book-b", "content": "B", "order": 2 }),
                    json!({ "id": "entry-a", "lorebookId": "book-a", "content": "A", "order": 1 }),
                    json!({ "id": "entry-c", "lorebookId": "book-c", "content": "C", "order": 3 }),
                ],
            )
            .expect("entries should seed");

        let result = lorebook_entries_list_by_lorebook_ids_inner(
            &state,
            vec!["book-b".to_string(), "book-a".to_string()],
        )
        .expect("batched lorebook entries should read");

        let ids: Vec<_> = result
            .as_array()
            .expect("result should be an array")
            .iter()
            .filter_map(|row| row.get("id").and_then(Value::as_str))
            .collect();
        assert_eq!(ids, vec!["entry-a", "entry-b"]);
    }

    #[test]
    fn gallery_create_persists_data_url_as_managed_file() {
        let state = test_state("gallery-create-managed-file");
        let image =
            "DaTa:Image/PNG;BaSe64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lTmZsgAAAABJRU5ErkJggg==";

        let created = storage_create_inner(
            &state,
            "gallery".to_string(),
            json!({
                "chatId": "chat-1",
                "filePath": "generated.png",
                "filename": "generated.png",
                "url": image,
                "prompt": "scene",
            }),
        )
        .expect("gallery row should be created");

        let url = created
            .get("url")
            .and_then(Value::as_str)
            .expect("gallery url should be present");
        assert!(
            !url.to_ascii_lowercase().starts_with("data:image/"),
            "gallery rows should not store inline image data"
        );
        let filename = created
            .get("filename")
            .and_then(Value::as_str)
            .expect("managed filename should be present");
        assert!(
            state.data_dir.join("gallery").join(filename).exists(),
            "managed gallery file should exist"
        );
    }

    #[test]
    fn gallery_create_removes_managed_file_when_row_create_fails() {
        let state = test_state("gallery-create-managed-file-rollback");
        let image =
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lTmZsgAAAABJRU5ErkJggg==";

        storage_create_inner(
            &state,
            "gallery".to_string(),
            json!({ "id": "image-1", "chatId": "chat-1", "url": "tauri-api:/gallery/existing.png" }),
        )
        .expect("seed gallery row should be created");

        storage_create_inner(
            &state,
            "gallery".to_string(),
            json!({
                "id": "image-1",
                "chatId": "chat-1",
                "filename": "rollback.png",
                "url": image,
            }),
        )
        .expect_err("duplicate gallery row should fail after persisting the image");

        assert!(
            !state.data_dir.join("gallery").join("rollback.png").exists(),
            "failed gallery create should remove the managed file it wrote"
        );
    }

    #[test]
    fn gallery_create_removes_managed_file_when_collection_write_fails() {
        let state = test_state("gallery-create-managed-file-write-rollback");
        let image =
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lTmZsgAAAABJRU5ErkJggg==";
        std::fs::create_dir_all(
            state
                .data_dir
                .join("data")
                .join("collections")
                .join("gallery.json"),
        )
        .expect("collection path should be made unwritable as a file");

        storage_create_inner(
            &state,
            "gallery".to_string(),
            json!({
                "chatId": "chat-1",
                "filename": "rollback.png",
                "url": image,
            }),
        )
        .expect_err("gallery collection write should fail after persisting the image");

        assert!(
            !state.data_dir.join("gallery").join("rollback.png").exists(),
            "failed gallery create should remove the managed file it wrote"
        );
    }

    #[test]
    fn generic_storage_mutations_reject_message_swipe_sidecars() {
        let state = test_state("message-swipe-sidecar-generic-mutation");
        state
            .storage
            .replace_all(
                message_swipes::COLLECTION,
                vec![json!({
                    "id": "message-1::swipe::0",
                    "chatId": "chat-1",
                    "messageId": "message-1",
                    "index": 0,
                    "content": "keep sidecar"
                })],
            )
            .expect("sidecar should seed");

        let create_error = storage_create_inner(
            &state,
            message_swipes::COLLECTION.to_string(),
            json!({
                "id": "message-2::swipe::0",
                "chatId": "chat-1",
                "messageId": "message-2",
                "index": 0,
                "content": "raw create"
            }),
        )
        .expect_err("direct sidecar create should be rejected");
        assert_eq!(create_error.code, "invalid_input");
        assert!(create_error.message.contains("internal sidecar storage"));

        let update_error = storage_update_inner(
            &state,
            message_swipes::COLLECTION.to_string(),
            "message-1::swipe::0".to_string(),
            json!({ "content": "raw update" }),
        )
        .expect_err("direct sidecar update should be rejected");
        assert_eq!(update_error.code, "invalid_input");

        let delete_error = delete_entity(
            &state,
            message_swipes::COLLECTION,
            "message-1::swipe::0",
            false,
        )
        .expect_err("direct sidecar delete should be rejected");
        assert_eq!(delete_error.code, "invalid_input");

        let duplicate_error =
            duplicate_entity(&state, message_swipes::COLLECTION, "message-1::swipe::0")
                .expect_err("direct sidecar duplicate should be rejected");
        assert_eq!(duplicate_error.code, "invalid_input");

        let sidecars = state
            .storage
            .list(message_swipes::COLLECTION)
            .expect("sidecars should list");
        assert_eq!(sidecars.len(), 1);
        assert_eq!(sidecars[0]["content"], "keep sidecar");
    }

    #[test]
    fn generic_message_create_normalizes_parent_contract_fields() {
        let state = test_state("message-create-normalizes-parent-fields");

        storage_create_inner(
            &state,
            "messages".to_string(),
            json!({
                "id": "message-1",
                "chatId": "chat-1",
                "role": "assistant",
                "content": "first",
                "images": "[]",
                "attachments": "[]",
                "extra": "{\"thinking\":\"parent thought\"}",
                "swipes": [{
                    "content": "first",
                    "extra": "{\"thinking\":\"swipe thought\"}"
                }]
            }),
        )
        .expect("message create should normalize parent fields");

        let stored = state
            .storage
            .get("messages", "message-1")
            .expect("message lookup should not fail")
            .expect("message should be stored");
        assert_eq!(stored["images"], json!([]));
        assert_eq!(stored["attachments"], json!([]));
        assert_eq!(stored["extra"], json!({}));
        assert!(stored.get("swipes").is_none());

        let sidecars = message_swipes::swipes_for_message(&state, "message-1")
            .expect("message sidecars should read");
        assert_eq!(sidecars.len(), 1);
        assert_eq!(
            sidecars[0]["extra"],
            json!({
                "displayText": null,
                "isGenerated": true,
                "tokenCount": null,
                "generationInfo": null,
                "thinking": "parent thought"
            })
        );
    }

    #[test]
    fn generic_storage_duplicate_rejects_unsupported_entities() {
        let state = test_state("unsupported-duplicate-entity");

        let error = duplicate_entity(&state, "typo-collection", "row-1")
            .expect_err("unsupported duplicate should be rejected");

        assert_eq!(error.code, "invalid_input");
        assert!(error
            .message
            .contains("Unsupported storage entity: typo-collection"));
        assert!(!state
            .data_dir
            .join("data")
            .join("collections")
            .join("typo-collection.json")
            .exists());
    }

    #[test]
    fn duplicating_active_persona_resets_active_flags() {
        let state = test_state("persona-duplicate-active-flags");
        storage_create_inner(
            &state,
            "personas".to_string(),
            json!({
                "id": "active-persona",
                "name": "Active Persona",
                "isActive": true,
                "active": true
            }),
        )
        .expect("persona should be created");

        let duplicated = duplicate_entity(&state, "personas", "active-persona")
            .expect("persona duplicate should succeed");

        assert_ne!(duplicated["id"], "active-persona");
        assert_eq!(duplicated["name"], "Active Persona Copy");
        assert_eq!(duplicated["isActive"], false);
        assert_eq!(duplicated["active"], false);

        let original = state
            .storage
            .get("personas", "active-persona")
            .expect("original persona should read")
            .expect("original persona should still exist");
        assert_eq!(original["isActive"], true);
        assert_eq!(original["active"], true);
    }

    #[test]
    fn duplicating_lorebook_copies_entries_and_folders_as_an_unlinked_switched_off_book() {
        let state = test_state("lorebook-duplicate");
        for (collection, row) in [
            (
                "lorebooks",
                json!({ "id": "book", "name": "Kingdom", "enabled": true, "characterId": "mira",
                        "characterIds": ["mira"], "category": "world" }),
            ),
            (
                "lorebook-folders",
                json!({ "id": "outer", "lorebookId": "book", "name": "Places", "parentFolderId": null }),
            ),
            (
                "lorebook-folders",
                json!({ "id": "inner", "lorebookId": "book", "name": "Towns", "parentFolderId": "outer" }),
            ),
            (
                "lorebook-entries",
                json!({ "id": "e1", "lorebookId": "book", "content": "Ashford", "folderId": "inner" }),
            ),
            (
                "lorebook-entries",
                json!({ "id": "e2", "lorebookId": "book", "content": "The king", "folderId": null }),
            ),
            (
                "lorebook-entries",
                json!({ "id": "other", "lorebookId": "another-book", "content": "Not ours" }),
            ),
        ] {
            state
                .storage
                .create(collection, row)
                .expect("seed row should be created");
        }

        let copy =
            duplicate_entity(&state, "lorebooks", "book").expect("lorebook copy should succeed");
        let copy_id = copy["id"].as_str().expect("copy has an id").to_string();
        assert_ne!(copy_id, "book");
        assert_eq!(copy["name"], "Kingdom Copy");
        assert_eq!(copy["enabled"], false);
        assert_eq!(copy["characterId"], Value::Null);
        assert_eq!(copy["characterIds"], json!(["mira"]));
        assert_eq!(copy["category"], "world");

        let folders = state
            .storage
            .list("lorebook-folders")
            .expect("folders should list");
        let copied_folders: Vec<&Value> = folders
            .iter()
            .filter(|row| row["lorebookId"] == copy_id)
            .collect();
        assert_eq!(copied_folders.len(), 2);
        let copied_outer = copied_folders
            .iter()
            .find(|row| row["name"] == "Places")
            .expect("outer copied");
        let copied_inner = copied_folders
            .iter()
            .find(|row| row["name"] == "Towns")
            .expect("inner copied");
        assert_ne!(copied_outer["id"], "outer");
        assert_eq!(copied_outer["parentFolderId"], Value::Null);
        assert_eq!(copied_inner["parentFolderId"], copied_outer["id"]);

        let entries = state
            .storage
            .list("lorebook-entries")
            .expect("entries should list");
        let copied_entries: Vec<&Value> = entries
            .iter()
            .filter(|row| row["lorebookId"] == copy_id)
            .collect();
        assert_eq!(copied_entries.len(), 2);
        let copied_ashford = copied_entries
            .iter()
            .find(|row| row["content"] == "Ashford")
            .expect("e1 copied");
        assert_ne!(copied_ashford["id"], "e1");
        assert_eq!(copied_ashford["folderId"], copied_inner["id"]);
        let copied_king = copied_entries
            .iter()
            .find(|row| row["content"] == "The king")
            .expect("e2 copied");
        assert_eq!(copied_king["folderId"], Value::Null);

        // The original and other lorebooks' rows are untouched.
        assert_eq!(
            entries
                .iter()
                .filter(|row| row["lorebookId"] == "book")
                .count(),
            2
        );
        assert_eq!(
            entries
                .iter()
                .filter(|row| row["lorebookId"] == "another-book")
                .count(),
            1
        );
        let original = state
            .storage
            .get("lorebooks", "book")
            .expect("original should read")
            .expect("original should still exist");
        assert_eq!(original["enabled"], true);
        assert_eq!(original["characterId"], "mira");
    }

    #[test]
    fn duplicating_lorebook_drops_embedded_import_origin_but_keeps_scopes_and_picture() {
        let state = test_state("lorebook-duplicate-embedded-origin");
        let image_dir = state.data_dir.join("lorebooks").join("images");
        std::fs::create_dir_all(&image_dir).expect("image dir should be created");
        let image_path = image_dir.join("book.png");
        std::fs::write(&image_path, small_png_bytes()).expect("managed image should be written");
        state
            .storage
            .create(
                "lorebooks",
                json!({ "id": "book", "name": "Mira Lorebook", "category": "character",
                        "description": "Imported from embedded character book",
                        "characterId": "mira", "sourceCharacterId": "mira", "characterIds": [],
                        "personaId": "me", "personaIds": ["you"],
                        "imagePath": "marinara-lorebook-image:book.png",
                        "imageFilePath": image_path.to_string_lossy(), "imageFilename": "book.png" }),
            )
            .expect("seed lorebook should be created");

        let copy =
            duplicate_entity(&state, "lorebooks", "book").expect("lorebook copy should succeed");
        assert_eq!(copy["sourceCharacterId"], Value::Null);
        assert_eq!(copy["characterId"], Value::Null);
        assert_eq!(copy["characterIds"], json!(["mira"]));
        assert_eq!(copy["personaId"], Value::Null);
        assert_eq!(copy["personaIds"], json!(["you", "me"]));
        let copy_image = std::path::PathBuf::from(
            copy["imageFilePath"]
                .as_str()
                .expect("copy should have its own picture"),
        );
        assert_ne!(copy_image, image_path);
        assert_eq!(
            std::fs::read(&copy_image).expect("copied picture should read"),
            std::fs::read(&image_path).expect("original picture should read")
        );

        delete_entity(&state, "lorebooks", copy["id"].as_str().unwrap(), false)
            .expect("copy delete should succeed");
        assert!(
            image_path.exists(),
            "deleting the copy must keep the original's picture"
        );
        assert!(
            !copy_image.exists(),
            "deleting the copy removes its picture"
        );
        let original = state
            .storage
            .get("lorebooks", "book")
            .expect("original should read")
            .expect("original should still exist");
        assert_eq!(original["sourceCharacterId"], "mira");
        assert_eq!(original["characterId"], "mira");
    }

    #[test]
    fn duplicating_inactive_persona_keeps_duplicate_inactive() {
        let state = test_state("persona-duplicate-inactive-flags");
        storage_create_inner(
            &state,
            "personas".to_string(),
            json!({
                "id": "inactive-persona",
                "name": "Inactive Persona",
                "isActive": false,
                "active": false
            }),
        )
        .expect("persona should be created");

        let duplicated = duplicate_entity(&state, "personas", "inactive-persona")
            .expect("persona duplicate should succeed");

        assert_eq!(duplicated["name"], "Inactive Persona Copy");
        assert_eq!(duplicated["isActive"], false);
        assert_eq!(duplicated["active"], false);
    }

    #[test]
    fn activating_persona_normalizes_legacy_active_flags() {
        let state = test_state("persona-activate-legacy-active-flags");
        state
            .storage
            .replace_all(
                "personas",
                vec![
                    json!({
                        "id": "legacy-active-persona",
                        "name": "Legacy Active Persona",
                        "isActive": "true",
                        "active": 1
                    }),
                    json!({
                        "id": "next-persona",
                        "name": "Next Persona",
                        "isActive": "false",
                        "active": "false"
                    }),
                ],
            )
            .expect("legacy persona rows should be seeded");

        personas::activate_persona(&state, "next-persona")
            .expect("persona activation should succeed");

        let previous = read_record(&state, "personas", "legacy-active-persona");
        assert_eq!(previous["isActive"], false);
        assert_eq!(previous["active"], false);
        let next = read_record(&state, "personas", "next-persona");
        assert_eq!(next["isActive"], true);
        assert_eq!(next["active"], true);
    }

    #[test]
    fn deleting_character_removes_character_gallery_records_and_managed_files() {
        let state = test_state("character-gallery-delete");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "character-1",
                    "data": { "name": "Gallery Character" }
                }),
            )
            .expect("character should be created");
        let gallery_dir = state.data_dir.join("gallery");
        std::fs::create_dir_all(&gallery_dir).expect("gallery dir should be created");
        let image_path = gallery_dir.join("character.png");
        std::fs::write(&image_path, b"managed").expect("managed image should be written");
        state
            .storage
            .create(
                "character-gallery",
                json!({
                    "id": "character-image-1",
                    "characterId": "character-1",
                    "filePath": "character.png",
                    "filename": "character.png",
                    "url": "data:image/png;base64,bWFuYWdlZA=="
                }),
            )
            .expect("character gallery row should be created");

        delete_entity(&state, "characters", "character-1", false)
            .expect("character delete should succeed");

        let mut filters = Map::new();
        filters.insert(
            "characterId".to_string(),
            Value::String("character-1".to_string()),
        );
        assert!(
            state
                .storage
                .list_where("character-gallery", &filters)
                .expect("character gallery should be readable")
                .is_empty(),
            "character gallery rows should be removed"
        );
        assert!(
            !image_path.exists(),
            "managed gallery file should be removed"
        );
    }

    #[test]
    fn deleting_persona_removes_persona_gallery_records_and_managed_files() {
        let state = test_state("persona-gallery-delete");
        state
            .storage
            .create(
                "personas",
                json!({
                    "id": "persona-1",
                    "data": { "name": "Gallery Persona" }
                }),
            )
            .expect("persona should be created");
        let gallery_dir = state.data_dir.join("gallery");
        std::fs::create_dir_all(&gallery_dir).expect("gallery dir should be created");
        let image_path = gallery_dir.join("persona.png");
        std::fs::write(&image_path, b"managed").expect("managed image should be written");
        state
            .storage
            .create(
                "persona-gallery",
                json!({
                    "id": "persona-image-1",
                    "personaId": "persona-1",
                    "filePath": "persona.png",
                    "filename": "persona.png",
                    "url": "data:image/png;base64,bWFuYWdlZA=="
                }),
            )
            .expect("persona gallery row should be created");

        delete_entity(&state, "personas", "persona-1", false)
            .expect("persona delete should succeed");

        let mut filters = Map::new();
        filters.insert(
            "personaId".to_string(),
            Value::String("persona-1".to_string()),
        );
        assert!(
            state
                .storage
                .list_where("persona-gallery", &filters)
                .expect("persona gallery should be readable")
                .is_empty(),
            "persona gallery rows should be removed"
        );
        assert!(
            !image_path.exists(),
            "managed gallery file should be removed"
        );
    }

    #[test]
    fn deleting_gallery_folder_unfiles_its_images() {
        let state = test_state("gallery-folder-unfile");
        state
            .storage
            .create(
                "gallery-folders",
                json!({ "id": "folder-1", "name": "Reactions" }),
            )
            .expect("gallery folder should be created");
        for id in ["image-1", "image-2"] {
            state
                .storage
                .create(
                    "global-gallery",
                    json!({ "id": id, "folderId": "folder-1", "filePath": "x.png", "filename": "x.png" }),
                )
                .expect("global gallery row should be created");
        }

        delete_entity(&state, "gallery-folders", "folder-1", false)
            .expect("gallery folder delete should succeed");

        let mut folder_filters = Map::new();
        folder_filters.insert("id".to_string(), Value::String("folder-1".to_string()));
        assert!(
            state
                .storage
                .list_where("gallery-folders", &folder_filters)
                .expect("gallery folders should be readable")
                .is_empty(),
            "deleted folder row should be gone"
        );

        let images = state
            .storage
            .list("global-gallery")
            .expect("images should be readable");
        assert_eq!(images.len(), 2, "images must survive folder deletion");
        for image in &images {
            assert_eq!(
                image.get("folderId"),
                Some(&Value::Null),
                "image should be re-filed to the root level"
            );
        }
    }

    #[test]
    fn deleting_chat_reports_cascade_deleted_chat_ids() {
        let state = test_state("chat-delete-ids");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "origin-chat",
                    "name": "Origin",
                    "metadata": { "activeSceneChatId": "scene-chat" }
                }),
            )
            .expect("origin chat should be created");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "scene-chat",
                    "name": "Scene",
                    "metadata": { "sceneOriginChatId": "origin-chat" }
                }),
            )
            .expect("scene chat should be created");

        let result = delete_entity(&state, "chats", "origin-chat", false)
            .expect("chat delete should succeed");
        let deleted_chat_ids: Vec<&str> = result["deletedChatIds"]
            .as_array()
            .expect("deleted chat ids should be returned")
            .iter()
            .map(|id| id.as_str().expect("deleted chat id should be a string"))
            .collect();

        assert_eq!(result.get("deleted").and_then(Value::as_bool), Some(true));
        assert_eq!(deleted_chat_ids, vec!["origin-chat", "scene-chat"]);
        assert!(state.storage.get("chats", "origin-chat").unwrap().is_none());
        assert!(state.storage.get("chats", "scene-chat").unwrap().is_none());
    }

    #[test]
    fn deleting_lorebook_cascades_entries_and_folders_only_for_that_lorebook() {
        let state = test_state("lorebook-delete-cascade");
        state
            .storage
            .create(
                "lorebooks",
                json!({ "id": "book-delete", "name": "Delete me" }),
            )
            .expect("lorebook should be created");
        state
            .storage
            .create("lorebooks", json!({ "id": "book-keep", "name": "Keep me" }))
            .expect("other lorebook should be created");
        state
            .storage
            .create(
                "lorebook-entries",
                json!({ "id": "entry-delete", "lorebookId": "book-delete", "name": "Delete", "content": "x" }),
            )
            .expect("entry should be created");
        state
            .storage
            .create(
                "lorebook-folders",
                json!({ "id": "folder-delete", "lorebookId": "book-delete", "name": "Delete" }),
            )
            .expect("folder should be created");
        state
            .storage
            .create(
                "lorebook-entries",
                json!({ "id": "entry-keep", "lorebookId": "book-keep", "name": "Keep", "content": "x" }),
            )
            .expect("other entry should be created");
        state
            .storage
            .create(
                "lorebook-folders",
                json!({ "id": "folder-keep", "lorebookId": "book-keep", "name": "Keep" }),
            )
            .expect("other folder should be created");

        let result = delete_entity(&state, "lorebooks", "book-delete", false)
            .expect("delete should succeed");

        assert_eq!(result.get("deleted").and_then(Value::as_bool), Some(true));
        assert!(ids_for_lorebook(&state, "lorebook-entries", "book-delete").is_empty());
        assert!(ids_for_lorebook(&state, "lorebook-folders", "book-delete").is_empty());
        assert_eq!(
            ids_for_lorebook(&state, "lorebook-entries", "book-keep"),
            vec!["entry-keep".to_string()]
        );
        assert_eq!(
            ids_for_lorebook(&state, "lorebook-folders", "book-keep"),
            vec!["folder-keep".to_string()]
        );
    }

    #[test]
    fn deleting_lorebook_folder_reparents_entries_with_matching_folder_id() {
        let state = test_state("lorebook-folder-delete-reparent");
        create_lorebook(&state, "book-delete");
        create_lorebook(&state, "book-keep");
        create_lorebook_folder(&state, "folder-delete", "book-delete", None, None);
        create_record(
            &state,
            "lorebook-entries",
            json!({ "id": "entry-reparent", "lorebookId": "book-delete", "folderId": "folder-delete", "name": "Reparent", "content": "x" }),
        );
        create_record(
            &state,
            "lorebook-entries",
            json!({ "id": "entry-stale-cross-lorebook", "lorebookId": "book-keep", "folderId": "folder-delete", "name": "Stale", "content": "x" }),
        );
        create_record(
            &state,
            "lorebook-entries",
            json!({ "id": "entry-other-folder", "lorebookId": "book-keep", "folderId": "folder-keep", "name": "Other", "content": "x" }),
        );

        delete_entity(&state, "lorebook-folders", "folder-delete", false)
            .expect("folder delete should succeed");

        let reparented = read_record(&state, "lorebook-entries", "entry-reparent");
        assert!(reparented.get("folderId").is_none_or(Value::is_null));
        let stale = read_record(&state, "lorebook-entries", "entry-stale-cross-lorebook");
        assert!(stale.get("folderId").is_none_or(Value::is_null));
        let other_folder = read_record(&state, "lorebook-entries", "entry-other-folder");
        assert_eq!(other_folder["folderId"], "folder-keep");
    }

    #[test]
    fn deleting_lorebook_folder_reparents_child_folders_to_root() {
        let state = test_state("lorebook-folder-delete-reparent-children");
        create_lorebook(&state, "book");
        create_lorebook_folder(&state, "parent", "book", None, None);
        create_lorebook_folder(&state, "child", "book", Some("parent"), None);
        create_lorebook_folder(&state, "unrelated", "book", Some("other"), None);

        delete_entity(&state, "lorebook-folders", "parent", false)
            .expect("folder delete should succeed");

        assert!(state
            .storage
            .get("lorebook-folders", "parent")
            .expect("parent should read")
            .is_none());
        let child = lorebook_folder(&state, "child");
        assert!(child.get("parentFolderId").is_none_or(Value::is_null));
        let unrelated = lorebook_folder(&state, "unrelated");
        assert_eq!(unrelated["parentFolderId"], "other");
    }

    #[test]
    fn lorebook_folder_reparent_rejects_cycle_and_cross_lorebook() {
        let state = test_state("lorebook-folder-reparent-validation");
        create_lorebook(&state, "book");
        create_lorebook(&state, "other");
        create_lorebook_folder(&state, "a", "book", None, None);
        create_lorebook_folder(&state, "b", "book", Some("a"), None);
        create_lorebook_folder(&state, "c", "other", None, None);

        assert!(
            storage_update_inner(
                &state,
                "lorebook-folders".to_string(),
                "a".to_string(),
                json!({ "parentFolderId": "b" }),
            )
            .is_err(),
            "nesting a folder under its own descendant should be rejected"
        );

        assert!(
            storage_update_inner(
                &state,
                "lorebook-folders".to_string(),
                "a".to_string(),
                json!({ "parentFolderId": "c" }),
            )
            .is_err(),
            "nesting under a folder in another lorebook should be rejected"
        );

        assert!(
            storage_update_inner(
                &state,
                "lorebook-folders".to_string(),
                "b".to_string(),
                json!({ "lorebookId": "other" }),
            )
            .is_err(),
            "changing a child folder's lorebookId should be rejected"
        );

        assert!(
            storage_update_inner(
                &state,
                "lorebook-folders".to_string(),
                "a".to_string(),
                json!({ "lorebookId": "other" }),
            )
            .is_err(),
            "changing a root folder's lorebookId would strand its children and must be rejected"
        );

        assert!(
            storage_update_inner(
                &state,
                "lorebook-folders".to_string(),
                "b".to_string(),
                json!({ "parentFolderId": null }),
            )
            .is_ok(),
            "moving a folder to the root should be allowed"
        );
    }

    #[test]
    fn lorebook_folder_create_requires_child_ownership_for_parent() {
        let state = test_state("lorebook-folder-create-parent-ownership");
        create_lorebook(&state, "book");
        create_lorebook(&state, "other");
        create_lorebook_folder(&state, "parent", "book", None, None);

        assert!(
            storage_create_inner(
                &state,
                "lorebook-folders".to_string(),
                json!({ "id": "missing-book", "name": "Missing", "parentFolderId": "parent" }),
            )
            .is_err(),
            "a nested folder without lorebookId cannot prove parent ownership"
        );

        assert!(
            storage_create_inner(
                &state,
                "lorebook-folders".to_string(),
                json!({
                    "id": "blank-book",
                    "name": "Blank",
                    "lorebookId": "   ",
                    "parentFolderId": "parent"
                }),
            )
            .is_err(),
            "a nested folder with blank lorebookId cannot prove parent ownership"
        );

        assert!(
            storage_create_inner(
                &state,
                "lorebook-folders".to_string(),
                json!({
                    "id": "other-book",
                    "name": "Other",
                    "lorebookId": "other",
                    "parentFolderId": "parent"
                }),
            )
            .is_err(),
            "a nested folder cannot use a parent from another lorebook"
        );

        let created = storage_create_inner(
            &state,
            "lorebook-folders".to_string(),
            json!({
                "id": "child",
                "name": "Child",
                "lorebookId": "book",
                "parentFolderId": "parent"
            }),
        )
        .expect("matching child ownership should allow nested create");
        assert_eq!(created["parentFolderId"], "parent");
        assert_eq!(created["lorebookId"], "book");
    }

    #[test]
    fn lorebook_folder_patch_requires_child_ownership_for_parent() {
        let state = test_state("lorebook-folder-patch-parent-ownership");
        create_lorebook(&state, "book");
        create_lorebook_folder(&state, "parent", "book", None, None);
        create_record(
            &state,
            "lorebook-folders",
            json!({ "id": "ownerless", "name": "Ownerless" }),
        );
        create_record(
            &state,
            "lorebook-folders",
            json!({ "id": "blank-owner", "name": "Blank", "lorebookId": "   " }),
        );
        create_lorebook_folder(&state, "child", "book", None, None);

        assert!(
            storage_update_inner(
                &state,
                "lorebook-folders".to_string(),
                "ownerless".to_string(),
                json!({ "parentFolderId": "parent" }),
            )
            .is_err(),
            "an ownerless existing folder cannot prove parent ownership"
        );
        assert!(
            storage_update_inner(
                &state,
                "lorebook-folders".to_string(),
                "blank-owner".to_string(),
                json!({ "parentFolderId": "parent" }),
            )
            .is_err(),
            "a blank-owner existing folder cannot prove parent ownership"
        );

        let moved = storage_update_inner(
            &state,
            "lorebook-folders".to_string(),
            "child".to_string(),
            json!({ "parentFolderId": "parent" }),
        )
        .expect("matching folder ownership should allow parent patch");
        assert_eq!(moved["parentFolderId"], "parent");
    }

    #[test]
    fn lorebook_folder_create_appends_when_order_is_omitted_or_zero() {
        let state = test_state("lorebook-folder-create-append-order");
        create_lorebook(&state, "book");
        create_lorebook(&state, "other");
        create_lorebook_folder(&state, "first", "book", None, Some(10));
        create_lorebook_folder(&state, "second", "book", None, Some(30));
        create_lorebook_folder(&state, "foreign", "other", None, Some(900));

        let omitted = storage_create_inner(
            &state,
            "lorebook-folders".to_string(),
            json!({
                "id": "omitted",
                "name": "Omitted",
                "lorebookId": " book "
            }),
        )
        .expect("omitted folder order should append");
        assert_eq!(omitted["lorebookId"], "book");
        assert_eq!(omitted["order"], json!(40));
        assert_eq!(omitted["sortOrder"], json!(40));

        let zero = storage_create_inner(
            &state,
            "lorebook-folders".to_string(),
            json!({
                "id": "zero",
                "name": "Zero",
                "lorebookId": "book",
                "order": 0
            }),
        )
        .expect("zero folder order should append for legacy compatibility");
        assert_eq!(zero["order"], json!(50));
        assert_eq!(zero["sortOrder"], json!(50));

        let explicit = storage_create_inner(
            &state,
            "lorebook-folders".to_string(),
            json!({
                "id": "explicit",
                "name": "Explicit",
                "lorebookId": "book",
                "order": 7
            }),
        )
        .expect("positive explicit folder order should be preserved");
        assert_eq!(explicit["order"], json!(7));
        assert_eq!(explicit["sortOrder"], json!(7));
    }

    #[test]
    fn lorebook_entry_reorder_rejects_invalid_batch_without_partial_writes() {
        let state = test_state("lorebook-entry-reorder-atomic-validation");
        create_lorebook(&state, "book");
        create_lorebook(&state, "other");
        create_lorebook_entry(&state, "entry-a", "book", None, 0);
        create_lorebook_entry(&state, "entry-b", "book", None, 1);
        create_lorebook_entry(&state, "foreign", "other", None, 0);

        let error = lorebook_entry_reorder_inner(
            &state,
            "book",
            vec![
                "entry-b".to_string(),
                "entry-a".to_string(),
                "foreign".to_string(),
            ],
            None,
        )
        .expect_err("cross-lorebook batch member should reject the reorder");
        assert_eq!(error.code, "invalid_input");
        assert_lorebook_entry_order(&state, "entry-a", 0);
        assert_lorebook_entry_order(&state, "entry-b", 1);

        lorebook_entry_reorder_inner(
            &state,
            "book",
            vec!["entry-b".to_string(), "entry-a".to_string()],
            None,
        )
        .expect("valid same-lorebook batch should reorder entries");
        assert_lorebook_entry_order(&state, "entry-b", 0);
        assert_lorebook_entry_order(&state, "entry-a", 1);
    }

    #[test]
    fn lorebook_entry_reorder_renumbers_source_and_destination_groups() {
        let state = test_state("lorebook-entry-reorder-source-destination-groups");
        create_lorebook(&state, "book");
        create_lorebook_folder(&state, "target-folder", "book", None, Some(0));
        create_lorebook_entry(&state, "root-a", "book", None, 0);
        create_lorebook_entry(&state, "root-b", "book", None, 1);
        create_lorebook_entry(&state, "root-c", "book", None, 2);
        create_lorebook_entry(&state, "target-a", "book", Some("target-folder"), 0);

        lorebook_entry_reorder_inner(
            &state,
            "book",
            vec!["target-a".to_string(), "root-b".to_string()],
            Some("target-folder".to_string()),
        )
        .expect("cross-folder reorder should update both sibling groups");

        assert_lorebook_entry_order(&state, "root-a", 0);
        assert_lorebook_entry_order(&state, "root-c", 1);
        assert_lorebook_entry_order(&state, "target-a", 0);
        assert_lorebook_entry_order(&state, "root-b", 1);
        assert_eq!(
            lorebook_entry(&state, "root-b")["folderId"],
            "target-folder"
        );
    }
    #[test]
    fn regex_script_reorder_rejects_invalid_batch_without_partial_writes() {
        let state = test_state("regex-script-reorder-atomic-validation");
        create_record(
            &state,
            "regex-scripts",
            json!({ "id": "script-a", "name": "A", "order": 0, "sortOrder": 0 }),
        );
        create_record(
            &state,
            "regex-scripts",
            json!({ "id": "script-b", "name": "B", "order": 1, "sortOrder": 1 }),
        );

        let error = regex_script_reorder_inner(
            &state,
            vec!["script-b".to_string(), "script-b".to_string()],
        )
        .expect_err("duplicate script id should reject the reorder");
        assert_eq!(error.code, "invalid_input");
        assert_eq!(
            read_record(&state, "regex-scripts", "script-a")["order"],
            json!(0)
        );
        assert_eq!(
            read_record(&state, "regex-scripts", "script-b")["order"],
            json!(1)
        );

        regex_script_reorder_inner(&state, vec!["script-b".to_string(), "script-a".to_string()])
            .expect("valid regex script reorder should commit");
        assert_eq!(
            read_record(&state, "regex-scripts", "script-b")["order"],
            json!(0)
        );
        assert_eq!(
            read_record(&state, "regex-scripts", "script-a")["order"],
            json!(1)
        );
    }

    #[test]
    fn prompt_nested_reorder_updates_child_rows_and_preset_order_atomically() {
        let state = test_state("prompt-nested-reorder-atomic");
        create_record(
            &state,
            "prompts",
            json!({ "id": "preset", "name": "Preset", "sectionOrder": ["section-a", "section-b"] }),
        );
        create_record(
            &state,
            "prompt-sections",
            json!({ "id": "section-a", "presetId": "preset", "name": "A", "order": 0, "sortOrder": 0 }),
        );
        create_record(
            &state,
            "prompt-sections",
            json!({ "id": "section-b", "presetId": "preset", "name": "B", "order": 1, "sortOrder": 1 }),
        );

        prompt_nested_reorder_inner(
            &state,
            "preset",
            "sections",
            vec!["section-b".to_string(), "section-a".to_string()],
        )
        .expect("valid prompt section reorder should commit");

        assert_eq!(
            read_record(&state, "prompt-sections", "section-b")["order"],
            json!(0)
        );
        assert_eq!(
            read_record(&state, "prompt-sections", "section-a")["order"],
            json!(1)
        );
        assert_eq!(
            read_record(&state, "prompts", "preset")["sectionOrder"],
            json!(["section-b", "section-a"])
        );
    }

    #[test]
    fn prompt_nested_reorder_rejects_foreign_child_without_partial_writes() {
        let state = test_state("prompt-nested-reorder-foreign-child");
        create_record(
            &state,
            "prompts",
            json!({ "id": "preset", "name": "Preset", "sectionOrder": ["section-a"] }),
        );
        create_record(
            &state,
            "prompts",
            json!({ "id": "other", "name": "Other", "sectionOrder": ["foreign"] }),
        );
        create_record(
            &state,
            "prompt-sections",
            json!({ "id": "section-a", "presetId": "preset", "name": "A", "order": 0, "sortOrder": 0 }),
        );
        create_record(
            &state,
            "prompt-sections",
            json!({ "id": "foreign", "presetId": "other", "name": "Foreign", "order": 0, "sortOrder": 0 }),
        );

        let error = prompt_nested_reorder_inner(
            &state,
            "preset",
            "sections",
            vec!["foreign".to_string(), "section-a".to_string()],
        )
        .expect_err("foreign child should reject the reorder");
        assert_eq!(error.code, "invalid_input");
        assert_eq!(
            read_record(&state, "prompt-sections", "section-a")["order"],
            json!(0)
        );
        assert_eq!(
            read_record(&state, "prompts", "preset")["sectionOrder"],
            json!(["section-a"])
        );
    }
    #[test]
    fn prompt_set_default_updates_all_flags_atomically() {
        let state = test_state("prompt-set-default-atomic");
        create_record(
            &state,
            "prompts",
            json!({ "id": "preset-a", "name": "A", "isDefault": true, "default": true }),
        );
        create_record(
            &state,
            "prompts",
            json!({ "id": "preset-b", "name": "B", "isDefault": false, "default": false }),
        );

        let selected =
            prompt_set_default_inner(&state, "preset-b").expect("default update should commit");
        assert_eq!(selected["id"], "preset-b");
        assert_eq!(
            read_record(&state, "prompts", "preset-a")["isDefault"],
            json!(false)
        );
        assert_eq!(
            read_record(&state, "prompts", "preset-a")["default"],
            json!(false)
        );
        assert_eq!(
            read_record(&state, "prompts", "preset-b")["isDefault"],
            json!(true)
        );
        assert_eq!(
            read_record(&state, "prompts", "preset-b")["default"],
            json!(true)
        );
    }

    #[test]
    fn chat_preset_set_active_updates_only_selected_mode() {
        let state = test_state("chat-preset-set-active-atomic");
        create_record(
            &state,
            "chat-presets",
            json!({ "id": "conversation-a", "name": "A", "mode": "conversation", "isActive": true, "active": true }),
        );
        create_record(
            &state,
            "chat-presets",
            json!({ "id": "conversation-b", "name": "B", "mode": "conversation", "isActive": false, "active": false }),
        );
        create_record(
            &state,
            "chat-presets",
            json!({ "id": "fanfic-a", "name": "Fanfic", "mode": "fanfic", "isActive": true, "active": true }),
        );

        let selected = chat_preset_set_active_inner(&state, "conversation-b")
            .expect("active update should commit");
        assert_eq!(selected["id"], "conversation-b");
        assert_eq!(
            read_record(&state, "chat-presets", "conversation-a")["isActive"],
            json!(false)
        );
        assert_eq!(
            read_record(&state, "chat-presets", "conversation-b")["isActive"],
            json!(true)
        );
        assert_eq!(
            read_record(&state, "chat-presets", "fanfic-a")["isActive"],
            json!(true)
        );
    }

    #[test]
    fn chat_folder_reorder_is_mode_scoped_and_validated() {
        let state = test_state("chat-folder-reorder-mode-scoped");
        create_record(
            &state,
            "chat-folders",
            json!({ "id": "conversation-a", "name": "A", "mode": "conversation", "sortOrder": 0, "order": 0 }),
        );
        create_record(
            &state,
            "chat-folders",
            json!({ "id": "conversation-b", "name": "B", "mode": "conversation", "sortOrder": 1, "order": 1 }),
        );
        create_record(
            &state,
            "chat-folders",
            json!({ "id": "fanfic-a", "name": "Fanfic", "mode": "fanfic", "sortOrder": 0, "order": 0 }),
        );

        let error =
            chat_folder_reorder_inner(&state, "conversation", vec!["conversation-b".to_string()])
                .expect_err("omitted mode sibling should reject reorder");
        assert_eq!(error.code, "invalid_input");
        assert_eq!(
            read_record(&state, "chat-folders", "conversation-a")["sortOrder"],
            json!(0)
        );
        assert_eq!(
            read_record(&state, "chat-folders", "conversation-b")["sortOrder"],
            json!(1)
        );

        let error = chat_folder_reorder_inner(
            &state,
            "conversation",
            vec![
                "conversation-b".to_string(),
                "conversation-a".to_string(),
                "fanfic-a".to_string(),
            ],
        )
        .expect_err("foreign mode folder should reject reorder");
        assert_eq!(error.code, "invalid_input");
        assert_eq!(
            read_record(&state, "chat-folders", "conversation-a")["sortOrder"],
            json!(0)
        );
        assert_eq!(
            read_record(&state, "chat-folders", "conversation-b")["sortOrder"],
            json!(1)
        );
        assert_eq!(
            read_record(&state, "chat-folders", "fanfic-a")["sortOrder"],
            json!(0)
        );
        chat_folder_reorder_inner(
            &state,
            "conversation",
            vec!["conversation-b".to_string(), "conversation-a".to_string()],
        )
        .expect("valid mode-scoped reorder should commit");
        assert_eq!(
            read_record(&state, "chat-folders", "conversation-b")["sortOrder"],
            json!(0)
        );
        assert_eq!(
            read_record(&state, "chat-folders", "conversation-a")["sortOrder"],
            json!(1)
        );
        assert_eq!(
            read_record(&state, "chat-folders", "fanfic-a")["sortOrder"],
            json!(0)
        );
    }
    #[test]
    fn lorebook_folder_reorder_rejects_invalid_batch_without_partial_writes() {
        let state = test_state("lorebook-folder-reorder-atomic-validation");
        create_lorebook(&state, "book");
        create_lorebook(&state, "other");
        create_lorebook_folder(&state, "folder-a", "book", None, Some(0));
        create_lorebook_folder(&state, "folder-b", "book", None, Some(1));
        create_lorebook_folder(&state, "foreign", "other", None, Some(0));

        let error = lorebook_folder_reorder_inner(
            &state,
            "book",
            vec![
                "folder-b".to_string(),
                "folder-a".to_string(),
                "foreign".to_string(),
            ],
            None,
        )
        .expect_err("cross-lorebook batch member should reject the reorder");
        assert_eq!(error.code, "invalid_input");
        assert_lorebook_folder_order(&state, "folder-a", 0);
        assert_lorebook_folder_order(&state, "folder-b", 1);

        lorebook_folder_reorder_inner(
            &state,
            "book",
            vec!["folder-b".to_string(), "folder-a".to_string()],
            None,
        )
        .expect("valid same-lorebook batch should reorder folders");
        assert_lorebook_folder_order(&state, "folder-b", 0);
        assert_lorebook_folder_order(&state, "folder-a", 1);
    }

    #[test]
    fn lorebook_folder_reorder_renumbers_source_and_destination_groups() {
        let state = test_state("lorebook-folder-reorder-source-destination-groups");
        create_lorebook(&state, "book");
        for (id, order) in [
            ("folder-a", 0),
            ("folder-b", 1),
            ("folder-c", 2),
            ("parent", 3),
        ] {
            create_lorebook_folder(&state, id, "book", None, Some(order));
        }
        create_lorebook_folder(&state, "child-a", "book", Some("parent"), Some(0));

        lorebook_folder_reorder_inner(
            &state,
            "book",
            vec!["child-a".to_string(), "folder-b".to_string()],
            Some("parent".to_string()),
        )
        .expect("cross-parent reorder should update both sibling groups");

        assert_lorebook_folder_order(&state, "folder-a", 0);
        assert_lorebook_folder_order(&state, "folder-c", 1);
        assert_lorebook_folder_order(&state, "parent", 2);
        assert_lorebook_folder_order(&state, "child-a", 0);
        assert_lorebook_folder_order(&state, "folder-b", 1);
        assert_eq!(
            lorebook_folder(&state, "folder-b")["parentFolderId"],
            "parent"
        );
    }

    #[test]
    fn deleting_lorebook_folder_reparent_rolls_back_when_character_book_sync_fails() {
        let state = test_state("lorebook-folder-delete-reparent-atomic");
        seed_linked_character_book(&state);
        create_lorebook_folder(&state, "folder-linked", "linked-book", None, None);
        storage_create_inner(
            &state,
            "lorebook-entries".to_string(),
            json!({
                "id": "entry-linked",
                "lorebookId": "linked-book",
                "folderId": "folder-linked",
                "name": "Linked",
                "content": "linked text",
                "keys": ["linked"]
            }),
        )
        .expect("entry should seed through sync path");
        state
            .storage
            .patch(
                "characters",
                "character-1",
                json!({
                    "data": {
                        "name": "Mira",
                        "character_book": "malformed",
                        "extensions": {
                            "importMetadata": {
                                "embeddedLorebook": {
                                    "hasEmbeddedLorebook": true,
                                    "lorebookId": "linked-book",
                                    "entriesImported": 1
                                }
                            }
                        }
                    }
                }),
            )
            .expect("malformed linked character book should seed");

        let error = delete_entity(&state, "lorebook-folders", "folder-linked", false)
            .expect_err("malformed linked character book should reject folder delete");

        assert_eq!(error.code, "invalid_input");
        assert!(state
            .storage
            .get("lorebook-folders", "folder-linked")
            .expect("folder should read")
            .is_some());
        let entry = read_record(&state, "lorebook-entries", "entry-linked");
        assert_eq!(entry["folderId"], "folder-linked");
    }

    #[test]
    fn deleting_lorebook_clears_chat_and_embedded_character_refs() {
        let state = test_state("lorebook-delete-refs");
        state
            .storage
            .create(
                "lorebooks",
                json!({ "id": "book-delete", "name": "Delete me" }),
            )
            .expect("lorebook should be created");
        state
            .storage
            .create("lorebooks", json!({ "id": "book-keep", "name": "Keep me" }))
            .expect("other lorebook should be created");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Chat",
                    "activeLorebookIds": ["book-delete", "book-keep"],
                    "metadata": { "activeLorebookIds": ["book-delete", "book-keep"] }
                }),
            )
            .expect("chat should be created");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "char-1",
                    "data": {
                        "name": "Character",
                        "character_book": { "entries": [{ "content": "legacy" }] },
                        "extensions": {
                            "importMetadata": {
                                "embeddedLorebook": {
                                    "hasEmbeddedLorebook": true,
                                    "lorebookId": "book-delete"
                                }
                            }
                        }
                    }
                }),
            )
            .expect("character should be created");

        delete_entity(&state, "lorebooks", "book-delete", false).expect("delete should succeed");

        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should remain");
        assert_eq!(chat["activeLorebookIds"], json!(["book-keep"]));
        assert_eq!(chat["metadata"]["activeLorebookIds"], json!(["book-keep"]));

        let character = state
            .storage
            .get("characters", "char-1")
            .expect("character should read")
            .expect("character should remain");
        assert!(character["data"]["character_book"].is_null());
        assert!(character
            .pointer("/data/extensions/importMetadata/embeddedLorebook")
            .is_none());
    }

    #[test]
    fn deleting_prompt_uses_registered_child_cleanup() {
        assert!(cleanup_registered(
            "prompts",
            contracts::DeleteCleanup::DeletePromptChildren
        ));
        let state = test_state("prompt-delete-children");
        state
            .storage
            .create(
                "prompts",
                json!({ "id": "prompt-delete", "name": "Delete me" }),
            )
            .expect("prompt should be created");
        state
            .storage
            .create("prompts", json!({ "id": "prompt-keep", "name": "Keep me" }))
            .expect("other prompt should be created");
        for (collection, delete_id, keep_id) in [
            ("prompt-groups", "group-delete", "group-keep"),
            ("prompt-sections", "section-delete", "section-keep"),
            ("prompt-variables", "variable-delete", "variable-keep"),
        ] {
            state
                .storage
                .create(
                    collection,
                    json!({ "id": delete_id, "presetId": "prompt-delete", "name": "Delete" }),
                )
                .expect("prompt child should be created");
            state
                .storage
                .create(
                    collection,
                    json!({ "id": keep_id, "presetId": "prompt-keep", "name": "Keep" }),
                )
                .expect("other prompt child should be created");
        }

        delete_entity(&state, "prompts", "prompt-delete", false).expect("delete should succeed");

        for (collection, keep_id) in [
            ("prompt-groups", "group-keep"),
            ("prompt-sections", "section-keep"),
            ("prompt-variables", "variable-keep"),
        ] {
            let mut delete_filters = Map::new();
            delete_filters.insert(
                "presetId".to_string(),
                Value::String("prompt-delete".to_string()),
            );
            assert!(
                state
                    .storage
                    .list_where(collection, &delete_filters)
                    .expect("prompt child collection should be readable")
                    .is_empty(),
                "{collection} rows for deleted prompt should be removed"
            );
            assert!(state
                .storage
                .get(collection, keep_id)
                .expect("kept prompt child should read")
                .is_some());
        }
    }

    #[test]
    fn deleting_active_chat_preset_uses_registered_default_activation() {
        assert!(cleanup_registered(
            "chat-presets",
            contracts::DeleteCleanup::ActivateDefaultChatPreset
        ));
        let state = test_state("chat-preset-delete-activate-default");
        state
            .storage
            .patch(
                "chat-presets",
                "default-chat-preset-roleplay",
                json!({ "isActive": false, "active": false }),
            )
            .expect("seeded default preset should be deactivated");
        state
            .storage
            .create(
                "chat-presets",
                json!({
                    "id": "custom-roleplay",
                    "name": "Custom Roleplay",
                    "mode": "roleplay",
                    "isDefault": false,
                    "default": false,
                    "isActive": true,
                    "active": true
                }),
            )
            .expect("active preset should be created");

        delete_entity(&state, "chat-presets", "custom-roleplay", false)
            .expect("active preset delete should succeed");

        let default = state
            .storage
            .get("chat-presets", "default-chat-preset-roleplay")
            .expect("default preset should read")
            .expect("default preset should remain");
        assert_eq!(default["isActive"], json!(true));
        assert_eq!(default["active"], json!(true));
    }

    #[test]
    fn deleting_active_chat_preset_rejects_missing_default_fallback() {
        let state = test_state("chat-preset-delete-missing-default");
        state
            .storage
            .replace_all(
                "chat-presets",
                vec![json!({
                    "id": "custom-roleplay",
                    "name": "Custom Roleplay",
                    "mode": "roleplay",
                    "isDefault": false,
                    "default": false,
                    "isActive": true,
                    "active": true
                })],
            )
            .expect("active preset should seed without a fallback default");

        let error = delete_entity(&state, "chat-presets", "custom-roleplay", false)
            .expect_err("active preset delete should reject without fallback");

        assert_eq!(error.code, "invalid_input");
        assert!(state
            .storage
            .get("chat-presets", "custom-roleplay")
            .expect("preset should read")
            .is_some());
    }

    #[test]
    fn deleting_gallery_row_uses_registered_managed_media_cleanup() {
        assert!(cleanup_registered(
            "gallery",
            contracts::DeleteCleanup::RemoveOwnedMedia
        ));
        let state = test_state("gallery-delete-managed-file");
        let gallery_dir = state.data_dir.join("gallery");
        std::fs::create_dir_all(&gallery_dir).expect("gallery dir should be created");
        let image_path = gallery_dir.join("gallery.png");
        std::fs::write(&image_path, b"managed").expect("managed image should be written");
        state
            .storage
            .create(
                "gallery",
                json!({
                    "id": "gallery-image",
                    "chatId": "chat-1",
                    "filePath": "gallery.png",
                    "filename": "gallery.png",
                    "url": "tauri-api:/gallery/gallery.png"
                }),
            )
            .expect("gallery row should be created");

        delete_entity(&state, "gallery", "gallery-image", false).expect("delete should succeed");

        assert!(
            !image_path.exists(),
            "managed gallery file should be removed"
        );
    }

    #[test]
    fn deleting_gallery_row_does_not_unlink_poisoned_file_path_outside_gallery_root() {
        let state = test_state("gallery-delete-poisoned-path");
        let outside_dir = state.data_dir.join("outside-gallery-delete");
        std::fs::create_dir_all(&outside_dir).expect("outside dir should be created");
        let outside_path = outside_dir.join("outside.png");
        std::fs::write(&outside_path, b"outside").expect("outside image should be written");
        let outside_path_string = outside_path.to_string_lossy().to_string();
        state
            .storage
            .create(
                "gallery",
                json!({
                    "id": "gallery-image",
                    "chatId": "chat-1",
                    "filePath": outside_path_string,
                    "filename": "outside.png",
                    "url": "tauri-api:/gallery/outside.png"
                }),
            )
            .expect("gallery row should be created");

        delete_entity(&state, "gallery", "gallery-image", false).expect("delete should succeed");

        assert!(
            outside_path.exists(),
            "gallery cleanup must not remove files outside the managed gallery root"
        );
        assert!(
            state
                .storage
                .get("gallery", "gallery-image")
                .expect("gallery should be readable")
                .is_none(),
            "poisoned gallery rows should still be deleted"
        );
    }

    #[test]
    fn deleting_character_version_removes_owned_avatar_copy() {
        assert!(cleanup_registered(
            "character-versions",
            contracts::DeleteCleanup::RemoveOwnedMedia
        ));
        let state = test_state("character-version-delete-managed-avatar");
        let avatar_dir = state.data_dir.join("avatars").join("characters");
        std::fs::create_dir_all(&avatar_dir).expect("avatar dir should be created");
        let avatar_path = avatar_dir.join("version.png");
        std::fs::write(&avatar_path, b"managed").expect("version avatar should be written");
        state
            .storage
            .create(
                "character-versions",
                json!({
                    "id": "version-1",
                    "characterId": "char-1",
                    "avatarPath": "http://asset.localhost/version.png",
                    "avatarFilePath": avatar_path.to_string_lossy().to_string(),
                    "avatarFilename": "version.png"
                }),
            )
            .expect("version row should be created");

        delete_entity(&state, "character-versions", "version-1", false)
            .expect("version delete should succeed");

        assert!(
            !avatar_path.exists(),
            "deleted version should remove its owned avatar copy"
        );
    }

    #[test]
    fn deleting_character_version_preserves_media_used_by_version_or_live_banner() {
        let state = test_state("character-version-delete-shared-banner");
        let media_dir = state
            .data_dir
            .join("avatars")
            .join("characters")
            .join("versions");
        std::fs::create_dir_all(&media_dir).unwrap();
        let media_path = media_dir.join(format!("version-{}.png", "a".repeat(64)));
        std::fs::write(&media_path, b"shared").unwrap();
        let canonical_media_path = std::fs::canonicalize(&media_path).unwrap();
        let media_url = super::super::media_uploads::file_path_asset_url(&canonical_media_path);
        let filename = media_path
            .file_name()
            .unwrap()
            .to_string_lossy()
            .to_string();
        state
            .storage
            .create(
                "characters",
                json!({
                    "id":"char-1",
                    "data":{"extensions":{"publicProfile":{"bannerImage":media_url}}}
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "character-versions",
                json!({
                    "id":"version-avatar",
                    "characterId":"char-1",
                    "avatarPath":media_url,
                    "avatarFilePath":media_path.to_string_lossy(),
                    "avatarFilename":filename
                }),
            )
            .unwrap();
        state
            .storage
            .create(
                "character-versions",
                json!({
                    "id":"version-banner",
                    "characterId":"char-1",
                    "data":{"extensions":{"publicProfile":{"bannerImage":media_url}}},
                    "bannerImageFilePath":media_path.to_string_lossy(),
                    "bannerImageFilename":filename
                }),
            )
            .unwrap();

        delete_entity(&state, "character-versions", "version-avatar", false).unwrap();
        assert!(
            media_path.is_file(),
            "saved version banner still references media"
        );
        delete_entity(&state, "character-versions", "version-banner", false).unwrap();
        assert!(
            media_path.is_file(),
            "live character banner still references media"
        );
    }

    #[test]
    fn deleting_character_removes_its_sprite_directory() {
        let state = test_state("character-delete-sprites");
        let sprite_dir = state.data_dir.join("sprites").join("char-1");
        std::fs::create_dir_all(&sprite_dir).expect("sprite dir should be created");
        std::fs::write(sprite_dir.join("neutral.png"), b"sprite")
            .expect("sprite should be written");
        state
            .storage
            .create("characters", json!({ "id": "char-1" }))
            .expect("character row should be created");

        delete_entity(&state, "characters", "char-1", false)
            .expect("character delete should succeed");

        assert!(
            !sprite_dir.exists(),
            "deleted character should remove its sprite directory"
        );
    }

    #[test]
    fn deleting_persona_removes_its_sprite_directory() {
        let state = test_state("persona-delete-sprites");
        let sprite_dir = state
            .data_dir
            .join("sprites")
            .join("personas")
            .join("persona-1");
        std::fs::create_dir_all(&sprite_dir).expect("persona sprite dir should be created");
        std::fs::write(sprite_dir.join("happy.png"), b"sprite").expect("sprite should be written");
        state
            .storage
            .create("personas", json!({ "id": "persona-1" }))
            .expect("persona row should be created");

        delete_entity(&state, "personas", "persona-1", false)
            .expect("persona delete should succeed");

        assert!(
            !sprite_dir.exists(),
            "deleted persona should remove its sprite directory"
        );
    }

    #[test]
    fn deleting_persona_removes_namespaced_sprites_and_leaves_legacy_dir() {
        // When both a legacy sprites/<id> and the namespaced sprites/personas/<id> exist, deleting
        // the persona must still remove the namespaced dir (no dependence on legacy migration) and
        // must NOT touch the legacy path, which can belong to a same-id character.
        let state = test_state("persona-delete-sprites-conflict");
        let legacy_dir = state.data_dir.join("sprites").join("persona-1");
        let namespaced_dir = state
            .data_dir
            .join("sprites")
            .join("personas")
            .join("persona-1");
        std::fs::create_dir_all(&legacy_dir).expect("legacy sprite dir should be created");
        std::fs::write(legacy_dir.join("happy.png"), b"legacy")
            .expect("legacy sprite should write");
        std::fs::create_dir_all(&namespaced_dir).expect("namespaced sprite dir should be created");
        std::fs::write(namespaced_dir.join("happy.png"), b"namespaced")
            .expect("sprite should write");
        state
            .storage
            .create("personas", json!({ "id": "persona-1" }))
            .expect("persona row should be created");

        delete_entity(&state, "personas", "persona-1", false)
            .expect("persona delete should succeed");

        assert!(
            !namespaced_dir.exists(),
            "deleted persona should remove its namespaced sprite directory even with a legacy dir present"
        );
        assert!(
            legacy_dir.exists(),
            "deleted persona must not remove the legacy sprite path (it can belong to a same-id character)"
        );
    }

    #[test]
    fn deleting_character_version_preserves_avatar_still_used_by_character() {
        let state = test_state("character-version-delete-live-avatar");
        let avatar_dir = state.data_dir.join("avatars").join("characters");
        std::fs::create_dir_all(&avatar_dir).expect("avatar dir should be created");
        let avatar_path = avatar_dir.join("shared.png");
        std::fs::write(&avatar_path, b"managed").expect("shared avatar should be written");
        let avatar_path_string = avatar_path.to_string_lossy().to_string();
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "char-1",
                    "avatarPath": "http://asset.localhost/shared.png",
                    "avatarFilePath": avatar_path_string,
                    "avatarFilename": "shared.png"
                }),
            )
            .expect("character row should be created");
        state
            .storage
            .create(
                "character-versions",
                json!({
                    "id": "version-1",
                    "characterId": "char-1",
                    "avatarPath": "http://asset.localhost/shared.png",
                    "avatarFilePath": avatar_path.to_string_lossy().to_string(),
                    "avatarFilename": "shared.png"
                }),
            )
            .expect("version row should be created");

        delete_entity(&state, "character-versions", "version-1", false)
            .expect("version delete should succeed");

        assert!(
            avatar_path.exists(),
            "version delete must not remove an avatar still used by the live character"
        );
    }

    #[test]
    fn deleting_character_preserves_avatar_still_used_by_another_character() {
        let state = test_state("character-delete-shared-avatar");
        let avatar_dir = state.data_dir.join("avatars").join("characters");
        std::fs::create_dir_all(&avatar_dir).expect("avatar dir should be created");
        let avatar_path = avatar_dir.join("shared.png");
        std::fs::write(&avatar_path, b"managed").expect("shared avatar should be written");
        let avatar_path_string = avatar_path.to_string_lossy().to_string();

        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "target-character",
                    "avatarPath": "http://asset.localhost/shared.png",
                    "avatarFilePath": avatar_path_string,
                    "avatarFilename": "shared.png"
                }),
            )
            .expect("target character should be created");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "temporary-import",
                    "avatarPath": "http://asset.localhost/shared.png",
                    "avatarFilePath": avatar_path.to_string_lossy().to_string(),
                    "avatarFilename": "shared.png"
                }),
            )
            .expect("temporary imported character should be created");

        delete_entity(&state, "characters", "temporary-import", false)
            .expect("temporary character delete should succeed");

        assert!(
            avatar_path.exists(),
            "deleting a temporary import must not remove an avatar now owned by the target character"
        );
    }

    #[test]
    fn deleting_message_uses_registered_tracker_snapshot_cleanup() {
        assert!(cleanup_registered(
            "messages",
            contracts::DeleteCleanup::DeleteMessageTrackerSnapshots
        ));
        let state = test_state("message-delete-tracker-snapshots");
        state
            .storage
            .create("chats", json!({ "id": "chat-1", "name": "Chat" }))
            .expect("chat should be created");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "tracked"
                }),
            )
            .expect("message should be created");
        game_state_snapshots::save_tracker_snapshot(
            &state,
            "chat-1",
            json!({
                "messageId": "message-1",
                "location": "Harbor"
            }),
        )
        .expect("tracker snapshot should save");

        delete_entity(&state, "messages", "message-1", false).expect("delete should succeed");

        let mut filters = Map::new();
        filters.insert("chatId".to_string(), Value::String("chat-1".to_string()));
        filters.insert(
            "messageId".to_string(),
            Value::String("message-1".to_string()),
        );
        assert!(state
            .storage
            .list_where("game-state-snapshots", &filters)
            .expect("snapshots should be readable")
            .is_empty());
        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should remain");
        assert!(chat["gameState"].is_null());
    }

    #[test]
    fn deleting_message_prunes_overlapping_chat_memories() {
        let state = test_state("message-delete-memory-prune");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Memory delete chat",
                    "memories": [
                        {
                            "id": "keep-older",
                            "messageIds": ["message-old"],
                            "lastMessageAt": "2026-01-01T00:00:00.000Z"
                        },
                        {
                            "id": "drop-by-id",
                            "messageIds": ["message-delete"],
                            "lastMessageAt": "2026-01-02T00:00:00.000Z"
                        },
                        {
                            "id": "drop-later-window",
                            "messageIds": ["message-later"],
                            "lastMessageAt": "2026-01-03T00:00:00.000Z"
                        }
                    ]
                }),
            )
            .expect("chat should be created");
        for (id, created_at) in [
            ("message-old", "2026-01-01T00:00:00.000Z"),
            ("message-delete", "2026-01-02T00:00:00.000Z"),
            ("message-later", "2026-01-03T00:00:00.000Z"),
        ] {
            state
                .storage
                .create(
                    "messages",
                    json!({
                        "id": id,
                        "chatId": "chat-1",
                        "role": "assistant",
                        "content": id,
                        "createdAt": created_at
                    }),
                )
                .expect("message should be created");
        }

        delete_entity(&state, "messages", "message-delete", false)
            .expect("message delete should prune memory recall");

        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should remain");
        let memory_ids = chat["memories"]
            .as_array()
            .expect("memories should stay an array")
            .iter()
            .filter_map(|memory| memory.get("id").and_then(Value::as_str))
            .collect::<Vec<_>>();
        assert_eq!(memory_ids, vec!["keep-older"]);
    }

    #[test]
    fn deleting_message_prunes_created_at_only_chat_memories() {
        let state = test_state("message-delete-created-at-memory-prune");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Created-at memory delete chat",
                    "memories": [
                        { "id": "keep-created-at-old", "messageIds": ["message-before"], "createdAt": "2026-01-01T00:00:00.000Z" },
                        { "id": "drop-created-at-new", "messageIds": ["message-after"], "createdAt": "2026-01-03T00:00:00.000Z" }
                    ]
                }),
            )
            .expect("chat should be created");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-delete",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "delete me",
                    "createdAt": "2026-01-02T00:00:00.000Z"
                }),
            )
            .expect("message should be created");

        delete_entity(&state, "messages", "message-delete", false)
            .expect("message delete should prune created-at memory recall");

        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should remain");
        let memory_ids = chat["memories"]
            .as_array()
            .expect("memories should stay an array")
            .iter()
            .filter_map(|memory| memory.get("id").and_then(Value::as_str))
            .collect::<Vec<_>>();
        assert_eq!(memory_ids, vec!["keep-created-at-old"]);
    }

    #[test]
    fn deleting_message_prunes_mixed_timestamp_memory_by_shared_precedence() {
        let state = test_state("message-delete-mixed-timestamp-memory-prune");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Mixed timestamp memory delete chat",
                    "memories": [
                        {
                            "id": "drop-created-inside-window",
                            "messageIds": ["message-after"],
                            "createdAt": "2026-01-03T00:00:00.000Z",
                            "firstMessageAt": "2026-01-01T00:00:00.000Z"
                        },
                        {
                            "id": "keep-created-before-window",
                            "messageIds": ["message-before"],
                            "createdAt": "2026-01-01T00:00:00.000Z",
                            "firstMessageAt": "2026-01-04T00:00:00.000Z"
                        },
                        {
                            "id": "keep-last-message-before-window",
                            "messageIds": ["message-before-2"],
                            "lastMessageAt": "2026-01-01T00:00:00.000Z",
                            "createdAt": "2026-01-04T00:00:00.000Z"
                        }
                    ]
                }),
            )
            .expect("chat should be created");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-delete",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "delete me",
                    "createdAt": "2026-01-02T00:00:00.000Z"
                }),
            )
            .expect("message should be created");

        delete_entity(&state, "messages", "message-delete", false)
            .expect("message delete should use shared memory timestamp precedence");

        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should remain");
        let memory_ids = chat["memories"]
            .as_array()
            .expect("memories should stay an array")
            .iter()
            .filter_map(|memory| memory.get("id").and_then(Value::as_str))
            .collect::<Vec<_>>();
        assert_eq!(
            memory_ids,
            vec![
                "keep-created-before-window",
                "keep-last-message-before-window"
            ]
        );
    }

    #[test]
    fn deleting_message_keeps_rows_and_memories_when_memory_prune_fails() {
        let state = test_state("message-delete-prune-fails");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Prune failure delete chat",
                    "memories": "{not valid json"
                }),
            )
            .expect("chat should be created");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-delete",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "delete me",
                    "createdAt": "2026-01-02T00:00:00.000Z"
                }),
            )
            .expect("message should be created");

        let error = delete_entity(&state, "messages", "message-delete", false)
            .expect_err("malformed memories should abort atomic delete");
        assert_eq!(error.code, "invalid_input");
        assert!(state
            .storage
            .get("messages", "message-delete")
            .expect("message should read")
            .is_some());
        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should remain");
        assert_eq!(chat["memories"], json!("{not valid json"));
    }

    #[test]
    fn deleting_message_rolls_back_rows_memories_and_trackers_when_cleanup_fails() {
        let state = test_state("message-delete-tracker-cleanup-fails");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Tracker rollback delete chat",
                    "gameState": { "location": "before" },
                    "memories": [
                        {
                            "id": "drop-memory",
                            "messageIds": ["message-delete"],
                            "lastMessageAt": "2026-01-02T00:00:00.000Z"
                        },
                        {
                            "id": "__fail_after_delete_mutation__",
                            "lastMessageAt": "2026-01-01T00:00:00.000Z"
                        }
                    ]
                }),
            )
            .expect("chat should be created");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "message-delete",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "delete me",
                    "createdAt": "2026-01-02T00:00:00.000Z"
                }),
            )
            .expect("message should be created");
        game_state_snapshots::save_tracker_snapshot(
            &state,
            "chat-1",
            json!({
                "messageId": "message-delete",
                "location": "delete target"
            }),
        )
        .expect("tracker snapshot should seed");

        let error = delete_entity(&state, "messages", "message-delete", false)
            .expect_err("injected cleanup failure should abort atomic delete");
        assert_eq!(error.code, "invalid_input");
        assert!(state
            .storage
            .get("messages", "message-delete")
            .expect("message should read")
            .is_some());
        let snapshots = state
            .storage
            .list("game-state-snapshots")
            .expect("snapshots should read");
        assert_eq!(snapshots.len(), 1);
        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should remain");
        let memory_ids = chat["memories"]
            .as_array()
            .expect("memories should stay an array")
            .iter()
            .filter_map(|memory| memory.get("id").and_then(Value::as_str))
            .collect::<Vec<_>>();
        assert_eq!(
            memory_ids,
            vec!["drop-memory", "__fail_after_delete_mutation__"]
        );
        assert_eq!(chat["gameState"]["location"], "before");
    }

    #[test]
    fn deleting_message_converges_rows_snapshots_visible_tracker_and_memories() {
        let state = test_state("message-delete-tracker-success");
        state
            .storage
            .create(
                "chats",
                json!({
                    "id": "chat-1",
                    "name": "Tracker success delete chat",
                    "gameState": { "location": "delete target" },
                    "memories": [
                        {
                            "id": "keep-memory",
                            "messageIds": ["message-keep"],
                            "lastMessageAt": "2026-01-01T00:00:00.000Z"
                        },
                        {
                            "id": "drop-memory",
                            "messageIds": ["message-delete"],
                            "lastMessageAt": "2026-01-02T00:00:00.000Z"
                        }
                    ]
                }),
            )
            .expect("chat should be created");
        for (id, created_at) in [
            ("message-keep", "2026-01-01T00:00:00.000Z"),
            ("message-delete", "2026-01-02T00:00:00.000Z"),
        ] {
            state
                .storage
                .create(
                    "messages",
                    json!({
                        "id": id,
                        "chatId": "chat-1",
                        "role": "assistant",
                        "content": id,
                        "createdAt": created_at
                    }),
                )
                .expect("message should be created");
            game_state_snapshots::save_tracker_snapshot(
                &state,
                "chat-1",
                json!({
                    "messageId": id,
                    "location": id
                }),
            )
            .expect("tracker snapshot should seed");
        }

        delete_entity(&state, "messages", "message-delete", false)
            .expect("message delete should converge cleanup");

        assert!(state
            .storage
            .get("messages", "message-delete")
            .expect("message should read")
            .is_none());
        let snapshots = state
            .storage
            .list("game-state-snapshots")
            .expect("snapshots should read");
        assert_eq!(snapshots.len(), 1);
        assert_eq!(snapshots[0]["messageId"], "message-keep");
        let chat = state
            .storage
            .get("chats", "chat-1")
            .expect("chat should read")
            .expect("chat should remain");
        let memory_ids = chat["memories"]
            .as_array()
            .expect("memories should stay an array")
            .iter()
            .filter_map(|memory| memory.get("id").and_then(Value::as_str))
            .collect::<Vec<_>>();
        assert_eq!(memory_ids, vec!["keep-memory"]);
        assert_eq!(chat["gameState"]["location"], "message-keep");
    }

    #[test]
    fn storage_list_searches_projected_character_fields_without_returning_avatar_payloads() {
        let state = test_state("character-search-projection");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "char-match",
                    "comment": "summary",
                    "avatarPath": "data:image/png;base64,large-avatar",
                    "avatarFilePath": "C:\\Marinara\\avatars\\characters\\match.png",
                    "avatarFilename": "match.png",
                    "data": {
                        "name": "Rina",
                        "description": "Frost archive keeper",
                        "personality": "Dry humor",
                        "tags": ["Mage"],
                        "favorite_color": "violet",
                        "extensions": { "fav": true }
                    }
                }),
            )
            .expect("matching character should be created");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "char-avatar-only",
                    "avatarPath": "data:image/png;base64,frost-hidden-in-avatar",
                    "data": {
                        "name": "Mira",
                        "description": "No matching text",
                        "tags": []
                    }
                }),
            )
            .expect("non-matching character should be created");

        let result = storage_list_inner(
            &state,
            "characters".to_string(),
            Some(json!({
                "fields": ["id", "data", "comment", "avatarFilePath", "avatarFilename"],
                "fieldSelections": { "data": ["name", "tags", "extensions"] },
                "search": "frost archive"
            })),
        )
        .expect("search list should succeed");
        let rows = result.as_array().expect("storage_list returns an array");

        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["id"], "char-match");
        assert_eq!(
            rows[0],
            json!({
                "id": "char-match",
                "data": {
                    "name": "Rina",
                    "tags": ["Mage"],
                    "extensions": { "fav": true }
                },
                "comment": "summary",
                "avatarFilePath": "C:\\Marinara\\avatars\\characters\\match.png",
                "avatarFilename": "match.png"
            })
        );

        let avatar_payload_result = storage_list_inner(
            &state,
            "characters".to_string(),
            Some(json!({
                "fields": ["id", "data", "comment", "avatarFilePath", "avatarFilename"],
                "fieldSelections": { "data": ["name", "tags", "extensions"] },
                "search": "frost-hidden-in-avatar"
            })),
        )
        .expect("avatar payload search should succeed");

        assert!(
            avatar_payload_result
                .as_array()
                .expect("storage_list returns an array")
                .is_empty(),
            "search should not match embedded avatar payload text"
        );

        let full_data_result = storage_list_inner(
            &state,
            "characters".to_string(),
            Some(json!({
                "fields": ["id", "data"],
                "search": "frost archive"
            })),
        )
        .expect("full data search list should succeed");
        let full_data_rows = full_data_result
            .as_array()
            .expect("storage_list returns an array");
        assert_eq!(full_data_rows.len(), 1);
        assert_eq!(full_data_rows[0]["data"]["favorite_color"], "violet");
    }

    #[test]
    fn storage_list_projected_messages_keeps_default_created_at_order() {
        let state = test_state("message-projection-default-sort");
        state
            .storage
            .replace_all(
                "messages",
                vec![
                    json!({ "id": "new", "chatId": "chat-1", "createdAt": "2026-01-03T00:00:00Z", "content": "new" }),
                    json!({ "id": "old", "chatId": "chat-1", "createdAt": "2026-01-01T00:00:00Z", "content": "old" }),
                    json!({ "id": "other", "chatId": "chat-2", "createdAt": "2026-01-02T00:00:00Z", "content": "other" }),
                ],
            )
            .expect("messages should be seeded");

        let result = storage_list_inner(
            &state,
            "messages".to_string(),
            Some(json!({
                "filters": { "chatId": "chat-1" },
                "fields": ["id", "content"]
            })),
        )
        .expect("projected message list should succeed");

        assert_eq!(
            result,
            json!([
                { "id": "old", "content": "old" },
                { "id": "new", "content": "new" }
            ])
        );
    }

    #[test]
    fn storage_list_projected_messages_keeps_before_cursor_filter() {
        let state = test_state("message-projection-before-cursor");
        state
            .storage
            .replace_all(
                "messages",
                vec![
                    json!({ "id": "older", "chatId": "chat-1", "createdAt": "2026-01-01T00:00:00Z", "content": "older" }),
                    json!({ "id": "cursor", "chatId": "chat-1", "createdAt": "2026-01-02T00:00:00Z", "content": "cursor" }),
                    json!({ "id": "newer", "chatId": "chat-1", "createdAt": "2026-01-03T00:00:00Z", "content": "newer" }),
                ],
            )
            .expect("messages should be seeded");

        let result = storage_list_inner(
            &state,
            "messages".to_string(),
            Some(json!({
                "filters": { "chatId": "chat-1" },
                "fields": ["id", "content"],
                "before": "2026-01-02T00:00:00Z|cursor"
            })),
        )
        .expect("projected message list should succeed");

        assert_eq!(result, json!([{ "id": "older", "content": "older" }]));
    }

    #[test]
    fn storage_list_projected_messages_honors_raw_offset() {
        let state = test_state("message-projection-raw-offset");
        state
            .storage
            .replace_all(
                "messages",
                vec![
                    json!({ "id": "oldest", "chatId": "chat-1", "createdAt": "2026-01-01T00:00:00Z", "content": "oldest" }),
                    json!({ "id": "middle", "chatId": "chat-1", "createdAt": "2026-01-02T00:00:00Z", "content": "middle" }),
                    json!({ "id": "newest", "chatId": "chat-1", "createdAt": "2026-01-03T00:00:00Z", "content": "newest" }),
                ],
            )
            .expect("messages should be seeded");

        let result = storage_list_inner(
            &state,
            "messages".to_string(),
            Some(json!({
                "filters": { "chatId": "chat-1" },
                "fields": ["id", "content"],
                "orderBy": "createdAt",
                "descending": true,
                "limit": 1,
                "rawOffset": 1
            })),
        )
        .expect("raw-offset message list should succeed");

        assert_eq!(result, json!([{ "id": "middle", "content": "middle" }]));
    }

    #[test]
    fn storage_list_projected_paged_messages_skips_unrequested_payloads_before_parsing() {
        let state = test_state("message-projection-paged-skips-payloads");
        state
            .storage
            .clear_all()
            .expect("storage cache should be cleared");
        let collection = state
            .data_dir
            .join("data")
            .join("collections")
            .join("messages.json");
        let sidecar_collection = state
            .data_dir
            .join("data")
            .join("collections")
            .join(format!("{}.json", message_swipes::COLLECTION));
        std::fs::write(
            &collection,
            r#"[
  {
    "id": "older",
    "chatId": "chat-1",
    "createdAt": "2026-01-01T00:00:01Z",
    "content": "stored older",
    "extra": {
      "thinking": "parent older",
      "large": {
        "unrequested": invalid
      }
    },
    "attachments": [
      {
        "unrequested": invalid
      }
    ]
  },
  {
    "id": "target",
    "chatId": "chat-1",
    "createdAt": "2026-01-01T00:00:02Z",
    "content": "stored target",
    "extra": {
      "thinking": "parent target",
      "large": {
        "unrequested": invalid
      }
    },
    "promptSnapshot": {
      "unrequested": invalid
    }
  },
  {
    "id": "newer",
    "chatId": "chat-1",
    "createdAt": "2026-01-01T00:00:03Z",
    "content": "stored newer",
    "extra": {
      "thinking": "newer",
      "large": {
        "unrequested": invalid
      }
    }
  }
]"#,
        )
        .expect("messages should be written");
        std::fs::write(
            &sidecar_collection,
            r#"[
  {
    "id": "older::swipe::0",
    "chatId": "chat-1",
    "messageId": "older",
    "index": 0,
    "content": "older swipe",
    "extra": {
      "thinking": "older thought",
      "unrequested": "ignored"
    }
  },
  {
    "id": "target::swipe::0",
    "chatId": "chat-1",
    "messageId": "target",
    "index": 0,
    "content": "target swipe",
    "extra": {
      "thinking": "target thought",
      "unrequested": "ignored"
    }
  },
  {
    "id": "newer::swipe::0",
    "chatId": "chat-1",
    "messageId": "newer",
    "index": 0,
    "content": "newer swipe",
    "extra": {
      "unrequested": "ignored"
    }
  }
]"#,
        )
        .expect("message swipe sidecars should be written");

        let result = storage_list_inner(
            &state,
            "messages".to_string(),
            Some(json!({
                "filters": { "chatId": "chat-1" },
                "fields": ["id", "content", "extra", "swipeCount", "swipePreviews"],
                "fieldSelections": { "extra": ["thinking"] },
                "limit": 2,
                "before": "2026-01-01T00:00:03Z|newer"
            })),
        )
        .expect("projected paged message list should skip unrequested payload fields");

        assert_eq!(
            result,
            json!([
                {
                    "id": "older",
                    "content": "stored older",
                    "extra": { "thinking": "parent older" },
                    "swipeCount": 1,
                    "swipePreviews": [{ "content": "older swipe" }]
                },
                {
                    "id": "target",
                    "content": "stored target",
                    "extra": { "thinking": "parent target" },
                    "swipeCount": 1,
                    "swipePreviews": [{ "content": "target swipe" }]
                }
            ])
        );
    }

    #[test]
    fn storage_list_projected_embedded_swipes_materializes_without_swipes_field() {
        let state = test_state("message-projection-embedded-swipe-materialization");
        state
            .storage
            .replace_all(
                "messages",
                vec![json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "createdAt": "2026-01-01T00:00:00Z",
                    "content": "parent content",
                    "activeSwipeIndex": 1,
                    "extra": { "thinking": "parent thought" },
                    "swipes": [
                        { "content": "first swipe", "extra": { "thinking": "first thought" } },
                        { "content": "active swipe", "extra": { "thinking": "active thought" } }
                    ]
                })],
            )
            .expect("message should be seeded");
        message_swipes::migrate_nested_message_swipes(&state.storage)
            .expect("embedded message swipes should migrate before projected reads");

        let result = storage_list_inner(
            &state,
            "messages".to_string(),
            Some(json!({
                "filters": { "chatId": "chat-1" },
                "fields": ["id", "content", "extra", "swipeCount", "swipePreviews"],
                "fieldSelections": { "extra": ["thinking"] }
            })),
        )
        .expect("projected message list should materialize embedded swipes");

        assert_eq!(
            result,
            json!([
                {
                    "id": "message-1",
                    "content": "active swipe",
                    "extra": { "thinking": "active thought" },
                    "swipeCount": 2,
                    "swipePreviews": [
                        { "content": "first swipe" },
                        { "content": "active swipe" }
                    ]
                }
            ])
        );
    }

    #[test]
    fn message_projection_materialization_includes_internal_sort_fields() {
        let fields = vec!["content".to_string()];
        let projection = message_projection_fields_for_materialization(
            &fields,
            Some(&json!({ "orderBy": "score" })),
        );

        for field in ["content", "id", "sortOrder", "order", "createdAt", "score"] {
            assert!(
                projection.iter().any(|existing| existing == field),
                "projection should include {field}"
            );
        }
        for field in ["activeSwipeIndex", "swipes"] {
            assert!(
                !projection.iter().any(|existing| existing == field),
                "projection should not include sidecar field {field}"
            );
        }
    }

    #[test]
    fn projected_message_get_materializes_swipe_summary_without_swipes_field() {
        let state = test_state("message-projection-get-swipe-materialization");
        state
            .storage
            .replace_all(
                "messages",
                vec![json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "content": "stored parent content",
                    "activeSwipeIndex": 1,
                    "extra": { "thinking": "parent thought", "large": "parent payload" },
                    "swipes": [
                        { "content": "first swipe", "extra": { "thinking": "first thought" } },
                        { "content": "active swipe", "extra": { "thinking": "active thought", "large": "ignored" } }
                    ],
                    "largePayload": "ignored"
                })],
            )
            .expect("message should be seeded");
        message_swipes::migrate_nested_message_swipes(&state.storage)
            .expect("nested message swipes should migrate");

        let read = storage_get_inner(
            &state,
            "messages".to_string(),
            "message-1".to_string(),
            Some(json!({
                "fields": ["id", "content", "extra", "swipeCount", "swipePreviews"],
                "fieldSelections": { "extra": ["thinking"] }
            })),
        )
        .expect("projected message should read");

        assert_eq!(read["id"], "message-1");
        assert_eq!(read["content"], "active swipe");
        assert_eq!(read["swipeCount"], 2);
        assert_eq!(
            read["swipePreviews"],
            json!([{ "content": "first swipe" }, { "content": "active swipe" }])
        );
        assert_eq!(read["extra"], json!({ "thinking": "active thought" }));
        assert!(read.get("swipes").is_none());
        assert!(read.get("activeSwipeIndex").is_none());
        assert!(read.get("largePayload").is_none());
    }

    #[test]
    fn projected_message_get_reads_parent_active_fields_without_sidecar_payload() {
        let state = test_state("message-projection-parent-active-fields");
        state
            .storage
            .replace_all(
                "messages",
                vec![json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "content": "parent active content",
                    "activeSwipeIndex": 1,
                    "extra": { "thinking": "parent active thought", "large": "parent payload" }
                })],
            )
            .expect("message should be seeded");
        state
            .storage
            .replace_all(
                message_swipes::COLLECTION,
                vec![
                    json!({
                        "id": "message-1::swipe::0",
                        "chatId": "chat-1",
                        "messageId": "message-1",
                        "index": 0,
                        "content": "first sidecar",
                        "extra": { "thinking": "first sidecar thought" }
                    }),
                    json!({
                        "id": "message-1::swipe::1",
                        "chatId": "chat-1",
                        "messageId": "message-1",
                        "index": 1,
                        "content": "stale active sidecar",
                        "extra": { "thinking": "stale sidecar thought" }
                    }),
                ],
            )
            .expect("sidecars should be seeded");

        let read = storage_get_inner(
            &state,
            "messages".to_string(),
            "message-1".to_string(),
            Some(json!({
                "fields": ["id", "content", "extra"],
                "fieldSelections": { "extra": ["thinking"] }
            })),
        )
        .expect("projected message should read");

        assert_eq!(
            read,
            json!({
                "id": "message-1",
                "content": "parent active content",
                "extra": { "thinking": "parent active thought" }
            })
        );
    }

    #[test]
    fn projected_message_list_materializes_swipe_summary_without_sidecar_extra() {
        let state = test_state("message-projection-sidecar-summary");
        state
            .storage
            .replace_all(
                "messages",
                vec![json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "createdAt": "2026-01-01T00:00:00Z",
                    "content": "parent active content",
                    "activeSwipeIndex": 1,
                    "extra": { "thinking": "parent active thought", "large": "parent payload" }
                })],
            )
            .expect("message should be seeded");
        state
            .storage
            .replace_all(
                message_swipes::COLLECTION,
                vec![
                    json!({
                        "id": "message-1::swipe::0",
                        "chatId": "chat-1",
                        "messageId": "message-1",
                        "index": 0,
                        "content": "first sidecar",
                        "extra": { "thinking": "first sidecar thought", "large": "ignored" }
                    }),
                    json!({
                        "id": "message-1::swipe::1",
                        "chatId": "chat-1",
                        "messageId": "message-1",
                        "index": 1,
                        "content": "second sidecar",
                        "characterId": "character-1",
                        "extra": { "thinking": "second sidecar thought", "large": "ignored" }
                    }),
                ],
            )
            .expect("sidecars should be seeded");

        let result = storage_list_inner(
            &state,
            "messages".to_string(),
            Some(json!({
                "filters": { "chatId": "chat-1" },
                "fields": ["id", "content", "extra", "swipeCount", "swipePreviews"],
                "fieldSelections": { "extra": ["thinking"] }
            })),
        )
        .expect("projected message list should read");

        assert_eq!(
            result,
            json!([
                {
                    "id": "message-1",
                    "content": "parent active content",
                    "extra": { "thinking": "parent active thought" },
                    "swipeCount": 2,
                    "swipePreviews": [
                        { "content": "first sidecar" },
                        { "content": "second sidecar", "characterId": "character-1" }
                    ]
                }
            ])
        );
    }

    #[test]
    fn storage_list_searches_sidecar_message_swipes_without_returning_unrequested_swipes() {
        let state = test_state("message-search-sidecar-swipes");
        state
            .storage
            .replace_all(
                "messages",
                vec![json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "Visible active message.",
                    "activeSwipeIndex": 0,
                    "createdAt": "2026-01-01T00:00:00Z"
                })],
            )
            .expect("message should seed");
        state
            .storage
            .replace_all(
                message_swipes::COLLECTION,
                vec![json!({
                    "id": "message-1::swipe::0",
                    "chatId": "chat-1",
                    "messageId": "message-1",
                    "index": 0,
                    "content": "Alternate route through the moonlit archive."
                })],
            )
            .expect("sidecar swipe should seed");

        let result = storage_list_inner(
            &state,
            "messages".to_string(),
            Some(json!({
                "filters": { "chatId": "chat-1" },
                "fields": ["id", "content", "swipeCount"],
                "search": "moonlit"
            })),
        )
        .expect("message search should succeed");

        assert_eq!(
            result,
            json!([
                {
                    "id": "message-1",
                    "content": "Visible active message.",
                    "swipeCount": 1
                }
            ])
        );
    }

    #[test]
    fn storage_list_search_materializes_active_sidecar_extra_without_returning_swipes() {
        let state = test_state("message-search-sidecar-active-extra");
        state
            .storage
            .replace_all(
                "messages",
                vec![json!({
                    "id": "message-1",
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "Visible active message.",
                    "activeSwipeIndex": 1,
                    "extra": { "hiddenFromAI": true },
                    "createdAt": "2026-01-01T00:00:00Z"
                })],
            )
            .expect("message should seed");
        state
            .storage
            .replace_all(
                message_swipes::COLLECTION,
                vec![
                    json!({
                        "id": "message-1::swipe::0",
                        "chatId": "chat-1",
                        "messageId": "message-1",
                        "index": 0,
                        "content": "Search-only moonlit sidecar.",
                        "extra": { "thinking": "inactive thought" }
                    }),
                    json!({
                        "id": "message-1::swipe::1",
                        "chatId": "chat-1",
                        "messageId": "message-1",
                        "index": 1,
                        "content": "Visible active message.",
                        "extra": { "thinking": "active sidecar thought" }
                    }),
                ],
            )
            .expect("sidecar swipes should seed");

        let result = storage_list_inner(
            &state,
            "messages".to_string(),
            Some(json!({
                "filters": { "chatId": "chat-1" },
                "fields": ["id", "content", "extra", "swipeCount", "swipePreviews"],
                "fieldSelections": { "extra": ["hiddenFromAI", "thinking"] },
                "search": "moonlit"
            })),
        )
        .expect("message search should succeed");

        assert_eq!(
            result,
            json!([
                {
                    "id": "message-1",
                    "content": "Visible active message.",
                    "extra": { "hiddenFromAI": true, "thinking": "active sidecar thought" },
                    "swipeCount": 2,
                    "swipePreviews": [
                        { "content": "Search-only moonlit sidecar." },
                        { "content": "Visible active message." }
                    ]
                }
            ])
        );
    }

    #[test]
    fn enabling_agent_default_connection_clears_previous_language_default() {
        let state = test_state("agent-default-exclusive-update");
        storage_create_inner(
            &state,
            "connections".to_string(),
            json!({
                "id": "language-a",
                "name": "Language A",
                "provider": "anthropic",
                "defaultForAgents": true
            }),
        )
        .expect("first language connection should be created");
        storage_create_inner(
            &state,
            "connections".to_string(),
            json!({
                "id": "image-a",
                "name": "Image A",
                "provider": "image_generation",
                "defaultForAgents": true
            }),
        )
        .expect("image connection should be created");
        storage_create_inner(
            &state,
            "connections".to_string(),
            json!({
                "id": "language-b",
                "name": "Language B",
                "provider": "openai",
                "defaultForAgents": false
            }),
        )
        .expect("second language connection should be created");

        storage_update_inner(
            &state,
            "connections".to_string(),
            "language-b".to_string(),
            json!({ "defaultForAgents": true }),
        )
        .expect("second language connection should become default");

        assert!(!default_for_agents(&state, "language-a"));
        assert!(default_for_agents(&state, "language-b"));
        assert!(default_for_agents(&state, "image-a"));
    }

    #[test]
    fn creating_agent_default_connection_clears_previous_same_scope_default() {
        let state = test_state("agent-default-exclusive-create");
        storage_create_inner(
            &state,
            "connections".to_string(),
            json!({
                "id": "image-a",
                "name": "Image A",
                "provider": "image_generation",
                "defaultForAgents": true
            }),
        )
        .expect("first image connection should be created");

        storage_create_inner(
            &state,
            "connections".to_string(),
            json!({
                "id": "image-b",
                "name": "Image B",
                "provider": "image_generation",
                "defaultForAgents": "true"
            }),
        )
        .expect("second image connection should be created");

        assert!(!default_for_agents(&state, "image-a"));
        assert!(default_for_agents(&state, "image-b"));
    }

    #[test]
    fn connection_api_key_is_encrypted_masked_and_runtime_decrypted() {
        let state = test_state("connection-secret");
        let created = storage_create_inner(
            &state,
            "connections".to_string(),
            json!({
                "id": "secure-connection",
                "name": "Secure",
                "provider": "anthropic",
                "model": "claude-opus-4-8",
                "apiKey": "sk-secret"
            }),
        )
        .expect("connection should be created");
        assert_eq!(created["apiKey"], connection_secrets::API_KEY_MASK);
        assert_eq!(created["hasApiKey"], true);

        let raw = state
            .storage
            .get("connections", "secure-connection")
            .expect("connection should read")
            .expect("connection should exist");
        assert!(raw.get("apiKey").is_none());
        assert_ne!(
            raw.get("apiKeyEncrypted").and_then(Value::as_str),
            Some("sk-secret")
        );

        let read = storage_get_inner(
            &state,
            "connections".to_string(),
            "secure-connection".to_string(),
            None,
        )
        .expect("masked connection should read");
        assert_eq!(read["apiKey"], connection_secrets::API_KEY_MASK);
        assert!(read.get("apiKeyEncrypted").is_none());

        let runtime = connection_secrets::connection_for_runtime(&state, "secure-connection")
            .expect("runtime connection should decrypt");
        assert_eq!(runtime["apiKey"], "sk-secret");
    }

    #[test]
    fn projected_connection_get_preserves_secret_mask_fields() {
        let state = test_state("connection-secret-projected-get");
        storage_create_inner(
            &state,
            "connections".to_string(),
            json!({
                "id": "secure-connection",
                "name": "Secure",
                "provider": "anthropic",
                "model": "claude-opus-4-8",
                "apiKey": "sk-secret"
            }),
        )
        .expect("connection should be created");

        let read = storage_get_inner(
            &state,
            "connections".to_string(),
            "secure-connection".to_string(),
            Some(json!({
                "fields": ["id", "hasApiKey", "apiKey", "apiKeyEncrypted"]
            })),
        )
        .expect("projected masked connection should read");

        assert_eq!(read["id"], "secure-connection");
        assert_eq!(read["hasApiKey"], true);
        assert_eq!(read["apiKey"], connection_secrets::API_KEY_MASK);
        assert!(read.get("apiKeyEncrypted").is_none());
    }

    // Setup reads the connection list with a field projection; before this, every keyed connection came back
    // with hasApiKey false, so "Connect a language model" never completed for OpenRouter, OpenAI, Anthropic...
    #[test]
    fn projected_connection_list_reports_saved_key_without_returning_it() {
        let state = test_state("connection-secret-projected-list");
        for (id, api_key) in [("keyed", "sk-secret"), ("keyless", "")] {
            storage_create_inner(
                &state,
                "connections".to_string(),
                json!({
                    "id": id,
                    "name": id,
                    "provider": "openrouter",
                    "model": "openai/gpt-4o-mini",
                    "apiKey": api_key
                }),
            )
            .expect("connection should be created");
        }

        let rows = storage_list_inner(
            &state,
            "connections".to_string(),
            Some(json!({ "fields": ["id", "model", "hasApiKey"] })),
        )
        .expect("projected connection list should read");
        let rows = rows.as_array().expect("list should be an array");
        let row = |id: &str| {
            rows.iter()
                .find(|row| row["id"] == id)
                .expect("connection should be listed")
                .clone()
        };

        assert_eq!(row("keyed")["hasApiKey"], true);
        assert_eq!(row("keyless")["hasApiKey"], false);
        for row in rows {
            assert!(
                row.get("apiKey").is_none(),
                "unrequested apiKey leaked: {row}"
            );
            assert!(
                row.get("apiKeyEncrypted").is_none(),
                "apiKeyEncrypted leaked: {row}"
            );
        }
    }

    #[test]
    fn blank_connection_api_key_update_preserves_existing_secret() {
        let state = test_state("connection-secret-preserve");
        storage_create_inner(
            &state,
            "connections".to_string(),
            json!({
                "id": "secure-connection",
                "name": "Secure",
                "provider": "anthropic",
                "model": "claude-opus-4-8",
                "apiKey": "sk-secret"
            }),
        )
        .expect("connection should be created");

        storage_update_inner(
            &state,
            "connections".to_string(),
            "secure-connection".to_string(),
            json!({ "apiKey": "", "name": "Still Secure" }),
        )
        .expect("blank update should preserve key");
        let runtime = connection_secrets::connection_for_runtime(&state, "secure-connection")
            .expect("runtime connection should decrypt");
        assert_eq!(runtime["apiKey"], "sk-secret");
    }

    #[test]
    fn duplicating_connection_resets_default_flags_and_keeps_secret_masked() {
        let state = test_state("connection-duplicate-defaults");
        storage_create_inner(
            &state,
            "connections".to_string(),
            json!({
                "id": "default-connection",
                "name": "Default Connection",
                "provider": "anthropic",
                "model": "claude-opus-4-8",
                "isDefault": true,
                "default": true,
                "defaultForAgents": true,
                "apiKey": "sk-secret"
            }),
        )
        .expect("connection should be created");

        let duplicated = duplicate_entity(&state, "connections", "default-connection")
            .expect("connection duplicate should succeed");

        assert_ne!(duplicated["id"], "default-connection");
        assert_eq!(duplicated["name"], "Default Connection Copy");
        assert_eq!(duplicated["isDefault"], false);
        assert_eq!(duplicated["default"], false);
        assert_eq!(duplicated["defaultForAgents"], false);
        assert_eq!(duplicated["apiKey"], connection_secrets::API_KEY_MASK);

        let raw = state
            .storage
            .get("connections", duplicated["id"].as_str().unwrap())
            .expect("duplicate should read")
            .expect("duplicate should exist");
        assert!(raw.get("apiKey").is_none());
        assert!(raw.get("apiKeyEncrypted").is_some());
    }

    #[test]
    fn duplicating_connection_copies_managed_entity_image_file() {
        let state = test_state("connection-duplicate-image");
        let image_dir = state.data_dir.join("entity-images").join("connections");
        std::fs::create_dir_all(&image_dir).expect("image dir should be created");
        let image_path = image_dir.join("connection.png");
        std::fs::write(&image_path, small_png_bytes()).expect("managed image should be written");
        storage_create_inner(
            &state,
            "connections".to_string(),
            json!({
                "id": "connection-a",
                "name": "Connection A",
                "provider": "openai",
                "model": "gpt-4o",
                "imagePath": "http://asset.localhost/original",
                "imageFilePath": image_path.to_string_lossy(),
                "imageFilename": "connection.png"
            }),
        )
        .expect("connection should be created");

        let duplicated = duplicate_entity(&state, "connections", "connection-a")
            .expect("connection duplicate should succeed");
        let duplicate_path = std::path::PathBuf::from(
            duplicated
                .get("imageFilePath")
                .and_then(Value::as_str)
                .expect("duplicate should have cloned image path"),
        );

        assert_ne!(duplicate_path, image_path);
        assert!(duplicate_path.is_file());
        assert_eq!(
            std::fs::read(&duplicate_path).expect("duplicate image should read"),
            std::fs::read(&image_path).expect("source image should read")
        );

        delete_entity(
            &state,
            "connections",
            duplicated["id"].as_str().unwrap(),
            false,
        )
        .expect("duplicate delete should succeed");

        assert!(
            image_path.exists(),
            "deleting duplicate must keep original image"
        );
        assert!(
            !duplicate_path.exists(),
            "deleting duplicate should remove only the copied image"
        );
    }

    #[test]
    fn duplicating_agent_copies_managed_entity_image_file() {
        let state = test_state("agent-duplicate-image");
        let image_dir = state.data_dir.join("entity-images").join("agents");
        std::fs::create_dir_all(&image_dir).expect("image dir should be created");
        let image_path = image_dir.join("agent.png");
        std::fs::write(&image_path, small_png_bytes()).expect("managed image should be written");
        storage_create_inner(
            &state,
            "agents".to_string(),
            json!({
                "id": "agent-a",
                "type": "custom-agent",
                "name": "Custom Agent",
                "phase": "parallel",
                "imagePath": "http://asset.localhost/original",
                "imageFilePath": image_path.to_string_lossy(),
                "imageFilename": "agent.png"
            }),
        )
        .expect("agent should be created");

        let duplicated =
            duplicate_entity(&state, "agents", "agent-a").expect("agent duplicate should succeed");
        let duplicate_path = std::path::PathBuf::from(
            duplicated
                .get("imageFilePath")
                .and_then(Value::as_str)
                .expect("duplicate should have cloned image path"),
        );

        assert_ne!(duplicated["id"], "agent-a");
        assert_eq!(duplicated["name"], "Custom Agent Copy");
        assert_ne!(duplicate_path, image_path);
        assert!(duplicate_path.is_file());

        delete_entity(&state, "agents", duplicated["id"].as_str().unwrap(), false)
            .expect("duplicate delete should succeed");

        assert!(
            image_path.exists(),
            "deleting duplicate must keep original image"
        );
        assert!(
            !duplicate_path.exists(),
            "deleting duplicate should remove only the copied image"
        );
    }

    #[test]
    fn duplicating_connection_removes_copied_entity_image_when_prepare_fails() {
        let state = test_state("connection-duplicate-image-prepare-failure");
        let image_dir = state.data_dir.join("entity-images").join("connections");
        std::fs::create_dir_all(&image_dir).expect("image dir should be created");
        let image_path = image_dir.join("connection.png");
        std::fs::write(&image_path, small_png_bytes()).expect("managed image should be written");
        state
            .storage
            .create(
                "connections",
                json!({
                    "id": "connection-a",
                    "name": "Connection A",
                    "provider": "openai",
                    "model": "gpt-4o",
                    "apiKey": "sk-secret",
                    "imagePath": "http://asset.localhost/original",
                    "imageFilePath": image_path.to_string_lossy(),
                    "imageFilename": "connection.png"
                }),
            )
            .expect("connection should be seeded");
        std::fs::create_dir_all(state.data_dir.join("secrets").join("connection-master.key"))
            .expect("master key path should be made unreadable as a file");

        duplicate_entity(&state, "connections", "connection-a")
            .expect_err("connection duplicate should fail during secret preparation");

        assert_eq!(filenames_in_dir(&image_dir), vec!["connection.png"]);
    }

    #[test]
    fn duplicating_agent_removes_copied_entity_image_when_create_fails() {
        let state = test_state("agent-duplicate-image-create-failure");
        let image_dir = state.data_dir.join("entity-images").join("agents");
        std::fs::create_dir_all(&image_dir).expect("image dir should be created");
        let image_path = image_dir.join("agent.png");
        std::fs::write(&image_path, small_png_bytes()).expect("managed image should be written");
        state
            .storage
            .create(
                "agents",
                json!({
                    "id": "agent-a",
                    "type": "custom-agent",
                    "name": "Custom Agent",
                    "phase": "parallel",
                    "imagePath": "http://asset.localhost/original",
                    "imageFilePath": image_path.to_string_lossy(),
                    "imageFilename": "agent.png"
                }),
            )
            .expect("agent should be seeded");

        state
            .storage
            .update_collections_atomically(vec!["agents"], |_| {
                let error = duplicate_entity(&state, "agents", "agent-a")
                    .expect_err("agent duplicate should fail while writes are blocked");
                assert_eq!(error.code, "storage_transaction_active");
                Ok(())
            })
            .expect("atomic proof should complete");

        assert_eq!(filenames_in_dir(&image_dir), vec!["agent.png"]);
    }

    #[test]
    fn deleting_connection_folder_unfiles_child_connections() {
        let state = test_state("connection-folder-delete");
        storage_create_inner(
            &state,
            "connection-folders".to_string(),
            json!({ "id": "folder-a", "name": "Folder A" }),
        )
        .expect("folder should be created");
        storage_create_inner(
            &state,
            "connections".to_string(),
            json!({
                "id": "connection-a",
                "name": "Connection A",
                "provider": "openai",
                "model": "gpt-4o",
                "folderId": "folder-a"
            }),
        )
        .expect("connection should be created");

        delete_entity(&state, "connection-folders", "folder-a", false)
            .expect("folder delete should succeed");

        let connection = state
            .storage
            .get("connections", "connection-a")
            .expect("connection should read")
            .expect("connection should remain");
        assert!(connection.get("folderId").is_none_or(Value::is_null));
    }

    #[test]
    fn deleting_connection_removes_owned_entity_image() {
        let state = test_state("connection-delete-owned-image");
        let image_dir = state.data_dir.join("entity-images").join("connections");
        std::fs::create_dir_all(&image_dir).expect("image dir should be created");
        let image_path = image_dir.join("connection.png");
        std::fs::write(&image_path, b"managed").expect("managed image should be written");
        storage_create_inner(
            &state,
            "connections".to_string(),
            json!({
                "id": "connection-a",
                "name": "Connection A",
                "provider": "openai",
                "model": "gpt-4o",
                "imageFilePath": image_path.to_string_lossy(),
                "imageFilename": "connection.png"
            }),
        )
        .expect("connection should be created");

        delete_entity(&state, "connections", "connection-a", false)
            .expect("connection delete should succeed");

        assert!(
            !image_path.exists(),
            "managed connection image should be removed with the row"
        );
    }

    #[test]
    fn moving_connection_rejects_missing_folder() {
        let state = test_state("connection-folder-missing");
        storage_create_inner(
            &state,
            "connections".to_string(),
            json!({
                "id": "connection-a",
                "name": "Connection A",
                "provider": "openai",
                "model": "gpt-4o"
            }),
        )
        .expect("connection should be created");

        let error =
            connection_move_inner(&state, "connection-a", Some("missing-folder".to_string()))
                .expect_err("missing folders should be rejected");
        assert_eq!(error.code, "invalid_input");
    }

    #[test]
    fn creating_connection_folder_defaults_and_shifts_existing_folders() {
        let state = test_state("connection-folder-create-defaults");
        storage_create_inner(
            &state,
            "connection-folders".to_string(),
            json!({
                "id": "folder-old",
                "name": "Old"
            }),
        )
        .expect("existing folder should be created");

        let created = storage_create_inner(
            &state,
            "connection-folders".to_string(),
            json!({
                "id": "folder-new",
                "name": "New folder"
            }),
        )
        .expect("new folder should be created");

        assert_eq!(created["color"], "#38bdf8");
        assert_eq!(created["collapsed"], false);
        assert_eq!(created["sortOrder"], 0);
        assert_eq!(created["order"], 0);
        assert!(created.get("createdAt").is_some());
        assert!(created.get("updatedAt").is_some());

        let shifted = state
            .storage
            .get("connection-folders", "folder-old")
            .expect("folder should read")
            .expect("folder should remain");
        assert_eq!(shifted["sortOrder"], 1);
        assert_eq!(shifted["order"], 1);
    }

    #[test]
    fn creating_connection_folder_with_explicit_order_does_not_shift_existing_folders() {
        let state = test_state("connection-folder-create-explicit-order");
        storage_create_inner(
            &state,
            "connection-folders".to_string(),
            json!({
                "id": "folder-old",
                "name": "Old"
            }),
        )
        .expect("existing folder should be created");

        let created = storage_create_inner(
            &state,
            "connection-folders".to_string(),
            json!({
                "id": "folder-new",
                "name": "New folder",
                "sortOrder": 4,
                "order": 4
            }),
        )
        .expect("new folder should be created");

        assert_eq!(created["sortOrder"], 4);
        assert_eq!(created["order"], 4);

        let existing = state
            .storage
            .get("connection-folders", "folder-old")
            .expect("folder should read")
            .expect("folder should remain");
        assert_eq!(existing["sortOrder"], 0);
        assert_eq!(existing["order"], 0);
    }

    #[test]
    fn creating_connection_folder_with_explicit_legacy_order_preserves_order() {
        let state = test_state("connection-folder-create-legacy-order");
        storage_create_inner(
            &state,
            "connection-folders".to_string(),
            json!({
                "id": "folder-old",
                "name": "Old"
            }),
        )
        .expect("existing folder should be created");

        let created = storage_create_inner(
            &state,
            "connection-folders".to_string(),
            json!({
                "id": "folder-new",
                "name": "New folder",
                "order": 3
            }),
        )
        .expect("new folder should be created");

        assert_eq!(created["sortOrder"], 3);
        assert_eq!(created["order"], 3);

        let existing = state
            .storage
            .get("connection-folders", "folder-old")
            .expect("folder should read")
            .expect("folder should remain");
        assert_eq!(existing["sortOrder"], 0);
        assert_eq!(existing["order"], 0);
    }

    #[test]
    fn creating_chat_folder_defaults_and_shifts_existing_folders() {
        let state = test_state("chat-folder-create-defaults");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({
                "id": "folder-old",
                "name": "Old",
                "mode": "conversation"
            }),
        )
        .expect("existing folder should be created");

        let created = storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({
                "id": "folder-new",
                "name": "  New folder  ",
                "mode": "roleplay"
            }),
        )
        .expect("new folder should be created");

        assert_eq!(created["name"], "New folder");
        assert_eq!(created["color"], "");
        assert_eq!(created["collapsed"], false);
        assert_eq!(created["sortOrder"], 0);
        assert_eq!(created["order"], 0);
        assert!(created.get("createdAt").is_some());
        assert!(created.get("updatedAt").is_some());

        let shifted = state
            .storage
            .get("chat-folders", "folder-old")
            .expect("folder should read")
            .expect("folder should remain");
        assert_eq!(shifted["sortOrder"], 1);
        assert_eq!(shifted["order"], 1);
    }

    #[test]
    fn creating_chat_folder_rejects_invalid_name_and_mode() {
        let state = test_state("chat-folder-create-invalid");
        let blank_name = storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "name": "  ", "mode": "conversation" }),
        )
        .expect_err("blank names should be rejected");
        assert_eq!(blank_name.code, "invalid_input");

        let invalid_mode = storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "name": "Folder", "mode": "unknown" }),
        )
        .expect_err("invalid modes should be rejected");
        assert_eq!(invalid_mode.code, "invalid_input");
    }

    #[test]
    fn creating_chat_folder_canonicalizes_legacy_mode_alias() {
        let state = test_state("chat-folder-create-alias");
        let created = storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "folder-a", "name": "Folder A", "mode": "visual_novel" }),
        )
        .expect("legacy mode alias should be accepted");

        assert_eq!(created["mode"], "roleplay");
        let stored = state
            .storage
            .get("chat-folders", "folder-a")
            .expect("folder should read")
            .expect("folder should persist");
        assert_eq!(stored["mode"], "roleplay");
    }

    #[test]
    fn duplicate_chat_folder_create_leaves_existing_order_unchanged() {
        let state = test_state("chat-folder-duplicate-keeps-order");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "folder-a", "name": "Folder A", "mode": "conversation" }),
        )
        .expect("folder should be created");

        let error = storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "folder-a", "name": "Duplicate", "mode": "conversation" }),
        )
        .expect_err("duplicate folder ids should be rejected");
        assert_eq!(error.code, "invalid_input");

        let folder = state
            .storage
            .get("chat-folders", "folder-a")
            .expect("folder should read")
            .expect("folder should remain");
        assert_eq!(folder["sortOrder"], 0);
        assert_eq!(folder["order"], 0);
    }

    #[test]
    fn deleting_chat_folder_unfiles_child_chats() {
        let state = test_state("chat-folder-delete");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "folder-delete", "name": "Delete", "mode": "conversation" }),
        )
        .expect("folder should be created");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "folder-keep", "name": "Keep", "mode": "conversation" }),
        )
        .expect("negative-control folder should be created");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-reparent",
                "title": "Reparent",
                "mode": "conversation",
                "folderId": "folder-delete"
            }),
        )
        .expect("chat should be created");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-keep",
                "title": "Keep",
                "mode": "conversation",
                "folderId": "folder-keep"
            }),
        )
        .expect("negative-control chat should be created");

        delete_entity(&state, "chat-folders", "folder-delete", false)
            .expect("folder delete should succeed");

        let reparented = state
            .storage
            .get("chats", "chat-reparent")
            .expect("chat should read")
            .expect("chat should remain");
        assert!(reparented.get("folderId").is_none_or(Value::is_null));
        let kept = state
            .storage
            .get("chats", "chat-keep")
            .expect("negative-control chat should read")
            .expect("negative-control chat should remain");
        assert_eq!(kept["folderId"], "folder-keep");
    }

    #[test]
    fn chat_folder_mode_patch_rejects_incompatible_filed_chats() {
        let state = test_state("chat-folder-mode-patch-incompatible");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "folder-a", "name": "Folder A", "mode": "conversation" }),
        )
        .expect("folder should be created");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-a",
                "title": "Chat A",
                "mode": "conversation",
                "folderId": "folder-a"
            }),
        )
        .expect("chat should be created");

        let error = storage_update_inner(
            &state,
            "chat-folders".to_string(),
            "folder-a".to_string(),
            json!({ "mode": "fanfic" }),
        )
        .expect_err("incompatible filed chats should block folder mode changes");
        assert_eq!(error.code, "invalid_input");

        let folder = state
            .storage
            .get("chat-folders", "folder-a")
            .expect("folder should read")
            .expect("folder should remain");
        assert_eq!(folder["mode"], "conversation");
    }

    #[test]
    fn chat_folder_mode_patch_canonicalizes_alias_and_rejects_invalid_mode() {
        let state = test_state("chat-folder-mode-patch-alias-invalid");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "folder-a", "name": "Folder A", "mode": "conversation" }),
        )
        .expect("folder should be created");

        let updated = storage_update_inner(
            &state,
            "chat-folders".to_string(),
            "folder-a".to_string(),
            json!({ "mode": "visual_novel" }),
        )
        .expect("legacy folder mode alias should be canonicalized");
        assert_eq!(updated["mode"], "roleplay");

        let error = storage_update_inner(
            &state,
            "chat-folders".to_string(),
            "folder-a".to_string(),
            json!({ "mode": "unknown" }),
        )
        .expect_err("invalid folder modes should reject before storage writes");
        assert_eq!(error.code, "invalid_input");

        let folder = state
            .storage
            .get("chat-folders", "folder-a")
            .expect("folder should read")
            .expect("folder should remain");
        assert_eq!(folder["mode"], "roleplay");
    }

    #[test]
    fn chat_folder_name_patch_trims_and_rejects_blank_names() {
        let state = test_state("chat-folder-name-patch");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "folder-a", "name": "Folder A", "mode": "conversation" }),
        )
        .expect("folder should be created");

        let updated = storage_update_inner(
            &state,
            "chat-folders".to_string(),
            "folder-a".to_string(),
            json!({ "name": "  Folder B  " }),
        )
        .expect("folder name patch should trim");
        assert_eq!(updated["name"], "Folder B");

        let error = storage_update_inner(
            &state,
            "chat-folders".to_string(),
            "folder-a".to_string(),
            json!({ "name": "   " }),
        )
        .expect_err("blank folder name patch should reject");
        assert_eq!(error.code, "invalid_input");

        let stored = state
            .storage
            .get("chat-folders", "folder-a")
            .expect("folder should read")
            .expect("folder should remain");
        assert_eq!(stored["name"], "Folder B");
    }

    #[test]
    fn filed_chat_alias_mode_create_and_patch_persist_canonical_mode() {
        let state = test_state("chat-folder-filed-chat-mode-alias");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "roleplay-folder", "name": "Roleplay", "mode": "roleplay" }),
        )
        .expect("folder should be created");

        let created = storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-a",
                "title": "Chat A",
                "mode": "visual_novel",
                "folderId": "roleplay-folder"
            }),
        )
        .expect("filed chat using legacy mode alias should be accepted");
        assert_eq!(created["mode"], "roleplay");

        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-b",
                "title": "Chat B",
                "mode": "roleplay",
                "folderId": "roleplay-folder"
            }),
        )
        .expect("second filed chat should be created");
        let updated = storage_update_inner(
            &state,
            "chats".to_string(),
            "chat-b".to_string(),
            json!({ "mode": "visual_novel" }),
        )
        .expect("filed chat mode alias patch should be accepted");
        assert_eq!(updated["mode"], "roleplay");

        let stored = state
            .storage
            .get("chats", "chat-b")
            .expect("chat should read")
            .expect("chat should remain");
        assert_eq!(stored["mode"], "roleplay");
    }

    #[test]
    fn chat_folder_id_create_and_patch_persist_trimmed_reference() {
        let state = test_state("chat-folder-id-trim");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "folder-a", "name": "Folder A", "mode": "conversation" }),
        )
        .expect("folder should be created");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "folder-b", "name": "Folder B", "mode": "conversation" }),
        )
        .expect("second folder should be created");

        let created = storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-a",
                "title": "Chat A",
                "mode": "conversation",
                "folderId": " folder-a "
            }),
        )
        .expect("padded folderId create should be accepted and normalized");
        assert_eq!(created["folderId"], "folder-a");

        let updated = storage_update_inner(
            &state,
            "chats".to_string(),
            "chat-a".to_string(),
            json!({ "folderId": " folder-b " }),
        )
        .expect("padded folderId patch should be accepted and normalized");
        assert_eq!(updated["folderId"], "folder-b");

        delete_entity(&state, "chat-folders", "folder-b", false)
            .expect("folder delete should succeed");
        let chat = state
            .storage
            .get("chats", "chat-a")
            .expect("chat should read")
            .expect("chat should remain");
        assert!(chat.get("folderId").is_none_or(Value::is_null));
    }

    #[test]
    fn unfiling_legacy_no_mode_chat_does_not_require_mode() {
        let state = test_state("chat-folder-clear-legacy-no-mode");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "folder-a", "name": "Folder A", "mode": "conversation" }),
        )
        .expect("folder should be created");
        state
            .storage
            .replace_all(
                "chats",
                vec![json!({
                    "id": "legacy-chat",
                    "title": "Legacy Chat",
                    "folderId": "folder-a"
                })],
            )
            .expect("legacy chat should seed");

        let updated = storage_update_inner(
            &state,
            "chats".to_string(),
            "legacy-chat".to_string(),
            json!({ "folderId": Value::Null }),
        )
        .expect("clearing folderId should not require mode");
        assert!(updated.get("folderId").is_none_or(Value::is_null));

        let stored = state
            .storage
            .get("chats", "legacy-chat")
            .expect("chat should read")
            .expect("chat should remain");
        assert!(stored.get("folderId").is_none_or(Value::is_null));
    }

    #[test]
    fn filing_legacy_no_mode_chat_still_requires_mode() {
        let state = test_state("chat-folder-assign-legacy-no-mode");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "folder-a", "name": "Folder A", "mode": "conversation" }),
        )
        .expect("folder should be created");
        state
            .storage
            .replace_all(
                "chats",
                vec![json!({
                    "id": "legacy-chat",
                    "title": "Legacy Chat"
                })],
            )
            .expect("legacy chat should seed");

        let error = storage_update_inner(
            &state,
            "chats".to_string(),
            "legacy-chat".to_string(),
            json!({ "folderId": "folder-a" }),
        )
        .expect_err("assigning a folder should require provable mode compatibility");
        assert_eq!(error.code, "invalid_input");

        let stored = state
            .storage
            .get("chats", "legacy-chat")
            .expect("chat should read")
            .expect("chat should remain");
        assert!(stored.get("folderId").is_none());
    }

    #[test]
    fn chat_folder_delete_atomic_failure_leaves_folder_and_child_references() {
        let state = test_state("chat-folder-delete-atomic-failure");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "folder-a", "name": "Folder A", "mode": "conversation" }),
        )
        .expect("folder should be created");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-a",
                "title": "Chat A",
                "mode": "conversation",
                "folderId": "folder-a"
            }),
        )
        .expect("chat should be created");

        let error = state
            .storage
            .update_collections_atomically(vec!["chat-folders", "chats"], |collections| {
                let (folder_rows, chat_rows) = chat_folder_delete_atomic_rows(collections)?;
                folder_rows.retain(|row| row.get("id").and_then(Value::as_str) != Some("folder-a"));
                if chat_rows
                    .iter()
                    .any(|row| row.get("folderId").and_then(Value::as_str) == Some("folder-a"))
                {
                    return Err(AppError::invalid_input("injected child cleanup failure"));
                }
                Ok(true)
            })
            .expect_err("atomic update failure should roll back both collections");
        assert_eq!(error.code, "invalid_input");

        let folder = state
            .storage
            .get("chat-folders", "folder-a")
            .expect("folder should read")
            .expect("folder should remain after rollback");
        assert_eq!(folder["id"], "folder-a");
        let chat = state
            .storage
            .get("chats", "chat-a")
            .expect("chat should read")
            .expect("chat should remain after rollback");
        assert_eq!(chat["folderId"], "folder-a");
    }

    #[test]
    fn moving_chat_rejects_missing_folder() {
        let state = test_state("chat-folder-missing");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-a",
                "title": "Chat A",
                "mode": "conversation"
            }),
        )
        .expect("chat should be created");

        let error = storage_update_inner(
            &state,
            "chats".to_string(),
            "chat-a".to_string(),
            json!({ "folderId": "missing-folder" }),
        )
        .expect_err("missing folders should be rejected");
        assert_eq!(error.code, "invalid_input");
    }

    #[test]
    fn creating_chat_rejects_folder_from_another_mode() {
        let state = test_state("chat-folder-create-mode-mismatch");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "roleplay-folder", "name": "Roleplay", "mode": "roleplay" }),
        )
        .expect("folder should be created");

        let error = storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-a",
                "title": "Chat A",
                "mode": "conversation",
                "folderId": "roleplay-folder"
            }),
        )
        .expect_err("folder mode mismatch should reject create");
        assert_eq!(error.code, "invalid_input");
    }

    #[test]
    fn creating_folderless_chat_does_not_require_mode_for_folder_validation() {
        let state = test_state("chat-folder-create-folderless-no-mode");
        let created = storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-a",
                "title": "Chat A"
            }),
        )
        .expect("folderless chat create should not fail in folder validation");

        assert_eq!(created["id"], "chat-a");
    }

    #[test]
    fn creating_filed_chat_still_requires_mode() {
        let state = test_state("chat-folder-create-filed-no-mode");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "conversation-folder", "name": "Conversation", "mode": "conversation" }),
        )
        .expect("folder should be created");

        let error = storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-a",
                "title": "Chat A",
                "folderId": "conversation-folder"
            }),
        )
        .expect_err("filed chat create should require mode compatibility");
        assert_eq!(error.code, "invalid_input");
    }

    #[test]
    fn moving_chat_rejects_folder_from_another_mode() {
        let state = test_state("chat-folder-move-mode-mismatch");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "conversation-folder", "name": "Conversation", "mode": "conversation" }),
        )
        .expect("folder should be created");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "game-chat",
                "title": "Game Chat",
                "mode": "fanfic"
            }),
        )
        .expect("chat should be created");

        let error = storage_update_inner(
            &state,
            "chats".to_string(),
            "game-chat".to_string(),
            json!({ "folderId": "conversation-folder" }),
        )
        .expect_err("folder-only patch should use persisted chat mode");
        assert_eq!(error.code, "invalid_input");
    }

    #[test]
    fn moving_chat_accepts_compatible_folder() {
        let state = test_state("chat-folder-move-compatible");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "fanfic-folder", "name": "Fanfic", "mode": "fanfic" }),
        )
        .expect("folder should be created");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "game-chat",
                "title": "Game Chat",
                "mode": "fanfic"
            }),
        )
        .expect("chat should be created");

        let updated = storage_update_inner(
            &state,
            "chats".to_string(),
            "game-chat".to_string(),
            json!({ "folderId": "fanfic-folder" }),
        )
        .expect("compatible folder assignment should succeed");
        assert_eq!(updated["folderId"], "fanfic-folder");
    }

    #[test]
    fn chats_cannot_be_created_or_switched_into_removed_game_mode() {
        let state = test_state("chat-removed-game-mode");
        let error = storage_create_inner(
            &state,
            "chats".to_string(),
            json!({ "name": "Old tab", "mode": "game", "characterIds": [] }),
        )
        .expect_err("new Game chats should be rejected");
        assert_eq!(error.code, "invalid_input");

        let chat = storage_create_inner(
            &state,
            "chats".to_string(),
            json!({ "name": "Scene", "mode": "roleplay", "characterIds": [] }),
        )
        .expect("roleplay chat should be created");
        let id = chat["id"].as_str().expect("chat id").to_string();
        let error = storage_update_inner(
            &state,
            "chats".to_string(),
            id.clone(),
            json!({ "mode": "game" }),
        )
        .expect_err("switching a chat to Game mode should be rejected");
        assert_eq!(error.code, "invalid_input");
        assert_eq!(
            state.storage.get("chats", &id).unwrap().unwrap()["mode"],
            "roleplay"
        );
    }

    #[test]
    fn updating_chat_mode_and_folder_validates_post_patch_pair() {
        let state = test_state("chat-folder-mode-folder-patch");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "fanfic-folder", "name": "Fanfic", "mode": "fanfic" }),
        )
        .expect("game folder should be created");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-compatible",
                "title": "Compatible",
                "mode": "conversation"
            }),
        )
        .expect("compatible chat should be created");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-incompatible",
                "title": "Incompatible",
                "mode": "conversation"
            }),
        )
        .expect("incompatible chat should be created");

        let compatible = storage_update_inner(
            &state,
            "chats".to_string(),
            "chat-compatible".to_string(),
            json!({ "mode": "fanfic", "folderId": "fanfic-folder" }),
        )
        .expect("post-patch mode and folder should be compatible");
        assert_eq!(compatible["mode"], "fanfic");
        assert_eq!(compatible["folderId"], "fanfic-folder");

        let incompatible = storage_update_inner(
            &state,
            "chats".to_string(),
            "chat-incompatible".to_string(),
            json!({ "mode": "roleplay", "folderId": "fanfic-folder" }),
        )
        .expect_err("post-patch mode and folder mismatch should reject");
        assert_eq!(incompatible.code, "invalid_input");
    }

    #[test]
    fn changing_chat_mode_rejects_existing_incompatible_folder() {
        let state = test_state("chat-folder-mode-change-filed");
        storage_create_inner(
            &state,
            "chat-folders".to_string(),
            json!({ "id": "conversation-folder", "name": "Conversation", "mode": "conversation" }),
        )
        .expect("folder should be created");
        storage_create_inner(
            &state,
            "chats".to_string(),
            json!({
                "id": "chat-a",
                "title": "Chat A",
                "mode": "conversation",
                "folderId": "conversation-folder"
            }),
        )
        .expect("chat should be created");

        let error = storage_update_inner(
            &state,
            "chats".to_string(),
            "chat-a".to_string(),
            json!({ "mode": "fanfic" }),
        )
        .expect_err("mode-only patch should validate existing folder");
        assert_eq!(error.code, "invalid_input");
    }

    #[test]
    fn library_folders_validate_scope_and_delete_unfiles_items() {
        let state = test_state("library-folder-scope-delete");
        storage_create_inner(
            &state,
            "lorebook-library-folders".to_string(),
            json!({ "id": "lorebook-folder", "name": "Lorebooks" }),
        )
        .expect("lorebook library folder should be created");
        storage_create_inner(
            &state,
            "preset-folders".to_string(),
            json!({ "id": "preset-folder", "name": "Presets" }),
        )
        .expect("preset folder should be created");
        storage_create_inner(
            &state,
            "lorebooks".to_string(),
            json!({ "id": "book-1", "name": "Book", "folderId": "lorebook-folder" }),
        )
        .expect("lorebook should accept a lorebook library folder");
        storage_create_inner(
            &state,
            "prompts".to_string(),
            json!({ "id": "preset-1", "name": "Preset", "folderId": "preset-folder" }),
        )
        .expect("prompt preset should accept a preset folder");

        let lorebook_error = storage_update_inner(
            &state,
            "lorebooks".to_string(),
            "book-1".to_string(),
            json!({ "folderId": "preset-folder" }),
        )
        .expect_err("lorebooks must not use preset folders");
        assert_eq!(lorebook_error.code, "invalid_input");

        let preset_error = storage_update_inner(
            &state,
            "prompts".to_string(),
            "preset-1".to_string(),
            json!({ "folderId": "lorebook-folder" }),
        )
        .expect_err("presets must not use lorebook folders");
        assert_eq!(preset_error.code, "invalid_input");

        delete_entity(&state, "lorebook-library-folders", "lorebook-folder", false)
            .expect("deleting lorebook library folder should succeed");
        let book = state
            .storage
            .get("lorebooks", "book-1")
            .expect("lorebook should read")
            .expect("lorebook should still exist");
        assert_eq!(book.get("folderId"), Some(&Value::Null));

        delete_entity(&state, "preset-folders", "preset-folder", false)
            .expect("deleting preset folder should succeed");
        let preset = state
            .storage
            .get("prompts", "preset-1")
            .expect("preset should read")
            .expect("preset should still exist");
        assert_eq!(preset.get("folderId"), Some(&Value::Null));
    }

    #[test]
    fn reordering_connection_folders_requires_each_folder_once() {
        let state = test_state("connection-folder-reorder-validate");
        storage_create_inner(
            &state,
            "connection-folders".to_string(),
            json!({ "id": "folder-a", "name": "Folder A" }),
        )
        .expect("first folder should be created");
        storage_create_inner(
            &state,
            "connection-folders".to_string(),
            json!({ "id": "folder-b", "name": "Folder B" }),
        )
        .expect("second folder should be created");

        let duplicate_error = connection_folder_reorder_inner(
            &state,
            vec!["folder-a".to_string(), "folder-a".to_string()],
        )
        .expect_err("duplicate folder ids should reject the reorder");
        assert_eq!(duplicate_error.code, "invalid_input");

        let missing_error = connection_folder_reorder_inner(&state, vec!["folder-a".to_string()])
            .expect_err("omitted folders should reject the reorder");
        assert_eq!(missing_error.code, "invalid_input");

        let folder_b = state
            .storage
            .get("connection-folders", "folder-b")
            .expect("folder should read")
            .expect("folder should exist");
        assert_eq!(folder_b["sortOrder"], 0);
        assert_eq!(folder_b["order"], 0);
    }

    #[test]
    fn delete_chat_memory_policy_defaults_to_keep_and_honors_explicit_delete() {
        let state = test_state("delete-chat-memory-policy");
        for chat_id in ["chat-keep", "chat-delete"] {
            state
                .storage
                .create(
                    "chats",
                    json!({ "id": chat_id, "name": chat_id, "metadata": {} }),
                )
                .unwrap();
            canonical_memory::create_memory(
                &state,
                json!({
                    "id": format!("memory-{chat_id}"),
                    "kind": "fact",
                    "status": "active",
                    "scope": { "kind": "character", "id": "character-1" },
                    "content": format!("A fact learned in {chat_id}."),
                    "confidence": 0.9,
                    "provenance": { "sourceChatId": chat_id, "messageIds": ["message-1"] }
                }),
            )
            .unwrap();
        }

        delete_entity(&state, "chats", "chat-keep", false).unwrap();
        assert!(canonical_memory::get_memory(&state, "memory-chat-keep").is_ok());

        let result =
            delete_entity_with_options(&state, "chats", "chat-delete", false, true).unwrap();
        assert!(canonical_memory::get_memory(&state, "memory-chat-delete").is_err());
        assert_eq!(result["memoryCleanup"]["requested"], true);
        assert_eq!(result["memoryCleanup"]["completed"], true);
        assert_eq!(result["memoryCleanup"]["deleted"], 1);
    }
}
