use crate::performance_diagnostics::log_span;
use crate::state::{is_symlink_or_reparse_point, AppState};
use crate::storage_commands::{
    character_version_media, character_version_retention, chats, contracts, game_mode_removal,
    images::percent_encode_component,
    knowledge_edges,
    lorebook_images::LOREBOOK_IMAGE_PREFIX,
    media_uploads::{
        file_path_asset_url, optimize_managed_avatar_file, safe_filename, unique_file_path,
    },
    message_swipes, shared, startup_migrations, stored_copy_trim, stored_vector,
};
use marinara_core::{AppError, AppResult};
use marinara_security::assert_inside_dir;
use marinara_storage::FileStorage;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::Instant;

const STARTUP_MIGRATIONS_SETTING_ID: &str = "startup-migrations";
const STORAGE_JSON_FIELDS_MIGRATION_KEY: &str = "storageJsonFieldsV1";
const LOCAL_MEDIA_REFERENCES_MIGRATION_KEY: &str = "localMediaReferencesV1";
const SUPPORTED_IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp", "gif", "avif", "svg"];

#[derive(Clone, Copy)]
enum StoredMediaValueKind {
    AssetUrl,
    LorebookImage,
}

#[derive(Clone, Copy)]
struct LocalMediaCollectionSpec {
    collection: &'static str,
    folder: &'static str,
    primary_field: &'static str,
    mirror_fields: &'static [&'static str],
    file_path_field: &'static str,
    filename_field: &'static str,
    value_kind: StoredMediaValueKind,
}

const LOCAL_MEDIA_COLLECTION_SPECS: &[LocalMediaCollectionSpec] = &[
    LocalMediaCollectionSpec {
        collection: "characters",
        folder: "avatars/characters",
        primary_field: "avatarPath",
        mirror_fields: &["avatar", "avatarUrl"],
        file_path_field: "avatarFilePath",
        filename_field: "avatarFilename",
        value_kind: StoredMediaValueKind::AssetUrl,
    },
    LocalMediaCollectionSpec {
        collection: "character-versions",
        folder: "avatars/characters",
        primary_field: "avatarPath",
        mirror_fields: &["avatar", "avatarUrl"],
        file_path_field: "avatarFilePath",
        filename_field: "avatarFilename",
        value_kind: StoredMediaValueKind::AssetUrl,
    },
    LocalMediaCollectionSpec {
        collection: "personas",
        folder: "avatars/personas",
        primary_field: "avatarPath",
        mirror_fields: &["avatar", "avatarUrl"],
        file_path_field: "avatarFilePath",
        filename_field: "avatarFilename",
        value_kind: StoredMediaValueKind::AssetUrl,
    },
    LocalMediaCollectionSpec {
        collection: "character-groups",
        folder: "avatars/character-groups",
        primary_field: "avatarPath",
        mirror_fields: &["avatar", "avatarUrl"],
        file_path_field: "avatarFilePath",
        filename_field: "avatarFilename",
        value_kind: StoredMediaValueKind::AssetUrl,
    },
    LocalMediaCollectionSpec {
        collection: "persona-groups",
        folder: "avatars/persona-groups",
        primary_field: "avatarPath",
        mirror_fields: &["avatar", "avatarUrl"],
        file_path_field: "avatarFilePath",
        filename_field: "avatarFilename",
        value_kind: StoredMediaValueKind::AssetUrl,
    },
    LocalMediaCollectionSpec {
        collection: "lorebooks",
        folder: "lorebooks/images",
        primary_field: "imagePath",
        mirror_fields: &["imageUrl"],
        file_path_field: "imageFilePath",
        filename_field: "imageFilename",
        value_kind: StoredMediaValueKind::LorebookImage,
    },
    LocalMediaCollectionSpec {
        collection: "agents",
        folder: "entity-images/agents",
        primary_field: "imagePath",
        mirror_fields: &["imageUrl"],
        file_path_field: "imageFilePath",
        filename_field: "imageFilename",
        value_kind: StoredMediaValueKind::AssetUrl,
    },
    LocalMediaCollectionSpec {
        collection: "connections",
        folder: "entity-images/connections",
        primary_field: "imagePath",
        mirror_fields: &["imageUrl"],
        file_path_field: "imageFilePath",
        filename_field: "imageFilename",
        value_kind: StoredMediaValueKind::AssetUrl,
    },
];

pub(super) fn run_startup_migrations(state: &AppState) -> AppResult<()> {
    // 1. characterVersionInlineMediaV3 (soft-fail)
    let character_version_media_ready = match run_startup_migration_once(
        &state.storage,
        "characterVersionInlineMediaV3",
        |storage| {
            startup_migrations::migrate_character_version_inline_media(storage, &state.data_dir)
                .map(|_| ())
        },
    ) {
        Ok(()) => {
            character_version_media::cleanup_orphaned_character_version_media(
                &state.storage,
                &state.data_dir,
            )?;
            true
        }
        Err(error) => {
            log::warn!(
                "Skipping characterVersionInlineMediaV3 startup migration (code={}): {}",
                error.code,
                error.message
            );
            false
        }
    };

    // 2. characterVersionRetentionV1 (only when character_version_media_ready; hard-fail)
    if character_version_media_ready {
        run_startup_migration_once(&state.storage, "characterVersionRetentionV1", |_storage| {
            let report = character_version_retention::prune_character_versions(state, None)?;
            log::info!(
                    "characterVersionRetentionV1 completed: affected_characters={} retained_unpinned={} retained_pinned={} pruned_rows={} cleaned_media={} preserved_shared_media={} malformed_ownerless_rows={}",
                    report.affected_characters,
                    report.retained_unpinned,
                    report.retained_pinned,
                    report.pruned_rows,
                    report.cleaned_media,
                    report.preserved_shared_media,
                    report.malformed_ownerless_rows
                );
            Ok(())
        })?;
    }

    // 3. storageJsonFieldsV1 and localMediaReferencesV1
    if character_version_media_ready {
        run_startup_migration_once(
            &state.storage,
            STORAGE_JSON_FIELDS_MIGRATION_KEY,
            |storage| migrate_storage_json_fields(storage, true),
        )?;
        run_startup_migration_once(
            &state.storage,
            LOCAL_MEDIA_REFERENCES_MIGRATION_KEY,
            |storage| migrate_local_media_references(storage, &state.data_dir, true),
        )?;
    } else {
        if !startup_migration_applied(&state.storage, STORAGE_JSON_FIELDS_MIGRATION_KEY)? {
            migrate_storage_json_fields(&state.storage, false)?;
        }
        if !startup_migration_applied(&state.storage, LOCAL_MEDIA_REFERENCES_MIGRATION_KEY)? {
            migrate_local_media_references(&state.storage, &state.data_dir, false)?;
        }
    }

    // 4. messagePromptSnapshotCompactionV1 (hard-fail)
    run_startup_migration_once(
        &state.storage,
        "messagePromptSnapshotCompactionV1",
        compact_message_prompt_snapshots,
    )?;

    // 5. nestedMessageSwipesV1 (hard-fail)
    run_startup_migration_once(
        &state.storage,
        "nestedMessageSwipesV1",
        message_swipes::migrate_nested_message_swipes,
    )?;

    // 6. agentRunRowsV1 (hard-fail)
    run_startup_migration_once(&state.storage, "agentRunRowsV1", migrate_agent_run_rows)?;

    // 7. legacyChatGroupRootsV1 (hard-fail)
    run_startup_migration_once(
        &state.storage,
        "legacyChatGroupRootsV1",
        migrate_legacy_chat_group_roots,
    )?;

    // 8. legacyChatGalleryFilesV1 (hard-fail)
    run_startup_migration_once(&state.storage, "legacyChatGalleryFilesV1", |storage| {
        recover_legacy_chat_gallery_files(storage, &state.data_dir)
    })?;

    // 9. inlineImageReferencesV1 (hard-fail)
    run_startup_migration_once(&state.storage, "inlineImageReferencesV1", |storage| {
        startup_migrations::migrate_inline_image_references(storage, &state.data_dir)
    })?;

    // 10. orphanedMemoryJobsV1 (hard-fail)
    run_startup_migration_once(&state.storage, "orphanedMemoryJobsV1", |storage| {
        chats::prune_orphaned_memory_jobs(storage).map(|_| ())
    })?;

    // 11. orphanedKnowledgeEdgesV1 (hard-fail)
    run_startup_migration_once(&state.storage, "orphanedKnowledgeEdgesV1", |storage| {
        knowledge_edges::prune_orphaned_edges(storage).map(|_| ())
    })?;

    // 12. lorebookSelectiveLogicV1 (hard-fail)
    run_startup_migration_once(
        &state.storage,
        "lorebookSelectiveLogicV1",
        startup_migrations::keep_all_secondary_keys_for_authored_lorebook_entries,
    )?;

    // 13. cardRegexApplyModeV1 (hard-fail)
    run_startup_migration_once(
        &state.storage,
        "cardRegexApplyModeV1",
        startup_migrations::restore_card_regex_apply_modes,
    )?;

    // 14. storedCopyTrimV1 (soft-fail)
    if let Err(error) = run_startup_migration_once(&state.storage, "storedCopyTrimV1", |_storage| {
        stored_copy_trim::trim_stored_copies(state).map(|_| ())
    }) {
        log::warn!(
            "Skipping storedCopyTrimV1 startup migration (code={}): {}",
            error.code,
            error.message
        );
    }

    // 15. compactStoredVectorsV1 (soft-fail)
    if let Err(error) =
        run_startup_migration_once(&state.storage, "compactStoredVectorsV1", |storage| {
            stored_vector::compact_stored_vectors(storage).map(|_| ())
        })
    {
        log::warn!(
            "Skipping compactStoredVectorsV1 startup migration (code={}): {}",
            error.code,
            error.message
        );
    }

    // 16. removeGameModeV1 (soft-fail)
    if let Err(error) = run_startup_migration_once(&state.storage, "removeGameModeV1", |_storage| {
        game_mode_removal::remove_game_mode_data(state).map(|_| ())
    }) {
        log::warn!(
            "Skipping removeGameModeV1 startup migration (code={}): {}",
            error.code,
            error.message
        );
    }

    // 17. retireGameAssetLibraryV1 (soft-fail)
    if let Err(error) =
        run_startup_migration_once(&state.storage, "retireGameAssetLibraryV1", |_storage| {
            game_mode_removal::retire_game_asset_library(state).map(|_| ())
        })
    {
        log::warn!(
            "Skipping retireGameAssetLibraryV1 startup migration (code={}): {}",
            error.code,
            error.message
        );
    }

    Ok(())
}

pub(super) fn read_startup_migration_flags(storage: &FileStorage) -> AppResult<Map<String, Value>> {
    let Some(row) = storage.get("app-settings", STARTUP_MIGRATIONS_SETTING_ID)? else {
        return Ok(Map::new());
    };
    let flags = match row.get("value") {
        Some(Value::Object(map)) => map.clone(),
        Some(Value::String(raw)) => serde_json::from_str::<Value>(raw)
            .ok()
            .and_then(|parsed| parsed.as_object().cloned())
            .unwrap_or_default(),
        _ => Map::new(),
    };
    Ok(flags)
}

fn startup_migration_applied(storage: &FileStorage, key: &str) -> AppResult<bool> {
    let flags = read_startup_migration_flags(storage)?;
    Ok(flags.get(key) == Some(&Value::Bool(true)))
}

pub(super) fn run_startup_migration_once(
    storage: &FileStorage,
    key: &str,
    migration: impl FnOnce(&FileStorage) -> AppResult<()>,
) -> AppResult<()> {
    let started_at = Instant::now();
    if startup_migration_applied(storage, key)? {
        let mut fields = Map::new();
        fields.insert("migrationKey".to_string(), json!(key));
        fields.insert("migrationStatus".to_string(), json!("skipped"));
        log_span("startup", "startup.migration", started_at, "ok", fields);
        return Ok(());
    }

    match migration(storage) {
        Ok(()) => {
            let mut latest_flags = read_startup_migration_flags(storage)?;
            latest_flags.insert(key.to_string(), Value::Bool(true));
            storage.upsert_with_id(
                "app-settings",
                STARTUP_MIGRATIONS_SETTING_ID,
                json!({ "value": Value::Object(latest_flags) }),
            )?;
            let mut fields = Map::new();
            fields.insert("migrationKey".to_string(), json!(key));
            fields.insert("migrationStatus".to_string(), json!("run"));
            log_span("startup", "startup.migration", started_at, "ok", fields);
            Ok(())
        }
        Err(error) => {
            let mut fields = Map::new();
            fields.insert("migrationKey".to_string(), json!(key));
            fields.insert("migrationStatus".to_string(), json!("run"));
            fields.insert("errorCode".to_string(), json!(error.code));
            log_span("startup", "startup.migration", started_at, "error", fields);
            Err(error)
        }
    }
}

fn migrate_storage_json_fields(
    storage: &FileStorage,
    include_character_versions: bool,
) -> AppResult<()> {
    for collection in contracts::startup_json_repair_collections() {
        if !include_character_versions && collection == "character-versions" {
            continue;
        }
        let rows = storage.list(collection)?;
        let mut normalized_rows = Vec::with_capacity(rows.len());
        let mut changed = false;

        for row in rows {
            let mut normalized = row.clone();
            if let Some(object) = normalized.as_object_mut() {
                if collection == "characters" {
                    repair_character_data_field(object);
                } else {
                    if collection == "game-state-snapshots" {
                        repair_game_state_snapshot_persona_stats(object);
                    }
                    shared::repair_typed_json_fields_for_startup(collection, object)?;
                }
            }
            if normalized != row {
                changed = true;
            }
            normalized_rows.push(normalized);
        }

        if changed {
            storage.replace_all(collection, normalized_rows)?;
        }
    }
    Ok(())
}

fn repair_character_data_field(object: &mut Map<String, Value>) {
    let next_data = match object.get("data") {
        Some(Value::Object(_)) => None,
        Some(Value::String(raw)) => Some(
            serde_json::from_str::<Value>(raw)
                .ok()
                .filter(Value::is_object)
                .unwrap_or_else(|| json!({})),
        ),
        _ => Some(json!({})),
    };
    if let Some(data) = next_data {
        object.insert("data".to_string(), data);
    }
}

fn repair_game_state_snapshot_persona_stats(object: &mut Map<String, Value>) {
    let Some(current) = object.get("personaStats") else {
        return;
    };
    let repaired = match current {
        Value::Null | Value::Array(_) => return,
        Value::String(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                Value::Null
            } else {
                match serde_json::from_str::<Value>(trimmed) {
                    Ok(Value::Array(items)) => Value::Array(items),
                    Ok(Value::Null) => Value::Null,
                    _ => Value::Null,
                }
            }
        }
        _ => Value::Null,
    };
    object.insert("personaStats".to_string(), repaired);
}

fn compact_message_prompt_snapshots(storage: &FileStorage) -> AppResult<()> {
    let rows = storage.list("messages")?;
    let mut normalized_rows = Vec::with_capacity(rows.len());
    let mut changed = false;

    for row in rows {
        let mut normalized = row.clone();
        if let Some(object) = normalized.as_object_mut() {
            shared::normalize_typed_json_fields("messages", object)?;
            shared::compact_message_legacy_prompt_snapshots(object);
        }
        if normalized != row {
            changed = true;
        }
        normalized_rows.push(normalized);
    }

    if changed {
        storage.replace_all("messages", normalized_rows)?;
    }
    Ok(())
}

fn migrate_agent_run_rows(storage: &FileStorage) -> AppResult<()> {
    let configs = shared::agent_run_config_info_from_rows(storage.list("agents")?);
    let rows = storage.list("agent-runs")?;
    let mut normalized_rows = Vec::with_capacity(rows.len());
    let mut changed = false;

    for row in rows {
        let mut normalized = row.clone();
        shared::normalize_agent_run_row_fields(&mut normalized, &configs);
        if normalized != row {
            changed = true;
        }
        normalized_rows.push(normalized);
    }

    if changed {
        storage.replace_all("agent-runs", normalized_rows)?;
    }
    Ok(())
}

fn migrate_legacy_chat_group_roots(storage: &FileStorage) -> AppResult<()> {
    let mut rows = storage.list("chats")?;
    let referenced_group_ids: HashSet<String> = rows
        .iter()
        .filter_map(|row| row.get("groupId").and_then(Value::as_str))
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .collect();
    if referenced_group_ids.is_empty() {
        return Ok(());
    }

    let mut changed = false;
    for row in &mut rows {
        let Some(object) = row.as_object_mut() else {
            continue;
        };
        let Some(id) = object
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string)
        else {
            continue;
        };
        let has_group_id = object
            .get("groupId")
            .and_then(Value::as_str)
            .map(str::trim)
            .is_some_and(|value| !value.is_empty());
        if !has_group_id && referenced_group_ids.contains(&id) {
            object.insert("groupId".to_string(), Value::String(id));
            changed = true;
        }
    }

    if changed {
        storage.replace_all("chats", rows)?;
    }
    Ok(())
}

pub(super) fn migrate_local_media_references(
    storage: &FileStorage,
    data_dir: &Path,
    include_character_versions: bool,
) -> AppResult<()> {
    for spec in LOCAL_MEDIA_COLLECTION_SPECS {
        if !include_character_versions && spec.collection == "character-versions" {
            continue;
        }
        migrate_local_media_collection(storage, data_dir, spec)?;
    }
    migrate_local_chat_backgrounds(storage, data_dir)?;
    Ok(())
}

fn migrate_local_media_collection(
    storage: &FileStorage,
    data_dir: &Path,
    spec: &LocalMediaCollectionSpec,
) -> AppResult<()> {
    let mut rows = storage.list(spec.collection)?;
    let mut changed = false;

    for row in &mut rows {
        let Some(object) = row.as_object_mut() else {
            continue;
        };
        let Some(source) = find_local_media_source(object, spec) else {
            continue;
        };
        let hint = local_media_filename_hint(object, &source, spec.collection);
        let Some(target) = migrate_media_file(&source, data_dir, spec.folder, &hint)? else {
            continue;
        };
        let Some(filename) = target
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        let stored_value = match spec.value_kind {
            StoredMediaValueKind::AssetUrl => file_path_asset_url(&target),
            StoredMediaValueKind::LorebookImage => {
                format!(
                    "{LOREBOOK_IMAGE_PREFIX}{}",
                    percent_encode_component(&filename)
                )
            }
        };
        let absolute_path = target.to_string_lossy().to_string();

        let mut row_changed = false;
        row_changed |= set_string_field(object, spec.primary_field, &stored_value);
        for mirror in spec.mirror_fields {
            if object.contains_key(*mirror) {
                row_changed |= set_string_field(object, mirror, &stored_value);
            }
        }
        row_changed |= set_string_field(object, spec.file_path_field, &absolute_path);
        row_changed |= set_string_field(object, spec.filename_field, &filename);
        changed |= row_changed;
    }

    if changed {
        storage.replace_all(spec.collection, rows)?;
    }
    Ok(())
}

fn migrate_local_chat_backgrounds(storage: &FileStorage, data_dir: &Path) -> AppResult<()> {
    let mut rows = storage.list("chats")?;
    let mut changed = false;

    for row in &mut rows {
        let Some(object) = row.as_object_mut() else {
            continue;
        };
        let Some(raw_bg) = object
            .get("metadata")
            .and_then(Value::as_object)
            .and_then(|meta| meta.get("background"))
            .and_then(Value::as_str)
            .map(str::to_string)
        else {
            continue;
        };
        let Some(source) = resolve_local_media_path(&raw_bg) else {
            continue;
        };
        let hint = local_media_filename_hint(object, &source, "background");
        let Some(target) = migrate_media_file(&source, data_dir, "backgrounds", &hint)? else {
            continue;
        };
        let Some(filename) = target
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        if let Some(meta) = object.get_mut("metadata").and_then(Value::as_object_mut) {
            if meta.get("background").and_then(Value::as_str) != Some(filename.as_str()) {
                meta.insert("background".to_string(), Value::String(filename));
                changed = true;
            }
        }
    }

    if changed {
        storage.replace_all("chats", rows)?;
    }
    Ok(())
}

fn find_local_media_source(
    object: &Map<String, Value>,
    spec: &LocalMediaCollectionSpec,
) -> Option<PathBuf> {
    if let Some(primary) = object
        .get(spec.primary_field)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        if is_ignored_media_scheme(primary) {
            return None;
        }
        if let Some(path) = resolve_local_media_path(primary) {
            if is_migratable_regular_image(&path) {
                return Some(path);
            }
        }
    }

    for field in spec
        .mirror_fields
        .iter()
        .copied()
        .chain(std::iter::once(spec.file_path_field))
    {
        let Some(raw) = object
            .get(field)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        if let Some(path) = resolve_local_media_path(raw) {
            if is_migratable_regular_image(&path) {
                return Some(path);
            }
        }
    }
    None
}

fn set_string_field(object: &mut Map<String, Value>, key: &str, value: &str) -> bool {
    if object.get(key).and_then(Value::as_str) == Some(value) {
        return false;
    }
    object.insert(key.to_string(), Value::String(value.to_string()));
    true
}

fn local_media_filename_hint(
    object: &Map<String, Value>,
    source: &Path,
    collection: &str,
) -> String {
    if let Some(name) = object
        .get("data")
        .and_then(Value::as_object)
        .and_then(|data| data.get("name"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        return name.to_string();
    }
    for field in ["name", "id"] {
        if let Some(value) = object
            .get(field)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            return value.to_string();
        }
    }
    if let Some(name) = source
        .file_name()
        .and_then(|value| value.to_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        return name.to_string();
    }
    collection.to_string()
}

fn strip_prefix_ignore_ascii_case<'a>(value: &'a str, prefix: &str) -> Option<&'a str> {
    let head = value.get(..prefix.len())?;
    head.eq_ignore_ascii_case(prefix)
        .then(|| value.get(prefix.len()..))
        .flatten()
}

fn starts_with_ignore_ascii_case(value: &str, prefix: &str) -> bool {
    strip_prefix_ignore_ascii_case(value, prefix).is_some()
}

fn is_ignored_media_scheme(raw: &str) -> bool {
    starts_with_ignore_ascii_case(raw, "data:")
        || starts_with_ignore_ascii_case(raw, "blob:")
        || starts_with_ignore_ascii_case(raw, "tauri-api:")
        || starts_with_ignore_ascii_case(raw, "marinara-")
        || starts_with_ignore_ascii_case(raw, "https://")
        || (starts_with_ignore_ascii_case(raw, "http://")
            && !starts_with_ignore_ascii_case(raw, "http://asset.localhost/"))
}

fn strip_url_query_and_fragment(value: &str) -> &str {
    value.split(['?', '#']).next().unwrap_or(value)
}

fn hex_nibble(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn percent_decode_url_path(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let (Some(high), Some(low)) =
                (hex_nibble(bytes[index + 1]), hex_nibble(bytes[index + 2]))
            {
                out.push((high << 4) | low);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn strip_leading_slash_before_windows_drive(decoded: &str) -> String {
    #[cfg(windows)]
    {
        let bytes = decoded.as_bytes();
        if bytes.len() >= 3
            && bytes[0] == b'/'
            && bytes[1].is_ascii_alphabetic()
            && bytes[2] == b':'
        {
            return decoded.get(1..).unwrap_or(decoded).to_string();
        }
    }
    decoded.to_string()
}

fn is_unc_or_device_path(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.starts_with(b"\\\\") || bytes.starts_with(b"//")
}

fn is_absolute_filesystem_path(value: &str) -> bool {
    if is_unc_or_device_path(value) {
        return false;
    }
    let bytes = value.as_bytes();
    if bytes.starts_with(b"/") {
        return true;
    }
    bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && matches!(bytes[2], b'\\' | b'/')
}

fn validate_resolved_local_path(candidate: &str) -> Option<PathBuf> {
    if candidate.is_empty()
        || is_unc_or_device_path(candidate)
        || !is_absolute_filesystem_path(candidate)
    {
        return None;
    }
    if candidate.split(['/', '\\']).any(|segment| segment == "..") {
        return None;
    }
    let path = Path::new(candidate);
    if !path.is_absolute()
        || path
            .components()
            .any(|component| matches!(component, Component::ParentDir))
    {
        return None;
    }
    Some(path.to_path_buf())
}

pub(super) fn resolve_local_media_path(raw: &str) -> Option<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || is_ignored_media_scheme(trimmed) {
        return None;
    }

    if let Some(rest) = strip_prefix_ignore_ascii_case(trimmed, "asset://localhost/") {
        let decoded = percent_decode_url_path(strip_url_query_and_fragment(rest));
        let normalized = strip_leading_slash_before_windows_drive(&decoded);
        return validate_resolved_local_path(&normalized);
    }

    if let Some(rest) = strip_prefix_ignore_ascii_case(trimmed, "http://asset.localhost/") {
        let decoded = percent_decode_url_path(strip_url_query_and_fragment(rest));
        let normalized = strip_leading_slash_before_windows_drive(&decoded);
        return validate_resolved_local_path(&normalized);
    }

    if let Some(rest) = strip_prefix_ignore_ascii_case(trimmed, "file://") {
        let local_path_part = if let Some(tail) = strip_prefix_ignore_ascii_case(rest, "localhost/")
        {
            format!("/{tail}")
        } else if rest.starts_with('/') {
            rest.to_string()
        } else {
            // Non-empty, non-localhost host (e.g. file://evil.example/share/pic.png).
            return None;
        };
        let decoded = percent_decode_url_path(strip_url_query_and_fragment(&local_path_part));
        let normalized = strip_leading_slash_before_windows_drive(&decoded);
        return validate_resolved_local_path(&normalized);
    }

    validate_resolved_local_path(trimmed)
}

fn supported_image_extension(path: &Path) -> Option<String> {
    let ext = path
        .extension()
        .and_then(|value| value.to_str())?
        .trim()
        .to_ascii_lowercase();
    SUPPORTED_IMAGE_EXTENSIONS
        .contains(&ext.as_str())
        .then_some(ext)
}

fn is_migratable_regular_image(path: &Path) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    if is_symlink_or_reparse_point(&meta) || !meta.is_file() {
        return false;
    }
    if let Some(parent) = path.parent() {
        let Ok(parent_meta) = fs::symlink_metadata(parent) else {
            return false;
        };
        if is_symlink_or_reparse_point(&parent_meta) || !parent_meta.is_dir() {
            return false;
        }
    }
    supported_image_extension(path).is_some()
}

fn reject_symlink_dir_chain(base: &Path, relative_folder: &str) -> AppResult<()> {
    let mut current = base.to_path_buf();
    for segment in Path::new(relative_folder).components() {
        current.push(segment.as_os_str());
        match fs::symlink_metadata(&current) {
            Ok(meta) => {
                if is_symlink_or_reparse_point(&meta) {
                    return Err(AppError::invalid_input(format!(
                        "Managed media directory '{}' must not be a symlink",
                        current.display()
                    )));
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => break,
            Err(error) => return Err(error.into()),
        }
    }
    Ok(())
}

fn build_managed_media_filename(filename_hint: &str, source_ext: &str) -> String {
    let base = safe_filename(filename_hint);
    let hint_ext = Path::new(&base)
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase);
    match hint_ext.as_deref() {
        Some(existing) if existing.eq_ignore_ascii_case(source_ext) => base,
        Some(existing) if SUPPORTED_IMAGE_EXTENSIONS.contains(&existing) => {
            let stem = Path::new(&base)
                .file_stem()
                .and_then(|value| value.to_str())
                .filter(|value| !value.is_empty())
                .unwrap_or(&base);
            format!("{stem}.{source_ext}")
        }
        _ => format!("{base}.{source_ext}"),
    }
}

pub(super) fn migrate_media_file(
    source: &Path,
    data_dir: &Path,
    folder: &str,
    filename_hint: &str,
) -> AppResult<Option<PathBuf>> {
    let meta = match fs::symlink_metadata(source) {
        Ok(meta) => meta,
        Err(_) => return Ok(None),
    };
    if is_symlink_or_reparse_point(&meta) || !meta.is_file() {
        return Ok(None);
    }
    if let Some(parent) = source.parent() {
        let parent_meta = match fs::symlink_metadata(parent) {
            Ok(meta) => meta,
            Err(_) => return Ok(None),
        };
        if is_symlink_or_reparse_point(&parent_meta) || !parent_meta.is_dir() {
            return Ok(None);
        }
    }
    let Some(ext) = supported_image_extension(source) else {
        return Ok(None);
    };

    reject_symlink_dir_chain(data_dir, folder)?;
    let target_dir = data_dir.join(folder);
    fs::create_dir_all(&target_dir)?;
    let target_dir_meta = fs::symlink_metadata(&target_dir)?;
    if is_symlink_or_reparse_point(&target_dir_meta) || !target_dir_meta.is_dir() {
        return Err(AppError::invalid_input(format!(
            "Managed media directory '{}' must be a real directory",
            target_dir.display()
        )));
    }
    let canonical_target_dir = fs::canonicalize(&target_dir)?;
    let canonical_source = match fs::canonicalize(source) {
        Ok(path) => path,
        Err(_) => return Ok(None),
    };

    // Only reuse in place when source is a direct child file of target_dir (flat root).
    let target = match canonical_source.strip_prefix(&canonical_target_dir) {
        Ok(rel) if rel.components().count() == 1 => target_dir.join(rel),
        _ => {
            let filename = build_managed_media_filename(filename_hint, &ext);
            let destination = unique_file_path(&target_dir.join(filename))?;
            assert_inside_dir(&target_dir, &destination)?;
            fs::copy(source, &destination)?;
            destination
        }
    };

    if folder.starts_with("avatars/") {
        if let Err(error) = optimize_managed_avatar_file(&target) {
            log::warn!(
                "Failed to optimize managed avatar '{}': {error}",
                target.display()
            );
        }
    }

    Ok(Some(target))
}

pub(super) fn recover_legacy_chat_gallery_files(
    storage: &FileStorage,
    data_dir: &Path,
) -> AppResult<()> {
    let gallery_dir = data_dir.join("gallery");
    let gallery_meta = match fs::symlink_metadata(&gallery_dir) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            storage.flush()?;
            return Ok(());
        }
        Err(error) => return Err(error.into()),
    };
    if is_symlink_or_reparse_point(&gallery_meta) || !gallery_meta.is_dir() {
        storage.flush()?;
        return Ok(());
    }
    let canonical_gallery_dir = fs::canonicalize(&gallery_dir)?;

    let chat_ids: HashSet<String> = storage
        .list("chats")?
        .iter()
        .filter_map(|row| row.get("id").and_then(Value::as_str))
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .collect();

    let mut existing_legacy_by_chat: HashMap<String, HashSet<String>> = HashMap::new();
    let mut existing_paths_by_chat: HashMap<String, HashSet<String>> = HashMap::new();
    for row in storage.list("gallery")? {
        let Some(chat_id) = row
            .get("chatId")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        if let Some(legacy) = row
            .get("legacyFilePath")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            existing_legacy_by_chat
                .entry(chat_id.to_string())
                .or_default()
                .insert(legacy.to_string());
        }
        if let Some(file_path) = row
            .get("filePath")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            existing_paths_by_chat
                .entry(chat_id.to_string())
                .or_default()
                .insert(file_path.to_string());
        }
    }

    for entry in fs::read_dir(&gallery_dir)? {
        let entry = entry?;
        let subdir = entry.path();
        let Ok(subdir_meta) = fs::symlink_metadata(&subdir) else {
            continue;
        };
        if is_symlink_or_reparse_point(&subdir_meta) || !subdir_meta.is_dir() {
            continue;
        }
        let Ok(canonical_subdir) = fs::canonicalize(&subdir) else {
            continue;
        };
        if !canonical_subdir.starts_with(&canonical_gallery_dir) {
            continue;
        }

        let dir_name = entry.file_name().to_string_lossy().to_string();
        let chat_id = dir_name.trim();
        if chat_id.is_empty() || !chat_ids.contains(chat_id) {
            continue;
        }

        for file_entry in fs::read_dir(&subdir)? {
            let file_entry = file_entry?;
            let source_path = file_entry.path();
            let Ok(file_meta) = fs::symlink_metadata(&source_path) else {
                continue;
            };
            if is_symlink_or_reparse_point(&file_meta) || !file_meta.is_file() {
                continue;
            }
            let Ok(canonical_source) = fs::canonicalize(&source_path) else {
                continue;
            };
            if !canonical_source.starts_with(&canonical_subdir) {
                continue;
            }
            if supported_image_extension(&source_path).is_none() {
                continue;
            }

            let filename = file_entry.file_name().to_string_lossy().to_string();
            let legacy_file_path = format!("{chat_id}/{filename}");
            let source_path_str = source_path.to_string_lossy().to_string();

            let already_tracked = existing_legacy_by_chat
                .get(chat_id)
                .is_some_and(|set| set.contains(&legacy_file_path))
                || existing_paths_by_chat
                    .get(chat_id)
                    .is_some_and(|set| set.contains(&source_path_str));
            if already_tracked {
                continue;
            }

            let target_name = safe_filename(&format!("{chat_id}-{filename}"));
            let target = unique_file_path(&gallery_dir.join(target_name))?;
            assert_inside_dir(&gallery_dir, &target)?;
            fs::copy(&source_path, &target)?;

            let stored_filename = target
                .file_name()
                .map(|value| value.to_string_lossy().to_string())
                .unwrap_or_else(|| filename.clone());
            let record = json!({
                "chatId": chat_id,
                "filePath": target.to_string_lossy().to_string(),
                "filename": stored_filename,
                "url": file_path_asset_url(&target),
                "legacyFilePath": legacy_file_path,
                "prompt": Value::Null,
                "provider": Value::Null,
                "model": Value::Null,
                "width": Value::Null,
                "height": Value::Null,
            });
            if let Err(error) = storage.create("gallery", record) {
                let _ = fs::remove_file(&target);
                return Err(error);
            }

            existing_legacy_by_chat
                .entry(chat_id.to_string())
                .or_default()
                .insert(format!("{chat_id}/{filename}"));
            existing_paths_by_chat
                .entry(chat_id.to_string())
                .or_default()
                .insert(source_path_str);

            if let Err(error) = fs::remove_file(&source_path) {
                log::warn!(
                    "Failed to remove legacy chat gallery file '{}': {error}",
                    source_path.display()
                );
            }
        }

        let _ = fs::remove_dir(&subdir);
    }

    storage.flush()?;
    Ok(())
}
