use super::images::percent_encode_component;
use super::managed_thumbnails::{remove_managed_thumbnail_files, ManagedThumbnailKind};
use super::media_uploads::{
    managed_record_file_path, persist_image_file_copy, persist_image_upload,
    remove_copied_file_path, remove_managed_record_file, safe_filename,
};
use super::*;

pub(crate) const LOREBOOK_IMAGE_PREFIX: &str = "marinara-lorebook-image:";
const LOREBOOK_IMAGES_FOLDER: &str = "lorebooks/images";

pub(crate) struct DuplicatedLorebookImage {
    pub(crate) fields: Option<Value>,
    pub(crate) copied_file: Option<String>,
}

pub(crate) fn update_lorebook_image(
    state: &AppState,
    lorebook_id: &str,
    body: Value,
) -> AppResult<Value> {
    let previous = shared::get_required(state, "lorebooks", lorebook_id)?;
    let stored = persist_image_upload(state, LOREBOOK_IMAGES_FOLDER, lorebook_id, &body, "image")?;
    let image_path = format!(
        "{LOREBOOK_IMAGE_PREFIX}{}",
        percent_encode_component(&stored.filename)
    );
    let updated = match state.storage.patch(
        "lorebooks",
        lorebook_id,
        json!({
            "imagePath": image_path,
            "imageFilePath": stored.absolute_path,
            "imageFilename": stored.filename,
            "imageUpdatedAt": now_iso(),
        }),
    ) {
        Ok(updated) => updated,
        Err(error) => {
            remove_copied_file_path(
                Some(&stored.absolute_path),
                "rolled-back lorebook image upload",
            );
            return Err(error);
        }
    };
    remove_lorebook_image_file(state, &previous);
    Ok(updated)
}

pub(crate) fn remove_lorebook_image_file(state: &AppState, record: &Value) {
    if let Some(filename) = record
        .get("imageFilename")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        remove_managed_thumbnail_files(state, ManagedThumbnailKind::Lorebook, filename);
    }
    remove_managed_record_file(
        state,
        LOREBOOK_IMAGES_FOLDER,
        record,
        "imageFilePath",
        "imageFilename",
    );
}

pub(crate) fn lorebook_image_file_path(
    state: &AppState,
    encoded_filename: &str,
) -> AppResult<Value> {
    let decoded = shared::decode_path(encoded_filename);
    let filename = safe_filename(&decoded);
    let dir = state.data_dir.join(LOREBOOK_IMAGES_FOLDER);
    let path = dir.join(&filename);
    let metadata = fs::symlink_metadata(&path)
        .map_err(|_| AppError::not_found("Lorebook image was not found"))?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(AppError::not_found("Lorebook image was not found"));
    }
    let canonical_dir =
        fs::canonicalize(&dir).map_err(|_| AppError::not_found("Lorebook image was not found"))?;
    let canonical_path =
        fs::canonicalize(&path).map_err(|_| AppError::not_found("Lorebook image was not found"))?;
    if !canonical_path.starts_with(&canonical_dir) {
        return Err(AppError::not_found("Lorebook image was not found"));
    }
    Ok(json!({ "path": path.to_string_lossy() }))
}

pub(crate) fn duplicate_lorebook_image(
    state: &AppState,
    record: &Value,
) -> AppResult<DuplicatedLorebookImage> {
    let source = managed_record_file_path(
        state,
        LOREBOOK_IMAGES_FOLDER,
        record,
        "imageFilePath",
        "imageFilename",
    )?;
    let Some(source) = source else {
        let has_image_fields = ["imagePath", "imageFilePath", "imageFilename"]
            .iter()
            .any(|field| record.get(*field).is_some_and(|value| !value.is_null()));
        if has_image_fields {
            return Ok(DuplicatedLorebookImage {
                fields: Some(json!({
                    "imagePath": Value::Null,
                    "imageFilePath": Value::Null,
                    "imageFilename": Value::Null,
                })),
                copied_file: None,
            });
        }
        return Ok(DuplicatedLorebookImage {
            fields: None,
            copied_file: None,
        });
    };

    let hint = record
        .get("imageFilename")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("lorebook-copy");
    let stored = persist_image_file_copy(state, LOREBOOK_IMAGES_FOLDER, hint, &source)?;
    let image_path = format!(
        "{LOREBOOK_IMAGE_PREFIX}{}",
        percent_encode_component(&stored.filename)
    );
    Ok(DuplicatedLorebookImage {
        fields: Some(json!({
            "imagePath": image_path,
            "imageFilePath": stored.absolute_path,
            "imageFilename": stored.filename,
        })),
        copied_file: Some(stored.absolute_path),
    })
}
