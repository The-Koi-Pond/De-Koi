use crate::state::AppState;
use crate::storage_commands::entity_commands::storage_create_inner;
use crate::storage_commands::media_uploads::{
    decode_image_payload, extension_for_image_mime, extension_from_filename,
    is_inline_image_data_url, persist_image_bytes, remove_copied_file_path, safe_filename,
    unique_file_path,
};
use crate::storage_commands::write_managed_file_atomically;
use marinara_core::{AppError, AppResult};
use serde_json::{Map, Value};
use std::fs;
use std::path::Path;

fn validate_sprite_target_id(target_id: &str) -> AppResult<()> {
    if target_id.trim().is_empty()
        || target_id == "."
        || target_id == ".."
        || target_id.contains('/')
        || target_id.contains('\\')
        || target_id.contains('\0')
    {
        return Err(AppError::invalid_input("Invalid sprite target id"));
    }
    Ok(())
}

fn sprite_filename(sprite: &Value, index: usize, mime: &str) -> String {
    let ext = extension_for_image_mime(mime).unwrap_or("png");
    let raw_name = sprite
        .get("filename")
        .or_else(|| sprite.get("name"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let Some(raw_name) = raw_name else {
        return format!("sprite-{}.{ext}", index + 1);
    };
    let sanitized = safe_filename(raw_name);
    if extension_from_filename(&sanitized).is_some() {
        sanitized
    } else {
        format!("{sanitized}.{ext}")
    }
}

fn restore_sprites_into_dir(sprite_dir: &Path, sprites: &[Value]) -> AppResult<usize> {
    if sprites.is_empty() {
        return Ok(0);
    }

    let mut restored = 0usize;
    let mut dir_created = false;
    for (index, sprite) in sprites.iter().enumerate() {
        let Some(raw_data) = sprite
            .get("data")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| is_inline_image_data_url(value))
        else {
            continue;
        };
        let Ok((mime, bytes)) = decode_image_payload(raw_data, "sprite") else {
            continue;
        };
        if !dir_created {
            fs::create_dir_all(sprite_dir)?;
            dir_created = true;
        }
        let filename = sprite_filename(sprite, index, &mime);
        let target = unique_file_path(&sprite_dir.join(filename))?;
        write_managed_file_atomically(&target, &bytes)?;
        restored += 1;
    }
    Ok(restored)
}

pub(crate) fn restore_sprites(
    state: &AppState,
    target_id: &str,
    sprites: &[Value],
) -> AppResult<usize> {
    validate_sprite_target_id(target_id)?;
    let sprite_dir = state.data_dir.join("sprites").join(target_id);
    restore_sprites_into_dir(&sprite_dir, sprites)
}

pub(super) fn restore_persona_sprites(
    state: &AppState,
    target_id: &str,
    sprites: &[Value],
) -> AppResult<usize> {
    validate_sprite_target_id(target_id)?;
    let sprite_dir = state
        .data_dir
        .join("sprites")
        .join("personas")
        .join(target_id);
    restore_sprites_into_dir(&sprite_dir, sprites)
}

pub(super) fn restore_character_gallery(
    state: &AppState,
    character_id: &str,
    gallery: &[Value],
) -> AppResult<usize> {
    if gallery.is_empty() {
        return Ok(0);
    }

    let mut restored = 0usize;
    for item in gallery {
        let Some(raw_data) = item
            .get("data")
            .or_else(|| item.get("url"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| is_inline_image_data_url(value))
        else {
            continue;
        };
        let Ok((mime, bytes)) = decode_image_payload(raw_data, "gallery image") else {
            continue;
        };
        let filename_hint = item
            .get("filename")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or("gallery-image");
        let stored = persist_image_bytes(state, "gallery", filename_hint, &bytes, &mime)?;

        let mut record = Map::new();
        record.insert(
            "characterId".to_string(),
            Value::String(character_id.to_string()),
        );
        record.insert(
            "filePath".to_string(),
            Value::String(stored.absolute_path.clone()),
        );
        record.insert("filename".to_string(), Value::String(stored.filename));
        record.insert("url".to_string(), Value::String(stored.asset_url));
        for field in ["prompt", "provider", "model", "width", "height"] {
            record.insert(
                field.to_string(),
                item.get(field).cloned().unwrap_or(Value::Null),
            );
        }

        if let Err(error) = storage_create_inner(
            state,
            "character-gallery".to_string(),
            Value::Object(record),
        ) {
            remove_copied_file_path(
                Some(&stored.absolute_path),
                "imported character gallery image",
            );
            return Err(error);
        }
        restored += 1;
    }

    Ok(restored)
}
