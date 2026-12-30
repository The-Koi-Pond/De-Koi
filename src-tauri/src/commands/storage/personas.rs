use super::media_uploads::{
    managed_record_file_path, persist_image_file_copy, remove_copied_file_path,
};
use super::shared::get_required;
use crate::state::AppState;
use marinara_core::{AppError, AppResult};
use serde_json::{json, Value};

const PERSONA_AVATARS_FOLDER: &str = "avatars/personas";

pub(crate) fn duplicate_persona(state: &AppState, id: &str) -> AppResult<Value> {
    let mut record = get_required(state, "personas", id)?;
    let avatar_path = managed_record_file_path(
        state,
        PERSONA_AVATARS_FOLDER,
        &record,
        "avatarFilePath",
        "avatarFilename",
    )?;
    let copied_avatar = if let Some(source_path) = avatar_path {
        let filename_hint = record
            .get("avatarFilename")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or(id);
        Some(persist_image_file_copy(
            state,
            PERSONA_AVATARS_FOLDER,
            filename_hint,
            &source_path,
        )?)
    } else {
        None
    };

    let copied_file_path = copied_avatar
        .as_ref()
        .map(|stored| stored.absolute_path.clone());

    let object = record
        .as_object_mut()
        .ok_or_else(|| AppError::invalid_input("Record is not an object"))?;

    if let Some(stored) = copied_avatar {
        if object.contains_key("avatar") {
            object.insert(
                "avatar".to_string(),
                Value::String(stored.asset_url.clone()),
            );
        }
        object.insert("avatarPath".to_string(), Value::String(stored.asset_url));
        object.insert(
            "avatarFilePath".to_string(),
            Value::String(stored.absolute_path),
        );
        object.insert("avatarFilename".to_string(), Value::String(stored.filename));
    } else if object
        .get("avatarFilePath")
        .is_some_and(|value| !value.is_null())
        || object
            .get("avatarFilename")
            .is_some_and(|value| !value.is_null())
    {
        object.insert("avatarFilePath".to_string(), Value::Null);
        object.insert("avatarFilename".to_string(), Value::Null);
    }

    object.remove("id");
    if let Some(name) = object
        .get("name")
        .and_then(Value::as_str)
        .map(str::to_string)
    {
        object.insert("name".to_string(), Value::String(format!("{name} Copy")));
    }
    object.insert("isActive".to_string(), Value::Bool(false));
    object.insert("active".to_string(), Value::Bool(false));

    let created = state.storage.create("personas", record);
    if created.is_err() {
        remove_copied_file_path(
            copied_file_path.as_deref(),
            "rolled-back duplicated persona avatar",
        );
    }
    created
}

pub(crate) fn activate_persona(state: &AppState, id: &str) -> AppResult<Value> {
    let _ = get_required(state, "personas", id)?;
    for persona in state.storage.list("personas")? {
        let Some(persona_id) = persona.get("id").and_then(Value::as_str) else {
            continue;
        };
        let active = persona_id == id;
        let is_active = boolish_flag(persona.get("isActive"));
        let active_alias = boolish_flag(persona.get("active"));
        let has_legacy_active_flag = persona
            .get("isActive")
            .is_some_and(|value| !value.is_boolean())
            || persona
                .get("active")
                .is_some_and(|value| !value.is_boolean());
        if is_active != active || active_alias != active || has_legacy_active_flag {
            state.storage.patch(
                "personas",
                persona_id,
                json!({
                    "isActive": active,
                    "active": active,
                }),
            )?;
        }
    }
    get_required(state, "personas", id)
}

fn boolish_flag(value: Option<&Value>) -> bool {
    match value {
        Some(Value::Bool(flag)) => *flag,
        Some(Value::String(raw)) => matches!(
            raw.trim().to_ascii_lowercase().as_str(),
            "true" | "1" | "yes" | "on"
        ),
        Some(Value::Number(number)) => number
            .as_f64()
            .is_some_and(|value| !value.is_nan() && value != 0.0),
        _ => false,
    }
}
