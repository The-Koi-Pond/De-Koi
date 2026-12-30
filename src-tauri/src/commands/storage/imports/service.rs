use super::super::shared::*;
use super::super::*;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

#[path = "access.rs"]
mod access;
#[path = "bulk_imports.rs"]
mod bulk_imports;
#[path = "character_assets.rs"]
mod character_assets;
#[path = "lorebook_normalization.rs"]
mod lorebook_normalization;
#[path = "lorebook_persistence.rs"]
mod lorebook_persistence;
#[path = "lorebook_signals.rs"]
mod lorebook_signals;
#[path = "marinara.rs"]
mod marinara;
#[path = "normalization.rs"]
mod normalization;
#[path = "payloads.rs"]
mod payloads;
#[path = "rollback.rs"]
mod rollback;
#[path = "st_preset.rs"]
mod st_preset;
#[path = "timestamps.rs"]
mod timestamps;

pub(crate) use lorebook_normalization::lorebook_entries;
pub(crate) use lorebook_persistence::{create_lorebook_records, replace_lorebook_records};

use access::*;
use character_assets::*;
#[cfg(test)]
use lorebook_normalization::normalize_lorebook_entry;
use lorebook_normalization::{
    lorebook_entry_count, normalize_imported_lorebook_entry, normalize_lorebook,
};
use marinara::{
    import_marinara_envelope, import_marinara_file, restore_sprites, rollback_managed_child_dir,
};
use normalization::*;
use payloads::*;
use rollback::*;
use st_preset::import_st_preset_payload;
use timestamps::{apply_timestamp_overrides, timestamp_overrides_from_value};

const MAX_CHARACTER_IMPORT_UPLOAD_BYTES: usize = 75 * 1024 * 1024;
const CHARACTER_IMPORT_TOO_LARGE_MESSAGE: &str = "Character imports must be 75 MB or smaller";

fn option_field<'a>(options: &'a Value, payload: &'a Value, key: &str) -> Option<&'a Value> {
    options
        .get(key)
        .or_else(|| options.get("fields").and_then(|fields| fields.get(key)))
        .or_else(|| payload.get(key))
}

fn should_import_embedded_lorebook(options: &Value, payload: &Value) -> bool {
    match option_field(options, payload, "importEmbeddedLorebook") {
        Some(Value::Bool(flag)) => *flag,
        Some(Value::String(text)) => !text.trim().eq_ignore_ascii_case("false"),
        _ => true,
    }
}

fn existing_character_tags(state: &AppState) -> AppResult<HashSet<String>> {
    let mut tags = HashSet::new();
    for character in state.storage.list("characters")? {
        if let Some(items) = character.pointer("/data/tags").and_then(Value::as_array) {
            for tag in items.iter().filter_map(Value::as_str).map(str::trim) {
                if !tag.is_empty() {
                    tags.insert(tag.to_ascii_lowercase());
                }
            }
        }
    }
    Ok(tags)
}

pub(super) fn create_lorebook_from_payload(
    state: &AppState,
    payload: &Value,
    fallback_name: &str,
    character_id: Option<&str>,
) -> AppResult<Value> {
    let (mut lorebook, entries) = normalize_lorebook(payload, fallback_name, character_id);
    if let (Some(char_id), Some(object)) = (character_id, lorebook.as_object_mut()) {
        object.insert("characterId".to_string(), json!(char_id));
        object.insert("sourceCharacterId".to_string(), json!(char_id));
    }
    apply_timestamp_overrides(&mut lorebook, payload, payload);
    let (record, entries_imported) = create_lorebook_records(state, lorebook, &entries)?;
    let lorebook_id = created_record_id(&record, "lorebook")?;
    Ok(json!({
        "success": true,
        "id": lorebook_id,
        "lorebookId": lorebook_id,
        "entriesImported": entries_imported,
        "lorebook": record,
    }))
}

fn patch_character_embedded_lorebook_pointer(
    state: &AppState,
    character_id: &str,
    character: &Value,
    lorebook_id: &str,
    entries_imported: u64,
) -> AppResult<Value> {
    let mut data = character.get("data").cloned().unwrap_or_else(|| json!({}));
    if let Some(meta) = data
        .as_object_mut()
        .and_then(|obj| {
            obj.entry("extensions")
                .or_insert_with(|| json!({}))
                .as_object_mut()
        })
        .and_then(|ext| {
            ext.entry("importMetadata")
                .or_insert_with(|| json!({}))
                .as_object_mut()
        })
    {
        meta.insert(
            "embeddedLorebook".to_string(),
            json!({
                "hasEmbeddedLorebook": true,
                "lorebookId": lorebook_id,
                "entries": entries_imported,
                "entriesImported": entries_imported,
            }),
        );
    }
    state
        .storage
        .patch("characters", character_id, json!({ "data": data }))
}

pub(super) fn import_st_character_payload(
    state: &AppState,
    mut payload: Value,
    filename: Option<String>,
    options: &Value,
    trusted_avatar_source: Option<&Path>,
) -> AppResult<Value> {
    if let Some(object) = payload.as_object_mut() {
        object.remove("_avatarSourcePath");
        object.remove("_avatarFileCopySourcePath");
    }

    let tag_mode = option_field(options, &payload, "tagImportMode")
        .and_then(Value::as_str)
        .unwrap_or("all");
    let existing_tags = if tag_mode == "existing" {
        existing_character_tags(state)?
    } else {
        HashSet::new()
    };

    let mut normalized_data = normalize_character_data(&payload, tag_mode, &existing_tags);
    strip_stale_embedded_lorebook_pointer(&mut normalized_data);
    let character_name = normalized_data
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Imported Character")
        .to_string();
    let charx_sprites = payload
        .get(CHARX_SPRITES_FIELD)
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let embedded = embedded_lorebook(&payload);
    let import_embedded = should_import_embedded_lorebook(options, &payload);

    let mut avatar_file_path: Option<String> = None;
    let mut created_character_id: Option<String> = None;
    let mut created_banner_gallery_id: Option<String> = None;
    let mut banner_gallery_file_path: Option<String> = None;
    let mut restored_sprites = false;
    let mut created_lorebook_id: Option<String> = None;

    let result = (|| -> AppResult<Value> {
        let mut character_input = Map::from_iter([("data".to_string(), normalized_data)]);
        if let Some(avatar_ref) =
            imported_avatar_reference(state, &payload, filename.as_deref(), trusted_avatar_source)?
        {
            avatar_file_path = Some(avatar_ref.absolute_path.clone());
            character_input.insert("avatarPath".to_string(), json!(avatar_ref.asset_url));
            character_input.insert(
                "avatarFilePath".to_string(),
                json!(avatar_ref.absolute_path),
            );
            character_input.insert("avatarFilename".to_string(), json!(avatar_ref.filename));
        } else {
            character_input.insert("avatarPath".to_string(), Value::Null);
        }
        let mut character_val = Value::Object(character_input);
        apply_timestamp_overrides(&mut character_val, options, &payload);

        let mut character = state.storage.create(
            "characters",
            with_entity_defaults("characters", character_val)?,
        )?;
        let character_id = created_record_id(&character, "character")?;
        created_character_id = Some(character_id.clone());

        let _ = materialize_imported_public_profile_banner(
            state,
            &character_id,
            &mut character,
            &mut created_banner_gallery_id,
            &mut banner_gallery_file_path,
        )?;
        let sprites_imported = restore_sprites(state, &character_id, &charx_sprites)?;
        restored_sprites = sprites_imported > 0;

        let mut imported_lorebook = Value::Null;
        if import_embedded {
            if let Some(book) = embedded.as_ref() {
                let book_result = create_lorebook_from_payload(
                    state,
                    book,
                    &format!("{character_name} Lorebook"),
                    Some(&character_id),
                )?;
                let lorebook_id = created_record_id(
                    &json!({ "id": book_result.get("lorebookId") }),
                    "embedded lorebook",
                )?;
                let entries_imported = book_result
                    .get("entriesImported")
                    .and_then(Value::as_u64)
                    .unwrap_or(0);
                created_lorebook_id = Some(lorebook_id.clone());
                imported_lorebook = book_result.get("lorebook").cloned().unwrap_or(Value::Null);
                character = patch_character_embedded_lorebook_pointer(
                    state,
                    &character_id,
                    &character,
                    &lorebook_id,
                    entries_imported,
                )?;
            }
        }

        flush_import_writes(state)?;
        Ok(json!({
            "success": true,
            "id": character_id,
            "characterId": character_id,
            "name": character_name,
            "spritesImported": sprites_imported,
            "lorebookId": created_lorebook_id,
            "lorebook": imported_lorebook,
            "character": character,
        }))
    })();

    result.map_err(|error| {
        let mut errs = Vec::new();
        if let Some(id) = created_lorebook_id.as_deref() {
            rollback_lorebook_tree(state, id, &mut errs);
        }
        if let Some(id) = created_banner_gallery_id.as_deref() {
            rollback_created_records(state, "character-gallery", &[id.to_string()], &mut errs);
        }
        if let Some(path) = banner_gallery_file_path.as_deref() {
            rollback_managed_file_path(state, "gallery", path, &mut errs);
        }
        if let Some(id) = created_character_id.as_deref() {
            if restored_sprites {
                rollback_managed_child_dir(state, "sprites", id, &mut errs);
            }
            rollback_created_records(state, "characters", &[id.to_string()], &mut errs);
        }
        if let Some(path) = avatar_file_path.as_deref() {
            rollback_managed_file_path(state, "avatars/characters", path, &mut errs);
        }
        append_rollback_errors(error, "character import", errs)
    })
}

fn uploaded_character_files(body: &Value) -> AppResult<Vec<UploadedFile>> {
    let field = if body.get("files").is_some_and(|v| !v.is_null()) {
        "files"
    } else if body.get("file").is_some_and(|v| !v.is_null()) {
        "file"
    } else {
        return Ok(Vec::new());
    };
    decode_uploaded_files_with_limit(
        body,
        field,
        MAX_CHARACTER_IMPORT_UPLOAD_BYTES,
        CHARACTER_IMPORT_TOO_LARGE_MESSAGE,
    )
}

fn file_timestamps_map(body: &Value) -> HashMap<String, Value> {
    let raw = option_field(body, &Value::Null, "fileTimestamps");
    let items = match raw {
        Some(Value::Array(items)) => Some(items.clone()),
        Some(Value::String(text)) => serde_json::from_str::<Value>(text)
            .ok()
            .and_then(|value| value.as_array().cloned()),
        _ => None,
    };
    items
        .into_iter()
        .flatten()
        .filter_map(|item| {
            Some((
                item.get("name")?.as_str()?.to_string(),
                item.get("lastModified")?.clone(),
            ))
        })
        .collect()
}

fn options_for_uploaded_file(body: &Value, file_timestamp: Option<&Value>) -> Value {
    let mut options = body.as_object().cloned().unwrap_or_default();
    options.remove("file");
    options.remove("files");
    if let Some(fields) = body.get("fields").and_then(Value::as_object) {
        for (key, value) in fields {
            options.entry(key.clone()).or_insert_with(|| value.clone());
        }
    }
    if !options.contains_key("timestampOverrides") && !options.contains_key("__timestampOverrides")
    {
        if let Some((created, updated)) = timestamp_overrides_from_value(file_timestamp) {
            options.insert(
                "timestampOverrides".to_string(),
                json!({ "createdAt": created, "updatedAt": updated }),
            );
        }
    }
    Value::Object(options)
}

pub(crate) fn import_st_character(state: &AppState, mut body: Value) -> AppResult<Value> {
    if let Some(file) = body.get("file").filter(|file| !file.is_null()) {
        let uploaded = decode_uploaded_file_value_with_limit(
            file,
            MAX_CHARACTER_IMPORT_UPLOAD_BYTES,
            CHARACTER_IMPORT_TOO_LARGE_MESSAGE,
        )?;
        let payload = parse_character_file(&uploaded.name, &uploaded.bytes)?;
        let options = options_for_uploaded_file(&body, file.get("lastModified"));
        return import_st_character_payload(state, payload, Some(uploaded.name), &options, None);
    }

    if let Some(object) = body.as_object_mut() {
        object.remove(CHARX_SPRITES_FIELD);
    }
    let options = body.clone();
    import_st_character_payload(state, body, None, &options, None)
}

fn import_st_character_batch_item(
    state: &AppState,
    body: &Value,
    timestamps: &HashMap<String, Value>,
    uploaded: UploadedFile,
) -> Value {
    let file_options = options_for_uploaded_file(body, timestamps.get(&uploaded.name));
    let outcome = parse_character_file(&uploaded.name, &uploaded.bytes).and_then(|payload| {
        import_st_character_payload(
            state,
            payload,
            Some(uploaded.name.clone()),
            &file_options,
            None,
        )
    });
    match outcome {
        Ok(imported) => json!({
            "filename": uploaded.name,
            "success": true,
            "name": imported.get("name").cloned().unwrap_or(Value::Null),
            "characterId": imported.get("characterId").cloned().unwrap_or(Value::Null),
            "character": imported.get("character").cloned().unwrap_or(Value::Null),
            "lorebookId": imported.get("lorebookId").cloned().unwrap_or(Value::Null),
            "lorebook": imported.get("lorebook").cloned().unwrap_or(Value::Null),
        }),
        Err(error) => json!({
            "filename": uploaded.name,
            "success": false,
            "error": error.message,
        }),
    }
}

pub(crate) fn import_st_character_batch(state: &AppState, body: Value) -> AppResult<Value> {
    let files = uploaded_character_files(&body)?;
    if files.is_empty() {
        return Ok(json!({ "success": false, "error": "No files uploaded", "results": [] }));
    }
    let timestamps = file_timestamps_map(&body);
    let results: Vec<Value> = files
        .into_iter()
        .map(|uploaded| import_st_character_batch_item(state, &body, &timestamps, uploaded))
        .collect();
    let succeeded = results.iter().any(|item| item["success"] == true);
    Ok(json!({ "success": succeeded, "results": results }))
}

pub(crate) fn inspect_st_character_batch(body: Value) -> AppResult<Value> {
    let files = uploaded_character_files(&body)?;
    if files.is_empty() {
        return Ok(json!({ "success": false, "error": "No files uploaded", "results": [] }));
    }

    let results: Vec<Value> = files
        .into_iter()
        .map(
            |uploaded| match parse_character_file(&uploaded.name, &uploaded.bytes) {
                Ok(payload) => {
                    let data = source_character_data(&payload);
                    let parsed = first_string(vec![
                        data.get("name"),
                        payload.get("char_name"),
                        payload.get("name"),
                    ]);
                    let name = if parsed.is_empty() {
                        file_stem(Path::new(&uploaded.name))
                    } else {
                        parsed
                    };
                    let entries = embedded_lorebook(&payload)
                        .as_ref()
                        .map(lorebook_entry_count)
                        .unwrap_or(0);
                    json!({
                        "filename": uploaded.name,
                        "success": true,
                        "name": name,
                        "hasEmbeddedLorebook": entries > 0,
                        "embeddedLorebookEntries": entries,
                    })
                }
                Err(error) => json!({
                    "filename": uploaded.name,
                    "success": false,
                    "hasEmbeddedLorebook": false,
                    "embeddedLorebookEntries": 0,
                    "error": error.message,
                }),
            },
        )
        .collect();
    let succeeded = results.iter().any(|item| item["success"] == true);
    Ok(json!({ "success": succeeded, "results": results }))
}

fn upload_fallback_name(body: &Value) -> Option<String> {
    body.get("file")
        .and_then(|file| file.get("name"))
        .or_else(|| body.get("__filename"))
        .and_then(Value::as_str)
        .map(|name| file_stem(Path::new(name)))
}

pub(crate) fn import_call(state: &AppState, rest: &[&str], body: Value) -> AppResult<Value> {
    match rest {
        ["marinara"] => import_marinara_envelope(state, body),
        ["marinara-file"] => import_marinara_file(state, body),
        ["st-character"] => import_st_character(state, body),
        ["st-character", "batch"] => import_st_character_batch(state, body),
        ["st-character", "inspect"] => inspect_st_character_batch(body),
        ["st-chat"] => bulk_imports::import_st_chat(state, body),
        ["st-chat-into-group"] => bulk_imports::import_st_chat_into_group(state, body),
        ["st-preset"] => {
            let file_name = upload_fallback_name(&body);
            let payload = import_payload(body)?;
            import_st_preset_payload(state, payload, file_name.as_deref())
        }
        ["st-lorebook"] => {
            let fallback_name =
                upload_fallback_name(&body).unwrap_or_else(|| "Imported Lorebook".to_string());
            let payload = import_payload(body)?;
            create_lorebook_from_payload(state, &payload, &fallback_name, None)
        }
        ["list-directory"] => {
            let path = body
                .get("path")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|path| !path.is_empty())
                .map(PathBuf::from)
                .unwrap_or_default();
            directory_listing(path, false)
        }
        ["st-bulk", "scan"] => bulk_imports::scan_st_folder(body),
        ["st-bulk", "run"] => bulk_imports::run_st_bulk_import(state, body),
        _ => Err(AppError::new(
            "route_not_found",
            format!("Unknown import route: /{}", rest.join("/")),
        )),
    }
}

#[cfg(feature = "desktop")]
pub(crate) fn directory_listing_for_picked_path(path: PathBuf) -> AppResult<Value> {
    directory_listing(path, true)
}

#[cfg(feature = "desktop")]
pub(crate) fn import_stream_channel(
    state: &AppState,
    rest: &[&str],
    body: Value,
    on_event: tauri::ipc::Channel<Value>,
) -> AppResult<()> {
    import_stream_callback(state, rest, body, |event| {
        on_event
            .send(event)
            .map_err(|error| AppError::new("stream_error", error.to_string()))
    })
}

pub(crate) fn import_stream_callback(
    state: &AppState,
    rest: &[&str],
    body: Value,
    emit: impl FnMut(Value) -> AppResult<()>,
) -> AppResult<()> {
    match rest {
        ["st-bulk", "run"] | ["st-bulk", "run-stream"] => {
            bulk_imports::run_st_bulk_import_channel(state, body, emit)
        }
        _ => Err(AppError::new(
            "stream_not_supported",
            format!(
                "Streaming is not supported for import route: /{}",
                rest.join("/")
            ),
        )),
    }
}

#[cfg(test)]
#[path = "service_tests.rs"]
mod tests;
