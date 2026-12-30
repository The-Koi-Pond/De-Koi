use super::managed_thumbnails::{remove_managed_thumbnail_files, ManagedThumbnailKind};
use super::media_uploads::{safe_filename, unique_file_path};
use super::*;
use image::ImageFormat;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::Path;

const BACKGROUND_METADATA_COLLECTION: &str = "background-metadata";
const BACKGROUND_URL_PREFIX: &str = "marinara-background:";
const UNSUPPORTED_BACKGROUND_UPLOAD_MESSAGE: &str =
    "Background uploads support PNG, JPEG, GIF, and WebP files";

fn unsupported_background_upload_error() -> AppError {
    AppError::invalid_input(UNSUPPORTED_BACKGROUND_UPLOAD_MESSAGE)
}

fn supported_background_extension(filename: &str) -> Option<&'static str> {
    match Path::new(filename)
        .extension()
        .and_then(|value| value.to_str())?
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => Some("png"),
        "jpg" => Some("jpg"),
        "jpeg" => Some("jpeg"),
        "webp" => Some("webp"),
        "gif" => Some("gif"),
        _ => None,
    }
}

fn canonical_background_extension(ext: &str) -> &str {
    match ext {
        "jpeg" => "jpg",
        other => other,
    }
}

fn supported_background_content_type_extension(content_type: &str) -> Option<&'static str> {
    let base = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    match base.as_str() {
        "image/png" => Some("png"),
        "image/jpeg" | "image/jpg" => Some("jpg"),
        "image/webp" => Some("webp"),
        "image/gif" => Some("gif"),
        _ => None,
    }
}

fn normalize_background_tags(value: Option<&Value>) -> Vec<String> {
    let mut normalized = Vec::new();
    let mut seen = HashSet::new();
    for raw in shared::string_array_from_value(value) {
        let cleaned: String = raw
            .trim()
            .to_ascii_lowercase()
            .chars()
            .filter(|ch| {
                ch.is_ascii_lowercase() || ch.is_ascii_digit() || matches!(ch, ' ' | '_' | '-')
            })
            .collect();
        let cleaned = cleaned.trim().to_string();
        if cleaned.is_empty() || cleaned.len() > 40 {
            continue;
        }
        if seen.insert(cleaned.clone()) {
            normalized.push(cleaned);
        }
    }
    normalized
}

fn load_builtin_meta(dir: &Path) -> HashMap<String, Value> {
    let meta_path = dir.join("meta.json");
    let Ok(raw) = fs::read_to_string(meta_path) else {
        return HashMap::new();
    };
    let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&raw) else {
        return HashMap::new();
    };
    map.into_iter().collect()
}

fn upsert_background_metadata(
    state: &AppState,
    filename: &str,
    original_name: &str,
    tags: &[String],
) -> AppResult<Value> {
    if let Some(existing) =
        shared::find_by_field(state, BACKGROUND_METADATA_COLLECTION, "filename", filename)?
    {
        if let Some(row_id) = existing.get("id").and_then(Value::as_str) {
            return state.storage.patch(
                BACKGROUND_METADATA_COLLECTION,
                row_id,
                json!({
                    "filename": filename,
                    "originalName": original_name,
                    "tags": tags,
                    "source": "user",
                }),
            );
        }
    }
    state.storage.create(
        BACKGROUND_METADATA_COLLECTION,
        json!({
            "filename": filename,
            "originalName": original_name,
            "tags": tags,
            "source": "user",
        }),
    )
}

fn user_background_item_from_list_entry(entry: &Value, metadata: Option<&Value>) -> Option<Value> {
    if entry.get("isDirectory").and_then(Value::as_bool) == Some(true)
        || entry.get("type").and_then(Value::as_str) == Some("folder")
    {
        return None;
    }
    let filename = entry
        .get("path")
        .or_else(|| entry.get("name"))
        .and_then(Value::as_str)?
        .to_string();
    let absolute_path = entry
        .get("absolutePath")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let size = entry.get("size").and_then(Value::as_u64).unwrap_or(0);
    let modified = entry
        .get("modified")
        .cloned()
        .unwrap_or_else(|| Value::String(now_iso()));
    let original_name = metadata
        .and_then(|row| row.get("originalName"))
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(&filename)
        .to_string();
    let tags = metadata
        .map(|row| normalize_background_tags(row.get("tags")))
        .unwrap_or_default();

    Some(json!({
        "id": filename,
        "filename": filename,
        "name": filename,
        "path": filename,
        "absolutePath": absolute_path,
        "url": format!("{BACKGROUND_URL_PREFIX}{filename}"),
        "originalName": original_name,
        "tags": tags,
        "source": "user",
        "type": "file",
        "isDirectory": false,
        "size": size,
        "modified": modified,
    }))
}

fn user_background_item_from_disk(
    state: &AppState,
    filename: &str,
    original_name: &str,
    tags: &[String],
) -> AppResult<Value> {
    let path = state.backgrounds.absolute_path(filename)?;
    let meta = fs::metadata(&path)?;
    let modified = meta
        .modified()
        .ok()
        .map(|time| chrono::DateTime::<chrono::Utc>::from(time).to_rfc3339())
        .unwrap_or_else(now_iso);

    Ok(json!({
        "id": filename,
        "filename": filename,
        "name": filename,
        "path": filename,
        "absolutePath": path.to_string_lossy(),
        "url": format!("{BACKGROUND_URL_PREFIX}{filename}"),
        "originalName": original_name,
        "tags": tags,
        "source": "user",
        "type": "file",
        "isDirectory": false,
        "size": meta.len(),
        "modified": modified,
    }))
}

fn list_backgrounds(state: &AppState) -> AppResult<Value> {
    let metadata_rows = state.storage.list(BACKGROUND_METADATA_COLLECTION)?;
    let mut metadata_by_filename: HashMap<String, Value> = HashMap::new();
    for row in metadata_rows {
        if let Some(filename) = row.get("filename").and_then(Value::as_str) {
            metadata_by_filename.insert(filename.to_string(), row);
        }
    }

    let mut items = Vec::new();
    let mut seen_filenames = HashSet::new();

    for entry in state.backgrounds.list(None)? {
        let Some(filename) = entry
            .get("path")
            .or_else(|| entry.get("name"))
            .and_then(Value::as_str)
        else {
            continue;
        };
        if let Some(item) =
            user_background_item_from_list_entry(&entry, metadata_by_filename.get(filename))
        {
            seen_filenames.insert(filename.to_string());
            items.push(item);
        }
    }

    for default_root in &state.default_data_roots {
        let dir = default_root.join("backgrounds");
        if !dir.is_dir() {
            continue;
        }
        let meta_map = load_builtin_meta(&dir);
        let Ok(read_dir) = fs::read_dir(&dir) else {
            continue;
        };
        let mut entries: Vec<(String, std::path::PathBuf, u64)> = Vec::new();
        for entry in read_dir.flatten() {
            let path = entry.path();
            let Ok(sym_meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if sym_meta.file_type().is_symlink() || !sym_meta.is_file() {
                continue;
            }
            let Some(filename) = path
                .file_name()
                .and_then(|value| value.to_str())
                .map(str::to_string)
            else {
                continue;
            };
            if filename.starts_with('.') || supported_background_extension(&filename).is_none() {
                continue;
            }
            entries.push((filename, path, sym_meta.len()));
        }
        entries.sort_by(|a, b| a.0.cmp(&b.0));

        for (filename, path, size) in entries {
            if !seen_filenames.insert(filename.clone()) {
                continue;
            }
            let meta_entry = meta_map.get(&filename);
            let tags = meta_entry
                .map(|row| normalize_background_tags(row.get("tags")))
                .unwrap_or_default();
            let original_name = meta_entry
                .and_then(|row| row.get("originalName"))
                .and_then(Value::as_str)
                .filter(|value| !value.trim().is_empty())
                .unwrap_or(&filename)
                .to_string();
            items.push(json!({
                "id": filename,
                "filename": filename,
                "name": filename,
                "path": filename,
                "absolutePath": path.to_string_lossy(),
                "url": format!("{BACKGROUND_URL_PREFIX}{filename}"),
                "originalName": original_name,
                "tags": tags,
                "source": "built_in",
                "type": "file",
                "isDirectory": false,
                "size": size,
                "editable": false,
                "deletable": false,
                "renameable": false,
            }));
        }
    }

    Ok(Value::Array(items))
}

fn list_background_tags(state: &AppState) -> AppResult<Value> {
    let mut tags = BTreeSet::new();
    for row in state.storage.list(BACKGROUND_METADATA_COLLECTION)? {
        for tag in normalize_background_tags(row.get("tags")) {
            tags.insert(tag);
        }
    }
    Ok(json!(tags.into_iter().collect::<Vec<_>>()))
}

fn upload_background(state: &AppState, body: Value) -> AppResult<Value> {
    let uploaded = shared::decode_uploaded_image_file(&body)?;
    let ext = supported_background_extension(&uploaded.name)
        .ok_or_else(unsupported_background_upload_error)?;
    let content_type_ext = supported_background_content_type_extension(&uploaded.content_type)
        .ok_or_else(unsupported_background_upload_error)?;
    let format =
        image::guess_format(&uploaded.bytes).map_err(|_| unsupported_background_upload_error())?;
    let guessed_ext = match format {
        ImageFormat::Png => "png",
        ImageFormat::Jpeg => "jpg",
        ImageFormat::WebP => "webp",
        ImageFormat::Gif => "gif",
        _ => return Err(unsupported_background_upload_error()),
    };
    if canonical_background_extension(ext) != content_type_ext || content_type_ext != guessed_ext {
        return Err(unsupported_background_upload_error());
    }
    image::load_from_memory_with_format(&uploaded.bytes, format)
        .map_err(|_| unsupported_background_upload_error())?;

    let raw_stem = Path::new(&uploaded.name)
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("background");
    let safe_name = format!("{}.{ext}", safe_filename(raw_stem));
    let target = unique_file_path(&state.backgrounds.root().join(safe_name))?;
    write_managed_file_atomically(&target, &uploaded.bytes)?;

    let filename = target
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .ok_or_else(|| AppError::invalid_input("Stored background path is missing a filename"))?;
    let tags: Vec<String> = Vec::new();
    upsert_background_metadata(state, &filename, &uploaded.name, &tags)?;
    let item = user_background_item_from_disk(state, &filename, &uploaded.name, &tags)?;

    Ok(json!({
        "success": true,
        "filename": filename,
        "url": format!("{BACKGROUND_URL_PREFIX}{filename}"),
        "originalName": uploaded.name,
        "tags": tags,
        "item": item,
    }))
}

fn rename_background(state: &AppState, encoded_id: &str, body: Value) -> AppResult<Value> {
    let old_filename = shared::decode_path(encoded_id);
    let requested_name = shared::required_string(&body, "name")?.trim();
    let old_path = state
        .backgrounds
        .absolute_path(&old_filename)
        .map_err(|_| AppError::not_found("Background was not found"))?;
    if !old_path.is_file() {
        return Err(AppError::not_found("Background was not found"));
    }

    let current_ext = Path::new(&old_filename)
        .extension()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty());
    let candidate_name = if Path::new(requested_name).extension().is_none() {
        match current_ext {
            Some(ext) => format!("{}.{ext}", safe_filename(requested_name)),
            None => safe_filename(requested_name),
        }
    } else {
        safe_filename(requested_name)
    };

    remove_managed_thumbnail_files(state, ManagedThumbnailKind::Background, &old_filename);

    let final_filename = if candidate_name == old_filename {
        old_filename.clone()
    } else {
        let target = unique_file_path(&state.backgrounds.root().join(&candidate_name))?;
        fs::rename(&old_path, &target)?;
        target
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .ok_or_else(|| {
                AppError::invalid_input("Renamed background path is missing a filename")
            })?
    };

    let existing_meta = shared::find_by_field(
        state,
        BACKGROUND_METADATA_COLLECTION,
        "filename",
        &old_filename,
    )?;
    let original_name = existing_meta
        .as_ref()
        .and_then(|row| row.get("originalName"))
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(&old_filename)
        .to_string();
    let tags = existing_meta
        .as_ref()
        .map(|row| normalize_background_tags(row.get("tags")))
        .unwrap_or_default();

    if final_filename != old_filename {
        if let Some(old_row_id) = existing_meta
            .as_ref()
            .and_then(|row| row.get("id"))
            .and_then(Value::as_str)
        {
            let _ = state
                .storage
                .delete(BACKGROUND_METADATA_COLLECTION, old_row_id);
        }
    }
    upsert_background_metadata(state, &final_filename, &original_name, &tags)?;
    let item = user_background_item_from_disk(state, &final_filename, &original_name, &tags)?;

    Ok(json!({
        "success": true,
        "oldFilename": old_filename,
        "filename": final_filename,
        "url": format!("{BACKGROUND_URL_PREFIX}{final_filename}"),
        "item": item,
    }))
}

fn update_background_tags(state: &AppState, encoded_id: &str, body: Value) -> AppResult<Value> {
    let filename = shared::decode_path(encoded_id);
    let path = state
        .backgrounds
        .absolute_path(&filename)
        .map_err(|_| AppError::not_found("Background was not found"))?;
    if !path.is_file() {
        return Err(AppError::not_found("Background was not found"));
    }

    let tags = normalize_background_tags(body.get("tags"));
    let existing =
        shared::find_by_field(state, BACKGROUND_METADATA_COLLECTION, "filename", &filename)?;
    let original_name = existing
        .as_ref()
        .and_then(|row| row.get("originalName"))
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(&filename)
        .to_string();

    upsert_background_metadata(state, &filename, &original_name, &tags)?;
    let item = user_background_item_from_disk(state, &filename, &original_name, &tags)?;

    Ok(json!({
        "tags": tags,
        "item": item,
    }))
}

fn delete_background(state: &AppState, encoded_id: &str) -> AppResult<Value> {
    let filename = shared::decode_path(encoded_id);
    remove_managed_thumbnail_files(state, ManagedThumbnailKind::Background, &filename);
    state.backgrounds.remove_file(&filename)?;
    if let Some(existing) =
        shared::find_by_field(state, BACKGROUND_METADATA_COLLECTION, "filename", &filename)?
    {
        if let Some(row_id) = existing.get("id").and_then(Value::as_str) {
            let _ = state.storage.delete(BACKGROUND_METADATA_COLLECTION, row_id);
        }
    }
    Ok(json!({
        "deleted": true,
        "filename": filename,
    }))
}

pub(crate) fn backgrounds_call(
    state: &AppState,
    method: &str,
    rest: &[&str],
    body: Value,
) -> AppResult<Value> {
    match (method, rest) {
        ("GET", []) => list_backgrounds(state),
        ("GET", ["tags"]) => list_background_tags(state),
        ("GET", ["file-path", encoded]) => Ok(json!({
            "path": state.background_path(&shared::decode_path(encoded))?.to_string_lossy()
        })),
        ("POST", ["upload"]) => upload_background(state, body),
        ("PATCH", [id, "rename"]) => rename_background(state, id, body),
        ("PATCH", [id, "tags"]) => update_background_tags(state, id, body),
        ("DELETE", [id]) => delete_background(state, id),
        _ => Err(AppError::new(
            "route_not_found",
            format!("Unknown backgrounds route: {method} /{}", rest.join("/")),
        )),
    }
}

pub(crate) fn import_background_file(state: &AppState, source: &Path) -> AppResult<String> {
    let original_name = source
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(unsupported_background_upload_error)?
        .to_string();
    let ext = supported_background_extension(&original_name)
        .ok_or_else(unsupported_background_upload_error)?;
    let bytes = fs::read(source)?;

    let raw_stem = Path::new(&original_name)
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("background");
    let safe_name = format!("{}.{ext}", safe_filename(raw_stem));
    let target = unique_file_path(&state.backgrounds.root().join(safe_name))?;
    write_managed_file_atomically(&target, &bytes)?;

    let stored_filename = target
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .ok_or_else(|| AppError::invalid_input("Imported background path is missing a filename"))?;
    upsert_background_metadata(state, &stored_filename, &original_name, &[])?;
    Ok(stored_filename)
}

#[cfg(test)]
mod tests {
    use super::super::managed_thumbnails::{managed_thumbnail_path, ManagedThumbnailKind};
    use super::*;
    use image::{DynamicImage, Rgba, RgbaImage};
    use std::io::Cursor;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_state(label: &str, default_roots: Vec<PathBuf>) -> (AppState, PathBuf) {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let root = std::env::temp_dir().join(format!("de-koi-backgrounds-{label}-{nonce}"));
        if root.exists() {
            let _ = fs::remove_dir_all(&root);
        }
        let state = AppState::from_data_dir(root.join("data"), default_roots)
            .expect("test app state should initialize");
        (state, root)
    }

    fn png_bytes(width: u32, height: u32) -> Vec<u8> {
        let img = RgbaImage::from_pixel(width, height, Rgba([40, 140, 80, 255]));
        let mut out = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(img)
            .write_to(&mut out, ImageFormat::Png)
            .expect("png should encode");
        out.into_inner()
    }

    fn upload_payload(name: &str, content_type: &str, bytes: &[u8]) -> Value {
        json!({
            "file": {
                "name": name,
                "type": content_type,
                "base64": general_purpose::STANDARD.encode(bytes),
            }
        })
    }

    #[test]
    fn upload_validates_extension_mime_and_decoded_bytes() {
        let (state, root) = test_state("upload-validation", Vec::new());
        let png = png_bytes(16, 16);

        // Valid PNG succeeds
        let ok = backgrounds_call(
            &state,
            "POST",
            &["upload"],
            upload_payload("forest.png", "image/png", &png),
        )
        .expect("valid PNG upload should succeed");
        assert_eq!(ok["success"], true);
        assert_eq!(ok["filename"], "forest.png");
        assert_eq!(ok["url"], "marinara-background:forest.png");
        assert_eq!(ok["originalName"], "forest.png");

        // SVG rejected
        let svg_err = backgrounds_call(
            &state,
            "POST",
            &["upload"],
            upload_payload(
                "evil.svg",
                "image/svg+xml",
                b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
            ),
        )
        .expect_err("SVG background upload must be rejected");
        assert_eq!(svg_err.code, "invalid_input");
        assert_eq!(svg_err.message, UNSUPPORTED_BACKGROUND_UPLOAD_MESSAGE);

        // Spoofed MIME rejected (PNG bytes with image/jpeg MIME)
        let spoof_err = backgrounds_call(
            &state,
            "POST",
            &["upload"],
            upload_payload("spoof.png", "image/jpeg", &png),
        )
        .expect_err("spoofed MIME must be rejected");
        assert_eq!(spoof_err.code, "invalid_input");
        assert_eq!(spoof_err.message, UNSUPPORTED_BACKGROUND_UPLOAD_MESSAGE);

        // Extension mismatch rejected (PNG bytes with .jpg extension)
        let ext_err = backgrounds_call(
            &state,
            "POST",
            &["upload"],
            upload_payload("mismatch.jpg", "image/png", &png),
        )
        .expect_err("mismatched extension must be rejected");
        assert_eq!(ext_err.code, "invalid_input");
        assert_eq!(ext_err.message, UNSUPPORTED_BACKGROUND_UPLOAD_MESSAGE);

        // Corrupt PNG bytes (valid PNG header followed by garbage) rejected
        let corrupt = b"\x89PNG\r\n\x1a\nnot-real-png-chunks";
        let corrupt_err = backgrounds_call(
            &state,
            "POST",
            &["upload"],
            upload_payload("corrupt.png", "image/png", corrupt),
        )
        .expect_err("corrupt PNG must be rejected");
        assert_eq!(corrupt_err.code, "invalid_input");
        assert_eq!(corrupt_err.message, UNSUPPORTED_BACKGROUND_UPLOAD_MESSAGE);

        // AVIF extension rejected
        let avif_err = backgrounds_call(
            &state,
            "POST",
            &["upload"],
            upload_payload("photo.avif", "image/avif", &png),
        )
        .expect_err("AVIF upload must be rejected");
        assert_eq!(avif_err.code, "invalid_input");

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn tag_update_on_missing_file_is_rejected_without_creating_metadata() {
        let (state, root) = test_state("missing-tag", Vec::new());

        let err = backgrounds_call(
            &state,
            "PATCH",
            &["missing.png", "tags"],
            json!({ "tags": ["forest"] }),
        )
        .expect_err("missing background must fail tag update");
        assert_eq!(err.code, "not_found");
        assert!(state
            .storage
            .list(BACKGROUND_METADATA_COLLECTION)
            .expect("metadata list")
            .is_empty());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rename_and_delete_migrate_metadata_and_clean_thumbnails() {
        let (state, root) = test_state("rename-delete", Vec::new());
        let png = png_bytes(64, 64);

        backgrounds_call(
            &state,
            "POST",
            &["upload"],
            upload_payload("castle.png", "image/png", &png),
        )
        .expect("upload should succeed");
        backgrounds_call(
            &state,
            "PATCH",
            &["castle.png", "tags"],
            json!({ "tags": ["Medieval", "Night Sky"] }),
        )
        .expect("tags update should succeed");

        let thumb =
            managed_thumbnail_path(&state, ManagedThumbnailKind::Background, "castle.png", 128)
                .expect("thumbnail should generate");
        assert!(thumb.is_file());

        // Rename without extension preserves .png, migrates metadata, removes old thumbnail
        let renamed = backgrounds_call(
            &state,
            "PATCH",
            &["castle.png", "rename"],
            json!({ "name": "fortress" }),
        )
        .expect("rename should succeed");
        assert_eq!(renamed["oldFilename"], "castle.png");
        assert_eq!(renamed["filename"], "fortress.png");
        assert_eq!(renamed["url"], "marinara-background:fortress.png");
        assert!(!thumb.exists());
        assert_eq!(renamed["item"]["tags"], json!(["medieval", "night sky"]));
        assert_eq!(renamed["item"]["originalName"], "castle.png");

        // Tags endpoint returns sorted deduplicated tags
        let all_tags = backgrounds_call(&state, "GET", &["tags"], Value::Null)
            .expect("tags endpoint should succeed");
        assert_eq!(all_tags, json!(["medieval", "night sky"]));

        // Generate thumbnail for renamed file, then delete and verify full cleanup
        let new_thumb = managed_thumbnail_path(
            &state,
            ManagedThumbnailKind::Background,
            "fortress.png",
            128,
        )
        .expect("renamed thumbnail should generate");
        assert!(new_thumb.is_file());

        let deleted = backgrounds_call(&state, "DELETE", &["fortress.png"], Value::Null)
            .expect("delete should succeed");
        assert_eq!(deleted["deleted"], true);
        assert!(!new_thumb.exists());
        assert!(!state.backgrounds.root().join("fortress.png").exists());
        assert!(state
            .storage
            .list(BACKGROUND_METADATA_COLLECTION)
            .expect("metadata list")
            .is_empty());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn lists_builtin_backgrounds_with_user_override() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let root = std::env::temp_dir().join(format!("de-koi-bg-builtin-{nonce}"));
        let default_root = root.join("defaults");
        let builtin_dir = default_root.join("backgrounds");
        fs::create_dir_all(&builtin_dir).expect("builtin dir");

        let png = png_bytes(16, 16);
        fs::write(builtin_dir.join("alpha.png"), &png).expect("alpha fixture");
        fs::write(builtin_dir.join("beta.png"), &png).expect("beta fixture");
        fs::write(
            builtin_dir.join("meta.json"),
            r#"{"alpha.png": {"tags": ["Nature", "Day"]}}"#,
        )
        .expect("meta.json fixture");

        let state = AppState::from_data_dir(root.join("data"), vec![default_root])
            .expect("state should init");

        // Upload a user background with the same name as built-in "alpha.png"
        backgrounds_call(
            &state,
            "POST",
            &["upload"],
            upload_payload("alpha.png", "image/png", &png),
        )
        .expect("user override upload should succeed");

        let listed =
            backgrounds_call(&state, "GET", &[], Value::Null).expect("list should succeed");
        let items = listed.as_array().expect("items array");
        assert_eq!(items.len(), 2);

        let alpha = items
            .iter()
            .find(|item| item["filename"] == "alpha.png")
            .expect("alpha entry");
        assert_eq!(alpha["source"], "user");
        assert!(alpha.get("editable").is_none());

        let beta = items
            .iter()
            .find(|item| item["filename"] == "beta.png")
            .expect("beta entry");
        assert_eq!(beta["source"], "built_in");
        assert_eq!(beta["editable"], false);
        assert_eq!(beta["deletable"], false);
        assert_eq!(beta["renameable"], false);
        assert!(beta.get("modified").is_none());

        let _ = fs::remove_dir_all(root);
    }
}
