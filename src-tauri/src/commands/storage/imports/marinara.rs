use super::*;
use std::collections::HashMap;

#[path = "marinara_assets.rs"]
mod marinara_assets;
#[path = "marinara_chat_bulk.rs"]
mod marinara_chat_bulk;
#[path = "marinara_helpers.rs"]
mod marinara_helpers;
#[path = "marinara_memories.rs"]
mod marinara_memories;
#[path = "marinara_rollback.rs"]
mod marinara_rollback;

pub(super) use marinara_assets::restore_sprites;
pub(super) use marinara_rollback::rollback_managed_child_dir;

use marinara_assets::{restore_character_gallery, restore_persona_sprites};
use marinara_chat_bulk::import_marinara_chat_bulk;
use marinara_helpers::{
    apply_import_timestamps, array_from_envelope, data_image_string, data_string_name,
    hydrate_metadata_timestamps, inherit_wrapper_timestamps, remap_imported_child_order,
    remove_fields,
};
use marinara_memories::portable_character_memory_bodies;
use marinara_rollback::{
    append_marinara_rollback_errors, prepare_parented_records, rollback_created_records_collect,
    rollback_records_by_field_collect,
};

const PROFILE_IMPORT_GUIDANCE: &str =
    "Profile exports must be imported using Import Profile in Settings.";
const MAX_PACKAGE_ENTRIES: usize = 8;
const MAX_PACKAGE_DATA_JSON_BYTES: usize = 5 * 1024 * 1024;
const MAX_PACKAGE_AVATAR_BYTES: usize = 20 * 1024 * 1024;

const LOREBOOK_ARRAY_FIELDS: &[&str] = &["tags", "characterIds", "personaIds"];
const LOREBOOK_BOOL_FIELDS: &[&str] = &[
    "isGlobal",
    "enabled",
    "recursiveScanning",
    "excludeFromVectorization",
];
const LOREBOOK_ENTRY_ARRAY_FIELDS: &[&str] = &[
    "keys",
    "secondaryKeys",
    "characterFilterIds",
    "characterTagFilters",
    "generationTriggerFilters",
    "additionalMatchingSources",
    "activationConditions",
];
const LOREBOOK_ENTRY_BOOL_FIELDS: &[&str] = &[
    "enabled",
    "constant",
    "selective",
    "matchWholeWords",
    "caseSensitive",
    "useRegex",
    "preventRecursion",
    "excludeRecursion",
    "delayUntilRecursion",
    "groupOverride",
    "useGroupScoring",
    "locked",
    "excludeFromVectorization",
];

struct NativeCharacterAssets<'a> {
    avatar_payload: Option<&'a Value>,
    sprites: &'a [Value],
    gallery: &'a [Value],
    raw_memories: Option<&'a Value>,
    fallback_name: Option<&'a str>,
}

fn find_package_avatar_entry(entry_names: &[String]) -> Option<String> {
    ["png", "webp", "jpg", "jpeg", "gif", "avif"]
        .into_iter()
        .find_map(|ext| zip_entry_name_case_insensitive(entry_names, &format!("avatar.{ext}")))
}

fn body_timestamp_overrides(body: &Value) -> Option<(String, String)> {
    let raw = body
        .get("timestampOverrides")
        .or_else(|| body.get("__timestampOverrides"))
        .or_else(|| {
            body.get("fields").and_then(|fields| {
                fields
                    .get("timestampOverrides")
                    .or_else(|| fields.get("__timestampOverrides"))
            })
        });
    timestamp_overrides_from_value(raw)
}

pub(super) fn import_marinara_file(state: &AppState, body: Value) -> AppResult<Value> {
    let (_filename, _content_type, bytes) = decode_uploaded_file(&body)?;

    if let Ok(text) = std::str::from_utf8(&bytes) {
        if let Ok(parsed) = parse_json_text(text) {
            if parsed.get("format").and_then(Value::as_str) == Some("marinara-chat-bulk") {
                return import_marinara_chat_bulk(state, parsed);
            }
        }
    }

    if bytes.len() < 2 || &bytes[..2] != b"PK" {
        return Err(AppError::invalid_input(
            "Invalid Marinara package: missing zip signature",
        ));
    }

    let entry_names = read_zip_entry_names(&bytes)?;
    if zip_entry_name_case_insensitive(&entry_names, "marinara-profile.json").is_some() {
        return Err(AppError::invalid_input(PROFILE_IMPORT_GUIDANCE));
    }
    if entry_names.len() > MAX_PACKAGE_ENTRIES {
        return Err(AppError::invalid_input(format!(
            "Marinara package has too many entries ({}; limit is {MAX_PACKAGE_ENTRIES})",
            entry_names.len()
        )));
    }

    let data_entry = zip_entry_name_case_insensitive(&entry_names, "data.json")
        .ok_or_else(|| AppError::invalid_input("Marinara package is missing data.json"))?;
    let data_bytes =
        read_zip_entry_with_limit(&bytes, &data_entry, MAX_PACKAGE_DATA_JSON_BYTES)?
            .ok_or_else(|| AppError::invalid_input("Marinara package is missing data.json"))?;
    let mut envelope = parse_object(&data_bytes)?;

    if let Some(avatar_entry) = find_package_avatar_entry(&entry_names) {
        if let Some(avatar_bytes) =
            read_zip_entry_with_limit(&bytes, &avatar_entry, MAX_PACKAGE_AVATAR_BYTES)?
        {
            let mime = image_mime_from_path(&avatar_entry);
            let encoded = general_purpose::STANDARD.encode(&avatar_bytes);
            if let Some(data_obj) = envelope.get_mut("data").and_then(Value::as_object_mut) {
                data_obj.insert(
                    "avatar".to_string(),
                    Value::String(format!("data:{mime};base64,{encoded}")),
                );
            }
        }
    }

    if let Some((created_at, updated_at)) = body_timestamp_overrides(&body) {
        if let Some(data_obj) = envelope.get_mut("data").and_then(Value::as_object_mut) {
            let metadata = data_obj
                .entry("metadata".to_string())
                .or_insert_with(|| json!({}));
            if !metadata.is_object() {
                *metadata = json!({});
            }
            if let Some(meta_obj) = metadata.as_object_mut() {
                meta_obj.insert(
                    "timestamps".to_string(),
                    json!({ "createdAt": created_at, "updatedAt": updated_at }),
                );
            }
        }
    }

    import_marinara_envelope(state, envelope)
}

pub(super) fn import_marinara_envelope(state: &AppState, envelope: Value) -> AppResult<Value> {
    if !envelope.is_object() {
        return Err(AppError::invalid_input(
            "Marinara export envelope must be a JSON object",
        ));
    }
    if envelope.get("version").and_then(Value::as_i64) != Some(1) {
        return Err(AppError::invalid_input(
            "Unsupported Marinara export version",
        ));
    }
    let import_type = envelope
        .get("type")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    if import_type == "marinara_profile" {
        return Err(AppError::invalid_input(PROFILE_IMPORT_GUIDANCE));
    }

    let mut data = envelope
        .get("data")
        .cloned()
        .ok_or_else(|| AppError::invalid_input("Marinara export is missing data"))?;
    hydrate_metadata_timestamps(&mut data);
    let data_snapshot = data.clone();
    apply_import_timestamps(&mut data, &envelope, &data_snapshot);

    match import_type {
        "marinara_character" => import_marinara_character(state, &envelope, data),
        "marinara_persona" => import_marinara_persona(state, &envelope, data),
        "marinara_lorebook" => import_marinara_lorebook(state, &envelope, data),
        "marinara_preset" => import_marinara_preset(state, &envelope, data),
        _ => Err(AppError::invalid_input(format!(
            "Unknown Marinara import type: {import_type}"
        ))),
    }
}

fn persist_native_character_with_assets(
    state: &AppState,
    mut character_record: Map<String, Value>,
    assets: NativeCharacterAssets<'_>,
) -> AppResult<Value> {
    let character_id = new_id();
    let memory_bodies = portable_character_memory_bodies(&character_id, assets.raw_memories)?;

    let mut avatar_file_path: Option<String> = None;
    let mut created_character_id: Option<String> = None;
    let mut created_memory_ids: Vec<String> = Vec::new();
    let mut restored_sprites_dir = false;
    let mut restored_gallery = false;

    let result = (|| -> AppResult<Value> {
        if let Some(payload) = assets.avatar_payload {
            if let Some(avatar_ref) =
                imported_avatar_reference(state, payload, assets.fallback_name, None)?
            {
                avatar_file_path = Some(avatar_ref.absolute_path.clone());
                character_record.remove("avatar");
                character_record.insert("avatarPath".to_string(), json!(avatar_ref.asset_url));
                character_record.insert(
                    "avatarFilePath".to_string(),
                    json!(avatar_ref.absolute_path),
                );
                character_record.insert("avatarFilename".to_string(), json!(avatar_ref.filename));
            }
        }

        character_record.insert("id".to_string(), Value::String(character_id.clone()));
        let mut character = state.storage.create(
            "characters",
            with_entity_defaults("characters", Value::Object(character_record))?,
        )?;
        let saved_id = created_record_id(&character, "character")?;
        created_character_id = Some(saved_id.clone());

        let mut banner_gallery_id: Option<String> = None;
        let mut banner_gallery_file: Option<String> = None;
        let _ = materialize_imported_public_profile_banner(
            state,
            &saved_id,
            &mut character,
            &mut banner_gallery_id,
            &mut banner_gallery_file,
        )?;
        restored_gallery |= banner_gallery_id.is_some();

        let sprites_imported = restore_sprites(state, &saved_id, assets.sprites)?;
        restored_sprites_dir |= sprites_imported > 0;

        let gallery_imported = restore_character_gallery(state, &saved_id, assets.gallery)?;
        restored_gallery |= gallery_imported > 0;

        for memory_body in memory_bodies {
            let created_memory = canonical_memory::create_memory(state, memory_body)?;
            if let Some(memory_id) = created_memory.get("id").and_then(Value::as_str) {
                created_memory_ids.push(memory_id.to_string());
            }
        }

        flush_import_writes(state)?;
        Ok(json!({
            "success": true,
            "type": "marinara_character",
            "id": saved_id,
            "characterId": saved_id,
            "spritesImported": sprites_imported,
            "galleryImported": gallery_imported,
            "memoriesImported": created_memory_ids.len(),
            "character": character,
        }))
    })();

    result.map_err(|error| {
        let mut rollback_errors = Vec::new();
        for memory_id in created_memory_ids.iter().rev() {
            if let Err(rollback_error) = canonical_memory::purge_memory(state, memory_id) {
                rollback_errors.push(format!("canonical-memory {memory_id}: {rollback_error}"));
            }
        }
        if restored_gallery {
            if let Some(id) = created_character_id.as_deref() {
                rollback_records_by_field_collect(
                    state,
                    "character-gallery",
                    "characterId",
                    id,
                    &mut rollback_errors,
                );
            }
        }
        if restored_sprites_dir {
            if let Some(id) = created_character_id.as_deref() {
                rollback_managed_child_dir(state, "sprites", id, &mut rollback_errors);
            }
        }
        if let Some(id) = created_character_id.as_deref() {
            rollback_created_records_collect(
                state,
                "characters",
                &[id.to_string()],
                &mut rollback_errors,
            );
        }
        if let Some(path) = avatar_file_path.as_deref() {
            rollback_managed_file_path(state, "avatars/characters", path, &mut rollback_errors);
        }
        append_marinara_rollback_errors(error, "Marinara character import", rollback_errors)
    })
}

fn import_marinara_character(state: &AppState, envelope: &Value, data: Value) -> AppResult<Value> {
    if data.get("data").is_none() {
        return import_st_character_payload(state, data, None, envelope, None);
    }

    let has_spec = data
        .get("spec")
        .and_then(Value::as_str)
        .is_some_and(|spec| !spec.trim().is_empty());
    let sprites = array_from_envelope(&data, &["sprites"]);
    let gallery = array_from_envelope(&data, &["gallery"]);
    let fallback_name = data_string_name(&data);
    let inline_avatar = data_image_string(data.get("avatar"));
    let avatar_payload = inline_avatar.as_ref().map(|avatar| {
        json!({
            "name": fallback_name.clone().unwrap_or_else(|| "character".to_string()),
            "_avatarDataUrl": avatar,
        })
    });

    let mut record = if has_spec {
        let mut normalized_data = normalize_character_data(&data, "all", Vec::<String>::new());
        strip_stale_embedded_lorebook_pointer(&mut normalized_data);
        let mut map = Map::new();
        map.insert("data".to_string(), normalized_data);
        if let Some(comment) = data
            .pointer("/metadata/comment")
            .or_else(|| data.get("comment"))
            .and_then(Value::as_str)
        {
            map.insert("comment".to_string(), Value::String(comment.to_string()));
        }
        if inline_avatar.is_none() {
            if let Some(plain) = data
                .get("avatar")
                .or_else(|| data.get("avatarPath"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
            {
                map.insert("avatarPath".to_string(), Value::String(plain.to_string()));
            }
        }
        map
    } else {
        let mut inner_data = match data.get("data") {
            Some(Value::String(raw)) => parse_json_text(raw)?,
            Some(value @ Value::Object(_)) => value.clone(),
            _ => {
                return Err(AppError::invalid_input(
                    "Marinara character data must be a JSON object",
                ));
            }
        };
        strip_stale_embedded_lorebook_pointer(&mut inner_data);
        let mut map = ensure_object(data.clone())?;
        remove_fields(
            &mut map,
            &[
                "id",
                "sprites",
                "gallery",
                "memories",
                "avatarFilePath",
                "avatarFilename",
                "avatarUpdatedAt",
            ],
        );
        map.insert("data".to_string(), inner_data);
        if inline_avatar.is_some() {
            remove_fields(&mut map, &["avatar", "avatarPath"]);
        } else if let Some(plain) = data
            .get("avatar")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            map.insert("avatar".to_string(), Value::String(plain.to_string()));
            map.insert("avatarPath".to_string(), Value::String(plain.to_string()));
        }
        map
    };

    let mut record_val = Value::Object(record);
    inherit_wrapper_timestamps(&mut record_val, &data);
    apply_import_timestamps(&mut record_val, envelope, &data);
    record = ensure_object(record_val)?;

    persist_native_character_with_assets(
        state,
        record,
        NativeCharacterAssets {
            avatar_payload: avatar_payload.as_ref(),
            sprites: &sprites,
            gallery: &gallery,
            raw_memories: data.get("memories"),
            fallback_name: fallback_name.as_deref(),
        },
    )
}

fn import_marinara_persona(state: &AppState, envelope: &Value, data: Value) -> AppResult<Value> {
    let sprites = array_from_envelope(&data, &["sprites"]);
    let fallback_name = data_string_name(&data);
    let inline_avatar = data_image_string(data.get("avatar").or_else(|| data.get("avatarPath")));
    let avatar_payload = inline_avatar.as_ref().map(|avatar| {
        json!({
            "name": fallback_name.clone().unwrap_or_else(|| "persona".to_string()),
            "_avatarDataUrl": avatar,
        })
    });

    let mut record = ensure_object(data.clone())?;
    remove_fields(
        &mut record,
        &[
            "id",
            "sprites",
            "metadata",
            "avatarFilePath",
            "avatarFilename",
            "avatarUpdatedAt",
            "isActive",
            "active",
        ],
    );
    if inline_avatar.is_some() {
        remove_fields(&mut record, &["avatar", "avatarPath"]);
    }
    let mut record_val = Value::Object(record);
    inherit_wrapper_timestamps(&mut record_val, &data);
    apply_import_timestamps(&mut record_val, envelope, &data);
    let mut record = ensure_object(record_val)?;

    let mut avatar_file_path: Option<String> = None;
    let mut created_persona_id: Option<String> = None;
    let mut restored_sprites_dir = false;

    let result = (|| -> AppResult<Value> {
        if let Some(payload) = avatar_payload.as_ref() {
            if let Some(avatar_ref) = imported_avatar_reference_in_folder(
                state,
                payload,
                fallback_name.as_deref(),
                None,
                "avatars/personas",
            )? {
                avatar_file_path = Some(avatar_ref.absolute_path.clone());
                record.insert("avatar".to_string(), json!(avatar_ref.asset_url));
                record.insert("avatarPath".to_string(), json!(avatar_ref.asset_url));
                record.insert(
                    "avatarFilePath".to_string(),
                    json!(avatar_ref.absolute_path),
                );
                record.insert("avatarFilename".to_string(), json!(avatar_ref.filename));
            }
        }

        let persona = state.storage.create(
            "personas",
            with_entity_defaults("personas", Value::Object(record))?,
        )?;
        let persona_id = created_record_id(&persona, "persona")?;
        created_persona_id = Some(persona_id.clone());

        let sprites_imported = restore_persona_sprites(state, &persona_id, &sprites)?;
        restored_sprites_dir |= sprites_imported > 0;
        flush_import_writes(state)?;

        Ok(json!({
            "success": true,
            "type": "marinara_persona",
            "id": persona_id,
            "personaId": persona_id,
            "spritesImported": sprites_imported,
            "persona": persona,
        }))
    })();

    result.map_err(|error| {
        let mut rollback_errors = Vec::new();
        if restored_sprites_dir {
            if let Some(id) = created_persona_id.as_deref() {
                rollback_managed_child_dir(state, "sprites/personas", id, &mut rollback_errors);
            }
        }
        if let Some(id) = created_persona_id.as_deref() {
            rollback_created_records_collect(
                state,
                "personas",
                &[id.to_string()],
                &mut rollback_errors,
            );
        }
        if let Some(path) = avatar_file_path.as_deref() {
            rollback_managed_file_path(state, "avatars/personas", path, &mut rollback_errors);
        }
        append_marinara_rollback_errors(error, "Marinara persona import", rollback_errors)
    })
}

fn import_marinara_lorebook(state: &AppState, envelope: &Value, data: Value) -> AppResult<Value> {
    let mut raw_lorebook = data
        .get("lorebook")
        .cloned()
        .unwrap_or_else(|| data.clone());
    normalize_legacy_text_array_fields(&mut raw_lorebook, LOREBOOK_ARRAY_FIELDS);
    normalize_legacy_text_bool_fields(&mut raw_lorebook, LOREBOOK_BOOL_FIELDS);
    let mut lorebook_object = ensure_object(raw_lorebook)?;
    remove_fields(&mut lorebook_object, &["id", "entries", "folders"]);
    let mut lorebook_val = Value::Object(lorebook_object);
    inherit_wrapper_timestamps(&mut lorebook_val, &data);
    apply_import_timestamps(&mut lorebook_val, envelope, &data);
    let lorebook_record = prepare_created_record(with_entity_defaults("lorebooks", lorebook_val)?)?;
    let lorebook_id = created_record_id(&lorebook_record, "lorebook")?;

    let (folder_id_map, folder_records) = prepare_parented_records(
        array_from_envelope(&data, &["folders"]),
        "lorebookId",
        &lorebook_id,
        "parentFolderId",
        "lorebook folder",
    )?;

    let raw_entries = array_from_envelope(&data, &["entries"]);
    let mut entry_records = Vec::with_capacity(raw_entries.len());
    for (index, mut raw_entry) in raw_entries.into_iter().enumerate() {
        let old_folder_id = raw_entry
            .get("folderId")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        normalize_legacy_text_array_fields(&mut raw_entry, LOREBOOK_ENTRY_ARRAY_FIELDS);
        normalize_legacy_text_bool_fields(&mut raw_entry, LOREBOOK_ENTRY_BOOL_FIELDS);
        let mut normalized = normalize_imported_lorebook_entry(&lorebook_id, &raw_entry, index);
        if let Some(object) = normalized.as_object_mut() {
            let mapped = old_folder_id
                .and_then(|id| folder_id_map.get(&id).cloned())
                .map(Value::String)
                .unwrap_or(Value::Null);
            object.insert("folderId".to_string(), mapped);
        }
        entry_records.push(prepare_created_record(with_entity_defaults(
            "lorebook-entries",
            normalized,
        )?)?);
    }

    let folders_imported = folder_records.len();
    let entries_imported = entry_records.len();
    let lorebook_response = lorebook_record.clone();

    state.storage.update_collections_atomically(
        vec!["lorebooks", "lorebook-folders", "lorebook-entries"],
        |collections| {
            collections[0].rows_mut().push(lorebook_record);
            collections[1].rows_mut().extend(folder_records);
            collections[2].rows_mut().extend(entry_records);
            Ok(())
        },
    )?;

    Ok(json!({
        "success": true,
        "type": "marinara_lorebook",
        "id": lorebook_id,
        "lorebookId": lorebook_id,
        "foldersImported": folders_imported,
        "entriesImported": entries_imported,
        "lorebook": lorebook_response,
    }))
}

fn prepare_preset_children(
    collection: &str,
    label: &str,
    items: Vec<Value>,
    preset_id: &str,
    group_id_map: Option<&HashMap<String, String>>,
) -> AppResult<(HashMap<String, String>, Vec<Value>)> {
    let mut id_map = HashMap::new();
    let mut records = Vec::with_capacity(items.len());
    for item in items {
        let old_id = item
            .get("id")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        let old_group_id = item
            .get("groupId")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        let mut obj = ensure_object(item)?;
        obj.remove("id");
        obj.insert("presetId".to_string(), Value::String(preset_id.to_string()));
        if let Some(group_map) = group_id_map {
            let mapped = old_group_id
                .and_then(|id| group_map.get(&id).cloned())
                .map(Value::String)
                .unwrap_or(Value::Null);
            obj.insert("groupId".to_string(), mapped);
        }
        let prepared =
            prepare_created_record(with_entity_defaults(collection, Value::Object(obj))?)?;
        let new_id = created_record_id(&prepared, label)?;
        if let Some(old_id) = old_id {
            id_map.insert(old_id, new_id);
        }
        records.push(prepared);
    }
    Ok((id_map, records))
}

fn import_marinara_preset(state: &AppState, envelope: &Value, data: Value) -> AppResult<Value> {
    let raw_preset = data.get("preset").cloned().unwrap_or_else(|| data.clone());
    let mut preset_object = ensure_object(raw_preset)?;
    remove_fields(
        &mut preset_object,
        &["id", "groups", "sections", "variables", "choiceBlocks"],
    );
    let mut preset_val = Value::Object(preset_object);
    inherit_wrapper_timestamps(&mut preset_val, &data);
    apply_import_timestamps(&mut preset_val, envelope, &data);
    let mut preset_record = prepare_created_record(with_entity_defaults("prompts", preset_val)?)?;
    let preset_id = created_record_id(&preset_record, "prompt preset")?;

    let (group_id_map, group_records) = prepare_parented_records(
        array_from_envelope(&data, &["groups"]),
        "presetId",
        &preset_id,
        "parentGroupId",
        "prompt group",
    )?;
    let (section_id_map, section_records) = prepare_preset_children(
        "prompt-sections",
        "prompt section",
        array_from_envelope(&data, &["sections"]),
        &preset_id,
        Some(&group_id_map),
    )?;
    let (variable_id_map, variable_records) = prepare_preset_children(
        "prompt-variables",
        "prompt variable",
        array_from_envelope(&data, &["choiceBlocks", "variables"]),
        &preset_id,
        None,
    )?;

    if let Some(preset_obj) = preset_record.as_object_mut() {
        for (field, id_map, records) in [
            ("groupOrder", &group_id_map, &group_records),
            ("sectionOrder", &section_id_map, &section_records),
            ("variableOrder", &variable_id_map, &variable_records),
        ] {
            let order = remap_imported_child_order(preset_obj.get(field), id_map, records);
            preset_obj.insert(field.to_string(), json!(order));
        }
    }

    let groups_imported = group_records.len();
    let sections_imported = section_records.len();
    let variables_imported = variable_records.len();
    let persisted = crate::storage_commands::prompts::persist_prepared_prompt_tree(
        state,
        preset_record,
        group_records,
        section_records,
        variable_records,
    )?;

    Ok(json!({
        "success": true,
        "type": "marinara_preset",
        "id": preset_id,
        "presetId": preset_id,
        "groupsImported": groups_imported,
        "sectionsImported": sections_imported,
        "variablesImported": variables_imported,
        "preset": persisted,
    }))
}

#[cfg(test)]
#[path = "marinara_tests.rs"]
mod tests;
