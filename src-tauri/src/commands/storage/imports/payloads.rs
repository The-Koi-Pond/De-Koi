use super::access::{parse_json_text, parse_object};
use crate::storage_commands::media_uploads::{extension_for_image_mime, is_inline_image_data_url};
use crate::storage_commands::shared::decode_uploaded_file;
use base64::{engine::general_purpose, Engine as _};
use marinara_core::{AppError, AppResult};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::io::{Cursor, Read};
use std::path::Path;
use zip::result::ZipError;

pub(super) const CHARX_SPRITES_FIELD: &str = "_charxSprites";
pub(super) const MAX_CHARX_CARD_JSON_BYTES: usize = 5 * 1024 * 1024;
pub(super) const MAX_CHARX_ASSET_BYTES: usize = 50 * 1024 * 1024;
pub(super) const MAX_CHARX_ENTRIES: usize = 512;
pub(super) const MAX_CHARX_ENTRY_DECLARED_BYTES: usize = 64 * 1024 * 1024;
pub(super) const MAX_CHARX_TOTAL_DECLARED_BYTES: usize = 256 * 1024 * 1024;

const PNG_SIGNATURE: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
const INVALID_CHARACTER_FILE_FORMAT_ERROR: &str =
    "Invalid file format. Expected a JSON character card, PNG with embedded character data, or .charx file.";

const CHARACTER_SPECIFIC_FIELDS: &[&str] = &[
    "personality",
    "scenario",
    "first_mes",
    "firstMessage",
    "mes_example",
    "exampleMessage",
    "creator_notes",
    "creatorNotes",
    "system_prompt",
    "systemPrompt",
    "post_history_instructions",
    "alternate_greetings",
    "alternateGreetings",
    "character_book",
    "char_name",
    "char_persona",
    "world_scenario",
    "char_greeting",
    "example_dialogue",
];

fn normalize_zip_path(path: &str) -> String {
    path.replace('\\', "/")
        .trim_start_matches("./")
        .trim_start_matches('/')
        .to_string()
}

pub(super) fn read_zip_entry_with_limit(
    bytes: &[u8],
    name: &str,
    limit: usize,
) -> AppResult<Option<Vec<u8>>> {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|error| AppError::invalid_input(format!("Invalid ZIP archive: {error}")))?;
    let file = match archive.by_name(name) {
        Ok(file) => file,
        Err(ZipError::FileNotFound) => return Ok(None),
        Err(error) => {
            return Err(AppError::invalid_input(format!(
                "Failed to read ZIP entry {name}: {error}"
            )));
        }
    };
    let declared_size = file.size();
    if declared_size > limit as u64 {
        return Err(AppError::invalid_input(format!(
            "ZIP entry {name} is too large ({declared_size} bytes; limit is {limit} bytes)"
        )));
    }
    let mut out = Vec::new();
    file.take((limit as u64).saturating_add(1))
        .read_to_end(&mut out)
        .map_err(|error| {
            AppError::invalid_input(format!("Failed to read ZIP entry {name}: {error}"))
        })?;
    if out.len() > limit {
        return Err(AppError::invalid_input(format!(
            "ZIP entry {name} is too large ({} bytes; limit is {limit} bytes)",
            out.len()
        )));
    }
    Ok(Some(out))
}

pub(super) fn read_zip_entry_names(bytes: &[u8]) -> AppResult<Vec<String>> {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|error| AppError::invalid_input(format!("Invalid ZIP archive: {error}")))?;
    let mut names = Vec::with_capacity(archive.len());
    for index in 0..archive.len() {
        let file = archive.by_index(index).map_err(|error| {
            AppError::invalid_input(format!("Failed to read ZIP entry: {error}"))
        })?;
        let name = file
            .name()
            .map_err(|error| {
                AppError::invalid_input(format!("Failed to read ZIP entry name: {error}"))
            })?
            .into_owned();
        names.push(name);
    }
    Ok(names)
}

pub(super) fn zip_entry_name_case_insensitive(names: &[String], expected: &str) -> Option<String> {
    let expected_normalized = normalize_zip_path(expected);
    names
        .iter()
        .find(|name| {
            name.eq_ignore_ascii_case(expected)
                || normalize_zip_path(name).eq_ignore_ascii_case(&expected_normalized)
        })
        .cloned()
}

pub(super) fn image_mime_from_path(path: &str) -> &'static str {
    match Path::new(path)
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "avif" => "image/avif",
        _ => "image/png",
    }
}

fn mime_from_ext_or_path(ext_hint: Option<&str>, entry_name: &str) -> &'static str {
    if let Some(ext) = ext_hint.map(str::trim).filter(|value| !value.is_empty()) {
        let normalized = ext.trim_start_matches('.').to_ascii_lowercase();
        match normalized.as_str() {
            "jpg" | "jpeg" => return "image/jpeg",
            "webp" => return "image/webp",
            "gif" => return "image/gif",
            "avif" => return "image/avif",
            "png" => return "image/png",
            _ => {}
        }
    }
    image_mime_from_path(entry_name)
}

fn validate_charx_package_limits(bytes: &[u8]) -> AppResult<Vec<String>> {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|error| AppError::invalid_input(format!("Invalid CHARX archive: {error}")))?;
    if archive.len() > MAX_CHARX_ENTRIES {
        return Err(AppError::invalid_input(format!(
            "CHARX archive contains too many entries ({}; limit is {MAX_CHARX_ENTRIES})",
            archive.len()
        )));
    }
    let mut names = Vec::with_capacity(archive.len());
    let mut total_declared: u64 = 0;
    for index in 0..archive.len() {
        let file = archive.by_index(index).map_err(|error| {
            AppError::invalid_input(format!("Failed to read CHARX entry: {error}"))
        })?;
        let name = file
            .name()
            .map_err(|error| {
                AppError::invalid_input(format!("Failed to read CHARX entry name: {error}"))
            })?
            .into_owned();
        let declared_size = file.size();
        if declared_size > MAX_CHARX_ENTRY_DECLARED_BYTES as u64 {
            return Err(AppError::invalid_input(format!(
                "ZIP entry {name} is too large ({declared_size} bytes; limit is {MAX_CHARX_ENTRY_DECLARED_BYTES} bytes)"
            )));
        }
        total_declared = total_declared.saturating_add(declared_size);
        if total_declared > MAX_CHARX_TOTAL_DECLARED_BYTES as u64 {
            return Err(AppError::invalid_input(format!(
                "CHARX archive exceeds total size limit ({total_declared} bytes; limit is {MAX_CHARX_TOTAL_DECLARED_BYTES} bytes)"
            )));
        }
        names.push(name);
    }
    Ok(names)
}

fn read_charx_entry_budgeted(
    bytes: &[u8],
    name: &str,
    entry_limit: usize,
    remaining_total: &mut usize,
) -> AppResult<Option<Vec<u8>>> {
    let effective_limit = entry_limit.min(*remaining_total);
    let Some(data) = read_zip_entry_with_limit(bytes, name, effective_limit)? else {
        return Ok(None);
    };
    *remaining_total = remaining_total.saturating_sub(data.len());
    Ok(Some(data))
}

fn charx_zip_path_from_uri(uri: &str) -> Option<String> {
    let trimmed = uri.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("ccdefault:") {
        return None;
    }
    if lower.starts_with("embeded://") {
        let rest = &trimmed["embeded://".len()..];
        let normalized = normalize_zip_path(rest);
        return (!normalized.is_empty()).then_some(normalized);
    }
    if lower.starts_with("embedded://") {
        let rest = &trimmed["embedded://".len()..];
        let normalized = normalize_zip_path(rest);
        return (!normalized.is_empty()).then_some(normalized);
    }
    if trimmed.contains("://") {
        return None;
    }
    let normalized = normalize_zip_path(trimmed);
    (!normalized.is_empty()).then_some(normalized)
}

fn resolve_charx_asset_data_url(
    bytes: &[u8],
    names: &[String],
    uri: &str,
    ext_hint: Option<&str>,
    remaining_total: &mut usize,
) -> AppResult<Option<String>> {
    let trimmed = uri.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if is_inline_image_data_url(trimmed) {
        return Ok(Some(trimmed.to_string()));
    }
    let Some(rel_path) = charx_zip_path_from_uri(trimmed) else {
        return Ok(None);
    };
    let Some(entry_name) = zip_entry_name_case_insensitive(names, &rel_path) else {
        return Ok(None);
    };
    let Some(asset_bytes) =
        read_charx_entry_budgeted(bytes, &entry_name, MAX_CHARX_ASSET_BYTES, remaining_total)?
    else {
        return Ok(None);
    };
    let mime = mime_from_ext_or_path(ext_hint, &entry_name);
    Ok(Some(format!(
        "data:{mime};base64,{}",
        general_purpose::STANDARD.encode(asset_bytes)
    )))
}

fn sprite_filename_for_asset(name: Option<&str>, ext_hint: Option<&str>, data_url: &str) -> String {
    let base = name
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("sprite");
    let ext_from_url = data_url
        .split_once(',')
        .and_then(|(header, _)| {
            header
                .get(..5)
                .filter(|prefix| prefix.eq_ignore_ascii_case("data:"))
                .and_then(|_| header.get(5..))
        })
        .and_then(|rest| rest.split(';').next())
        .and_then(extension_for_image_mime);
    let ext = ext_hint
        .map(str::trim)
        .map(|value| value.trim_start_matches('.'))
        .filter(|value| !value.is_empty())
        .map(str::to_ascii_lowercase)
        .or_else(|| ext_from_url.map(ToOwned::to_owned))
        .unwrap_or_else(|| "png".to_string());
    if Path::new(base).extension().is_some() {
        base.to_string()
    } else {
        format!("{base}.{ext}")
    }
}

fn resolve_charx_banner_at_pointer(
    card: &mut Value,
    pointer: &str,
    bytes: &[u8],
    names: &[String],
    remaining_total: &mut usize,
) -> AppResult<()> {
    let Some(banner_uri) = card
        .pointer(pointer)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
    else {
        return Ok(());
    };
    if is_inline_image_data_url(&banner_uri) {
        return Ok(());
    }
    if let Some(data_url) =
        resolve_charx_asset_data_url(bytes, names, &banner_uri, None, remaining_total)?
    {
        if let Some(slot) = card.pointer_mut(pointer) {
            *slot = Value::String(data_url);
        }
    }
    Ok(())
}

fn extract_charx(bytes: &[u8]) -> AppResult<Value> {
    let names = validate_charx_package_limits(bytes)?;
    let mut remaining_total = MAX_CHARX_TOTAL_DECLARED_BYTES;
    let card_entry = zip_entry_name_case_insensitive(&names, "card.json")
        .ok_or_else(|| AppError::invalid_input("CHARX archive is missing card.json"))?;
    let card_bytes = read_charx_entry_budgeted(
        bytes,
        &card_entry,
        MAX_CHARX_CARD_JSON_BYTES,
        &mut remaining_total,
    )?
    .ok_or_else(|| AppError::invalid_input("CHARX archive is missing card.json"))?;
    let mut card = parse_object(&card_bytes)?;
    if let Some(object) = card.as_object_mut() {
        object.remove(CHARX_SPRITES_FIELD);
        object.remove("_avatarDataUrl");
    }

    let assets = card
        .pointer("/data/assets")
        .or_else(|| card.get("assets"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let preferred_icon = assets
        .iter()
        .find(|asset| {
            asset
                .get("type")
                .and_then(Value::as_str)
                .is_some_and(|value| value.eq_ignore_ascii_case("icon"))
                && asset
                    .get("name")
                    .and_then(Value::as_str)
                    .is_some_and(|value| value.eq_ignore_ascii_case("main"))
        })
        .or_else(|| {
            assets.iter().find(|asset| {
                asset
                    .get("type")
                    .and_then(Value::as_str)
                    .is_some_and(|value| value.eq_ignore_ascii_case("icon"))
            })
        });

    let mut avatar_data_url = None;
    if let Some(icon) = preferred_icon {
        if let Some(uri) = icon.get("uri").and_then(Value::as_str) {
            let ext = icon.get("ext").and_then(Value::as_str);
            avatar_data_url =
                resolve_charx_asset_data_url(bytes, &names, uri, ext, &mut remaining_total)?;
        }
    }
    if avatar_data_url.is_none() {
        for fallback in [
            "assets/icon/images/main.png",
            "assets/icon/images/main.webp",
            "assets/icon/images/main.jpg",
        ] {
            if let Some(entry_name) = zip_entry_name_case_insensitive(&names, fallback) {
                if let Some(icon_bytes) = read_charx_entry_budgeted(
                    bytes,
                    &entry_name,
                    MAX_CHARX_ASSET_BYTES,
                    &mut remaining_total,
                )? {
                    let mime = image_mime_from_path(&entry_name);
                    avatar_data_url = Some(format!(
                        "data:{mime};base64,{}",
                        general_purpose::STANDARD.encode(icon_bytes)
                    ));
                    break;
                }
            }
        }
    }
    if let (Some(avatar), Some(object)) = (avatar_data_url, card.as_object_mut()) {
        object.insert("_avatarDataUrl".to_string(), Value::String(avatar));
    }

    resolve_charx_banner_at_pointer(
        &mut card,
        "/data/extensions/publicProfile/bannerImage",
        bytes,
        &names,
        &mut remaining_total,
    )?;
    resolve_charx_banner_at_pointer(
        &mut card,
        "/extensions/publicProfile/bannerImage",
        bytes,
        &names,
        &mut remaining_total,
    )?;

    let mut seen_sprite_uris = HashSet::new();
    let mut sprites = Vec::new();
    for asset in &assets {
        if sprites.len() >= MAX_CHARX_ENTRIES {
            break;
        }
        let is_emotion = asset
            .get("type")
            .and_then(Value::as_str)
            .is_some_and(|value| value.eq_ignore_ascii_case("emotion"));
        if !is_emotion {
            continue;
        }
        let Some(uri) = asset
            .get("uri")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        if !seen_sprite_uris.insert(uri.to_ascii_lowercase()) {
            continue;
        }
        let ext = asset.get("ext").and_then(Value::as_str);
        let Some(data_url) =
            resolve_charx_asset_data_url(bytes, &names, uri, ext, &mut remaining_total)?
        else {
            continue;
        };
        let filename =
            sprite_filename_for_asset(asset.get("name").and_then(Value::as_str), ext, &data_url);
        sprites.push(json!({
            "filename": filename,
            "data": data_url,
        }));
    }
    if !sprites.is_empty() {
        if let Some(object) = card.as_object_mut() {
            object.insert(CHARX_SPRITES_FIELD.to_string(), Value::Array(sprites));
        }
    }

    Ok(card)
}

fn parse_png_text_chunk(chunk_data: &[u8]) -> Option<(String, String)> {
    let null_pos = chunk_data.iter().position(|byte| *byte == 0)?;
    let keyword = std::str::from_utf8(&chunk_data[..null_pos]).ok()?;
    let text = String::from_utf8_lossy(&chunk_data[null_pos + 1..]).into_owned();
    Some((keyword.to_string(), text))
}

fn parse_png_itxt_chunk(chunk_data: &[u8]) -> Option<(String, String)> {
    let keyword_end = chunk_data.iter().position(|byte| *byte == 0)?;
    let keyword = std::str::from_utf8(&chunk_data[..keyword_end]).ok()?;
    if keyword_end + 3 > chunk_data.len() {
        return None;
    }
    let compression_flag = chunk_data[keyword_end + 1];
    if compression_flag != 0 {
        return None;
    }
    let after_compression = &chunk_data[keyword_end + 3..];
    let lang_end = after_compression.iter().position(|byte| *byte == 0)?;
    let after_lang = &after_compression[lang_end + 1..];
    let translated_end = after_lang.iter().position(|byte| *byte == 0)?;
    let text_bytes = &after_lang[translated_end + 1..];
    let text = String::from_utf8_lossy(text_bytes).into_owned();
    Some((keyword.to_string(), text))
}

fn decode_png_chara_payload(raw: &str) -> AppResult<Value> {
    let trimmed = raw.trim();
    if let Ok(parsed) = parse_json_text(trimmed) {
        return Ok(parsed);
    }
    let compact: String = trimmed
        .chars()
        .filter(|ch| !ch.is_ascii_whitespace())
        .collect();
    let decoded = general_purpose::STANDARD
        .decode(&compact)
        .or_else(|_| general_purpose::STANDARD_NO_PAD.decode(&compact))
        .map_err(|_| AppError::invalid_input(INVALID_CHARACTER_FILE_FORMAT_ERROR))?;
    let text = String::from_utf8(decoded)
        .map_err(|_| AppError::invalid_input(INVALID_CHARACTER_FILE_FORMAT_ERROR))?;
    parse_json_text(&text).map_err(|_| AppError::invalid_input(INVALID_CHARACTER_FILE_FORMAT_ERROR))
}

fn extract_png_chara(bytes: &[u8]) -> AppResult<Value> {
    if bytes.len() < PNG_SIGNATURE.len() || &bytes[..PNG_SIGNATURE.len()] != PNG_SIGNATURE {
        return Err(AppError::invalid_input(INVALID_CHARACTER_FILE_FORMAT_ERROR));
    }
    let mut ccv3: Option<String> = None;
    let mut chara: Option<String> = None;
    let mut offset = PNG_SIGNATURE.len();
    while offset + 12 <= bytes.len() {
        let length = u32::from_be_bytes([
            bytes[offset],
            bytes[offset + 1],
            bytes[offset + 2],
            bytes[offset + 3],
        ]) as usize;
        let chunk_type = &bytes[offset + 4..offset + 8];
        let data_start = offset + 8;
        let data_end = data_start.saturating_add(length);
        let chunk_end = data_end.saturating_add(4);
        if chunk_end > bytes.len() {
            break;
        }
        let chunk_data = &bytes[data_start..data_end];
        let parsed = if chunk_type == b"tEXt" {
            parse_png_text_chunk(chunk_data)
        } else if chunk_type == b"iTXt" {
            parse_png_itxt_chunk(chunk_data)
        } else {
            None
        };
        if let Some((keyword, text)) = parsed {
            if keyword.eq_ignore_ascii_case("ccv3") {
                ccv3 = Some(text);
            } else if keyword.eq_ignore_ascii_case("chara") {
                chara = Some(text);
            }
        }
        offset = chunk_end;
        if chunk_type == b"IEND" {
            break;
        }
    }
    let selected = ccv3
        .or(chara)
        .ok_or_else(|| AppError::invalid_input("No embedded character data found in PNG file"))?;
    let mut card = decode_png_chara_payload(&selected)?;
    if let Some(object) = card.as_object_mut() {
        object.remove(CHARX_SPRITES_FIELD);
    }
    Ok(card)
}

fn object_has_character_specific_field(value: &Value) -> bool {
    let Some(object) = value.as_object() else {
        return false;
    };
    CHARACTER_SPECIFIC_FIELDS
        .iter()
        .any(|field| object.contains_key(*field))
}

fn is_top_level_lorebook(payload: &Value) -> bool {
    let has_entries = payload
        .get("entries")
        .is_some_and(|entries| entries.is_array() || entries.is_object());
    if !has_entries {
        return false;
    }
    let explicit_card = matches!(
        payload.get("spec").and_then(Value::as_str),
        Some("chara_card_v2" | "chara_card_v3")
    ) || payload.get("type").and_then(Value::as_str) == Some("character");
    if explicit_card {
        return false;
    }
    if object_has_character_specific_field(payload) {
        return false;
    }
    if payload
        .get("data")
        .is_some_and(object_has_character_specific_field)
    {
        return false;
    }
    true
}

fn parse_json_character_card(bytes: &[u8]) -> AppResult<Value> {
    let mut payload = parse_object(bytes)
        .map_err(|_| AppError::invalid_input(INVALID_CHARACTER_FILE_FORMAT_ERROR))?;
    if is_top_level_lorebook(&payload) {
        return Err(AppError::invalid_input(INVALID_CHARACTER_FILE_FORMAT_ERROR));
    }
    if let Some(object) = payload.as_object_mut() {
        object.remove(CHARX_SPRITES_FIELD);
    }
    Ok(payload)
}

pub(super) fn parse_character_file(filename: &str, bytes: &[u8]) -> AppResult<Value> {
    let lower = filename.trim().to_ascii_lowercase();
    if lower.ends_with(".png") {
        let mut card = extract_png_chara(bytes)?;
        if let Some(object) = card.as_object_mut() {
            object.insert(
                "_avatarDataUrl".to_string(),
                Value::String(format!(
                    "data:image/png;base64,{}",
                    general_purpose::STANDARD.encode(bytes)
                )),
            );
        }
        return Ok(card);
    }
    if lower.ends_with(".charx") {
        return extract_charx(bytes);
    }
    parse_json_character_card(bytes)
}

pub(super) fn parse_character_file_from_path(
    filename: &str,
    _source_path: &Path,
    bytes: &[u8],
) -> AppResult<Value> {
    if filename.trim().to_ascii_lowercase().ends_with(".png") {
        return extract_png_chara(bytes);
    }
    parse_character_file(filename, bytes)
}

pub(super) fn import_payload(body: Value) -> AppResult<Value> {
    if body.get("file").is_some_and(|file| !file.is_null()) {
        let (_name, _content_type, bytes) = decode_uploaded_file(&body)?;
        let mut payload = parse_object(&bytes)?;
        if let (Some(fields), Some(object)) = (
            body.get("fields").and_then(Value::as_object),
            payload.as_object_mut(),
        ) {
            for (key, value) in fields {
                object.insert(key.clone(), value.clone());
            }
        }
        return Ok(payload);
    }
    Ok(body)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::CompressionMethod;

    const TINY_PNG: &str =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

    fn build_zip(entries: &[(&str, &[u8])], method: CompressionMethod) -> Vec<u8> {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = SimpleFileOptions::default().compression_method(method);
        for (name, data) in entries {
            writer
                .start_file(*name, options)
                .expect("zip fixture entry should start");
            writer
                .write_all(data)
                .expect("zip fixture entry should write");
        }
        writer
            .finish()
            .expect("zip fixture should finish")
            .into_inner()
    }

    fn png_with_chunks(chunks: &[(&str, &str)]) -> Vec<u8> {
        let mut bytes = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut bytes, 1, 1);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            for (keyword, text) in chunks {
                encoder
                    .add_text_chunk((*keyword).to_string(), (*text).to_string())
                    .expect("png text chunk should add");
            }
            let mut writer = encoder.write_header().expect("png header should write");
            writer
                .write_image_data(&[0, 0, 0, 0])
                .expect("png pixel data should write");
        }
        bytes
    }

    #[test]
    fn parse_character_file_strips_charx_sprites_from_json_cards() {
        let payload = json!({
            "spec": "chara_card_v2",
            "data": {
                "name": "Json Hero",
                "description": "Plain JSON card"
            },
            "_charxSprites": [
                { "filename": "happy.png", "data": format!("data:image/png;base64,{TINY_PNG}") }
            ]
        });
        let bytes = serde_json::to_vec(&payload).expect("json card should serialize");

        let parsed = parse_character_file("hero.json", &bytes).expect("json card should parse");
        assert!(parsed.get(CHARX_SPRITES_FIELD).is_none());
        assert_eq!(parsed["data"]["name"], "Json Hero");
    }

    #[test]
    fn read_zip_entry_with_limit_rejects_oversized_entries() {
        let payload = vec![b'a'; 128];
        let zip_bytes = build_zip(&[("data.txt", &payload)], CompressionMethod::Deflated);

        let error = read_zip_entry_with_limit(&zip_bytes, "data.txt", 64)
            .expect_err("oversized zip entry should be rejected");
        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains("ZIP entry data.txt is too large"));
        assert!(error.message.contains("limit is 64 bytes"));

        let missing = read_zip_entry_with_limit(&zip_bytes, "missing.txt", 64)
            .expect("missing entry should return Ok(None)");
        assert!(missing.is_none());
    }

    #[test]
    fn extract_charx_rejects_packages_over_entry_limit() {
        let mut owned_names = Vec::with_capacity(MAX_CHARX_ENTRIES + 1);
        for index in 0..=MAX_CHARX_ENTRIES {
            owned_names.push(format!("entry-{index}.txt"));
        }
        let entries: Vec<(&str, &[u8])> = owned_names
            .iter()
            .map(|name| (name.as_str(), b"x".as_slice()))
            .collect();
        let zip_bytes = build_zip(&entries, CompressionMethod::Stored);

        let error = parse_character_file("too-many.charx", &zip_bytes)
            .expect_err("charx exceeding MAX_CHARX_ENTRIES should be rejected");
        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains("too many entries"));
    }

    #[test]
    fn extract_charx_strips_caller_fields_and_resolves_assets() {
        let png_bytes = general_purpose::STANDARD
            .decode(TINY_PNG)
            .expect("tiny png should decode");
        let card = json!({
            "spec": "chara_card_v3",
            "data": {
                "name": "Charx Hero",
                "extensions": {
                    "publicProfile": {
                        "bannerImage": "embeded://assets/banner/main.png"
                    }
                },
                "assets": [
                    { "type": "icon", "name": "main", "uri": "embeded://assets/icon/main.png", "ext": "png" },
                    { "type": "emotion", "name": "happy", "uri": "embeded://assets/emotion/happy.png", "ext": "png" },
                    { "type": "emotion", "name": "happy-dup", "uri": "embeded://assets/emotion/happy.png", "ext": "png" }
                ]
            },
            "_avatarDataUrl": "data:image/png;base64,spoofed",
            "_charxSprites": [{ "filename": "spoof.png", "data": "data:image/png;base64,spoofed" }]
        });
        let card_bytes = serde_json::to_vec(&card).expect("card should serialize");
        let charx_bytes = build_zip(
            &[
                ("card.json", &card_bytes),
                ("assets/icon/main.png", &png_bytes),
                ("assets/banner/main.png", &png_bytes),
                ("assets/emotion/happy.png", &png_bytes),
            ],
            CompressionMethod::Stored,
        );

        let parsed =
            parse_character_file("hero.charx", &charx_bytes).expect("charx should parse cleanly");
        let expected_url = format!("data:image/png;base64,{TINY_PNG}");
        assert_eq!(parsed["_avatarDataUrl"], expected_url);
        assert_eq!(
            parsed["data"]["extensions"]["publicProfile"]["bannerImage"],
            expected_url
        );
        let sprites = parsed[CHARX_SPRITES_FIELD]
            .as_array()
            .expect("charx sprites should be resolved");
        assert_eq!(sprites.len(), 1);
        assert_eq!(sprites[0]["filename"], "happy.png");
        assert_eq!(sprites[0]["data"], expected_url);
    }

    #[test]
    fn parse_character_file_prefers_ccv3_and_path_variant_omits_avatar() {
        let v2 = general_purpose::STANDARD.encode(
            serde_json::to_vec(&json!({ "spec": "chara_card_v2", "data": { "name": "Old V2" } }))
                .expect("v2 should serialize"),
        );
        let v3 = general_purpose::STANDARD.encode(
            serde_json::to_vec(&json!({
                "spec": "chara_card_v3",
                "data": { "name": "Preferred V3" },
                "_charxSprites": [{ "filename": "spoof.png", "data": "data:image/png;base64,abc" }]
            }))
            .expect("v3 should serialize"),
        );
        let png_bytes = png_with_chunks(&[("chara", &v2), ("ccv3", &v3)]);

        let uploaded =
            parse_character_file("card.png", &png_bytes).expect("png upload should parse");
        assert_eq!(uploaded["data"]["name"], "Preferred V3");
        assert!(uploaded.get(CHARX_SPRITES_FIELD).is_none());
        assert!(uploaded["_avatarDataUrl"]
            .as_str()
            .is_some_and(|url| url.starts_with("data:image/png;base64,")));

        let from_path =
            parse_character_file_from_path("card.png", Path::new("card.png"), &png_bytes)
                .expect("png from path should parse");
        assert_eq!(from_path["data"]["name"], "Preferred V3");
        assert!(from_path.get("_avatarDataUrl").is_none());
        assert!(from_path.get(CHARX_SPRITES_FIELD).is_none());
    }
}
