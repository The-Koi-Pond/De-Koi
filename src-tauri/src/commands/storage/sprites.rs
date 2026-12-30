use super::connection_secrets;
use super::images;
use super::media_uploads::{
    decode_image_payload, extension_for_image_mime, extension_from_filename, file_path_asset_url,
};
use super::prompt_overrides;
use super::shared::{required_string, string_array_from_value};
use super::{write_managed_file_atomically, AppError, AppResult, AppState};
use base64::{engine::general_purpose, Engine as _};
use image::{DynamicImage, GenericImageView, ImageFormat, ImageReader, Limits, Rgba, RgbaImage};
use marinara_core::{new_id, now_iso, now_millis};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashSet, VecDeque};
use std::env;
use std::fs;
use std::io::Cursor;
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant, UNIX_EPOCH};

const SPRITE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "avif", "svg"];
const CLEANUP_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp"];

const MAX_SPRITE_IMAGE_DIMENSION: u32 = 8192;
const MAX_SPRITE_IMAGE_PIXELS: u64 = 50_000_000;
const MAX_SPRITE_IMAGE_ALLOC_BYTES: u64 = 256 * 1024 * 1024;

const SPRITE_CLEANUP_RESTORE_POINTS_DIR: &str = ".cleanup-restore-points";
const SPRITE_CLEANUP_RESTORE_POINT_LIMIT: usize = 5;

const PROMPT_KEY_PORTRAIT_SINGLE: &str = "sprite.portraitSingle";
const PROMPT_KEY_EXPRESSION_SHEET: &str = "sprite.expressionSheet";
const PROMPT_KEY_FULL_BODY_SINGLE: &str = "sprite.fullBodySingle";
const PROMPT_KEY_FULL_BODY_SHEET: &str = "sprite.fullBodySheet";
const PROMPT_KEY_FULL_BODY_EXPRESSION_SHEET: &str = "sprite.fullBodyExpressionSheet";

const SPRITE_GENERATION_DEFAULT_TIMEOUT_MS: u64 = 300_000;
const BACKGROUNDREMOVER_DEFAULT_TIMEOUT_MS: u64 = 600_000;
const BACKGROUNDREMOVER_POLL_INTERVAL: Duration = Duration::from_millis(50);

const MAX_CAPTURE_LOG_BYTES: usize = 16 * 1024;
const SOLID_WHITE_STUDIO_BG_PHRASE: &str = "solid white studio background";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum SpriteOwnerKind {
    Character,
    Persona,
}

impl SpriteOwnerKind {
    fn from_request(value: Option<&str>) -> AppResult<Self> {
        match value.map(str::trim) {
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

    fn invalid_id_message(self) -> &'static str {
        match self {
            Self::Character => "Invalid character id",
            Self::Persona => "Invalid persona id",
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum CleanupEngineChoice {
    Auto,
    BackgroundRemover,
    Builtin,
}

impl CleanupEngineChoice {
    fn from_request(raw: Option<&str>) -> AppResult<Self> {
        match raw.map(str::trim).filter(|v| !v.is_empty()) {
            None | Some("auto") => Ok(Self::Auto),
            Some("backgroundremover") => Ok(Self::BackgroundRemover),
            Some("builtin") => Ok(Self::Builtin),
            _ => Err(AppError::invalid_input("Invalid sprite cleanup engine")),
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::BackgroundRemover => "backgroundremover",
            Self::Builtin => "builtin",
        }
    }
}

#[derive(Clone, Debug)]
struct BackgroundRemoverRuntime {
    command: PathBuf,
    args_prefix: Vec<String>,
    source: &'static str,
}

#[derive(Clone, Debug)]
struct BackgroundRemoverStatus {
    runtime: Option<BackgroundRemoverRuntime>,
    runtime_dir: PathBuf,
    reason: Option<String>,
}

impl BackgroundRemoverStatus {
    fn background_remover_json(&self) -> Value {
        let installed = self.runtime.is_some();
        let command = self
            .runtime
            .as_ref()
            .map(|rt| Value::String(rt.command.to_string_lossy().to_string()))
            .unwrap_or(Value::Null);
        let source = self
            .runtime
            .as_ref()
            .map(|rt| Value::String(rt.source.to_string()))
            .unwrap_or(Value::Null);
        json!({
            "engine": "backgroundremover",
            "installed": installed,
            "command": command,
            "source": source,
            "runtimeDir": self.runtime_dir.to_string_lossy(),
            "reason": self.reason,
        })
    }

    fn cleanup_engine_json(&self) -> Value {
        if let Some(rt) = &self.runtime {
            json!({
                "engine": "backgroundremover",
                "installed": true,
                "command": rt.command.to_string_lossy(),
                "source": rt.source,
                "runtimeDir": self.runtime_dir.to_string_lossy(),
                "reason": Value::Null,
            })
        } else {
            json!({
                "engine": "builtin",
                "installed": true,
                "command": Value::Null,
                "source": "builtin",
                "runtimeDir": self.runtime_dir.to_string_lossy(),
                "reason": Value::Null,
            })
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RestorePointEntry {
    expression: String,
    original_filename: String,
    cleaned_filename: String,
    #[serde(default)]
    cleaned_sha256: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RestorePointManifest {
    id: String,
    created_at: String,
    entries: Vec<RestorePointEntry>,
}

#[derive(Clone, Debug)]
struct SpritePlan {
    cols: usize,
    rows: usize,
    sprite_type: String,
    full_body_expression_mode: bool,
    single_portrait: bool,
    generate_individually: bool,
    expressions: Vec<String>,
    sheet_width: u64,
    sheet_height: u64,
    cell_width: u64,
    cell_height: u64,
    model: String,
}

#[derive(Clone, Debug)]
struct CompiledSpriteItem {
    id: String,
    title: String,
    prompt: String,
    negative_prompt: Option<String>,
    width: u64,
    height: u64,
}

#[derive(Clone, Copy, Debug)]
struct SpriteGenerationDeadline {
    deadline: Instant,
    total_timeout_ms: u64,
}

impl SpriteGenerationDeadline {
    fn start(multiplier: usize) -> Self {
        let base_ms = sprite_generation_timeout_ms();
        let total_timeout_ms = base_ms.saturating_mul(multiplier.max(1) as u64);
        Self {
            deadline: Instant::now() + Duration::from_millis(total_timeout_ms),
            total_timeout_ms,
        }
    }

    fn remaining(&self) -> AppResult<Duration> {
        let now = Instant::now();
        if now >= self.deadline {
            return Err(self.timeout_error());
        }
        Ok(self.deadline.saturating_duration_since(now))
    }

    fn timeout_error(&self) -> AppError {
        AppError::new(
            "sprite_generation_timeout",
            format!(
                "Sprite generation timed out after {} ms",
                self.total_timeout_ms
            ),
        )
    }
}

struct TempDirGuard {
    path: PathBuf,
}

impl TempDirGuard {
    fn new(prefix: &str) -> AppResult<Self> {
        let path = env::temp_dir().join(format!("{prefix}-{}-{}", now_millis(), new_id()));
        fs::create_dir_all(&path)?;
        Ok(Self { path })
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

// ============================================================================
// Public (crate) API
// ============================================================================

pub(crate) fn sprite_capabilities(state: &AppState) -> AppResult<Value> {
    let status = resolve_background_remover_status(state);
    Ok(json!({
        "imageProcessingAvailable": true,
        "spriteGenerationAvailable": true,
        "backgroundRemovalAvailable": true,
        "reason": Value::Null,
        "cleanupEngine": status.cleanup_engine_json(),
        "backgroundRemover": status.background_remover_json(),
    }))
}

pub(crate) fn sprite_cleanup_status(state: &AppState) -> AppResult<Value> {
    let status = resolve_background_remover_status(state);
    let cleanup_engine = status.cleanup_engine_json();
    let background_remover = status.background_remover_json();
    Ok(json!({
        "available": true,
        "engine": cleanup_engine.get("engine").cloned().unwrap_or_else(|| json!("builtin")),
        "installed": cleanup_engine.get("installed").cloned().unwrap_or(Value::Bool(true)),
        "source": cleanup_engine.get("source").cloned().unwrap_or_else(|| json!("builtin")),
        "reason": cleanup_engine.get("reason").cloned().unwrap_or(Value::Null),
        "cleanupEngine": cleanup_engine,
        "backgroundRemover": background_remover,
    }))
}

pub(crate) async fn generate_sprite_sheet_preview(
    state: &AppState,
    body: Value,
) -> AppResult<Value> {
    let (connection, appearance, plan) = prepare_sprite_generation(state, &body)?;
    let _ = connection;
    let items = compile_sprite_items(state, &body, &appearance, &plan);
    Ok(json!({
        "items": items.into_iter().map(|item| {
            json!({
                "id": item.id,
                "kind": "sprite",
                "title": item.title,
                "prompt": item.prompt,
                "negativePrompt": item.negative_prompt,
                "width": item.width,
                "height": item.height,
            })
        }).collect::<Vec<_>>()
    }))
}

pub(crate) async fn generate_sprite_sheet(state: &AppState, body: Value) -> AppResult<Value> {
    let (connection, appearance, plan) = prepare_sprite_generation(state, &body)?;
    let items = compile_sprite_items(state, &body, &appearance, &plan);

    let no_background = body
        .get("noBackground")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let cleanup_strength = parse_cleanup_strength(&body);
    let cleanup_engine =
        CleanupEngineChoice::from_request(body.get("engine").and_then(Value::as_str))?;
    let base_options = images::image_generation_options(&body);
    let is_gpt_image_2 = is_gpt_image_2_model(&plan.model);

    if plan.generate_individually {
        let deadline = SpriteGenerationDeadline::start(plan.expressions.len().max(1));
        let mut cells = Vec::new();
        let mut failed_expressions = Vec::new();

        for (expression, item) in plan.expressions.iter().zip(items.iter()) {
            let remaining = deadline.remaining()?;
            let mut options = base_options.clone();
            options.negative_prompt = item.negative_prompt.clone();
            if is_gpt_image_2 {
                options.transparent_background = false;
            }
            let generated = tokio::time::timeout(
                remaining,
                images::generate_image_with_options(
                    &connection,
                    &item.prompt,
                    item.width,
                    item.height,
                    options,
                ),
            )
            .await;

            let (raw_base64, _mime) = match generated {
                Err(_) => return Err(deadline.timeout_error()),
                Ok(Err(error)) => {
                    failed_expressions.push(json!({
                        "expression": expression,
                        "error": error.message,
                    }));
                    continue;
                }
                Ok(Ok(result)) => result,
            };

            let final_base64 = if no_background {
                let bytes = decode_raw_or_data_url_image(&raw_base64)?;
                let remaining = deadline.remaining()?;
                let (cleaned, _) = run_cleanup_with_deadline(
                    state,
                    &bytes,
                    cleanup_strength,
                    cleanup_engine,
                    Some(remaining),
                )?;
                general_purpose::STANDARD.encode(cleaned)
            } else {
                raw_base64
            };

            cells.push(json!({
                "expression": expression,
                "base64": final_base64,
            }));
        }

        if cells.is_empty() {
            return Err(AppError::new(
                "sprite_generation_failed",
                "All expression generations failed",
            ));
        }

        return Ok(json!({
            "sheetBase64": "",
            "cells": cells,
            "failedExpressions": failed_expressions,
        }));
    }

    let deadline = SpriteGenerationDeadline::start(1);
    let item = items
        .first()
        .ok_or_else(|| AppError::invalid_input("At least one expression is required"))?;
    let mut options = base_options;
    options.negative_prompt = item.negative_prompt.clone();
    if is_gpt_image_2 {
        options.transparent_background = false;
    }

    let remaining = deadline.remaining()?;
    let (raw_sheet_base64, _mime) = match tokio::time::timeout(
        remaining,
        images::generate_image_with_options(
            &connection,
            &item.prompt,
            item.width,
            item.height,
            options,
        ),
    )
    .await
    {
        Err(_) => return Err(deadline.timeout_error()),
        Ok(result) => result?,
    };

    let mut sheet_bytes = decode_raw_or_data_url_image(&raw_sheet_base64)?;
    if no_background {
        let remaining = deadline.remaining()?;
        let (cleaned, _) = run_cleanup_with_deadline(
            state,
            &sheet_bytes,
            cleanup_strength,
            cleanup_engine,
            Some(remaining),
        )?;
        sheet_bytes = cleaned;
    }

    let sheet_image = decode_sprite_image(&sheet_bytes)?;
    let sheet_png_bytes = if no_background {
        sheet_bytes
    } else {
        encode_dynamic_image_png(&sheet_image)?
    };
    let sheet_base64 = general_purpose::STANDARD.encode(&sheet_png_bytes);

    let cells = slice_sheet_cells(&sheet_image, plan.cols, plan.rows, &plan.expressions)?;

    Ok(json!({
        "sheetBase64": sheet_base64,
        "cells": cells,
    }))
}

pub(crate) fn cleanup_generated_sprites(state: &AppState, body: Value) -> AppResult<Value> {
    let raw_cells = body
        .get("cells")
        .and_then(Value::as_array)
        .filter(|items| !items.is_empty())
        .ok_or_else(|| AppError::invalid_input("At least one sprite cell is required"))?;
    let cleanup_strength = parse_cleanup_strength(&body);
    let requested_engine =
        CleanupEngineChoice::from_request(body.get("engine").and_then(Value::as_str))?;

    let mut cleaned_cells = Vec::with_capacity(raw_cells.len());
    let mut external_cleanup_processed = 0usize;
    let mut background_remover_processed = 0usize;
    let mut builtin_processed = 0usize;

    for cell in raw_cells {
        let expression = cell
            .get("expression")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| AppError::invalid_input("Sprite cell expression is required"))?;
        let raw_base64 = cell
            .get("base64")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| AppError::invalid_input("Sprite cell image data is required"))?;
        let (_mime, bytes) = decode_image_payload(raw_base64, "base64")?;
        let (cleaned_bytes, used_external) =
            run_cleanup_with_deadline(state, &bytes, cleanup_strength, requested_engine, None)?;
        if used_external {
            external_cleanup_processed += 1;
            background_remover_processed += 1;
        } else {
            builtin_processed += 1;
        }
        cleaned_cells.push(json!({
            "expression": expression,
            "base64": general_purpose::STANDARD.encode(cleaned_bytes),
        }));
    }

    Ok(json!({
        "cells": cleaned_cells,
        "engine": requested_engine.as_str(),
        "externalCleanupProcessed": external_cleanup_processed,
        "backgroundRemoverProcessed": background_remover_processed,
        "builtinProcessed": builtin_processed,
    }))
}

pub(crate) fn list_sprites(
    state: &AppState,
    character_id: &str,
    owner_type: Option<&str>,
) -> AppResult<Value> {
    let owner_kind = SpriteOwnerKind::from_request(owner_type)?;
    let dir = resolve_owner_sprite_dir(state, owner_kind, character_id)?;
    fs::create_dir_all(&dir)?;
    Ok(Value::Array(list_sprite_items(
        &dir,
        character_id,
        owner_kind,
    )?))
}

struct StagedRestorePoint {
    id: String,
    dir: PathBuf,
    originals: Vec<(String, String)>,
}

pub(crate) fn upload_sprite(
    state: &AppState,
    character_id: &str,
    body: Value,
    owner_type: Option<&str>,
) -> AppResult<Value> {
    let owner_kind = SpriteOwnerKind::from_request(owner_type)?;
    let dir = resolve_owner_sprite_dir(state, owner_kind, character_id)?;
    fs::create_dir_all(&dir)?;

    let raw_expression = required_string(&body, "expression")?.trim();
    let normalized_expression = normalize_expression(raw_expression);
    if normalized_expression.is_empty() {
        return Err(AppError::invalid_input("expression is required"));
    }

    let image = required_string(&body, "image")?;
    let (mime, bytes) = decode_image_payload(image, "image")?;
    let ext = resolve_upload_extension(&mime, body.get("filename").and_then(Value::as_str));
    let target_filename = format!("{normalized_expression}.{ext}");
    let target_path = dir.join(&target_filename);

    let keep_restore_point = body
        .get("keepRestorePoint")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let replaced_files = find_matching_sprite_files(&dir, raw_expression, &normalized_expression)?;
    let mut staged_restore_point: Option<StagedRestorePoint> = None;

    if keep_restore_point && !replaced_files.is_empty() {
        let restore_point_id = format!("{}-{}", now_millis(), new_id());
        let restore_dir = dir
            .join(SPRITE_CLEANUP_RESTORE_POINTS_DIR)
            .join(&restore_point_id);
        fs::create_dir_all(&restore_dir)?;
        let mut staged_originals = Vec::new();
        for old_path in &replaced_files {
            let Some(original_filename) = old_path.file_name().and_then(|v| v.to_str()) else {
                continue;
            };
            let stem = old_path
                .file_stem()
                .and_then(|v| v.to_str())
                .unwrap_or(normalized_expression.as_str())
                .to_string();
            if let Err(error) = fs::copy(old_path, restore_dir.join(original_filename)) {
                let _ = fs::remove_dir_all(&restore_dir);
                return Err(error.into());
            }
            staged_originals.push((stem, original_filename.to_string()));
        }
        staged_restore_point = Some(StagedRestorePoint {
            id: restore_point_id,
            dir: restore_dir,
            originals: staged_originals,
        });
    }

    if let Err(error) = write_managed_file_atomically(&target_path, &bytes) {
        if let Some(staged) = staged_restore_point {
            let _ = fs::remove_dir_all(&staged.dir);
        }
        return Err(error);
    }

    for old_path in &replaced_files {
        if same_file::is_same_file(old_path, &target_path).unwrap_or(false) {
            continue;
        }
        if let Err(error) = fs::remove_file(old_path) {
            if error.kind() != std::io::ErrorKind::NotFound {
                return Err(AppError::new(
                    "sprite_old_file_not_removed",
                    format!(
                        "Saved new sprite, but could not remove replaced file {}: {error}",
                        old_path.display()
                    ),
                ));
            }
        }
    }

    let mut sprite_item = build_sprite_item(&target_path, character_id, owner_kind)?;

    if let Some(staged) = staged_restore_point {
        let restore_point_id = staged.id;
        let restore_dir = staged.dir;
        let staged_originals = staged.originals;
        let cleaned_sha256 = sha256_hex(&bytes);
        let manifest = RestorePointManifest {
            id: restore_point_id.clone(),
            created_at: now_iso(),
            entries: staged_originals
                .into_iter()
                .map(|(expression, original_filename)| RestorePointEntry {
                    expression,
                    original_filename,
                    cleaned_filename: target_filename.clone(),
                    cleaned_sha256: Some(cleaned_sha256.clone()),
                })
                .collect(),
        };
        let manifest_bytes = serde_json::to_vec_pretty(&manifest)
            .map_err(|error| AppError::new("sprite_manifest_error", error.to_string()))?;
        write_managed_file_atomically(&restore_dir.join("manifest.json"), &manifest_bytes)?;
        prune_restore_points(&dir, Some(&restore_point_id))?;
        if let Some(object) = sprite_item.as_object_mut() {
            object.insert(
                "restorePointId".to_string(),
                Value::String(restore_point_id),
            );
        }
    }

    Ok(sprite_item)
}

struct PreparedBatchUpload {
    raw_expression: String,
    normalized_expression: String,
    target_path: PathBuf,
    bytes: Vec<u8>,
}

struct BatchRollbackEntry {
    path: PathBuf,
    previous_bytes: Option<Vec<u8>>,
}

pub(crate) fn upload_sprites(
    state: &AppState,
    character_id: &str,
    body: Value,
    owner_type: Option<&str>,
) -> AppResult<Value> {
    upload_sprites_inner(
        state,
        character_id,
        body,
        owner_type,
        write_managed_file_atomically,
    )
}

fn upload_sprites_inner<W>(
    state: &AppState,
    character_id: &str,
    body: Value,
    owner_type: Option<&str>,
    mut writer: W,
) -> AppResult<Value>
where
    W: FnMut(&Path, &[u8]) -> AppResult<()>,
{
    let owner_kind = SpriteOwnerKind::from_request(owner_type)?;
    let dir = resolve_owner_sprite_dir(state, owner_kind, character_id)?;
    fs::create_dir_all(&dir)?;

    let raw_items = body
        .get("sprites")
        .and_then(Value::as_array)
        .filter(|items| !items.is_empty())
        .ok_or_else(|| AppError::invalid_input("At least one sprite is required"))?;

    let mut prepared = Vec::with_capacity(raw_items.len());
    let mut failed = Vec::new();

    for item in raw_items {
        let raw_expression = item
            .get("expression")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        let filename_hint = item
            .get("filename")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|v| !v.is_empty());

        let normalized_expression = normalize_expression(raw_expression);
        if raw_expression.is_empty() || normalized_expression.is_empty() {
            let mut failure = Map::new();
            failure.insert(
                "expression".to_string(),
                Value::String(raw_expression.to_string()),
            );
            if let Some(filename) = filename_hint {
                failure.insert("filename".to_string(), Value::String(filename.to_string()));
            }
            failure.insert(
                "error".to_string(),
                Value::String("expression is required".to_string()),
            );
            failed.push(Value::Object(failure));
            continue;
        }

        let Some(image) = item
            .get("image")
            .and_then(Value::as_str)
            .filter(|v| !v.trim().is_empty())
        else {
            let mut failure = Map::new();
            failure.insert(
                "expression".to_string(),
                Value::String(raw_expression.to_string()),
            );
            if let Some(filename) = filename_hint {
                failure.insert("filename".to_string(), Value::String(filename.to_string()));
            }
            failure.insert(
                "error".to_string(),
                Value::String("image is required".to_string()),
            );
            failed.push(Value::Object(failure));
            continue;
        };

        let (mime, bytes) = match decode_image_payload(image, "image") {
            Ok(decoded) => decoded,
            Err(error) => {
                let mut failure = Map::new();
                failure.insert(
                    "expression".to_string(),
                    Value::String(raw_expression.to_string()),
                );
                if let Some(filename) = filename_hint {
                    failure.insert("filename".to_string(), Value::String(filename.to_string()));
                }
                failure.insert("error".to_string(), Value::String(error.message));
                failed.push(Value::Object(failure));
                continue;
            }
        };

        let ext = resolve_upload_extension(&mime, filename_hint);
        let target_path = dir.join(format!("{normalized_expression}.{ext}"));
        prepared.push(PreparedBatchUpload {
            raw_expression: raw_expression.to_string(),
            normalized_expression,
            target_path,
            bytes,
        });
    }

    if !failed.is_empty() {
        return Ok(json!({
            "imported": 0,
            "failed": failed,
            "sprites": list_sprite_items(&dir, character_id, owner_kind)?,
        }));
    }

    let mut rollback_entries: Vec<BatchRollbackEntry> = Vec::new();
    let mut written_paths: Vec<PathBuf> = Vec::new();

    for upload in &prepared {
        let already_recorded = rollback_entries
            .iter()
            .any(|entry| same_path_or_file(&entry.path, &upload.target_path));
        if !already_recorded {
            let previous_bytes = if upload.target_path.is_file() {
                Some(fs::read(&upload.target_path)?)
            } else {
                None
            };
            rollback_entries.push(BatchRollbackEntry {
                path: upload.target_path.clone(),
                previous_bytes,
            });
        }

        if let Err(write_error) = writer(&upload.target_path, &upload.bytes) {
            let mut rollback_errors = Vec::new();
            for entry in rollback_entries.iter().rev() {
                let rollback_result = match &entry.previous_bytes {
                    Some(previous) => write_managed_file_atomically(&entry.path, previous),
                    None => match fs::remove_file(&entry.path) {
                        Ok(()) => Ok(()),
                        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
                        Err(err) => Err(AppError::from(err)),
                    },
                };
                if let Err(err) = rollback_result {
                    rollback_errors.push(format!("{}: {}", entry.path.display(), err.message));
                }
            }
            if !rollback_errors.is_empty() {
                return Err(AppError::with_details(
                    "sprite_batch_rollback_failed",
                    "Sprite batch upload failed and rollback encountered errors",
                    json!({
                        "writeError": write_error.message,
                        "rollbackErrors": rollback_errors,
                    }),
                ));
            }
            return Err(AppError::with_details(
                "sprite_batch_write_failed",
                format!("Sprite batch upload failed: {}", write_error.message),
                json!({ "writeError": write_error.message }),
            ));
        }
        written_paths.push(upload.target_path.clone());
    }

    for upload in &prepared {
        let candidates = find_matching_sprite_files(
            &dir,
            &upload.raw_expression,
            &upload.normalized_expression,
        )?;
        for old_path in candidates {
            if written_paths
                .iter()
                .any(|kept| same_path_or_file(&old_path, kept))
            {
                continue;
            }
            if let Err(error) = fs::remove_file(&old_path) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    log::warn!(
                        "could not remove replaced sprite file {}: {error}",
                        old_path.display()
                    );
                }
            }
        }
    }

    Ok(json!({
        "imported": prepared.len(),
        "failed": [],
        "sprites": list_sprite_items(&dir, character_id, owner_kind)?,
    }))
}

pub(crate) fn clean_saved_sprites(
    state: &AppState,
    character_id: &str,
    body: Value,
    owner_type: Option<&str>,
) -> AppResult<Value> {
    let owner_kind = SpriteOwnerKind::from_request(owner_type)?;
    let dir = resolve_owner_sprite_dir(state, owner_kind, character_id)?;
    if !dir.is_dir() {
        return Err(AppError::not_found("No sprites found"));
    }

    let all_files = list_sprite_file_paths(&dir)?;
    if all_files.is_empty() {
        return Err(AppError::not_found("No sprites found"));
    }

    let expressions_supplied = body.get("expressions").is_some();
    let requested_expressions = string_array_from_value(body.get("expressions"))
        .into_iter()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .collect::<Vec<_>>();
    if expressions_supplied && requested_expressions.is_empty() {
        return Err(AppError::not_found("No matching sprites found"));
    }

    let targets: Vec<PathBuf> = if requested_expressions.is_empty() {
        all_files
    } else {
        let requested_lower: HashSet<String> = requested_expressions
            .iter()
            .map(|value| value.to_ascii_lowercase())
            .collect();
        let requested_normalized: HashSet<String> = requested_expressions
            .iter()
            .map(|value| normalize_expression(value))
            .collect();
        all_files
            .into_iter()
            .filter(|path| {
                let stem = path
                    .file_stem()
                    .and_then(|v| v.to_str())
                    .unwrap_or_default();
                requested_lower.contains(&stem.to_ascii_lowercase())
                    || requested_normalized.contains(&normalize_expression(stem))
            })
            .collect()
    };

    if targets.is_empty() {
        return Err(AppError::not_found("No matching sprites found"));
    }

    let cleanup_strength = parse_cleanup_strength(&body);
    let requested_engine =
        CleanupEngineChoice::from_request(body.get("engine").and_then(Value::as_str))?;

    let mut cleanable_targets = Vec::new();
    let mut unsupported_errors: Vec<(String, String)> = Vec::new();

    for path in targets {
        let stem = path
            .file_stem()
            .and_then(|v| v.to_str())
            .unwrap_or_default()
            .to_string();
        let ext = path
            .extension()
            .and_then(|v| v.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        if let Err(error) = validate_cleanup_extension(&ext) {
            unsupported_errors.push((stem, error.message));
        } else {
            cleanable_targets.push(path);
        }
    }

    if cleanable_targets.is_empty() {
        let message = unsupported_errors
            .first()
            .map(|(_, msg)| msg.clone())
            .unwrap_or_else(|| {
                "Only PNG, JPEG, and WEBP sprites can be background-cleaned".to_string()
            });
        return Err(AppError::invalid_input(message));
    }

    let restore_point_id = format!("{}-{}", now_millis(), new_id());
    let restore_dir = dir
        .join(SPRITE_CLEANUP_RESTORE_POINTS_DIR)
        .join(&restore_point_id);
    fs::create_dir_all(&restore_dir)?;

    let mut processed = 0usize;
    let mut external_cleanup_processed = 0usize;
    let mut background_remover_processed = 0usize;
    let mut builtin_processed = 0usize;
    let mut failed: Vec<Value> = unsupported_errors
        .into_iter()
        .map(|(expression, error)| json!({ "expression": expression, "error": error }))
        .collect();
    let mut manifest_entries = Vec::new();

    for original_path in cleanable_targets {
        let Some(original_filename) = original_path
            .file_name()
            .and_then(|v| v.to_str())
            .map(str::to_string)
        else {
            continue;
        };
        let expression = original_path
            .file_stem()
            .and_then(|v| v.to_str())
            .unwrap_or(&original_filename)
            .to_string();

        let original_bytes = match fs::read(&original_path) {
            Ok(bytes) => bytes,
            Err(error) => {
                failed.push(json!({ "expression": expression, "error": error.to_string() }));
                continue;
            }
        };

        let (cleaned_bytes, used_external) = match run_cleanup_with_deadline(
            state,
            &original_bytes,
            cleanup_strength,
            requested_engine,
            None,
        ) {
            Ok(result) => result,
            Err(error) => {
                failed.push(json!({ "expression": expression, "error": error.message }));
                continue;
            }
        };

        if let Err(error) = fs::copy(&original_path, restore_dir.join(&original_filename)) {
            failed.push(json!({ "expression": expression, "error": error.to_string() }));
            continue;
        }

        let cleaned_filename = format!("{expression}.png");
        let target_path = dir.join(&cleaned_filename);
        if let Err(error) = write_managed_file_atomically(&target_path, &cleaned_bytes) {
            let _ = fs::remove_file(restore_dir.join(&original_filename));
            failed.push(json!({ "expression": expression, "error": error.message }));
            continue;
        }

        if !same_path_or_file(&original_path, &target_path) {
            if let Err(error) = fs::remove_file(&original_path) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    log::warn!(
                        "could not remove replaced pre-cleanup sprite {}: {error}",
                        original_path.display()
                    );
                }
            }
        }

        let cleaned_sha256 = sha256_hex(&cleaned_bytes);
        manifest_entries.push(RestorePointEntry {
            expression,
            original_filename,
            cleaned_filename,
            cleaned_sha256: Some(cleaned_sha256),
        });
        processed += 1;
        if used_external {
            external_cleanup_processed += 1;
            background_remover_processed += 1;
        } else {
            builtin_processed += 1;
        }
    }

    let final_restore_point_id = if processed > 0 {
        let manifest = RestorePointManifest {
            id: restore_point_id.clone(),
            created_at: now_iso(),
            entries: manifest_entries,
        };
        let manifest_bytes = serde_json::to_vec_pretty(&manifest)
            .map_err(|error| AppError::new("sprite_manifest_error", error.to_string()))?;
        write_managed_file_atomically(&restore_dir.join("manifest.json"), &manifest_bytes)?;
        prune_restore_points(&dir, Some(&restore_point_id))?;
        Some(restore_point_id)
    } else {
        let _ = fs::remove_dir_all(&restore_dir);
        None
    };

    let sprites = list_sprite_items(&dir, character_id, owner_kind)?;
    let mut response = json!({
        "processed": processed,
        "failed": failed,
        "restorePointId": final_restore_point_id,
        "engine": requested_engine.as_str(),
        "externalCleanupProcessed": external_cleanup_processed,
        "backgroundRemoverProcessed": background_remover_processed,
        "builtinProcessed": builtin_processed,
        "sprites": sprites,
    });
    if processed == 0 {
        if let Some(first_error) = response
            .get("failed")
            .and_then(Value::as_array)
            .and_then(|items| items.first())
            .and_then(|item| item.get("error"))
            .and_then(Value::as_str)
            .map(str::to_string)
        {
            if let Some(object) = response.as_object_mut() {
                object.insert("error".to_string(), Value::String(first_error));
            }
        }
    }
    Ok(response)
}

pub(crate) fn restore_sprite_cleanup_point(
    state: &AppState,
    character_id: &str,
    body: Value,
    owner_type: Option<&str>,
) -> AppResult<Value> {
    let owner_kind = SpriteOwnerKind::from_request(owner_type)?;
    let dir = resolve_owner_sprite_dir(state, owner_kind, character_id)?;

    let restore_point_id = required_string(&body, "restorePointId")?.trim();
    if restore_point_id.is_empty()
        || !restore_point_id
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-')
    {
        return Err(AppError::invalid_input("Invalid restorePointId"));
    }

    let restore_dir = dir
        .join(SPRITE_CLEANUP_RESTORE_POINTS_DIR)
        .join(restore_point_id);
    let manifest_path = restore_dir.join("manifest.json");
    if !manifest_path.is_file() {
        return Err(AppError::not_found(
            "Sprite cleanup restore point was not found",
        ));
    }

    let manifest_raw = fs::read_to_string(&manifest_path)?;
    let manifest: RestorePointManifest = serde_json::from_str(&manifest_raw).map_err(|error| {
        AppError::new(
            "sprite_manifest_error",
            format!("Invalid restore point manifest: {error}"),
        )
    })?;

    let overwrite_changed = body
        .get("overwriteChanged")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    if !overwrite_changed {
        let mut changed_since = Vec::new();
        let mut seen_changed = HashSet::new();
        for entry in &manifest.entries {
            let Some(expected_hash) = entry
                .cleaned_sha256
                .as_deref()
                .map(str::trim)
                .filter(|v| !v.is_empty())
            else {
                continue;
            };
            if !is_safe_single_filename(&entry.cleaned_filename) {
                continue;
            }
            let current_path = dir.join(&entry.cleaned_filename);
            let changed = match fs::read(&current_path) {
                Ok(current_bytes) => sha256_hex(&current_bytes) != expected_hash,
                Err(_) => true,
            };
            if changed && seen_changed.insert(entry.expression.clone()) {
                changed_since.push(entry.expression.clone());
            }
        }

        if !changed_since.is_empty() {
            return Ok(json!({
                "restored": 0,
                "failed": [],
                "changedSince": changed_since,
                "sprites": list_sprite_items(&dir, character_id, owner_kind)?,
            }));
        }
    }

    let mut restored = 0usize;
    let mut failed = Vec::new();

    for entry in &manifest.entries {
        if !is_safe_single_filename(&entry.original_filename)
            || !is_safe_single_filename(&entry.cleaned_filename)
        {
            failed.push(json!({
                "expression": entry.expression,
                "error": "Unsafe filename in restore point manifest",
            }));
            continue;
        }

        let backup_path = restore_dir.join(&entry.original_filename);
        let backup_bytes = match fs::read(&backup_path) {
            Ok(bytes) => bytes,
            Err(error) => {
                failed.push(json!({
                    "expression": entry.expression,
                    "error": format!("Backup file could not be read: {error}"),
                }));
                continue;
            }
        };

        let original_target = dir.join(&entry.original_filename);
        if let Err(error) = write_managed_file_atomically(&original_target, &backup_bytes) {
            failed.push(json!({
                "expression": entry.expression,
                "error": error.message,
            }));
            continue;
        }

        if entry.cleaned_filename != entry.original_filename {
            let cleaned_path = dir.join(&entry.cleaned_filename);
            if cleaned_path.exists() && !same_path_or_file(&cleaned_path, &original_target) {
                if let Err(error) = fs::remove_file(&cleaned_path) {
                    if error.kind() != std::io::ErrorKind::NotFound {
                        failed.push(json!({
                            "expression": entry.expression,
                            "error": format!("Restored original, but could not remove cleaned file: {error}"),
                        }));
                        continue;
                    }
                }
            }
        }

        restored += 1;
    }

    if restored > 0 && failed.is_empty() {
        let _ = fs::remove_dir_all(&restore_dir);
    }

    if restored == 0 && !failed.is_empty() {
        return Err(AppError::with_details(
            "sprite_restore_failed",
            "Failed to restore sprites from cleanup restore point",
            json!({ "failed": failed }),
        ));
    }

    Ok(json!({
        "restored": restored,
        "failed": failed,
        "changedSince": [],
        "sprites": list_sprite_items(&dir, character_id, owner_kind)?,
    }))
}

pub(crate) fn delete_sprite(
    state: &AppState,
    character_id: &str,
    expression: &str,
    owner_type: Option<&str>,
) -> AppResult<Value> {
    let owner_kind = SpriteOwnerKind::from_request(owner_type)?;
    let dir = resolve_owner_sprite_dir(state, owner_kind, character_id)?;

    let raw_trimmed = expression.trim();
    if raw_trimmed.is_empty() {
        return Err(AppError::invalid_input("expression is required"));
    }
    let normalized = normalize_expression(raw_trimmed);

    let mut deleted = false;
    if dir.is_dir() {
        let files = list_sprite_file_paths(&dir)?;
        let exact_matches: Vec<PathBuf> = files
            .iter()
            .filter(|path| path.file_stem().and_then(|v| v.to_str()) == Some(raw_trimmed))
            .cloned()
            .collect();

        let to_delete = if !exact_matches.is_empty() {
            exact_matches
        } else {
            files
                .into_iter()
                .filter(|path| {
                    let stem = path
                        .file_stem()
                        .and_then(|v| v.to_str())
                        .unwrap_or_default();
                    normalize_expression(stem) == normalized
                })
                .collect()
        };

        for path in to_delete {
            match fs::remove_file(&path) {
                Ok(()) => deleted = true,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.into()),
            }
        }
    }

    if !deleted && owner_kind == SpriteOwnerKind::Character {
        let mut filters = Map::new();
        filters.insert(
            "characterId".to_string(),
            Value::String(character_id.to_string()),
        );
        if let Ok(records) = state.storage.list_where("sprites", &filters) {
            for record in records {
                let record_expr = record
                    .get("expression")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .unwrap_or_default();
                let matches_record =
                    record_expr == raw_trimmed || normalize_expression(record_expr) == normalized;
                if matches_record {
                    if let Some(id) = record.get("id").and_then(Value::as_str) {
                        if state.storage.delete("sprites", id)? {
                            deleted = true;
                        }
                    }
                }
            }
        }
    }

    Ok(json!({ "deleted": deleted }))
}

pub(crate) fn remove_owned_sprite_dir(
    state: &AppState,
    owner_kind: SpriteOwnerKind,
    owner_id: &str,
) {
    if !is_safe_single_path_segment(owner_id) {
        return;
    }
    if owner_kind == SpriteOwnerKind::Character && owner_id.eq_ignore_ascii_case("personas") {
        return;
    }

    let sprites_root = state.data_dir.join("sprites");
    let target = match owner_kind {
        SpriteOwnerKind::Character => sprites_root.join(owner_id),
        SpriteOwnerKind::Persona => sprites_root.join("personas").join(owner_id),
    };

    let Ok(meta) = fs::symlink_metadata(&target) else {
        return;
    };
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return;
    }

    let Ok(canonical_root) = fs::canonicalize(&sprites_root) else {
        return;
    };
    let Ok(canonical_target) = fs::canonicalize(&target) else {
        return;
    };
    if !canonical_target.starts_with(&canonical_root) || canonical_target == canonical_root {
        return;
    }
    if owner_kind == SpriteOwnerKind::Persona {
        if let Ok(canonical_personas_root) = fs::canonicalize(sprites_root.join("personas")) {
            if !canonical_target.starts_with(&canonical_personas_root)
                || canonical_target == canonical_personas_root
            {
                return;
            }
        }
    }

    if let Err(error) = fs::remove_dir_all(&canonical_target) {
        log::warn!(
            "could not remove owned sprite directory {}: {error}",
            canonical_target.display()
        );
    }
}

// ============================================================================
// Owner Directory Resolution & Persona Legacy Migration
// ============================================================================

fn is_safe_single_path_segment(value: &str) -> bool {
    if value.is_empty()
        || value == "."
        || value == ".."
        || value.contains('/')
        || value.contains('\\')
        || value.contains(':')
        || value.contains('\0')
        || value != value.trim()
    {
        return false;
    }
    let mut components = Path::new(value).components();
    matches!(
        (components.next(), components.next()),
        (Some(Component::Normal(_)), None)
    )
}

fn is_safe_single_filename(value: &str) -> bool {
    is_safe_single_path_segment(value)
}

fn resolve_owner_sprite_dir(
    state: &AppState,
    owner_kind: SpriteOwnerKind,
    owner_id: &str,
) -> AppResult<PathBuf> {
    if !is_safe_single_path_segment(owner_id) {
        return Err(AppError::invalid_input(owner_kind.invalid_id_message()));
    }

    let sprites_root = state.data_dir.join("sprites");
    match owner_kind {
        SpriteOwnerKind::Character => {
            if owner_id.eq_ignore_ascii_case("personas") {
                return Err(AppError::invalid_input("Invalid character id"));
            }
            Ok(sprites_root.join(owner_id))
        }
        SpriteOwnerKind::Persona => {
            let personas_root = sprites_root.join("personas");
            let persona_dir = personas_root.join(owner_id);
            migrate_legacy_persona_sprite_dir(state, &sprites_root, &persona_dir, owner_id);
            Ok(persona_dir)
        }
    }
}

fn migrate_legacy_persona_sprite_dir(
    state: &AppState,
    sprites_root: &Path,
    persona_dir: &Path,
    persona_id: &str,
) {
    if persona_id.eq_ignore_ascii_case("personas") {
        return;
    }
    let legacy_dir = sprites_root.join(persona_id);
    let Ok(legacy_meta) = fs::symlink_metadata(&legacy_dir) else {
        return;
    };
    if legacy_meta.file_type().is_symlink() || !legacy_meta.is_dir() {
        return;
    }

    // Do not migrate if a character record shares the same id.
    if state
        .storage
        .get("characters", persona_id)
        .ok()
        .flatten()
        .is_some()
    {
        return;
    }

    let Some(personas_root) = persona_dir.parent() else {
        return;
    };
    if fs::create_dir_all(personas_root).is_err() {
        return;
    }

    if !persona_dir.exists() {
        if fs::rename(&legacy_dir, persona_dir).is_ok() {
            return;
        }
        if fs::create_dir_all(persona_dir).is_err() {
            return;
        }
    } else {
        let Ok(target_meta) = fs::symlink_metadata(persona_dir) else {
            return;
        };
        if target_meta.file_type().is_symlink() || !target_meta.is_dir() {
            return;
        }
    }

    let Ok(legacy_entries) = fs::read_dir(&legacy_dir) else {
        return;
    };
    let legacy_paths: Vec<PathBuf> = legacy_entries
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .collect();

    let Ok(target_entries) = fs::read_dir(persona_dir) else {
        return;
    };
    let target_names: HashSet<String> = target_entries
        .filter_map(|entry| {
            entry
                .ok()
                .and_then(|e| e.file_name().to_str().map(|s| s.to_ascii_lowercase()))
        })
        .collect();

    // Abort merge if any entry collides (case-insensitive) with an existing entry.
    for path in &legacy_paths {
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            return;
        };
        if target_names.contains(&name.to_ascii_lowercase()) {
            return;
        }
    }

    let mut moved_all = true;
    for path in legacy_paths {
        let Some(name) = path.file_name() else {
            moved_all = false;
            continue;
        };
        let dest = persona_dir.join(name);
        if fs::rename(&path, &dest).is_err() {
            if path.is_file() {
                if fs::copy(&path, &dest).is_ok() {
                    let _ = fs::remove_file(&path);
                } else {
                    moved_all = false;
                }
            } else {
                moved_all = false;
            }
        }
    }

    if moved_all {
        let _ = fs::remove_dir(&legacy_dir);
    }
}

// ============================================================================
// Sprite File Helpers & Restore Points
// ============================================================================

fn normalize_expression(value: &str) -> String {
    value
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|ch| {
            if ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '_' || ch == '-' {
                ch
            } else {
                '_'
            }
        })
        .collect()
}

fn resolve_upload_extension(mime: &str, filename_hint: Option<&str>) -> &'static str {
    let candidate = extension_for_image_mime(mime)
        .or_else(|| filename_hint.and_then(extension_from_filename))
        .unwrap_or("png");
    if SPRITE_EXTENSIONS.contains(&candidate) {
        candidate
    } else {
        "png"
    }
}

fn validate_cleanup_extension(ext: &str) -> AppResult<()> {
    let lower = ext.to_ascii_lowercase();
    if CLEANUP_EXTENSIONS.contains(&lower.as_str()) {
        return Ok(());
    }
    if lower == "avif" {
        return Err(AppError::invalid_input(
            "AVIF sprites cannot be background-cleaned yet. Convert the sprite to PNG, JPEG, or WEBP first.",
        ));
    }
    Err(AppError::invalid_input(
        "Only PNG, JPEG, and WEBP sprites can be background-cleaned",
    ))
}

fn is_sprite_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|v| v.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .is_some_and(|ext| SPRITE_EXTENSIONS.contains(&ext.as_str()))
}

fn list_sprite_file_paths(dir: &Path) -> AppResult<Vec<PathBuf>> {
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut paths = Vec::new();
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.file_type().is_symlink() || !meta.is_file() {
            continue;
        }
        if is_sprite_extension(&path) {
            paths.push(path);
        }
    }
    Ok(paths)
}

fn find_matching_sprite_files(
    dir: &Path,
    raw_expression: &str,
    normalized_expression: &str,
) -> AppResult<Vec<PathBuf>> {
    let raw_trimmed = raw_expression.trim();
    let mut matched = Vec::new();
    for path in list_sprite_file_paths(dir)? {
        let stem = path
            .file_stem()
            .and_then(|v| v.to_str())
            .unwrap_or_default();
        if stem == raw_trimmed
            || stem.eq_ignore_ascii_case(raw_trimmed)
            || stem == normalized_expression
            || normalize_expression(stem) == normalized_expression
        {
            matched.push(path);
        }
    }
    Ok(matched)
}

fn build_sprite_item(path: &Path, owner_id: &str, owner_kind: SpriteOwnerKind) -> AppResult<Value> {
    let filename = path
        .file_name()
        .and_then(|v| v.to_str())
        .ok_or_else(|| AppError::invalid_input("Sprite path is missing a filename"))?
        .to_string();
    let expression = path
        .file_stem()
        .and_then(|v| v.to_str())
        .unwrap_or(&filename)
        .to_string();
    let metadata = fs::metadata(path)?;
    let size = metadata.len();
    let cache_key = metadata
        .modified()
        .ok()
        .and_then(|mtime| mtime.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis().min(u64::MAX as u128) as u64)
        .unwrap_or(size);
    let url = format!("{}?v={cache_key}", file_path_asset_url(path));

    Ok(json!({
        "expression": expression,
        "filename": filename,
        "absolutePath": path.to_string_lossy(),
        "ownerId": owner_id,
        "ownerType": owner_kind.as_str(),
        "size": size,
        "cacheKey": cache_key,
        "url": url,
    }))
}

fn list_sprite_items(
    dir: &Path,
    owner_id: &str,
    owner_kind: SpriteOwnerKind,
) -> AppResult<Vec<Value>> {
    let mut items = Vec::new();
    for path in list_sprite_file_paths(dir)? {
        items.push(build_sprite_item(&path, owner_id, owner_kind)?);
    }
    items.sort_by(|a, b| {
        let a_expr = a.get("expression").and_then(Value::as_str).unwrap_or("");
        let b_expr = b.get("expression").and_then(Value::as_str).unwrap_or("");
        a_expr.cmp(b_expr)
    });
    Ok(items)
}

fn same_path_or_file(a: &Path, b: &Path) -> bool {
    a == b || same_file::is_same_file(a, b).unwrap_or(false)
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

fn restore_point_sort_key(path: &Path) -> (u128, u128, String) {
    let name = path
        .file_name()
        .and_then(|v| v.to_str())
        .unwrap_or_default()
        .to_string();
    let parsed_millis = name
        .split('-')
        .next()
        .and_then(|prefix| prefix.parse::<u128>().ok())
        .unwrap_or(0);
    let mtime_millis = fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0);
    (parsed_millis, mtime_millis, name)
}

fn prune_restore_points(dir: &Path, keep_id: Option<&str>) -> AppResult<()> {
    let root = dir.join(SPRITE_CLEANUP_RESTORE_POINTS_DIR);
    if !root.is_dir() {
        return Ok(());
    }
    let mut dirs = Vec::new();
    for entry in fs::read_dir(&root)? {
        let path = entry?.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.file_type().is_symlink() || !meta.is_dir() {
            continue;
        }
        dirs.push(path);
    }

    if dirs.len() <= SPRITE_CLEANUP_RESTORE_POINT_LIMIT {
        return Ok(());
    }

    dirs.sort_by_key(|p| std::cmp::Reverse(restore_point_sort_key(p)));

    let mut kept = HashSet::new();
    if let Some(keep) = keep_id {
        kept.insert(keep.to_string());
    }
    for path in &dirs {
        if kept.len() >= SPRITE_CLEANUP_RESTORE_POINT_LIMIT {
            break;
        }
        if let Some(name) = path.file_name().and_then(|v| v.to_str()) {
            kept.insert(name.to_string());
        }
    }

    for path in dirs {
        let name = path
            .file_name()
            .and_then(|v| v.to_str())
            .unwrap_or_default();
        if !kept.contains(name) {
            let _ = fs::remove_dir_all(&path);
        }
    }
    Ok(())
}

// ============================================================================
// Sprite Generation Planning & Prompt Compilation
// ============================================================================

fn sprite_generation_timeout_ms() -> u64 {
    parse_timeout_env("SPRITE_GENERATION_TIMEOUT_MS")
        .or_else(|| parse_timeout_env("IMAGE_GEN_TIMEOUT_MS"))
        .unwrap_or(SPRITE_GENERATION_DEFAULT_TIMEOUT_MS)
}

fn backgroundremover_timeout_ms() -> u64 {
    parse_timeout_env("BACKGROUNDREMOVER_TIMEOUT_MS")
        .unwrap_or(BACKGROUNDREMOVER_DEFAULT_TIMEOUT_MS)
}

fn parse_timeout_env(name: &str) -> Option<u64> {
    env::var(name)
        .ok()
        .and_then(|raw| raw.trim().parse::<u64>().ok())
        .filter(|value| *value > 0)
}

fn is_gpt_image_2_model(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    lower == "gpt-image-2" || lower.starts_with("gpt-image-2-")
}

fn prepare_sprite_generation(
    state: &AppState,
    body: &Value,
) -> AppResult<(Value, String, SpritePlan)> {
    let connection_id = required_string(body, "connectionId")?;
    let connection = connection_secrets::connection_for_runtime(state, connection_id)
        .ok()
        .filter(|conn| conn.get("provider").and_then(Value::as_str) == Some("image_generation"))
        .ok_or_else(|| {
            AppError::not_found("Image generation connection not found or could not be decrypted")
        })?;

    let appearance = required_string(body, "appearance")?.trim().to_string();
    let mut expressions = string_array_from_value(body.get("expressions"))
        .into_iter()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .collect::<Vec<_>>();
    if expressions.is_empty() {
        return Err(AppError::invalid_input(
            "At least one expression is required",
        ));
    }

    let cols = body
        .get("cols")
        .and_then(Value::as_u64)
        .unwrap_or(2)
        .clamp(1, 6) as usize;
    let rows = body
        .get("rows")
        .and_then(Value::as_u64)
        .unwrap_or(3)
        .clamp(1, 6) as usize;
    let sprite_type = match body
        .get("spriteType")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some("full-body") => "full-body".to_string(),
        _ => "expressions".to_string(),
    };
    let full_body_expression_mode = sprite_type == "full-body"
        && body
            .get("fullBodyExpressionMode")
            .and_then(Value::as_bool)
            .unwrap_or(false);

    expressions.truncate(cols * rows);
    let single_portrait = cols == 1 && rows == 1 && expressions.len() == 1;

    let provider = images::image_generation_source(&connection);
    let model = images::image_generation_model(&connection, &provider).unwrap_or_default();
    let is_gpt_image = images::is_openai_gpt_image_model(&model);
    let is_gpt_image_2 = is_gpt_image_2_model(&model);

    let generate_individually =
        sprite_type != "full-body" && !single_portrait && is_gpt_image && !is_gpt_image_2;

    let base_cell_width = 512u64;
    let base_cell_height = if sprite_type == "full-body" {
        768u64
    } else {
        512u64
    };
    let raw_sheet_width = base_cell_width * cols as u64;
    let raw_sheet_height = base_cell_height * rows as u64;

    let (sheet_width, sheet_height, cell_width, cell_height) =
        if is_gpt_image && (sprite_type == "full-body" || !is_gpt_image_2) {
            let ratio = raw_sheet_width as f64 / raw_sheet_height.max(1) as f64;
            let (sw, sh) = if ratio > 1.12 {
                (1536u64, 1024u64)
            } else if ratio < 0.88 {
                (1024u64, 1536u64)
            } else {
                (1024u64, 1024u64)
            };
            (sw, sh, sw / cols as u64, sh / rows as u64)
        } else {
            (
                raw_sheet_width,
                raw_sheet_height,
                base_cell_width,
                base_cell_height,
            )
        };

    let plan = SpritePlan {
        cols,
        rows,
        sprite_type,
        full_body_expression_mode,
        single_portrait,
        generate_individually,
        expressions,
        sheet_width,
        sheet_height,
        cell_width,
        cell_height,
        model,
    };

    Ok((connection, appearance, plan))
}

fn compile_sprite_items(
    state: &AppState,
    body: &Value,
    appearance: &str,
    plan: &SpritePlan,
) -> Vec<CompiledSpriteItem> {
    let native_transparent_png = body
        .get("nativeTransparentPng")
        .or_else(|| body.get("transparentBackground"))
        .or_else(|| body.get("transparent_background"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let base_negative = body
        .get("negativePrompt")
        .or_else(|| body.get("negative_prompt"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let is_gpt_image_2 = is_gpt_image_2_model(&plan.model);

    if plan.generate_individually {
        return plan
            .expressions
            .iter()
            .map(|expression| {
                let id = format!("sprite-{}", normalize_expression(expression));
                let default_prompt = format!(
                    "single character portrait sprite, one character only, head and shoulders portrait, centered in frame, no cropping, {SOLID_WHITE_STUDIO_BG_PHRASE}, {appearance}, facial expression: {expression}, anime/game sprite style, consistent character design, no grid, no panel borders, no text, no labels, no watermark"
                );
                let mut ctx = Map::new();
                ctx.insert("defaultPrompt".to_string(), json!(default_prompt));
                ctx.insert("appearance".to_string(), json!(appearance));
                ctx.insert("expression".to_string(), json!(expression));
                ctx.insert("spriteType".to_string(), json!(plan.sprite_type));

                let mut prompt = prompt_overrides::resolve_registered_prompt_override(
                    state,
                    PROMPT_KEY_PORTRAIT_SINGLE,
                    &ctx,
                    default_prompt,
                );
                if native_transparent_png {
                    prompt = apply_native_transparent_png_prompt(&prompt, is_gpt_image_2);
                }

                let (final_prompt, final_negative) =
                    apply_review_override(body, &id, prompt, base_negative.clone());

                CompiledSpriteItem {
                    id,
                    title: format!("Sprite: {expression}"),
                    prompt: final_prompt,
                    negative_prompt: final_negative,
                    width: 1024,
                    height: 1024,
                }
            })
            .collect();
    }

    if plan.single_portrait {
        let expression = plan
            .expressions
            .first()
            .map(String::as_str)
            .unwrap_or("neutral");
        let id = format!("sprite-{}", normalize_expression(expression));
        let is_full_body = plan.sprite_type == "full-body";
        let (key, default_prompt) = if is_full_body {
            (
                PROMPT_KEY_FULL_BODY_SINGLE,
                format!(
                    "single full-body character sprite, one character only, entire body visible from head to toe, centered in frame, no cropping, {SOLID_WHITE_STUDIO_BG_PHRASE}, {appearance}, pose/action: {expression}, anime/game sprite style, consistent character design, no grid, no panel borders, no text, no labels, no watermark"
                ),
            )
        } else {
            (
                PROMPT_KEY_PORTRAIT_SINGLE,
                format!(
                    "single character portrait sprite, one character only, head and shoulders portrait, centered in frame, no cropping, {SOLID_WHITE_STUDIO_BG_PHRASE}, {appearance}, facial expression: {expression}, anime/game sprite style, consistent character design, no grid, no panel borders, no text, no labels, no watermark"
                ),
            )
        };

        let mut ctx = Map::new();
        ctx.insert("defaultPrompt".to_string(), json!(default_prompt));
        ctx.insert("appearance".to_string(), json!(appearance));
        ctx.insert("expression".to_string(), json!(expression));
        ctx.insert("spriteType".to_string(), json!(plan.sprite_type));
        if is_full_body {
            ctx.insert("pose".to_string(), json!(expression));
        }

        let mut prompt =
            prompt_overrides::resolve_registered_prompt_override(state, key, &ctx, default_prompt);
        if native_transparent_png {
            prompt = apply_native_transparent_png_prompt(&prompt, is_gpt_image_2);
        }

        let (final_prompt, final_negative) =
            apply_review_override(body, &id, prompt, base_negative);

        return vec![CompiledSpriteItem {
            id,
            title: format!("Sprite: {expression}"),
            prompt: final_prompt,
            negative_prompt: final_negative,
            width: plan.sheet_width,
            height: plan.sheet_height,
        }];
    }

    // Sheet generation
    let id = "sprite-sheet".to_string();
    let expressions_csv = plan.expressions.join(", ");
    let total_cells = plan.cols * plan.rows;
    let count = plan.expressions.len();

    let (key, default_prompt, title) = if plan.sprite_type == "full-body" {
        if plan.full_body_expression_mode {
            (
                PROMPT_KEY_FULL_BODY_EXPRESSION_SHEET,
                format!(
                    "full-body character expression sprite sheet source image, designed to be sliced into cells, target output canvas is {}x{} pixels, with each cell exactly {}x{} pixels, strict {} columns by {} rows grid, same character in every cell, first {count} cells must match these facial expressions while keeping the same relaxed standing idle pose: {expressions_csv}, {appearance}, {SOLID_WHITE_STUDIO_BG_PHRASE}, no text, no labels, no watermark",
                    plan.sheet_width,
                    plan.sheet_height,
                    plan.cell_width,
                    plan.cell_height,
                    plan.cols,
                    plan.rows,
                ),
                "Full-Body Sprite Sheet".to_string(),
            )
        } else {
            (
                PROMPT_KEY_FULL_BODY_SHEET,
                format!(
                    "full-body character pose sprite sheet source image, designed to be sliced into cells, target output canvas is {}x{} pixels, with each cell exactly {}x{} pixels, strict {} columns by {} rows grid, same character in every cell, first {count} cells must match these poses: {expressions_csv}, {appearance}, {SOLID_WHITE_STUDIO_BG_PHRASE}, no text, no labels, no watermark",
                    plan.sheet_width,
                    plan.sheet_height,
                    plan.cell_width,
                    plan.cell_height,
                    plan.cols,
                    plan.rows,
                ),
                "Full-Body Sprite Sheet".to_string(),
            )
        }
    } else {
        (
            PROMPT_KEY_EXPRESSION_SHEET,
            format!(
                "character expression sprite sheet source image, designed to be sliced into cells, EXACTLY {total_cells} total portrait cells and every cell must be filled, strict {} columns by {} rows grid, same character in every cell, expressions left-to-right top-to-bottom: {expressions_csv}, {appearance}, {SOLID_WHITE_STUDIO_BG_PHRASE}, no text, no labels, no watermark",
                plan.cols,
                plan.rows,
            ),
            "Expression Sprite Sheet".to_string(),
        )
    };

    let mut ctx = Map::new();
    ctx.insert("defaultPrompt".to_string(), json!(default_prompt));
    ctx.insert("appearance".to_string(), json!(appearance));
    ctx.insert("expressions".to_string(), json!(expressions_csv));
    ctx.insert("cols".to_string(), json!(plan.cols));
    ctx.insert("rows".to_string(), json!(plan.rows));
    ctx.insert("sheetWidth".to_string(), json!(plan.sheet_width));
    ctx.insert("sheetHeight".to_string(), json!(plan.sheet_height));
    ctx.insert("cellWidth".to_string(), json!(plan.cell_width));
    ctx.insert("cellHeight".to_string(), json!(plan.cell_height));
    if key == PROMPT_KEY_EXPRESSION_SHEET {
        ctx.insert("expressionList".to_string(), json!(expressions_csv));
        ctx.insert("expressionCount".to_string(), json!(count));
    } else if key == PROMPT_KEY_FULL_BODY_SHEET {
        ctx.insert("poseList".to_string(), json!(expressions_csv));
        ctx.insert("poseCount".to_string(), json!(count));
        ctx.insert("cellCount".to_string(), json!(total_cells));
    }

    let mut prompt =
        prompt_overrides::resolve_registered_prompt_override(state, key, &ctx, default_prompt);
    if native_transparent_png {
        prompt = apply_native_transparent_png_prompt(&prompt, is_gpt_image_2);
    }

    let (reviewed_prompt, reviewed_negative) =
        apply_review_override(body, &id, prompt, base_negative);

    let final_prompt = enforce_sheet_layout_prompt(&reviewed_prompt, plan);
    let final_negative = Some(enforce_sheet_negative_prompt(
        reviewed_negative.as_deref(),
        plan,
    ));

    vec![CompiledSpriteItem {
        id,
        title,
        prompt: final_prompt,
        negative_prompt: final_negative,
        width: plan.sheet_width,
        height: plan.sheet_height,
    }]
}

fn apply_native_transparent_png_prompt(prompt: &str, is_gpt_image_2: bool) -> String {
    let replacement = if is_gpt_image_2 {
        "flat #ffffff solid white background (keep background flat #ffffff for clean cutout)"
    } else {
        "transparent background, true alpha transparency, no backdrop"
    };

    if let Some(pos) = prompt
        .to_ascii_lowercase()
        .find(SOLID_WHITE_STUDIO_BG_PHRASE)
    {
        let mut out = String::with_capacity(prompt.len() + replacement.len());
        out.push_str(&prompt[..pos]);
        out.push_str(replacement);
        out.push_str(&prompt[pos + SOLID_WHITE_STUDIO_BG_PHRASE.len()..]);
        out
    } else if prompt.trim().is_empty() {
        replacement.to_string()
    } else {
        format!("{}, {replacement}", prompt.trim_end_matches([',', ' ']))
    }
}

fn apply_review_override(
    body: &Value,
    id: &str,
    default_prompt: String,
    default_negative: Option<String>,
) -> (String, Option<String>) {
    let Some(review) = images::image_prompt_override(body, id) else {
        return (default_prompt, default_negative);
    };
    let negative = if review.has_negative_prompt {
        review.negative_prompt
    } else {
        default_negative
    };
    (review.prompt, negative)
}

fn enforce_sheet_layout_prompt(prompt: &str, plan: &SpritePlan) -> String {
    let lower = prompt.to_ascii_lowercase();
    let grid_phrase = format!("strict {} columns by {} rows grid", plan.cols, plan.rows);
    let alt_grid = format!("{}x{}", plan.cols, plan.rows);
    if lower.contains(&grid_phrase) || (lower.contains(&alt_grid) && lower.contains("grid")) {
        return prompt.to_string();
    }
    let total_cells = plan.cols * plan.rows;
    let layout_clause = format!(
        "{grid_phrase}, EXACTLY {total_cells} equal cells ({}x{} canvas, {}x{} per cell), expressions left-to-right top-to-bottom: {}",
        plan.sheet_width,
        plan.sheet_height,
        plan.cell_width,
        plan.cell_height,
        plan.expressions.join(", "),
    );
    if prompt.trim().is_empty() {
        layout_clause
    } else {
        format!("{}. {layout_clause}", prompt.trim_end_matches(['.', ' ']))
    }
}

fn mandatory_sheet_negative_terms(plan: &SpritePlan) -> Vec<&'static str> {
    let mut terms = vec![
        "text",
        "labels",
        "numbers",
        "captions",
        "watermark",
        "blank cells",
        "missing cells",
        "extra cells",
        "extra rows",
        "extra columns",
        "merged cells",
        "uneven grid",
        "diagonal layout",
        "duplicate expressions",
        "cropped face",
    ];
    if plan.sprite_type == "full-body" {
        terms.extend([
            "cropped body",
            "cut off feet",
            "missing feet",
            "single poster composition",
        ]);
    }
    if plan.full_body_expression_mode {
        terms.extend([
            "action pose",
            "walking pose",
            "running pose",
            "combat pose",
            "different body poses",
        ]);
    }
    terms
}

fn enforce_sheet_negative_prompt(existing: Option<&str>, plan: &SpritePlan) -> String {
    let mut parts: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    if let Some(raw) = existing {
        for fragment in raw.split(',') {
            let trimmed = fragment.trim();
            if trimmed.is_empty() {
                continue;
            }
            if seen.insert(trimmed.to_ascii_lowercase()) {
                parts.push(trimmed.to_string());
            }
        }
    }

    for term in mandatory_sheet_negative_terms(plan) {
        if seen.insert(term.to_ascii_lowercase()) {
            parts.push(term.to_string());
        }
    }

    parts.join(", ")
}

// ============================================================================
// Image Decode Guards & Slicing
// ============================================================================

fn decode_raw_or_data_url_image(value: &str) -> AppResult<Vec<u8>> {
    let (_, bytes) = decode_image_payload(value, "image")?;
    Ok(bytes)
}

fn decode_sprite_image(bytes: &[u8]) -> AppResult<DynamicImage> {
    if bytes.is_empty() {
        return Err(AppError::new("invalid_image", "Sprite image data is empty"));
    }

    let dim_reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|error| {
            AppError::new(
                "invalid_image",
                format!("Could not read sprite image header: {error}"),
            )
        })?;
    let (width, height) = dim_reader.into_dimensions().map_err(|error| {
        AppError::new(
            "invalid_image",
            format!("Could not inspect sprite image dimensions: {error}"),
        )
    })?;

    if width == 0 || height == 0 {
        return Err(AppError::new(
            "invalid_image",
            "Sprite image dimensions must be non-zero",
        ));
    }
    if width > MAX_SPRITE_IMAGE_DIMENSION || height > MAX_SPRITE_IMAGE_DIMENSION {
        return Err(AppError::new(
            "sprite_image_too_large",
            format!(
                "Sprite image dimensions {width}x{height} exceed the {MAX_SPRITE_IMAGE_DIMENSION}px limit"
            ),
        ));
    }
    let total_pixels = (width as u64).saturating_mul(height as u64);
    if total_pixels > MAX_SPRITE_IMAGE_PIXELS {
        return Err(AppError::new(
            "sprite_image_too_large",
            format!(
                "Sprite image pixel count {total_pixels} exceeds the {MAX_SPRITE_IMAGE_PIXELS} pixel limit"
            ),
        ));
    }

    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SPRITE_IMAGE_DIMENSION);
    limits.max_image_height = Some(MAX_SPRITE_IMAGE_DIMENSION);
    limits.max_alloc = Some(MAX_SPRITE_IMAGE_ALLOC_BYTES);

    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|error| {
            AppError::new(
                "invalid_image",
                format!("Could not read sprite image format: {error}"),
            )
        })?;
    reader.limits(limits);
    reader.decode().map_err(|error| {
        AppError::new(
            "invalid_image",
            format!("Could not decode sprite image: {error}"),
        )
    })
}

fn encode_dynamic_image_png(image: &DynamicImage) -> AppResult<Vec<u8>> {
    let mut cursor = Cursor::new(Vec::new());
    image
        .write_to(&mut cursor, ImageFormat::Png)
        .map_err(|error| AppError::new("sprite_encode_error", error.to_string()))?;
    Ok(cursor.into_inner())
}

fn encode_rgba_png(image: &RgbaImage) -> AppResult<Vec<u8>> {
    encode_dynamic_image_png(&DynamicImage::ImageRgba8(image.clone()))
}

fn slice_sheet_cells(
    sheet: &DynamicImage,
    cols: usize,
    rows: usize,
    expressions: &[String],
) -> AppResult<Vec<Value>> {
    let (sheet_w, sheet_h) = sheet.dimensions();
    let cols_u64 = cols.max(1) as u64;
    let rows_u64 = rows.max(1) as u64;
    let mut cells = Vec::with_capacity(expressions.len());

    for (index, expression) in expressions.iter().enumerate() {
        let row = (index / cols.max(1)) as u64;
        let col = (index % cols.max(1)) as u64;
        let x0 = ((col * sheet_w as u64) / cols_u64) as u32;
        let x1 = (((col + 1) * sheet_w as u64) / cols_u64) as u32;
        let y0 = ((row * sheet_h as u64) / rows_u64) as u32;
        let y1 = (((row + 1) * sheet_h as u64) / rows_u64) as u32;
        let crop_w = x1.saturating_sub(x0).max(1).min(sheet_w.saturating_sub(x0));
        let crop_h = y1.saturating_sub(y0).max(1).min(sheet_h.saturating_sub(y0));
        let cell = sheet.crop_imm(x0, y0, crop_w, crop_h);
        let cell_bytes = encode_dynamic_image_png(&cell)?;
        cells.push(json!({
            "expression": expression,
            "base64": general_purpose::STANDARD.encode(cell_bytes),
        }));
    }
    Ok(cells)
}

// ============================================================================
// Built-In Matte Cleanup
// ============================================================================

fn parse_cleanup_strength(body: &Value) -> u32 {
    body.get("cleanupStrength")
        .and_then(|value| {
            value
                .as_u64()
                .or_else(|| value.as_f64().map(|v| v.round().clamp(0.0, 100.0) as u64))
        })
        .unwrap_or(35)
        .min(100) as u32
}

fn pixel_luma(r: u8, g: u8, b: u8) -> f32 {
    0.299 * (r as f32) + 0.587 * (g as f32) + 0.114 * (b as f32)
}

fn pixel_spread(r: u8, g: u8, b: u8) -> u8 {
    r.max(g).max(b) - r.min(g).min(b)
}

fn matte_distance(r: u8, g: u8, b: u8, matte: (u8, u8, u8)) -> f32 {
    let dr = r as f32 - matte.0 as f32;
    let dg = g as f32 - matte.1 as f32;
    let db = b as f32 - matte.2 as f32;
    ((dr * dr + dg * dg + db * db) / 3.0).sqrt()
}

fn median_u8(mut values: Vec<u8>) -> u8 {
    if values.is_empty() {
        return 255;
    }
    values.sort_unstable();
    let mid = values.len() / 2;
    if values.len() % 2 == 1 {
        values[mid]
    } else {
        ((values[mid - 1] as u16 + values[mid] as u16) / 2) as u8
    }
}

fn estimate_border_matte(rgba: &RgbaImage, luma_floor: f32, spread_limit: f32) -> (u8, u8, u8) {
    let (w, h) = rgba.dimensions();
    let mut rs = Vec::new();
    let mut gs = Vec::new();
    let mut bs = Vec::new();

    let min_luma = luma_floor.min(175.0);
    let max_spread = spread_limit.max(36.0);

    let mut sample = |x: u32, y: u32| {
        let Rgba([r, g, b, a]) = *rgba.get_pixel(x, y);
        if a < 180 {
            return;
        }
        let luma = pixel_luma(r, g, b);
        let spread = pixel_spread(r, g, b) as f32;
        if luma >= min_luma && spread <= max_spread {
            rs.push(r);
            gs.push(g);
            bs.push(b);
        }
    };

    for x in 0..w {
        sample(x, 0);
        if h > 1 {
            sample(x, h - 1);
        }
    }
    for y in 1..h.saturating_sub(1) {
        sample(0, y);
        if w > 1 {
            sample(w - 1, y);
        }
    }

    if rs.is_empty() {
        (255, 255, 255)
    } else {
        (median_u8(rs), median_u8(gs), median_u8(bs))
    }
}

fn cleanup_image(bytes: &[u8], strength: u32) -> AppResult<Vec<u8>> {
    let decoded = decode_sprite_image(bytes)?;
    let mut rgba = decoded.to_rgba8();
    let (w, h) = rgba.dimensions();
    if w == 0 || h == 0 {
        return encode_rgba_png(&rgba);
    }

    let t = (strength.min(100) as f32) / 100.0;
    let hard_cutoff = 16.0 + 36.0 * t;
    let soft_cutoff = 32.0 + 64.0 * t;
    let luma_floor = 225.0 - 80.0 * t;
    let spread_limit = 20.0 + 48.0 * t;

    let matte = estimate_border_matte(&rgba, luma_floor, spread_limit);

    let width = w as usize;
    let height = h as usize;
    let total = width * height;
    let mut matte_mask = vec![false; total];
    let mut queue = VecDeque::new();

    let is_hard_matte = |pixel: Rgba<u8>| -> bool {
        let [r, g, b, a] = pixel.0;
        if a <= 16 {
            return true;
        }
        let luma = pixel_luma(r, g, b);
        let spread = pixel_spread(r, g, b) as f32;
        let dist = matte_distance(r, g, b, matte);
        dist <= hard_cutoff && luma >= luma_floor && spread <= spread_limit
    };

    // Pass 1: seed BFS from all four borders.
    let try_seed = |x: usize, y: usize, mask: &mut [bool], q: &mut VecDeque<(usize, usize)>| {
        let idx = y * width + x;
        if !mask[idx] && is_hard_matte(*rgba.get_pixel(x as u32, y as u32)) {
            mask[idx] = true;
            q.push_back((x, y));
        }
    };

    for x in 0..width {
        try_seed(x, 0, &mut matte_mask, &mut queue);
        if height > 1 {
            try_seed(x, height - 1, &mut matte_mask, &mut queue);
        }
    }
    for y in 1..height.saturating_sub(1) {
        try_seed(0, y, &mut matte_mask, &mut queue);
        if width > 1 {
            try_seed(width - 1, y, &mut matte_mask, &mut queue);
        }
    }

    flood_fill_matte(
        &rgba,
        width,
        height,
        &mut matte_mask,
        &mut queue,
        &is_hard_matte,
    );

    // Pass 2: detect broad interior horizontal/vertical gutters (>= 34% row/col span) and flood-fill.
    let min_row_gutter = ((width as f32) * 0.34).ceil().max(2.0) as usize;
    let min_col_gutter = ((height as f32) * 0.34).ceil().max(2.0) as usize;

    for y in 0..height {
        let mut x = 0;
        while x < width {
            let idx = y * width + x;
            if matte_mask[idx] || !is_hard_matte(*rgba.get_pixel(x as u32, y as u32)) {
                x += 1;
                continue;
            }
            let start = x;
            while x < width {
                let run_idx = y * width + x;
                if matte_mask[run_idx] || !is_hard_matte(*rgba.get_pixel(x as u32, y as u32)) {
                    break;
                }
                x += 1;
            }
            if x - start >= min_row_gutter {
                for gx in start..x {
                    let gidx = y * width + gx;
                    if !matte_mask[gidx] {
                        matte_mask[gidx] = true;
                        queue.push_back((gx, y));
                    }
                }
            }
        }
    }

    for x in 0..width {
        let mut y = 0;
        while y < height {
            let idx = y * width + x;
            if matte_mask[idx] || !is_hard_matte(*rgba.get_pixel(x as u32, y as u32)) {
                y += 1;
                continue;
            }
            let start = y;
            while y < height {
                let run_idx = y * width + x;
                if matte_mask[run_idx] || !is_hard_matte(*rgba.get_pixel(x as u32, y as u32)) {
                    break;
                }
                y += 1;
            }
            if y - start >= min_col_gutter {
                for gy in start..y {
                    let gidx = gy * width + x;
                    if !matte_mask[gidx] {
                        matte_mask[gidx] = true;
                        queue.push_back((x, gy));
                    }
                }
            }
        }
    }

    flood_fill_matte(
        &rgba,
        width,
        height,
        &mut matte_mask,
        &mut queue,
        &is_hard_matte,
    );

    // Clear matte pixels.
    for y in 0..height {
        for x in 0..width {
            if matte_mask[y * width + x] {
                rgba.put_pixel(x as u32, y as u32, Rgba([0, 0, 0, 0]));
            }
        }
    }

    // Pass 3: de-fringe and color-bleed halo pixels bordering matte toward nearest opaque foreground neighbors.
    let snapshot = rgba.clone();
    let halo_luma_floor = (luma_floor - 25.0).max(0.0);
    let halo_spread_limit = spread_limit + 20.0;

    for y in 0..height {
        for x in 0..width {
            let idx = y * width + x;
            if matte_mask[idx] {
                continue;
            }
            let Rgba([r, g, b, a]) = *snapshot.get_pixel(x as u32, y as u32);
            if a == 0 {
                continue;
            }
            if !has_matte_neighbor(x, y, width, height, &matte_mask) {
                continue;
            }

            let dist = matte_distance(r, g, b, matte);
            let luma = pixel_luma(r, g, b);
            let spread = pixel_spread(r, g, b) as f32;

            if dist <= soft_cutoff && luma >= halo_luma_floor && spread <= halo_spread_limit {
                let ramp =
                    ((dist - hard_cutoff) / (soft_cutoff - hard_cutoff).max(1.0)).clamp(0.0, 1.0);
                let new_alpha = ((a as f32) * ramp).round().clamp(0.0, 255.0) as u8;
                if new_alpha <= 8 {
                    rgba.put_pixel(x as u32, y as u32, Rgba([0, 0, 0, 0]));
                    continue;
                }
                let (nr, ng, nb) = nearest_foreground_color(
                    &snapshot,
                    &matte_mask,
                    x,
                    y,
                    width,
                    height,
                    matte,
                    soft_cutoff,
                )
                .unwrap_or((r, g, b));
                let bleed = 1.0 - ramp * 0.5;
                let out_r = blend_channel(r, nr, bleed);
                let out_g = blend_channel(g, ng, bleed);
                let out_b = blend_channel(b, nb, bleed);
                rgba.put_pixel(x as u32, y as u32, Rgba([out_r, out_g, out_b, new_alpha]));
            }
        }
    }

    encode_rgba_png(&rgba)
}

fn flood_fill_matte<F>(
    rgba: &RgbaImage,
    width: usize,
    height: usize,
    matte_mask: &mut [bool],
    queue: &mut VecDeque<(usize, usize)>,
    is_hard_matte: &F,
) where
    F: Fn(Rgba<u8>) -> bool,
{
    while let Some((x, y)) = queue.pop_front() {
        let neighbors = [
            (x.wrapping_sub(1), y, x > 0),
            (x + 1, y, x + 1 < width),
            (x, y.wrapping_sub(1), y > 0),
            (x, y + 1, y + 1 < height),
        ];
        for (nx, ny, in_bounds) in neighbors {
            if !in_bounds {
                continue;
            }
            let nidx = ny * width + nx;
            if matte_mask[nidx] {
                continue;
            }
            if is_hard_matte(*rgba.get_pixel(nx as u32, ny as u32)) {
                matte_mask[nidx] = true;
                queue.push_back((nx, ny));
            }
        }
    }
}

fn has_matte_neighbor(
    x: usize,
    y: usize,
    width: usize,
    height: usize,
    matte_mask: &[bool],
) -> bool {
    let x_min = x.saturating_sub(1);
    let x_max = (x + 1).min(width - 1);
    let y_min = y.saturating_sub(1);
    let y_max = (y + 1).min(height - 1);
    for ny in y_min..=y_max {
        for nx in x_min..=x_max {
            if (nx != x || ny != y) && matte_mask[ny * width + nx] {
                return true;
            }
        }
    }
    false
}

#[allow(clippy::too_many_arguments)]
fn nearest_foreground_color(
    rgba: &RgbaImage,
    matte_mask: &[bool],
    x: usize,
    y: usize,
    width: usize,
    height: usize,
    matte: (u8, u8, u8),
    soft_cutoff: f32,
) -> Option<(u8, u8, u8)> {
    for radius in 1..=2usize {
        let x_min = x.saturating_sub(radius);
        let x_max = (x + radius).min(width - 1);
        let y_min = y.saturating_sub(radius);
        let y_max = (y + radius).min(height - 1);
        let mut sum_r = 0u32;
        let mut sum_g = 0u32;
        let mut sum_b = 0u32;
        let mut count = 0u32;
        for ny in y_min..=y_max {
            for nx in x_min..=x_max {
                if nx == x && ny == y {
                    continue;
                }
                if matte_mask[ny * width + nx] {
                    continue;
                }
                let Rgba([r, g, b, a]) = *rgba.get_pixel(nx as u32, ny as u32);
                if a < 200 {
                    continue;
                }
                if matte_distance(r, g, b, matte) > soft_cutoff {
                    sum_r += r as u32;
                    sum_g += g as u32;
                    sum_b += b as u32;
                    count += 1;
                }
            }
        }
        if let (Some(avg_r), Some(avg_g), Some(avg_b)) = (
            sum_r.checked_div(count),
            sum_g.checked_div(count),
            sum_b.checked_div(count),
        ) {
            return Some((avg_r as u8, avg_g as u8, avg_b as u8));
        }
    }
    None
}

fn blend_channel(from: u8, to: u8, weight: f32) -> u8 {
    let w = weight.clamp(0.0, 1.0);
    ((from as f32) * (1.0 - w) + (to as f32) * w)
        .round()
        .clamp(0.0, 255.0) as u8
}

// ============================================================================
// External `backgroundremover` Runtime & Process-Tree Management
// ============================================================================

fn resolve_background_remover_status(state: &AppState) -> BackgroundRemoverStatus {
    let runtime_dir = state.data_dir.join("background-remover");
    if let Some(runtime) = resolve_background_remover_runtime(state) {
        BackgroundRemoverStatus {
            runtime: Some(runtime),
            runtime_dir,
            reason: None,
        }
    } else {
        BackgroundRemoverStatus {
            runtime: None,
            runtime_dir,
            reason: Some(
                "backgroundremover runtime was not found; using built-in matte cleanup."
                    .to_string(),
            ),
        }
    }
}

fn resolve_background_remover_runtime(state: &AppState) -> Option<BackgroundRemoverRuntime> {
    if let Some(rt) = resolve_bundled_background_remover(state) {
        return Some(rt);
    }
    if let Some(raw) = env::var("BACKGROUNDREMOVER_COMMAND")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
    {
        if let Some(path) = resolve_executable_candidate(&raw) {
            return Some(BackgroundRemoverRuntime {
                command: path,
                args_prefix: Vec::new(),
                source: "env",
            });
        }
    }
    if let Some(raw) = env::var("BACKGROUNDREMOVER_PYTHON")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
    {
        if let Some(path) = resolve_executable_candidate(&raw) {
            return Some(BackgroundRemoverRuntime {
                command: path,
                args_prefix: vec!["-m".to_string(), "backgroundremover.cmd.cli".to_string()],
                source: "env",
            });
        }
    }
    if let Some(rt) = resolve_local_venv_background_remover(&state.data_dir) {
        return Some(rt);
    }
    for name in background_remover_binary_names() {
        if let Some(path) = find_executable_in_path(name) {
            return Some(BackgroundRemoverRuntime {
                command: path,
                args_prefix: Vec::new(),
                source: "path",
            });
        }
    }
    None
}

fn background_remover_binary_names() -> &'static [&'static str] {
    #[cfg(windows)]
    {
        &[
            "backgroundremover.exe",
            "backgroundremover.cmd",
            "backgroundremover.bat",
            "backgroundremover",
        ]
    }
    #[cfg(not(windows))]
    {
        &["backgroundremover"]
    }
}

fn resolve_bundled_background_remover(state: &AppState) -> Option<BackgroundRemoverRuntime> {
    let mut roots = Vec::new();
    if let Some(resource_dir) = &state.resource_dir {
        roots.push(resource_dir.join("resources").join("background-remover"));
        roots.push(resource_dir.join("background-remover"));
    }
    roots.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("background-remover"),
    );

    let platform_arch = format!("{}-{}", env::consts::OS, env::consts::ARCH);
    let subdirs = [platform_arch.as_str(), env::consts::OS, "common", ""];

    for root in roots {
        if !root.is_dir() {
            continue;
        }
        for subdir in subdirs {
            let base = if subdir.is_empty() {
                root.clone()
            } else {
                root.join(subdir)
            };
            if !base.is_dir() {
                continue;
            }
            if let Some(command) = find_background_remover_in_dir(&base) {
                return Some(BackgroundRemoverRuntime {
                    command,
                    args_prefix: Vec::new(),
                    source: "bundled",
                });
            }
        }
    }
    None
}

fn resolve_local_venv_background_remover(data_dir: &Path) -> Option<BackgroundRemoverRuntime> {
    let venv_dir = data_dir.join("background-remover").join(".venv");
    if !venv_dir.is_dir() {
        return None;
    }
    find_background_remover_in_dir(&venv_dir).map(|command| BackgroundRemoverRuntime {
        command,
        args_prefix: Vec::new(),
        source: "local",
    })
}

fn find_background_remover_in_dir(base: &Path) -> Option<PathBuf> {
    let bin_dirs = [
        base.to_path_buf(),
        base.join("Scripts"),
        base.join("bin"),
        base.join(".venv").join("Scripts"),
        base.join(".venv").join("bin"),
    ];
    for dir in bin_dirs {
        for name in background_remover_binary_names() {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn resolve_executable_candidate(raw: &str) -> Option<PathBuf> {
    let path = PathBuf::from(raw);
    if path.is_file() {
        return Some(path);
    }
    if !raw.contains('/') && !raw.contains('\\') {
        return find_executable_in_path(raw);
    }
    None
}

fn find_executable_in_path(name: &str) -> Option<PathBuf> {
    let path_var = env::var_os("PATH")?;
    for dir in env::split_paths(&path_var) {
        let candidate = dir.join(name);
        if candidate.is_file() {
            return Some(candidate);
        }
        #[cfg(windows)]
        {
            if Path::new(name).extension().is_none() {
                for ext in ["exe", "cmd", "bat"] {
                    let with_ext = dir.join(format!("{name}.{ext}"));
                    if with_ext.is_file() {
                        return Some(with_ext);
                    }
                }
            }
        }
    }
    None
}

fn run_cleanup_with_deadline(
    state: &AppState,
    bytes: &[u8],
    strength: u32,
    engine: CleanupEngineChoice,
    deadline_remaining: Option<Duration>,
) -> AppResult<(Vec<u8>, bool)> {
    match engine {
        CleanupEngineChoice::Builtin => Ok((cleanup_image(bytes, strength)?, false)),
        CleanupEngineChoice::BackgroundRemover => {
            let runtime = resolve_background_remover_runtime(state).ok_or_else(|| {
                AppError::new(
                    "backgroundremover_unavailable",
                    "backgroundremover is not installed",
                )
            })?;
            let cleaned = run_background_remover(state, &runtime, bytes, deadline_remaining)?;
            Ok((cleaned, true))
        }
        CleanupEngineChoice::Auto => {
            if let Some(runtime) = resolve_background_remover_runtime(state) {
                match run_background_remover(state, &runtime, bytes, deadline_remaining) {
                    Ok(cleaned) => return Ok((cleaned, true)),
                    Err(error) => {
                        if error.code == "sprite_generation_timeout" {
                            return Err(error);
                        }
                        log::warn!(
                            "backgroundremover failed in auto mode ({}), falling back to built-in cleanup: {}",
                            error.code,
                            error.message
                        );
                    }
                }
            }
            Ok((cleanup_image(bytes, strength)?, false))
        }
    }
}

fn is_corrupt_model_cache_error(detail: &str) -> bool {
    let lower = detail.to_ascii_lowercase();
    let direct_markers = [
        "unpicklingerror",
        "pytorchstreamreader",
        "unexpected eof",
        "file is not a zip file",
        "badzipfile",
        "invalid load key",
        "failed finding central directory",
        "ran out of input",
        "eof reached",
        "invalid protobuf",
        "protobuf parsing failed",
    ];
    if direct_markers.iter().any(|marker| lower.contains(marker)) {
        return true;
    }
    (lower.contains("zip archive") && lower.contains("corrupt"))
        || (lower.contains("checksum") && lower.contains("mismatch"))
}

fn clear_directory_contents(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            let _ = fs::remove_dir_all(&path);
        } else {
            let _ = fs::remove_file(&path);
        }
    }
}

fn read_capped_log(path: &Path) -> String {
    let Ok(bytes) = fs::read(path) else {
        return String::new();
    };
    let slice = if bytes.len() > MAX_CAPTURE_LOG_BYTES {
        &bytes[bytes.len() - MAX_CAPTURE_LOG_BYTES..]
    } else {
        &bytes
    };
    String::from_utf8_lossy(slice).trim().to_string()
}

fn run_background_remover(
    state: &AppState,
    runtime: &BackgroundRemoverRuntime,
    input_bytes: &[u8],
    deadline_remaining: Option<Duration>,
) -> AppResult<Vec<u8>> {
    // Validate input image with decode guards before passing to external binary.
    let decoded = decode_sprite_image(input_bytes)?;
    let normalized_png = encode_dynamic_image_png(&decoded)?;

    let models_dir = state.data_dir.join("background-remover").join("models");
    fs::create_dir_all(&models_dir)?;

    let default_timeout = Duration::from_millis(backgroundremover_timeout_ms());
    let timeout = match deadline_remaining {
        Some(rem) => rem.min(default_timeout),
        None => default_timeout,
    };

    for attempt in 0..2 {
        let result = run_background_remover_once(runtime, &models_dir, &normalized_png, timeout);
        match result {
            Ok(output_bytes) => {
                // Validate external output before returning.
                let _ = decode_sprite_image(&output_bytes)?;
                return Ok(output_bytes);
            }
            Err(error) => {
                if attempt == 0
                    && error.code != "backgroundremover_timeout"
                    && is_corrupt_model_cache_error(&error.message)
                {
                    log::warn!(
                        "backgroundremover reported corrupt model cache; clearing {} and retrying once",
                        models_dir.display()
                    );
                    clear_directory_contents(&models_dir);
                    continue;
                }
                return Err(error);
            }
        }
    }

    Err(AppError::new(
        "backgroundremover_failed",
        "backgroundremover did not produce output",
    ))
}

fn run_background_remover_once(
    runtime: &BackgroundRemoverRuntime,
    models_dir: &Path,
    input_png: &[u8],
    timeout: Duration,
) -> AppResult<Vec<u8>> {
    let work_dir = TempDirGuard::new("dekoi-bgremover-work")?;
    let capture_dir = TempDirGuard::new("dekoi-bgremover-logs")?;

    let input_path = work_dir.path().join("input.png");
    let output_path = work_dir.path().join("output.png");
    fs::write(&input_path, input_png)?;

    let stdout_log = capture_dir.path().join("stdout.log");
    let stderr_log = capture_dir.path().join("stderr.log");
    let stdout_file = fs::File::create(&stdout_log)?;
    let stderr_file = fs::File::create(&stderr_log)?;

    let mut command = Command::new(&runtime.command);
    command
        .args(&runtime.args_prefix)
        .arg("-i")
        .arg(&input_path)
        .arg("-o")
        .arg(&output_path)
        .current_dir(work_dir.path())
        .stdin(Stdio::null())
        .stdout(Stdio::from(stdout_file))
        .stderr(Stdio::from(stderr_file))
        .env("U2NET_HOME", models_dir)
        .env("U2NET_PATH", models_dir)
        .env("U2NETP_PATH", models_dir);

    if env::var_os("KMP_DUPLICATE_LIB_OK").is_none() {
        command.env("KMP_DUPLICATE_LIB_OK", "TRUE");
    }

    configure_process_tree_command(&mut command);

    let child = command.spawn().map_err(|error| {
        AppError::new(
            "backgroundremover_spawn_failed",
            format!(
                "Failed to spawn backgroundremover ({}): {error}",
                runtime.command.display()
            ),
        )
    })?;

    let mut tracked = ProcessTreeChild::attach(child);
    let started = Instant::now();

    let status = loop {
        match tracked.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if started.elapsed() >= timeout {
                    tracked.terminate_tree();
                    return Err(AppError::new(
                        "backgroundremover_timeout",
                        format!(
                            "backgroundremover timed out after {} ms",
                            timeout.as_millis()
                        ),
                    ));
                }
                thread::sleep(BACKGROUNDREMOVER_POLL_INTERVAL);
            }
            Err(error) => {
                tracked.terminate_tree();
                return Err(AppError::new(
                    "backgroundremover_failed",
                    format!("Failed waiting for backgroundremover: {error}"),
                ));
            }
        }
    };

    if !status.success() {
        let stderr_text = read_capped_log(&stderr_log);
        let stdout_text = read_capped_log(&stdout_log);
        let detail = match (stderr_text.is_empty(), stdout_text.is_empty()) {
            (false, false) => format!("{stderr_text}\n{stdout_text}"),
            (false, true) => stderr_text,
            (true, false) => stdout_text,
            (true, true) => format!("exit status {status}"),
        };
        return Err(AppError::new(
            "backgroundremover_failed",
            format!("backgroundremover failed ({status}): {detail}"),
        ));
    }

    if !output_path.is_file() {
        let stderr_text = read_capped_log(&stderr_log);
        return Err(AppError::new(
            "backgroundremover_failed",
            if stderr_text.is_empty() {
                "backgroundremover exited successfully without writing an output image".to_string()
            } else {
                format!("backgroundremover exited without writing an output image: {stderr_text}")
            },
        ));
    }

    fs::read(&output_path).map_err(AppError::from)
}

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(windows)]
fn configure_process_tree_command(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(unix)]
fn configure_process_tree_command(command: &mut Command) {
    use std::os::unix::process::CommandExt;
    command.process_group(0);
}

#[cfg(not(any(windows, unix)))]
fn configure_process_tree_command(_command: &mut Command) {}

#[cfg(windows)]
mod windows_job {
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::os::windows::io::RawHandle;
    use std::ptr;

    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: u32 = 9;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x0000_2000;

    #[repr(C)]
    struct JobObjectBasicLimitInformation {
        per_process_user_time_limit: i64,
        per_job_user_time_limit: i64,
        limit_flags: u32,
        minimum_working_set_size: usize,
        maximum_working_set_size: usize,
        active_process_limit: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
    }

    #[repr(C)]
    struct IoCounters {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }

    #[repr(C)]
    struct JobObjectExtendedLimitInformation {
        basic_limit_information: JobObjectBasicLimitInformation,
        io_info: IoCounters,
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory_used: usize,
        peak_job_memory_used: usize,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(lp_job_attributes: *mut c_void, lp_name: *const u16) -> *mut c_void;
        fn SetInformationJobObject(
            h_job: *mut c_void,
            job_object_information_class: u32,
            lp_job_object_information: *const c_void,
            cb_job_object_information_length: u32,
        ) -> i32;
        fn AssignProcessToJobObject(h_job: *mut c_void, h_process: *mut c_void) -> i32;
        fn TerminateJobObject(h_job: *mut c_void, u_exit_code: u32) -> i32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
    }

    pub(super) struct WindowsJobObject {
        handle: *mut c_void,
    }

    impl WindowsJobObject {
        pub(super) fn create_and_assign(process_handle: RawHandle) -> Option<Self> {
            unsafe {
                let handle = CreateJobObjectW(ptr::null_mut(), ptr::null());
                if handle.is_null() {
                    return None;
                }
                let mut info: JobObjectExtendedLimitInformation = std::mem::zeroed();
                info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let configured = SetInformationJobObject(
                    handle,
                    JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                    (&info as *const JobObjectExtendedLimitInformation).cast::<c_void>(),
                    size_of::<JobObjectExtendedLimitInformation>() as u32,
                );
                if configured == 0 {
                    CloseHandle(handle);
                    return None;
                }
                let assigned = AssignProcessToJobObject(handle, process_handle.cast::<c_void>());
                if assigned == 0 {
                    CloseHandle(handle);
                    return None;
                }
                Some(Self { handle })
            }
        }

        pub(super) fn terminate(&self) -> bool {
            unsafe { TerminateJobObject(self.handle, 1) != 0 }
        }
    }

    impl Drop for WindowsJobObject {
        fn drop(&mut self) {
            if !self.handle.is_null() {
                unsafe {
                    CloseHandle(self.handle);
                }
                self.handle = ptr::null_mut();
            }
        }
    }
}

struct ProcessTreeChild {
    child: Child,
    finished: bool,
    #[cfg(windows)]
    job: Option<windows_job::WindowsJobObject>,
}

impl ProcessTreeChild {
    fn attach(child: Child) -> Self {
        #[cfg(windows)]
        let job = {
            use std::os::windows::io::AsRawHandle;
            windows_job::WindowsJobObject::create_and_assign(child.as_raw_handle())
        };
        Self {
            child,
            finished: false,
            #[cfg(windows)]
            job,
        }
    }

    fn try_wait(&mut self) -> std::io::Result<Option<std::process::ExitStatus>> {
        let status = self.child.try_wait()?;
        if status.is_some() {
            self.finished = true;
        }
        Ok(status)
    }

    fn terminate_tree(&mut self) {
        if self.finished {
            return;
        }
        let pid = self.child.id();

        #[cfg(windows)]
        {
            let job_terminated = self.job.as_ref().is_some_and(|job| job.terminate());
            if !job_terminated {
                use std::os::windows::process::CommandExt;
                let _ = Command::new("taskkill")
                    .args(["/F", "/T", "/PID", &pid.to_string()])
                    .creation_flags(CREATE_NO_WINDOW)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
        }

        #[cfg(unix)]
        {
            unsafe {
                let _ = libc::kill(-(pid as libc::pid_t), libc::SIGKILL);
            }
        }

        let _ = self.child.kill();
        let _ = self.child.wait();
        self.finished = true;
    }
}

impl Drop for ProcessTreeChild {
    fn drop(&mut self) {
        self.terminate_tree();
    }
}

// ============================================================================
// Unit Tests
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage_commands::shared::PROCESS_ENV_TEST_LOCK;
    use std::time::SystemTime;

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let dir = env::temp_dir().join(format!("dekoi-sprites-test-{label}-{nonce}"));
        AppState::from_data_dir(dir, Vec::new()).expect("test app state should initialize")
    }

    fn make_png_bytes(width: u32, height: u32, pixel: Rgba<u8>) -> Vec<u8> {
        let img = RgbaImage::from_pixel(width, height, pixel);
        encode_rgba_png(&img).expect("png encoding should succeed")
    }

    fn png_data_url(bytes: &[u8]) -> String {
        format!(
            "data:image/png;base64,{}",
            general_purpose::STANDARD.encode(bytes)
        )
    }

    fn insert_image_connection(state: &AppState, id: &str, model: &str) {
        state
            .storage
            .upsert_with_id(
                "connections",
                id,
                json!({
                    "id": id,
                    "name": "Test Image Gen",
                    "provider": "image_generation",
                    "imageGenerationSource": "openai",
                    "model": model,
                    "apiKey": "sk-test-key"
                }),
            )
            .expect("test connection should insert");
    }

    fn png_crc32(data: &[u8]) -> u32 {
        let mut crc: u32 = 0xFFFF_FFFF;
        for &byte in data {
            crc ^= u32::from(byte);
            for _ in 0..8 {
                let mask = (crc & 1).wrapping_neg();
                crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
            }
        }
        !crc
    }

    fn png_with_ihdr_dimensions(width: u32, height: u32) -> Vec<u8> {
        let mut png = make_png_bytes(1, 1, Rgba([255, 0, 0, 255]));
        // PNG IHDR layout: 8-byte signature, 4-byte length (13), 4-byte "IHDR" (12..16),
        // 4-byte width (16..20), 4-byte height (20..24), 5-byte flags (24..29), 4-byte CRC (29..33).
        png[16..20].copy_from_slice(&width.to_be_bytes());
        png[20..24].copy_from_slice(&height.to_be_bytes());
        let crc = png_crc32(&png[12..29]);
        png[29..33].copy_from_slice(&crc.to_be_bytes());
        png
    }

    #[test]
    fn decode_guards_reject_oversized_dimensions_and_pixel_count() {
        // Width = 9000, height = 100 (exceeds MAX_SPRITE_IMAGE_DIMENSION = 8192).
        let big_dim = png_with_ihdr_dimensions(9000, 100);
        let err = decode_sprite_image(&big_dim).expect_err("oversized dimension should fail");
        assert_eq!(err.code, "sprite_image_too_large");

        // 8000x7000 = 56,000,000 pixels (exceeds MAX_SPRITE_IMAGE_PIXELS = 50,000,000).
        let big_pixels = png_with_ihdr_dimensions(8000, 7000);
        let err = decode_sprite_image(&big_pixels).expect_err("oversized pixel count should fail");
        assert_eq!(err.code, "sprite_image_too_large");
    }

    #[test]
    fn upload_sprite_replaces_old_extension_and_creates_restore_point() {
        let state = test_state("upload-replace-restore");
        let dir = state.data_dir.join("sprites").join("char-1");
        fs::create_dir_all(&dir).expect("dir should create");

        // Seed an old JPEG sprite for "Happy Face".
        let mut jpeg_buf = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(RgbaImage::from_pixel(4, 4, Rgba([20, 40, 200, 255])))
            .to_rgb8()
            .write_to(&mut jpeg_buf, ImageFormat::Jpeg)
            .expect("jpeg should encode");
        fs::write(dir.join("happy_face.jpg"), jpeg_buf.into_inner()).expect("seed jpg");

        let new_png = make_png_bytes(4, 4, Rgba([200, 40, 20, 255]));
        let uploaded = upload_sprite(
            &state,
            "char-1",
            json!({
                "expression": "Happy Face",
                "image": png_data_url(&new_png),
                "keepRestorePoint": true,
            }),
            None,
        )
        .expect("upload should succeed");

        assert_eq!(uploaded["expression"], "happy_face");
        assert_eq!(uploaded["filename"], "happy_face.png");
        let restore_point_id = uploaded["restorePointId"]
            .as_str()
            .expect("restorePointId should be present")
            .to_string();
        assert!(
            !dir.join("happy_face.jpg").exists(),
            "old jpg should be removed"
        );
        assert!(dir.join("happy_face.png").is_file(), "new png should exist");

        // Restore should bring back happy_face.jpg and remove happy_face.png.
        let restored = restore_sprite_cleanup_point(
            &state,
            "char-1",
            json!({ "restorePointId": restore_point_id }),
            None,
        )
        .expect("restore should succeed");
        assert_eq!(restored["restored"], 1);
        assert!(dir.join("happy_face.jpg").is_file());
        assert!(!dir.join("happy_face.png").exists());
    }

    #[test]
    fn upload_sprites_prevalidates_and_rolls_back_on_write_failure() {
        let state = test_state("batch-rollback");
        let dir = state.data_dir.join("sprites").join("char-batch");
        fs::create_dir_all(&dir).expect("dir should create");

        let existing_png = make_png_bytes(2, 2, Rgba([10, 20, 30, 255]));
        fs::write(dir.join("neutral.png"), &existing_png).expect("seed neutral");

        // 1) Pre-validation failure writes nothing.
        let bad_result = upload_sprites(
            &state,
            "char-batch",
            json!({
                "sprites": [
                    { "expression": "happy", "image": png_data_url(&make_png_bytes(2, 2, Rgba([0, 255, 0, 255]))) },
                    { "expression": "broken", "image": "data:image/png;base64,bm9wZQ==" }
                ]
            }),
            None,
        )
        .expect("prevalidation failure should return structured result");
        assert_eq!(bad_result["imported"], 0);
        assert_eq!(bad_result["failed"].as_array().unwrap().len(), 1);
        assert!(
            !dir.join("happy.png").exists(),
            "nothing should be written on prevalidation failure"
        );

        // 2) Simulated failure on second file rolls back both overwritten and newly created files.
        let mut call_count = 0usize;
        let err = upload_sprites_inner(
            &state,
            "char-batch",
            json!({
                "sprites": [
                    { "expression": "neutral", "image": png_data_url(&make_png_bytes(2, 2, Rgba([255, 0, 0, 255]))) },
                    { "expression": "sad", "image": png_data_url(&make_png_bytes(2, 2, Rgba([0, 0, 255, 255]))) },
                    { "expression": "angry", "image": png_data_url(&make_png_bytes(2, 2, Rgba([255, 255, 0, 255]))) }
                ]
            }),
            None,
            |path, bytes| {
                call_count += 1;
                if call_count == 3 {
                    return Err(AppError::new("simulated_disk_full", "disk full"));
                }
                write_managed_file_atomically(path, bytes)
            },
        )
        .expect_err("batch write failure should error");

        assert_eq!(err.code, "sprite_batch_write_failed");
        assert_eq!(
            fs::read(dir.join("neutral.png")).expect("neutral should be restored"),
            existing_png
        );
        assert!(
            !dir.join("sad.png").exists(),
            "newly added sad.png should be rolled back"
        );
        assert!(!dir.join("angry.png").exists());
    }

    #[test]
    fn restore_point_sha256_overwrite_guard_and_five_point_pruning() {
        let state = test_state("restore-guard-prune");
        let char_id = "char-rp";
        let white_bg_sprite = {
            let mut img = RgbaImage::from_pixel(16, 16, Rgba([255, 255, 255, 255]));
            for y in 4..12 {
                for x in 4..12 {
                    img.put_pixel(x, y, Rgba([30, 60, 180, 255]));
                }
            }
            encode_rgba_png(&img).expect("png")
        };

        upload_sprite(
            &state,
            char_id,
            json!({ "expression": "happy", "image": png_data_url(&white_bg_sprite) }),
            None,
        )
        .expect("upload should succeed");

        // Run cleanup 7 times -> should prune restore points to 5.
        let mut last_rp_id = String::new();
        for _ in 0..7 {
            // Re-seed original before each clean so we test multiple restore points.
            let dir = state.data_dir.join("sprites").join(char_id);
            fs::write(dir.join("happy.png"), &white_bg_sprite).expect("re-seed");
            let res = clean_saved_sprites(
                &state,
                char_id,
                json!({ "engine": "builtin", "cleanupStrength": 35 }),
                None,
            )
            .expect("cleanup should succeed");
            last_rp_id = res["restorePointId"]
                .as_str()
                .expect("restorePointId")
                .to_string();
        }

        let rp_root = state
            .data_dir
            .join("sprites")
            .join(char_id)
            .join(SPRITE_CLEANUP_RESTORE_POINTS_DIR);
        let rp_count = fs::read_dir(&rp_root)
            .expect("rp dir")
            .filter_map(Result::ok)
            .filter(|e| e.path().is_dir())
            .count();
        assert_eq!(rp_count, SPRITE_CLEANUP_RESTORE_POINT_LIMIT);
        assert!(rp_root.join(&last_rp_id).is_dir());

        // Modify cleaned sprite after restore point -> SHA-256 guard must block without overwriteChanged.
        let dir = state.data_dir.join("sprites").join(char_id);
        let edited_bytes = make_png_bytes(4, 4, Rgba([10, 200, 10, 255]));
        fs::write(dir.join("happy.png"), &edited_bytes).expect("edit sprite");

        let blocked = restore_sprite_cleanup_point(
            &state,
            char_id,
            json!({ "restorePointId": last_rp_id }),
            None,
        )
        .expect("blocked restore should return changedSince");
        assert_eq!(blocked["restored"], 0);
        assert_eq!(blocked["changedSince"], json!(["happy"]));
        assert_eq!(
            fs::read(dir.join("happy.png")).expect("edited file should remain untouched"),
            edited_bytes
        );

        // With overwriteChanged: true, restore overwrites and removes restore point.
        let forced = restore_sprite_cleanup_point(
            &state,
            char_id,
            json!({ "restorePointId": last_rp_id, "overwriteChanged": true }),
            None,
        )
        .expect("forced restore should succeed");
        assert_eq!(forced["restored"], 1);
        assert_eq!(
            fs::read(dir.join("happy.png")).expect("original should be restored"),
            white_bg_sprite
        );
        assert!(!rp_root.join(&last_rp_id).exists());
    }

    #[test]
    fn persona_legacy_migration_and_remove_owned_sprite_dir() {
        let state = test_state("persona-migration");
        let png = make_png_bytes(2, 2, Rgba([90, 20, 180, 255]));

        // 1) Unambiguous persona legacy dir migrates into sprites/personas/<id>.
        let legacy_dir = state.data_dir.join("sprites").join("persona-solo");
        fs::create_dir_all(&legacy_dir).expect("create legacy");
        fs::write(legacy_dir.join("smile.png"), &png).expect("write legacy sprite");

        let listed =
            list_sprites(&state, "persona-solo", Some("persona")).expect("list persona sprites");
        assert_eq!(listed.as_array().unwrap().len(), 1);
        assert!(state
            .data_dir
            .join("sprites/personas/persona-solo/smile.png")
            .is_file());
        assert!(!legacy_dir.exists());

        // 2) Ambiguous legacy dir (same id character exists) is NOT migrated.
        state
            .storage
            .upsert_with_id("characters", "shared-id", json!({ "id": "shared-id" }))
            .expect("create character with shared id");
        let shared_legacy = state.data_dir.join("sprites").join("shared-id");
        fs::create_dir_all(&shared_legacy).expect("create shared legacy");
        fs::write(shared_legacy.join("neutral.png"), &png).expect("write character sprite");

        let persona_list = list_sprites(&state, "shared-id", Some("persona"))
            .expect("list persona with shared id");
        assert_eq!(persona_list.as_array().unwrap().len(), 0);
        assert!(shared_legacy.join("neutral.png").is_file());

        // 3) Rejects "personas" as a character id.
        let err = list_sprites(&state, "personas", Some("character"))
            .expect_err("character id 'personas' must be rejected");
        assert_eq!(err.message, "Invalid character id");

        // 4) remove_owned_sprite_dir for Persona does NOT trigger legacy migration or delete legacy dir.
        let legacy_only = state.data_dir.join("sprites").join("persona-del");
        let namespaced = state.data_dir.join("sprites/personas/persona-del");
        fs::create_dir_all(&legacy_only).expect("create legacy_only");
        fs::write(legacy_only.join("keep.png"), &png).expect("write keep");
        fs::create_dir_all(&namespaced).expect("create namespaced");
        fs::write(namespaced.join("gone.png"), &png).expect("write gone");

        remove_owned_sprite_dir(&state, SpriteOwnerKind::Persona, "persona-del");
        assert!(!namespaced.exists());
        assert!(legacy_only.join("keep.png").is_file());

        // Character removal of "personas" must be a no-op.
        let other_persona = state.data_dir.join("sprites/personas/persona-solo");
        assert!(other_persona.is_dir());
        remove_owned_sprite_dir(&state, SpriteOwnerKind::Character, "personas");
        assert!(other_persona.is_dir());
    }

    #[tokio::test]
    async fn prompt_compilation_layout_transparent_and_overrides() {
        let state = test_state("prompt-compile");
        insert_image_connection(&state, "conn-gpt1", "gpt-image-1");
        insert_image_connection(&state, "conn-gpt2", "gpt-image-2");
        insert_image_connection(&state, "conn-other", "flux-dev");

        // 1) gpt-image-1 expression multi-cell -> individual 1024x1024 items + transparent prompt.
        let preview_indiv = generate_sprite_sheet_preview(
            &state,
            json!({
                "connectionId": "conn-gpt1",
                "appearance": "silver hair, green eyes",
                "expressions": ["happy", "sad"],
                "cols": 2,
                "rows": 1,
                "spriteType": "expressions",
                "nativeTransparentPng": true,
            }),
        )
        .await
        .expect("individual preview should succeed");
        let items = preview_indiv["items"].as_array().unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0]["width"], 1024);
        assert_eq!(items[0]["height"], 1024);
        assert!(items[0]["prompt"]
            .as_str()
            .unwrap()
            .contains("transparent background"));

        // 2) gpt-image-2 full-body expression sheet -> flat #ffffff fallback, 1536x1024/1024x1536/1024x1024 canvas,
        //    review promptOverrides (with empty negativePrompt cleared) + mandatory layout/negative contract.
        let preview_gpt2 = generate_sprite_sheet_preview(
            &state,
            json!({
                "connectionId": "conn-gpt2",
                "appearance": "silver hair, cloak",
                "expressions": ["neutral", "happy", "angry", "sad"],
                "cols": 2,
                "rows": 2,
                "spriteType": "full-body",
                "fullBodyExpressionMode": true,
                "nativeTransparentPng": true,
                "negativePrompt": "user-ignored-by-empty-override",
                "promptOverrides": [{
                    "id": "sprite-sheet",
                    "prompt": "custom reviewed prompt without grid",
                    "negativePrompt": ""
                }]
            }),
        )
        .await
        .expect("gpt-image-2 preview should succeed");
        let sheet_item = &preview_gpt2["items"].as_array().unwrap()[0];
        // 2*512 = 1024, 2*768 = 1536 -> ratio = 0.667 < 0.88 -> 1024x1536.
        assert_eq!(sheet_item["width"], 1024);
        assert_eq!(sheet_item["height"], 1536);
        let sheet_prompt = sheet_item["prompt"].as_str().unwrap();
        assert!(sheet_prompt.contains("custom reviewed prompt without grid"));
        assert!(sheet_prompt.contains("strict 2 columns by 2 rows grid"));
        let sheet_neg = sheet_item["negativePrompt"].as_str().unwrap();
        assert!(!sheet_neg.contains("user-ignored-by-empty-override"));
        assert!(sheet_neg.contains("different body poses"));
        assert!(sheet_neg.contains("missing feet"));

        // 3) gpt-image-2 transparent fallback without review override mentions flat #ffffff.
        let preview_gpt2_default = generate_sprite_sheet_preview(
            &state,
            json!({
                "connectionId": "conn-gpt2",
                "appearance": "silver hair",
                "expressions": ["neutral", "happy"],
                "cols": 2,
                "rows": 1,
                "spriteType": "expressions",
                "nativeTransparentPng": true,
            }),
        )
        .await
        .expect("gpt-image-2 expression sheet preview");
        let item = &preview_gpt2_default["items"].as_array().unwrap()[0];
        assert_eq!(item["width"], 1024);
        assert_eq!(item["height"], 512);
        assert!(item["prompt"].as_str().unwrap().contains("flat #ffffff"));

        // 4) Registered prompt override is applied.
        state
            .storage
            .upsert_with_id(
                "prompt-overrides",
                PROMPT_KEY_PORTRAIT_SINGLE,
                json!({
                    "id": PROMPT_KEY_PORTRAIT_SINGLE,
                    "key": PROMPT_KEY_PORTRAIT_SINGLE,
                    "template": "OVERRIDE(${expression}): ${appearance}",
                    "enabled": true
                }),
            )
            .expect("save prompt override");

        let preview_override = generate_sprite_sheet_preview(
            &state,
            json!({
                "connectionId": "conn-other",
                "appearance": "blue scarf",
                "expressions": ["smug"],
                "cols": 1,
                "rows": 1,
            }),
        )
        .await
        .expect("override preview should succeed");
        assert_eq!(
            preview_override["items"][0]["prompt"],
            "OVERRIDE(smug): blue scarf"
        );
    }

    #[test]
    fn builtin_matte_cleanup_clears_border_and_gutters_and_preserves_subject() {
        // 30x30 white studio canvas:
        // - Red subject ring from x=6..24, y=6..24
        // - Broad horizontal white gutter across x=7..23 (17px >= 34% of 30 = 11px) at y=14..16
        // - Small interior white eye-highlight 2x2 at (10..12, 10..12) (< 34%, must survive)
        // - Soft halo ring pixel around edge of subject
        let mut img = RgbaImage::from_pixel(30, 30, Rgba([255, 255, 255, 255]));
        for y in 6..24 {
            for x in 6..24 {
                img.put_pixel(x, y, Rgba([180, 35, 35, 255]));
            }
        }
        // Soft off-white halo on outer edge of subject at (5, 10).
        img.put_pixel(5, 10, Rgba([220, 215, 215, 255]));
        // Broad horizontal interior gutter (not connected to border).
        for y in 14..16 {
            for x in 8..22 {
                img.put_pixel(x, y, Rgba([254, 254, 254, 255]));
            }
        }
        // Tiny white highlight inside subject (should NOT be removed).
        for y in 9..11 {
            for x in 9..11 {
                img.put_pixel(x, y, Rgba([255, 255, 255, 255]));
            }
        }

        let input = encode_rgba_png(&img).expect("encode input");
        let cleaned = cleanup_image(&input, 35).expect("cleanup should succeed");
        let out = decode_sprite_image(&cleaned)
            .expect("decode cleaned")
            .to_rgba8();

        // Outer border cleared.
        assert_eq!(out.get_pixel(0, 0)[3], 0);
        assert_eq!(out.get_pixel(29, 29)[3], 0);
        // Broad interior gutter cleared.
        assert_eq!(out.get_pixel(15, 15)[3], 0);
        // Subject interior preserved.
        assert_eq!(out.get_pixel(15, 8)[3], 255);
        // Small interior white highlight preserved.
        assert_eq!(out.get_pixel(9, 9)[3], 255);
        // Halo pixel softened or cleared.
        assert!(out.get_pixel(5, 10)[3] < 255);
    }

    #[test]
    fn clean_saved_sprites_rejects_avif_and_other_non_cleanup_extensions() {
        let state = test_state("reject-non-cleanup");
        let dir = state.data_dir.join("sprites").join("char-ext");
        fs::create_dir_all(&dir).expect("create dir");
        fs::write(dir.join("a.avif"), b"fake-avif").expect("write avif");

        let avif_err = clean_saved_sprites(&state, "char-ext", json!({}), None)
            .expect_err("avif must be rejected");
        assert!(avif_err.message.to_ascii_lowercase().contains("avif"));

        fs::remove_file(dir.join("a.avif")).expect("remove avif");
        fs::write(dir.join("b.svg"), b"<svg></svg>").expect("write svg");
        let svg_err = clean_saved_sprites(&state, "char-ext", json!({}), None)
            .expect_err("svg must be rejected");
        assert_eq!(
            svg_err.message,
            "Only PNG, JPEG, and WEBP sprites can be background-cleaned"
        );
    }

    #[tokio::test]
    async fn backgroundremover_status_timeout_and_corrupt_cache_single_retry() {
        let _env_guard = PROCESS_ENV_TEST_LOCK.lock().await;
        let state = test_state("bgremover-runtime");
        let script_dir = TempDirGuard::new("dekoi-bgremover-scripts").expect("script dir");

        let prev_cmd = env::var_os("BACKGROUNDREMOVER_COMMAND");
        let prev_py = env::var_os("BACKGROUNDREMOVER_PYTHON");
        let prev_timeout = env::var_os("BACKGROUNDREMOVER_TIMEOUT_MS");

        // Ensure clean env restoration even on assertion failure.
        struct EnvReset {
            cmd: Option<std::ffi::OsString>,
            py: Option<std::ffi::OsString>,
            timeout: Option<std::ffi::OsString>,
        }
        impl Drop for EnvReset {
            fn drop(&mut self) {
                match &self.cmd {
                    Some(v) => env::set_var("BACKGROUNDREMOVER_COMMAND", v),
                    None => env::remove_var("BACKGROUNDREMOVER_COMMAND"),
                }
                match &self.py {
                    Some(v) => env::set_var("BACKGROUNDREMOVER_PYTHON", v),
                    None => env::remove_var("BACKGROUNDREMOVER_PYTHON"),
                }
                match &self.timeout {
                    Some(v) => env::set_var("BACKGROUNDREMOVER_TIMEOUT_MS", v),
                    None => env::remove_var("BACKGROUNDREMOVER_TIMEOUT_MS"),
                }
            }
        }
        let _reset = EnvReset {
            cmd: prev_cmd,
            py: prev_py,
            timeout: prev_timeout,
        };
        env::remove_var("BACKGROUNDREMOVER_PYTHON");

        // 1) Corrupt model cache triggers ONE clear + retry and succeeds on attempt 2.
        let models_dir = state.data_dir.join("background-remover").join("models");
        fs::create_dir_all(&models_dir).expect("models dir");
        let corrupt_marker = models_dir.join("u2net.pth");
        fs::write(&corrupt_marker, b"corrupt-model-bytes").expect("seed corrupt model");

        #[cfg(windows)]
        let retry_script = {
            let p = script_dir.path().join("retry_bg.cmd");
            fs::write(
                &p,
                "@echo off\r\nif exist \"%U2NET_HOME%\\u2net.pth\" (\r\n  echo UnpicklingError: corrupted model 1>&2\r\n  exit /b 1\r\n)\r\nset INP=\r\nset OUTP=\r\n:loop\r\nif \"%~1\"==\"\" goto done\r\nif \"%~1\"==\"-i\" (set INP=%~2& shift& shift& goto loop)\r\nif \"%~1\"==\"-o\" (set OUTP=%~2& shift& shift& goto loop)\r\nshift\r\ngoto loop\r\n:done\r\ncopy /Y \"%INP%\" \"%OUTP%\" >nul\r\nexit /b 0\r\n",
            )
            .expect("write retry cmd");
            p
        };
        #[cfg(unix)]
        let retry_script = {
            use std::os::unix::fs::PermissionsExt;
            let p = script_dir.path().join("retry_bg.sh");
            fs::write(
                &p,
                "#!/bin/sh\nif [ -f \"$U2NET_HOME/u2net.pth\" ]; then\n  echo \"UnpicklingError: corrupted model\" >&2\n  exit 1\nfi\nwhile [ $# -gt 0 ]; do\n  case \"$1\" in\n    -i) INP=\"$2\"; shift 2 ;;\n    -o) OUTP=\"$2\"; shift 2 ;;\n    *) shift ;;\n  esac\ndone\ncp \"$INP\" \"$OUTP\"\n",
            )
            .expect("write retry sh");
            fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).expect("chmod");
            p
        };

        env::set_var("BACKGROUNDREMOVER_COMMAND", &retry_script);
        env::set_var("BACKGROUNDREMOVER_TIMEOUT_MS", "15000");

        let status = sprite_cleanup_status(&state).expect("status should succeed");
        assert_eq!(status["available"], true);
        assert_eq!(status["engine"], "backgroundremover");
        assert_eq!(status["source"], "env");
        assert_eq!(status["backgroundRemover"]["installed"], true);

        let sample_png = make_png_bytes(4, 4, Rgba([255, 255, 255, 255]));
        let cleaned = cleanup_generated_sprites(
            &state,
            json!({
                "engine": "backgroundremover",
                "cells": [{ "expression": "happy", "base64": png_data_url(&sample_png) }]
            }),
        )
        .expect("retry after corrupt cache clear should succeed");
        assert_eq!(cleaned["externalCleanupProcessed"], 1);
        assert_eq!(cleaned["backgroundRemoverProcessed"], 1);
        assert_eq!(cleaned["builtinProcessed"], 0);
        assert!(
            !corrupt_marker.exists(),
            "corrupt model cache should have been cleared on retry"
        );

        // 2) Timeout kills the process tree and reports backgroundremover_timeout.
        #[cfg(windows)]
        let sleep_script = {
            let p = script_dir.path().join("sleep_bg.cmd");
            fs::write(&p, "@echo off\r\nping -n 10 127.0.0.1 >nul\r\n").expect("write sleep cmd");
            p
        };
        #[cfg(unix)]
        let sleep_script = {
            use std::os::unix::fs::PermissionsExt;
            let p = script_dir.path().join("sleep_bg.sh");
            fs::write(&p, "#!/bin/sh\nsleep 10\n").expect("write sleep sh");
            fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).expect("chmod");
            p
        };

        env::set_var("BACKGROUNDREMOVER_COMMAND", &sleep_script);
        env::set_var("BACKGROUNDREMOVER_TIMEOUT_MS", "200");

        let timeout_err = cleanup_generated_sprites(
            &state,
            json!({
                "engine": "backgroundremover",
                "cells": [{ "expression": "happy", "base64": png_data_url(&sample_png) }]
            }),
        )
        .expect_err("slow external command should time out");
        assert_eq!(timeout_err.code, "backgroundremover_timeout");

        // 3) Auto mode falls back to built-in cleanup when backgroundremover fails.
        let fallback = cleanup_generated_sprites(
            &state,
            json!({
                "engine": "auto",
                "cells": [{ "expression": "happy", "base64": png_data_url(&sample_png) }]
            }),
        )
        .expect("auto mode should fall back to builtin");
        assert_eq!(fallback["externalCleanupProcessed"], 0);
        assert_eq!(fallback["backgroundRemoverProcessed"], 0);
        assert_eq!(fallback["builtinProcessed"], 1);
    }

    #[test]
    fn delete_sprite_prefers_exact_match_and_falls_back_to_legacy_storage() {
        let state = test_state("delete-sprite");
        let png = make_png_bytes(2, 2, Rgba([10, 10, 200, 255]));
        upload_sprite(
            &state,
            "char-del",
            json!({ "expression": "happy", "image": png_data_url(&png) }),
            None,
        )
        .expect("upload should succeed");

        let deleted = delete_sprite(&state, "char-del", "happy", None).expect("delete file");
        assert_eq!(deleted["deleted"], true);
        assert_eq!(
            list_sprites(&state, "char-del", None)
                .expect("list")
                .as_array()
                .unwrap()
                .len(),
            0
        );

        // Legacy storage record fallback for Character.
        state
            .storage
            .upsert_with_id(
                "sprites",
                "legacy-sprite-1",
                json!({
                    "id": "legacy-sprite-1",
                    "characterId": "char-del",
                    "expression": "surprised"
                }),
            )
            .expect("seed legacy sprite record");
        let deleted_legacy =
            delete_sprite(&state, "char-del", "surprised", None).expect("delete legacy record");
        assert_eq!(deleted_legacy["deleted"], true);
        assert!(state
            .storage
            .get("sprites", "legacy-sprite-1")
            .expect("get")
            .is_none());
    }

    #[test]
    fn slice_sheet_cells_splits_grid_into_expected_dimensions() {
        let mut sheet = RgbaImage::from_pixel(40, 20, Rgba([0, 0, 0, 255]));
        for y in 0..20 {
            for x in 0..20 {
                sheet.put_pixel(x, y, Rgba([255, 0, 0, 255]));
            }
            for x in 20..40 {
                sheet.put_pixel(x, y, Rgba([0, 255, 0, 255]));
            }
        }
        let cells = slice_sheet_cells(
            &DynamicImage::ImageRgba8(sheet),
            2,
            1,
            &["left".to_string(), "right".to_string()],
        )
        .expect("slice should succeed");
        assert_eq!(cells.len(), 2);

        let left_bytes = general_purpose::STANDARD
            .decode(cells[0]["base64"].as_str().unwrap())
            .expect("decode left");
        let left_img = decode_sprite_image(&left_bytes).unwrap().to_rgba8();
        assert_eq!(left_img.dimensions(), (20, 20));
        assert_eq!(*left_img.get_pixel(5, 5), Rgba([255, 0, 0, 255]));

        let right_bytes = general_purpose::STANDARD
            .decode(cells[1]["base64"].as_str().unwrap())
            .expect("decode right");
        let right_img = decode_sprite_image(&right_bytes).unwrap().to_rgba8();
        assert_eq!(right_img.dimensions(), (20, 20));
        assert_eq!(*right_img.get_pixel(5, 5), Rgba([0, 255, 0, 255]));
    }

    #[test]
    fn sprite_capabilities_and_owner_validation_report_expected_shapes() {
        let state = test_state("caps-check");
        let caps = sprite_capabilities(&state).expect("capabilities should succeed");
        assert_eq!(caps["imageProcessingAvailable"], true);
        assert_eq!(caps["spriteGenerationAvailable"], true);
        assert_eq!(caps["backgroundRemovalAvailable"], true);
        assert!(caps["cleanupEngine"].is_object());
        assert!(caps["backgroundRemover"].is_object());

        let err = SpriteOwnerKind::from_request(Some("invalid"))
            .expect_err("invalid owner type should fail");
        assert_eq!(err.message, "Invalid sprite owner type");
    }
}
