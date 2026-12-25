use super::*;
use std::io::Cursor;
use std::path::{Path, PathBuf};

const MAX_STORED_AVATAR_EDGE: u32 = 1024;

pub(crate) struct StoredManagedImage {
    pub(crate) asset_url: String,
    pub(crate) absolute_path: String,
    pub(crate) filename: String,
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
    let image = body
        .get(field_name)
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| AppError::invalid_input(format!("{field_name} is required")))?;
    let (mime, bytes) = decode_image_payload(image, field_name)?;
    let bytes = if optimize_avatar {
        match optimize_avatar_image_bytes(&bytes, &mime) {
            Ok(optimized) => optimized,
            Err(error) => {
                log::warn!(
                    "skipping avatar resize during upload because it could not be decoded: {error}"
                );
                bytes
            }
        }
    } else {
        bytes
    };
    let ext = extension_for_image_mime(&mime)
        .or_else(|| {
            body.get("filename")
                .and_then(Value::as_str)
                .and_then(extension_from_filename)
        })
        .unwrap_or("png");
    let filename = body
        .get("filename")
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .map(safe_filename)
        .unwrap_or_else(|| format!("{}-{}.{}", safe_filename(id), now_millis(), ext));
    let dir = state.data_dir.join(folder);
    fs::create_dir_all(&dir)?;
    let target = unique_file_path(&dir.join(&filename))?;
    write_managed_file_atomically(&target, &bytes)?;
    stored_managed_image(target)
}

pub(crate) fn persist_image_file_copy(
    state: &AppState,
    folder: &str,
    filename_hint: &str,
    source_path: &Path,
) -> AppResult<StoredManagedImage> {
    let bytes = fs::read(source_path)?;
    let ext = source_path
        .file_name()
        .and_then(|value| value.to_str())
        .and_then(extension_from_filename)
        .unwrap_or("png");
    let mime = (ext == "svg").then_some("image/svg+xml");
    validate_image_bytes_for_mime(mime, &bytes)?;
    let dir = state.data_dir.join(folder);
    fs::create_dir_all(&dir)?;
    let filename = managed_image_filename(filename_hint, ext);
    let target = unique_file_path(&dir.join(filename))?;
    write_managed_file_atomically(&target, &bytes)?;
    stored_managed_image(target)
}

pub(crate) fn persist_image_bytes(
    state: &AppState,
    folder: &str,
    filename_hint: &str,
    bytes: &[u8],
    mime: &str,
) -> AppResult<StoredManagedImage> {
    validate_image_bytes_for_mime(Some(mime), bytes)?;
    let ext = extension_for_image_mime(mime).unwrap_or("png");
    let dir = state.data_dir.join(folder);
    fs::create_dir_all(&dir)?;
    let filename = managed_image_filename(filename_hint, ext);
    let target = unique_file_path(&dir.join(filename))?;
    write_managed_file_atomically(&target, bytes)?;
    stored_managed_image(target)
}

pub(crate) fn optimize_avatar_image_bytes(bytes: &[u8], mime: &str) -> AppResult<Vec<u8>> {
    let Some(format) = avatar_resize_format_for_mime(mime) else {
        return Ok(bytes.to_vec());
    };
    let image = image::load_from_memory(bytes).map_err(|error| {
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
    let mut buffer = Cursor::new(Vec::new());
    resized
        .write_to(&mut buffer, format)
        .map_err(|error| AppError::new("avatar_resize_error", error.to_string()))?;
    Ok(buffer.into_inner())
}

pub(crate) fn optimize_managed_avatar_file(path: &Path) -> AppResult<bool> {
    let Some(mime) = avatar_resize_mime_for_extension(path) else {
        return Ok(false);
    };
    let bytes = fs::read(path)?;
    let optimized = match optimize_avatar_image_bytes(&bytes, mime) {
        Ok(optimized) => optimized,
        Err(error) => {
            log::warn!(
                "skipping avatar resize for {} because it could not be decoded: {error}",
                path.display()
            );
            return Ok(false);
        }
    };
    if optimized == bytes {
        return Ok(false);
    }
    let filename = path
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "avatar".to_string());
    let temp = path.with_file_name(format!(".{filename}.{}.tmp", new_id()));
    fs::write(&temp, optimized)?;
    replace_file(&temp, path)?;
    Ok(true)
}

fn avatar_resize_format_for_mime(mime: &str) -> Option<image::ImageFormat> {
    match mime.to_ascii_lowercase().as_str() {
        "image/png" => Some(image::ImageFormat::Png),
        "image/jpeg" | "image/jpg" => Some(image::ImageFormat::Jpeg),
        "image/webp" => Some(image::ImageFormat::WebP),
        _ => None,
    }
}

fn avatar_resize_mime_for_extension(path: &Path) -> Option<&'static str> {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

fn replace_file(temp: &Path, target: &Path) -> std::io::Result<()> {
    match fs::rename(temp, target) {
        Ok(()) => Ok(()),
        Err(_) if target.exists() => {
            fs::remove_file(target)?;
            fs::rename(temp, target)
        }
        Err(error) => Err(error),
    }
}

fn stored_managed_image(target: PathBuf) -> AppResult<StoredManagedImage> {
    let filename = target
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .ok_or_else(|| AppError::invalid_input("Managed image path is missing a filename"))?;
    Ok(StoredManagedImage {
        asset_url: file_path_asset_url(&target),
        absolute_path: target.to_string_lossy().to_string(),
        filename,
    })
}

fn managed_image_filename(filename_hint: &str, fallback_ext: &str) -> String {
    let filename = safe_filename(filename_hint);
    if Path::new(&filename).extension().is_some() {
        filename
    } else {
        format!("{filename}.{fallback_ext}")
    }
}

pub(crate) fn file_path_asset_url(path: &Path) -> String {
    let encoded = percent_encode_asset_path(&path.to_string_lossy());
    if cfg!(windows) {
        format!("http://asset.localhost/{encoded}")
    } else {
        format!("asset://localhost/{encoded}")
    }
}

pub(crate) fn is_inline_image_data_url(value: &str) -> bool {
    const DATA_IMAGE_PREFIX: &[u8] = b"data:image/";
    value
        .trim_start()
        .as_bytes()
        .get(..DATA_IMAGE_PREFIX.len())
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case(DATA_IMAGE_PREFIX))
}

fn percent_encode_asset_path(value: &str) -> String {
    let mut encoded = String::new();
    for byte in value.as_bytes() {
        match *byte {
            b'A'..=b'Z'
            | b'a'..=b'z'
            | b'0'..=b'9'
            | b'-'
            | b'_'
            | b'.'
            | b'!'
            | b'~'
            | b'*'
            | b'\''
            | b'('
            | b')' => encoded.push(*byte as char),
            _ => encoded.push_str(&format!("%{byte:02X}")),
        }
    }
    encoded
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
        let record_id = record
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("<unknown>");
        eprintln!("warn: failed to remove managed file for {folder}/{record_id}: {error}");
    }
}

pub(crate) fn remove_managed_record_file_checked(
    state: &AppState,
    folder: &str,
    record: &Value,
    path_key: &str,
    filename_key: &str,
) -> AppResult<()> {
    let Some(path) = managed_record_file_path(state, folder, record, path_key, filename_key)?
    else {
        return Ok(());
    };
    fs::remove_file(&path).map_err(|error| {
        AppError::new(
            "storage_file_delete_failed",
            format!(
                "failed to remove managed file at {}: {error}",
                path.display()
            ),
        )
    })
}

pub(crate) fn remove_copied_file_path(path: Option<&str>, context: &str) {
    let Some(path) = path else {
        return;
    };
    if let Err(error) = fs::remove_file(path) {
        log::warn!("could not remove {context} at {path}: {error}");
    }
}

pub(crate) fn managed_record_file_path(
    state: &AppState,
    folder: &str,
    record: &Value,
    path_key: &str,
    filename_key: &str,
) -> AppResult<Option<PathBuf>> {
    let managed_dir = state.data_dir.join(folder);
    if let Some(path) = record
        .get(path_key)
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
    {
        let raw_path = PathBuf::from(path);
        if let Some(candidate) = managed_file_candidate(raw_path.clone(), &managed_dir)? {
            return Ok(Some(candidate));
        }
        if raw_path.is_relative() {
            if let Some(candidate) =
                managed_file_candidate(managed_dir.join(safe_filename(path)), &managed_dir)?
            {
                return Ok(Some(candidate));
            }
        }
    }
    let Some(filename) = record
        .get(filename_key)
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
    else {
        return Ok(None);
    };
    managed_file_candidate(managed_dir.join(safe_filename(filename)), &managed_dir)
}

pub(crate) fn gallery_file_path(state: &AppState, filename: &str) -> AppResult<Value> {
    let filename = checked_gallery_filename(filename)?;
    let managed_dir = state.data_dir.join("gallery");
    let path = managed_dir.join(filename);
    let metadata = fs::symlink_metadata(&path).map_err(|error| match error.kind() {
        std::io::ErrorKind::NotFound => AppError::not_found("Gallery asset was not found"),
        _ => AppError::from(error),
    })?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(AppError::not_found("Gallery asset was not found"));
    }
    if !is_path_inside_dir(&path, &managed_dir)? {
        return Err(AppError::not_found("Gallery asset was not found"));
    }
    Ok(json!({ "path": path.to_string_lossy() }))
}

fn checked_gallery_filename(filename: &str) -> AppResult<String> {
    let filename = filename.trim();
    if filename.is_empty()
        || filename == "."
        || filename == ".."
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains(':')
        || filename.contains('\0')
    {
        return Err(AppError::not_found("Gallery asset was not found"));
    }
    Ok(filename.to_string())
}

fn managed_file_candidate(candidate: PathBuf, managed_dir: &Path) -> AppResult<Option<PathBuf>> {
    if !candidate.exists() {
        return Ok(None);
    }
    if !is_path_inside_dir(&candidate, managed_dir)? {
        return Ok(None);
    }
    Ok(Some(candidate))
}

fn is_path_inside_dir(path: &Path, dir: &Path) -> AppResult<bool> {
    let dir = match fs::canonicalize(dir) {
        Ok(dir) => dir,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(AppError::from(error)),
    };
    let path = match fs::canonicalize(path) {
        Ok(path) => path,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(AppError::from(error)),
    };
    Ok(path.starts_with(dir))
}

pub(crate) fn decode_image_payload(value: &str, field_name: &str) -> AppResult<(String, Vec<u8>)> {
    if let Some((header, payload)) = value.split_once(',') {
        let header = header.trim_start();
        if header
            .get(..5)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("data:"))
        {
            let mime = header[5..]
                .split(';')
                .next()
                .filter(|value| !value.trim().is_empty())
                .unwrap_or("image/png")
                .to_string();
            let bytes = general_purpose::STANDARD.decode(payload).map_err(|error| {
                AppError::invalid_input(format!("Invalid {field_name} data: {error}"))
            })?;
            validate_image_bytes_for_mime(Some(&mime), &bytes)?;
            return Ok((mime, bytes));
        }
    }
    let bytes = general_purpose::STANDARD
        .decode(value)
        .map_err(|error| AppError::invalid_input(format!("Invalid {field_name} data: {error}")))?;
    validate_image_bytes_for_mime(Some("image/png"), &bytes)?;
    Ok(("image/png".to_string(), bytes))
}

/// A picked file that isn't a usable image. The message is shown to the user as is (code `invalid_image`).
const INVALID_IMAGE_CODE: &str = "invalid_image";
const INVALID_IMAGE_MESSAGE: &str =
    "That file isn't an image De-Koi can use. Pick a PNG, JPG, WEBP or GIF file.";

fn invalid_image_error() -> AppError {
    AppError::new(INVALID_IMAGE_CODE, INVALID_IMAGE_MESSAGE)
}

pub(crate) fn validate_image_bytes_for_mime(mime: Option<&str>, bytes: &[u8]) -> AppResult<()> {
    if bytes.is_empty() {
        return Err(invalid_image_error());
    }
    if mime.is_some_and(|value| value.eq_ignore_ascii_case("image/svg+xml")) {
        if bytes_have_svg_root(bytes) {
            return Ok(());
        }
        return Err(invalid_image_error());
    }
    image::guess_format(bytes)
        .map(|_| ())
        .map_err(|_| invalid_image_error())
}

fn bytes_have_svg_root(bytes: &[u8]) -> bool {
    let Ok(text) = std::str::from_utf8(bytes) else {
        return false;
    };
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
    let valid_root =
        after.is_empty() || after.starts_with(['>', '/']) || after.starts_with(char::is_whitespace);
    valid_root && !svg_contains_active_content(text)
}

fn decode_xml_numeric_entities(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' && i + 2 < bytes.len() && bytes[i + 1] == b'#' {
            if let Some(semi_rel) = input[i + 2..].find(';') {
                if semi_rel > 0 && semi_rel <= 10 {
                    let body = &input[i + 2..i + 2 + semi_rel];
                    let code = if let Some(hex) =
                        body.strip_prefix('x').or_else(|| body.strip_prefix('X'))
                    {
                        u32::from_str_radix(hex, 16).ok()
                    } else {
                        body.parse::<u32>().ok()
                    };
                    if let Some(ch) = code.and_then(char::from_u32) {
                        out.push(ch);
                        i += 2 + semi_rel + 1;
                        continue;
                    }
                }
            }
        }
        if let Some(ch) = input[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    out
}

fn tag_has_event_handler_attr(tag_lower: &str) -> bool {
    let bytes = tag_lower.as_bytes();
    let mut i = 0;
    let mut quote: Option<u8> = None;
    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        if b == b'"' || b == b'\'' {
            quote = Some(b);
            i += 1;
            continue;
        }
        let prev_is_delim = i > 0 && (bytes[i - 1].is_ascii_whitespace() || bytes[i - 1] == b'/');
        if prev_is_delim && i + 2 < bytes.len() && bytes[i] == b'o' && bytes[i + 1] == b'n' {
            let mut end = i + 2;
            while end < bytes.len() && bytes[end].is_ascii_alphabetic() {
                end += 1;
            }
            if end > i + 2 {
                let mut eq = end;
                while eq < bytes.len() && bytes[eq].is_ascii_whitespace() {
                    eq += 1;
                }
                if eq < bytes.len() && bytes[eq] == b'=' {
                    return true;
                }
            }
        }
        i += 1;
    }
    false
}

fn svg_contains_active_content(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    if lower.contains("<!entity") || lower.contains("<?xml-stylesheet") {
        return true;
    }
    let decoded_lower = decode_xml_numeric_entities(&lower);
    let compact: String = decoded_lower
        .chars()
        .filter(|ch| !ch.is_ascii_control() && !ch.is_ascii_whitespace())
        .collect();
    for forbidden in [
        "javascript:",
        "vbscript:",
        "data:text/html",
        "data:image/svg+xml",
        "data:application/xhtml+xml",
    ] {
        if decoded_lower.contains(forbidden) || compact.contains(forbidden) {
            return true;
        }
    }
    // Scan each XML tag `<...>` so namespaced elements (`<s:script>`, `<s:foreignObject>`, etc.)
    // and inline event handlers are caught without falsely matching `<text>one=1</text>` or
    // unrelated `<linearGradient xlink:href="#grad"/>` alongside `<animateTransform>`.
    let bytes = lower.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'<' {
            i += 1;
            continue;
        }
        // Skip XML comments `<!-- ... -->`
        if lower[i..].starts_with("<!--") {
            if let Some(end_rel) = lower[i + 4..].find("-->") {
                i += 4 + end_rel + 3;
                continue;
            }
            return true;
        }
        // Find end of tag respecting attribute quotes
        let mut j = i + 1;
        let mut quote: Option<u8> = None;
        while j < bytes.len() {
            let b = bytes[j];
            if let Some(q) = quote {
                if b == q {
                    quote = None;
                }
            } else if b == b'"' || b == b'\'' {
                quote = Some(b);
            } else if b == b'>' {
                break;
            }
            j += 1;
        }
        let tag = &lower[i + 1..j.min(bytes.len())];
        let trimmed = tag.trim_start();
        if !trimmed.starts_with('/') && !trimmed.starts_with('!') && !trimmed.starts_with('?') {
            let name_end = trimmed
                .find(|ch: char| ch.is_ascii_whitespace() || ch == '/' || ch == '>')
                .unwrap_or(trimmed.len());
            let full_name = &trimmed[..name_end];
            let local_name = full_name
                .rsplit_once(':')
                .map(|(_, local)| local)
                .unwrap_or(full_name);
            if matches!(
                local_name,
                "script"
                    | "foreignobject"
                    | "iframe"
                    | "embed"
                    | "object"
                    | "applet"
                    | "meta"
                    | "base"
            ) {
                return true;
            }
            if tag_has_event_handler_attr(trimmed) {
                return true;
            }
            if matches!(local_name, "animate" | "set")
                && (trimmed.contains("href")
                    || decode_xml_numeric_entities(trimmed).contains("href"))
            {
                return true;
            }
        }
        i = (j + 1).min(bytes.len());
    }
    false
}

pub(crate) fn extension_for_image_mime(mime: &str) -> Option<&'static str> {
    match mime.to_ascii_lowercase().as_str() {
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
    match Path::new(filename)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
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
    let sanitized = value
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.') {
                ch
            } else {
                '_'
            }
        })
        .collect::<String>()
        .trim_matches('_')
        .to_string();
    if sanitized.is_empty() {
        new_id()
    } else {
        sanitized
    }
}

pub(crate) fn unique_file_path(target: &Path) -> AppResult<PathBuf> {
    if !target.exists() {
        return Ok(target.to_path_buf());
    }
    let parent = target.parent().unwrap_or_else(|| Path::new(""));
    let stem = target
        .file_stem()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(new_id);
    let ext = target
        .extension()
        .map(|value| format!(".{}", value.to_string_lossy()))
        .unwrap_or_default();
    for index in 1..10_000 {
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
    use std::time::{SystemTime, UNIX_EPOCH};

    const TINY_PNG: &str =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

    fn temp_dir(label: &str) -> PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        std::env::temp_dir().join(format!("marinara-media-upload-{label}-{nonce}"))
    }

    #[test]
    fn file_path_asset_url_matches_tauri_encoding_on_windows() {
        let path = Path::new(r"C:\Users\Mari\My Avatar.png");

        let url = file_path_asset_url(path);

        if cfg!(windows) {
            assert_eq!(
                url,
                "http://asset.localhost/C%3A%5CUsers%5CMari%5CMy%20Avatar.png"
            );
        } else {
            assert_eq!(
                url,
                "asset://localhost/C%3A%5CUsers%5CMari%5CMy%20Avatar.png"
            );
        }
    }

    #[test]
    fn decode_image_payload_rejects_declared_image_with_non_image_bytes() {
        let result = decode_image_payload("data:image/png;base64,bm9wZQ==", "avatar");

        let Err(error) = result else {
            panic!("fake PNG payload should be rejected");
        };
        assert_eq!(error.code, "invalid_image");
        assert!(error.message.contains("isn't an image De-Koi can use"));
    }

    #[test]
    fn decode_image_payload_accepts_valid_png_bytes() {
        let (mime, bytes) =
            decode_image_payload(&format!("data:image/png;base64,{TINY_PNG}"), "avatar")
                .expect("valid PNG payload should decode");

        assert_eq!(mime, "image/png");
        assert!(!bytes.is_empty());
    }

    #[test]
    fn decode_image_payload_accepts_case_variant_data_header() {
        let (mime, bytes) =
            decode_image_payload(&format!("DaTa:Image/PNG;BaSe64,{TINY_PNG}"), "avatar")
                .expect("case-variant data URL payload should decode");

        assert_eq!(mime, "Image/PNG");
        assert!(!bytes.is_empty());
        assert!(is_inline_image_data_url("DaTa:Image/PNG;BaSe64,abc"));
    }

    #[test]
    fn persist_image_file_copy_rejects_extension_with_non_image_bytes() {
        let root = temp_dir("file-copy-invalid");
        let state = AppState::from_data_dir(root.join("data"), Vec::new())
            .expect("test app state should initialize");
        let source = root.join("source.png");
        fs::create_dir_all(&root).expect("source root should be created");
        fs::write(&source, b"not an image").expect("source fixture should be written");

        let Err(error) = persist_image_file_copy(&state, "avatars/personas", "avatar.png", &source)
        else {
            panic!("fake image source should be rejected");
        };

        assert_eq!(error.code, "invalid_image");
        assert!(!state.data_dir.join("avatars").exists());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn persist_image_file_copy_accepts_svg_source_extension() {
        let root = temp_dir("file-copy-svg");
        let state = AppState::from_data_dir(root.join("data"), Vec::new())
            .expect("test app state should initialize");
        let source = root.join("source.svg");
        fs::create_dir_all(&root).expect("source root should be created");
        fs::write(
            &source,
            br#"<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>"#,
        )
        .expect("source fixture should be written");

        let stored = persist_image_file_copy(&state, "avatars/personas", "avatar", &source)
            .expect("valid SVG source should be copied");

        assert_eq!(stored.filename, "avatar.svg");
        assert_eq!(
            fs::read_to_string(&stored.absolute_path).expect("stored SVG should be readable"),
            r#"<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>"#
        );

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn gallery_file_path_resolves_only_existing_managed_gallery_files() {
        let root = temp_dir("gallery-file-path");
        let state = AppState::from_data_dir(root.join("data"), Vec::new())
            .expect("test app state should initialize");
        let gallery_dir = state.data_dir.join("gallery");
        fs::create_dir_all(&gallery_dir).expect("gallery dir should be created");
        let image_path = gallery_dir.join("scene.png");
        fs::write(&image_path, b"image").expect("gallery image should be written");

        let resolved =
            gallery_file_path(&state, "scene.png").expect("managed gallery file should resolve");
        let expected_path = image_path.to_string_lossy().to_string();

        assert_eq!(
            resolved.get("path").and_then(Value::as_str),
            Some(expected_path.as_str())
        );
        assert!(gallery_file_path(&state, "../scene.png").is_err());
        assert!(gallery_file_path(&state, r"gallery\scene.png").is_err());
        assert!(gallery_file_path(&state, "C:scene.png").is_err());
        assert!(gallery_file_path(&state, "missing.png").is_err());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn validate_image_bytes_rejects_active_or_scripted_svg_payloads() {
        for payload in [
            br#"<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>"#
                .as_slice(),
            br#"<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>"#.as_slice(),
            br#"<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><body/></foreignObject></svg>"#
                .as_slice(),
            br#"<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"/></svg>"#
                .as_slice(),
            br#"<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg/>"#.as_slice(),
            br#"<svg xmlns="http://www.w3.org/2000/svg"><set attributeName="href" to="javascript:alert(1)"/></svg>"#
                .as_slice(),
        ] {
            let err = validate_image_bytes_for_mime(Some("image/svg+xml"), payload)
                .expect_err("active SVG payload must be rejected");
            assert_eq!(err.code, INVALID_IMAGE_CODE);
        }
    }
}
