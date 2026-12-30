use super::*;
use image::{DynamicImage, ImageFormat, ImageReader};
use std::io::Cursor;
use std::path::{Path, PathBuf};

pub(crate) const MAX_STORED_AVATAR_EDGE: u32 = 1024;
pub(crate) const INVALID_IMAGE_CODE: &str = "invalid_image";
pub(crate) const INVALID_IMAGE_MESSAGE: &str =
    "That file isn't an image De-Koi can use. Pick a PNG, JPG, WEBP or GIF file.";

pub(crate) struct StoredManagedImage {
    pub(crate) asset_url: String,
    pub(crate) absolute_path: String,
    pub(crate) filename: String,
}

fn invalid_image_error() -> AppError {
    AppError::new(INVALID_IMAGE_CODE, INVALID_IMAGE_MESSAGE)
}

pub(crate) fn persist_image_upload(
    state: &AppState,
    folder: &str,
    id: &str,
    body: &Value,
    field_name: &str,
) -> AppResult<StoredManagedImage> {
    persist_image_upload_inner(state, folder, id, body, field_name, false)
}

pub(crate) fn persist_avatar_image_upload(
    state: &AppState,
    folder: &str,
    id: &str,
    body: &Value,
    field_name: &str,
) -> AppResult<StoredManagedImage> {
    persist_image_upload_inner(state, folder, id, body, field_name, true)
}

fn persist_image_upload_inner(
    state: &AppState,
    folder: &str,
    id: &str,
    body: &Value,
    field_name: &str,
    optimize_avatar: bool,
) -> AppResult<StoredManagedImage> {
    let (mime, bytes, uploaded_name) = if body.get("file").is_some() {
        let uploaded = shared::decode_uploaded_image_file(body)?;
        validate_image_bytes_for_mime(Some(&uploaded.content_type), &uploaded.bytes)?;
        (uploaded.content_type, uploaded.bytes, Some(uploaded.name))
    } else {
        let raw = body
            .get(field_name)
            .or_else(|| body.get("dataUrl"))
            .or_else(|| body.get("base64"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| AppError::invalid_input(format!("{field_name} image is required")))?;
        let (mime, bytes) = decode_image_payload(raw, field_name)?;
        let name = body
            .get("filename")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string);
        (mime, bytes, name)
    };

    let bytes = if optimize_avatar {
        match optimize_avatar_image_bytes(&bytes, &mime) {
            Ok(optimized) => optimized,
            Err(error) => {
                log::warn!("failed to optimize uploaded avatar for {id}: {error}");
                bytes
            }
        }
    } else {
        bytes
    };

    let ext = extension_for_image_mime(&mime)
        .or_else(|| uploaded_name.as_deref().and_then(extension_from_filename))
        .unwrap_or("png");
    let filename_hint = match uploaded_name {
        Some(name) => name,
        None => format!("{}-{}.{ext}", safe_filename(id), now_millis()),
    };
    persist_image_bytes(state, folder, &filename_hint, &bytes, &mime)
}

pub(crate) fn persist_image_file_copy(
    state: &AppState,
    folder: &str,
    filename_hint: &str,
    source_path: &Path,
) -> AppResult<StoredManagedImage> {
    let bytes = fs::read(source_path)?;
    let mime = infer_mime_for_file(source_path, filename_hint, &bytes);
    persist_image_bytes(state, folder, filename_hint, &bytes, mime)
}

pub(crate) fn persist_image_bytes(
    state: &AppState,
    folder: &str,
    filename_hint: &str,
    bytes: &[u8],
    mime: &str,
) -> AppResult<StoredManagedImage> {
    validate_image_bytes_for_mime(Some(mime), bytes)?;
    let dir = state.data_dir.join(folder);
    fs::create_dir_all(&dir)?;

    let ext = extension_for_image_mime(mime)
        .or_else(|| extension_from_filename(filename_hint))
        .unwrap_or("png");
    let raw_stem = if extension_from_filename(filename_hint).is_some() {
        Path::new(filename_hint)
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or(filename_hint)
    } else {
        filename_hint
    };
    let stem = safe_filename(raw_stem);
    let target = unique_file_path(&dir.join(format!("{stem}.{ext}")))?;
    write_managed_file_atomically(&target, bytes)?;

    let filename = target
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .ok_or_else(|| AppError::invalid_input("Stored image path is missing a filename"))?;
    Ok(StoredManagedImage {
        asset_url: file_path_asset_url(&target),
        absolute_path: target.to_string_lossy().to_string(),
        filename,
    })
}

fn infer_mime_for_file(source_path: &Path, filename_hint: &str, bytes: &[u8]) -> &'static str {
    let ext = source_path
        .file_name()
        .and_then(|value| value.to_str())
        .and_then(extension_from_filename)
        .or_else(|| extension_from_filename(filename_hint));
    if let Some(ext) = ext {
        return match ext {
            "png" => "image/png",
            "jpg" => "image/jpeg",
            "webp" => "image/webp",
            "gif" => "image/gif",
            "avif" => "image/avif",
            "svg" => "image/svg+xml",
            _ => "image/png",
        };
    }
    match image::guess_format(bytes) {
        Ok(ImageFormat::Png) => "image/png",
        Ok(ImageFormat::Jpeg) => "image/jpeg",
        Ok(ImageFormat::WebP) => "image/webp",
        Ok(ImageFormat::Gif) => "image/gif",
        Ok(ImageFormat::Avif) => "image/avif",
        _ => "image/png",
    }
}

fn resizable_avatar_format(mime: &str) -> Option<ImageFormat> {
    let base = mime
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    match base.as_str() {
        "image/png" => Some(ImageFormat::Png),
        "image/jpeg" | "image/jpg" => Some(ImageFormat::Jpeg),
        "image/webp" => Some(ImageFormat::WebP),
        _ => None,
    }
}

pub(crate) fn optimize_avatar_image_bytes(bytes: &[u8], mime: &str) -> AppResult<Vec<u8>> {
    let Some(output_format) = resizable_avatar_format(mime) else {
        return Ok(bytes.to_vec());
    };
    let reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|error| {
            AppError::with_details(
                INVALID_IMAGE_CODE,
                INVALID_IMAGE_MESSAGE,
                json!({ "detail": error.to_string() }),
            )
        })?;
    let image = reader.decode().map_err(|error| {
        AppError::with_details(
            INVALID_IMAGE_CODE,
            INVALID_IMAGE_MESSAGE,
            json!({ "detail": error.to_string() }),
        )
    })?;
    if image.width() <= MAX_STORED_AVATAR_EDGE && image.height() <= MAX_STORED_AVATAR_EDGE {
        return Ok(bytes.to_vec());
    }
    let resized = image.thumbnail(MAX_STORED_AVATAR_EDGE, MAX_STORED_AVATAR_EDGE);
    let mut output = Cursor::new(Vec::new());
    match output_format {
        ImageFormat::Jpeg => {
            DynamicImage::ImageRgb8(resized.to_rgb8())
                .write_to(&mut output, ImageFormat::Jpeg)
                .map_err(|error| {
                    AppError::new(
                        "avatar_resize_error",
                        format!("Failed to encode avatar JPEG: {error}"),
                    )
                })?;
        }
        format => {
            resized.write_to(&mut output, format).map_err(|error| {
                AppError::new(
                    "avatar_resize_error",
                    format!("Failed to encode avatar image: {error}"),
                )
            })?;
        }
    }
    Ok(output.into_inner())
}

pub(crate) fn optimize_managed_avatar_file(path: &Path) -> AppResult<bool> {
    let mime = match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => return Ok(false),
    };
    let bytes = fs::read(path)?;
    let Ok(reader) = ImageReader::new(Cursor::new(&bytes)).with_guessed_format() else {
        return Ok(false);
    };
    let Ok((width, height)) = reader.into_dimensions() else {
        return Ok(false);
    };
    if width <= MAX_STORED_AVATAR_EDGE && height <= MAX_STORED_AVATAR_EDGE {
        return Ok(false);
    }
    let Ok(resized) = optimize_avatar_image_bytes(&bytes, mime) else {
        return Ok(false);
    };
    write_managed_file_atomically(path, &resized)?;
    Ok(true)
}

pub(crate) fn file_path_asset_url(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let encoded = percent_encode_asset_path(&raw);
    if cfg!(windows) {
        format!("http://asset.localhost/{encoded}")
    } else {
        format!("asset://localhost/{encoded}")
    }
}

fn percent_encode_asset_path(value: &str) -> String {
    let mut encoded = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')'
            )
        {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

pub(crate) fn is_inline_image_data_url(value: &str) -> bool {
    value
        .trim_start()
        .get(..11)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("data:image/"))
}

pub(crate) fn remove_managed_record_file(
    state: &AppState,
    folder: &str,
    record: &Value,
    path_key: &str,
    filename_key: &str,
) {
    if let Err(error) =
        remove_managed_record_file_checked(state, folder, record, path_key, filename_key)
    {
        eprintln!("Warning: failed to remove managed file in {folder}: {error}");
    }
}

pub(crate) fn remove_managed_record_file_checked(
    state: &AppState,
    folder: &str,
    record: &Value,
    path_key: &str,
    filename_key: &str,
) -> AppResult<()> {
    let Some(path) =
        managed_record_path_in_dir(state, folder, record, path_key, filename_key, false)?
    else {
        return Ok(());
    };
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(AppError::new(
            "storage_file_delete_failed",
            format!("Failed to remove managed file {}: {error}", path.display()),
        )),
    }
}

pub(crate) fn remove_copied_file_path(path: Option<&str>, context: &str) {
    let Some(path) = path.map(str::trim).filter(|value| !value.is_empty()) else {
        return;
    };
    if let Err(error) = fs::remove_file(path) {
        if error.kind() != std::io::ErrorKind::NotFound {
            eprintln!("Warning: failed to remove {context} at {path}: {error}");
        }
    }
}

pub(crate) fn managed_record_file_path(
    state: &AppState,
    folder: &str,
    record: &Value,
    path_key: &str,
    filename_key: &str,
) -> AppResult<Option<PathBuf>> {
    managed_record_path_in_dir(state, folder, record, path_key, filename_key, true)
}

fn managed_record_path_in_dir(
    state: &AppState,
    folder: &str,
    record: &Value,
    path_key: &str,
    filename_key: &str,
    require_file: bool,
) -> AppResult<Option<PathBuf>> {
    let dir = state.data_dir.join(folder);
    if !dir.exists() {
        return Ok(None);
    }
    let Ok(canonical_dir) = fs::canonicalize(&dir) else {
        return Ok(None);
    };

    if let Some(raw_path) = record
        .get(path_key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let candidate = if Path::new(raw_path).is_absolute() {
            PathBuf::from(raw_path)
        } else {
            dir.join(raw_path)
        };
        if let Some(resolved) =
            resolve_managed_path_in_dir(&candidate, &canonical_dir, require_file)
        {
            return Ok(Some(resolved));
        }
    }

    if let Some(raw_filename) = record
        .get(filename_key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        if !raw_filename.contains(['/', '\\', '\0']) && raw_filename != "." && raw_filename != ".."
        {
            let candidate = dir.join(raw_filename);
            if let Some(resolved) =
                resolve_managed_path_in_dir(&candidate, &canonical_dir, require_file)
            {
                return Ok(Some(resolved));
            }
        }
    }

    Ok(None)
}

fn resolve_managed_path_in_dir(
    candidate: &Path,
    canonical_dir: &Path,
    require_file: bool,
) -> Option<PathBuf> {
    let canonical = fs::canonicalize(candidate).ok()?;
    if !canonical.starts_with(canonical_dir) || canonical == canonical_dir {
        return None;
    }
    if require_file && !canonical.is_file() {
        return None;
    }
    Some(canonical)
}

fn is_path_inside_dir(path: &Path, dir: &Path) -> bool {
    let Ok(canonical_path) = fs::canonicalize(path) else {
        return false;
    };
    let Ok(canonical_dir) = fs::canonicalize(dir) else {
        return false;
    };
    canonical_path.starts_with(canonical_dir)
}

pub(crate) fn gallery_file_path(state: &AppState, filename: &str) -> AppResult<Value> {
    if filename.is_empty()
        || filename == "."
        || filename == ".."
        || filename.contains(['/', '\\', ':', '\0'])
    {
        return Err(AppError::not_found("Gallery asset was not found"));
    }
    let gallery_dir = state.data_dir.join("gallery");
    let candidate = gallery_dir.join(filename);
    let metadata = fs::symlink_metadata(&candidate)
        .map_err(|_| AppError::not_found("Gallery asset was not found"))?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(AppError::not_found("Gallery asset was not found"));
    }
    if !is_path_inside_dir(&candidate, &gallery_dir) {
        return Err(AppError::not_found("Gallery asset was not found"));
    }
    Ok(json!({ "path": candidate.to_string_lossy() }))
}

pub(crate) fn decode_image_payload(value: &str, field_name: &str) -> AppResult<(String, Vec<u8>)> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(AppError::invalid_input(format!(
            "{field_name} image is required"
        )));
    }

    if trimmed
        .get(..5)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("data:"))
    {
        let rest = &trimmed[5..];
        let (meta, payload) = rest.split_once(',').ok_or_else(invalid_image_error)?;
        let mime = meta
            .split(';')
            .next()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(invalid_image_error)?
            .to_ascii_lowercase();
        let cleaned: String = payload
            .chars()
            .filter(|ch| !ch.is_ascii_whitespace())
            .collect();
        let bytes = general_purpose::STANDARD
            .decode(&cleaned)
            .map_err(|_| invalid_image_error())?;
        validate_image_bytes_for_mime(Some(&mime), &bytes)?;
        return Ok((mime, bytes));
    }

    let cleaned: String = trimmed
        .chars()
        .filter(|ch| !ch.is_ascii_whitespace())
        .collect();
    let bytes = general_purpose::STANDARD
        .decode(&cleaned)
        .map_err(|_| invalid_image_error())?;
    let mime = "image/png".to_string();
    validate_image_bytes_for_mime(Some(&mime), &bytes)?;
    Ok((mime, bytes))
}

pub(crate) fn validate_image_bytes_for_mime(mime: Option<&str>, bytes: &[u8]) -> AppResult<()> {
    if bytes.is_empty() {
        return Err(invalid_image_error());
    }
    let normalized_mime = mime.map(|value| {
        value
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase()
    });
    if let Some(ref base) = normalized_mime {
        if !base.starts_with("image/") {
            return Err(invalid_image_error());
        }
        if base == "image/svg+xml" {
            let text = std::str::from_utf8(bytes).map_err(|_| invalid_image_error())?;
            if !text_has_svg_root(text) || svg_contains_active_content(text) {
                return Err(invalid_image_error());
            }
            return Ok(());
        }
    }

    if image::guess_format(bytes).is_ok() {
        return Ok(());
    }

    if normalized_mime.is_none() {
        if let Ok(text) = std::str::from_utf8(bytes) {
            if text_has_svg_root(text) && !svg_contains_active_content(text) {
                return Ok(());
            }
        }
    }

    Err(invalid_image_error())
}

fn text_has_svg_root(text: &str) -> bool {
    let mut rest = text.trim_start_matches('\u{feff}').trim_start();
    loop {
        if let Some(after) = rest.strip_prefix("<?") {
            let Some(end) = after.find("?>") else {
                return false;
            };
            rest = after[end + 2..].trim_start();
        } else if let Some(after) = rest.strip_prefix("<!--") {
            let Some(end) = after.find("-->") else {
                return false;
            };
            rest = after[end + 3..].trim_start();
        } else if rest.starts_with("<!") {
            let Some(end) = rest.find('>') else {
                return false;
            };
            rest = rest[end + 1..].trim_start();
        } else {
            break;
        }
    }
    let Some(after) = rest
        .get(..4)
        .filter(|head| head.eq_ignore_ascii_case("<svg"))
        .map(|_| &rest[4..])
    else {
        return false;
    };
    after.is_empty() || after.starts_with(['>', '/']) || after.starts_with(char::is_whitespace)
}

fn decode_xml_numeric_entities(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' && i + 2 < bytes.len() && bytes[i + 1] == b'#' {
            let start = i + 2;
            let (is_hex, digits_start) = if matches!(bytes[start], b'x' | b'X') {
                (true, start + 1)
            } else {
                (false, start)
            };
            let mut j = digits_start;
            while j < bytes.len()
                && ((is_hex && bytes[j].is_ascii_hexdigit())
                    || (!is_hex && bytes[j].is_ascii_digit()))
                && j - digits_start < 8
            {
                j += 1;
            }
            if j > digits_start {
                let digits = &input[digits_start..j];
                let radix = if is_hex { 16 } else { 10 };
                let consumed_end = if j < bytes.len() && bytes[j] == b';' {
                    j + 1
                } else {
                    j
                };
                if let Ok(code) = u32::from_str_radix(digits, radix) {
                    if let Some(ch) = char::from_u32(code) {
                        out.push(ch);
                        i = consumed_end;
                        continue;
                    }
                }
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn compact_ascii_lowercase(input: &str) -> String {
    input
        .chars()
        .filter(|ch| !ch.is_ascii_whitespace() && !ch.is_control())
        .map(|ch| ch.to_ascii_lowercase())
        .collect()
}

fn contains_dangerous_uri_scheme(input: &str) -> bool {
    let compacted = compact_ascii_lowercase(input);
    const FORBIDDEN_SCHEMES: &[&str] = &[
        "javascript:",
        "vbscript:",
        "data:text/html",
        "data:image/svg+xml",
        "data:application/xhtml+xml",
    ];
    FORBIDDEN_SCHEMES
        .iter()
        .any(|needle| compacted.contains(needle))
}

fn svg_contains_active_content(text: &str) -> bool {
    let decoded = decode_xml_numeric_entities(text);
    for candidate in [text, decoded.as_str()] {
        let lower = candidate.to_ascii_lowercase();
        if lower.contains("<!entity") || lower.contains("<?xml-stylesheet") {
            return true;
        }
        if contains_dangerous_uri_scheme(candidate) {
            return true;
        }
    }

    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'<' {
            i += 1;
            continue;
        }
        if text[i..].starts_with("<!--") {
            let Some(end) = text[i + 4..].find("-->") else {
                return true;
            };
            i += 4 + end + 3;
            continue;
        }
        if text[i..].starts_with("<![CDATA[") {
            let Some(end) = text[i + 9..].find("]]>") else {
                return true;
            };
            i += 9 + end + 3;
            continue;
        }
        if text[i..].starts_with("<?") {
            let Some(end) = text[i + 2..].find("?>") else {
                return true;
            };
            i += 2 + end + 2;
            continue;
        }
        if text[i..].starts_with("<!") {
            let mut j = i + 2;
            let mut quote: Option<u8> = None;
            while j < bytes.len() {
                match quote {
                    Some(q) if bytes[j] == q => quote = None,
                    None if matches!(bytes[j], b'"' | b'\'') => quote = Some(bytes[j]),
                    None if bytes[j] == b'>' => break,
                    _ => {}
                }
                j += 1;
            }
            if j >= bytes.len() {
                return true;
            }
            i = j + 1;
            continue;
        }

        // Start or closing tag
        let tag_start = i;
        let mut name_start = i + 1;
        let is_closing = name_start < bytes.len() && bytes[name_start] == b'/';
        if is_closing {
            name_start += 1;
        }
        while name_start < bytes.len() && bytes[name_start].is_ascii_whitespace() {
            name_start += 1;
        }
        let mut name_end = name_start;
        while name_end < bytes.len()
            && !bytes[name_end].is_ascii_whitespace()
            && !matches!(bytes[name_end], b'>' | b'/')
        {
            name_end += 1;
        }

        let raw_tag_name = &text[name_start..name_end];
        let local_tag_name = raw_tag_name
            .rsplit(':')
            .next()
            .unwrap_or(raw_tag_name)
            .to_ascii_lowercase();

        if matches!(
            local_tag_name.as_str(),
            "script" | "foreignobject" | "iframe" | "embed" | "object" | "applet" | "meta" | "base"
        ) {
            return true;
        }

        // Scan attributes inside tag up to unquoted '>'
        let mut j = name_end;
        let mut quote: Option<u8> = None;
        while j < bytes.len() {
            match quote {
                Some(q) => {
                    if bytes[j] == q {
                        quote = None;
                    }
                    j += 1;
                }
                None => {
                    if bytes[j] == b'>' {
                        break;
                    }
                    if matches!(bytes[j], b'"' | b'\'') {
                        quote = Some(bytes[j]);
                        j += 1;
                        continue;
                    }
                    if bytes[j].is_ascii_whitespace() || matches!(bytes[j], b'/' | b'=') {
                        j += 1;
                        continue;
                    }
                    // Attribute name outside quotes
                    let attr_start = j;
                    while j < bytes.len()
                        && !bytes[j].is_ascii_whitespace()
                        && !matches!(bytes[j], b'=' | b'>' | b'/' | b'"' | b'\'')
                    {
                        j += 1;
                    }
                    if j == attr_start {
                        j += 1;
                        continue;
                    }
                    let attr_name = &text[attr_start..j];
                    let mut eq_pos = j;
                    while eq_pos < bytes.len() && bytes[eq_pos].is_ascii_whitespace() {
                        eq_pos += 1;
                    }
                    let has_equals = eq_pos < bytes.len() && bytes[eq_pos] == b'=';
                    if !is_closing && has_equals && is_event_handler_attr(attr_name) {
                        return true;
                    }
                }
            }
        }
        if j >= bytes.len() {
            return true;
        }

        if !is_closing && matches!(local_tag_name.as_str(), "animate" | "set") {
            let tag_slice = &text[tag_start..=j];
            let decoded_tag = decode_xml_numeric_entities(tag_slice);
            if tag_slice.to_ascii_lowercase().contains("href")
                || decoded_tag.to_ascii_lowercase().contains("href")
            {
                return true;
            }
        }

        i = j + 1;
    }

    false
}

fn is_event_handler_attr(attr_name: &str) -> bool {
    let local = attr_name
        .rsplit(':')
        .next()
        .unwrap_or(attr_name)
        .to_ascii_lowercase();
    local.len() > 2
        && local.starts_with("on")
        && local[2..].bytes().all(|byte| byte.is_ascii_alphabetic())
}

pub(crate) fn extension_for_image_mime(mime: &str) -> Option<&'static str> {
    let base = mime
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    match base.as_str() {
        "image/jpeg" | "image/jpg" => Some("jpg"),
        "image/webp" => Some("webp"),
        "image/gif" => Some("gif"),
        "image/avif" => Some("avif"),
        "image/png" => Some("png"),
        "image/svg+xml" => Some("svg"),
        _ => None,
    }
}

pub(crate) fn extension_from_filename(filename: &str) -> Option<&'static str> {
    let ext = Path::new(filename)
        .extension()
        .and_then(|value| value.to_str())?
        .trim()
        .to_ascii_lowercase();
    match ext.as_str() {
        "jpg" | "jpeg" => Some("jpg"),
        "webp" => Some("webp"),
        "gif" => Some("gif"),
        "avif" => Some("avif"),
        "png" => Some("png"),
        "svg" => Some("svg"),
        _ => None,
    }
}

pub(crate) fn safe_filename(value: &str) -> String {
    let cleaned: String = value
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-') {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('_');
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.chars().all(|ch| ch == '.')
    {
        new_id()
    } else {
        trimmed.to_string()
    }
}

pub(crate) fn unique_file_path(target: &Path) -> AppResult<PathBuf> {
    if !target.exists() {
        return Ok(target.to_path_buf());
    }
    let parent = target.parent().unwrap_or_else(|| Path::new(""));
    let stem = target
        .file_stem()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
        .unwrap_or("image");
    let ext = target
        .extension()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
        .map(|value| format!(".{value}"))
        .unwrap_or_default();

    for index in 1..=9999 {
        let candidate = parent.join(format!("{stem}-{index}{ext}"));
        if !candidate.exists() {
            return Ok(candidate);
        }
    }
    Err(AppError::invalid_input("Could not allocate image filename"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("de-koi-media-uploads-{label}-{nonce}"));
        if dir.exists() {
            let _ = fs::remove_dir_all(&dir);
        }
        AppState::from_data_dir(dir, Vec::new()).expect("test app state should initialize")
    }

    fn png_bytes(width: u32, height: u32) -> Vec<u8> {
        let image = RgbaImage::from_pixel(width, height, Rgba([60, 120, 200, 255]));
        let mut cursor = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(image)
            .write_to(&mut cursor, ImageFormat::Png)
            .expect("test png should encode");
        cursor.into_inner()
    }

    #[test]
    fn validate_image_bytes_accepts_safe_raster_and_svg() {
        let png = png_bytes(8, 8);
        assert!(validate_image_bytes_for_mime(Some("image/png"), &png).is_ok());

        let safe_svg = br##"<?xml version="1.0" encoding="UTF-8"?>
            <!-- harmless comment -->
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
                <rect x="0" y="0" width="24" height="24" fill="#336699" />
                <path d="M0 0 L10 10" stroke="none" />
                <text>hello onclick world</text>
            </svg>"##;
        assert!(validate_image_bytes_for_mime(Some("image/svg+xml"), safe_svg).is_ok());
    }

    #[test]
    fn validate_image_bytes_rejects_empty_corrupt_and_svg_active_content() {
        let err = validate_image_bytes_for_mime(Some("image/png"), &[])
            .expect_err("empty bytes must fail");
        assert_eq!(err.code, INVALID_IMAGE_CODE);

        let err = validate_image_bytes_for_mime(Some("image/png"), b"not an image")
            .expect_err("invalid raster bytes must fail");
        assert_eq!(err.code, INVALID_IMAGE_CODE);

        let malicious_svgs: &[&[u8]] = &[
            br#"<svg><script>alert(1)</script></svg>"#,
            br#"<svg xmlns:s="http://www.w3.org/2000/svg"><s:script>alert(1)</s:script></svg>"#,
            br#"<svg><foreignObject><div>hi</div></foreignObject></svg>"#,
            br#"<svg onload="alert(1)"></svg>"#,
            br#"<svg><rect onclick = "alert(1)" /></svg>"#,
            br#"<svg><a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;:alert(1)">x</a></svg>"#,
            br#"<svg><a href="java&#x09;script:alert(1)">x</a></svg>"#,
            br#"<svg><a href="data:text/html,<script>alert(1)</script>">x</a></svg>"#,
            br#"<svg><animate href="javascript:alert(1)" /></svg>"#,
            br#"<svg><set attributeName="&#104;ref" to="x" /></svg>"#,
            br#"<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg>&xxe;</svg>"#,
            br#"<?xml-stylesheet type="text/xsl" href="evil.xsl"?><svg></svg>"#,
            br#"<svg><!-- unclosed comment</svg>"#,
            br#"<html><svg></svg></html>"#,
        ];

        for payload in malicious_svgs {
            let err = validate_image_bytes_for_mime(Some("image/svg+xml"), payload)
                .expect_err("active SVG payload must be rejected");
            assert_eq!(err.code, INVALID_IMAGE_CODE);
        }
    }

    #[test]
    fn optimize_avatar_resizes_large_images_and_keeps_small_or_unsupported() {
        let large = png_bytes(2048, 1024);
        let resized =
            optimize_avatar_image_bytes(&large, "image/png").expect("large png should resize");
        let dims = ImageReader::new(Cursor::new(&resized))
            .with_guessed_format()
            .expect("format should guess")
            .into_dimensions()
            .expect("dimensions should read");
        assert_eq!(dims, (1024, 512));

        let small = png_bytes(64, 48);
        let untouched =
            optimize_avatar_image_bytes(&small, "image/png").expect("small png should pass");
        assert_eq!(untouched, small);

        let svg = b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>";
        let svg_out =
            optimize_avatar_image_bytes(svg, "image/svg+xml").expect("svg should pass untouched");
        assert_eq!(svg_out, svg);

        let truncated_err = optimize_avatar_image_bytes(b"\x89PNG\r\n\x1a\n", "image/png")
            .expect_err("truncated png should fail with invalid_image");
        assert_eq!(truncated_err.code, INVALID_IMAGE_CODE);
        assert_eq!(truncated_err.message, INVALID_IMAGE_MESSAGE);
        assert!(truncated_err
            .details
            .as_ref()
            .and_then(|value| value.get("detail"))
            .and_then(Value::as_str)
            .is_some());
    }

    #[test]
    fn optimize_managed_avatar_file_resizes_in_place() {
        let state = test_state("optimize-file");
        let file = state.data_dir.join("large-avatar.png");
        fs::write(&file, png_bytes(1600, 800)).expect("fixture should write");

        assert!(optimize_managed_avatar_file(&file).expect("should optimize"));
        assert_eq!(
            image::image_dimensions(&file).expect("resized dims should read"),
            (1024, 512)
        );
        assert!(!optimize_managed_avatar_file(&file).expect("already small should be false"));

        let _ = fs::remove_dir_all(&state.data_dir);
    }

    #[test]
    fn gallery_file_path_enforces_containment_and_rejects_traversal() {
        let state = test_state("gallery-path");
        let gallery_dir = state.data_dir.join("gallery");
        fs::create_dir_all(&gallery_dir).expect("gallery dir should create");
        let file = gallery_dir.join("scene.png");
        fs::write(&file, png_bytes(4, 4)).expect("scene fixture should write");

        let resolved = gallery_file_path(&state, "scene.png").expect("valid file should resolve");
        assert_eq!(
            resolved.get("path").and_then(Value::as_str),
            Some(file.to_string_lossy().as_ref())
        );

        for invalid in [
            "",
            ".",
            "..",
            "../secret.png",
            "sub/scene.png",
            "sub\\scene.png",
            "C:scene.png",
            "scene\0.png",
            "missing.png",
        ] {
            let err = gallery_file_path(&state, invalid)
                .expect_err("invalid gallery path should be rejected");
            assert_eq!(err.code, "not_found");
        }

        let _ = fs::remove_dir_all(&state.data_dir);
    }

    #[test]
    fn managed_record_file_path_rejects_paths_outside_folder() {
        let state = test_state("record-containment");
        let managed_dir = state.data_dir.join("gallery");
        fs::create_dir_all(&managed_dir).expect("gallery dir should create");
        let inside = managed_dir.join("inside.png");
        let outside = state.data_dir.join("outside.png");
        fs::write(&inside, png_bytes(2, 2)).expect("inside fixture should write");
        fs::write(&outside, png_bytes(2, 2)).expect("outside fixture should write");

        let inside_record = json!({
            "filePath": inside.to_string_lossy(),
            "filename": "inside.png"
        });
        assert!(managed_record_file_path(
            &state,
            "gallery",
            &inside_record,
            "filePath",
            "filename"
        )
        .expect("containment check should succeed")
        .is_some());

        let outside_record = json!({
            "filePath": outside.to_string_lossy(),
            "filename": "../outside.png"
        });
        assert!(managed_record_file_path(
            &state,
            "gallery",
            &outside_record,
            "filePath",
            "filename"
        )
        .expect("containment check should succeed")
        .is_none());

        let _ = fs::remove_dir_all(&state.data_dir);
    }

    #[test]
    fn file_path_asset_url_uses_platform_prefix_and_percent_encodes() {
        let url = file_path_asset_url(Path::new("/tmp/my folder/a+b#1.png"));
        if cfg!(windows) {
            assert!(url.starts_with("http://asset.localhost/"));
        } else {
            assert!(url.starts_with("asset://localhost/"));
        }
        assert!(url.contains("%20"));
        assert!(url.contains("%2B"));
        assert!(url.contains("%23"));
        assert!(url.ends_with("1.png"));
    }

    #[test]
    fn decode_image_payload_handles_data_url_and_raw_base64() {
        let png = png_bytes(4, 4);
        let b64 = general_purpose::STANDARD.encode(&png);
        let data_url = format!("DATA:image/png;base64,{b64}");

        let (mime, decoded) = decode_image_payload(&data_url, "avatar").expect("data url ok");
        assert_eq!(mime, "image/png");
        assert_eq!(decoded, png);

        let (raw_mime, raw_decoded) = decode_image_payload(&b64, "avatar").expect("raw b64 ok");
        assert_eq!(raw_mime, "image/png");
        assert_eq!(raw_decoded, png);
    }

    #[test]
    fn remove_managed_record_file_checked_reports_directory_delete_failure() {
        let state = test_state("remove-checked-dir");
        let managed_dir = state.data_dir.join("gallery");
        let dir_target = managed_dir.join("rollback-file-failure.png");
        fs::create_dir_all(&dir_target).expect("directory fixture should create");

        let record = json!({
            "filePath": dir_target.to_string_lossy(),
            "filename": "rollback-file-failure.png"
        });

        // managed_record_file_path still only resolves regular files
        assert!(
            managed_record_file_path(&state, "gallery", &record, "filePath", "filename")
                .expect("file lookup should succeed")
                .is_none()
        );

        // remove_managed_record_file_checked attempts removal and reports failure
        let err =
            remove_managed_record_file_checked(&state, "gallery", &record, "filePath", "filename")
                .expect_err("deleting a directory via remove_file must report cleanup failure");
        assert_eq!(err.code, "storage_file_delete_failed");
        assert!(dir_target.is_dir());

        // Pointing at the managed folder itself must be ignored safely
        let root_record = json!({ "filePath": managed_dir.to_string_lossy() });
        remove_managed_record_file_checked(&state, "gallery", &root_record, "filePath", "filename")
            .expect("managed root directory itself must not be removed");
        assert!(managed_dir.is_dir());

        let _ = fs::remove_dir_all(&state.data_dir);
    }

    #[test]
    fn persist_avatar_image_upload_uses_explicit_filename_but_not_npc_name() {
        let state = test_state("avatar-filename-hint");
        let b64 = general_purpose::STANDARD.encode(png_bytes(8, 8));
        let data_url = format!("data:image/png;base64,{b64}");

        let with_filename = persist_avatar_image_upload(
            &state,
            "avatars/characters",
            "char-1",
            &json!({ "avatar": data_url, "filename": "first.png" }),
            "avatar",
        )
        .expect("upload with filename should succeed");
        assert_eq!(with_filename.filename, "first.png");

        let with_npc_name_only = persist_avatar_image_upload(
            &state,
            "avatars/npc",
            "chat-1-Innkeeper",
            &json!({ "avatar": data_url, "name": "Innkeeper" }),
            "avatar",
        )
        .expect("npc upload without filename should succeed");
        assert!(
            with_npc_name_only.filename.starts_with("chat-1-Innkeeper-"),
            "NPC avatar without explicit filename must keep chat-id+name prefix, got {}",
            with_npc_name_only.filename
        );

        let _ = fs::remove_dir_all(&state.data_dir);
    }
}
