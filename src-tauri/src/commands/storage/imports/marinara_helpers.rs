use super::super::timestamps::{apply_timestamp_overrides, timestamp_overrides_from_value};
use crate::storage_commands::media_uploads::is_inline_image_data_url;
use serde_json::{json, Map, Value};
use std::collections::HashMap;

fn trimmed_name_from_object(value: &Value) -> Option<String> {
    value
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(ToOwned::to_owned)
}

pub(super) fn data_string_name(data: &Value) -> Option<String> {
    if let Some(name) = trimmed_name_from_object(data) {
        return Some(name);
    }
    if let Some(inner) = data.get("data") {
        if let Some(name) = trimmed_name_from_object(inner) {
            return Some(name);
        }
        if let Some(name) = inner
            .as_str()
            .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
            .as_ref()
            .and_then(trimmed_name_from_object)
        {
            return Some(name);
        }
    }
    data.as_str()
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
        .as_ref()
        .and_then(trimmed_name_from_object)
}

pub(super) fn data_image_string(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|raw| is_inline_image_data_url(raw))
        .map(ToOwned::to_owned)
}

pub(super) fn remove_fields(object: &mut Map<String, Value>, fields: &[&str]) {
    for field in fields {
        object.remove(*field);
    }
}

pub(super) fn hydrate_metadata_timestamps(data: &mut Value) {
    let Some((created_at, updated_at)) =
        timestamp_overrides_from_value(data.pointer("/metadata/timestamps"))
    else {
        return;
    };
    if let Some(object) = data.as_object_mut() {
        object.insert("createdAt".to_string(), Value::String(created_at));
        object.insert("updatedAt".to_string(), Value::String(updated_at));
    }
}

pub(super) fn inherit_wrapper_timestamps(target: &mut Value, wrapper: &Value) {
    let resolved = timestamp_overrides_from_value(
        wrapper
            .get("timestampOverrides")
            .or_else(|| wrapper.get("__timestampOverrides")),
    )
    .or_else(|| timestamp_overrides_from_value(wrapper.pointer("/metadata/timestamps")))
    .or_else(|| {
        timestamp_overrides_from_value(Some(&json!({
            "createdAt": wrapper.get("createdAt").cloned().unwrap_or(Value::Null),
            "updatedAt": wrapper.get("updatedAt").cloned().unwrap_or(Value::Null),
        })))
    });
    let Some((created_at, updated_at)) = resolved else {
        return;
    };
    if let Some(object) = target.as_object_mut() {
        let missing_created = object
            .get("createdAt")
            .and_then(Value::as_str)
            .is_none_or(|value| value.trim().is_empty());
        let missing_updated = object
            .get("updatedAt")
            .and_then(Value::as_str)
            .is_none_or(|value| value.trim().is_empty());
        if missing_created {
            object.insert("createdAt".to_string(), Value::String(created_at));
        }
        if missing_updated {
            object.insert("updatedAt".to_string(), Value::String(updated_at));
        }
    }
}

pub(super) fn apply_import_timestamps(record: &mut Value, envelope: &Value, payload: &Value) {
    apply_timestamp_overrides(record, envelope, payload);
}

pub(super) fn array_from_envelope(data: &Value, keys: &[&str]) -> Vec<Value> {
    for key in keys {
        if let Some(items) = data.get(*key).and_then(Value::as_array) {
            return items.clone();
        }
    }
    Vec::new()
}

pub(super) fn remap_imported_child_order(
    order: Option<&Value>,
    id_map: &HashMap<String, String>,
    records: &[Value],
) -> Vec<String> {
    let mut ordered = Vec::new();
    if let Some(items) = order.and_then(Value::as_array) {
        for item in items {
            let Some(old_id) = item.as_str() else {
                continue;
            };
            let Some(new_id) = id_map.get(old_id) else {
                continue;
            };
            if !ordered.iter().any(|id| id == new_id) {
                ordered.push(new_id.clone());
            }
        }
    }
    for record in records {
        let Some(new_id) = record.get("id").and_then(Value::as_str) else {
            continue;
        };
        if !ordered.iter().any(|id| id == new_id) {
            ordered.push(new_id.to_string());
        }
    }
    ordered
}
