use super::imports::{create_lorebook_records, lorebook_entries, replace_lorebook_records};
use super::media_uploads::{
    is_inline_image_data_url, managed_record_file_path, validate_image_bytes_for_mime,
};
use super::message_swipes;
use super::shared::{get_required, list_collection, string_array_from_value};
use super::*;
use std::collections::HashSet;
use std::fs::File;
use std::io::{Cursor, Read, Write};
use std::path::{Component, PathBuf};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

#[path = "exports/card_v3.rs"]
mod card_v3;
#[path = "exports/linked_lorebooks.rs"]
mod linked_lorebooks;

use card_v3::{build_portable_card, CardTarget, DepthPlacement, ExportReport};
use linked_lorebooks::{
    character_filter_tags, entry_visible_to_character, linked_character_lorebooks,
};

const MAX_EXPORT_IMAGE_BYTES: usize = 32 * 1024 * 1024;
const PNG_SIGNATURE: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
const EMBEDDED_LOREBOOK_DESCRIPTION: &str = "Imported from embedded character book";
const COMPATIBLE_EXPORT_SOURCE: &str = "Marinara Engine compatibility export";
const ALLOWED_SPRITE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp", "gif", "avif", "svg"];
const PERSONA_INTERNAL_FIELDS: &[&str] = &[
    "id",
    "createdAt",
    "updatedAt",
    "avatar",
    "avatarPath",
    "avatarFilePath",
    "avatarFilename",
    "avatarUpdatedAt",
    "isActive",
];
const PORTABLE_MEMORY_FIELDS: &[&str] =
    &["kind", "status", "title", "content", "confidence", "tags"];

#[derive(Clone, Copy, PartialEq, Eq)]
enum SpriteExportOwnerKind {
    Character,
    Persona,
}

impl SpriteExportOwnerKind {
    fn from_request(owner_type: Option<&str>) -> AppResult<Self> {
        match owner_type.map(str::trim) {
            None | Some("character") => Ok(Self::Character),
            Some("persona") => Ok(Self::Persona),
            _ => Err(AppError::invalid_input("Invalid sprite owner type")),
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Character => "character",
            Self::Persona => "persona",
        }
    }

    fn collection(self) -> &'static str {
        match self {
            Self::Character => "characters",
            Self::Persona => "personas",
        }
    }
}

struct ExportZip {
    writer: ZipWriter<Cursor<Vec<u8>>>,
    options: SimpleFileOptions,
}

impl ExportZip {
    fn new() -> Self {
        Self {
            writer: ZipWriter::new(Cursor::new(Vec::new())),
            options: SimpleFileOptions::default().compression_method(CompressionMethod::Deflated),
        }
    }

    fn add_bytes(&mut self, name: &str, bytes: &[u8]) -> AppResult<()> {
        self.writer
            .start_file(name, self.options)
            .map_err(zip_export_error)?;
        self.writer.write_all(bytes)?;
        Ok(())
    }

    fn add_json(&mut self, name: &str, value: &Value) -> AppResult<()> {
        let bytes = serde_json::to_vec_pretty(value)?;
        self.add_bytes(name, &bytes)
    }

    fn finish(self) -> AppResult<Vec<u8>> {
        let cursor = self.writer.finish().map_err(zip_export_error)?;
        Ok(cursor.into_inner())
    }
}

fn zip_export_error(error: zip::result::ZipError) -> AppError {
    AppError::new("zip_export_error", error.to_string())
}

fn binary_download(bytes: Vec<u8>, content_type: &str, filename: String) -> Value {
    json!({
        "base64": general_purpose::STANDARD.encode(bytes),
        "contentType": content_type,
        "filename": filename,
    })
}

fn json_download(value: &Value, filename: String) -> AppResult<Value> {
    let bytes = serde_json::to_vec_pretty(value)?;
    Ok(binary_download(bytes, "application/json", filename))
}

pub(crate) fn export_record(
    state: &AppState,
    kind: &str,
    collection: &str,
    id: &str,
    format: Option<&str>,
) -> AppResult<Value> {
    export_record_with_options(state, kind, collection, id, format, false)
}

pub(crate) fn export_record_with_options(
    state: &AppState,
    kind: &str,
    collection: &str,
    id: &str,
    format: Option<&str>,
    include_memories: bool,
) -> AppResult<Value> {
    let mut record = get_required(state, collection, id)?;
    if let Some(target) = CardTarget::from_format(format) {
        if collection != "characters" {
            return Err(AppError::invalid_input(
                "Character Card V3 and CHARX exports are only available for characters",
            ));
        }
        let card = build_portable_card(state, &record, target, include_memories)?;
        let filename = format!(
            "{}.{}",
            safe_export_name(&card.name, "character"),
            target.extension()
        );
        let (bytes, report) = card.into_bytes(target)?;
        let mut download = binary_download(bytes, target.content_type(), filename);
        if let Some(object) = download.as_object_mut() {
            object.insert("report".to_string(), report.to_value());
        }
        return Ok(download);
    }

    if collection == "messages" {
        message_swipes::materialize_message(state, &mut record, true)?;
    }

    let compatible = format == Some("compatible") && collection != "prompts";
    let payload = if compatible {
        compatible_record_export(state, collection, &record)?
    } else {
        native_record_export(state, kind, collection, &record, include_memories)?
    };

    let (name, fallback) = record_export_name(collection, &record);
    let extension = if compatible { "json" } else { "dekoi.json" };
    let filename = format!("{}.{extension}", safe_export_name(&name, fallback));
    json_download(&payload, filename)
}

pub(crate) fn export_records(
    state: &AppState,
    kind: &str,
    collection: &str,
    body: Value,
) -> AppResult<Value> {
    let format = body.get("format").and_then(Value::as_str);
    let include_memories = body
        .get("includeMemories")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    if let Some(target) = CardTarget::from_format(format) {
        if collection != "characters" {
            return Err(AppError::invalid_input(
                "Character Card V3 and CHARX exports are only available for characters",
            ));
        }
        let records = records_for_bulk_export(state, collection, &body)?;
        if records.is_empty() {
            return Err(AppError::not_found(format!(
                "No matching {} found to export",
                bulk_not_found_label(collection)
            )));
        }
        let mut zip = ExportZip::new();
        let mut used_stems = HashSet::new();
        let mut aggregate_report = ExportReport::default();
        for record in &records {
            let card = build_portable_card(state, record, target, include_memories)?;
            let stem = unique_zip_stem(&safe_export_name(&card.name, "character"), &mut used_stems);
            let (bytes, report) = card.into_bytes(target)?;
            zip.add_bytes(&format!("{stem}.{}", target.extension()), &bytes)?;
            aggregate_report.merge(report);
        }
        let zip_name = match target {
            CardTarget::JsonV3 => "v3-characters.zip",
            CardTarget::Charx => "charx-characters.zip",
        };
        let mut download = binary_download(zip.finish()?, "application/zip", zip_name.to_string());
        if let Some(object) = download.as_object_mut() {
            object.insert("report".to_string(), aggregate_report.to_value());
        }
        return Ok(download);
    }

    let mut records = records_for_bulk_export(state, collection, &body)?;
    if records.is_empty() {
        return Err(AppError::not_found(format!(
            "No matching {} found to export",
            bulk_not_found_label(collection)
        )));
    }

    let mut zip = ExportZip::new();
    match collection {
        "characters" | "personas" | "prompts" => {
            let compatible = format == Some("compatible") && collection != "prompts";
            let extension = if compatible { "json" } else { "dekoi.json" };
            let mut used_stems = HashSet::new();
            for record in &records {
                let payload = if compatible {
                    compatible_record_export(state, collection, record)?
                } else {
                    native_record_export(state, kind, collection, record, include_memories)?
                };
                let (name, fallback) = record_export_name(collection, record);
                let stem = unique_zip_stem(&safe_export_name(&name, fallback), &mut used_stems);
                zip.add_json(&format!("{stem}.{extension}"), &payload)?;
            }
            let zip_name = match (collection, compatible) {
                ("characters", true) => "compatible-characters.zip",
                ("characters", false) => "de-koi-characters.zip",
                ("personas", true) => "compatible-personas.zip",
                ("personas", false) => "de-koi-personas.zip",
                _ => "de-koi-presets.zip",
            };
            Ok(binary_download(
                zip.finish()?,
                "application/zip",
                zip_name.to_string(),
            ))
        }
        _ => {
            if collection == "messages" {
                for record in &mut records {
                    message_swipes::materialize_message(state, record, true)?;
                }
            }
            zip.add_json(
                "manifest.json",
                &json!({
                    "type": kind,
                    "version": 1,
                    "exportedAt": now_iso(),
                    "collection": collection,
                    "count": records.len(),
                }),
            )?;
            let mut used_entries = HashSet::new();
            for (index, record) in records.iter().enumerate() {
                let (name, fallback) = record_export_name(collection, record);
                let safe_name = safe_export_name(&name, fallback);
                let raw_id = record.get("id").and_then(Value::as_str).unwrap_or("record");
                let safe_id = safe_export_name(raw_id, &format!("item-{}", index + 1));
                let stem = unique_zip_stem(&format!("{safe_name}-{safe_id}"), &mut used_entries);
                zip.add_json(&format!("{collection}/{stem}.json"), record)?;
            }
            Ok(binary_download(
                zip.finish()?,
                "application/zip",
                format!("{kind}.zip"),
            ))
        }
    }
}

pub(crate) fn export_character_png(state: &AppState, id: &str) -> AppResult<Value> {
    let character = get_required(state, "characters", id)?;
    let card = compatible_character_card(state, &character)?;
    let source = character_data_value(&character);
    let name = source
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("character");
    let base_png = match avatar_data_url(state, &character) {
        Some(data_url) => avatar_data_url_to_png_bytes(&data_url)?,
        None => blank_transparent_png()?,
    };
    let png_bytes = inject_png_chara_chunk(&base_png, &card)?;
    let filename = format!("{}.png", safe_export_name(name, "character"));
    Ok(binary_download(png_bytes, "image/png", filename))
}

pub(crate) fn import_character_embedded_lorebook(
    state: &AppState,
    character_id: &str,
) -> AppResult<Value> {
    let character = get_required(state, "characters", character_id)?;
    let mut data = character_data_value(&character);
    let book = data
        .get("character_book")
        .filter(|value| value.is_object())
        .or_else(|| {
            data.pointer("/data/character_book")
                .filter(|value| value.is_object())
        })
        .cloned();
    let entries = book.as_ref().map(lorebook_entries).unwrap_or_default();
    if entries.is_empty() {
        return Err(AppError::invalid_input(
            "Character does not contain an embedded lorebook",
        ));
    }
    let book = book.expect("embedded lorebook object exists when entries are non-empty");

    let character_name = data
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .unwrap_or("Character");
    let lorebook_name = format!("{character_name} Lorebook");

    let existing_id = linked_embedded_lorebook_id(state, character_id, &data)?;
    let existing_record = match existing_id.as_deref() {
        Some(id) => state.storage.get("lorebooks", id)?,
        None => None,
    };

    let (lorebook_record, entries_imported, reimported) = match existing_record {
        Some(existing) => {
            let mut object = ensure_object(existing)?;
            object.insert("name".to_string(), json!(lorebook_name));
            object.insert(
                "description".to_string(),
                json!(EMBEDDED_LOREBOOK_DESCRIPTION),
            );
            object.insert("category".to_string(), json!("character"));
            object.insert("characterId".to_string(), json!(character_id));
            object.insert("sourceCharacterId".to_string(), json!(character_id));
            apply_embedded_book_settings(&mut object, &book);
            let (saved, count) = replace_lorebook_records(state, Value::Object(object), &entries)?;
            (saved, count, true)
        }
        None => {
            let mut object = Map::new();
            object.insert("name".to_string(), json!(lorebook_name));
            object.insert(
                "description".to_string(),
                json!(EMBEDDED_LOREBOOK_DESCRIPTION),
            );
            object.insert("category".to_string(), json!("character"));
            object.insert("characterId".to_string(), json!(character_id));
            object.insert("sourceCharacterId".to_string(), json!(character_id));
            object.insert("isGlobal".to_string(), json!(false));
            object.insert("enabled".to_string(), json!(true));
            object.insert("tags".to_string(), json!([]));
            object.insert("characterIds".to_string(), json!([]));
            object.insert("personaIds".to_string(), json!([]));
            object.insert("scanDepth".to_string(), json!(10));
            object.insert("tokenBudget".to_string(), json!(2048));
            object.insert("recursiveScanning".to_string(), json!(false));
            apply_embedded_book_settings(&mut object, &book);
            let (saved, count) = create_lorebook_records(state, Value::Object(object), &entries)?;
            (saved, count, false)
        }
    };

    let keep_id = record_id(&lorebook_record, "lorebook")?.to_string();
    remove_duplicate_embedded_lorebooks(state, character_id, &keep_id)?;
    patch_embedded_lorebook_pointer(state, character_id, &mut data, &keep_id, entries_imported)?;

    Ok(json!({
        "success": true,
        "lorebookId": keep_id,
        "entriesImported": entries_imported,
        "reimported": reimported,
    }))
}

pub(crate) fn export_prompt(state: &AppState, preset_id: &str) -> AppResult<Value> {
    let preset = get_required(state, "prompts", preset_id)?;
    preset_export_envelope(state, &preset)
}

pub(crate) fn export_lorebook(
    state: &AppState,
    lorebook_id: &str,
    format: Option<&str>,
) -> AppResult<Value> {
    let lorebook = get_required(state, "lorebooks", lorebook_id)?;
    if format == Some("compatible") {
        compatible_lorebook_export(state, &lorebook)
    } else {
        native_lorebook_export(state, &lorebook)
    }
}

pub(crate) fn export_lorebooks(state: &AppState, body: Value) -> AppResult<Value> {
    let format = body.get("format").and_then(Value::as_str);
    let lorebooks = records_for_bulk_export(state, "lorebooks", &body)?;
    if lorebooks.is_empty() {
        return Err(AppError::not_found("No matching lorebooks found to export"));
    }

    let compatible = format == Some("compatible");
    let extension = if compatible { "json" } else { "dekoi.json" };
    let zip_name = if compatible {
        "compatible-lorebooks.zip"
    } else {
        "de-koi-lorebooks.zip"
    };

    let mut zip = ExportZip::new();
    let mut used_stems = HashSet::new();
    for lorebook in &lorebooks {
        let id = record_id(lorebook, "lorebook")?;
        let payload = export_lorebook(state, id, format)?;
        let name = lorebook
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("lorebook");
        let stem = unique_zip_stem(&safe_export_name(name, "lorebook"), &mut used_stems);
        zip.add_json(&format!("{stem}.{extension}"), &payload)?;
    }
    Ok(binary_download(
        zip.finish()?,
        "application/zip",
        zip_name.to_string(),
    ))
}

pub(crate) fn export_compatible_profile(state: &AppState) -> AppResult<Value> {
    Ok(binary_download(
        export_compatible_profile_bytes(state)?,
        "application/zip",
        "de-koi-compatible-export.zip".to_string(),
    ))
}

pub(crate) fn export_compatible_profile_bytes(state: &AppState) -> AppResult<Vec<u8>> {
    let mut zip = ExportZip::new();

    let mut character_stems = HashSet::new();
    for character in list_collection_vec(state, "characters")? {
        let payload = compatible_character_card(state, &character)?;
        let (name, fallback) = record_export_name("characters", &character);
        let stem = unique_zip_stem(&safe_export_name(&name, fallback), &mut character_stems);
        zip.add_json(&format!("characters/{stem}.json"), &payload)?;
    }

    let mut persona_stems = HashSet::new();
    for persona in list_collection_vec(state, "personas")? {
        let payload = compatible_persona_export(&persona);
        let (name, fallback) = record_export_name("personas", &persona);
        let stem = unique_zip_stem(&safe_export_name(&name, fallback), &mut persona_stems);
        zip.add_json(&format!("personas/{stem}.json"), &payload)?;
    }

    let mut lorebook_stems = HashSet::new();
    for lorebook in list_collection_vec(state, "lorebooks")? {
        let payload = compatible_lorebook_export(state, &lorebook)?;
        let name = lorebook
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("lorebook");
        let stem = unique_zip_stem(&safe_export_name(name, "lorebook"), &mut lorebook_stems);
        zip.add_json(&format!("lorebooks/{stem}.json"), &payload)?;
    }

    zip.finish()
}

pub(crate) fn export_sprite_archive(
    state: &AppState,
    id: &str,
    body: Value,
    owner_type: Option<&str>,
) -> AppResult<Value> {
    let owner_kind = SpriteExportOwnerKind::from_request(owner_type)?;
    let owner_id = validate_sprite_owner_id(id, owner_kind)?;

    let requested_expressions = if let Some(raw_expressions) = body.get("expressions") {
        let parsed = string_array_from_value(Some(raw_expressions))
            .into_iter()
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
            .collect::<Vec<_>>();
        if parsed.is_empty() {
            return Err(AppError::invalid_input("No sprites selected"));
        }
        Some(parsed)
    } else {
        None
    };

    let discovered = collect_sprite_files(state, owner_id, owner_kind)?;
    let selected = if let Some(requested) = requested_expressions.as_ref() {
        let mut matched = Vec::new();
        let mut matched_paths = HashSet::new();
        let mut missing = Vec::new();
        let mut missing_seen = HashSet::new();
        for expr in requested {
            let mut found_any = false;
            for sprite in &discovered {
                if sprite.expression.eq_ignore_ascii_case(expr)
                    || sprite.filename.eq_ignore_ascii_case(expr)
                {
                    found_any = true;
                    if matched_paths.insert(sprite.path.clone()) {
                        matched.push(sprite.clone());
                    }
                }
            }
            if !found_any && missing_seen.insert(expr.to_ascii_lowercase()) {
                missing.push(expr.clone());
            }
        }
        if !missing.is_empty() {
            return Err(AppError::not_found(format!(
                "Missing requested sprites: {}",
                missing.join(", ")
            )));
        }
        matched
    } else {
        discovered
    };

    if selected.is_empty() {
        return Err(AppError::not_found("No matching sprites found"));
    }

    let folder_name = sprite_archive_folder_name(state, owner_id, owner_kind)?;
    let mut used_archive_names = HashSet::new();
    let mut archive_items = selected
        .into_iter()
        .map(|sprite| {
            let stem = safe_export_name(&sprite.expression, "sprite");
            let archive_filename =
                unique_sprite_archive_filename(&stem, &sprite.ext, &mut used_archive_names);
            SpriteArchiveItem {
                expression: sprite.expression,
                archive_filename,
                path: sprite.path,
            }
        })
        .collect::<Vec<_>>();
    archive_items.sort_by(|left, right| {
        left.archive_filename
            .to_ascii_lowercase()
            .cmp(&right.archive_filename.to_ascii_lowercase())
            .then_with(|| left.archive_filename.cmp(&right.archive_filename))
    });

    let sprites_root = state.data_dir.join("sprites");
    let canonical_sprites_root = fs::canonicalize(&sprites_root)?;
    let mut zip = ExportZip::new();
    let mut manifest_sprites = Vec::with_capacity(archive_items.len());

    for item in &archive_items {
        let bytes = read_verified_sprite_bytes(&item.path, &sprites_root, &canonical_sprites_root)?
            .ok_or_else(|| AppError::not_found("No matching sprites found"))?;
        let archive_path = format!("{folder_name}/{}", item.archive_filename);
        zip.add_bytes(&archive_path, &bytes)?;
        manifest_sprites.push(json!({
            "expression": item.expression,
            "filename": item.archive_filename,
            "path": archive_path,
        }));
    }

    let manifest = json!({
        "type": "marinara_sprite_archive",
        "version": 1,
        "exportedAt": now_iso(),
        "ownerType": owner_kind.as_str(),
        "ownerId": owner_id,
        "count": manifest_sprites.len(),
        "sprites": manifest_sprites,
    });
    zip.add_json("manifest.json", &manifest)?;

    Ok(binary_download(
        zip.finish()?,
        "application/zip",
        format!("{folder_name}-sprites.zip"),
    ))
}

fn native_record_export(
    state: &AppState,
    kind: &str,
    collection: &str,
    record: &Value,
    include_memories: bool,
) -> AppResult<Value> {
    match collection {
        "characters" => native_character_export(state, record, include_memories),
        "personas" => native_persona_export(state, record),
        "prompts" => preset_export_envelope(state, record),
        _ => Ok(json!({
            "type": kind,
            "version": 1,
            "exportedAt": now_iso(),
            "data": record,
        })),
    }
}

fn compatible_record_export(
    state: &AppState,
    collection: &str,
    record: &Value,
) -> AppResult<Value> {
    match collection {
        "characters" => compatible_character_card(state, record),
        "personas" => Ok(compatible_persona_export(record)),
        _ => Ok(record.clone()),
    }
}

fn native_character_export(
    state: &AppState,
    record: &Value,
    include_memories: bool,
) -> AppResult<Value> {
    let id = record_id(record, "character")?;
    let data = character_data_value(record);
    let mut payload = Map::new();
    payload.insert("spec".to_string(), json!("chara_card_v2"));
    payload.insert("spec_version".to_string(), json!("2.0"));
    payload.insert("data".to_string(), data);

    if let Some(avatar) = avatar_data_url(state, record) {
        payload.insert("avatar".to_string(), Value::String(avatar));
    }
    let sprites = sprites_for_owner(state, id, SpriteExportOwnerKind::Character)?;
    if !sprites.is_empty() {
        payload.insert("sprites".to_string(), Value::Array(sprites));
    }
    let gallery = gallery_for_character(state, id)?;
    if !gallery.is_empty() {
        payload.insert("gallery".to_string(), Value::Array(gallery));
    }
    if include_memories {
        let memories = portable_character_memories(state, id)?;
        if !memories.is_empty() {
            payload.insert("memories".to_string(), Value::Array(memories));
        }
    }
    payload.insert(
        "metadata".to_string(),
        json!({
            "createdAt": record.get("createdAt").cloned().unwrap_or(Value::Null),
            "updatedAt": record.get("updatedAt").cloned().unwrap_or(Value::Null),
            "comment": record.get("comment").cloned().unwrap_or_else(|| json!("")),
        }),
    );

    Ok(json!({
        "type": "marinara_character",
        "version": 1,
        "exportedAt": now_iso(),
        "data": Value::Object(payload),
    }))
}

fn native_persona_export(state: &AppState, record: &Value) -> AppResult<Value> {
    let id = record_id(record, "persona")?;
    let mut payload = stripped_persona_object(record);
    if let Some(avatar) = avatar_data_url(state, record) {
        payload.insert("avatar".to_string(), Value::String(avatar));
    }
    let sprites = sprites_for_owner(state, id, SpriteExportOwnerKind::Persona)?;
    if !sprites.is_empty() {
        payload.insert("sprites".to_string(), Value::Array(sprites));
    }
    payload.insert(
        "metadata".to_string(),
        json!({
            "createdAt": record.get("createdAt").cloned().unwrap_or(Value::Null),
            "updatedAt": record.get("updatedAt").cloned().unwrap_or(Value::Null),
        }),
    );
    Ok(json!({
        "type": "marinara_persona",
        "version": 1,
        "exportedAt": now_iso(),
        "data": Value::Object(payload),
    }))
}

fn preset_export_envelope(state: &AppState, preset: &Value) -> AppResult<Value> {
    let id = record_id(preset, "preset")?;
    let sections = list_collection(state, "prompt-sections", Some(("presetId", id)))?;
    let groups = list_collection(state, "prompt-groups", Some(("presetId", id)))?;
    let choice_blocks = list_collection(state, "prompt-variables", Some(("presetId", id)))?;
    Ok(json!({
        "type": "marinara_preset",
        "version": 1,
        "exportedAt": now_iso(),
        "data": {
            "preset": preset,
            "sections": sections,
            "groups": groups,
            "choiceBlocks": choice_blocks,
        },
    }))
}

fn compatible_character_card(state: &AppState, record: &Value) -> AppResult<Value> {
    let id = record_id(record, "character")?;
    let mut data = character_data_value(record);
    if let Some(book) = card_v3::character_book(state, id, &data, DepthPlacement::ExtensionsOnly)? {
        if let Some(object) = data.as_object_mut() {
            object.insert("character_book".to_string(), book);
        }
    }
    Ok(json!({
        "spec": "chara_card_v2",
        "spec_version": "2.0",
        "data": data,
    }))
}

fn compatible_persona_export(record: &Value) -> Value {
    let mut object = stripped_persona_object(record);
    object.insert(
        "extensions".to_string(),
        json!({
            "marinara": {
                "exportedAt": now_iso(),
                "source": COMPATIBLE_EXPORT_SOURCE,
            }
        }),
    );
    Value::Object(object)
}

fn stripped_persona_object(record: &Value) -> Map<String, Value> {
    let mut object = record.as_object().cloned().unwrap_or_default();
    for field in PERSONA_INTERNAL_FIELDS {
        object.remove(*field);
    }
    object
}

fn native_lorebook_export(state: &AppState, lorebook: &Value) -> AppResult<Value> {
    let id = record_id(lorebook, "lorebook")?;
    let entries = list_collection(state, "lorebook-entries", Some(("lorebookId", id)))?;
    let folders = list_collection(state, "lorebook-folders", Some(("lorebookId", id)))?;
    Ok(json!({
        "type": "marinara_lorebook",
        "version": 1,
        "exportedAt": now_iso(),
        "data": {
            "lorebook": lorebook,
            "entries": entries,
            "folders": folders,
        },
    }))
}

fn compatible_lorebook_export(state: &AppState, lorebook: &Value) -> AppResult<Value> {
    let id = record_id(lorebook, "lorebook")?;
    let rows = list_collection(state, "lorebook-entries", Some(("lorebookId", id)))?
        .as_array()
        .cloned()
        .unwrap_or_default();

    let mut entries = Map::new();
    for (index, entry) in rows.iter().enumerate() {
        let entry_object = json!({
            "uid": index,
            "key": string_array_for_export(entry.get("keys")),
            "keysecondary": string_array_for_export(entry.get("secondaryKeys")),
            "comment": entry.get("name").and_then(Value::as_str).unwrap_or(""),
            "content": entry.get("content").and_then(Value::as_str).unwrap_or(""),
            "disable": !entry.get("enabled").and_then(Value::as_bool).unwrap_or(true),
            "constant": entry.get("constant").and_then(Value::as_bool).unwrap_or(false),
            "selective": entry.get("selective").and_then(Value::as_bool).unwrap_or(false),
            "selectiveLogic": st_selective_logic(entry.get("selectiveLogic")),
            "order": entry.get("order").and_then(Value::as_i64).unwrap_or(100),
            "position": entry.get("position").and_then(Value::as_i64).unwrap_or(0),
            "depth": entry.get("depth").and_then(Value::as_i64).unwrap_or(4),
            "probability": entry.get("probability").cloned().unwrap_or(Value::Null),
            "scanDepth": entry.get("scanDepth").cloned().unwrap_or(Value::Null),
            "matchWholeWords": entry.get("matchWholeWords").and_then(Value::as_bool).unwrap_or(false),
            "caseSensitive": entry.get("caseSensitive").and_then(Value::as_bool).unwrap_or(false),
            "role": st_role_value(entry.get("role")),
            "group": entry.get("group").and_then(Value::as_str).unwrap_or(""),
            "groupWeight": entry.get("groupWeight").cloned().unwrap_or(Value::Null),
            "groupOverride": entry.get("groupOverride").and_then(Value::as_bool).unwrap_or(false),
            "useGroupScoring": entry.get("useGroupScoring").and_then(Value::as_bool).unwrap_or(false),
            "preventRecursion": entry.get("preventRecursion").and_then(Value::as_bool).unwrap_or(false),
            "excludeRecursion": entry.get("excludeRecursion").and_then(Value::as_bool).unwrap_or(false),
            "delayUntilRecursion": entry.get("delayUntilRecursion").cloned().unwrap_or(Value::Bool(false)),
            "sticky": entry.get("sticky").cloned().unwrap_or(Value::Null),
            "cooldown": entry.get("cooldown").cloned().unwrap_or(Value::Null),
            "delay": entry.get("delay").cloned().unwrap_or(Value::Null),
        });
        entries.insert(index.to_string(), entry_object);
    }

    Ok(json!({
        "name": lorebook.get("name").and_then(Value::as_str).unwrap_or("Lorebook"),
        "extensions": {
            "marinara": {
                "exportedAt": now_iso(),
                "source": COMPATIBLE_EXPORT_SOURCE,
            }
        },
        "entries": Value::Object(entries),
    }))
}

fn portable_character_memories(state: &AppState, character_id: &str) -> AppResult<Vec<Value>> {
    let mut rows = state
        .storage
        .list("canonical-memories")?
        .into_iter()
        .filter(|row| {
            row.pointer("/scope/kind").and_then(Value::as_str) == Some("character")
                && row.pointer("/scope/id").and_then(Value::as_str) == Some(character_id)
                && row
                    .get("id")
                    .and_then(Value::as_str)
                    .is_some_and(|id| !id.trim().is_empty())
        })
        .collect::<Vec<_>>();
    rows.sort_by(|left, right| {
        let left_id = left.get("id").and_then(Value::as_str).unwrap_or("");
        let right_id = right.get("id").and_then(Value::as_str).unwrap_or("");
        left_id.cmp(right_id)
    });

    let mut id_to_export_id = HashMap::with_capacity(rows.len());
    for (index, row) in rows.iter().enumerate() {
        let id = row["id"].as_str().expect("filtered memory has id");
        id_to_export_id.insert(id.to_string(), format!("memory-{}", index + 1));
    }

    let mut exported = Vec::with_capacity(rows.len());
    for row in &rows {
        let id = row["id"].as_str().expect("filtered memory has id");
        let mut item = Map::new();
        item.insert(
            "exportId".to_string(),
            Value::String(id_to_export_id[id].clone()),
        );
        for field in PORTABLE_MEMORY_FIELDS {
            if let Some(value) = row.get(*field) {
                item.insert((*field).to_string(), value.clone());
            }
        }
        for (source_field, target_field) in [
            ("supersedesMemoryId", "supersedesExportId"),
            ("supersededByMemoryId", "supersededByExportId"),
        ] {
            if let Some(target_id) = row.get(source_field).and_then(Value::as_str) {
                if let Some(mapped) = id_to_export_id.get(target_id) {
                    item.insert(target_field.to_string(), Value::String(mapped.clone()));
                }
            }
        }
        exported.push(Value::Object(item));
    }
    Ok(exported)
}

fn records_for_bulk_export(
    state: &AppState,
    collection: &str,
    body: &Value,
) -> AppResult<Vec<Value>> {
    match body.get("ids") {
        Some(value) if !value.is_null() => {
            let ids = string_array_from_value(Some(value));
            let mut seen = HashSet::new();
            let mut records = Vec::new();
            for id in ids {
                if !seen.insert(id.clone()) {
                    continue;
                }
                if let Some(record) = state.storage.get(collection, &id)? {
                    records.push(record);
                }
            }
            Ok(records)
        }
        _ => list_collection_vec(state, collection),
    }
}

fn list_collection_vec(state: &AppState, collection: &str) -> AppResult<Vec<Value>> {
    Ok(list_collection(state, collection, None)?
        .as_array()
        .cloned()
        .unwrap_or_default())
}

fn bulk_not_found_label(collection: &str) -> &'static str {
    match collection {
        "characters" => "characters",
        "personas" => "personas",
        "prompts" => "presets",
        "lorebooks" => "lorebooks",
        "messages" => "messages",
        _ => "records",
    }
}

fn record_export_name(collection: &str, record: &Value) -> (String, &'static str) {
    match collection {
        "characters" => {
            let data = character_data_value(record);
            let name = data
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            (name, "character")
        }
        "personas" => {
            let name = record
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            (name, "persona")
        }
        "prompts" => {
            let name = record
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            (name, "preset")
        }
        _ => {
            let name = record
                .get("name")
                .or_else(|| record.get("title"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            (name, "record")
        }
    }
}

fn record_id<'a>(record: &'a Value, label: &str) -> AppResult<&'a str> {
    record
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .ok_or_else(|| AppError::invalid_input(format!("{label} record is missing an id")))
}

fn character_data_value(record: &Value) -> Value {
    match record.get("data") {
        Some(Value::Object(map)) => Value::Object(map.clone()),
        Some(Value::String(raw)) => serde_json::from_str::<Value>(raw)
            .ok()
            .filter(Value::is_object)
            .unwrap_or_else(|| json!({})),
        _ => json!({}),
    }
}

fn string_array_for_export(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(Value::as_str)
            .map(str::trim)
            .filter(|item| !item.is_empty())
            .map(ToOwned::to_owned)
            .collect(),
        Some(Value::String(raw)) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Vec::new();
            }
            if let Ok(items) = serde_json::from_str::<Vec<String>>(trimmed) {
                return items
                    .into_iter()
                    .map(|item| item.trim().to_string())
                    .filter(|item| !item.is_empty())
                    .collect();
            }
            trimmed
                .split(',')
                .map(str::trim)
                .filter(|item| !item.is_empty())
                .map(ToOwned::to_owned)
                .collect()
        }
        _ => Vec::new(),
    }
}

fn st_selective_logic(value: Option<&Value>) -> i64 {
    let raw = match value {
        Some(Value::Number(num)) => num.as_i64().unwrap_or(0).to_string(),
        Some(Value::String(raw)) => raw.trim().to_ascii_lowercase(),
        _ => String::new(),
    };
    match raw.as_str() {
        "1" | "not_all" => 1,
        "2" | "not" | "not_any" => 2,
        "3" | "and_all" => 3,
        _ => 0,
    }
}

fn st_role_value(value: Option<&Value>) -> i64 {
    let raw = match value {
        Some(Value::Number(num)) => num.as_i64().unwrap_or(0).to_string(),
        Some(Value::String(raw)) => raw.trim().to_ascii_lowercase(),
        _ => String::new(),
    };
    match raw.as_str() {
        "1" | "user" => 1,
        "2" | "assistant" => 2,
        _ => 0,
    }
}

fn safe_export_name(value: &str, fallback: &str) -> String {
    let mut out = String::new();
    let mut last_sep = false;
    for ch in value.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            last_sep = false;
        } else if ch == '_' {
            if !out.is_empty() && !last_sep {
                out.push('_');
                last_sep = true;
            }
        } else if matches!(ch, '-' | ' ') {
            if !out.is_empty() && !last_sep {
                out.push('-');
                last_sep = true;
            }
        } else if !ch.is_ascii() && ch.is_alphanumeric() {
            out.push(ch);
            last_sep = false;
        } else if !out.is_empty() && !last_sep {
            out.push('-');
            last_sep = true;
        }
    }
    let trimmed = out
        .trim_matches(|ch| ch == '-' || ch == '_' || ch == '.')
        .chars()
        .take(80)
        .collect::<String>();
    let trimmed = trimmed.trim_matches(|ch| ch == '-' || ch == '_' || ch == '.');
    if trimmed.is_empty() || is_windows_reserved_stem(trimmed) {
        fallback.to_string()
    } else {
        trimmed.to_string()
    }
}

fn is_windows_reserved_stem(stem: &str) -> bool {
    matches!(
        stem.to_ascii_uppercase().as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

fn unique_zip_stem(base: &str, used: &mut HashSet<String>) -> String {
    let mut candidate = base.to_string();
    let mut counter = 2usize;
    while !used.insert(candidate.to_ascii_lowercase()) {
        candidate = format!("{base}_{counter}");
        counter += 1;
    }
    candidate
}

fn unique_sprite_archive_filename(stem: &str, ext: &str, used: &mut HashSet<String>) -> String {
    let mut candidate = format!("{stem}.{ext}");
    let mut counter = 2usize;
    while !used.insert(candidate.to_ascii_lowercase()) {
        candidate = format!("{stem}-{counter}.{ext}");
        counter += 1;
    }
    candidate
}

fn linked_embedded_lorebook_id(
    state: &AppState,
    character_id: &str,
    source: &Value,
) -> AppResult<Option<String>> {
    if let Some(candidate_id) = source
        .pointer("/extensions/importMetadata/embeddedLorebook/lorebookId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|id| !id.is_empty())
    {
        if let Some(book) = state.storage.get("lorebooks", candidate_id)? {
            let linked = book.get("characterId").and_then(Value::as_str) == Some(character_id)
                || book.get("sourceCharacterId").and_then(Value::as_str) == Some(character_id);
            if linked {
                return Ok(Some(candidate_id.to_string()));
            }
        }
    }

    let mut filters = Map::new();
    filters.insert(
        "sourceCharacterId".to_string(),
        Value::String(character_id.to_string()),
    );
    let fallback_id = state
        .storage
        .list_where("lorebooks", &filters)?
        .into_iter()
        .find_map(|book| {
            book.get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|id| !id.is_empty())
                .map(ToOwned::to_owned)
        });
    Ok(fallback_id)
}

fn apply_embedded_book_settings(target: &mut Map<String, Value>, book: &Value) {
    if let Some(depth) = book
        .get("scan_depth")
        .or_else(|| book.get("scanDepth"))
        .and_then(Value::as_i64)
    {
        target.insert("scanDepth".to_string(), json!(depth));
    }
    if let Some(budget) = book
        .get("token_budget")
        .or_else(|| book.get("tokenBudget"))
        .and_then(Value::as_i64)
    {
        target.insert("tokenBudget".to_string(), json!(budget));
    }
    if let Some(recursive) = book
        .get("recursive_scanning")
        .or_else(|| book.get("recursiveScanning"))
        .and_then(Value::as_bool)
    {
        target.insert("recursiveScanning".to_string(), json!(recursive));
    }
}

fn remove_duplicate_embedded_lorebooks(
    state: &AppState,
    character_id: &str,
    keep_id: &str,
) -> AppResult<()> {
    let duplicate_ids = state
        .storage
        .list("lorebooks")?
        .into_iter()
        .filter_map(|book| {
            let id = book.get("id").and_then(Value::as_str)?.trim();
            if id.is_empty() || id == keep_id {
                return None;
            }
            let belongs_to_character = book.get("characterId").and_then(Value::as_str)
                == Some(character_id)
                || book.get("sourceCharacterId").and_then(Value::as_str) == Some(character_id);
            let is_embedded_import = book.get("category").and_then(Value::as_str)
                == Some("character")
                && book.get("description").and_then(Value::as_str)
                    == Some(EMBEDDED_LOREBOOK_DESCRIPTION);
            (belongs_to_character && is_embedded_import).then(|| id.to_string())
        })
        .collect::<HashSet<_>>();

    if duplicate_ids.is_empty() {
        return Ok(());
    }

    state.storage.update_collections_atomically(
        vec!["lorebooks", "lorebook-entries", "lorebook-folders"],
        |collections| {
            collections
                .get_mut(0)
                .ok_or_else(|| AppError::new("storage_error", "Lorebook collection missing"))?
                .rows_mut()
                .retain(|row| {
                    row.get("id")
                        .and_then(Value::as_str)
                        .is_none_or(|id| !duplicate_ids.contains(id))
                });
            collections
                .get_mut(1)
                .ok_or_else(|| AppError::new("storage_error", "Lorebook entry collection missing"))?
                .rows_mut()
                .retain(|row| {
                    row.get("lorebookId")
                        .and_then(Value::as_str)
                        .is_none_or(|id| !duplicate_ids.contains(id))
                });
            collections
                .get_mut(2)
                .ok_or_else(|| {
                    AppError::new("storage_error", "Lorebook folder collection missing")
                })?
                .rows_mut()
                .retain(|row| {
                    row.get("lorebookId")
                        .and_then(Value::as_str)
                        .is_none_or(|id| !duplicate_ids.contains(id))
                });
            Ok(())
        },
    )
}

fn patch_embedded_lorebook_pointer(
    state: &AppState,
    character_id: &str,
    data: &mut Value,
    lorebook_id: &str,
    entries_imported: usize,
) -> AppResult<()> {
    if !data.is_object() {
        *data = json!({});
    }
    if let Some(data_object) = data.as_object_mut() {
        let extensions = data_object
            .entry("extensions".to_string())
            .or_insert_with(|| json!({}));
        if !extensions.is_object() {
            *extensions = json!({});
        }
        if let Some(extensions_obj) = extensions.as_object_mut() {
            let import_metadata = extensions_obj
                .entry("importMetadata".to_string())
                .or_insert_with(|| json!({}));
            if !import_metadata.is_object() {
                *import_metadata = json!({});
            }
            if let Some(import_metadata_obj) = import_metadata.as_object_mut() {
                import_metadata_obj.insert(
                    "embeddedLorebook".to_string(),
                    json!({
                        "hasEmbeddedLorebook": true,
                        "lorebookId": lorebook_id,
                        "entriesImported": entries_imported,
                    }),
                );
            }
        }
    }
    state
        .storage
        .patch("characters", character_id, json!({ "data": data }))?;
    Ok(())
}

fn avatar_data_url(state: &AppState, record: &Value) -> Option<String> {
    for field in ["avatar", "avatarPath", "avatarFilePath"] {
        let Some(raw) = record
            .get(field)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        if is_inline_image_data_url(raw) {
            if let Some(valid) = validated_inline_image_data_url(raw) {
                return Some(valid);
            }
            continue;
        }
        if let Some(data_url) = data_url_from_current_file(state, raw) {
            return Some(data_url);
        }
    }
    None
}

fn data_url_from_current_file(state: &AppState, raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if is_inline_image_data_url(trimmed) {
        return validated_inline_image_data_url(trimmed);
    }
    let candidate = resolve_managed_media_path(state, trimmed)?;
    read_managed_image_data_url(state, &candidate, &["avatars", "gallery"])
}

fn validated_inline_image_data_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let (header, payload) = trimmed.split_once(',')?;
    let header_lower = header.trim().to_ascii_lowercase();
    let rest = header_lower.strip_prefix("data:")?;
    let mime = rest.split(';').next()?.trim();
    if !matches!(
        mime,
        "image/png"
            | "image/jpeg"
            | "image/jpg"
            | "image/webp"
            | "image/gif"
            | "image/avif"
            | "image/svg+xml"
    ) {
        return None;
    }
    if !rest.contains(";base64") {
        return None;
    }
    let bytes = general_purpose::STANDARD.decode(payload.trim()).ok()?;
    if bytes.is_empty() || bytes.len() > MAX_EXPORT_IMAGE_BYTES {
        return None;
    }
    validate_image_bytes_for_mime(Some(mime), &bytes).ok()?;
    Some(trimmed.to_string())
}

fn resolve_managed_media_path(state: &AppState, raw: &str) -> Option<PathBuf> {
    let trimmed = raw.trim();
    if let Some(encoded) = trimmed
        .strip_prefix("asset://localhost/")
        .or_else(|| trimmed.strip_prefix("http://asset.localhost/"))
        .or_else(|| trimmed.strip_prefix("https://asset.localhost/"))
    {
        let encoded = encoded
            .split(['?', '#'])
            .next()
            .filter(|value| !value.is_empty())?;
        return Some(decoded_url_to_path(&percent_decode(encoded)));
    }
    if let Some(encoded) = trimmed.strip_prefix("file://") {
        let encoded = encoded
            .split(['?', '#'])
            .next()
            .filter(|value| !value.is_empty())?;
        return Some(decoded_url_to_path(&percent_decode(encoded)));
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return None;
    }

    let path_without_query = trimmed.split(['?', '#']).next().unwrap_or(trimmed);
    for (prefix, root) in [
        ("/api/avatars/file/", "avatars"),
        ("api/avatars/file/", "avatars"),
        ("/api/gallery/file/", "gallery"),
        ("api/gallery/file/", "gallery"),
        ("/avatars/", "avatars"),
        ("avatars/", "avatars"),
        ("/gallery/", "gallery"),
        ("gallery/", "gallery"),
    ] {
        if let Some(rel) = path_without_query.strip_prefix(prefix) {
            let decoded = percent_decode(rel);
            let rel_path = Path::new(&decoded);
            if is_safe_relative_subpath(rel_path) {
                return Some(state.data_dir.join(root).join(rel_path));
            }
            return None;
        }
    }

    let direct = PathBuf::from(path_without_query);
    if direct.is_absolute() {
        return Some(direct);
    }
    None
}

fn decoded_url_to_path(decoded: &str) -> PathBuf {
    let bytes = decoded.as_bytes();
    if bytes.len() >= 4
        && bytes[0] == b'/'
        && bytes[1].is_ascii_alphabetic()
        && bytes[2] == b':'
        && (bytes[3] == b'/' || bytes[3] == b'\\')
    {
        return PathBuf::from(&decoded[1..]);
    }
    PathBuf::from(decoded)
}

fn is_safe_relative_subpath(path: &Path) -> bool {
    let mut has_normal = false;
    for component in path.components() {
        match component {
            Component::Normal(_) => has_normal = true,
            _ => return false,
        }
    }
    has_normal
}

fn read_managed_image_data_url(
    state: &AppState,
    candidate: &Path,
    allowed_roots: &[&str],
) -> Option<String> {
    if candidate
        .components()
        .any(|component| matches!(component, Component::ParentDir))
    {
        return None;
    }
    let symlink_meta = fs::symlink_metadata(candidate).ok()?;
    if symlink_meta.file_type().is_symlink() || !symlink_meta.is_file() {
        return None;
    }
    let canonical_file = fs::canonicalize(candidate).ok()?;

    let mut matched_root = None;
    for root_name in allowed_roots {
        let root_path = state.data_dir.join(root_name);
        let Ok(root_meta) = fs::symlink_metadata(&root_path) else {
            continue;
        };
        if root_meta.file_type().is_symlink() || !root_meta.is_dir() {
            continue;
        }
        let Ok(canonical_root) = fs::canonicalize(&root_path) else {
            continue;
        };
        if canonical_file.starts_with(&canonical_root)
            && !has_symlink_between(candidate, &root_path)
        {
            matched_root = Some(canonical_root);
            break;
        }
    }
    matched_root?;

    let mime = image_mime_for_path(&canonical_file)?;
    let bytes = read_regular_file_limited(candidate, MAX_EXPORT_IMAGE_BYTES)?;
    if bytes.is_empty() {
        return None;
    }
    validate_image_bytes_for_mime(Some(mime), &bytes).ok()?;
    Some(format!(
        "data:{mime};base64,{}",
        general_purpose::STANDARD.encode(bytes)
    ))
}

fn has_symlink_between(path: &Path, root: &Path) -> bool {
    let mut current = path.to_path_buf();
    loop {
        let Ok(meta) = fs::symlink_metadata(&current) else {
            return true;
        };
        if meta.file_type().is_symlink() {
            return true;
        }
        if same_file::is_same_file(&current, root).unwrap_or(false) {
            return false;
        }
        let Some(parent) = current.parent() else {
            return true;
        };
        if parent == current {
            return true;
        }
        current = parent.to_path_buf();
    }
}

fn read_regular_file_limited(path: &Path, max_bytes: usize) -> Option<Vec<u8>> {
    let symlink_meta = fs::symlink_metadata(path).ok()?;
    if symlink_meta.file_type().is_symlink() || !symlink_meta.is_file() {
        return None;
    }
    if symlink_meta.len() == 0 || symlink_meta.len() > max_bytes as u64 {
        return None;
    }
    let file = File::open(path).ok()?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > max_bytes as u64 {
        return None;
    }
    let mut bytes = Vec::new();
    let mut reader = file.take((max_bytes as u64).saturating_add(1));
    reader.read_to_end(&mut bytes).ok()?;
    if bytes.is_empty() || bytes.len() > max_bytes {
        return None;
    }
    Some(bytes)
}

fn image_mime_for_path(path: &Path) -> Option<&'static str> {
    let ext = path
        .extension()
        .and_then(|value| value.to_str())?
        .to_ascii_lowercase();
    image_mime_for_extension(&ext)
}

fn image_mime_for_extension(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "avif" => Some("image/avif"),
        "svg" => Some("image/svg+xml"),
        _ => None,
    }
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut output = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) =
                (hex_nibble(bytes[index + 1]), hex_nibble(bytes[index + 2]))
            {
                output.push((hi << 4) | lo);
                index += 3;
                continue;
            }
        }
        output.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&output).to_string()
}

fn hex_nibble(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn gallery_for_character(state: &AppState, character_id: &str) -> AppResult<Vec<Value>> {
    let rows = list_collection(
        state,
        "character-gallery",
        Some(("characterId", character_id)),
    )?
    .as_array()
    .cloned()
    .unwrap_or_default();
    let mut exported = Vec::new();
    for record in &rows {
        let data_url = record
            .get("data")
            .or_else(|| record.get("url"))
            .and_then(Value::as_str)
            .filter(|value| is_inline_image_data_url(value))
            .and_then(validated_inline_image_data_url)
            .or_else(|| {
                managed_record_file_path(state, "gallery", record, "filePath", "filename")
                    .ok()
                    .flatten()
                    .and_then(|path| read_managed_image_data_url(state, &path, &["gallery"]))
            });
        let Some(data_url) = data_url else {
            continue;
        };
        let filename = record
            .get("filename")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .unwrap_or("gallery.png");
        exported.push(json!({
            "filename": filename,
            "data": data_url,
            "prompt": record.get("prompt").cloned().unwrap_or_else(|| json!("")),
            "provider": record.get("provider").cloned().unwrap_or_else(|| json!("")),
            "model": record.get("model").cloned().unwrap_or_else(|| json!("")),
            "width": record.get("width").cloned().unwrap_or(Value::Null),
            "height": record.get("height").cloned().unwrap_or(Value::Null),
        }));
    }
    Ok(exported)
}

#[derive(Clone)]
struct DiscoveredSprite {
    expression: String,
    filename: String,
    ext: String,
    path: PathBuf,
}

struct SpriteArchiveItem {
    expression: String,
    archive_filename: String,
    path: PathBuf,
}

fn validate_sprite_owner_id(id: &str, owner_kind: SpriteExportOwnerKind) -> AppResult<&str> {
    let trimmed = id.trim();
    let invalid = || {
        AppError::invalid_input(match owner_kind {
            SpriteExportOwnerKind::Character => "Invalid character id",
            SpriteExportOwnerKind::Persona => "Invalid persona id",
        })
    };
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains(':')
        || trimmed.contains('\0')
    {
        return Err(invalid());
    }
    let mut components = Path::new(trimmed).components();
    if !matches!(
        (components.next(), components.next()),
        (Some(Component::Normal(_)), None)
    ) {
        return Err(invalid());
    }
    if owner_kind == SpriteExportOwnerKind::Character && trimmed.eq_ignore_ascii_case("personas") {
        return Err(AppError::invalid_input("Invalid character id"));
    }
    Ok(trimmed)
}

fn sprite_candidate_dirs(
    state: &AppState,
    owner_id: &str,
    owner_kind: SpriteExportOwnerKind,
) -> Vec<PathBuf> {
    let sprites_root = state.data_dir.join("sprites");
    match owner_kind {
        SpriteExportOwnerKind::Character => vec![sprites_root.join(owner_id)],
        SpriteExportOwnerKind::Persona => {
            let mut dirs = vec![sprites_root.join("personas").join(owner_id)];
            if !owner_id.eq_ignore_ascii_case("personas") {
                dirs.push(sprites_root.join(owner_id));
            }
            dirs
        }
    }
}

fn collect_sprite_files(
    state: &AppState,
    owner_id: &str,
    owner_kind: SpriteExportOwnerKind,
) -> AppResult<Vec<DiscoveredSprite>> {
    let sprites_root = state.data_dir.join("sprites");
    let Ok(root_meta) = fs::symlink_metadata(&sprites_root) else {
        return Ok(Vec::new());
    };
    if root_meta.file_type().is_symlink() || !root_meta.is_dir() {
        return Ok(Vec::new());
    }
    let canonical_sprites_root = fs::canonicalize(&sprites_root)?;

    let mut seen_filenames = HashSet::new();
    let mut sprites = Vec::new();
    for dir in sprite_candidate_dirs(state, owner_id, owner_kind) {
        let Ok(dir_meta) = fs::symlink_metadata(&dir) else {
            continue;
        };
        if dir_meta.file_type().is_symlink() || !dir_meta.is_dir() {
            continue;
        }
        if has_symlink_between(&dir, &sprites_root) {
            continue;
        }
        let Ok(canonical_dir) = fs::canonicalize(&dir) else {
            continue;
        };
        if !canonical_dir.starts_with(&canonical_sprites_root) {
            continue;
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if meta.file_type().is_symlink() || !meta.is_file() {
                continue;
            }
            let Ok(canonical_file) = fs::canonicalize(&path) else {
                continue;
            };
            if !canonical_file.starts_with(&canonical_sprites_root)
                || !canonical_file.starts_with(&canonical_dir)
            {
                continue;
            }
            let Some(filename) = path.file_name().and_then(|value| value.to_str()) else {
                continue;
            };
            let Some(ext) = path
                .extension()
                .and_then(|value| value.to_str())
                .map(str::to_ascii_lowercase)
            else {
                continue;
            };
            if !ALLOWED_SPRITE_EXTENSIONS.contains(&ext.as_str()) {
                continue;
            }
            if !seen_filenames.insert(filename.to_ascii_lowercase()) {
                continue;
            }
            let expression = path
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or(filename)
                .to_string();
            sprites.push(DiscoveredSprite {
                expression,
                filename: filename.to_string(),
                ext,
                path,
            });
        }
    }

    sprites.sort_by(|left, right| {
        left.filename
            .to_ascii_lowercase()
            .cmp(&right.filename.to_ascii_lowercase())
            .then_with(|| left.filename.cmp(&right.filename))
    });
    Ok(sprites)
}

fn read_verified_sprite_bytes(
    path: &Path,
    sprites_root: &Path,
    canonical_sprites_root: &Path,
) -> AppResult<Option<Vec<u8>>> {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return Ok(None);
    };
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Ok(None);
    }
    if has_symlink_between(path, sprites_root) {
        return Ok(None);
    }
    let Ok(canonical_file) = fs::canonicalize(path) else {
        return Ok(None);
    };
    if !canonical_file.starts_with(canonical_sprites_root) {
        return Ok(None);
    }
    Ok(read_regular_file_limited(path, MAX_EXPORT_IMAGE_BYTES))
}

fn sprites_for_owner(
    state: &AppState,
    owner_id: &str,
    owner_kind: SpriteExportOwnerKind,
) -> AppResult<Vec<Value>> {
    let owner_id = validate_sprite_owner_id(owner_id, owner_kind)?;
    let discovered = collect_sprite_files(state, owner_id, owner_kind)?;
    if discovered.is_empty() {
        return Ok(Vec::new());
    }
    let sprites_root = state.data_dir.join("sprites");
    let canonical_sprites_root = fs::canonicalize(&sprites_root)?;
    let mut exported = Vec::new();
    for sprite in discovered {
        let Some(mime) = image_mime_for_extension(&sprite.ext) else {
            continue;
        };
        let Some(bytes) =
            read_verified_sprite_bytes(&sprite.path, &sprites_root, &canonical_sprites_root)?
        else {
            continue;
        };
        if validate_image_bytes_for_mime(Some(mime), &bytes).is_err() {
            continue;
        }
        exported.push(json!({
            "expression": sprite.expression,
            "filename": sprite.filename,
            "data": format!("data:{mime};base64,{}", general_purpose::STANDARD.encode(bytes)),
        }));
    }
    Ok(exported)
}

fn sprite_archive_folder_name(
    state: &AppState,
    owner_id: &str,
    owner_kind: SpriteExportOwnerKind,
) -> AppResult<String> {
    let record_name = state
        .storage
        .get(owner_kind.collection(), owner_id)?
        .map(|record| record_export_name(owner_kind.collection(), &record).0)
        .filter(|name| !name.trim().is_empty());
    let fallback = safe_export_name(owner_id, "sprites");
    Ok(match record_name {
        Some(name) => safe_export_name(&name, &fallback),
        None => fallback,
    })
}

fn avatar_data_url_to_png_bytes(data_url: &str) -> AppResult<Vec<u8>> {
    let (header, payload) = data_url
        .trim()
        .split_once(',')
        .ok_or_else(|| AppError::new("png_export_error", "Invalid avatar data URL"))?;
    let mime = header
        .trim()
        .strip_prefix("data:")
        .or_else(|| {
            header
                .trim()
                .get(..5)
                .filter(|prefix| prefix.eq_ignore_ascii_case("data:"))
                .map(|_| &header.trim()[5..])
        })
        .and_then(|rest| rest.split(';').next())
        .unwrap_or("")
        .to_ascii_lowercase();
    let bytes = general_purpose::STANDARD
        .decode(payload.trim())
        .map_err(|error| {
            AppError::new(
                "png_export_error",
                format!("Invalid avatar base64: {error}"),
            )
        })?;
    if mime == "image/png" && bytes.starts_with(PNG_SIGNATURE) {
        return Ok(bytes);
    }
    let decoded = image::load_from_memory(&bytes).map_err(|error| {
        AppError::new(
            "png_export_error",
            format!("Could not decode avatar: {error}"),
        )
    })?;
    let mut output = Cursor::new(Vec::new());
    decoded
        .write_to(&mut output, image::ImageFormat::Png)
        .map_err(|error| {
            AppError::new(
                "png_export_error",
                format!("Could not encode avatar PNG: {error}"),
            )
        })?;
    Ok(output.into_inner())
}

fn blank_transparent_png() -> AppResult<Vec<u8>> {
    let image = image::RgbaImage::from_pixel(1, 1, image::Rgba([0, 0, 0, 0]));
    let mut output = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image)
        .write_to(&mut output, image::ImageFormat::Png)
        .map_err(|error| {
            AppError::new(
                "png_export_error",
                format!("Could not generate fallback PNG: {error}"),
            )
        })?;
    Ok(output.into_inner())
}

fn inject_png_chara_chunk(png_bytes: &[u8], card: &Value) -> AppResult<Vec<u8>> {
    if png_bytes.len() < PNG_SIGNATURE.len() || &png_bytes[..PNG_SIGNATURE.len()] != PNG_SIGNATURE {
        return Err(AppError::new(
            "png_export_error",
            "Avatar image is not a valid PNG",
        ));
    }
    let card_json = serde_json::to_vec(card)?;
    let encoded_card = general_purpose::STANDARD.encode(card_json);
    let mut chara_data = Vec::with_capacity(6 + encoded_card.len());
    chara_data.extend_from_slice(b"chara\0");
    chara_data.extend_from_slice(encoded_card.as_bytes());
    let chara_len = u32::try_from(chara_data.len()).map_err(|_| {
        AppError::new(
            "png_export_error",
            "Character metadata exceeds PNG chunk size limit",
        )
    })?;
    let chara_crc = png_crc32(b"tEXt", &chara_data);

    let mut output = Vec::with_capacity(png_bytes.len() + chara_data.len() + 12);
    output.extend_from_slice(PNG_SIGNATURE);

    let mut offset = PNG_SIGNATURE.len();
    let mut inserted = false;
    let mut saw_iend = false;

    while offset + 12 <= png_bytes.len() {
        let length = u32::from_be_bytes([
            png_bytes[offset],
            png_bytes[offset + 1],
            png_bytes[offset + 2],
            png_bytes[offset + 3],
        ]) as usize;
        let chunk_type = &png_bytes[offset + 4..offset + 8];
        let data_start = offset + 8;
        let Some(data_end) = data_start.checked_add(length) else {
            return Err(AppError::new(
                "png_export_error",
                "Avatar PNG chunk length overflow",
            ));
        };
        let Some(chunk_end) = data_end.checked_add(4) else {
            return Err(AppError::new(
                "png_export_error",
                "Avatar PNG chunk length overflow",
            ));
        };
        if chunk_end > png_bytes.len() {
            return Err(AppError::new(
                "png_export_error",
                "Avatar PNG chunk is truncated",
            ));
        }

        let payload = &png_bytes[data_start..data_end];
        let is_existing_card_chunk = matches!(chunk_type, b"tEXt" | b"iTXt")
            && payload
                .iter()
                .position(|&byte| byte == 0)
                .map(|null_index| &payload[..null_index])
                .is_some_and(|keyword| keyword == b"chara" || keyword == b"ccv3");

        if !inserted && (chunk_type == b"IDAT" || chunk_type == b"IEND") {
            output.extend_from_slice(&chara_len.to_be_bytes());
            output.extend_from_slice(b"tEXt");
            output.extend_from_slice(&chara_data);
            output.extend_from_slice(&chara_crc.to_be_bytes());
            inserted = true;
        }

        if !is_existing_card_chunk {
            output.extend_from_slice(&png_bytes[offset..chunk_end]);
        }

        offset = chunk_end;
        if chunk_type == b"IEND" {
            saw_iend = true;
            break;
        }
    }

    if !inserted || !saw_iend {
        return Err(AppError::new(
            "png_export_error",
            "Avatar PNG is missing an IEND chunk",
        ));
    }

    Ok(output)
}

fn png_crc32(chunk_type: &[u8; 4], data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &byte in chunk_type.iter().chain(data.iter()) {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            if (crc & 1) != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage_commands::media_uploads::file_path_asset_url;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TempRoot(PathBuf);

    impl Drop for TempRoot {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn test_state(name: &str) -> (TempRoot, AppState) {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock after epoch")
            .as_nanos();
        let root = std::env::temp_dir().join(format!(
            "marinara-exports-test-{name}-{}-{nonce}",
            std::process::id()
        ));
        let state = AppState::from_data_dir(&root, Vec::new()).expect("test state should init");
        (TempRoot(root), state)
    }

    fn sample_png_bytes(rgba: [u8; 4]) -> Vec<u8> {
        let image = image::RgbaImage::from_pixel(2, 2, image::Rgba(rgba));
        let mut cursor = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(image)
            .write_to(&mut cursor, image::ImageFormat::Png)
            .expect("sample PNG should encode");
        cursor.into_inner()
    }

    fn sample_jpeg_bytes() -> Vec<u8> {
        let image = image::RgbImage::from_pixel(2, 2, image::Rgb([12, 34, 56]));
        let mut cursor = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(image)
            .write_to(&mut cursor, image::ImageFormat::Jpeg)
            .expect("sample JPEG should encode");
        cursor.into_inner()
    }

    fn decode_download_bytes(download: &Value) -> Vec<u8> {
        let base64 = download["base64"]
            .as_str()
            .expect("download should carry base64");
        general_purpose::STANDARD
            .decode(base64)
            .expect("download base64 should decode")
    }

    fn decode_download_json(download: &Value) -> Value {
        serde_json::from_slice(&decode_download_bytes(download))
            .expect("download JSON should parse")
    }

    fn read_zip_entries(bytes: &[u8]) -> HashMap<String, Vec<u8>> {
        let mut archive =
            zip::ZipArchive::new(Cursor::new(bytes)).expect("ZIP archive should open");
        let mut entries = HashMap::new();
        for index in 0..archive.len() {
            let mut file = archive.by_index(index).expect("ZIP entry should read");
            let mut data = Vec::new();
            file.read_to_end(&mut data)
                .expect("ZIP entry bytes should read");
            let entry_name = file
                .name()
                .expect("ZIP entry name should decode")
                .into_owned();
            entries.insert(entry_name, data);
        }
        entries
    }

    fn read_png_text_chunks(bytes: &[u8]) -> Vec<(String, String)> {
        assert!(bytes.starts_with(PNG_SIGNATURE));
        let mut offset = 8;
        let mut chunks = Vec::new();
        while offset + 12 <= bytes.len() {
            let len = u32::from_be_bytes(bytes[offset..offset + 4].try_into().unwrap()) as usize;
            let chunk_type: [u8; 4] = bytes[offset + 4..offset + 8].try_into().unwrap();
            let payload = &bytes[offset + 8..offset + 8 + len];
            let stored_crc = u32::from_be_bytes(
                bytes[offset + 8 + len..offset + 12 + len]
                    .try_into()
                    .unwrap(),
            );
            assert_eq!(
                stored_crc,
                png_crc32(&chunk_type, payload),
                "chunk CRC32 must match"
            );
            if &chunk_type == b"tEXt" || &chunk_type == b"iTXt" {
                if let Some(null_idx) = payload.iter().position(|&b| b == 0) {
                    let key = String::from_utf8_lossy(&payload[..null_idx]).to_string();
                    let val = String::from_utf8_lossy(&payload[null_idx + 1..]).to_string();
                    chunks.push((key, val));
                }
            }
            offset += 12 + len;
            if &chunk_type == b"IEND" {
                break;
            }
        }
        chunks
    }

    #[test]
    fn png_crc32_matches_known_iend_vector() {
        assert_eq!(png_crc32(b"IEND", &[]), 0xAE42_6082);
    }

    #[test]
    fn native_and_compatible_character_exports_include_expected_assets_and_memories() {
        let (_root, state) = test_state("character-native-compatible");
        let avatar_dir = state.data_dir.join("avatars").join("characters");
        fs::create_dir_all(&avatar_dir).unwrap();
        let avatar_path = avatar_dir.join("mira.png");
        fs::write(&avatar_path, sample_png_bytes([10, 20, 30, 255])).unwrap();

        let sprite_dir = state.data_dir.join("sprites").join("char-1");
        fs::create_dir_all(&sprite_dir).unwrap();
        fs::write(
            sprite_dir.join("happy.png"),
            sample_png_bytes([1, 2, 3, 255]),
        )
        .unwrap();

        let gallery_dir = state.data_dir.join("gallery");
        fs::create_dir_all(&gallery_dir).unwrap();
        let gallery_path = gallery_dir.join("scene.png");
        fs::write(&gallery_path, sample_png_bytes([9, 8, 7, 255])).unwrap();

        state
            .storage
            .upsert_with_id(
                "characters",
                "char-1",
                json!({
                    "data": {
                        "name": "Mira Koi",
                        "description": "Keeper of lanterns",
                        "tags": ["shrine"]
                    },
                    "avatarPath": file_path_asset_url(&avatar_path),
                    "avatarFilePath": avatar_path.to_string_lossy(),
                    "comment": "Creator note",
                    "createdAt": "2026-01-01T00:00:00Z",
                    "updatedAt": "2026-01-02T00:00:00Z"
                }),
            )
            .unwrap();
        state
            .storage
            .upsert_with_id(
                "character-gallery",
                "gal-1",
                json!({
                    "characterId": "char-1",
                    "filePath": gallery_path.to_string_lossy(),
                    "filename": "scene.png",
                    "prompt": "Lantern bridge"
                }),
            )
            .unwrap();
        state
            .storage
            .upsert_with_id(
                "lorebooks",
                "lb-shared",
                json!({
                    "name": "Shrine Lore",
                    "enabled": true,
                    "characterIds": ["char-1"]
                }),
            )
            .unwrap();
        state
            .storage
            .upsert_with_id(
                "lorebook-entries",
                "entry-1",
                json!({
                    "lorebookId": "lb-shared",
                    "name": "Lantern Rule",
                    "keys": ["lantern"],
                    "content": "Never extinguish the blue flame.",
                    "position": 2,
                    "depth": 3,
                    "role": "assistant"
                }),
            )
            .unwrap();

        // Memories: two in-scope linked to each other, one pointing outside export set, one other character.
        state
            .storage
            .upsert_with_id(
                "canonical-memories",
                "mem-b",
                json!({
                    "scope": { "kind": "character", "id": "char-1" },
                    "kind": "fact",
                    "status": "active",
                    "title": "Moved key",
                    "content": "Moved key to desk.",
                    "confidence": 0.9,
                    "tags": ["keys"],
                    "supersedesMemoryId": "mem-a",
                    "supersededByMemoryId": "mem-outside"
                }),
            )
            .unwrap();
        state
            .storage
            .upsert_with_id(
                "canonical-memories",
                "mem-a",
                json!({
                    "scope": { "kind": "character", "id": "char-1" },
                    "kind": "fact",
                    "status": "superseded",
                    "title": "Old key",
                    "content": "Kept key under clock.",
                    "confidence": 0.8,
                    "tags": ["keys"],
                    "supersededByMemoryId": "mem-b"
                }),
            )
            .unwrap();
        state
            .storage
            .upsert_with_id(
                "canonical-memories",
                "mem-outside",
                json!({
                    "scope": { "kind": "character", "id": "char-other" },
                    "kind": "fact",
                    "status": "active",
                    "content": "Other character memory"
                }),
            )
            .unwrap();

        let native_without = export_record_with_options(
            &state,
            "marinara_character",
            "characters",
            "char-1",
            Some("native"),
            false,
        )
        .unwrap();
        assert_eq!(native_without["filename"], "Mira-Koi.dekoi.json");
        let native_without_json = decode_download_json(&native_without);
        assert_eq!(native_without_json["type"], "marinara_character");
        assert!(native_without_json["data"]["avatar"]
            .as_str()
            .unwrap()
            .starts_with("data:image/png;base64,"));
        assert_eq!(
            native_without_json["data"]["sprites"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            native_without_json["data"]["gallery"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert!(native_without_json["data"].get("memories").is_none());

        let native_with = export_record_with_options(
            &state,
            "marinara_character",
            "characters",
            "char-1",
            Some("native"),
            true,
        )
        .unwrap();
        let native_with_json = decode_download_json(&native_with);
        let memories = native_with_json["data"]["memories"].as_array().unwrap();
        assert_eq!(memories.len(), 2);
        assert_eq!(memories[0]["exportId"], "memory-1");
        assert_eq!(memories[0]["supersededByExportId"], "memory-2");
        assert_eq!(memories[1]["exportId"], "memory-2");
        assert_eq!(memories[1]["supersedesExportId"], "memory-1");
        assert!(
            memories[1].get("supersededByExportId").is_none(),
            "links outside export set must not be emitted"
        );

        let compatible = export_record(
            &state,
            "marinara_character",
            "characters",
            "char-1",
            Some("compatible"),
        )
        .unwrap();
        assert_eq!(compatible["filename"], "Mira-Koi.json");
        let compat_json = decode_download_json(&compatible);
        assert_eq!(compat_json["spec"], "chara_card_v2");
        let entry = &compat_json["data"]["character_book"]["entries"][0];
        assert_eq!(entry["content"], "Never extinguish the blue flame.");
        assert_eq!(entry["extensions"]["position"], 4);
    }

    #[test]
    fn v3_and_charx_exports_delegate_with_reports_and_bulk_stem_deduplication() {
        let (_root, state) = test_state("v3-charx-delegation");
        let avatar_dir = state.data_dir.join("avatars").join("characters");
        fs::create_dir_all(&avatar_dir).unwrap();
        let avatar_path = avatar_dir.join("hero.png");
        fs::write(&avatar_path, sample_png_bytes([255, 0, 0, 255])).unwrap();

        for id in ["hero-1", "hero-2"] {
            state
                .storage
                .upsert_with_id(
                    "characters",
                    id,
                    json!({
                        "data": { "name": "Hero" },
                        "avatarFilePath": avatar_path.to_string_lossy()
                    }),
                )
                .unwrap();
        }

        let v3 = export_record_with_options(
            &state,
            "marinara_character",
            "characters",
            "hero-1",
            Some("v3"),
            true,
        )
        .unwrap();
        assert_eq!(v3["filename"], "Hero.json");
        assert_eq!(v3["contentType"], "application/json");
        assert!(!v3["report"]["skipped"].as_array().unwrap().is_empty());
        let v3_card = decode_download_json(&v3);
        assert_eq!(v3_card["spec"], "chara_card_v3");

        let charx = export_record_with_options(
            &state,
            "marinara_character",
            "characters",
            "hero-1",
            Some("charx"),
            false,
        )
        .unwrap();
        assert_eq!(charx["filename"], "Hero.charx");
        assert_eq!(charx["contentType"], "application/zip");
        let charx_entries = read_zip_entries(&decode_download_bytes(&charx));
        assert!(charx_entries.contains_key("card.json"));
        assert!(charx_entries.contains_key("assets/icon/images/main.png"));

        let bulk_charx = export_records(
            &state,
            "marinara_characters",
            "characters",
            json!({ "ids": ["hero-1", "hero-2"], "format": "charx" }),
        )
        .unwrap();
        assert_eq!(bulk_charx["filename"], "charx-characters.zip");
        let bulk_entries = read_zip_entries(&decode_download_bytes(&bulk_charx));
        assert!(bulk_entries.contains_key("Hero.charx"));
        assert!(bulk_entries.contains_key("Hero_2.charx"));
        assert_eq!(
            bulk_charx["report"]["included"].as_array().unwrap().len(),
            2
        );

        state
            .storage
            .upsert_with_id("personas", "persona-1", json!({ "name": "Reader" }))
            .unwrap();
        let non_char_err = export_record(
            &state,
            "marinara_persona",
            "personas",
            "persona-1",
            Some("v3"),
        )
        .unwrap_err();
        assert_eq!(non_char_err.code, "invalid_input");
    }

    #[test]
    fn persona_prompt_lorebook_and_compatible_profile_exports_match_contracts() {
        let (_root, state) = test_state("persona-prompt-lorebook-profile");
        state
            .storage
            .upsert_with_id(
                "personas",
                "p-1",
                json!({
                    "name": "Chai",
                    "description": "Writer",
                    "isActive": true,
                    "avatarPath": "ignored",
                    "createdAt": "2026-01-01T00:00:00Z"
                }),
            )
            .unwrap();

        let persona_native =
            export_record(&state, "marinara_persona", "personas", "p-1", None).unwrap();
        let persona_native_json = decode_download_json(&persona_native);
        assert_eq!(persona_native_json["type"], "marinara_persona");
        assert!(persona_native_json["data"].get("isActive").is_none());
        assert!(persona_native_json["data"].get("id").is_none());
        assert_eq!(persona_native_json["data"]["name"], "Chai");

        let persona_compat = export_record(
            &state,
            "marinara_persona",
            "personas",
            "p-1",
            Some("compatible"),
        )
        .unwrap();
        let persona_compat_json = decode_download_json(&persona_compat);
        assert_eq!(
            persona_compat_json["extensions"]["marinara"]["source"],
            COMPATIBLE_EXPORT_SOURCE
        );

        state
            .storage
            .upsert_with_id("prompts", "preset-1", json!({ "name": "Story Preset" }))
            .unwrap();
        state
            .storage
            .upsert_with_id(
                "prompt-sections",
                "sec-1",
                json!({ "presetId": "preset-1", "name": "System" }),
            )
            .unwrap();
        state
            .storage
            .upsert_with_id(
                "prompt-groups",
                "grp-1",
                json!({ "presetId": "preset-1", "name": "Core" }),
            )
            .unwrap();
        state
            .storage
            .upsert_with_id(
                "prompt-variables",
                "var-1",
                json!({ "presetId": "preset-1", "name": "Tone" }),
            )
            .unwrap();

        let prompt_env = export_prompt(&state, "preset-1").unwrap();
        assert_eq!(prompt_env["type"], "marinara_preset");
        assert_eq!(prompt_env["data"]["sections"].as_array().unwrap().len(), 1);
        assert_eq!(prompt_env["data"]["groups"].as_array().unwrap().len(), 1);
        assert_eq!(
            prompt_env["data"]["choiceBlocks"].as_array().unwrap().len(),
            1
        );

        state
            .storage
            .upsert_with_id("lorebooks", "lb-1", json!({ "name": "World Atlas" }))
            .unwrap();
        state
            .storage
            .upsert_with_id(
                "lorebook-entries",
                "lbe-1",
                json!({
                    "lorebookId": "lb-1",
                    "name": "River Town",
                    "keys": ["river"],
                    "secondaryKeys": ["bridge"],
                    "content": "Fog rolls in at dusk.",
                    "enabled": false,
                    "selective": true,
                    "selectiveLogic": "and_all",
                    "role": "user"
                }),
            )
            .unwrap();
        state
            .storage
            .upsert_with_id(
                "lorebook-folders",
                "lbf-1",
                json!({ "lorebookId": "lb-1", "name": "Places" }),
            )
            .unwrap();

        let lb_compat = export_lorebook(&state, "lb-1", Some("compatible")).unwrap();
        assert_eq!(lb_compat["name"], "World Atlas");
        assert_eq!(lb_compat["entries"]["0"]["disable"], true);
        assert_eq!(lb_compat["entries"]["0"]["selectiveLogic"], 3);
        assert_eq!(lb_compat["entries"]["0"]["role"], 1);
        assert_eq!(lb_compat["entries"]["0"]["order"], 100);
        assert_eq!(lb_compat["entries"]["0"]["depth"], 4);

        let lb_native = export_lorebook(&state, "lb-1", None).unwrap();
        assert_eq!(lb_native["type"], "marinara_lorebook");
        assert_eq!(lb_native["data"]["folders"].as_array().unwrap().len(), 1);

        let lb_bulk =
            export_lorebooks(&state, json!({ "ids": ["lb-1"], "format": "compatible" })).unwrap();
        assert_eq!(lb_bulk["filename"], "compatible-lorebooks.zip");
        assert!(read_zip_entries(&decode_download_bytes(&lb_bulk)).contains_key("World-Atlas.json"));

        let missing_lb = export_lorebooks(&state, json!({ "ids": ["nope"] })).unwrap_err();
        assert_eq!(missing_lb.code, "not_found");

        state
            .storage
            .upsert_with_id("characters", "c-1", json!({ "data": { "name": "Koi" } }))
            .unwrap();
        let profile = export_compatible_profile(&state).unwrap();
        assert_eq!(profile["filename"], "de-koi-compatible-export.zip");
        let profile_entries = read_zip_entries(&decode_download_bytes(&profile));
        assert!(profile_entries.contains_key("characters/Koi.json"));
        assert!(profile_entries.contains_key("personas/Chai.json"));
        assert!(profile_entries.contains_key("lorebooks/World-Atlas.json"));
    }

    #[test]
    fn export_character_png_generates_fallback_converts_jpeg_and_strips_old_chara_chunks() {
        let (_root, state) = test_state("character-png");
        state
            .storage
            .upsert_with_id(
                "characters",
                "no-avatar",
                json!({ "data": { "name": "Ghost" } }),
            )
            .unwrap();

        let fallback = export_character_png(&state, "no-avatar").unwrap();
        assert_eq!(fallback["filename"], "Ghost.png");
        assert_eq!(fallback["contentType"], "image/png");
        let fallback_bytes = decode_download_bytes(&fallback);
        let decoded = image::load_from_memory(&fallback_bytes).expect("fallback PNG decodes");
        assert_eq!((decoded.width(), decoded.height()), (1, 1));
        let chunks = read_png_text_chunks(&fallback_bytes);
        assert_eq!(chunks.len(), 1);
        assert_eq!(chunks[0].0, "chara");
        let embedded: Value =
            serde_json::from_slice(&general_purpose::STANDARD.decode(&chunks[0].1).unwrap())
                .unwrap();
        assert_eq!(embedded["data"]["name"], "Ghost");

        // JPEG avatar conversion.
        let avatar_dir = state.data_dir.join("avatars").join("characters");
        fs::create_dir_all(&avatar_dir).unwrap();
        let jpg_path = avatar_dir.join("portrait.jpg");
        fs::write(&jpg_path, sample_jpeg_bytes()).unwrap();
        state
            .storage
            .upsert_with_id(
                "characters",
                "jpg-char",
                json!({
                    "data": { "name": "Amber" },
                    "avatarFilePath": jpg_path.to_string_lossy()
                }),
            )
            .unwrap();
        let jpg_export = export_character_png(&state, "jpg-char").unwrap();
        let jpg_png_bytes = decode_download_bytes(&jpg_export);
        let decoded_jpg = image::load_from_memory(&jpg_png_bytes).expect("converted PNG decodes");
        assert_eq!((decoded_jpg.width(), decoded_jpg.height()), (2, 2));
        let jpg_chunks = read_png_text_chunks(&jpg_png_bytes);
        assert_eq!(jpg_chunks.len(), 1);
        assert_eq!(jpg_chunks[0].0, "chara");

        // Existing PNG containing stale ccv3 + chara chunks gets stripped cleanly.
        let base_png = sample_png_bytes([50, 60, 70, 255]);
        let seeded_png = inject_png_chara_chunk(&base_png, &json!({ "old": true })).unwrap();
        let stale_png_path = avatar_dir.join("stale.png");
        fs::write(&stale_png_path, seeded_png).unwrap();
        state
            .storage
            .upsert_with_id(
                "characters",
                "stale-char",
                json!({
                    "data": { "name": "Fresh" },
                    "avatarFilePath": stale_png_path.to_string_lossy()
                }),
            )
            .unwrap();
        let fresh_export = export_character_png(&state, "stale-char").unwrap();
        let fresh_chunks = read_png_text_chunks(&decode_download_bytes(&fresh_export));
        assert_eq!(fresh_chunks.len(), 1);
        let fresh_card: Value = serde_json::from_slice(
            &general_purpose::STANDARD
                .decode(&fresh_chunks[0].1)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(fresh_card["data"]["name"], "Fresh");
    }

    #[test]
    fn avatar_data_url_enforces_containment_magic_bytes_size_and_symlink_safety() {
        let (_root, state) = test_state("avatar-security");
        let outside_root = test_state("avatar-outside").0;
        fs::create_dir_all(&outside_root.0).unwrap();
        let outside_png = outside_root.0.join("secret.png");
        fs::write(&outside_png, sample_png_bytes([1, 1, 1, 255])).unwrap();

        let avatar_dir = state.data_dir.join("avatars").join("characters");
        fs::create_dir_all(&avatar_dir).unwrap();
        let valid_png = avatar_dir.join("valid.png");
        fs::write(&valid_png, sample_png_bytes([2, 2, 2, 255])).unwrap();
        let empty_png = avatar_dir.join("empty.png");
        fs::write(&empty_png, []).unwrap();
        let fake_png = avatar_dir.join("fake.png");
        fs::write(&fake_png, b"not actually a png").unwrap();
        let txt_file = avatar_dir.join("notes.txt");
        fs::write(&txt_file, sample_png_bytes([3, 3, 3, 255])).unwrap();

        assert!(avatar_data_url(
            &state,
            &json!({ "avatarFilePath": outside_png.to_string_lossy() })
        )
        .is_none());
        assert!(avatar_data_url(
            &state,
            &json!({ "avatarFilePath": empty_png.to_string_lossy() })
        )
        .is_none());
        assert!(avatar_data_url(
            &state,
            &json!({ "avatarFilePath": fake_png.to_string_lossy() })
        )
        .is_none());
        assert!(avatar_data_url(
            &state,
            &json!({ "avatarFilePath": txt_file.to_string_lossy() })
        )
        .is_none());
        assert!(avatar_data_url(
            &state,
            &json!({ "avatarFilePath": valid_png.to_string_lossy() })
        )
        .is_some());
    }

    #[test]
    fn embedded_lorebook_import_reimports_and_cleans_up_duplicates() {
        let (_root, state) = test_state("embedded-lorebook");
        state
            .storage
            .upsert_with_id(
                "characters",
                "no-book",
                json!({ "data": { "name": "Empty" } }),
            )
            .unwrap();
        let err = import_character_embedded_lorebook(&state, "no-book").unwrap_err();
        assert_eq!(err.code, "invalid_input");

        state
            .storage
            .upsert_with_id(
                "characters",
                "char-book",
                json!({
                    "data": {
                        "name": "Ren",
                        "character_book": {
                            "entries": [
                                { "keys": ["temple"], "content": "Old temple", "comment": "Temple" }
                            ]
                        }
                    }
                }),
            )
            .unwrap();

        let first = import_character_embedded_lorebook(&state, "char-book").unwrap();
        assert_eq!(first["success"], true);
        assert_eq!(first["entriesImported"], 1);
        assert_eq!(first["reimported"], false);
        let first_id = first["lorebookId"].as_str().unwrap().to_string();

        // Seed a stale duplicate embedded lorebook + entry + folder.
        state
            .storage
            .upsert_with_id(
                "lorebooks",
                "dup-lb",
                json!({
                    "name": "Ren Lorebook",
                    "description": EMBEDDED_LOREBOOK_DESCRIPTION,
                    "category": "character",
                    "characterId": "char-book",
                    "sourceCharacterId": "char-book"
                }),
            )
            .unwrap();
        state
            .storage
            .upsert_with_id(
                "lorebook-entries",
                "dup-entry",
                json!({ "lorebookId": "dup-lb", "content": "Duplicate" }),
            )
            .unwrap();
        state
            .storage
            .upsert_with_id(
                "lorebook-folders",
                "dup-folder",
                json!({ "lorebookId": "dup-lb", "name": "Duplicate Folder" }),
            )
            .unwrap();

        let second = import_character_embedded_lorebook(&state, "char-book").unwrap();
        assert_eq!(second["reimported"], true);
        assert_eq!(second["lorebookId"], first_id);
        assert!(state.storage.get("lorebooks", "dup-lb").unwrap().is_none());
        assert!(state
            .storage
            .get("lorebook-entries", "dup-entry")
            .unwrap()
            .is_none());
        assert!(state
            .storage
            .get("lorebook-folders", "dup-folder")
            .unwrap()
            .is_none());

        let updated_char = state
            .storage
            .get("characters", "char-book")
            .unwrap()
            .unwrap();
        assert_eq!(
            updated_char.pointer("/data/extensions/importMetadata/embeddedLorebook/lorebookId"),
            Some(&json!(first_id))
        );
    }

    #[test]
    fn sprite_archive_validates_ids_deduplicates_persona_dirs_skips_symlinks_and_writes_manifest() {
        let (_root, state) = test_state("sprite-archive");
        assert_eq!(
            export_sprite_archive(&state, "char-1", json!({}), Some("invalid"))
                .unwrap_err()
                .code,
            "invalid_input"
        );
        for bad_id in ["", ".", "..", "a/b", "a\\b", "c:d", "personas", "Personas"] {
            assert_eq!(
                export_sprite_archive(&state, bad_id, json!({}), Some("character"))
                    .unwrap_err()
                    .code,
                "invalid_input",
                "character id {bad_id:?} must be rejected"
            );
        }
        assert_eq!(
            export_sprite_archive(
                &state,
                "char-1",
                json!({ "expressions": [] }),
                Some("character")
            )
            .unwrap_err()
            .code,
            "invalid_input"
        );

        state
            .storage
            .upsert_with_id("personas", "p1", json!({ "name": "Reader One" }))
            .unwrap();
        let primary_dir = state.data_dir.join("sprites").join("personas").join("p1");
        let legacy_dir = state.data_dir.join("sprites").join("p1");
        fs::create_dir_all(&primary_dir).unwrap();
        fs::create_dir_all(&legacy_dir).unwrap();

        let primary_happy = sample_png_bytes([1, 2, 3, 255]);
        let legacy_happy = sample_png_bytes([9, 9, 9, 255]);
        let legacy_sad = sample_png_bytes([4, 5, 6, 255]);
        fs::write(primary_dir.join("Happy.png"), &primary_happy).unwrap();
        fs::write(legacy_dir.join("happy.png"), &legacy_happy).unwrap();
        fs::write(legacy_dir.join("sad.png"), &legacy_sad).unwrap();
        fs::write(primary_dir.join("ignore.txt"), b"not an image").unwrap();

        let missing = export_sprite_archive(
            &state,
            "p1",
            json!({ "expressions": ["Happy", "missing_expr"] }),
            Some("persona"),
        )
        .unwrap_err();
        assert_eq!(missing.code, "not_found");
        assert!(missing.message.contains("missing_expr"));

        let archive = export_sprite_archive(&state, "p1", json!({}), Some("persona")).unwrap();
        assert_eq!(archive["filename"], "Reader-One-sprites.zip");
        let entries = read_zip_entries(&decode_download_bytes(&archive));
        assert!(entries.contains_key("manifest.json"));
        assert_eq!(entries.get("Reader-One/Happy.png"), Some(&primary_happy));
        assert_eq!(entries.get("Reader-One/sad.png"), Some(&legacy_sad));
        assert!(!entries.contains_key("Reader-One/ignore.txt"));

        let manifest: Value = serde_json::from_slice(&entries["manifest.json"]).unwrap();
        assert_eq!(manifest["type"], "marinara_sprite_archive");
        assert_eq!(manifest["ownerType"], "persona");
        assert_eq!(manifest["ownerId"], "p1");
        assert_eq!(manifest["count"], 2);
    }

    #[test]
    fn sprite_archive_deduplicates_sanitized_filename_collisions() {
        let (_root, state) = test_state("sprite-collision");
        let char_dir = state.data_dir.join("sprites").join("char-col");
        fs::create_dir_all(&char_dir).unwrap();
        fs::write(
            char_dir.join("happy!.png"),
            sample_png_bytes([1, 0, 0, 255]),
        )
        .unwrap();
        fs::write(
            char_dir.join("happy@.png"),
            sample_png_bytes([0, 1, 0, 255]),
        )
        .unwrap();

        let archive =
            export_sprite_archive(&state, "char-col", json!({}), Some("character")).unwrap();
        let entries = read_zip_entries(&decode_download_bytes(&archive));
        assert!(entries.contains_key("char-col/happy.png"));
        assert!(entries.contains_key("char-col/happy-2.png"));
        let manifest: Value = serde_json::from_slice(&entries["manifest.json"]).unwrap();
        assert_eq!(manifest["count"], 2);
    }

    #[test]
    fn png_export_strips_existing_ccv3_itxt_chunk_and_gallery_rejects_outside_paths() {
        let (_root, state) = test_state("png-itxt-and-gallery-safety");
        let outside = test_state("gallery-outside").0;
        fs::create_dir_all(&outside.0).unwrap();
        let outside_img = outside.0.join("secret.png");
        fs::write(&outside_img, sample_png_bytes([10, 20, 30, 255])).unwrap();

        state
            .storage
            .upsert_with_id(
                "character-gallery",
                "bad-gal",
                json!({
                    "characterId": "c-safe",
                    "filePath": outside_img.to_string_lossy(),
                    "filename": "secret.png"
                }),
            )
            .unwrap();
        let gallery = gallery_for_character(&state, "c-safe").unwrap();
        assert!(
            gallery.is_empty(),
            "gallery export must never read arbitrary outside disk paths"
        );

        // Craft a PNG with a ccv3 iTXt chunk before IDAT and verify export strips it.
        let base_png = sample_png_bytes([100, 110, 120, 255]);
        let mut with_itxt = Vec::new();
        with_itxt.extend_from_slice(PNG_SIGNATURE);
        let ihdr_len = u32::from_be_bytes(base_png[8..12].try_into().unwrap()) as usize;
        let ihdr_end = 8 + 12 + ihdr_len;
        with_itxt.extend_from_slice(&base_png[8..ihdr_end]);
        let itxt_payload = b"ccv3\0\0\0\0\0e30=";
        with_itxt.extend_from_slice(&(itxt_payload.len() as u32).to_be_bytes());
        with_itxt.extend_from_slice(b"iTXt");
        with_itxt.extend_from_slice(itxt_payload);
        with_itxt.extend_from_slice(&png_crc32(b"iTXt", itxt_payload).to_be_bytes());
        with_itxt.extend_from_slice(&base_png[ihdr_end..]);

        let injected = inject_png_chara_chunk(&with_itxt, &json!({ "spec": "chara_card_v2" }))
            .expect("inject should succeed");
        let chunks = read_png_text_chunks(&injected);
        assert_eq!(chunks.len(), 1);
        assert_eq!(chunks[0].0, "chara");
    }

    #[test]
    fn bulk_generic_collection_export_writes_manifest_and_nested_embedded_book_imports() {
        let (_root, state) = test_state("generic-bulk-and-nested-book");
        state
            .storage
            .upsert_with_id(
                "messages",
                "msg-1",
                json!({
                    "chatId": "chat-1",
                    "role": "assistant",
                    "content": "Hello",
                    "name": "Greeting"
                }),
            )
            .unwrap();
        let bulk = export_records(
            &state,
            "marinara_messages",
            "messages",
            json!({ "ids": ["msg-1"] }),
        )
        .unwrap();
        assert_eq!(bulk["filename"], "marinara_messages.zip");
        let entries = read_zip_entries(&decode_download_bytes(&bulk));
        let manifest: Value = serde_json::from_slice(&entries["manifest.json"]).unwrap();
        assert_eq!(manifest["type"], "marinara_messages");
        assert_eq!(manifest["collection"], "messages");
        assert_eq!(manifest["count"], 1);
        assert!(entries.contains_key("messages/Greeting-msg-1.json"));

        // Nested data.data.character_book + fallback lookup by sourceCharacterId.
        state
            .storage
            .upsert_with_id(
                "characters",
                "nested-char",
                json!({
                    "data": {
                        "name": "Nested",
                        "data": {
                            "character_book": {
                                "entries": {
                                    "0": { "key": ["coin"], "content": "Silver coin" }
                                }
                            }
                        }
                    }
                }),
            )
            .unwrap();
        state
            .storage
            .upsert_with_id(
                "lorebooks",
                "existing-source-lb",
                json!({
                    "name": "Old Name",
                    "sourceCharacterId": "nested-char"
                }),
            )
            .unwrap();

        let reimported = import_character_embedded_lorebook(&state, "nested-char").unwrap();
        assert_eq!(reimported["reimported"], true);
        assert_eq!(reimported["lorebookId"], "existing-source-lb");
        assert_eq!(reimported["entriesImported"], 1);
    }
}
