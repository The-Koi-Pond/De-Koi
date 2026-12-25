use super::imports::{create_lorebook_records, lorebook_entries, replace_lorebook_records};
use super::shared::*;
use super::*;
use serde_json::Map;
use std::collections::HashSet;
use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};
use zip::write::SimpleFileOptions;

#[path = "exports/card_v3.rs"]
mod card_v3;
#[path = "exports/linked_lorebooks.rs"]
mod linked_lorebooks;

use card_v3::{build_portable_card, character_book, CardTarget, DepthPlacement, ExportReport};
use linked_lorebooks::{
    character_filter_tags, entry_visible_to_character, linked_character_lorebooks,
};

#[derive(Clone, Copy)]
enum SpriteExportOwnerKind {
    Character,
    Persona,
}

impl SpriteExportOwnerKind {
    fn from_request(value: Option<&str>) -> AppResult<Self> {
        match value.map(str::trim) {
            None => Ok(Self::Character),
            Some("character") => Ok(Self::Character),
            Some("persona") => Ok(Self::Persona),
            _ => Err(AppError::invalid_input("Invalid sprite owner type")),
        }
    }

    fn collection(self) -> &'static str {
        match self {
            Self::Character => "characters",
            Self::Persona => "personas",
        }
    }

    fn fallback_name(self) -> &'static str {
        match self {
            Self::Character => "character",
            Self::Persona => "persona",
        }
    }

    fn request_name(self) -> &'static str {
        match self {
            Self::Character => "character",
            Self::Persona => "persona",
        }
    }

    fn id_label(self) -> &'static str {
        match self {
            Self::Character => "character ID",
            Self::Persona => "persona ID",
        }
    }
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
        return Ok(download_with_report(
            bytes,
            target.content_type(),
            &filename,
            &report,
        ));
    }
    if collection == "messages" {
        message_swipes::materialize_message(state, &mut record, true)?;
    }
    let compatible = format == Some("compatible") && collection != "prompts";
    let item = if compatible {
        compatible_record(state, collection, &record)?
    } else {
        native_record_export(state, kind, collection, &record, include_memories)?
    };
    json_download(
        &item,
        &single_record_filename(collection, &record, compatible),
    )
}

pub(crate) fn export_records(
    state: &AppState,
    kind: &str,
    collection: &str,
    body: Value,
) -> AppResult<Value> {
    let ids = string_array_from_value(body.get("ids"));
    let format = body.get("format").and_then(Value::as_str);
    let include_memories = body
        .get("includeMemories")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if matches!(collection, "characters" | "personas" | "prompts") {
        return export_named_records(state, kind, collection, ids, format, include_memories);
    }

    let mut items = Vec::new();
    for id in ids {
        if let Some(mut record) = state.storage.get(collection, &id)? {
            if collection == "messages" {
                message_swipes::materialize_message(state, &mut record, true)?;
            }
            items.push(if format == Some("compatible") {
                compatible_record(state, collection, &record)?
            } else {
                record
            });
        }
    }
    if items.is_empty() {
        return Err(no_matching_bulk_export_error(collection));
    }
    let mut zip = ExportZip::new();
    zip.add_json(
        "manifest.json",
        &json!({
            "type": kind,
            "version": 1,
            "exportedAt": now_iso(),
            "collection": collection,
            "count": items.len()
        }),
    )?;
    for item in &items {
        let id = item.get("id").and_then(Value::as_str).unwrap_or("record");
        let name = item_export_name(collection, item).unwrap_or_else(|| id.to_string());
        zip.add_json(
            &format!(
                "{}/{}-{}.json",
                collection,
                safe_export_name(&name, "record"),
                safe_export_name(id, "id")
            ),
            item,
        )?;
    }
    Ok(binary_download(
        zip.finish()?,
        "application/zip",
        &format!("{kind}.zip"),
    ))
}

pub(crate) fn export_character_png(state: &AppState, id: &str) -> AppResult<Value> {
    let character = get_required(state, "characters", id)?;
    let card = compatible_character_card(state, &character)?;
    let name = card
        .get("data")
        .and_then(|data| data.get("name"))
        .and_then(Value::as_str)
        .unwrap_or("character");
    let avatar_png = avatar_data_url(state, &character)
        .map(|value| avatar_png_bytes(&value))
        .transpose()?;
    Ok(binary_download(
        character_card_png(&card, avatar_png.as_deref())?,
        "image/png",
        &format!("{}.png", safe_export_name(name, "character")),
    ))
}

pub(crate) fn import_character_embedded_lorebook(
    state: &AppState,
    character_id: &str,
) -> AppResult<Value> {
    let character = get_required(state, "characters", character_id)?;
    let data = character_data_value(&character);
    let book = data
        .get("character_book")
        .or_else(|| {
            data.get("data")
                .and_then(|inner| inner.get("character_book"))
        })
        .cloned()
        .unwrap_or(Value::Null);
    let entries = lorebook_entries(&book);
    if entries.is_empty() {
        return Err(AppError::invalid_input(
            "Character does not contain an embedded lorebook",
        ));
    }
    let name = character
        .get("name")
        .and_then(Value::as_str)
        .or_else(|| data.get("name").and_then(Value::as_str))
        .unwrap_or("Character");
    let existing_lorebook_id = linked_embedded_lorebook_id(state, character_id, &data)?;
    let reimported = existing_lorebook_id.is_some();
    let mut lorebook = if let Some(lorebook_id) = existing_lorebook_id.as_deref() {
        get_required(state, "lorebooks", lorebook_id)?
    } else {
        with_entity_defaults("lorebooks", json!({}))?
    };
    let lorebook_object = lorebook
        .as_object_mut()
        .ok_or_else(|| AppError::invalid_input("Embedded lorebook record is not an object"))?;
    lorebook_object.insert("name".to_string(), json!(format!("{name} Lorebook")));
    lorebook_object.insert(
        "description".to_string(),
        json!("Imported from embedded character book"),
    );
    lorebook_object.insert("category".to_string(), json!("character"));
    lorebook_object.insert("characterId".to_string(), json!(character_id));
    lorebook_object.insert("sourceCharacterId".to_string(), json!(character_id));

    let (lorebook, imported) = if reimported {
        replace_lorebook_records(state, lorebook, &entries)?
    } else {
        create_lorebook_records(state, lorebook, &entries)?
    };
    let lorebook_id = lorebook
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::new("storage_error", "Created lorebook is missing an id"))?
        .to_string();
    remove_duplicate_embedded_lorebooks(state, character_id, &lorebook_id)?;
    patch_character_embedded_lorebook_pointer(state, character_id, &lorebook_id, imported)?;
    Ok(json!({
        "success": true,
        "lorebookId": lorebook_id,
        "entriesImported": imported,
        "reimported": reimported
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
    let entries = list_collection(state, "lorebook-entries", Some(("lorebookId", lorebook_id)))?;
    if format == Some("compatible") {
        return Ok(compatible_lorebook_export(&lorebook, &entries));
    }
    Ok(json!({
        "type": "marinara_lorebook",
        "version": 1,
        "exportedAt": now_iso(),
        "data": {
            "lorebook": lorebook,
            "entries": entries,
            "folders": list_collection(state, "lorebook-folders", Some(("lorebookId", lorebook_id)))?
        }
    }))
}

pub(crate) fn export_lorebooks(state: &AppState, body: Value) -> AppResult<Value> {
    let ids = string_array_from_value(body.get("ids"));
    let format = body.get("format").and_then(Value::as_str);
    let mut zip = ExportZip::new();
    let mut exported_count = 0usize;
    for id in ids {
        let Some(lorebook) = state.storage.get("lorebooks", &id)? else {
            continue;
        };
        let item = export_lorebook(state, &id, format)?;
        let name = lorebook
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("lorebook");
        let fallback = format!("lorebook-{}", exported_count + 1);
        zip.add_json(
            &format!(
                "{}.{}",
                safe_export_name(name, &fallback),
                if format == Some("compatible") {
                    "json"
                } else {
                    "dekoi.json"
                }
            ),
            &item,
        )?;
        exported_count += 1;
    }
    if exported_count == 0 {
        return Err(no_matching_bulk_export_error("lorebooks"));
    }
    Ok(binary_download(
        zip.finish()?,
        "application/zip",
        if format == Some("compatible") {
            "compatible-lorebooks.zip"
        } else {
            "de-koi-lorebooks.zip"
        },
    ))
}

pub(crate) fn export_compatible_profile(state: &AppState) -> AppResult<Value> {
    Ok(binary_download(
        export_compatible_profile_bytes(state)?,
        "application/zip",
        "de-koi-compatible-export.zip",
    ))
}

pub(crate) fn export_compatible_profile_bytes(state: &AppState) -> AppResult<Vec<u8>> {
    let mut zip = ExportZip::new();
    let characters = state.storage.list("characters")?;
    let personas = state.storage.list("personas")?;
    let lorebooks = state.storage.list("lorebooks")?;

    for (index, character) in characters.iter().enumerate() {
        let fallback = format!("character-{}", index + 1);
        let name = item_export_name("characters", character).unwrap_or_else(|| fallback.clone());
        zip.add_json(
            &format!("characters/{}.json", safe_export_name(&name, &fallback)),
            &compatible_character_export(character),
        )?;
    }

    for (index, persona) in personas.iter().enumerate() {
        let fallback = format!("persona-{}", index + 1);
        let name = item_export_name("personas", persona).unwrap_or_else(|| fallback.clone());
        zip.add_json(
            &format!("personas/{}.json", safe_export_name(&name, &fallback)),
            &compatible_persona_export(persona),
        )?;
    }

    for (index, lorebook) in lorebooks.iter().enumerate() {
        let id = record_id(lorebook, "lorebook")?;
        let entries = list_collection(state, "lorebook-entries", Some(("lorebookId", id)))?;
        let fallback = format!("lorebook-{}", index + 1);
        let name = item_export_name("lorebooks", lorebook).unwrap_or_else(|| fallback.clone());
        zip.add_json(
            &format!("lorebooks/{}.json", safe_export_name(&name, &fallback)),
            &compatible_lorebook_export(lorebook, &entries),
        )?;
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
    validate_export_path_segment(id, owner_kind.id_label())?;

    let expressions_was_supplied = body.get("expressions").is_some();
    let requested_expressions = string_array_from_value(body.get("expressions"))
        .into_iter()
        .filter_map(|value| {
            let trimmed = value.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some((trimmed.to_string(), trimmed.to_ascii_lowercase()))
            }
        })
        .collect::<Vec<_>>();
    let requested = requested_expressions
        .iter()
        .map(|(_, normalized)| normalized.clone())
        .collect::<HashSet<_>>();
    let mut seen_filenames = HashSet::new();
    let mut seen_archive_filenames = HashSet::new();
    let mut exported_expressions = HashSet::new();
    let mut files = Vec::new();

    if expressions_was_supplied && requested_expressions.is_empty() {
        return Err(AppError::invalid_input("No sprites selected"));
    }

    if matches!(owner_kind, SpriteExportOwnerKind::Character) && id.eq_ignore_ascii_case("personas")
    {
        return Err(AppError::invalid_input("Invalid character id"));
    }
    let sprites_root = state.data_dir.join("sprites");
    let canonical_sprites_root = if sprites_root.exists() {
        Some(fs::canonicalize(&sprites_root)?)
    } else {
        None
    };

    for dir in sprite_dirs_for_owner(state, id, owner_kind) {
        let Some(ref root) = canonical_sprites_root else {
            continue;
        };
        let Ok(dir_meta) = fs::symlink_metadata(&dir) else {
            continue;
        };
        if dir_meta.file_type().is_symlink() || !dir_meta.is_dir() {
            continue;
        }
        let Ok(canonical_dir) = fs::canonicalize(&dir) else {
            continue;
        };
        if !canonical_dir.starts_with(root) || canonical_dir == *root {
            continue;
        }
        for entry in fs::read_dir(&canonical_dir)? {
            let path = entry?.path();
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if meta.file_type().is_symlink() || !meta.is_file() || !is_export_image_file(&path) {
                continue;
            }
            let Some(filename) = path.file_name().and_then(|value| value.to_str()) else {
                continue;
            };
            let expression = path
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or(filename);
            if !requested.is_empty() && !requested.contains(&expression.to_ascii_lowercase()) {
                continue;
            }
            if !seen_filenames.insert(filename.to_ascii_lowercase()) {
                continue;
            }
            let archive_filename = unique_safe_sprite_archive_filename(
                &mut seen_archive_filenames,
                filename,
                expression,
            );
            exported_expressions.insert(expression.to_ascii_lowercase());
            files.push((archive_filename, expression.to_string(), path));
        }
    }

    if !requested_expressions.is_empty() {
        let missing = requested_expressions
            .iter()
            .filter_map(|(expression, normalized)| {
                if exported_expressions.contains(normalized) {
                    None
                } else {
                    Some(expression.as_str())
                }
            })
            .collect::<Vec<_>>();
        if !missing.is_empty() {
            return Err(AppError::not_found(format!(
                "Missing requested sprites: {}",
                missing.join(", ")
            )));
        }
    }

    files.sort_by(|a, b| a.0.cmp(&b.0));
    if files.is_empty() {
        return Err(AppError::not_found("No matching sprites found"));
    }

    let archive_name = sprite_archive_name(state, id, owner_kind);
    let folder_name = safe_export_name(&archive_name, "sprites");
    let mut zip = ExportZip::new();
    zip.add_json(
        "manifest.json",
        &json!({
            "type": "marinara_sprite_archive",
            "version": 1,
            "exportedAt": now_iso(),
            "ownerType": owner_kind.request_name(),
            "ownerId": id,
            "count": files.len(),
            "sprites": files.iter().map(|(filename, expression, _)| {
                json!({
                    "expression": expression,
                    "filename": filename,
                    "path": format!("{folder_name}/{filename}")
                })
            }).collect::<Vec<_>>()
        }),
    )?;

    for (filename, _, path) in files {
        let bytes = read_export_file_bytes(state, &path)?;
        zip.add_bytes(&format!("{folder_name}/{filename}"), &bytes)?;
    }

    Ok(binary_download(
        zip.finish()?,
        "application/zip",
        &format!("{folder_name}-sprites.zip"),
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
        "characters" => character_export_envelope_with_options(state, record, include_memories),
        "personas" => persona_export_envelope(state, record),
        "prompts" => preset_export_envelope(state, record),
        _ => Ok(json!({
            "type": kind,
            "version": 1,
            "exportedAt": now_iso(),
            "data": record
        })),
    }
}

fn export_named_records(
    state: &AppState,
    kind: &str,
    collection: &str,
    ids: Vec<String>,
    format: Option<&str>,
    include_memories: bool,
) -> AppResult<Value> {
    if let Some(target) = CardTarget::from_format(format) {
        if collection != "characters" {
            return Err(AppError::invalid_input(
                "Character Card V3 and CHARX exports are only available for characters",
            ));
        }
        return export_portable_cards(state, ids, target, include_memories);
    }
    let compatible = format == Some("compatible") && collection != "prompts";
    let mut zip = ExportZip::new();
    let mut exported_count = 0usize;
    for id in ids {
        let Some(record) = state.storage.get(collection, &id)? else {
            continue;
        };
        let item = if compatible {
            compatible_record(state, collection, &record)?
        } else {
            native_record_export(state, kind, collection, &record, include_memories)?
        };
        let fallback = format!(
            "{}-{}",
            singular_export_name(collection),
            exported_count + 1
        );
        let name = item_export_name(collection, &record).unwrap_or_else(|| fallback.clone());
        zip.add_json(
            &format!(
                "{}.{}",
                safe_export_name(&name, &fallback),
                if compatible { "json" } else { "dekoi.json" }
            ),
            &item,
        )?;
        exported_count += 1;
    }
    if exported_count == 0 {
        return Err(no_matching_bulk_export_error(collection));
    }
    Ok(binary_download(
        zip.finish()?,
        "application/zip",
        named_zip_filename(collection, compatible),
    ))
}

/// Bulk V3/CHARX export: one card file per character in a ZIP, with one
/// combined report.
fn export_portable_cards(
    state: &AppState,
    ids: Vec<String>,
    target: CardTarget,
    include_memories: bool,
) -> AppResult<Value> {
    let mut zip = ExportZip::new();
    let mut report = ExportReport::default();
    let mut used_names = HashSet::new();
    let mut exported_count = 0usize;
    for id in ids {
        let Some(record) = state.storage.get("characters", &id)? else {
            continue;
        };
        let card = build_portable_card(state, &record, target, include_memories)?;
        let fallback = format!("character-{}", exported_count + 1);
        let mut stem = safe_export_name(&card.name, &fallback);
        let mut counter = 2;
        while !used_names.insert(stem.to_ascii_lowercase()) {
            stem = format!("{}_{counter}", safe_export_name(&card.name, &fallback));
            counter += 1;
        }
        let (bytes, card_report) = card.into_bytes(target)?;
        zip.add_bytes(&format!("{stem}.{}", target.extension()), &bytes)?;
        report.merge(card_report);
        exported_count += 1;
    }
    if exported_count == 0 {
        return Err(no_matching_bulk_export_error("characters"));
    }
    let filename = match target {
        CardTarget::JsonV3 => "v3-characters.zip",
        CardTarget::Charx => "charx-characters.zip",
    };
    Ok(download_with_report(
        zip.finish()?,
        "application/zip",
        filename,
        &report,
    ))
}

fn download_with_report(
    bytes: Vec<u8>,
    content_type: &str,
    filename: &str,
    report: &ExportReport,
) -> Value {
    let mut download = binary_download(bytes, content_type, filename);
    download["report"] = report.to_value();
    download
}

fn no_matching_bulk_export_error(collection: &str) -> AppError {
    AppError::not_found(format!(
        "No matching {} found to export",
        match collection {
            "characters" => "characters",
            "personas" => "personas",
            "prompts" => "presets",
            "lorebooks" => "lorebooks",
            "messages" => "messages",
            _ => "records",
        }
    ))
}

fn compatible_record(state: &AppState, collection: &str, record: &Value) -> AppResult<Value> {
    Ok(match collection {
        "characters" => compatible_character_card(state, record)?,
        "personas" => compatible_persona_export(record),
        _ => record.clone(),
    })
}

fn portable_character_memories(state: &AppState, character_id: &str) -> AppResult<Vec<Value>> {
    let mut memories = state
        .storage
        .list("canonical-memories")?
        .into_iter()
        .filter(|memory| {
            memory
                .get("scope")
                .and_then(Value::as_object)
                .is_some_and(|scope| {
                    scope.get("kind").and_then(Value::as_str) == Some("character")
                        && scope.get("id").and_then(Value::as_str) == Some(character_id)
                })
        })
        .collect::<Vec<_>>();
    memories.sort_by(|left, right| {
        left.get("id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .cmp(right.get("id").and_then(Value::as_str).unwrap_or_default())
    });
    let export_ids = memories
        .iter()
        .enumerate()
        .filter_map(|(index, memory)| {
            memory
                .get("id")
                .and_then(Value::as_str)
                .map(|id| (id.to_string(), format!("memory-{}", index + 1)))
        })
        .collect::<std::collections::HashMap<_, _>>();
    Ok(memories
        .into_iter()
        .filter_map(|memory| {
            let id = memory.get("id")?.as_str()?;
            let mut portable = Map::new();
            portable.insert(
                "exportId".to_string(),
                Value::String(export_ids.get(id)?.clone()),
            );
            for field in ["kind", "status", "title", "content", "confidence", "tags"] {
                if let Some(value) = memory.get(field) {
                    portable.insert(field.to_string(), value.clone());
                }
            }
            for (source_field, export_field) in [
                ("supersedesMemoryId", "supersedesExportId"),
                ("supersededByMemoryId", "supersededByExportId"),
            ] {
                if let Some(linked_id) = memory.get(source_field).and_then(Value::as_str) {
                    if let Some(export_id) = export_ids.get(linked_id) {
                        portable.insert(export_field.to_string(), Value::String(export_id.clone()));
                    }
                }
            }
            Some(Value::Object(portable))
        })
        .collect())
}

fn character_export_envelope_with_options(
    state: &AppState,
    character: &Value,
    include_memories: bool,
) -> AppResult<Value> {
    let id = record_id(character, "character")?;
    let data = character_data_value(character);
    let mut exported = Map::new();
    exported.insert(
        "spec".to_string(),
        Value::String("chara_card_v2".to_string()),
    );
    exported.insert("spec_version".to_string(), Value::String("2.0".to_string()));
    exported.insert("data".to_string(), data);
    if let Some(avatar) = avatar_data_url(state, character) {
        exported.insert("avatar".to_string(), Value::String(avatar));
    }
    let sprites = sprites_for_owner(state, id, SpriteExportOwnerKind::Character)?;
    if !sprites.is_empty() {
        exported.insert("sprites".to_string(), Value::Array(sprites));
    }
    let gallery = gallery_for_character(state, id)?;
    if !gallery.is_empty() {
        exported.insert("gallery".to_string(), Value::Array(gallery));
    }
    if include_memories {
        exported.insert(
            "memories".to_string(),
            Value::Array(portable_character_memories(state, id)?),
        );
    }
    exported.insert(
        "metadata".to_string(),
        json!({
            "createdAt": character.get("createdAt").cloned().unwrap_or(Value::Null),
            "updatedAt": character.get("updatedAt").cloned().unwrap_or(Value::Null),
            "comment": character.get("comment").cloned().unwrap_or_else(|| json!(""))
        }),
    );
    Ok(json!({
        "type": "marinara_character",
        "version": 1,
        "exportedAt": now_iso(),
        "data": Value::Object(exported)
    }))
}

fn compatible_character_export(character: &Value) -> Value {
    json!({
        "spec": "chara_card_v2",
        "spec_version": "2.0",
        "data": character_data_value(character)
    })
}

/// A single compatible (V2) card for the character, carrying its linked
/// lorebooks the same way V3 and CHARX exports do.
fn compatible_character_card(state: &AppState, character: &Value) -> AppResult<Value> {
    let mut card = compatible_character_export(character);
    let id = record_id(character, "character")?;
    let data = character_data_value(character);
    if let Some(book) = character_book(state, id, &data, DepthPlacement::ExtensionsOnly)? {
        if let Some(object) = card["data"].as_object_mut() {
            object.insert("character_book".to_string(), book);
        }
    }
    Ok(card)
}

fn persona_export_envelope(state: &AppState, persona: &Value) -> AppResult<Value> {
    let id = record_id(persona, "persona").unwrap_or("");
    let mut data = persona_data_object(persona);
    if let Some(avatar) = avatar_data_url(state, persona) {
        data.insert("avatar".to_string(), Value::String(avatar));
    }
    if !id.is_empty() {
        let sprites = sprites_for_owner(state, id, SpriteExportOwnerKind::Persona)?;
        if !sprites.is_empty() {
            data.insert("sprites".to_string(), Value::Array(sprites));
        }
    }
    data.insert(
        "metadata".to_string(),
        json!({
            "createdAt": persona.get("createdAt").cloned().unwrap_or(Value::Null),
            "updatedAt": persona.get("updatedAt").cloned().unwrap_or(Value::Null)
        }),
    );
    Ok(json!({
        "type": "marinara_persona",
        "version": 1,
        "exportedAt": now_iso(),
        "data": Value::Object(data)
    }))
}

fn compatible_persona_export(persona: &Value) -> Value {
    let mut data = persona_data_object(persona);
    data.insert(
        "extensions".to_string(),
        json!({
            "marinara": {
                "exportedAt": now_iso(),
                "source": "Marinara Engine compatibility export"
            }
        }),
    );
    Value::Object(data)
}

fn persona_data_object(persona: &Value) -> Map<String, Value> {
    let mut data = persona.as_object().cloned().unwrap_or_default();
    for key in [
        "id",
        "createdAt",
        "updatedAt",
        "avatar",
        "avatarPath",
        "avatarFilePath",
        "avatarFilename",
        "avatarUpdatedAt",
        "isActive",
    ] {
        data.remove(key);
    }
    data
}

fn preset_export_envelope(state: &AppState, preset: &Value) -> AppResult<Value> {
    let preset_id = record_id(preset, "preset")?;
    Ok(json!({
        "type": "marinara_preset",
        "version": 1,
        "exportedAt": now_iso(),
        "data": {
            "preset": preset,
            "sections": list_collection(state, "prompt-sections", Some(("presetId", preset_id)))?,
            "groups": list_collection(state, "prompt-groups", Some(("presetId", preset_id)))?,
            "choiceBlocks": list_collection(state, "prompt-variables", Some(("presetId", preset_id)))?
        }
    }))
}

fn compatible_lorebook_export(lorebook: &Value, entries: &Value) -> Value {
    let mut exported_entries = Map::new();
    for (index, entry) in entries.as_array().into_iter().flatten().enumerate() {
        exported_entries.insert(
            index.to_string(),
            json!({
                "uid": index as i64,
                "key": string_array_for_export(entry.get("keys")),
                "keysecondary": string_array_for_export(entry.get("secondaryKeys")),
                "comment": entry.get("name").and_then(Value::as_str).unwrap_or(&format!("Entry {}", index + 1)),
                "content": entry.get("content").and_then(Value::as_str).unwrap_or(""),
                "disable": entry.get("enabled").and_then(Value::as_bool).map(|enabled| !enabled).unwrap_or(false),
                "constant": entry.get("constant").and_then(Value::as_bool).unwrap_or(false),
                "selective": entry.get("selective").and_then(Value::as_bool).unwrap_or(false),
                "selectiveLogic": st_selective_logic(entry.get("selectiveLogic")),
                "order": numeric_value(entry.get("order"), 100),
                "position": numeric_value(entry.get("position"), 0),
                "depth": numeric_value(entry.get("depth"), 4),
                "probability": entry.get("probability").cloned().unwrap_or(Value::Null),
                "scanDepth": entry.get("scanDepth").cloned().unwrap_or(Value::Null),
                "matchWholeWords": entry.get("matchWholeWords").and_then(Value::as_bool).unwrap_or(false),
                "caseSensitive": entry.get("caseSensitive").and_then(Value::as_bool).unwrap_or(false),
                "role": st_role(entry.get("role")),
                "group": entry.get("group").and_then(Value::as_str).unwrap_or(""),
                "groupWeight": entry.get("groupWeight").cloned().unwrap_or(Value::Null),
                "groupOverride": entry.get("groupOverride").and_then(Value::as_bool).unwrap_or(false),
                "useGroupScoring": entry.get("useGroupScoring").and_then(Value::as_bool).unwrap_or(false),
                "preventRecursion": entry.get("preventRecursion").and_then(Value::as_bool).unwrap_or(false),
                "excludeRecursion": entry.get("excludeRecursion").and_then(Value::as_bool).unwrap_or(false),
                "delayUntilRecursion": entry.get("delayUntilRecursion").and_then(Value::as_bool).unwrap_or(false),
                "sticky": entry.get("sticky").cloned().unwrap_or(Value::Null),
                "cooldown": entry.get("cooldown").cloned().unwrap_or(Value::Null),
                "delay": entry.get("delay").cloned().unwrap_or(Value::Null)
            }),
        );
    }

    json!({
        "name": lorebook.get("name").and_then(Value::as_str).unwrap_or("Lorebook"),
        "extensions": {
            "marinara": {
                "exportedAt": now_iso(),
                "source": "Marinara Engine compatibility export"
            }
        },
        "entries": Value::Object(exported_entries)
    })
}

fn character_data_value(character: &Value) -> Value {
    character.get("data").cloned().unwrap_or_else(|| json!({}))
}

fn embedded_lorebook_pointer(data: &Value) -> Option<&str> {
    data.get("extensions")?
        .get("importMetadata")?
        .get("embeddedLorebook")?
        .get("lorebookId")?
        .as_str()
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn lorebook_linked_to_character(lorebook: &Value, character_id: &str) -> bool {
    lorebook.get("characterId").and_then(Value::as_str) == Some(character_id)
        || lorebook.get("sourceCharacterId").and_then(Value::as_str) == Some(character_id)
}

fn linked_embedded_lorebook_id(
    state: &AppState,
    character_id: &str,
    data: &Value,
) -> AppResult<Option<String>> {
    if let Some(pointer_id) = embedded_lorebook_pointer(data) {
        if let Some(lorebook) = state.storage.get("lorebooks", pointer_id)? {
            if lorebook_linked_to_character(&lorebook, character_id) {
                return Ok(Some(pointer_id.to_string()));
            }
        }
    }

    let candidates = list_collection(
        state,
        "lorebooks",
        Some(("sourceCharacterId", character_id)),
    )?;
    let fallback = candidates
        .as_array()
        .into_iter()
        .flatten()
        .find(|lorebook| lorebook_linked_to_character(lorebook, character_id))
        .and_then(|lorebook| lorebook.get("id").and_then(Value::as_str))
        .map(str::to_string);
    Ok(fallback)
}

fn remove_lorebook_child_rows(state: &AppState, lorebook_id: &str) -> AppResult<()> {
    let mut filters = Map::new();
    filters.insert(
        "lorebookId".to_string(),
        Value::String(lorebook_id.to_string()),
    );
    state.storage.delete_where("lorebook-entries", &filters)?;
    state.storage.delete_where("lorebook-folders", &filters)?;
    Ok(())
}

fn is_embedded_lorebook_import_record(lorebook: &Value, character_id: &str) -> bool {
    lorebook_linked_to_character(lorebook, character_id)
        && lorebook.get("category").and_then(Value::as_str) == Some("character")
        && lorebook.get("description").and_then(Value::as_str)
            == Some("Imported from embedded character book")
}

fn remove_duplicate_embedded_lorebooks(
    state: &AppState,
    character_id: &str,
    keep_lorebook_id: &str,
) -> AppResult<()> {
    let candidates = list_collection(
        state,
        "lorebooks",
        Some(("sourceCharacterId", character_id)),
    )?;
    for lorebook in candidates.as_array().into_iter().flatten() {
        let Some(id) = lorebook.get("id").and_then(Value::as_str) else {
            continue;
        };
        if id == keep_lorebook_id || !is_embedded_lorebook_import_record(lorebook, character_id) {
            continue;
        }
        remove_lorebook_child_rows(state, id)?;
        state.storage.delete("lorebooks", id)?;
    }
    Ok(())
}

fn patch_character_embedded_lorebook_pointer(
    state: &AppState,
    character_id: &str,
    lorebook_id: &str,
    entries_imported: usize,
) -> AppResult<()> {
    let character = get_required(state, "characters", character_id)?;
    let mut data = character_data_value(&character);
    let data_object = data
        .as_object_mut()
        .ok_or_else(|| AppError::invalid_input("Character data is not an object"))?;
    let extensions = data_object
        .entry("extensions".to_string())
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or_else(|| AppError::invalid_input("Character extensions are not an object"))?;
    let import_metadata = extensions
        .entry("importMetadata".to_string())
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or_else(|| AppError::invalid_input("Character import metadata is not an object"))?;
    import_metadata.insert(
        "embeddedLorebook".to_string(),
        json!({
            "hasEmbeddedLorebook": true,
            "lorebookId": lorebook_id,
            "entriesImported": entries_imported
        }),
    );
    state
        .storage
        .patch("characters", character_id, json!({ "data": data }))?;
    Ok(())
}

fn record_id<'a>(record: &'a Value, kind: &str) -> AppResult<&'a str> {
    record
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::new("storage_error", format!("{kind} record is missing an id")))
}

fn item_export_name(collection: &str, record: &Value) -> Option<String> {
    if collection == "characters" {
        return character_data_value(record)
            .get("name")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
    }
    record
        .get("name")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
}

fn singular_export_name(collection: &str) -> &'static str {
    match collection {
        "characters" => "character",
        "personas" => "persona",
        "prompts" => "preset",
        _ => "record",
    }
}

fn single_record_filename(collection: &str, record: &Value, compatible: bool) -> String {
    let fallback = singular_export_name(collection);
    let name = item_export_name(collection, record).unwrap_or_else(|| fallback.to_string());
    format!(
        "{}.{}",
        safe_export_name(&name, fallback),
        if compatible { "json" } else { "dekoi.json" }
    )
}

fn named_zip_filename(collection: &str, compatible: bool) -> &'static str {
    match (collection, compatible) {
        ("characters", true) => "compatible-characters.zip",
        ("characters", false) => "de-koi-characters.zip",
        ("personas", true) => "compatible-personas.zip",
        ("personas", false) => "de-koi-personas.zip",
        ("prompts", _) => "de-koi-presets.zip",
        _ => "de-koi-records.zip",
    }
}

fn avatar_data_url(state: &AppState, record: &Value) -> Option<String> {
    for key in ["avatar", "avatarPath"] {
        let Some(value) = record.get(key).and_then(Value::as_str) else {
            continue;
        };
        if value.starts_with("data:image/") {
            return Some(value.to_string());
        }
    }
    record
        .get("avatarFilePath")
        .and_then(Value::as_str)
        .and_then(|path| data_url_from_current_file(state, path))
}

fn data_url_from_current_file(state: &AppState, path: &str) -> Option<String> {
    const MAX_EXPORT_IMAGE_BYTES: u64 = 32 * 1024 * 1024;
    let path = PathBuf::from(path);
    let symlink_meta = fs::symlink_metadata(&path).ok()?;
    if symlink_meta.file_type().is_symlink() || !symlink_meta.is_file() {
        return None;
    }
    if symlink_meta.len() == 0 || symlink_meta.len() > MAX_EXPORT_IMAGE_BYTES {
        return None;
    }
    let canonical_path = fs::canonicalize(&path).ok()?;
    let allowed_roots = [
        state.data_dir.join("avatars"),
        state.data_dir.join("gallery"),
    ];
    let inside_allowed_media_dir = allowed_roots.iter().any(|root| {
        fs::canonicalize(root)
            .ok()
            .is_some_and(|canonical_root| canonical_path.starts_with(canonical_root))
    });
    if !inside_allowed_media_dir || !is_export_image_file(&canonical_path) {
        return None;
    }
    let bytes = fs::read(&canonical_path).ok()?;
    let mime = image_mime_from_path(&canonical_path);
    if media_uploads::validate_image_bytes_for_mime(Some(mime), &bytes).is_err() {
        return None;
    }
    Some(format!(
        "data:{mime};base64,{}",
        general_purpose::STANDARD.encode(bytes)
    ))
}

fn sprites_for_owner(
    state: &AppState,
    id: &str,
    owner_kind: SpriteExportOwnerKind,
) -> AppResult<Vec<Value>> {
    if validate_export_path_segment(id, "sprite owner id").is_err() {
        return Ok(Vec::new());
    }
    if matches!(owner_kind, SpriteExportOwnerKind::Character) && id.eq_ignore_ascii_case("personas")
    {
        return Ok(Vec::new());
    }
    let sprites_root = state.data_dir.join("sprites");
    let Ok(canonical_sprites_root) = fs::canonicalize(&sprites_root) else {
        return Ok(Vec::new());
    };
    let dirs = sprite_dirs_for_owner(state, id, owner_kind);
    let mut sprites = Vec::new();
    let mut seen_filenames = std::collections::HashSet::new();
    for dir in dirs {
        if !dir.is_dir() {
            continue;
        }
        let Ok(canonical_dir) = fs::canonicalize(&dir) else {
            continue;
        };
        if !canonical_dir.starts_with(&canonical_sprites_root)
            || canonical_dir == canonical_sprites_root
        {
            continue;
        }
        for entry in fs::read_dir(&canonical_dir)? {
            let path = entry?.path();
            if fs::symlink_metadata(&path)
                .map(|meta| meta.file_type().is_symlink())
                .unwrap_or(true)
            {
                continue;
            }
            if !path.is_file() || !is_export_image_file(&path) {
                continue;
            }
            let Ok(canonical_file) = fs::canonicalize(&path) else {
                continue;
            };
            if !canonical_file.starts_with(&canonical_sprites_root) {
                continue;
            }
            let Some(filename) = path.file_name().and_then(|value| value.to_str()) else {
                continue;
            };
            if !seen_filenames.insert(filename.to_ascii_lowercase()) {
                continue;
            }
            let Some(data) = data_url_from_file(&canonical_file) else {
                continue;
            };
            sprites.push(json!({
                "filename": filename,
                "data": data
            }));
        }
    }
    sprites.sort_by(|a, b| {
        a.get("filename")
            .and_then(Value::as_str)
            .unwrap_or("")
            .cmp(b.get("filename").and_then(Value::as_str).unwrap_or(""))
    });
    Ok(sprites)
}

fn sprite_dirs_for_owner(
    state: &AppState,
    id: &str,
    owner_kind: SpriteExportOwnerKind,
) -> Vec<PathBuf> {
    match owner_kind {
        SpriteExportOwnerKind::Character => vec![state.data_dir.join("sprites").join(id)],
        SpriteExportOwnerKind::Persona => {
            let mut dirs = vec![state.data_dir.join("sprites").join("personas").join(id)];
            if !id.eq_ignore_ascii_case("personas") {
                dirs.push(state.data_dir.join("sprites").join(id));
            }
            dirs
        }
    }
}

fn sprite_archive_name(state: &AppState, id: &str, owner_kind: SpriteExportOwnerKind) -> String {
    state
        .storage
        .get(owner_kind.collection(), id)
        .ok()
        .flatten()
        .and_then(|record| item_export_name(owner_kind.collection(), &record))
        .unwrap_or_else(|| {
            if id.trim().is_empty() {
                owner_kind.fallback_name().to_string()
            } else {
                id.to_string()
            }
        })
}

fn read_export_file_bytes(state: &AppState, path: &Path) -> AppResult<Vec<u8>> {
    let meta = fs::symlink_metadata(path)?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err(AppError::invalid_input(
            "Sprite path must be a regular file",
        ));
    }
    let canonical_sprites_root = fs::canonicalize(state.data_dir.join("sprites"))?;
    let canonical_path = fs::canonicalize(path)?;
    if !canonical_path.starts_with(&canonical_sprites_root) {
        return Err(AppError::invalid_input(
            "Sprite path is outside the sprites directory",
        ));
    }
    Ok(fs::read(canonical_path)?)
}

fn validate_export_path_segment(value: &str, label: &str) -> AppResult<()> {
    let mut components = Path::new(value).components();
    let is_single_normal = matches!(
        (components.next(), components.next()),
        (Some(std::path::Component::Normal(_)), None)
    );
    if value.is_empty()
        || value == "."
        || value == ".."
        || value.contains('/')
        || value.contains('\\')
        || value.contains(':')
        || value.contains('\0')
        || !is_single_normal
    {
        Err(AppError::invalid_input(format!("Invalid {label}")))
    } else {
        Ok(())
    }
}

fn gallery_for_character(state: &AppState, character_id: &str) -> AppResult<Vec<Value>> {
    let records = list_collection(
        state,
        "character-gallery",
        Some(("characterId", character_id)),
    )?;
    let mut gallery = Vec::new();
    for record in records.as_array().into_iter().flatten() {
        let Some((data, image_path)) = gallery_record_data_url(state, record)? else {
            continue;
        };
        let filename = gallery_record_filename(record, image_path.as_deref());
        gallery.push(json!({
            "filename": filename,
            "data": data,
            "prompt": record.get("prompt").cloned().unwrap_or_else(|| json!("")),
            "provider": record.get("provider").cloned().unwrap_or_else(|| json!("")),
            "model": record.get("model").cloned().unwrap_or_else(|| json!("")),
            "width": record.get("width").cloned().unwrap_or(Value::Null),
            "height": record.get("height").cloned().unwrap_or(Value::Null)
        }));
    }
    Ok(gallery)
}

fn gallery_record_data_url(
    state: &AppState,
    record: &Value,
) -> AppResult<Option<(String, Option<PathBuf>)>> {
    if let Some(data) = record
        .get("url")
        .and_then(Value::as_str)
        .filter(|value| media_uploads::is_inline_image_data_url(value))
    {
        return Ok(Some((data.to_string(), None)));
    }
    let Some(path) =
        media_uploads::managed_record_file_path(state, "gallery", record, "filePath", "filename")?
    else {
        return Ok(None);
    };
    if !is_export_image_file(&path) {
        return Ok(None);
    }
    Ok(data_url_from_file(&path).map(|data| (data, Some(path))))
}

fn gallery_record_filename(record: &Value, image_path: Option<&Path>) -> String {
    record
        .get("filename")
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .map(ToOwned::to_owned)
        .or_else(|| {
            record
                .get("filePath")
                .and_then(Value::as_str)
                .and_then(|value| Path::new(value).file_name())
                .map(|value| value.to_string_lossy().to_string())
        })
        .or_else(|| {
            image_path
                .and_then(Path::file_name)
                .map(|value| value.to_string_lossy().to_string())
        })
        .unwrap_or_else(|| "image.png".to_string())
}

fn data_url_from_file(path: &Path) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    Some(format!(
        "data:{};base64,{}",
        image_mime_from_path(path),
        general_purpose::STANDARD.encode(bytes)
    ))
}

fn is_export_image_file(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|value| value.to_str())
            .map(|value| value.to_ascii_lowercase())
            .as_deref(),
        Some("png" | "jpg" | "jpeg" | "webp" | "gif" | "avif" | "svg")
    )
}

fn image_mime_from_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        _ => "image/png",
    }
}

fn string_array_for_export(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(Value::as_str)
            .map(ToOwned::to_owned)
            .collect(),
        Some(Value::String(raw)) => {
            serde_json::from_str::<Vec<String>>(raw).unwrap_or_else(|_| vec![raw.to_string()])
        }
        _ => Vec::new(),
    }
}

fn numeric_value(value: Option<&Value>, fallback: i64) -> i64 {
    value
        .and_then(|value| {
            value
                .as_i64()
                .or_else(|| value.as_str().and_then(|raw| raw.parse::<i64>().ok()))
        })
        .unwrap_or(fallback)
}

/// SillyTavern numbers: 0 AND ANY, 1 NOT ALL, 2 NOT ANY, 3 AND ALL.
fn st_selective_logic(value: Option<&Value>) -> i64 {
    match value.and_then(Value::as_str) {
        Some("not_all") => 1,
        Some("not") => 2,
        Some("and_all") => 3,
        _ => 0,
    }
}

fn st_role(value: Option<&Value>) -> i64 {
    match value.and_then(Value::as_str) {
        Some("user") => 1,
        Some("assistant") => 2,
        _ => 0,
    }
}

struct ExportZip {
    writer: zip::ZipWriter<Cursor<Vec<u8>>>,
    options: SimpleFileOptions,
}

impl ExportZip {
    fn new() -> Self {
        Self {
            writer: zip::ZipWriter::new(Cursor::new(Vec::new())),
            options: SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated),
        }
    }

    fn add_json(&mut self, path: &str, value: &Value) -> AppResult<()> {
        self.writer
            .start_file(path.replace('\\', "/"), self.options)
            .map_err(zip_error)?;
        self.writer.write_all(&serde_json::to_vec_pretty(value)?)?;
        Ok(())
    }

    fn add_bytes(&mut self, path: &str, bytes: &[u8]) -> AppResult<()> {
        self.writer
            .start_file(path.replace('\\', "/"), self.options)
            .map_err(zip_error)?;
        self.writer.write_all(bytes)?;
        Ok(())
    }

    fn finish(self) -> AppResult<Vec<u8>> {
        Ok(self.writer.finish().map_err(zip_error)?.into_inner())
    }
}

fn character_card_png(card: &Value, png_bytes: Option<&[u8]>) -> AppResult<Vec<u8>> {
    let chara = general_purpose::STANDARD.encode(serde_json::to_vec(card)?);
    if let Some(png_bytes) = png_bytes {
        return inject_text_chunk(png_bytes, "chara", &chara);
    }

    let mut bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut bytes, 1, 1);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder
            .add_text_chunk("chara".to_string(), chara)
            .map_err(|error| AppError::new("png_export_error", error.to_string()))?;
        let mut writer = encoder
            .write_header()
            .map_err(|error| AppError::new("png_export_error", error.to_string()))?;
        writer
            .write_image_data(&[0, 0, 0, 0])
            .map_err(|error| AppError::new("png_export_error", error.to_string()))?;
    }
    Ok(bytes)
}

/// The avatar as PNG bytes for a PNG card. PNG avatars pass through; JPEG,
/// WebP and GIF avatars are converted so the card keeps its picture.
fn avatar_png_bytes(data_url: &str) -> AppResult<Vec<u8>> {
    let unreadable = |detail: String| {
        AppError::new(
            "png_export_error",
            format!(
                "The avatar could not be turned into a PNG card ({detail}). Export as CHARX or Character Card V3 instead."
            ),
        )
    };
    let (header, payload) = data_url
        .split_once(',')
        .ok_or_else(|| unreadable("not an inline image".to_string()))?;
    let bytes = general_purpose::STANDARD
        .decode(payload.trim())
        .map_err(|error| unreadable(error.to_string()))?;
    if header.to_ascii_lowercase().starts_with("data:image/png") {
        return Ok(bytes);
    }
    let image = image::load_from_memory(&bytes).map_err(|error| unreadable(error.to_string()))?;
    let mut png = Cursor::new(Vec::new());
    image
        .write_to(&mut png, image::ImageFormat::Png)
        .map_err(|error| unreadable(error.to_string()))?;
    Ok(png.into_inner())
}

fn inject_text_chunk(png: &[u8], keyword: &str, text: &str) -> AppResult<Vec<u8>> {
    const PNG_SIGNATURE: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
    if png.len() < PNG_SIGNATURE.len() || &png[..PNG_SIGNATURE.len()] != PNG_SIGNATURE {
        return Err(AppError::new("png_export_error", "Invalid PNG signature"));
    }

    let text_chunk = build_png_chunk(
        b"tEXt",
        &[keyword.as_bytes(), &[0], text.as_bytes()].concat(),
    );
    let mut parts = Vec::new();
    parts.extend_from_slice(PNG_SIGNATURE);
    let mut offset = PNG_SIGNATURE.len();
    let mut inserted = false;
    while offset + 12 <= png.len() {
        let length = u32::from_be_bytes(png[offset..offset + 4].try_into().unwrap()) as usize;
        let chunk_start = offset;
        let chunk_type_start = offset + 4;
        let data_start = offset + 8;
        let data_end = data_start.saturating_add(length);
        let chunk_end = data_end.saturating_add(4);
        if chunk_end > png.len() {
            return Err(AppError::new(
                "png_export_error",
                "Invalid PNG chunk bounds",
            ));
        }
        let chunk_type = &png[chunk_type_start..chunk_type_start + 4];
        let chunk_data = &png[data_start..data_end];
        let is_card_text = png_text_keyword(chunk_type, chunk_data)
            .is_some_and(|value| value == "chara" || value == "ccv3");
        if is_card_text {
            offset = chunk_end;
            continue;
        }
        if !inserted && (chunk_type == b"IDAT" || chunk_type == b"IEND") {
            parts.extend_from_slice(&text_chunk);
            inserted = true;
        }
        parts.extend_from_slice(&png[chunk_start..chunk_end]);
        offset = chunk_end;
        if chunk_type == b"IEND" {
            break;
        }
    }
    if !inserted {
        parts.extend_from_slice(&text_chunk);
    }
    Ok(parts)
}

fn png_text_keyword<'a>(chunk_type: &[u8], chunk_data: &'a [u8]) -> Option<&'a str> {
    if chunk_type != b"tEXt" && chunk_type != b"iTXt" {
        return None;
    }
    let end = chunk_data.iter().position(|byte| *byte == 0)?;
    std::str::from_utf8(&chunk_data[..end]).ok()
}

fn build_png_chunk(chunk_type: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(12 + data.len());
    bytes.extend_from_slice(&(data.len() as u32).to_be_bytes());
    bytes.extend_from_slice(chunk_type);
    bytes.extend_from_slice(data);
    let crc_input = [chunk_type.as_slice(), data].concat();
    bytes.extend_from_slice(&crc32(&crc_input).to_be_bytes());
    bytes
}

fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xffff_ffffu32;
    for byte in bytes {
        crc ^= *byte as u32;
        for _ in 0..8 {
            crc = (crc >> 1) ^ if crc & 1 == 1 { 0xedb8_8320 } else { 0 };
        }
    }
    crc ^ 0xffff_ffff
}

fn json_download(value: &Value, filename: &str) -> AppResult<Value> {
    Ok(binary_download(
        serde_json::to_vec_pretty(value)?,
        "application/json",
        filename,
    ))
}

fn binary_download(bytes: Vec<u8>, content_type: &str, filename: &str) -> Value {
    json!({
        "base64": general_purpose::STANDARD.encode(bytes),
        "contentType": content_type,
        "filename": filename
    })
}

fn zip_error(error: zip::result::ZipError) -> AppError {
    AppError::new("zip_error", error.to_string())
}

fn safe_export_name(name: &str, fallback: &str) -> String {
    let sanitized = name
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_') {
                ch
            } else {
                '_'
            }
        })
        .collect::<String>()
        .trim_matches('_')
        .to_string();
    if sanitized.is_empty() {
        fallback.to_string()
    } else {
        sanitized
    }
}

fn safe_sprite_archive_filename(filename: &str, fallback_stem: &str) -> String {
    let trimmed = filename.trim();
    let (stem, extension) = trimmed
        .rsplit_once('.')
        .filter(|(stem, extension)| !stem.is_empty() && !extension.is_empty())
        .unwrap_or((trimmed, "png"));
    let safe_fallback_stem = safe_export_name(fallback_stem, "sprite");
    let safe_stem = safe_export_name(stem, &safe_fallback_stem);
    let safe_extension = safe_export_name(extension, "png").to_ascii_lowercase();
    format!("{safe_stem}.{safe_extension}")
}

fn unique_safe_sprite_archive_filename(
    seen: &mut HashSet<String>,
    filename: &str,
    fallback_stem: &str,
) -> String {
    let safe_filename = safe_sprite_archive_filename(filename, fallback_stem);
    let (stem, extension) = safe_filename
        .rsplit_once('.')
        .map(|(stem, extension)| (stem.to_string(), extension.to_string()))
        .unwrap_or_else(|| (safe_filename.clone(), "png".to_string()));
    let mut candidate = safe_filename;
    let mut suffix = 2usize;
    while !seen.insert(candidate.to_ascii_lowercase()) {
        candidate = format!("{stem}-{suffix}.{extension}");
        suffix += 1;
    }
    candidate
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::AppState;
    use std::fs;
    use std::io::Read;
    use std::time::{SystemTime, UNIX_EPOCH};
    use zip::ZipArchive;

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("marinara-exports-{label}-{nonce}"));
        if path.exists() {
            std::fs::remove_dir_all(&path).expect("stale temp dir should be removable");
        }
        AppState::from_data_dir(path, Vec::new()).expect("test app state should initialize")
    }

    fn entries_for_lorebook(state: &AppState, lorebook_id: &str) -> Vec<Value> {
        list_collection(state, "lorebook-entries", Some(("lorebookId", lorebook_id)))
            .expect("entries should be readable")
            .as_array()
            .cloned()
            .unwrap_or_default()
    }

    fn tiny_png_bytes() -> Vec<u8> {
        general_purpose::STANDARD
            .decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")
            .expect("embedded test PNG should decode")
    }

    fn png_data_url() -> String {
        format!(
            "data:image/png;base64,{}",
            general_purpose::STANDARD.encode(tiny_png_bytes())
        )
    }

    #[test]
    fn png_card_export_converts_jpeg_and_webp_avatars() {
        let state = test_state("png-card-avatar-formats");
        let picture = image::RgbImage::from_pixel(3, 2, image::Rgb([200, 40, 90]));
        for (id, mime, format) in [
            ("char-jpeg", "jpeg", image::ImageFormat::Jpeg),
            ("char-webp", "webp", image::ImageFormat::WebP),
        ] {
            let mut encoded = Cursor::new(Vec::new());
            picture
                .write_to(&mut encoded, format)
                .expect("encode avatar");
            state
                .storage
                .create(
                    "characters",
                    json!({
                        "id": id,
                        "avatar": format!(
                            "data:image/{mime};base64,{}",
                            general_purpose::STANDARD.encode(encoded.into_inner())
                        ),
                        "data": { "name": format!("Avatar {mime}") }
                    }),
                )
                .expect("seed character");

            let download = export_character_png(&state, id).expect("png card export");
            let bytes = general_purpose::STANDARD
                .decode(download["base64"].as_str().expect("base64"))
                .expect("decode");
            let card = image::load_from_memory_with_format(&bytes, image::ImageFormat::Png)
                .expect("export is a PNG");
            assert_eq!((card.width(), card.height()), (3, 2), "{mime} avatar kept");
            assert!(
                bytes.windows(6).any(|window| window == b"chara\0"),
                "{mime} card text embedded"
            );
        }

        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "char-broken",
                    "avatar": "data:image/jpeg;base64,bm90IGFuIGltYWdl",
                    "data": { "name": "Broken" }
                }),
            )
            .expect("seed broken avatar");
        let error = export_character_png(&state, "char-broken").expect_err("unreadable avatar");
        assert!(error.to_string().contains("CHARX"), "{error}");
    }

    fn seed_portable_character(state: &AppState) {
        state
            .storage
            .create(
                "lorebooks",
                json!({ "id": "book-sol", "name": "Sol Lorebook", "characterId": "char-sol", "sourceCharacterId": "char-sol" }),
            )
            .expect("seed lorebook");
        for (index, (name, position, role)) in [
            ("Koi", 1, "assistant"),
            ("Lantern", 0, "system"),
            ("Shrine", 2, "user"),
            ("Note", 3, "system"),
        ]
        .iter()
        .enumerate()
        {
            state
                .storage
                .create(
                    "lorebook-entries",
                    json!({
                        "id": format!("entry-{index}"),
                        "lorebookId": "book-sol",
                        "name": name,
                        "content": format!("{name} lore"),
                        "keys": [name.to_ascii_lowercase()],
                        "order": index,
                        "position": position,
                        "depth": 7,
                        "role": role,
                        "probability": 60,
                        "useRegex": *position == 2,
                        "enabled": true,
                    }),
                )
                .expect("seed entry");
        }
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "char-sol",
                    "avatar": png_data_url(),
                    "createdAt": "2026-06-25T12:00:00.000Z",
                    "updatedAt": "2026-06-26T12:00:00.000Z",
                    "data": {
                        "name": "Sol",
                        "description": "Keeps the pond.",
                        "personality": "Patient.",
                        "scenario": "Dawn at the pond.",
                        "first_mes": "You are early.",
                        "mes_example": "",
                        "creator_notes": "Notes",
                        "system_prompt": "",
                        "post_history_instructions": "",
                        "tags": ["fantasy"],
                        "creator": "Celia",
                        "character_version": "2",
                        "alternate_greetings": ["Seventeen."],
                        "extensions": {
                            "talkativeness": "0.5",
                            "importMetadata": { "embeddedLorebook": { "lorebookId": "book-sol" } },
                            "publicProfile": { "bannerImage": png_data_url() }
                        }
                    }
                }),
            )
            .expect("seed character");
        let sprites = state.data_dir.join("sprites").join("char-sol");
        fs::create_dir_all(&sprites).expect("sprite dir");
        fs::write(sprites.join("happy.png"), tiny_png_bytes()).expect("happy sprite");
        fs::write(sprites.join("sad.png"), tiny_png_bytes()).expect("sad sprite");
    }

    #[test]
    fn charx_export_round_trips_card_fields_lorebook_and_assets() {
        let state = test_state("charx-round-trip");
        seed_portable_character(&state);

        let download = export_record_with_options(
            &state,
            "marinara_character",
            "characters",
            "char-sol",
            Some("charx"),
            true,
        )
        .expect("charx export");

        assert_eq!(download["filename"], "Sol.charx");
        let included = download["report"]["included"].to_string();
        for asset in [
            "Avatar",
            "Profile banner",
            "Sprite happy.png",
            "Sprite sad.png",
        ] {
            assert!(
                included.contains(asset),
                "{asset} should be packaged: {included}"
            );
        }
        assert!(download["report"]["skipped"]
            .to_string()
            .contains("Character memories"));
        let bytes = general_purpose::STANDARD
            .decode(download["base64"].as_str().expect("base64"))
            .expect("decode");
        let mut archive = ZipArchive::new(Cursor::new(bytes.clone())).expect("charx zip");
        let mut card_text = String::new();
        archive
            .by_name("card.json")
            .expect("card.json")
            .read_to_string(&mut card_text)
            .expect("read card");
        let card: Value = serde_json::from_str(&card_text).expect("card json");
        assert_eq!(card["spec"], "chara_card_v3");
        assert_eq!(card["data"]["creation_date"], 1782388800);
        let data_dir = state.data_dir.to_string_lossy().to_string();
        for private in [
            "char-sol",
            "book-sol",
            "importMetadata",
            "entry-0",
            data_dir.as_str(),
        ] {
            assert!(
                !card_text.contains(private),
                "card.json must not contain {private}"
            );
        }
        let asset_types = card["data"]["assets"]
            .as_array()
            .expect("assets")
            .iter()
            .map(|asset| asset["type"].as_str().unwrap_or_default().to_string())
            .collect::<Vec<_>>();
        assert_eq!(asset_types, ["icon", "x-banner", "emotion", "emotion"]);
        assert!(archive.by_name("assets/icon/images/main.png").is_ok());
        assert!(archive.by_name("assets/emotion/images/happy.png").is_ok());
        let shrine = &card["data"]["character_book"]["entries"][2];
        assert_eq!(shrine["name"], "Shrine");
        assert!(
            shrine.get("position").is_none(),
            "V3 position only defines before/after"
        );
        assert_eq!(shrine["content"], "@@depth 7\n@@role user\nShrine lore");
        assert_eq!(shrine["extensions"]["position"], 4);
        assert_eq!(shrine["use_regex"], true);
        assert_eq!(
            card["data"]["character_book"]["entries"][0]["position"],
            "after_char"
        );
        assert_eq!(
            card["data"]["character_book"]["entries"][1]["position"],
            "before_char"
        );

        let imported = super::super::imports::import_call(
            &state,
            &["st-character"],
            json!({ "file": { "name": "Sol.charx", "base64": general_purpose::STANDARD.encode(&bytes) } }),
        )
        .expect("charx re-import");

        let new_id = imported["characterId"]
            .as_str()
            .expect("new character id")
            .to_string();
        assert_ne!(new_id, "char-sol");
        assert_eq!(imported["spritesImported"], 2);
        let character = get_required(&state, "characters", &new_id).expect("imported character");
        let data = &character["data"];
        assert_eq!(data["name"], "Sol");
        assert_eq!(data["alternate_greetings"], json!(["Seventeen."]));
        assert_eq!(data["extensions"]["talkativeness"], "0.5");
        assert!(
            character["avatarFilePath"].as_str().is_some(),
            "avatar restored"
        );
        let mut sprite_names = fs::read_dir(state.data_dir.join("sprites").join(&new_id))
            .expect("sprites restored")
            .map(|entry| {
                entry
                    .expect("entry")
                    .file_name()
                    .to_string_lossy()
                    .to_string()
            })
            .collect::<Vec<_>>();
        sprite_names.sort();
        assert_eq!(sprite_names, ["happy.png", "sad.png"]);
        let lorebook_id = imported["lorebook"]["lorebookId"]
            .as_str()
            .expect("lorebook imported");
        let mut entries = entries_for_lorebook(&state, lorebook_id);
        entries.sort_by_key(|entry| entry["order"].as_i64().unwrap_or_default());
        assert_eq!(entries.len(), 4);
        assert_eq!(entries[0]["name"], "Koi");
        assert_eq!(entries[0]["position"], 1);
        assert_eq!(entries[0]["depth"], 7);
        assert_eq!(entries[0]["role"], "assistant");
        assert_eq!(entries[0]["probability"], 60);
        assert_eq!(entries[1]["position"], 0);
        assert_eq!(entries[1]["role"], "system");
        assert_eq!(entries[1]["useRegex"], false);
        assert_eq!(
            entries[2]["position"], 2,
            "at-depth entries keep De-Koi's @Depth value"
        );
        assert_eq!(entries[2]["depth"], 7);
        assert_eq!(entries[2]["role"], "user");
        assert_eq!(
            entries[2]["content"], "Shrine lore",
            "decorators do not leak into content"
        );
        assert_eq!(
            entries[3]["position"], 3,
            "non-depth SillyTavern positions are not reminted as depth"
        );
        assert_eq!(entries[3]["content"], "Note lore");
        assert_eq!(entries[2]["useRegex"], true);
    }

    #[test]
    fn card_exports_report_unreadable_avatars_but_not_missing_ones() {
        let state = test_state("charx-avatar-report");
        for (id, avatar) in [
            ("char-svg", json!("data:image/svg+xml;base64,PHN2Zz4=")),
            ("char-none", Value::Null),
        ] {
            state
                .storage
                .create(
                    "characters",
                    json!({ "id": id, "avatar": avatar, "data": { "name": id } }),
                )
                .expect("seed character");
        }

        let unreadable = export_record_with_options(
            &state,
            "marinara_character",
            "characters",
            "char-svg",
            Some("charx"),
            false,
        )
        .expect("export");
        let missing = export_record_with_options(
            &state,
            "marinara_character",
            "characters",
            "char-none",
            Some("charx"),
            false,
        )
        .expect("export");

        assert!(unreadable["report"]["skipped"]
            .to_string()
            .contains("could not be read"));
        assert_eq!(missing["report"]["skipped"], json!([]));
        let card_bytes = |download: &Value| {
            let bytes = general_purpose::STANDARD
                .decode(download["base64"].as_str().expect("base64"))
                .expect("decode");
            let mut archive = ZipArchive::new(Cursor::new(bytes)).expect("zip");
            let mut text = String::new();
            archive
                .by_name("card.json")
                .expect("card")
                .read_to_string(&mut text)
                .expect("read");
            serde_json::from_str::<Value>(&text).expect("json")
        };
        assert_eq!(
            card_bytes(&unreadable)["data"]["assets"][0]["uri"],
            "ccdefault:"
        );
        assert_eq!(
            card_bytes(&missing)["data"]["assets"][0]["uri"],
            "ccdefault:"
        );
    }

    #[test]
    fn v3_json_export_reports_assets_it_cannot_carry() {
        let state = test_state("v3-json");
        seed_portable_character(&state);

        let download = export_record_with_options(
            &state,
            "marinara_character",
            "characters",
            "char-sol",
            Some("v3"),
            false,
        )
        .expect("v3 export");

        assert_eq!(download["filename"], "Sol.json");
        let card: Value = serde_json::from_slice(
            &general_purpose::STANDARD
                .decode(download["base64"].as_str().expect("base64"))
                .expect("decode"),
        )
        .expect("card json");
        assert_eq!(card["spec"], "chara_card_v3");
        assert_eq!(card["data"]["assets"][0]["uri"], "ccdefault:");
        assert!(card["data"]["extensions"]["publicProfile"]
            .get("bannerImage")
            .is_none());
        assert_eq!(card["data"]["character_book"]["entries"][0]["name"], "Koi");
        let skipped = download["report"]["skipped"].to_string();
        for asset in ["Avatar", "Profile banner", "2 expression sprite(s)"] {
            assert!(
                skipped.contains(asset),
                "{asset} should be reported: {skipped}"
            );
        }
        assert!(!skipped.contains("Character memories"));
    }

    fn decoded_json(download: &Value) -> Value {
        let bytes = general_purpose::STANDARD
            .decode(download["base64"].as_str().expect("base64"))
            .expect("decode");
        serde_json::from_slice(&bytes).expect("json download")
    }

    fn book_entry_names(card: &Value) -> Vec<String> {
        card["data"]["character_book"]["entries"]
            .as_array()
            .expect("character_book entries")
            .iter()
            .map(|entry| entry["name"].as_str().unwrap_or("").to_string())
            .collect()
    }

    #[test]
    fn card_exports_carry_shared_lorebooks_filtered_per_character() {
        let state = test_state("shared-lorebook-cards");
        seed_portable_character(&state);
        state
            .storage
            .create(
                "characters",
                json!({ "id": "char-luna", "data": { "name": "Luna", "tags": [] } }),
            )
            .expect("seed second character");
        for (id, enabled) in [("book-circus", true), ("book-off", false)] {
            state
                .storage
                .create(
                    "lorebooks",
                    json!({
                        "id": id,
                        "name": if enabled { "Circus" } else { "Switched Off" },
                        "characterIds": ["char-sol", "char-luna"],
                        "enabled": enabled,
                        "scanDepth": 3,
                        "tokenBudget": 3000,
                    }),
                )
                .expect("seed shared lorebook");
        }
        for (index, (book, name, filter)) in [
            ("book-circus", "Everyone", json!({})),
            ("book-circus", "Luna only", json!({ "characterFilterMode": "include", "characterFilterIds": ["char-luna"] })),
            ("book-circus", "Not Sol", json!({ "characterFilterMode": "exclude", "characterFilterIds": ["char-sol"] })),
            ("book-circus", "Fantasy cards", json!({ "characterTagFilterMode": "include", "characterTagFilters": [" Fantasy "] })),
            ("book-circus", "Deep", json!({ "position": 2, "depth": 5 })),
            ("book-off", "Never", json!({})),
        ]
        .into_iter()
        .enumerate()
        {
            let mut entry = json!({
                "id": format!("shared-{index}"),
                "lorebookId": book,
                "name": name,
                "content": format!("{name} lore"),
                "keys": [name.to_ascii_lowercase()],
                "order": index,
                "enabled": true,
            });
            for (key, value) in filter.as_object().expect("filter object") {
                entry[key] = value.clone();
            }
            state
                .storage
                .create("lorebook-entries", entry)
                .expect("seed shared entry");
        }

        let sol = decoded_json(
            &export_record_with_options(
                &state,
                "marinara_character",
                "characters",
                "char-sol",
                Some("v3"),
                false,
            )
            .expect("v3 export"),
        );
        assert_eq!(
            book_entry_names(&sol),
            [
                "Koi",
                "Lantern",
                "Shrine",
                "Note",
                "Everyone",
                "Fantasy cards",
                "Deep"
            ]
        );
        assert_eq!(
            sol["data"]["character_book"]["name"],
            "Sol Lorebook + Circus"
        );
        assert_eq!(sol["data"]["character_book"]["scan_depth"], 3);
        assert!(!sol.to_string().contains("book-circus"));

        let luna = decoded_json(
            &export_record_with_options(
                &state,
                "marinara_character",
                "characters",
                "char-luna",
                Some("compatible"),
                false,
            )
            .expect("compatible export"),
        );
        assert_eq!(luna["spec"], "chara_card_v2");
        assert_eq!(
            book_entry_names(&luna),
            ["Everyone", "Luna only", "Not Sol", "Deep"]
        );
        assert_eq!(luna["data"]["character_book"]["name"], "Circus");
        assert_eq!(luna["data"]["character_book"]["token_budget"], 3000);
        let deep = &luna["data"]["character_book"]["entries"][3];
        assert_eq!(deep["content"], "Deep lore");
        assert_eq!(deep["extensions"]["depth"], 5);
        assert_eq!(deep["extensions"]["position"], 4);
    }

    #[test]
    fn bulk_charx_export_packages_one_card_per_character() {
        let state = test_state("charx-bulk");
        seed_portable_character(&state);

        let download = export_records(
            &state,
            "marinara_characters",
            "characters",
            json!({ "ids": ["char-sol", "missing"], "format": "charx" }),
        )
        .expect("bulk export");

        assert_eq!(download["filename"], "charx-characters.zip");
        let bytes = general_purpose::STANDARD
            .decode(download["base64"].as_str().expect("base64"))
            .expect("decode");
        let archive = ZipArchive::new(Cursor::new(bytes)).expect("bulk zip");
        let names = archive
            .file_names()
            .map(|name| name.expect("zip entry name").into_owned())
            .collect::<Vec<_>>();
        assert_eq!(names, ["Sol.charx"]);
    }

    #[test]
    fn card_exports_reject_non_character_collections() {
        let state = test_state("charx-persona");
        state
            .storage
            .create("personas", json!({ "id": "persona-1", "name": "Me" }))
            .expect("seed persona");

        let error = export_record_with_options(
            &state,
            "marinara_persona",
            "personas",
            "persona-1",
            Some("charx"),
            false,
        )
        .expect_err("personas have no CHARX export");

        assert_eq!(error.code, "invalid_input");
    }

    #[test]
    fn bulk_named_exports_reject_when_no_requested_records_match() {
        for (collection, kind) in [
            ("characters", "marinara_characters"),
            ("personas", "marinara_personas"),
            ("prompts", "marinara_presets"),
        ] {
            let state = test_state(collection);
            let error = export_records(
                &state,
                kind,
                collection,
                json!({ "ids": ["missing-record"] }),
            )
            .expect_err("stale bulk export IDs should fail visibly");

            assert_eq!(error.code, "not_found");
            assert!(
                error.message.contains("No matching"),
                "{collection} should report that no records matched"
            );
        }
    }

    #[test]
    fn lorebook_export_writes_sillytavern_selective_logic_numbers() {
        let entries = json!([
            { "name": "any", "selectiveLogic": "and" },
            { "name": "alias", "selectiveLogic": "or" },
            { "name": "not all", "selectiveLogic": "not_all" },
            { "name": "not any", "selectiveLogic": "not" },
            { "name": "all", "selectiveLogic": "and_all" }
        ]);
        let exported = compatible_lorebook_export(&json!({ "name": "Book" }), &entries);
        let logic: Vec<i64> = (0..5)
            .map(|index| {
                exported["entries"][index.to_string()]["selectiveLogic"]
                    .as_i64()
                    .unwrap()
            })
            .collect();
        assert_eq!(logic, vec![0, 0, 1, 2, 3]);
    }

    #[test]
    fn bulk_lorebook_exports_reject_when_no_requested_records_match() {
        let state = test_state("lorebooks-empty-bulk");
        let error = export_lorebooks(&state, json!({ "ids": ["missing-lorebook"] }))
            .expect_err("stale lorebook bulk export IDs should fail visibly");

        assert_eq!(error.code, "not_found");
        assert!(error.message.contains("No matching"));
    }

    #[test]
    fn bulk_named_exports_still_succeed_when_some_requested_records_match() {
        let state = test_state("characters-partial-bulk");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "character-1",
                    "name": "Mira",
                    "data": { "name": "Mira" }
                }),
            )
            .expect("character should be seeded");

        let export = export_records(
            &state,
            "marinara_characters",
            "characters",
            json!({ "ids": ["missing-character", "character-1"] }),
        )
        .expect("partial matches should still produce a ZIP");

        assert_eq!(
            export.get("contentType").and_then(Value::as_str),
            Some("application/zip")
        );
        assert_eq!(
            export.get("filename").and_then(Value::as_str),
            Some("de-koi-characters.zip")
        );
    }

    #[test]
    fn single_character_export_uses_character_name_for_filename() {
        let state = test_state("character-single-filename");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "character-1",
                    "name": "Generic Shell Name",
                    "data": { "name": "Mira Koi!" }
                }),
            )
            .expect("character should be seeded");

        let export = export_record(
            &state,
            "marinara_character",
            "characters",
            "character-1",
            None,
        )
        .expect("single character should export");

        assert_eq!(
            export.get("contentType").and_then(Value::as_str),
            Some("application/json")
        );
        assert_eq!(
            export.get("filename").and_then(Value::as_str),
            Some("Mira_Koi.dekoi.json")
        );
    }

    #[test]
    fn character_export_memory_privacy_is_opt_in_and_native_only() {
        let state = test_state("character-memory-privacy");
        let character = state
            .storage
            .create(
                "characters",
                json!({
                    "id": "character-1",
                    "name": "Mira",
                    "data": { "name": "Mira" }
                }),
            )
            .unwrap();
        canonical_memory::create_memory(
            &state,
            json!({
                "id": "private-memory-id",
                "kind": "fact",
                "status": "active",
                "scope": { "kind": "character", "id": "character-1" },
                "title": "Key location",
                "content": "Mira keeps the silver key under the clock.",
                "confidence": 0.9,
                "tags": ["key"],
                "provenance": {
                    "sourceChatId": "private-chat",
                    "messageIds": ["private-message"],
                    "characterId": "character-1"
                },
                "payload": {
                    "sourceChatIds": ["private-chat"],
                    "provider": "private-provider"
                }
            }),
        )
        .unwrap();

        let without = character_export_envelope_with_options(&state, &character, false).unwrap();
        assert!(without["data"].get("memories").is_none());

        let with = character_export_envelope_with_options(&state, &character, true).unwrap();
        let memory = &with["data"]["memories"][0];
        assert_eq!(
            memory["content"],
            "Mira keeps the silver key under the clock."
        );
        assert_eq!(memory["kind"], "fact");
        assert!(memory.get("provenance").is_none());
        assert!(memory.get("payload").is_none());
        assert!(memory.get("createdAt").is_none());
        assert!(!with.to_string().contains("private-chat"));
        assert!(!with.to_string().contains("private-message"));
        assert!(!with.to_string().contains("private-provider"));

        assert!(compatible_character_export(&character)
            .get("memories")
            .is_none());
    }

    #[test]
    fn compatible_character_export_excludes_internal_behavioral_interpretation() {
        let authored_data = json!({
            "name": "Mira",
            "description": "A guarded courier.",
            "extensions": { "backstory": "" }
        });
        let character = json!({
            "id": "character-1",
            "data": authored_data.clone(),
            "behavioralInterpretation": {
                "version": 1,
                "sourceHash": "derived-only",
                "status": "ready",
                "enabled": true,
                "claims": []
            }
        });

        let exported = compatible_character_export(&character);

        assert_eq!(exported.get("data"), Some(&authored_data));
        assert!(exported.get("behavioralInterpretation").is_none());
        assert!(!exported.to_string().contains("derived-only"));
    }

    #[test]
    fn sprite_archive_exports_every_requested_sprite_as_single_zip() {
        let state = test_state("sprite-archive-selected");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "character-1",
                    "name": "Mira Koi",
                    "data": { "name": "Mira Koi" }
                }),
            )
            .expect("character should be created");
        let sprite_dir = state.data_dir.join("sprites").join("character-1");
        fs::create_dir_all(&sprite_dir).expect("sprite dir should be created");
        fs::write(sprite_dir.join("happy.png"), [1_u8, 2, 3, 4])
            .expect("happy sprite should be written");
        fs::write(sprite_dir.join("sad.webp"), [5_u8, 6, 7, 8])
            .expect("sad sprite should be written");

        let export = export_sprite_archive(
            &state,
            "character-1",
            json!({ "expressions": ["happy", "sad"] }),
            Some("character"),
        )
        .expect("sprite archive should export");

        assert_eq!(
            export.get("contentType").and_then(Value::as_str),
            Some("application/zip")
        );
        assert_eq!(
            export.get("filename").and_then(Value::as_str),
            Some("Mira_Koi-sprites.zip")
        );
        let bytes = general_purpose::STANDARD
            .decode(export.get("base64").and_then(Value::as_str).unwrap())
            .expect("zip payload should be valid base64");
        let mut archive = ZipArchive::new(Cursor::new(bytes)).expect("payload should be a zip");
        assert!(archive.by_name("manifest.json").is_ok());

        let mut happy_bytes = Vec::new();
        {
            let mut happy = archive
                .by_name("Mira_Koi/happy.png")
                .expect("happy sprite should be archived");
            happy
                .read_to_end(&mut happy_bytes)
                .expect("happy sprite should be readable");
        }
        assert_eq!(happy_bytes, vec![1, 2, 3, 4]);
        assert!(archive.by_name("Mira_Koi/sad.webp").is_ok());
    }

    #[test]
    fn sprite_archive_rejects_missing_requested_sprite() {
        let state = test_state("sprite-archive-missing");
        let sprite_dir = state.data_dir.join("sprites").join("character-1");
        fs::create_dir_all(&sprite_dir).expect("sprite dir should be created");
        fs::write(sprite_dir.join("happy.png"), [1_u8, 2, 3, 4])
            .expect("happy sprite should be written");

        let error = export_sprite_archive(
            &state,
            "character-1",
            json!({ "expressions": ["happy", "sad"] }),
            Some("character"),
        )
        .expect_err("missing requested sprite should fail the export");

        assert_eq!(error.code, "not_found");
        assert!(error.message.contains("sad"));
    }

    #[test]
    fn sprite_archive_rejects_explicit_empty_requested_sprites() {
        let state = test_state("sprite-archive-empty-selection");
        let sprite_dir = state.data_dir.join("sprites").join("character-1");
        fs::create_dir_all(&sprite_dir).expect("sprite dir should be created");
        fs::write(sprite_dir.join("happy.png"), [1_u8, 2, 3, 4])
            .expect("happy sprite should be written");

        let error = export_sprite_archive(
            &state,
            "character-1",
            json!({ "expressions": [] }),
            Some("character"),
        )
        .expect_err("explicit empty expression selection should fail the export");

        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains("No sprites selected"));
    }

    #[test]
    fn sprite_archive_omitted_expressions_exports_all_sprites() {
        let state = test_state("sprite-archive-all");
        let sprite_dir = state.data_dir.join("sprites").join("character-1");
        fs::create_dir_all(&sprite_dir).expect("sprite dir should be created");
        fs::write(sprite_dir.join("happy.png"), [1_u8, 2, 3, 4])
            .expect("happy sprite should be written");
        fs::write(sprite_dir.join("sad.png"), [5_u8, 6, 7, 8])
            .expect("sad sprite should be written");

        let export = export_sprite_archive(&state, "character-1", json!({}), Some("character"))
            .expect("omitted expressions should export all sprites");
        let bytes = general_purpose::STANDARD
            .decode(export.get("base64").and_then(Value::as_str).unwrap())
            .expect("zip payload should be valid base64");
        let mut archive = ZipArchive::new(Cursor::new(bytes)).expect("payload should be a zip");

        assert!(archive.by_name("character-1/happy.png").is_ok());
        assert!(archive.by_name("character-1/sad.png").is_ok());
    }

    #[test]
    fn sprite_archive_sanitizes_manifest_and_zip_entry_paths() {
        let state = test_state("sprite-archive-safe-paths");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "character-1",
                    "name": "Safe Koi",
                    "data": { "name": "Safe Koi" }
                }),
            )
            .expect("character should be created");
        let sprite_dir = state.data_dir.join("sprites").join("character-1");
        fs::create_dir_all(&sprite_dir).expect("sprite dir should be created");
        fs::write(sprite_dir.join("bad name.png"), [1_u8, 2, 3, 4])
            .expect("sprite with a space should be written");

        let export = export_sprite_archive(
            &state,
            "character-1",
            json!({ "expressions": ["bad name"] }),
            Some("character"),
        )
        .expect("sprite archive should export");
        let bytes = general_purpose::STANDARD
            .decode(export.get("base64").and_then(Value::as_str).unwrap())
            .expect("zip payload should be valid base64");
        let mut archive = ZipArchive::new(Cursor::new(bytes)).expect("payload should be a zip");
        let mut manifest_text = String::new();
        archive
            .by_name("manifest.json")
            .expect("manifest should be archived")
            .read_to_string(&mut manifest_text)
            .expect("manifest should be readable");
        let manifest: Value =
            serde_json::from_str(&manifest_text).expect("manifest should be JSON");
        let sprite = manifest
            .get("sprites")
            .and_then(Value::as_array)
            .and_then(|sprites| sprites.first())
            .expect("manifest should list one sprite");

        assert_eq!(
            safe_sprite_archive_filename("..\\evil.png", "evil"),
            "evil.png"
        );
        assert_eq!(
            safe_sprite_archive_filename("..\\.png", "..\\evil"),
            "evil.png"
        );
        assert_eq!(
            sprite.get("filename").and_then(Value::as_str),
            Some("bad_name.png")
        );
        assert_eq!(
            sprite.get("path").and_then(Value::as_str),
            Some("Safe_Koi/bad_name.png")
        );
        assert!(archive.by_name("Safe_Koi/bad_name.png").is_ok());
        assert!(archive.by_name("Safe_Koi/bad name.png").is_err());
    }

    #[test]
    fn native_character_export_embeds_managed_gallery_assets() {
        let state = test_state("managed-character-gallery-export");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "character-1",
                    "data": { "name": "Gallery Character" }
                }),
            )
            .expect("character should be created");
        let gallery_dir = state.data_dir.join("gallery");
        fs::create_dir_all(&gallery_dir).expect("gallery directory should be created");
        let image_path = gallery_dir.join("managed-gallery.png");
        fs::write(&image_path, tiny_png_bytes()).expect("managed gallery image should be written");
        let asset_url = media_uploads::file_path_asset_url(&image_path);
        state
            .storage
            .create(
                "character-gallery",
                json!({
                    "id": "gallery-1",
                    "characterId": "character-1",
                    "filePath": image_path.to_string_lossy(),
                    "filename": "managed-gallery.png",
                    "url": asset_url,
                    "prompt": "pose reference",
                    "provider": "local",
                    "model": "test",
                    "width": 1,
                    "height": 1
                }),
            )
            .expect("managed gallery row should be created");

        let gallery =
            gallery_for_character(&state, "character-1").expect("character gallery should export");

        assert_eq!(gallery.len(), 1);
        assert_eq!(
            gallery[0].get("filename").and_then(Value::as_str),
            Some("managed-gallery.png")
        );
        assert!(
            gallery[0]
                .get("data")
                .and_then(Value::as_str)
                .is_some_and(|value| value.starts_with("data:image/png;base64,")),
            "managed gallery export should embed image data"
        );
        assert_eq!(
            gallery[0].get("prompt").and_then(Value::as_str),
            Some("pose reference")
        );
    }

    #[test]
    fn native_character_export_keeps_inline_gallery_and_skips_missing_files() {
        let state = test_state("inline-character-gallery-export");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "character-1",
                    "data": { "name": "Inline Gallery Character" }
                }),
            )
            .expect("character should be created");
        let inline_data =
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
        state
            .storage
            .create(
                "character-gallery",
                json!({
                    "id": "gallery-inline",
                    "characterId": "character-1",
                    "filename": "inline.png",
                    "url": inline_data
                }),
            )
            .expect("inline gallery row should be created");
        state
            .storage
            .create(
                "character-gallery",
                json!({
                    "id": "gallery-missing",
                    "characterId": "character-1",
                    "filename": "missing.png",
                    "url": media_uploads::file_path_asset_url(&state.data_dir.join("gallery").join("missing.png"))
                }),
            )
            .expect("missing gallery row should be created");

        let gallery =
            gallery_for_character(&state, "character-1").expect("character gallery should export");

        assert_eq!(gallery.len(), 1);
        assert_eq!(
            gallery[0].get("filename").and_then(Value::as_str),
            Some("inline.png")
        );
        assert_eq!(
            gallery[0].get("data").and_then(Value::as_str),
            Some(inline_data)
        );
    }

    #[test]
    fn embedded_lorebook_import_preserves_st_character_book_fields() {
        let state = test_state("embedded-lorebook-st-fields");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "character-1",
                    "name": "Mira",
                    "data": {
                        "name": "Mira",
                        "character_book": {
                            "entries": [
                                {
                                    "comment": "Moon Memory",
                                    "content": "moon lore",
                                    "key": ["moon"],
                                    "keysecondary": ["tide"],
                                    "disable": true,
                                    "order": 12,
                                    "position": "at_depth",
                                    "role": "assistant",
                                    "depth": 7,
                                    "scan_depth": 9,
                                    "probability": 45,
                                    "useProbability": true,
                                    "match_whole_words": true,
                                    "case_sensitive": true,
                                    "regex": true,
                                    "sticky": 2,
                                    "cooldown": 3,
                                    "delay": 4,
                                    "ephemeral": 5,
                                    "group": "memory",
                                    "groupWeight": 6,
                                    "excludeRecursion": true,
                                    "extensions": {
                                        "group_override": true,
                                        "use_group_scoring": true,
                                        "delay_until_recursion": 1
                                    },
                                    "locked": true
                                },
                                {
                                    "comment": "Sun Signal",
                                    "content": "sun lore",
                                    "keys": ["sun"],
                                    "secondaryKeys": ["flare"]
                                }
                            ]
                        }
                    }
                }),
            )
            .expect("character should be created");

        let imported = import_character_embedded_lorebook(&state, "character-1")
            .expect("embedded lorebook should import");
        let lorebook_id = imported
            .get("lorebookId")
            .and_then(Value::as_str)
            .expect("import should return lorebook id");
        let entries = entries_for_lorebook(&state, lorebook_id);

        assert_eq!(entries.len(), 2);
        let entry = entries
            .iter()
            .find(|entry| entry.get("name").and_then(Value::as_str) == Some("Moon Memory"))
            .expect("moon entry should import");
        assert_eq!(entry["name"], "Moon Memory");
        assert_eq!(entry["content"], "moon lore");
        assert_eq!(entry["keys"], json!(["moon"]));
        assert_eq!(entry["secondaryKeys"], json!(["tide"]));
        assert_eq!(entry["enabled"], false);
        assert_eq!(entry["order"], 12);
        assert_eq!(entry["position"], 2);
        assert_eq!(entry["role"], "assistant");
        assert_eq!(entry["depth"], 7);
        assert_eq!(entry["scanDepth"], 9);
        assert_eq!(entry["probability"], 45);
        assert_eq!(entry["matchWholeWords"], true);
        assert_eq!(entry["caseSensitive"], true);
        assert_eq!(entry["useRegex"], true);
        assert_eq!(entry["sticky"], 2);
        assert_eq!(entry["cooldown"], 3);
        assert_eq!(entry["delay"], 4);
        assert_eq!(entry["ephemeral"], 5);
        assert_eq!(entry["group"], "memory");
        assert_eq!(entry["groupWeight"], 6);
        assert_eq!(entry["groupOverride"], true);
        assert_eq!(entry["useGroupScoring"], true);
        assert_eq!(entry["excludeRecursion"], true);
        assert_eq!(
            entry["preventRecursion"], false,
            "Non-recursable is not Prevent further recursion"
        );
        assert_eq!(entry["delayUntilRecursion"], true);
        assert_eq!(entry["locked"], true);

        let camel_case_entry = entries
            .iter()
            .find(|entry| entry.get("name").and_then(Value::as_str) == Some("Sun Signal"))
            .expect("camelCase secondary key entry should import");
        assert_eq!(camel_case_entry["secondaryKeys"], json!(["flare"]));
        assert_eq!(camel_case_entry["order"], 1);
    }

    #[test]
    fn embedded_lorebook_reimport_reuses_linked_lorebook_and_replaces_entries() {
        let state = test_state("embedded-lorebook-reimport");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "character-1",
                    "name": "Mira",
                    "data": {
                        "name": "Mira",
                        "character_book": {
                            "entries": [
                                { "comment": "First", "content": "first moon", "key": ["moon"] }
                            ]
                        }
                    }
                }),
            )
            .expect("character should be created");

        let first = import_character_embedded_lorebook(&state, "character-1")
            .expect("first import should succeed");
        let lorebook_id = first
            .get("lorebookId")
            .and_then(Value::as_str)
            .expect("first import should return lorebook id")
            .to_string();
        assert_eq!(
            first.get("reimported").and_then(Value::as_bool),
            Some(false)
        );

        state
            .storage
            .patch(
                "characters",
                "character-1",
                json!({
                    "data": {
                        "name": "Mira",
                        "character_book": {
                            "entries": [
                                { "comment": "Second", "content": "second sun", "key": ["sun"] },
                                { "comment": "Third", "content": "third star", "key": ["star"] }
                            ]
                        },
                        "extensions": {
                            "importMetadata": {
                                "embeddedLorebook": {
                                    "hasEmbeddedLorebook": true,
                                    "lorebookId": lorebook_id,
                                    "entriesImported": 1
                                }
                            }
                        }
                    }
                }),
            )
            .expect("character should update");
        state
            .storage
            .create(
                "lorebooks",
                json!({
                    "id": "stale-linked-book",
                    "name": "Stale duplicate",
                    "description": "Imported from embedded character book",
                    "category": "character",
                    "characterId": "character-1",
                    "sourceCharacterId": "character-1"
                }),
            )
            .expect("stale linked lorebook should be created");
        state
            .storage
            .create(
                "lorebook-entries",
                json!({
                    "id": "stale-entry",
                    "lorebookId": "stale-linked-book",
                    "name": "Stale",
                    "content": "stale duplicate"
                }),
            )
            .expect("stale entry should be created");
        state
            .storage
            .create(
                "lorebooks",
                json!({
                    "id": "manual-character-book",
                    "name": "Manual character book",
                    "category": "character",
                    "characterId": "character-1",
                    "sourceCharacterId": "character-1"
                }),
            )
            .expect("manual linked lorebook should be created");

        let second = import_character_embedded_lorebook(&state, "character-1")
            .expect("reimport should succeed");

        assert_eq!(
            second.get("lorebookId").and_then(Value::as_str),
            Some(lorebook_id.as_str())
        );
        assert_eq!(
            second.get("reimported").and_then(Value::as_bool),
            Some(true)
        );
        let lorebook_ids = state
            .storage
            .list("lorebooks")
            .unwrap()
            .into_iter()
            .filter_map(|lorebook| {
                lorebook
                    .get("id")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            })
            .collect::<Vec<_>>();
        assert!(lorebook_ids.contains(&lorebook_id));
        assert!(lorebook_ids.contains(&"manual-character-book".to_string()));
        assert!(!lorebook_ids.contains(&"stale-linked-book".to_string()));
        assert!(entries_for_lorebook(&state, "stale-linked-book").is_empty());

        let entries = entries_for_lorebook(&state, &lorebook_id);
        assert_eq!(entries.len(), 2);
        assert!(entries
            .iter()
            .any(|entry| { entry.get("content").and_then(Value::as_str) == Some("second sun") }));
        assert!(!entries
            .iter()
            .any(|entry| { entry.get("content").and_then(Value::as_str) == Some("first moon") }));
    }

    #[test]
    fn embedded_lorebook_reimport_keeps_a_copy_of_the_imported_book() {
        let state = test_state("embedded-lorebook-reimport-copy");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "character-1",
                    "name": "Mira",
                    "data": {
                        "name": "Mira",
                        "character_book": {
                            "entries": [{ "comment": "First", "content": "first moon", "key": ["moon"] }]
                        }
                    }
                }),
            )
            .expect("character should be created");
        let first = import_character_embedded_lorebook(&state, "character-1")
            .expect("first import should succeed");
        let lorebook_id = first["lorebookId"].as_str().unwrap().to_string();
        let copy = crate::storage_commands::entity_commands::duplicate_entity(
            &state,
            "lorebooks",
            &lorebook_id,
        )
        .expect("copy should succeed");
        let copy_id = copy["id"].as_str().unwrap().to_string();
        let copy_entries = entries_for_lorebook(&state, &copy_id);

        let second = import_character_embedded_lorebook(&state, "character-1")
            .expect("reimport should succeed");

        assert_eq!(second["lorebookId"], lorebook_id);
        let stored_copy = state
            .storage
            .get("lorebooks", &copy_id)
            .expect("copy should read")
            .expect("reimport must not delete the copy");
        assert_eq!(stored_copy, copy);
        assert_eq!(entries_for_lorebook(&state, &copy_id), copy_entries);
        assert_eq!(copy_entries.len(), 1);
    }
}
