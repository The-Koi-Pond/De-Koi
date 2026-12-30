use super::characters::{
    create_character_version_snapshot_from_record, rollback_character_version_snapshot,
};
use super::media_uploads::{
    decode_image_payload, managed_record_file_path, persist_avatar_image_upload,
    remove_copied_file_path, remove_managed_record_file, safe_filename,
};
use super::shared::{get_required, json_object_value, normalize_character_data_for_storage};
use super::*;
use image::ImageFormat;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

const AVATAR_THUMBNAIL_SIZES: &[u32] = &[64, 96, 128, 256];
const MAX_INLINE_AVATAR_THUMBNAIL_BYTES: usize = 20 * 1024 * 1024;
const AVATAR_REMOVAL_FIELDS: [&str; 5] = [
    "avatar",
    "avatarPath",
    "avatarFilePath",
    "avatarFilename",
    "avatarUpdatedAt",
];

pub(crate) fn update_character_avatar(
    state: &AppState,
    collection: &str,
    id: &str,
    body: Value,
) -> AppResult<Value> {
    update_character_avatar_with_hook(state, collection, id, body, || {})
}

fn update_character_avatar_with_hook<F>(
    state: &AppState,
    collection: &str,
    id: &str,
    body: Value,
    before_live_patch: F,
) -> AppResult<Value>
where
    F: FnOnce(),
{
    let previous = get_required(state, collection, id)?;
    let folder = format!("avatars/{}", safe_filename(collection));
    let stored = persist_avatar_image_upload(state, &folder, id, &body, "avatar")?;

    let created_snapshot = if collection == "characters" {
        match create_character_version_snapshot_from_record(
            state,
            id,
            &previous,
            "manual",
            "Avatar update",
        ) {
            Ok(snapshot) => Some(snapshot),
            Err(error) => {
                remove_copied_file_path(Some(&stored.absolute_path), "rolled-back avatar upload");
                return Err(error);
            }
        }
    } else {
        None
    };

    before_live_patch();

    let patch = json!({
        "avatar": stored.asset_url,
        "avatarPath": stored.asset_url,
        "avatarFilePath": stored.absolute_path,
        "avatarFilename": stored.filename,
        "avatarUpdatedAt": now_iso(),
    });
    let updated = match state.storage.patch(collection, id, patch) {
        Ok(updated) => updated,
        Err(error) => {
            remove_copied_file_path(Some(&stored.absolute_path), "rolled-back avatar upload");
            rollback_character_version_snapshot(
                state,
                created_snapshot.as_ref(),
                "avatar update",
                &error,
            )?;
            return Err(error);
        }
    };

    remove_avatar_file_preserving_persona_snapshots(state, collection, &previous);
    Ok(updated)
}

pub(crate) fn remove_character_avatar(state: &AppState, id: &str) -> AppResult<Value> {
    remove_character_avatar_with_hook(state, id, || {})
}

fn remove_character_avatar_with_hook<F>(
    state: &AppState,
    id: &str,
    before_live_patch: F,
) -> AppResult<Value>
where
    F: FnOnce(),
{
    let previous = get_required(state, "characters", id)?;
    let mut patch = Map::new();
    for field in AVATAR_REMOVAL_FIELDS {
        if previous.get(field).is_some_and(|value| !value.is_null()) {
            patch.insert(field.to_string(), Value::Null);
        }
    }

    if let Some(raw_data) = previous.get("data") {
        let has_avatar_crop = raw_data
            .get("extensions")
            .and_then(Value::as_object)
            .is_some_and(|extensions| extensions.contains_key("avatarCrop"));
        if has_avatar_crop {
            let mut normalized = normalize_character_data_for_storage(raw_data)?;
            if let Some(extensions) = normalized
                .as_object_mut()
                .and_then(|data| data.get_mut("extensions"))
                .and_then(Value::as_object_mut)
            {
                extensions.remove("avatarCrop");
            }
            patch.insert("data".to_string(), normalized);
        }
    }

    if patch.is_empty() {
        return Ok(previous);
    }

    let created_snapshot = create_character_version_snapshot_from_record(
        state,
        id,
        &previous,
        "manual",
        "Avatar removal",
    )?;

    before_live_patch();

    let updated = match state.storage.patch("characters", id, Value::Object(patch)) {
        Ok(updated) => updated,
        Err(error) => {
            rollback_character_version_snapshot(
                state,
                Some(&created_snapshot),
                "avatar removal",
                &error,
            )?;
            return Err(error);
        }
    };

    remove_avatar_file(state, "characters", &previous);
    Ok(updated)
}

pub(crate) fn remove_avatar_file(state: &AppState, collection: &str, record: &Value) {
    let collection_dir = safe_filename(collection);
    let folder = format!("avatars/{collection_dir}");
    remove_avatar_thumbnails_for_record(state, &collection_dir, &folder, record);
    remove_managed_record_file(state, &folder, record, "avatarFilePath", "avatarFilename");
}

pub(crate) fn remove_character_avatar_file_if_unreferenced(state: &AppState, record: &Value) {
    let target = match canonical_character_avatar_path(state, record) {
        Ok(Some(path)) => path,
        Ok(None) => return,
        Err(error) => {
            log::warn!(
                "skipping character avatar cleanup because path could not be resolved: {error}"
            );
            return;
        }
    };

    match character_avatar_path_referenced_elsewhere(state, record, &target) {
        Ok(true) => {}
        Ok(false) => remove_avatar_file(state, "characters", record),
        Err(error) => {
            log::warn!(
                "skipping character avatar cleanup because references could not be scanned: {error}"
            );
        }
    }
}

pub(crate) fn remove_avatar_file_preserving_persona_snapshots(
    state: &AppState,
    collection: &str,
    record: &Value,
) {
    if collection != "personas" {
        remove_avatar_file(state, collection, record);
        return;
    }

    match persona_avatar_referenced_by_messages(state, record) {
        Ok(true) => {}
        Ok(false) => remove_avatar_file(state, collection, record),
        Err(error) => {
            log::warn!(
                "skipping persona avatar cleanup because message snapshots could not be scanned: {error}"
            );
        }
    }
}

pub(crate) fn avatar_thumbnail_file_path(
    state: &AppState,
    filename: Option<&str>,
    absolute_path: Option<&str>,
    source_url: Option<&str>,
    size: Option<u32>,
) -> AppResult<Value> {
    let size = size.unwrap_or(128);
    let filename = non_empty_trimmed(filename);
    let absolute_path = non_empty_trimmed(absolute_path);
    let source_url = non_empty_trimmed(source_url);

    let thumbnail = if let Some(abs_path) = absolute_path {
        avatar_thumbnail_path_for_source(state, Path::new(abs_path), size)?
    } else if let Some(fname) = filename {
        let source = state
            .data_dir
            .join("avatars")
            .join("characters")
            .join(safe_filename(fname));
        avatar_thumbnail_path_for_source(state, &source, size)?
    } else if let Some(url) = source_url {
        inline_avatar_thumbnail_path(state, url, size)?
    } else {
        return Err(AppError::invalid_input(
            "Avatar filename or path is required",
        ));
    };

    Ok(json!({ "path": thumbnail.to_string_lossy() }))
}

pub(crate) fn avatar_thumbnail_path_for_source(
    state: &AppState,
    source: &Path,
    size: u32,
) -> AppResult<PathBuf> {
    validate_thumbnail_size(size)?;

    let avatars_root = state.data_dir.join("avatars");
    fs::create_dir_all(&avatars_root)?;
    let canonical_root = fs::canonicalize(&avatars_root)?;
    let canonical_source = fs::canonicalize(source).map_err(|error| match error.kind() {
        std::io::ErrorKind::NotFound => AppError::not_found("Avatar asset was not found"),
        _ => AppError::from(error),
    })?;
    let relative = canonical_source
        .strip_prefix(&canonical_root)
        .map_err(|_| {
            AppError::invalid_input("Avatar thumbnail source is outside managed avatars")
        })?;
    if !canonical_source.is_file() {
        return Err(AppError::not_found("Avatar asset was not found"));
    }

    if !is_resizable_avatar_extension(&canonical_source) {
        return Ok(canonical_source);
    }

    let filename = canonical_source
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .ok_or_else(|| AppError::invalid_input("Avatar source path is missing a filename"))?;
    let relative_dir = relative.parent().unwrap_or_else(|| Path::new(""));
    let target = state
        .data_dir
        .join(".avatar-thumbnails")
        .join(size.to_string())
        .join(relative_dir)
        .join(format!("{filename}.thumb.png"));

    if thumbnail_is_fresh(&canonical_source, &target)? {
        return Ok(target);
    }

    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    write_file_thumbnail(&canonical_source, &target, size)?;
    Ok(target)
}

pub(crate) fn update_npc_avatar(state: &AppState, chat_id: &str, body: Value) -> AppResult<Value> {
    let name = body
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::invalid_input("NPC name is required"))?;
    if !name.chars().any(char::is_alphanumeric) {
        return Err(AppError::invalid_input("NPC name is invalid"));
    }

    let key = format!("{chat_id}-{name}");
    let stored = persist_avatar_image_upload(state, "avatars/npc", &key, &body, "avatar")?;
    let prefix = format!("{}-", safe_filename(&key));
    remove_npc_avatar_files_matching(state, |filename| {
        filename.starts_with(&prefix) && filename != stored.filename
    });

    Ok(json!({
        "chatId": chat_id,
        "name": name,
        "avatarPath": stored.asset_url,
        "avatarFilePath": stored.absolute_path,
        "avatarFilename": stored.filename,
    }))
}

pub(crate) fn remove_npc_avatar_files_matching<F>(state: &AppState, matches: F)
where
    F: Fn(&str) -> bool,
{
    let dir = state.data_dir.join("avatars").join("npc");
    let Ok(entries) = fs::read_dir(&dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(filename) = entry.file_name().to_str().map(ToOwned::to_owned) else {
            continue;
        };
        if !matches(&filename) {
            continue;
        }
        remove_avatar_thumbnail_files_for_relative(state, Path::new("npc"), &filename);
        if let Err(error) = fs::remove_file(&path) {
            if error.kind() != std::io::ErrorKind::NotFound {
                log::warn!("could not remove npc avatar {}: {error}", path.display());
            }
        }
    }
}

pub(crate) fn remove_npc_avatar_files_for_chats(state: &AppState, chat_ids: &HashSet<String>) {
    if chat_ids.is_empty() {
        return;
    }
    let mut prefixes = HashSet::new();
    for chat_id in chat_ids {
        if chat_id.is_empty() {
            continue;
        }
        prefixes.insert(format!("{chat_id}-"));
        let sanitized = safe_filename(chat_id);
        if !sanitized.is_empty() {
            prefixes.insert(format!("{sanitized}-"));
        }
    }
    if prefixes.is_empty() {
        return;
    }
    remove_npc_avatar_files_matching(state, |filename| {
        prefixes.iter().any(|prefix| filename.starts_with(prefix))
    });
}

fn validate_thumbnail_size(size: u32) -> AppResult<()> {
    if !AVATAR_THUMBNAIL_SIZES.contains(&size) {
        return Err(AppError::invalid_input("Unsupported avatar thumbnail size"));
    }
    Ok(())
}

fn non_empty_trimmed(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|trimmed| !trimmed.is_empty())
}

fn is_resizable_avatar_extension(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|value| value.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "gif"
    )
}

fn is_resizable_avatar_mime(mime: &str) -> bool {
    matches!(
        mime.trim().to_ascii_lowercase().as_str(),
        "image/png" | "image/jpeg" | "image/jpg" | "image/webp" | "image/gif"
    )
}

fn extract_inline_image_data_url(raw: &str) -> Option<&str> {
    const PREFIX: &[u8] = b"data:image/";
    let trimmed = raw.trim();
    if trimmed
        .as_bytes()
        .get(..PREFIX.len())
        .is_some_and(|head| head.eq_ignore_ascii_case(PREFIX))
    {
        return Some(trimmed);
    }
    let (scheme, rest) = trimmed.split_once("://")?;
    let mut scheme_chars = scheme.chars();
    let first = scheme_chars.next()?;
    let valid_scheme = first.is_ascii_alphabetic()
        && scheme_chars.all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '+' | '.' | '-'));
    if valid_scheme
        && rest
            .as_bytes()
            .get(..PREFIX.len())
            .is_some_and(|head| head.eq_ignore_ascii_case(PREFIX))
    {
        return Some(rest);
    }
    None
}

fn inline_avatar_thumbnail_path(
    state: &AppState,
    source_url: &str,
    size: u32,
) -> AppResult<PathBuf> {
    validate_thumbnail_size(size)?;

    let inline_url = extract_inline_image_data_url(source_url).ok_or_else(|| {
        AppError::invalid_input("Avatar source URL must be an inline image data URL")
    })?;
    let (header, payload) = inline_url.split_once(',').ok_or_else(|| {
        AppError::invalid_input("Inline avatar data URL is missing image payload")
    })?;
    let declared_mime = header
        .get(5..)
        .unwrap_or_default()
        .split(';')
        .next()
        .unwrap_or_default();
    if !is_resizable_avatar_mime(declared_mime) {
        return Err(AppError::invalid_input(
            "Unsupported inline avatar image type for thumbnailing",
        ));
    }
    if payload.len() > MAX_INLINE_AVATAR_THUMBNAIL_BYTES.div_ceil(3) * 4 {
        return Err(AppError::invalid_input(
            "Inline avatar image exceeds the 20 MiB thumbnail limit",
        ));
    }

    let hash = sha256_hex(inline_url.as_bytes());
    let target = state
        .data_dir
        .join(".avatar-thumbnails")
        .join(size.to_string())
        .join("inline")
        .join(format!("{hash}.thumb.png"));
    if target.is_file() {
        return Ok(target);
    }

    let (mime, bytes) = decode_image_payload(inline_url, "avatarPath")?;
    if !is_resizable_avatar_mime(&mime) {
        return Err(AppError::invalid_input(
            "Unsupported inline avatar image type for thumbnailing",
        ));
    }
    if bytes.len() > MAX_INLINE_AVATAR_THUMBNAIL_BYTES {
        return Err(AppError::invalid_input(
            "Inline avatar image exceeds the 20 MiB thumbnail limit",
        ));
    }

    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    write_bytes_thumbnail(&bytes, &target, size)?;
    Ok(target)
}

fn thumbnail_is_fresh(source: &Path, target: &Path) -> AppResult<bool> {
    let source_modified = fs::metadata(source)?.modified()?;
    let Ok(target_modified) = fs::metadata(target).and_then(|meta| meta.modified()) else {
        return Ok(false);
    };
    Ok(target_modified >= source_modified)
}

fn write_file_thumbnail(source: &Path, target: &Path, size: u32) -> AppResult<()> {
    let image = image::open(source).map_err(|error| {
        AppError::invalid_input(format!("Avatar thumbnail could not be decoded: {error}"))
    })?;
    save_thumbnail_image(image, target, size)
}

fn write_bytes_thumbnail(bytes: &[u8], target: &Path, size: u32) -> AppResult<()> {
    let image = image::load_from_memory(bytes).map_err(|error| {
        AppError::invalid_input(format!("Avatar thumbnail could not be decoded: {error}"))
    })?;
    save_thumbnail_image(image, target, size)
}

fn save_thumbnail_image(image: image::DynamicImage, target: &Path, size: u32) -> AppResult<()> {
    let filename = target
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "avatar.thumb.png".to_string());
    let temp = target.with_file_name(format!(".{filename}.{}.tmp", new_id()));
    image
        .thumbnail(size, size)
        .save_with_format(&temp, ImageFormat::Png)
        .map_err(|error| {
            let _ = fs::remove_file(&temp);
            AppError::new("avatar_thumbnail_error", error.to_string())
        })?;
    replace_thumbnail_file(&temp, target).map_err(|error| {
        let _ = fs::remove_file(&temp);
        AppError::from(error)
    })
}

fn replace_thumbnail_file(temp: &Path, target: &Path) -> std::io::Result<()> {
    match fs::rename(temp, target) {
        Ok(()) => Ok(()),
        Err(_) if target.exists() => {
            let _ = fs::remove_file(target);
            fs::rename(temp, target)
        }
        Err(error) => Err(error),
    }
}

fn remove_avatar_thumbnails_for_record(
    state: &AppState,
    collection_dir: &str,
    folder: &str,
    record: &Value,
) {
    if let Ok(Some(source)) =
        managed_record_file_path(state, folder, record, "avatarFilePath", "avatarFilename")
    {
        if let (Ok(canonical_root), Ok(canonical_source)) = (
            fs::canonicalize(state.data_dir.join("avatars")),
            fs::canonicalize(&source),
        ) {
            if let Ok(relative) = canonical_source.strip_prefix(&canonical_root) {
                if let Some(filename) = relative.file_name().and_then(|value| value.to_str()) {
                    let relative_dir = relative.parent().unwrap_or_else(|| Path::new(""));
                    remove_avatar_thumbnail_files_for_relative(state, relative_dir, filename);
                    return;
                }
            }
        }
    }

    let fallback_filename = record
        .get("avatarFilename")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(safe_filename)
        .or_else(|| {
            record
                .get("avatarFilePath")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .and_then(|path| Path::new(path).file_name())
                .and_then(|value| value.to_str())
                .map(safe_filename)
        });
    if let Some(filename) = fallback_filename {
        remove_avatar_thumbnail_files_for_relative(state, Path::new(collection_dir), &filename);
    }
}

fn remove_avatar_thumbnail_files_for_relative(
    state: &AppState,
    relative_dir: &Path,
    filename: &str,
) {
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty());
    for size in AVATAR_THUMBNAIL_SIZES {
        let dir = state
            .data_dir
            .join(".avatar-thumbnails")
            .join(size.to_string())
            .join(relative_dir);
        remove_best_effort_file(&dir.join(format!("{filename}.thumb.png")));
        if let Some(stem) = stem {
            remove_best_effort_file(&dir.join(format!("{stem}.png")));
        }
    }
}

fn remove_best_effort_file(path: &Path) {
    if !path.is_file() {
        return;
    }
    if let Err(error) = fs::remove_file(path) {
        if error.kind() != std::io::ErrorKind::NotFound {
            log::warn!(
                "could not remove avatar thumbnail {}: {error}",
                path.display()
            );
        }
    }
}

fn canonical_character_avatar_path(state: &AppState, record: &Value) -> AppResult<Option<PathBuf>> {
    let Some(path) = managed_record_file_path(
        state,
        "avatars/characters",
        record,
        "avatarFilePath",
        "avatarFilename",
    )?
    else {
        return Ok(None);
    };
    match fs::canonicalize(path) {
        Ok(canonical) => Ok(Some(canonical)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

fn character_avatar_path_referenced_elsewhere(
    state: &AppState,
    record: &Value,
    target: &Path,
) -> AppResult<bool> {
    let excluded_id = record.get("id").and_then(Value::as_str);
    for character in state.storage.list("characters")? {
        if excluded_id.is_some() && character.get("id").and_then(Value::as_str) == excluded_id {
            continue;
        }
        if canonical_character_avatar_path(state, &character)?.as_deref() == Some(target) {
            return Ok(true);
        }
    }
    for version in state.storage.list("character-versions")? {
        if canonical_character_avatar_path(state, &version)?.as_deref() == Some(target) {
            return Ok(true);
        }
    }
    Ok(false)
}

fn persona_avatar_referenced_by_messages(state: &AppState, record: &Value) -> AppResult<bool> {
    let Some(persona_id) = record
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return Ok(false);
    };

    let persona_urls: HashSet<&str> = ["avatar", "avatarPath", "avatarUrl"]
        .into_iter()
        .filter_map(|field| record.get(field).and_then(Value::as_str))
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .collect();
    let persona_file_path = record
        .get("avatarFilePath")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let canonical_persona_file_path =
        persona_file_path.and_then(|path| fs::canonicalize(path).ok());

    if persona_urls.is_empty() && persona_file_path.is_none() {
        return Ok(false);
    }

    for message in state.storage.list("messages")? {
        if extra_references_persona_avatar(
            message.get("extra"),
            persona_id,
            &persona_urls,
            persona_file_path,
            canonical_persona_file_path.as_deref(),
        ) {
            return Ok(true);
        }
        if let Some(swipes) = message.get("swipes").and_then(Value::as_array) {
            for swipe in swipes {
                if extra_references_persona_avatar(
                    swipe.get("extra"),
                    persona_id,
                    &persona_urls,
                    persona_file_path,
                    canonical_persona_file_path.as_deref(),
                ) {
                    return Ok(true);
                }
            }
        }
    }

    Ok(false)
}

fn extra_references_persona_avatar(
    extra: Option<&Value>,
    persona_id: &str,
    persona_urls: &HashSet<&str>,
    persona_file_path: Option<&str>,
    canonical_persona_file_path: Option<&Path>,
) -> bool {
    let Some(extra_obj) = json_object_value(extra) else {
        return false;
    };
    let Some(snapshot) = json_object_value(extra_obj.get("personaSnapshot")) else {
        return false;
    };
    if snapshot
        .get("personaId")
        .and_then(Value::as_str)
        .map(str::trim)
        != Some(persona_id)
    {
        return false;
    }
    let url_matches = ["avatarUrl", "avatarPath", "avatar"]
        .into_iter()
        .filter_map(|field| snapshot.get(field).and_then(Value::as_str))
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .any(|url| persona_urls.contains(url));
    if url_matches {
        return true;
    }
    if let Some(snapshot_file_path) = snapshot
        .get("avatarFilePath")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        if persona_file_path == Some(snapshot_file_path) {
            return true;
        }
        if let Some(expected_canonical) = canonical_persona_file_path {
            if fs::canonicalize(snapshot_file_path)
                .ok()
                .as_deref()
                .is_some_and(|actual| actual == expected_canonical)
            {
                return true;
            }
        }
    }
    false
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgba};
    use std::io::Cursor;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after unix epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("de-koi-avatars-{label}-{nonce}"));
        if path.exists() {
            fs::remove_dir_all(&path).expect("stale temp dir should be removable");
        }
        AppState::from_data_dir(path, Vec::new()).expect("test app state should initialize")
    }

    fn png_bytes(width: u32, height: u32, color: [u8; 4]) -> Vec<u8> {
        let image = ImageBuffer::from_pixel(width, height, Rgba(color));
        let mut cursor = Cursor::new(Vec::new());
        image
            .write_to(&mut cursor, ImageFormat::Png)
            .expect("png fixture should encode");
        cursor.into_inner()
    }

    fn png_data_url(width: u32, height: u32, color: [u8; 4]) -> String {
        let encoded = general_purpose::STANDARD.encode(png_bytes(width, height, color));
        format!("data:image/png;base64,{encoded}")
    }

    #[test]
    fn update_and_remove_character_avatar_creates_snapshots_and_cleans_up_files() {
        let state = test_state("update-remove");
        let created = state
            .storage
            .create(
                "characters",
                json!({
                    "id": "char-1",
                    "name": "Rin",
                    "data": {
                        "name": "Rin",
                        "extensions": {
                            "avatarCrop": { "x": 0.25, "y": 0.5, "zoom": 1.2 },
                            "keepMe": true
                        }
                    }
                }),
            )
            .expect("character should be created");
        assert_eq!(created["id"], "char-1");

        let first = update_character_avatar(
            &state,
            "characters",
            "char-1",
            json!({ "avatar": png_data_url(256, 256, [255, 0, 0, 255]), "filename": "first.png" }),
        )
        .expect("first avatar upload should succeed");
        let first_path = PathBuf::from(
            first["avatarFilePath"]
                .as_str()
                .expect("avatarFilePath should be set"),
        );
        assert!(first_path.is_file());
        assert!(first["avatarUpdatedAt"].as_str().is_some());

        // Generate thumbnail + legacy thumbnail so cleanup verifies both are removed.
        let thumb_res = avatar_thumbnail_file_path(
            &state,
            None,
            Some(&first_path.to_string_lossy()),
            None,
            Some(128),
        )
        .expect("thumbnail should generate");
        let thumb_path = PathBuf::from(thumb_res["path"].as_str().expect("thumb path"));
        assert!(thumb_path.is_file());
        let legacy_thumb = thumb_path.parent().expect("thumb parent").join("first.png");
        fs::write(&legacy_thumb, b"legacy").expect("legacy thumb should write");

        let second = update_character_avatar(
            &state,
            "characters",
            "char-1",
            json!({ "avatar": png_data_url(256, 256, [0, 255, 0, 255]), "filename": "second.png" }),
        )
        .expect("second avatar upload should succeed");
        let second_path = PathBuf::from(
            second["avatarFilePath"]
                .as_str()
                .expect("second avatarFilePath should be set"),
        );
        assert!(second_path.is_file());
        assert!(
            !first_path.exists(),
            "previous avatar file should be removed"
        );
        assert!(!thumb_path.exists(), "previous thumb should be removed");
        assert!(
            !legacy_thumb.exists(),
            "previous legacy thumb should be removed"
        );

        let versions = state
            .storage
            .list("character-versions")
            .expect("versions should list");
        assert_eq!(versions.len(), 2);
        assert_eq!(versions[1]["reason"], "Avatar update");
        assert_eq!(versions[1]["source"], "manual");

        let removed =
            remove_character_avatar(&state, "char-1").expect("avatar removal should succeed");
        assert!(removed["avatar"].is_null());
        assert!(removed["avatarPath"].is_null());
        assert!(removed["avatarFilePath"].is_null());
        assert!(removed["avatarFilename"].is_null());
        assert!(removed["avatarUpdatedAt"].is_null());
        assert!(removed["data"]["extensions"].get("avatarCrop").is_none());
        assert_eq!(removed["data"]["extensions"]["keepMe"], true);
        assert!(
            !second_path.exists(),
            "removed avatar file should be deleted"
        );

        let versions_after = state
            .storage
            .list("character-versions")
            .expect("versions should list");
        assert_eq!(versions_after.len(), 3);
        assert_eq!(versions_after[2]["reason"], "Avatar removal");

        // Second removal is a no-op and does not add another version snapshot.
        let noop =
            remove_character_avatar(&state, "char-1").expect("second removal should be a no-op");
        assert_eq!(noop["id"], "char-1");
        assert_eq!(
            state
                .storage
                .list("character-versions")
                .expect("versions should list")
                .len(),
            3
        );
    }

    #[test]
    fn update_and_remove_character_avatar_rolls_back_snapshot_and_file_on_patch_error() {
        let state = test_state("rollback");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "char-rollback",
                    "name": "Mina",
                    "data": { "name": "Mina" }
                }),
            )
            .expect("character should be created");

        let avatar_dir = state.data_dir.join("avatars").join("characters");
        let err = update_character_avatar_with_hook(
            &state,
            "characters",
            "char-rollback",
            json!({
                "avatar": png_data_url(64, 64, [10, 20, 30, 255]),
                "filename": "rolled-back.png"
            }),
            || {
                // Deleting the row forces state.storage.patch to fail with not_found.
                state
                    .storage
                    .delete("characters", "char-rollback")
                    .expect("delete should succeed");
            },
        )
        .expect_err("patch error should fail avatar update");
        assert_eq!(err.code, "not_found");
        assert!(
            !avatar_dir.join("rolled-back.png").exists(),
            "newly uploaded avatar file should be deleted on patch rollback"
        );
        assert!(
            state
                .storage
                .list("character-versions")
                .expect("versions should list")
                .is_empty(),
            "character version snapshot should be rolled back on patch failure"
        );

        // Now test remove_character_avatar rollback.
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "char-remove-rollback",
                    "name": "Mina",
                    "data": { "name": "Mina" }
                }),
            )
            .expect("character should be created");
        let uploaded = update_character_avatar(
            &state,
            "characters",
            "char-remove-rollback",
            json!({
                "avatar": png_data_url(64, 64, [40, 50, 60, 255]),
                "filename": "keep-on-fail.png"
            }),
        )
        .expect("upload should succeed");
        let kept_file = PathBuf::from(uploaded["avatarFilePath"].as_str().expect("path"));
        let versions_before = state
            .storage
            .list("character-versions")
            .expect("versions")
            .len();

        let remove_err = remove_character_avatar_with_hook(&state, "char-remove-rollback", || {
            state
                .storage
                .delete("characters", "char-remove-rollback")
                .expect("delete should succeed");
        })
        .expect_err("patch error should fail avatar removal");
        assert_eq!(remove_err.code, "not_found");
        assert!(
            kept_file.is_file(),
            "existing avatar file must not be deleted when removal patch fails"
        );
        assert_eq!(
            state
                .storage
                .list("character-versions")
                .expect("versions")
                .len(),
            versions_before,
            "removal snapshot must be rolled back on patch failure"
        );
    }

    #[test]
    fn remove_character_avatar_file_if_unreferenced_preserves_shared_and_version_files() {
        let state = test_state("unreferenced");
        let dir = state.data_dir.join("avatars").join("characters");
        fs::create_dir_all(&dir).expect("avatar dir should be created");

        let shared_path = dir.join("shared.png");
        fs::write(&shared_path, png_bytes(32, 32, [1, 2, 3, 255])).expect("write shared");
        let versioned_path = dir.join("versioned.png");
        fs::write(&versioned_path, png_bytes(32, 32, [4, 5, 6, 255])).expect("write versioned");
        let orphan_path = dir.join("orphan.png");
        fs::write(&orphan_path, png_bytes(32, 32, [7, 8, 9, 255])).expect("write orphan");

        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "char-other",
                    "name": "Other",
                    "avatarFilePath": shared_path.to_string_lossy(),
                    "avatarFilename": "shared.png"
                }),
            )
            .expect("other character created");
        state
            .storage
            .create(
                "character-versions",
                json!({
                    "id": "ver-1",
                    "characterId": "char-v",
                    "avatarFilePath": versioned_path.to_string_lossy(),
                    "avatarFilename": "versioned.png"
                }),
            )
            .expect("version created");

        remove_character_avatar_file_if_unreferenced(
            &state,
            &json!({
                "id": "char-deleted",
                "avatarFilePath": shared_path.to_string_lossy(),
                "avatarFilename": "shared.png"
            }),
        );
        assert!(
            shared_path.is_file(),
            "file referenced by another character must be preserved"
        );

        remove_character_avatar_file_if_unreferenced(
            &state,
            &json!({
                "id": "char-v",
                "avatarFilePath": versioned_path.to_string_lossy(),
                "avatarFilename": "versioned.png"
            }),
        );
        assert!(
            versioned_path.is_file(),
            "file referenced by a character version must be preserved"
        );

        remove_character_avatar_file_if_unreferenced(
            &state,
            &json!({
                "id": "char-orphan",
                "avatarFilePath": orphan_path.to_string_lossy(),
                "avatarFilename": "orphan.png"
            }),
        );
        assert!(
            !orphan_path.exists(),
            "unreferenced character avatar file should be removed"
        );
    }

    #[test]
    fn persona_avatar_removal_preserves_files_referenced_by_message_snapshots() {
        let state = test_state("persona-snapshots");
        let dir = state.data_dir.join("avatars").join("personas");
        fs::create_dir_all(&dir).expect("persona avatar dir");

        let obj_kept = dir.join("obj-kept.png");
        fs::write(&obj_kept, png_bytes(32, 32, [10, 20, 30, 255])).expect("write obj_kept");
        let str_kept = dir.join("str-kept.png");
        fs::write(&str_kept, png_bytes(32, 32, [40, 50, 60, 255])).expect("write str_kept");
        let unref = dir.join("unref.png");
        fs::write(&unref, png_bytes(32, 32, [70, 80, 90, 255])).expect("write unref");

        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "msg-obj",
                    "chatId": "chat-1",
                    "role": "user",
                    "content": "hi",
                    "extra": {
                        "personaSnapshot": {
                            "personaId": "persona-1",
                            "avatarUrl": "asset://localhost/obj-kept.png"
                        }
                    }
                }),
            )
            .expect("create msg-obj");
        state
            .storage
            .create(
                "messages",
                json!({
                    "id": "msg-str",
                    "chatId": "chat-1",
                    "role": "user",
                    "content": "hello",
                    "extra": serde_json::to_string(&json!({
                        "personaSnapshot": {
                            "personaId": "persona-2",
                            "avatarFilePath": str_kept.to_string_lossy()
                        }
                    })).expect("serialize extra")
                }),
            )
            .expect("create msg-str");

        remove_avatar_file_preserving_persona_snapshots(
            &state,
            "personas",
            &json!({
                "id": "persona-1",
                "avatarPath": "asset://localhost/obj-kept.png",
                "avatarFilePath": obj_kept.to_string_lossy(),
                "avatarFilename": "obj-kept.png"
            }),
        );
        assert!(
            obj_kept.is_file(),
            "persona avatar referenced by object extra.personaSnapshot must be preserved"
        );

        remove_avatar_file_preserving_persona_snapshots(
            &state,
            "personas",
            &json!({
                "id": "persona-2",
                "avatarPath": "asset://localhost/other.png",
                "avatarFilePath": str_kept.to_string_lossy(),
                "avatarFilename": "str-kept.png"
            }),
        );
        assert!(
            str_kept.is_file(),
            "persona avatar referenced by stringified extra.personaSnapshot avatarFilePath must be preserved"
        );

        remove_avatar_file_preserving_persona_snapshots(
            &state,
            "personas",
            &json!({
                "id": "persona-3",
                "avatarPath": "asset://localhost/unref.png",
                "avatarFilePath": unref.to_string_lossy(),
                "avatarFilename": "unref.png"
            }),
        );
        assert!(
            !unref.exists(),
            "unreferenced persona avatar should be deleted"
        );
    }

    #[test]
    fn avatar_thumbnail_supports_managed_files_invalidation_non_resizable_and_inline_urls() {
        let state = test_state("thumbnails");
        let dir = state.data_dir.join("avatars").join("characters");
        fs::create_dir_all(&dir).expect("avatar dir");

        let source = dir.join("portrait.png");
        fs::write(&source, png_bytes(512, 256, [255, 0, 0, 255])).expect("write portrait");

        let first = avatar_thumbnail_file_path(&state, Some("portrait.png"), None, None, Some(96))
            .expect("thumbnail should generate");
        let thumb_path = PathBuf::from(first["path"].as_str().expect("thumb path"));
        assert!(thumb_path.is_file());
        let decoded = image::open(&thumb_path).expect("thumb should decode");
        assert_eq!(decoded.width(), 96);
        assert_eq!(decoded.height(), 48);

        // Overwrite source with a newer mtime and different color to verify cache invalidation.
        std::thread::sleep(Duration::from_millis(25));
        fs::write(&source, png_bytes(256, 256, [0, 0, 255, 255])).expect("overwrite portrait");
        let refreshed = avatar_thumbnail_path_for_source(&state, &source, 96)
            .expect("refreshed thumbnail should regenerate");
        assert_eq!(refreshed, thumb_path);
        let decoded_refreshed = image::open(&refreshed).expect("refreshed thumb should decode");
        assert_eq!(decoded_refreshed.width(), 96);
        assert_eq!(decoded_refreshed.height(), 96);

        // Non-resizable format (SVG) returns canonical source directly.
        let svg_source = dir.join("icon.svg");
        fs::write(
            &svg_source,
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
        )
        .expect("write svg");
        let svg_thumb = avatar_thumbnail_path_for_source(&state, &svg_source, 128)
            .expect("svg should pass through");
        assert_eq!(
            svg_thumb,
            fs::canonicalize(&svg_source).expect("canonical svg")
        );

        // Reject unsupported size and outside-managed-avatars sources.
        let bad_size = avatar_thumbnail_path_for_source(&state, &source, 512)
            .expect_err("512 is not a valid avatar thumbnail size");
        assert_eq!(bad_size.code, "invalid_input");

        let outside = state.data_dir.join("outside.png");
        fs::write(&outside, png_bytes(64, 64, [1, 1, 1, 255])).expect("write outside");
        let outside_err = avatar_thumbnail_path_for_source(&state, &outside, 128)
            .expect_err("source outside avatars dir must fail");
        assert_eq!(outside_err.code, "invalid_input");

        // Inline data URL (including wrapped <scheme>://data:image/...) caches under inline/.
        let data_url = png_data_url(300, 150, [12, 34, 56, 255]);
        let wrapped = format!("asset://{}", data_url);
        let inline_res = avatar_thumbnail_file_path(&state, None, None, Some(&wrapped), None)
            .expect("inline thumbnail should generate");
        let inline_path = PathBuf::from(inline_res["path"].as_str().expect("inline path"));
        assert!(inline_path.is_file());
        assert!(inline_path
            .to_string_lossy()
            .contains(&format!("{}.thumb.png", sha256_hex(data_url.as_bytes()))));

        // Missing inputs error cleanly.
        let missing = avatar_thumbnail_file_path(&state, None, None, None, None)
            .expect_err("missing inputs should error");
        assert_eq!(missing.code, "invalid_input");
    }

    #[test]
    fn npc_avatar_supersedes_old_files_and_cleans_up_deleted_chats() {
        let state = test_state("npc");
        let first = update_npc_avatar(
            &state,
            "chat-1",
            json!({
                "name": "Innkeeper",
                "avatar": png_data_url(64, 64, [100, 100, 100, 255])
            }),
        )
        .expect("first npc upload should succeed");
        let first_path = PathBuf::from(first["avatarFilePath"].as_str().expect("first path"));
        assert!(first_path.is_file());

        std::thread::sleep(Duration::from_millis(5));
        let second = update_npc_avatar(
            &state,
            "chat-1",
            json!({
                "name": "Innkeeper",
                "avatar": png_data_url(64, 64, [200, 200, 200, 255])
            }),
        )
        .expect("second npc upload should succeed");
        let second_path = PathBuf::from(second["avatarFilePath"].as_str().expect("second path"));
        assert!(second_path.is_file());
        assert_ne!(first_path, second_path);
        assert!(
            !first_path.exists(),
            "superseded NPC avatar file should be removed"
        );

        let other_chat = update_npc_avatar(
            &state,
            "chat-2",
            json!({
                "name": "Bard",
                "avatar": png_data_url(64, 64, [50, 150, 250, 255])
            }),
        )
        .expect("other chat npc upload should succeed");
        let other_path = PathBuf::from(other_chat["avatarFilePath"].as_str().expect("other path"));

        let mut deleted = HashSet::new();
        deleted.insert("chat-1".to_string());
        remove_npc_avatar_files_for_chats(&state, &deleted);
        assert!(
            !second_path.exists(),
            "deleted chat NPC avatar should be cleaned up"
        );
        assert!(
            other_path.is_file(),
            "unrelated chat NPC avatar should remain intact"
        );

        // Reject blank or punctuation-only NPC names.
        let blank_err = update_npc_avatar(
            &state,
            "chat-2",
            json!({ "name": "   ", "avatar": png_data_url(16, 16, [0, 0, 0, 255]) }),
        )
        .expect_err("blank NPC name should fail");
        assert_eq!(blank_err.message, "NPC name is required");

        let invalid_err = update_npc_avatar(
            &state,
            "chat-2",
            json!({ "name": "!!!", "avatar": png_data_url(16, 16, [0, 0, 0, 255]) }),
        )
        .expect_err("punctuation-only NPC name should fail");
        assert_eq!(invalid_err.message, "NPC name is invalid");
    }
}
