use super::images::{
    generate_image_with_options, image_generation_options, image_prompt_override,
    is_openai_gpt_image_model, ImageGenerationOptions, ImagePromptOverride,
};
use super::shared::*;
use super::*;
use crate::storage_commands::media_uploads::{
    decode_image_payload, extension_for_image_mime, file_path_asset_url,
};

use image::{DynamicImage, GenericImageView, ImageFormat, ImageReader, Limits, Rgba, RgbaImage};
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
use std::env;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Output, Stdio};
use std::thread;
use std::time::{Duration, Instant, UNIX_EPOCH};

const SPRITE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "avif", "svg"];
const CLEANUP_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp"];
const MAX_SPRITE_IMAGE_DIMENSION: u32 = 8192;
const MAX_SPRITE_IMAGE_PIXELS: u64 = 50_000_000;
const MAX_SPRITE_IMAGE_ALLOC_BYTES: u64 = 256 * 1024 * 1024;
const SPRITE_CLEANUP_RESTORE_POINTS_DIR: &str = ".cleanup-restore-points";
const SPRITE_CLEANUP_RESTORE_POINT_LIMIT: usize = 5;
const SPRITE_PORTRAIT_SINGLE_PROMPT_KEY: &str = "sprite.portraitSingle";
const SPRITE_EXPRESSION_SHEET_PROMPT_KEY: &str = "sprite.expressionSheet";
const SPRITE_FULL_BODY_SINGLE_PROMPT_KEY: &str = "sprite.fullBodySingle";
const SPRITE_FULL_BODY_SHEET_PROMPT_KEY: &str = "sprite.fullBodySheet";
const SPRITE_FULL_BODY_EXPRESSION_SHEET_PROMPT_KEY: &str = "sprite.fullBodyExpressionSheet";
const SPRITE_GENERATION_DEFAULT_TIMEOUT_MS: u64 = 300_000;
const BACKGROUNDREMOVER_DEFAULT_TIMEOUT_MS: u64 = 10 * 60 * 1000;
const BACKGROUNDREMOVER_POLL_INTERVAL: Duration = Duration::from_millis(50);

#[derive(Clone)]
struct SpritePlan {
    expressions: Vec<String>,
    appearance: String,
    cols: u32,
    rows: u32,
    sprite_type: String,
    generate_individually: bool,
    model: String,
    prompt: String,
    prompt_key: &'static str,
    sheet_width: u32,
    sheet_height: u32,
    cell_width: u32,
    cell_height: u32,
}

struct SpriteCleanupOutput {
    bytes: Vec<u8>,
    engine: String,
}

struct SpriteCleanupRestorePoint {
    id: String,
    created_millis: u128,
    path: PathBuf,
}

#[derive(Clone, Copy)]
struct SpriteGenerationDeadline {
    started: Instant,
    timeout: Duration,
}

enum BackgroundRemoverProcessOutput {
    Completed(Output),
    TimedOut,
}

struct BackgroundRemoverFailure {
    code: &'static str,
    message: String,
}

struct BackgroundRemoverWorkDir {
    path: PathBuf,
}

impl BackgroundRemoverWorkDir {
    fn create() -> std::io::Result<Self> {
        let path = backgroundremover_temp_root().join(format!(
            "marinara-bgrem-{}-{}",
            now_millis(),
            new_id()
        ));
        fs::create_dir_all(&path)?;
        Ok(Self { path })
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for BackgroundRemoverWorkDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

struct BackgroundRemoverCaptureDir {
    path: PathBuf,
}

impl BackgroundRemoverCaptureDir {
    fn create() -> std::io::Result<Self> {
        let path = backgroundremover_temp_root().join(format!(
            "marinara-bgrem-output-{}-{}",
            now_millis(),
            new_id()
        ));
        fs::create_dir_all(&path)?;
        Ok(Self { path })
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for BackgroundRemoverCaptureDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

#[derive(Clone, Copy, Eq, PartialEq)]
pub(crate) enum SpriteOwnerKind {
    Character,
    Persona,
}

impl SpriteOwnerKind {
    fn from_request(value: Option<&str>) -> AppResult<Self> {
        match value.map(str::trim) {
            None => Ok(Self::Character),
            Some("character") => Ok(Self::Character),
            Some("persona") => Ok(Self::Persona),
            _ => Err(AppError::invalid_input("Invalid sprite owner type")),
        }
    }

    fn owner_label(self) -> &'static str {
        match self {
            Self::Character => "character ID",
            Self::Persona => "persona ID",
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Character => "character",
            Self::Persona => "persona",
        }
    }
}

#[derive(Clone)]
struct BackgroundRemoverCommand {
    command: PathBuf,
    args_prefix: Vec<String>,
    label: String,
    source: &'static str,
}

pub(crate) fn sprite_capabilities(state: &AppState) -> AppResult<Value> {
    let cleanup_engine = cleanup_engine_status(state);
    let background_remover = background_remover_status(state);
    Ok(json!({
        "imageProcessingAvailable": true,
        "spriteGenerationAvailable": true,
        "backgroundRemovalAvailable": true,
        "reason": Value::Null,
        "cleanupEngine": cleanup_engine,
        "backgroundRemover": background_remover
    }))
}

pub(crate) fn sprite_cleanup_status(state: &AppState) -> AppResult<Value> {
    let cleanup_engine = cleanup_engine_status(state);
    let background_remover = background_remover_status(state);
    Ok(json!({
        "available": true,
        "engine": cleanup_engine.get("engine").cloned().unwrap_or_else(|| json!("auto")),
        "installed": cleanup_engine.get("installed").and_then(Value::as_bool).unwrap_or(true),
        "source": cleanup_engine.get("source").cloned().unwrap_or(Value::Null),
        "reason": cleanup_engine.get("reason").cloned().unwrap_or(Value::Null),
        "cleanupEngine": cleanup_engine,
        "backgroundRemover": background_remover
    }))
}

pub(crate) async fn generate_sprite_sheet_preview(
    state: &AppState,
    body: Value,
) -> AppResult<Value> {
    validate_sprite_generation_body(state, &body)?;
    let connection_id = required_string(&body, "connectionId")?;
    let connection = connection_secrets::connection_for_runtime(state, connection_id)?;
    let plan = build_sprite_plan(&body, Some(&connection));
    let image_options = image_generation_options(&body);
    if plan.should_generate_individually() {
        let items = plan
            .expressions
            .iter()
            .map(|expression| {
                let prompt_id =
                    sprite_prompt_review_id("expression", &plan.sprite_type, expression);
                let prompt_override = image_prompt_override(&body, &prompt_id);
                let prompt = prompt_override
                    .as_ref()
                    .map(|item| item.prompt.clone())
                    .unwrap_or_else(|| {
                        let default_prompt = single_sprite_prompt(
                            &plan.sprite_type,
                            &plan.appearance,
                            expression,
                            &body,
                            &plan.model,
                        );
                        registered_sprite_prompt(
                            state,
                            SPRITE_PORTRAIT_SINGLE_PROMPT_KEY,
                            default_prompt,
                            &plan,
                            Some(expression),
                        )
                    });
                let negative_prompt =
                    negative_prompt_for_review_item(&image_options, prompt_override.as_ref());
                json!({
                    "id": prompt_id,
                    "kind": "sprite",
                    "title": format!("Expression: {}", expression.replace('_', " ")),
                    "prompt": prompt,
                    "negativePrompt": negative_prompt,
                    "width": 1024,
                    "height": 1024
                })
            })
            .collect::<Vec<_>>();
        return Ok(json!({ "items": items }));
    }
    let prompt_id = sprite_prompt_review_id(
        "sheet",
        &plan.sprite_type,
        &format!("{}x{}-{}", plan.cols, plan.rows, plan.expressions.join(",")),
    );
    let prompt_override = image_prompt_override(&body, &prompt_id);
    let prompt = prompt_override
        .as_ref()
        .map(|item| item.prompt.clone())
        .unwrap_or_else(|| {
            registered_sprite_prompt(state, plan.prompt_key, plan.prompt.clone(), &plan, None)
        });
    let prompt = sprite_sheet_layout_prompt(prompt, &plan);
    let negative_prompt = sprite_sheet_layout_negative_prompt(
        negative_prompt_for_review_item(&image_options, prompt_override.as_ref()),
        &plan,
    );
    Ok(json!({
        "items": [{
            "id": prompt_id,
            "kind": "sprite",
            "title": if plan.sprite_type == "full-body" {
                format!("Full-body sprites: {}x{}", plan.cols, plan.rows)
            } else {
                format!("Expression sprites: {}x{}", plan.cols, plan.rows)
            },
            "prompt": prompt,
            "negativePrompt": negative_prompt,
            "width": plan.sheet_width,
            "height": plan.sheet_height
        }]
    }))
}

pub(crate) async fn generate_sprite_sheet(state: &AppState, body: Value) -> AppResult<Value> {
    let timeout = sprite_generation_timeout_for_request(state, &body)
        .unwrap_or_else(|_| sprite_generation_timeout());
    let deadline = SpriteGenerationDeadline::new(timeout);
    match tokio::time::timeout(
        deadline.remaining()?,
        generate_sprite_sheet_inner(state, body, deadline),
    )
    .await
    {
        Ok(result) => result,
        Err(_) => Err(sprite_generation_timeout_error(timeout)),
    }
}

async fn generate_sprite_sheet_inner(
    state: &AppState,
    body: Value,
    deadline: SpriteGenerationDeadline,
) -> AppResult<Value> {
    validate_sprite_generation_body(state, &body)?;
    let connection_id = required_string(&body, "connectionId")?;
    let connection = connection_secrets::connection_for_runtime(state, connection_id)?;
    let image_options = image_generation_options(&body);
    let plan = build_sprite_plan(&body, Some(&connection));
    let reference_note = if image_options.reference_images.is_empty() {
        ""
    } else {
        " Use the provided reference image(s) to preserve face, hair, body, outfit, colors, and distinctive features."
    };

    if plan.should_generate_individually() {
        let mut cells = Vec::new();
        let mut failed = Vec::new();
        for expression in &plan.expressions {
            let prompt_id = sprite_prompt_review_id("expression", &plan.sprite_type, expression);
            let prompt_override = image_prompt_override(&body, &prompt_id);
            let prompt = prompt_override
                .as_ref()
                .map(|item| item.prompt.clone())
                .unwrap_or_else(|| {
                    let default_prompt = single_sprite_prompt(
                        &plan.sprite_type,
                        &plan.appearance,
                        expression,
                        &body,
                        &plan.model,
                    );
                    registered_sprite_prompt(
                        state,
                        SPRITE_PORTRAIT_SINGLE_PROMPT_KEY,
                        default_prompt,
                        &plan,
                        Some(expression),
                    )
                });
            let request_options =
                image_options_for_prompt_override(&image_options, prompt_override.as_ref());
            match generate_image_with_options(
                &connection,
                &format!("{prompt}{reference_note}"),
                1024,
                1024,
                request_options,
            )
            .await
            {
                Ok((base64, _mime_type)) => {
                    let base64 = if body
                        .get("noBackground")
                        .and_then(Value::as_bool)
                        .unwrap_or(false)
                    {
                        general_purpose::STANDARD.encode(
                            cleanup_image_base64_for_generation(
                                state,
                                base64,
                                cleanup_strength(&body),
                                cleanup_engine(&body),
                                deadline,
                            )
                            .await?
                            .bytes,
                        )
                    } else {
                        base64
                    };
                    cells.push(json!({ "expression": expression, "base64": base64 }));
                }
                Err(error) => {
                    failed.push(json!({ "expression": expression, "error": error.message }))
                }
            }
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
            "failedExpressions": failed
        }));
    }

    let prompt_id = sprite_prompt_review_id(
        "sheet",
        &plan.sprite_type,
        &format!("{}x{}-{}", plan.cols, plan.rows, plan.expressions.join(",")),
    );
    let prompt_override = image_prompt_override(&body, &prompt_id);
    let prompt = prompt_override
        .as_ref()
        .map(|item| item.prompt.clone())
        .unwrap_or_else(|| {
            registered_sprite_prompt(state, plan.prompt_key, plan.prompt.clone(), &plan, None)
        });
    let request_options =
        image_options_for_prompt_override(&image_options, prompt_override.as_ref());
    let prompt = sprite_sheet_layout_prompt(prompt, &plan);
    let request_options = sprite_sheet_layout_options(request_options, &plan);
    let (sheet_base64, _mime_type) = generate_image_with_options(
        &connection,
        &format!("{prompt}{reference_note}"),
        plan.sheet_width as u64,
        plan.sheet_height as u64,
        request_options,
    )
    .await?;
    let sheet_base64 = if body
        .get("noBackground")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        general_purpose::STANDARD.encode(
            cleanup_image_base64_for_generation(
                state,
                sheet_base64,
                cleanup_strength(&body),
                cleanup_engine(&body),
                deadline,
            )
            .await?
            .bytes,
        )
    } else {
        sheet_base64
    };
    let cells = slice_sprite_sheet(&sheet_base64, &plan)?;
    Ok(json!({ "sheetBase64": sheet_base64, "cells": cells }))
}

pub(crate) fn cleanup_generated_sprites(state: &AppState, body: Value) -> AppResult<Value> {
    let cells = body
        .get("cells")
        .and_then(Value::as_array)
        .filter(|items| !items.is_empty())
        .ok_or_else(|| AppError::invalid_input("At least one cell is required"))?;
    let strength = cleanup_strength(&body);
    let requested_engine = cleanup_engine(&body);
    let mut processed = Vec::new();
    let mut background_remover_processed = 0usize;
    let mut builtin_processed = 0usize;
    for cell in cells {
        let expression = cell.get("expression").and_then(Value::as_str).unwrap_or("");
        let base64 = cell.get("base64").and_then(Value::as_str).ok_or_else(|| {
            AppError::invalid_input(format!("Invalid base64 image for expression: {expression}"))
        })?;
        let cleaned = cleanup_image_base64(state, base64, strength, &requested_engine)?;
        if cleaned.engine == "backgroundremover" {
            background_remover_processed += 1;
        } else {
            builtin_processed += 1;
        }
        processed.push(json!({
            "expression": expression,
            "base64": general_purpose::STANDARD.encode(cleaned.bytes)
        }));
    }
    Ok(json!({
        "cells": processed,
        "engine": requested_engine,
        "externalCleanupProcessed": background_remover_processed,
        "backgroundRemoverProcessed": background_remover_processed,
        "builtinProcessed": builtin_processed
    }))
}

pub(crate) fn list_sprites(
    state: &AppState,
    character_id: &str,
    owner_type: Option<&str>,
) -> AppResult<Value> {
    let owner_kind = SpriteOwnerKind::from_request(owner_type)?;
    let dir = sprites_dir(state, owner_kind, character_id)?;
    fs::create_dir_all(&dir)?;
    list_sprites_for_dir(&dir, owner_kind, character_id)
}

pub(crate) fn upload_sprite(
    state: &AppState,
    character_id: &str,
    body: Value,
    owner_type: Option<&str>,
) -> AppResult<Value> {
    let owner_kind = SpriteOwnerKind::from_request(owner_type)?;
    let dir = sprites_dir(state, owner_kind, character_id)?;
    let expression = body
        .get("expression")
        .and_then(Value::as_str)
        .map(normalize_sprite_expression)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::invalid_input("Expression label is required"))?;
    let raw_expression = body.get("expression").and_then(Value::as_str).unwrap_or("");
    let image = body
        .get("image")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::invalid_input("No image data provided"))?;
    let (bytes, ext) = decode_image_value(image)?;
    fs::create_dir_all(&dir)?;
    let output_filename = format!("{expression}.{ext}");
    let path = dir.join(&output_filename);
    // The saved-sprite editors ask for a restore point, so an edit can be undone like a cleanup.
    let restore_point = if body.get("keepRestorePoint").and_then(Value::as_bool) == Some(true) {
        stage_upload_restore_point(&dir, raw_expression, &expression, &output_filename)?
    } else {
        None
    };
    let saved = write_managed_file_atomically(&path, &bytes).and_then(|()| {
        remove_replaced_sprite_files(&dir, raw_expression, &expression, &[path.as_path()])
    });
    if let Err(error) = saved {
        if let Some((restore_point_dir, _, _)) = &restore_point {
            let _ = fs::remove_dir_all(restore_point_dir);
        }
        return Err(error);
    }
    let mut info = sprite_info_from_path(&path, owner_kind, character_id)?;
    if let Some((restore_point_dir, restore_point_id, entries)) = restore_point {
        let entries = entries
            .into_iter()
            .map(|mut entry| {
                entry["cleanedSha256"] = json!(sha256_hex(&bytes));
                entry
            })
            .collect::<Vec<_>>();
        write_restore_point_manifest(&restore_point_dir, &restore_point_id, entries)?;
        prune_sprite_cleanup_restore_points(
            &dir,
            SPRITE_CLEANUP_RESTORE_POINT_LIMIT,
            Some(restore_point_id.as_str()),
        );
        if let Some(object) = info.as_object_mut() {
            object.insert("restorePointId".to_string(), json!(restore_point_id));
        }
    }
    Ok(info)
}

/// Copies the files a save under `expression` will replace into a new restore point, in the same layout as a
/// cleanup's, so `restore_sprite_cleanup_point` can put them back. None when nothing is replaced (a new sprite).
fn stage_upload_restore_point(
    dir: &Path,
    raw_expression: &str,
    expression: &str,
    output_filename: &str,
) -> AppResult<Option<(PathBuf, String, Vec<Value>)>> {
    let raw_expression = raw_expression.trim();
    let replaced = sprite_file_paths(dir)?
        .into_iter()
        .filter(|path| {
            let stem = expression_from_path(path);
            stem == expression || (!raw_expression.is_empty() && stem == raw_expression)
        })
        .collect::<Vec<_>>();
    if replaced.is_empty() {
        return Ok(None);
    }
    let restore_point_id = format!("{}-{}", now_millis(), new_id());
    let restore_point_dir = sprite_cleanup_restore_points_dir(dir).join(&restore_point_id);
    fs::create_dir_all(&restore_point_dir)?;
    let mut entries = Vec::new();
    for path in replaced {
        let filename = file_name(&path)?;
        if let Err(error) = fs::copy(&path, restore_point_dir.join(&filename)) {
            let _ = fs::remove_dir_all(&restore_point_dir);
            return Err(error.into());
        }
        entries.push(json!({
            "expression": expression_from_path(&path),
            "originalFilename": filename,
            "cleanedFilename": output_filename,
            "restorePointFilename": filename
        }));
    }
    Ok(Some((restore_point_dir, restore_point_id, entries)))
}

fn write_restore_point_manifest(
    restore_point_dir: &Path,
    id: &str,
    entries: Vec<Value>,
) -> AppResult<()> {
    let manifest_bytes = serde_json::to_vec_pretty(&json!({
        "id": id,
        "createdAt": now_iso(),
        "entries": entries
    }))?;
    write_managed_file_atomically(&restore_point_dir.join("manifest.json"), &manifest_bytes)
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// A saved sprite has one file. After a save under `expression`, remove the files it replaces: the same name with
/// another extension (`happy.jpg` when `happy.png` is saved), and the file the caller named before the name rule
/// changed it (`Very Happy.png` when the editor saves it as `very_happy.png`). Files in `keep` (everything this save
/// wrote) always stay.
fn remove_replaced_sprite_files(
    dir: &Path,
    raw_expression: &str,
    expression: &str,
    keep: &[&Path],
) -> AppResult<()> {
    let raw_expression = raw_expression.trim();
    for path in sprite_file_paths(dir)? {
        let stem = expression_from_path(&path);
        if stem != expression && (raw_expression.is_empty() || stem != raw_expression) {
            continue;
        }
        // On a case-insensitive disk `Happy.png` and `happy.png` are the same file.
        if keep_file(&path, keep)? {
            continue;
        }
        match fs::remove_file(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => {
                return Err(AppError::new(
                    "sprite_old_file_not_removed",
                    format!(
                        "Saved {expression} but couldn't remove its old file {}: {error}",
                        file_name(&path)?
                    ),
                ));
            }
        }
    }
    Ok(())
}

fn keep_file(path: &Path, keep: &[&Path]) -> AppResult<bool> {
    for kept in keep {
        if same_file::is_same_file(path, kept)? {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(crate) fn upload_sprites(
    state: &AppState,
    character_id: &str,
    body: Value,
    owner_type: Option<&str>,
) -> AppResult<Value> {
    let owner_kind = SpriteOwnerKind::from_request(owner_type)?;
    let dir = sprites_dir(state, owner_kind, character_id)?;
    let uploads = body
        .get("sprites")
        .and_then(Value::as_array)
        .filter(|items| !items.is_empty())
        .ok_or_else(|| AppError::invalid_input("At least one sprite is required"))?;
    fs::create_dir_all(&dir)?;
    let mut prepared = Vec::new();
    let mut failed = Vec::new();

    for item in uploads {
        let raw_expression = item.get("expression").and_then(Value::as_str).unwrap_or("");
        let expression = normalize_sprite_expression(raw_expression);
        if expression.is_empty() {
            failed.push(json!({
                "expression": raw_expression,
                "error": "Expression label is required"
            }));
            continue;
        }
        let Some(image) = item.get("image").and_then(Value::as_str) else {
            failed.push(json!({
                "expression": expression,
                "error": "No image data provided"
            }));
            continue;
        };
        let (bytes, ext) = match decode_image_value(image) {
            Ok(value) => value,
            Err(error) => {
                failed.push(json!({
                    "expression": expression,
                    "error": error.message
                }));
                continue;
            }
        };
        let filename = format!("{expression}.{ext}");
        let path = dir.join(&filename);
        prepared.push((raw_expression, expression, filename, path, bytes));
    }

    if !failed.is_empty() {
        return Ok(json!({
            "imported": 0,
            "failed": failed,
            "sprites": list_sprites_for_dir(&dir, owner_kind, character_id)?
        }));
    }

    let mut written: Vec<(PathBuf, Option<Vec<u8>>)> = Vec::new();
    for (_raw_expression, _expression, filename, path, bytes) in &prepared {
        let previous = if path.exists() {
            Some(fs::read(path)?)
        } else {
            None
        };
        if let Err(error) = write_managed_file_atomically(path, bytes) {
            let mut rollback_errors = Vec::new();
            for (written_path, previous_bytes) in written.into_iter().rev() {
                let rollback_result = match previous_bytes {
                    Some(bytes) => write_managed_file_atomically(&written_path, &bytes),
                    None => match fs::remove_file(&written_path) {
                        Ok(()) => Ok(()),
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                        Err(error) => Err(error.into()),
                    },
                };
                if let Err(error) = rollback_result {
                    rollback_errors.push(format!("{}: {}", written_path.display(), error.message));
                }
            }
            if rollback_errors.is_empty() {
                return Err(AppError::new(
                    "sprite_batch_write_failed",
                    format!("Failed to write sprite {filename}: {}", error.message),
                ));
            }
            return Err(AppError::new(
                "sprite_batch_rollback_failed",
                format!(
                    "Failed to write sprite {filename}: {}; rollback also failed for {}",
                    error.message,
                    rollback_errors.join(", ")
                ),
            ));
        }
        written.push((path.clone(), previous));
    }
    let kept: Vec<&Path> = prepared
        .iter()
        .map(|(_, _, _, path, _)| path.as_path())
        .collect();
    for (raw_expression, expression, _filename, _path, _bytes) in &prepared {
        remove_replaced_sprite_files(&dir, raw_expression, expression, &kept)?;
    }

    Ok(json!({
        "imported": prepared.len(),
        "failed": failed,
        "sprites": list_sprites_for_dir(&dir, owner_kind, character_id)?
    }))
}

pub(crate) fn clean_saved_sprites(
    state: &AppState,
    character_id: &str,
    body: Value,
    owner_type: Option<&str>,
) -> AppResult<Value> {
    let owner_kind = SpriteOwnerKind::from_request(owner_type)?;
    let dir = sprites_dir(state, owner_kind, character_id)?;
    if !dir.exists() {
        return Err(AppError::not_found("No sprites found"));
    }
    let requested = string_array_from_value(body.get("expressions"))
        .into_iter()
        .map(|expr| normalize_sprite_expression(&expr))
        .collect::<Vec<_>>();
    let targets = sprite_file_paths(&dir)?
        .into_iter()
        .filter(|path| {
            if requested.is_empty() {
                return true;
            }
            let expr = expression_from_path(path);
            requested.iter().any(|item| item == &expr)
        })
        .collect::<Vec<_>>();
    if targets.is_empty() {
        return Err(AppError::not_found("No matching sprites found"));
    }

    let restore_point_id = format!("{}-{}", now_millis(), new_id());
    let restore_point_dir = sprite_cleanup_restore_points_dir(&dir).join(&restore_point_id);
    fs::create_dir_all(&restore_point_dir)?;
    let mut entries = Vec::new();
    let mut failed = Vec::new();
    let mut processed = 0usize;
    let mut background_remover_processed = 0usize;
    let mut builtin_processed = 0usize;
    let requested_engine = cleanup_engine(&body);
    for path in targets {
        let expression = expression_from_path(&path);
        let filename = file_name(&path)?;
        if !is_cleanup_file(&path) {
            failed.push(
                json!({ "expression": expression, "error": cleanup_file_rejection_message(&path) }),
            );
            continue;
        }
        match cleanup_file_to_png(state, &path, cleanup_strength(&body), &requested_engine) {
            Ok(cleaned) => {
                fs::copy(&path, restore_point_dir.join(&filename))?;
                let output_filename = format!("{expression}.png");
                let output_path = dir.join(&output_filename);
                write_managed_file_atomically(&output_path, &cleaned.bytes)?;
                if path != output_path {
                    let _ = fs::remove_file(&path);
                }
                entries.push(json!({
                    "expression": expression,
                    "originalFilename": filename,
                    "cleanedFilename": output_filename,
                    "restorePointFilename": filename,
                    "cleanedSha256": sha256_hex(&cleaned.bytes)
                }));
                if cleaned.engine == "backgroundremover" {
                    background_remover_processed += 1;
                } else {
                    builtin_processed += 1;
                }
                processed += 1;
            }
            Err(error) => failed.push(json!({ "expression": expression, "error": error.message })),
        }
    }
    if entries.is_empty() {
        let _ = fs::remove_dir_all(&restore_point_dir);
    } else {
        write_restore_point_manifest(&restore_point_dir, &restore_point_id, entries)?;
        prune_sprite_cleanup_restore_points(
            &dir,
            SPRITE_CLEANUP_RESTORE_POINT_LIMIT,
            Some(restore_point_id.as_str()),
        );
    }
    Ok(json!({
        "processed": processed,
        "failed": failed,
        "restorePointId": if processed > 0 { json!(restore_point_id) } else { Value::Null },
        "engine": requested_engine,
        "externalCleanupProcessed": background_remover_processed,
        "backgroundRemoverProcessed": background_remover_processed,
        "builtinProcessed": builtin_processed,
        "sprites": list_sprites_for_dir(&dir, owner_kind, character_id)?
    }))
}

pub(crate) fn restore_sprite_cleanup_point(
    state: &AppState,
    character_id: &str,
    body: Value,
    owner_type: Option<&str>,
) -> AppResult<Value> {
    let owner_kind = SpriteOwnerKind::from_request(owner_type)?;
    let restore_point_id = body
        .get("restorePointId")
        .and_then(Value::as_str)
        .filter(|id| id.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-'))
        .ok_or_else(|| AppError::invalid_input("Invalid cleanup restore point ID"))?;
    let dir = sprites_dir(state, owner_kind, character_id)?;
    let restore_point_dir = sprite_cleanup_restore_points_dir(&dir).join(restore_point_id);
    let manifest_path = restore_point_dir.join("manifest.json");
    if !manifest_path.exists() {
        return Err(AppError::not_found("Cleanup restore point was not found"));
    }
    let manifest: Value = serde_json::from_slice(&fs::read(&manifest_path)?)?;
    let entries = manifest
        .get("entries")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    // A sprite saved, edited or deleted after this restore point was made would be overwritten without a word, so
    // report those sprites and restore nothing until the caller confirms with `overwriteChanged`.
    if body.get("overwriteChanged").and_then(Value::as_bool) != Some(true) {
        let changed = sprites_changed_since_restore_point(&dir, &entries);
        if !changed.is_empty() {
            return Ok(json!({
                "restored": 0,
                "failed": [],
                "changedSince": changed,
                "sprites": list_sprites_for_dir(&dir, owner_kind, character_id)?
            }));
        }
    }
    let mut restored = 0usize;
    let mut failed = Vec::new();
    for entry in entries {
        let expression = entry
            .get("expression")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let restore_point_filename = entry
            .get("restorePointFilename")
            .and_then(Value::as_str)
            .unwrap_or("");
        let original_filename = entry
            .get("originalFilename")
            .and_then(Value::as_str)
            .unwrap_or("");
        let cleaned_filename = entry
            .get("cleanedFilename")
            .and_then(Value::as_str)
            .unwrap_or("");
        if [restore_point_filename, original_filename, cleaned_filename]
            .iter()
            .any(|name| validate_safe_segment(name, "restore point filename").is_err())
        {
            failed.push(json!({ "expression": expression, "error": "Restore point entry has an invalid filename" }));
            continue;
        }
        match fs::copy(
            restore_point_dir.join(restore_point_filename),
            dir.join(original_filename),
        ) {
            Ok(_) => {
                if cleaned_filename != original_filename {
                    let _ = fs::remove_file(dir.join(cleaned_filename));
                }
                restored += 1;
            }
            Err(error) => {
                failed.push(json!({ "expression": expression, "error": error.to_string() }))
            }
        }
    }
    if restored > 0 && failed.is_empty() {
        let _ = fs::remove_dir_all(&restore_point_dir);
    }
    if restored == 0 && !failed.is_empty() {
        return Err(AppError::new(
            "sprite_restore_failed",
            "No saved sprites were restored",
        ));
    }
    Ok(json!({
        "restored": restored,
        "failed": failed,
        "changedSince": [],
        "sprites": list_sprites_for_dir(&dir, owner_kind, character_id)?
    }))
}

/// The expressions whose saved file no longer matches what the restore point recorded writing: changed by a later
/// save or deleted. Entries from restore points made before the hash was recorded are not checked.
fn sprites_changed_since_restore_point(dir: &Path, entries: &[Value]) -> Vec<String> {
    let mut changed = Vec::new();
    for entry in entries {
        let (Some(expected), Some(cleaned_filename)) = (
            entry.get("cleanedSha256").and_then(Value::as_str),
            entry.get("cleanedFilename").and_then(Value::as_str),
        ) else {
            continue;
        };
        if validate_safe_segment(cleaned_filename, "restore point filename").is_err() {
            continue;
        }
        let current = fs::read(dir.join(cleaned_filename)).map(|bytes| sha256_hex(&bytes));
        if current.as_deref().ok() == Some(expected) {
            continue;
        }
        let expression = entry
            .get("expression")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        if !changed.contains(&expression) {
            changed.push(expression);
        }
    }
    changed
}

pub(crate) fn delete_sprite(
    state: &AppState,
    character_id: &str,
    expression: &str,
    owner_type: Option<&str>,
) -> AppResult<Value> {
    let owner_kind = SpriteOwnerKind::from_request(owner_type)?;
    let dir = sprites_dir(state, owner_kind, character_id)?;
    let normalized = normalize_sprite_expression(expression);
    let mut deleted = false;
    if dir.exists() {
        let paths = sprite_file_paths(&dir)?;
        // The tab sends the name as listed, which is the file's own name: a hand-placed `Very Happy.png` lists as
        // `Very Happy`, which the name rule would turn into `very_happy` and never find. That exact name wins, so
        // deleting it leaves a separate `very_happy.png` alone; otherwise the name rule's form is used.
        let exact = expression.trim();
        let matches_exact =
            |path: &PathBuf| !exact.is_empty() && expression_from_path(path) == exact;
        let targets: Vec<PathBuf> = if paths.iter().any(matches_exact) {
            paths.into_iter().filter(matches_exact).collect()
        } else {
            paths
                .into_iter()
                .filter(|path| expression_from_path(path) == normalized)
                .collect()
        };
        for path in targets {
            fs::remove_file(path)?;
            deleted = true;
        }
    }
    if !deleted && owner_kind == SpriteOwnerKind::Character {
        for sprite in match list_collection(state, "sprites", Some(("characterId", character_id)))?
        {
            Value::Array(rows) => rows,
            _ => Vec::new(),
        } {
            if sprite
                .get("expression")
                .and_then(Value::as_str)
                .map(normalize_sprite_expression)
                == Some(normalized.clone())
            {
                if let Some(id) = sprite.get("id").and_then(Value::as_str) {
                    state.storage.delete("sprites", id)?;
                    deleted = true;
                }
            }
        }
    }
    Ok(json!({ "deleted": deleted }))
}

fn validate_sprite_generation_body(state: &AppState, body: &Value) -> AppResult<()> {
    let connection_id = required_string(body, "connectionId")?;
    let connection = connection_secrets::connection_for_runtime(state, connection_id)?;
    if connection.get("provider").and_then(Value::as_str) != Some("image_generation") {
        return Err(AppError::invalid_input(
            "Image generation connection not found or could not be decrypted",
        ));
    }
    required_string(body, "appearance")?;
    if string_array_from_value(body.get("expressions")).is_empty() {
        return Err(AppError::invalid_input(
            "At least one expression is required",
        ));
    }
    Ok(())
}

impl SpritePlan {
    fn should_generate_individually(&self) -> bool {
        self.generate_individually
    }
}

fn build_sprite_plan(body: &Value, connection: Option<&Value>) -> SpritePlan {
    let cols = body
        .get("cols")
        .and_then(Value::as_u64)
        .unwrap_or(2)
        .clamp(1, 6) as u32;
    let rows = body
        .get("rows")
        .and_then(Value::as_u64)
        .unwrap_or(3)
        .clamp(1, 6) as u32;
    let sprite_type = body
        .get("spriteType")
        .and_then(Value::as_str)
        .unwrap_or("expressions")
        .to_string();
    let full_body_expression_mode = body
        .get("fullBodyExpressionMode")
        .and_then(Value::as_bool)
        .unwrap_or(false)
        && sprite_type == "full-body";
    let expressions = string_array_from_value(body.get("expressions"))
        .into_iter()
        .take((cols * rows) as usize)
        .collect::<Vec<_>>();
    let appearance = body
        .get("appearance")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let model = connection
        .and_then(|value| value.get("model"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let single_portrait =
        sprite_type != "full-body" && expressions.len() == 1 && cols == 1 && rows == 1;
    let single_full_body =
        sprite_type == "full-body" && expressions.len() == 1 && cols == 1 && rows == 1;
    let generate_individually = sprite_type != "full-body"
        && !single_portrait
        && is_openai_gpt_image_model(model)
        && !is_gpt_image_2_model(model);
    let (sheet_width, sheet_height, cell_width, cell_height) =
        resolve_canvas(cols, rows, &sprite_type, model);
    let (prompt_key, prompt) = if full_body_expression_mode {
        (
            SPRITE_FULL_BODY_EXPRESSION_SHEET_PROMPT_KEY,
            full_body_expression_sheet_prompt(
                cols,
                rows,
                &expressions,
                &appearance,
                sheet_width,
                sheet_height,
                cell_width,
                cell_height,
            ),
        )
    } else if single_full_body {
        (
            SPRITE_FULL_BODY_SINGLE_PROMPT_KEY,
            single_full_body_prompt(
                &appearance,
                expressions.first().map(String::as_str).unwrap_or("idle"),
                body,
                model,
            ),
        )
    } else if sprite_type == "full-body" {
        (
            SPRITE_FULL_BODY_SHEET_PROMPT_KEY,
            full_body_sheet_prompt(
                cols,
                rows,
                &expressions,
                &appearance,
                sheet_width,
                sheet_height,
                cell_width,
                cell_height,
            ),
        )
    } else if single_portrait {
        (
            SPRITE_PORTRAIT_SINGLE_PROMPT_KEY,
            single_portrait_prompt(
                &appearance,
                expressions.first().map(String::as_str).unwrap_or("neutral"),
                body,
                model,
            ),
        )
    } else {
        (
            SPRITE_EXPRESSION_SHEET_PROMPT_KEY,
            expression_sheet_prompt(cols, rows, &expressions, &appearance, body, model),
        )
    };
    let prompt = transparent_prompt(prompt, body, model);
    SpritePlan {
        expressions,
        appearance,
        cols,
        rows,
        sprite_type,
        generate_individually,
        model: model.to_string(),
        prompt,
        prompt_key,
        sheet_width,
        sheet_height,
        cell_width,
        cell_height,
    }
}

fn negative_prompt_for_review_item(
    base_options: &ImageGenerationOptions,
    prompt_override: Option<&ImagePromptOverride>,
) -> Option<String> {
    match prompt_override {
        Some(prompt_override) if prompt_override.has_negative_prompt => {
            prompt_override.negative_prompt.clone()
        }
        _ => base_options.negative_prompt.clone(),
    }
}

fn image_options_for_prompt_override(
    base_options: &ImageGenerationOptions,
    prompt_override: Option<&ImagePromptOverride>,
) -> ImageGenerationOptions {
    let mut options = base_options.clone();
    if let Some(prompt_override) = prompt_override.filter(|item| item.has_negative_prompt) {
        options.negative_prompt = prompt_override.negative_prompt.clone();
    }
    options
}

fn resolve_canvas(cols: u32, rows: u32, sprite_type: &str, model: &str) -> (u32, u32, u32, u32) {
    let cell_width = 512;
    let cell_height = if sprite_type == "full-body" { 768 } else { 512 };
    let requested_width = cols * cell_width;
    let requested_height = rows * cell_height;
    if is_openai_gpt_image_model(model)
        && (sprite_type == "full-body" || !is_gpt_image_2_model(model))
    {
        let ratio = requested_width as f64 / requested_height.max(1) as f64;
        let (sheet_width, sheet_height) = if ratio > 1.12 {
            (1536, 1024)
        } else if ratio < 0.88 {
            (1024, 1536)
        } else {
            (1024, 1024)
        };
        return (
            sheet_width,
            sheet_height,
            sheet_width / cols.max(1),
            sheet_height / rows.max(1),
        );
    }
    (requested_width, requested_height, cell_width, cell_height)
}

fn sprite_sheet_layout_prompt(prompt: String, plan: &SpritePlan) -> String {
    if plan.should_generate_individually() {
        return prompt;
    }
    let total_cells = plan.cols * plan.rows;
    let expression_list = plan
        .expressions
        .iter()
        .map(|expression| format_sprite_label_for_prompt(expression))
        .collect::<Vec<_>>()
        .join(", ");
    let wrong_nine_cell_guard = if total_cells == 9 {
        String::new()
    } else {
        " Do not return a 3x3 grid, 9 cells, or fewer cells than requested.".to_string()
    };
    let layout_contract = [
        format!(
            "MANDATORY SPRITE SHEET LAYOUT: return one {}x{}px image containing exactly {total_cells} separate cells in a strict {} columns by {} rows grid.",
            plan.sheet_width, plan.sheet_height, plan.cols, plan.rows
        ),
        format!(
            "Each cell is exactly {}x{}px; vertical grid cuts are every {}px and horizontal grid cuts are every {}px.",
            plan.cell_width, plan.cell_height, plan.cell_width, plan.cell_height
        ),
        format!(
            "Fill every cell. The first {} cells, read left-to-right then top-to-bottom, must be: {expression_list}.",
            plan.expressions.len()
        ),
        format!(
            "No missing cells, no extra cells, no merged cells, no blank cells, no uneven grid, and no one-large-image composition.{wrong_nine_cell_guard}"
        ),
    ]
    .join(" ");
    format!("{prompt}\n\n{layout_contract}")
}

fn sprite_sheet_layout_negative_prompt(
    negative_prompt: Option<String>,
    plan: &SpritePlan,
) -> Option<String> {
    if plan.should_generate_individually() {
        return negative_prompt;
    }
    let total_cells = plan.cols * plan.rows;
    let mut parts = Vec::new();
    if let Some(value) = negative_prompt.filter(|value| !value.trim().is_empty()) {
        parts.push(value);
    }
    parts.push(format!(
        "missing cells, fewer than {total_cells} cells, extra cells, merged cells, blank cells, uneven grid, one large image spanning cells"
    ));
    if total_cells != 9 {
        parts.push("3x3 grid, 9 cells".to_string());
    }
    Some(parts.join(", "))
}

fn sprite_sheet_layout_options(
    mut options: ImageGenerationOptions,
    plan: &SpritePlan,
) -> ImageGenerationOptions {
    options.negative_prompt = sprite_sheet_layout_negative_prompt(options.negative_prompt, plan);
    options
}

fn format_sprite_label_for_prompt(label: &str) -> String {
    label.trim().replace(['_', '-'], " ")
}

fn is_gpt_image_2_model(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    lower == "gpt-image-2" || lower.starts_with("gpt-image-2-")
}

fn expression_sheet_prompt(
    cols: u32,
    rows: u32,
    expressions: &[String],
    appearance: &str,
    body: &Value,
    model: &str,
) -> String {
    let expression_list = expressions
        .iter()
        .map(|expression| format_sprite_label_for_prompt(expression))
        .collect::<Vec<_>>()
        .join(", ");
    let prompt = format!(
        "character expression sprite sheet source image, designed to be sliced into cells, EXACTLY {} total portrait cells and every cell must be filled, strict {cols} columns by {rows} rows grid, no extra rows, no extra columns, no extra panels, solid white background, thin straight borders or clean gutters separating every cell, same character in every cell, same outfit, same camera distance, same lighting, consistent art style, expressions left-to-right top-to-bottom, one cell per expression, no duplicates and none missing: {}, {appearance}, each cell shows one head-and-shoulders portrait with the requested facial expression, centered with no cropping, no text, no labels, no numbers, no captions, no watermark",
        expressions.len(),
        expression_list
    );
    transparent_prompt(prompt, body, model)
}

fn single_portrait_prompt(appearance: &str, expression: &str, body: &Value, model: &str) -> String {
    let expression = format_sprite_label_for_prompt(expression);
    transparent_prompt(format!("single character portrait sprite, one character only, head and shoulders portrait, centered in frame, no cropping, solid white studio background, {appearance}, facial expression: {expression}, anime/game sprite style, consistent character design, no grid, no panel borders, no text, no labels, no watermark"), body, model)
}

fn single_full_body_prompt(appearance: &str, pose: &str, body: &Value, model: &str) -> String {
    let pose = format_sprite_label_for_prompt(pose);
    transparent_prompt(format!("single full-body character sprite, one character only, entire body visible from head to toe, centered in frame, no cropping, solid white studio background, {appearance}, pose/action: {pose}, anime/game sprite style, consistent character design, no grid, no panel borders, no text, no labels, no watermark"), body, model)
}

#[allow(clippy::too_many_arguments)]
fn full_body_sheet_prompt(
    cols: u32,
    rows: u32,
    expressions: &[String],
    appearance: &str,
    sheet_width: u32,
    sheet_height: u32,
    cell_width: u32,
    cell_height: u32,
) -> String {
    let cell_count = cols * rows;
    let readable = expressions
        .iter()
        .map(|expression| format_sprite_label_for_prompt(expression))
        .collect::<Vec<_>>();
    let filler_count = cell_count.saturating_sub(readable.len() as u32);
    [
        "full-body character pose sprite sheet source image, designed to be sliced into cells,".to_string(),
        format!("target output canvas is {sheet_width}x{sheet_height} pixels, with each cell exactly {cell_width}x{cell_height} pixels,"),
        format!("EXACTLY {cell_count} total grid cells and every cell must be filled, strict {cols} columns by {rows} rows grid,"),
        "all vertical grid cuts are evenly spaced, solid white background, thin straight borders or clean gutters separating every cell,".to_string(),
        "same character in every cell, same outfit, same proportions, same scale, consistent art style,".to_string(),
        format!("first {} cells left-to-right top-to-bottom must match these poses: {},", readable.len(), readable.join(", ")),
        if filler_count > 0 {
            format!("fill the remaining {filler_count} cells with neutral idle filler sprites; filler cells are ignored after slicing,")
        } else {
            String::new()
        },
        format!("{appearance},"),
        "each cell shows one complete full-body character from head to toe, centered upright, feet visible, no cropping,".to_string(),
        "the character must use no more than 78% of the cell height; leave padding above the head and below the feet inside every cell,".to_string(),
        "keep every sprite fully inside its own cell; no hair, feet, clothing, weapons, shadows, or effects may cross into another cell,".to_string(),
        "do not make one single large full-body image, do not make a poster, comic page, collage, diagonal layout, or merged composition,".to_string(),
        "all cells same size, perfectly aligned, no overlapping, no merged cells, no blank cells, no text, no labels, no numbers, no captions, no watermark".to_string(),
    ]
    .into_iter()
    .filter(|part| !part.is_empty())
    .collect::<Vec<_>>()
    .join(" ")
}

#[allow(clippy::too_many_arguments)]
fn full_body_expression_sheet_prompt(
    cols: u32,
    rows: u32,
    expressions: &[String],
    appearance: &str,
    sheet_width: u32,
    sheet_height: u32,
    cell_width: u32,
    cell_height: u32,
) -> String {
    let cell_count = cols * rows;
    let readable = expressions
        .iter()
        .map(|expression| format_sprite_label_for_prompt(expression))
        .collect::<Vec<_>>();
    let filler_count = cell_count.saturating_sub(readable.len() as u32);
    [
        "full-body character expression sprite sheet source image, designed to be sliced into cells,".to_string(),
        format!("target output canvas is {sheet_width}x{sheet_height} pixels, with each cell exactly {cell_width}x{cell_height} pixels,"),
        format!("strict {cols} columns by {rows} rows grid, exactly {cell_count} equally sized tall rectangular cells,"),
        format!("all vertical grid cuts are evenly spaced every {cell_width} pixels and all horizontal grid cuts every {cell_height} pixels,"),
        "solid white background, thin straight borders or clean gutters separating every cell,".to_string(),
        "same character in every cell, same outfit, same proportions, same scale, consistent art style,".to_string(),
        format!("first {} cells left-to-right top-to-bottom must match these facial expressions while keeping the same relaxed standing idle pose: {},", readable.len(), readable.join(", ")),
        if filler_count > 0 {
            format!("fill the remaining {filler_count} cells with neutral relaxed standing idle filler sprites; filler cells are ignored after slicing,")
        } else {
            String::new()
        },
        format!("{appearance},"),
        "each cell shows one complete full-body character from head to toe, centered upright, feet visible, no cropping,".to_string(),
        "the character must use no more than 78% of the cell height; leave at least 10% empty padding above the head and 12% empty padding below the feet inside every cell,".to_string(),
        "feet and shoes must be clearly above the bottom border or gutter, especially in the final row, never touching or cut by the cell edge,".to_string(),
        "keep every sprite fully inside its own cell; no hair, feet, clothing, weapons, shadows, or effects may cross into another cell,".to_string(),
        "only the face and mood change between the expression cells; body pose stays idle and relaxed,".to_string(),
        "do not create action, walking, running, attack, casting, combat, jumping, sitting, or victory poses,".to_string(),
        "do not make one single large full-body image, do not make a poster, comic page, collage, diagonal layout, or merged composition,".to_string(),
        "all cells same size, perfectly aligned, no overlapping, no merged cells, no blank cells, no text, no labels, no numbers, no captions, no watermark".to_string(),
    ]
    .into_iter()
    .filter(|part| !part.is_empty())
    .collect::<Vec<_>>()
    .join(" ")
}

fn single_sprite_prompt(
    sprite_type: &str,
    appearance: &str,
    expression: &str,
    body: &Value,
    model: &str,
) -> String {
    if sprite_type == "full-body" {
        single_full_body_prompt(appearance, expression, body, model)
    } else {
        single_portrait_prompt(appearance, expression, body, model)
    }
}

fn registered_sprite_prompt(
    state: &AppState,
    key: &str,
    default_prompt: String,
    plan: &SpritePlan,
    expression: Option<&str>,
) -> String {
    let expression_value = expression
        .or_else(|| plan.expressions.first().map(String::as_str))
        .unwrap_or("");
    let expression_label = format_sprite_label_for_prompt(expression_value);
    let expressions = if let Some(expression) = expression {
        format_sprite_label_for_prompt(expression)
    } else {
        plan.expressions
            .iter()
            .map(|expression| format_sprite_label_for_prompt(expression))
            .collect::<Vec<_>>()
            .join(", ")
    };
    let expression_count = plan.expressions.len();
    let cell_count = plan.cols * plan.rows;
    let context = Map::from_iter([
        ("defaultPrompt".to_string(), json!(default_prompt)),
        ("appearance".to_string(), json!(plan.appearance.as_str())),
        ("expression".to_string(), json!(expression_label.as_str())),
        ("expressions".to_string(), json!(expressions.as_str())),
        ("expressionCount".to_string(), json!(expression_count)),
        ("expressionList".to_string(), json!(expressions.as_str())),
        ("pose".to_string(), json!(expression_label.as_str())),
        ("poseCount".to_string(), json!(expression_count)),
        ("poseList".to_string(), json!(expressions.as_str())),
        ("spriteType".to_string(), json!(plan.sprite_type.as_str())),
        ("cols".to_string(), json!(plan.cols)),
        ("rows".to_string(), json!(plan.rows)),
        ("sheetWidth".to_string(), json!(plan.sheet_width)),
        ("sheetHeight".to_string(), json!(plan.sheet_height)),
        ("cellWidth".to_string(), json!(plan.cell_width)),
        ("cellHeight".to_string(), json!(plan.cell_height)),
        ("cellCount".to_string(), json!(cell_count)),
    ]);
    let default_prompt = context
        .get("defaultPrompt")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    prompt_overrides::resolve_registered_prompt_override(state, key, &context, default_prompt)
}

fn transparent_prompt(prompt: String, body: &Value, model: &str) -> String {
    if !body
        .get("nativeTransparentPng")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        return prompt;
    }
    let cleanup_friendly = is_gpt_image_2_model(model);
    let replacement = if cleanup_friendly {
        "no background, png format. If transparent output is unsupported, use a perfectly flat pure white #ffffff background with no shadows, gradients, scenery, floor line, or texture behind the character"
    } else {
        "no background, png format"
    };
    let mut updated = prompt
        .replace("solid white studio background", replacement)
        .replace("solid white background", replacement)
        .replace("plain white background", replacement)
        .replace("white studio background", replacement)
        .replace("white background", replacement);
    let lower = updated.to_ascii_lowercase();
    let has_transparent_instruction = lower.contains("no background")
        || lower.contains("transparent background")
        || lower.contains("transparent png")
        || lower.contains("png format");
    if updated == prompt && !has_transparent_instruction {
        updated.push_str(", ");
        updated.push_str(replacement);
    } else if cleanup_friendly && !lower.contains("flat pure white") && has_transparent_instruction
    {
        updated.push_str(". If transparent output is unsupported, use a perfectly flat pure white #ffffff background with no shadows, gradients, scenery, floor line, or texture behind the character");
    }
    updated
}

fn sprite_prompt_review_id(kind: &str, sprite_type: &str, label: &str) -> String {
    let normalized = label
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, ',' | '_' | '-') {
                ch
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .chars()
        .take(120)
        .collect::<String>();
    format!(
        "sprite:{}:{kind}:{}",
        if sprite_type.is_empty() {
            "expressions"
        } else {
            sprite_type
        },
        if normalized.is_empty() {
            "request"
        } else {
            &normalized
        }
    )
}

fn sprite_decode_limits() -> Limits {
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SPRITE_IMAGE_DIMENSION);
    limits.max_image_height = Some(MAX_SPRITE_IMAGE_DIMENSION);
    limits.max_alloc = Some(MAX_SPRITE_IMAGE_ALLOC_BYTES);
    limits
}

fn decode_sprite_image(bytes: &[u8]) -> AppResult<DynamicImage> {
    let (width, height) = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(AppError::from)?
        .into_dimensions()
        .map_err(image_error)?;
    let pixels = u64::from(width) * u64::from(height);
    if width > MAX_SPRITE_IMAGE_DIMENSION
        || height > MAX_SPRITE_IMAGE_DIMENSION
        || pixels > MAX_SPRITE_IMAGE_PIXELS
    {
        return Err(AppError::invalid_input(
            "Sprite image dimensions are too large",
        ));
    }
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(AppError::from)?;
    reader.limits(sprite_decode_limits());
    reader.decode().map_err(image_error)
}

fn slice_sprite_sheet(sheet_base64: &str, plan: &SpritePlan) -> AppResult<Vec<Value>> {
    let bytes = general_purpose::STANDARD
        .decode(extract_base64_image_data(sheet_base64))
        .map_err(|error| {
            AppError::invalid_input(format!("Invalid generated sheet image: {error}"))
        })?;
    let image = decode_sprite_image(&bytes)?;
    let (width, height) = image.dimensions();
    let cell_width = width / plan.cols.max(1);
    let cell_height = height / plan.rows.max(1);
    let mut cells = Vec::new();
    for row in 0..plan.rows {
        for col in 0..plan.cols {
            let index = (row * plan.cols + col) as usize;
            if index >= plan.expressions.len() {
                break;
            }
            let crop = image.crop_imm(col * cell_width, row * cell_height, cell_width, cell_height);
            cells.push(json!({
                "expression": plan.expressions[index],
                "base64": encode_png_base64(crop)?
            }));
        }
    }
    Ok(cells)
}

fn cleanup_file_to_png(
    state: &AppState,
    path: &Path,
    strength: u8,
    requested_engine: &str,
) -> AppResult<SpriteCleanupOutput> {
    let bytes = fs::read(path)?;
    cleanup_image_bytes(state, &bytes, strength, requested_engine)
}

fn cleanup_image_base64(
    state: &AppState,
    value: &str,
    strength: u8,
    requested_engine: &str,
) -> AppResult<SpriteCleanupOutput> {
    cleanup_image_base64_with_timeout(state, value, strength, requested_engine, None)
}

async fn cleanup_image_base64_for_generation(
    state: &AppState,
    value: String,
    strength: u8,
    requested_engine: String,
    deadline: SpriteGenerationDeadline,
) -> AppResult<SpriteCleanupOutput> {
    let remaining = deadline.remaining()?;
    let state = state.clone();
    let handle = tokio::task::spawn_blocking(move || {
        let cleanup_timeout = deadline.remaining()?;
        cleanup_image_base64_with_timeout(
            &state,
            &value,
            strength,
            &requested_engine,
            Some(cleanup_timeout),
        )
    });

    match tokio::time::timeout(remaining, handle).await {
        Ok(joined) => match joined.map_err(|error| {
            AppError::new(
                "sprite_cleanup_failed",
                format!("Sprite cleanup task failed: {error}"),
            )
        })? {
            Ok(output) => Ok(output),
            Err(error) if error.code == "backgroundremover_timeout" => {
                Err(sprite_generation_timeout_error(deadline.timeout()))
            }
            Err(error) => Err(error),
        },
        Err(_) => Err(sprite_generation_timeout_error(deadline.timeout())),
    }
}

fn cleanup_image_base64_with_timeout(
    state: &AppState,
    value: &str,
    strength: u8,
    requested_engine: &str,
    backgroundremover_timeout_override: Option<Duration>,
) -> AppResult<SpriteCleanupOutput> {
    let bytes = general_purpose::STANDARD
        .decode(extract_base64_image_data(value))
        .map_err(|error| AppError::invalid_input(format!("Invalid base64 image: {error}")))?;
    cleanup_image_bytes_with_timeout(
        state,
        &bytes,
        strength,
        requested_engine,
        backgroundremover_timeout_override,
    )
}

fn cleanup_image_bytes(
    state: &AppState,
    bytes: &[u8],
    strength: u8,
    requested_engine: &str,
) -> AppResult<SpriteCleanupOutput> {
    cleanup_image_bytes_with_timeout(state, bytes, strength, requested_engine, None)
}

fn cleanup_image_bytes_with_timeout(
    state: &AppState,
    bytes: &[u8],
    strength: u8,
    requested_engine: &str,
    backgroundremover_timeout_override: Option<Duration>,
) -> AppResult<SpriteCleanupOutput> {
    #[cfg(test)]
    sprite_cleanup_test_delay();

    if requested_engine != "builtin" {
        if let Some(bytes) = try_remove_background_with_backgroundremover(
            state,
            bytes,
            requested_engine == "backgroundremover",
            backgroundremover_timeout_override,
        )? {
            return Ok(SpriteCleanupOutput {
                bytes,
                engine: "backgroundremover".to_string(),
            });
        }
    }
    let image = decode_sprite_image(bytes)?;
    Ok(SpriteCleanupOutput {
        bytes: encode_png(cleanup_image(image, strength))?,
        engine: "builtin".to_string(),
    })
}

fn cleanup_image(image: DynamicImage, strength: u8) -> DynamicImage {
    let mut rgba = image.to_rgba8();
    let (width, height) = rgba.dimensions();
    if width == 0 || height == 0 {
        return DynamicImage::ImageRgba8(rgba);
    }

    let matte = estimate_border_matte(&rgba, strength);
    let pixel_count = (width as usize).saturating_mul(height as usize);
    let mut matte_mask = vec![false; pixel_count];
    let mut queue = VecDeque::new();
    let strength_f = strength.min(100) as f32;
    let hard_cutoff = 14.0 + (strength_f / 100.0) * 32.0;
    let soft_cutoff = hard_cutoff + 30.0 + (strength_f / 100.0) * 42.0;
    let halo_cutoff = soft_cutoff + 12.0 + (strength_f / 100.0) * 18.0;
    let matte_luma = rgb_luma(matte);
    let luma_floor = 178.0_f32.max(matte_luma - (30.0 + strength_f * 0.46));
    let spread_limit = 18.0 + (strength_f / 100.0) * 38.0;

    for x in 0..width {
        enqueue_matte_candidate(
            &rgba,
            &mut matte_mask,
            &mut queue,
            width,
            x,
            0,
            matte,
            soft_cutoff,
            luma_floor,
            spread_limit,
        );
        enqueue_matte_candidate(
            &rgba,
            &mut matte_mask,
            &mut queue,
            width,
            x,
            height - 1,
            matte,
            soft_cutoff,
            luma_floor,
            spread_limit,
        );
    }
    for y in 0..height {
        enqueue_matte_candidate(
            &rgba,
            &mut matte_mask,
            &mut queue,
            width,
            0,
            y,
            matte,
            soft_cutoff,
            luma_floor,
            spread_limit,
        );
        enqueue_matte_candidate(
            &rgba,
            &mut matte_mask,
            &mut queue,
            width,
            width - 1,
            y,
            matte,
            soft_cutoff,
            luma_floor,
            spread_limit,
        );
    }
    drain_matte_queue(
        &rgba,
        &mut matte_mask,
        &mut queue,
        width,
        height,
        matte,
        soft_cutoff,
        luma_floor,
        spread_limit,
    );

    let strict_cutoff = (hard_cutoff + 22.0).min(soft_cutoff * 0.88);
    let mut row_counts = vec![0u32; height as usize];
    let mut col_counts = vec![0u32; width as usize];
    for y in 0..height {
        for x in 0..width {
            let index = pixel_index(width, x, y);
            if matte_mask[index] {
                continue;
            }
            if is_matte_candidate(
                &rgba,
                x,
                y,
                matte,
                strict_cutoff,
                luma_floor + 10.0,
                spread_limit - 8.0,
            ) {
                row_counts[y as usize] += 1;
                col_counts[x as usize] += 1;
            }
        }
    }
    let broad_row_threshold = width as f32 * 0.34;
    let broad_col_threshold = height as f32 * 0.34;
    for y in 0..height {
        for x in 0..width {
            let index = pixel_index(width, x, y);
            if matte_mask[index] {
                continue;
            }
            let is_broad_axis = row_counts[y as usize] as f32 >= broad_row_threshold
                || col_counts[x as usize] as f32 >= broad_col_threshold;
            if is_broad_axis
                && is_matte_candidate(
                    &rgba,
                    x,
                    y,
                    matte,
                    strict_cutoff,
                    luma_floor + 10.0,
                    spread_limit - 8.0,
                )
            {
                matte_mask[index] = true;
                queue.push_back(index);
            }
        }
    }
    drain_matte_queue(
        &rgba,
        &mut matte_mask,
        &mut queue,
        width,
        height,
        matte,
        soft_cutoff,
        luma_floor,
        spread_limit,
    );

    let original = rgba.clone();
    for y in 0..height {
        for x in 0..width {
            let index = pixel_index(width, x, y);
            let pixel = rgba.get_pixel_mut(x, y);
            let Rgba([r, g, b, a]) = *pixel;
            if matte_mask[index] {
                *pixel = Rgba([r, g, b, 0]);
                continue;
            }
            let matte_neighbors = matte_neighbor_weight(&matte_mask, width, height, x, y);
            if matte_neighbors <= 0.0 {
                continue;
            }
            let distance = rgb_distance(read_rgb(&original, x, y), matte);
            if distance > halo_cutoff {
                continue;
            }
            let fade = 1.0
                - ((distance - hard_cutoff) / (halo_cutoff - hard_cutoff).max(1.0)).clamp(0.0, 1.0);
            let cleanup_weight = fade * (matte_neighbors / 3.2).clamp(0.0, 1.0);
            if cleanup_weight <= 0.0 {
                continue;
            }
            if let Some(neighbor) =
                foreground_neighbor_color(&original, &matte_mask, width, height, x, y)
            {
                let blend = (cleanup_weight * (0.55 + strength_f / 400.0)).clamp(0.0, 1.0);
                *pixel = Rgba([
                    lerp_u8(r, neighbor.0, blend),
                    lerp_u8(g, neighbor.1, blend),
                    lerp_u8(b, neighbor.2, blend),
                    ((a as f32) * (1.0 - cleanup_weight * (0.18 + strength_f / 280.0))).round()
                        as u8,
                ]);
            }
        }
    }
    DynamicImage::ImageRgba8(rgba)
}

fn pixel_index(width: u32, x: u32, y: u32) -> usize {
    (y as usize * width as usize) + x as usize
}

fn read_rgb(image: &RgbaImage, x: u32, y: u32) -> (u8, u8, u8) {
    let Rgba([r, g, b, _]) = *image.get_pixel(x, y);
    (r, g, b)
}

fn rgb_luma(color: (u8, u8, u8)) -> f32 {
    color.0 as f32 * 0.2126 + color.1 as f32 * 0.7152 + color.2 as f32 * 0.0722
}

fn rgb_spread(color: (u8, u8, u8)) -> f32 {
    let max = color.0.max(color.1).max(color.2) as f32;
    let min = color.0.min(color.1).min(color.2) as f32;
    max - min
}

fn rgb_distance(a: (u8, u8, u8), b: (u8, u8, u8)) -> f32 {
    ((a.0 as f32 - b.0 as f32).powi(2)
        + (a.1 as f32 - b.1 as f32).powi(2)
        + (a.2 as f32 - b.2 as f32).powi(2))
    .sqrt()
}

fn estimate_border_matte(image: &RgbaImage, strength: u8) -> (u8, u8, u8) {
    let (width, height) = image.dimensions();
    let step = (width.min(height) / 96).max(1);
    let mut red = Vec::new();
    let mut green = Vec::new();
    let mut blue = Vec::new();
    let mut accept = |x: u32, y: u32| {
        let Rgba([r, g, b, a]) = *image.get_pixel(x, y);
        if a <= 4 {
            return;
        }
        let color = (r, g, b);
        if rgb_luma(color) < 172.0 - strength as f32 * 0.18
            || rgb_spread(color) > 38.0 + strength as f32 * 0.3
        {
            return;
        }
        red.push(r);
        green.push(g);
        blue.push(b);
    };
    let mut x = 0;
    while x < width {
        accept(x, 0);
        accept(x, height - 1);
        x = x.saturating_add(step);
    }
    let mut y = 0;
    while y < height {
        accept(0, y);
        accept(width - 1, y);
        y = y.saturating_add(step);
    }
    (
        median_u8(red, 255),
        median_u8(green, 255),
        median_u8(blue, 255),
    )
}

fn median_u8(mut values: Vec<u8>, fallback: u8) -> u8 {
    if values.is_empty() {
        return fallback;
    }
    values.sort_unstable();
    values[values.len() / 2]
}

fn is_matte_candidate(
    image: &RgbaImage,
    x: u32,
    y: u32,
    matte: (u8, u8, u8),
    cutoff: f32,
    luma_floor: f32,
    spread_limit: f32,
) -> bool {
    let Rgba([r, g, b, a]) = *image.get_pixel(x, y);
    if a <= 4 {
        return true;
    }
    let color = (r, g, b);
    rgb_luma(color) >= luma_floor
        && rgb_spread(color) <= spread_limit.max(0.0)
        && rgb_distance(color, matte) <= cutoff
}

#[allow(clippy::too_many_arguments)]
fn enqueue_matte_candidate(
    image: &RgbaImage,
    matte_mask: &mut [bool],
    queue: &mut VecDeque<usize>,
    width: u32,
    x: u32,
    y: u32,
    matte: (u8, u8, u8),
    cutoff: f32,
    luma_floor: f32,
    spread_limit: f32,
) {
    let index = pixel_index(width, x, y);
    if matte_mask[index]
        || !is_matte_candidate(image, x, y, matte, cutoff, luma_floor, spread_limit)
    {
        return;
    }
    matte_mask[index] = true;
    queue.push_back(index);
}

#[allow(clippy::too_many_arguments)]
fn drain_matte_queue(
    image: &RgbaImage,
    matte_mask: &mut [bool],
    queue: &mut VecDeque<usize>,
    width: u32,
    height: u32,
    matte: (u8, u8, u8),
    cutoff: f32,
    luma_floor: f32,
    spread_limit: f32,
) {
    while let Some(index) = queue.pop_front() {
        let x = (index % width as usize) as u32;
        let y = (index / width as usize) as u32;
        if x > 0 {
            enqueue_matte_candidate(
                image,
                matte_mask,
                queue,
                width,
                x - 1,
                y,
                matte,
                cutoff,
                luma_floor,
                spread_limit,
            );
        }
        if x + 1 < width {
            enqueue_matte_candidate(
                image,
                matte_mask,
                queue,
                width,
                x + 1,
                y,
                matte,
                cutoff,
                luma_floor,
                spread_limit,
            );
        }
        if y > 0 {
            enqueue_matte_candidate(
                image,
                matte_mask,
                queue,
                width,
                x,
                y - 1,
                matte,
                cutoff,
                luma_floor,
                spread_limit,
            );
        }
        if y + 1 < height {
            enqueue_matte_candidate(
                image,
                matte_mask,
                queue,
                width,
                x,
                y + 1,
                matte,
                cutoff,
                luma_floor,
                spread_limit,
            );
        }
    }
}

fn matte_neighbor_weight(matte_mask: &[bool], width: u32, height: u32, x: u32, y: u32) -> f32 {
    let mut weight = 0.0;
    for y_offset in -1..=1 {
        for x_offset in -1..=1 {
            if x_offset == 0 && y_offset == 0 {
                continue;
            }
            let Some(sample_x) = x.checked_add_signed(x_offset) else {
                continue;
            };
            let Some(sample_y) = y.checked_add_signed(y_offset) else {
                continue;
            };
            if sample_x >= width || sample_y >= height {
                continue;
            }
            if matte_mask[pixel_index(width, sample_x, sample_y)] {
                weight += if x_offset == 0 || y_offset == 0 {
                    1.0
                } else {
                    0.7
                };
            }
        }
    }
    weight
}

fn foreground_neighbor_color(
    image: &RgbaImage,
    matte_mask: &[bool],
    width: u32,
    height: u32,
    x: u32,
    y: u32,
) -> Option<(u8, u8, u8)> {
    let mut red = 0.0;
    let mut green = 0.0;
    let mut blue = 0.0;
    let mut total = 0.0;
    for radius in 1..=4 {
        for y_offset in -radius..=radius {
            for x_offset in -radius..=radius {
                let Some(sample_x) = x.checked_add_signed(x_offset) else {
                    continue;
                };
                let Some(sample_y) = y.checked_add_signed(y_offset) else {
                    continue;
                };
                if sample_x >= width || sample_y >= height {
                    continue;
                }
                if matte_mask[pixel_index(width, sample_x, sample_y)] {
                    continue;
                }
                let Rgba([r, g, b, a]) = *image.get_pixel(sample_x, sample_y);
                if a <= 16 {
                    continue;
                }
                let distance = ((x_offset * x_offset + y_offset * y_offset) as f32)
                    .sqrt()
                    .max(1.0);
                let weight = (a as f32 / 255.0) / distance;
                red += r as f32 * weight;
                green += g as f32 * weight;
                blue += b as f32 * weight;
                total += weight;
            }
        }
        if total > 0.0 {
            break;
        }
    }
    (total > 0.0).then(|| {
        (
            (red / total).round().clamp(0.0, 255.0) as u8,
            (green / total).round().clamp(0.0, 255.0) as u8,
            (blue / total).round().clamp(0.0, 255.0) as u8,
        )
    })
}

fn lerp_u8(from: u8, to: u8, amount: f32) -> u8 {
    (from as f32 + (to as f32 - from as f32) * amount)
        .round()
        .clamp(0.0, 255.0) as u8
}

fn encode_png_base64(image: DynamicImage) -> AppResult<String> {
    Ok(general_purpose::STANDARD.encode(encode_png(image)?))
}

fn encode_png(image: DynamicImage) -> AppResult<Vec<u8>> {
    let mut cursor = Cursor::new(Vec::new());
    image
        .write_to(&mut cursor, ImageFormat::Png)
        .map_err(image_error)?;
    Ok(cursor.into_inner())
}

fn decode_image_value(value: &str) -> AppResult<(Vec<u8>, String)> {
    let (mime, bytes) = decode_image_payload(value, "image")?;
    let ext = extension_for_image_mime(&mime).unwrap_or("png");
    Ok((bytes, ext.to_string()))
}

fn extract_base64_image_data(value: &str) -> &str {
    value
        .split_once(',')
        .map(|(_, data)| data)
        .unwrap_or(value)
        .trim()
}

fn sprite_info_from_path(
    path: &Path,
    owner_kind: SpriteOwnerKind,
    owner_id: &str,
) -> AppResult<Value> {
    let filename = file_name(path)?;
    let expression = expression_from_path(path);
    let metadata = fs::metadata(path)?;
    let cache_key = sprite_cache_key(&metadata);
    let mut url = file_path_asset_url(path);
    url.push_str("?v=");
    url.push_str(&cache_key);
    Ok(json!({
        "expression": expression,
        "filename": filename,
        "absolutePath": path.to_string_lossy(),
        "ownerId": owner_id,
        "ownerType": owner_kind.as_str(),
        "size": metadata.len(),
        "cacheKey": cache_key,
        "url": url
    }))
}

fn sprite_cache_key(metadata: &fs::Metadata) -> String {
    metadata
        .modified()
        .ok()
        .and_then(|modified| modified.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis().to_string())
        .unwrap_or_else(|| metadata.len().to_string())
}

fn list_sprites_for_dir(
    dir: &Path,
    owner_kind: SpriteOwnerKind,
    owner_id: &str,
) -> AppResult<Value> {
    let mut items = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_file() || !is_sprite_file(&path) {
            continue;
        }
        items.push(sprite_info_from_path(&path, owner_kind, owner_id)?);
    }
    items.sort_by(|a, b| {
        a.get("expression")
            .and_then(Value::as_str)
            .unwrap_or("")
            .cmp(b.get("expression").and_then(Value::as_str).unwrap_or(""))
    });
    Ok(Value::Array(items))
}

fn sprite_cleanup_restore_points_dir(sprite_dir: &Path) -> PathBuf {
    sprite_dir.join(SPRITE_CLEANUP_RESTORE_POINTS_DIR)
}

fn cleanup_restore_point_created_millis(id: &str) -> Option<u128> {
    let (prefix, suffix) = id.split_once('-')?;
    if prefix.is_empty() || suffix.is_empty() {
        return None;
    }
    prefix.parse::<u128>().ok()
}

fn collect_sprite_cleanup_restore_points(sprite_dir: &Path) -> Vec<SpriteCleanupRestorePoint> {
    let restore_points_dir = sprite_cleanup_restore_points_dir(sprite_dir);
    if !restore_points_dir.exists() {
        return Vec::new();
    }

    let entries = match fs::read_dir(&restore_points_dir) {
        Ok(entries) => entries,
        Err(error) => {
            log::warn!(
                "could not inspect sprite cleanup restore points at {}: {error}",
                restore_points_dir.display()
            );
            return Vec::new();
        }
    };

    let mut points = Vec::new();
    for entry in entries {
        let entry = match entry {
            Ok(entry) => entry,
            Err(error) => {
                log::warn!(
                    "could not inspect sprite cleanup restore point entry under {}: {error}",
                    restore_points_dir.display()
                );
                continue;
            }
        };
        match entry.file_type() {
            Ok(file_type) if file_type.is_dir() => {}
            Ok(_) => continue,
            Err(error) => {
                log::warn!(
                    "could not inspect sprite cleanup restore point at {}: {error}",
                    entry.path().display()
                );
                continue;
            }
        }
        let id = entry.file_name().to_string_lossy().to_string();
        let Some(created_millis) = cleanup_restore_point_created_millis(&id) else {
            continue;
        };
        points.push(SpriteCleanupRestorePoint {
            id,
            created_millis,
            path: entry.path(),
        });
    }
    points
}

fn prune_sprite_cleanup_restore_points(
    sprite_dir: &Path,
    keep_latest: usize,
    protected_restore_point_id: Option<&str>,
) {
    let mut points = collect_sprite_cleanup_restore_points(sprite_dir);
    if points.len() <= keep_latest {
        return;
    }

    points.sort_by(|a, b| {
        b.created_millis
            .cmp(&a.created_millis)
            .then_with(|| b.id.cmp(&a.id))
    });

    let mut keep_ids = protected_restore_point_id
        .map(|id| vec![id.to_string()])
        .unwrap_or_default();
    for point in &points {
        if keep_ids.len() >= keep_latest {
            break;
        }
        if keep_ids.iter().any(|id| id == &point.id) {
            continue;
        }
        keep_ids.push(point.id.clone());
    }

    for point in points {
        if keep_ids.iter().any(|id| id == &point.id) {
            continue;
        }
        if let Err(error) = fs::remove_dir_all(&point.path) {
            log::warn!(
                "could not prune sprite cleanup restore point {} at {}: {error}",
                point.id,
                point.path.display()
            );
        }
    }
}

fn sprites_dir(
    state: &AppState,
    owner_kind: SpriteOwnerKind,
    owner_id: &str,
) -> AppResult<PathBuf> {
    validate_safe_segment(owner_id, owner_kind.owner_label())?;
    if owner_kind == SpriteOwnerKind::Character && owner_id.eq_ignore_ascii_case("personas") {
        return Err(AppError::invalid_input("Invalid character id"));
    }
    match owner_kind {
        SpriteOwnerKind::Character => Ok(state.data_dir.join("sprites").join(owner_id)),
        SpriteOwnerKind::Persona => {
            migrate_legacy_persona_sprites_if_unambiguous(state, owner_id)?;
            Ok(persona_sprites_dir(state, owner_id))
        }
    }
}

fn persona_sprites_dir(state: &AppState, persona_id: &str) -> PathBuf {
    state
        .data_dir
        .join("sprites")
        .join("personas")
        .join(persona_id)
}

/// Best-effort removal of an owner's entire sprite directory on entity delete.
/// Mirrors the avatar-cleanup pattern: failures are logged, never propagated, so a
/// missing or locked sprite dir can't block the delete.
///
/// Resolves the canonical sprite directory WITHOUT running legacy migration: destructive
/// cleanup must not depend on migration succeeding (a migration error would otherwise leak the
/// namespaced dir), and it must never remove the legacy `sprites/<id>` path for a persona, since
/// that path can belong to a character that shares the id. The owner id is validated first so a
/// malformed value can't escape the sprites tree.
pub(crate) fn remove_owned_sprite_dir(
    state: &AppState,
    owner_kind: SpriteOwnerKind,
    owner_id: &str,
) {
    if validate_safe_segment(owner_id, owner_kind.owner_label()).is_err() {
        return;
    }
    if owner_kind == SpriteOwnerKind::Character && owner_id.eq_ignore_ascii_case("personas") {
        return;
    }
    let sprites_root = state.data_dir.join("sprites");
    let Ok(canonical_sprites_root) = fs::canonicalize(&sprites_root) else {
        return;
    };
    let dir = match owner_kind {
        SpriteOwnerKind::Character => sprites_root.join(owner_id),
        SpriteOwnerKind::Persona => persona_sprites_dir(state, owner_id),
    };
    if !dir.exists() {
        return;
    }
    if fs::symlink_metadata(&dir)
        .map(|meta| meta.file_type().is_symlink())
        .unwrap_or(true)
    {
        return;
    }
    let Ok(canonical_dir) = fs::canonicalize(&dir) else {
        return;
    };
    if !canonical_dir.starts_with(&canonical_sprites_root)
        || canonical_dir == canonical_sprites_root
    {
        return;
    }
    if let Err(error) = fs::remove_dir_all(&canonical_dir) {
        log::warn!(
            "could not remove {} sprite directory at {}: {error}",
            owner_kind.as_str(),
            canonical_dir.display()
        );
    }
}

fn legacy_persona_sprites_dir(state: &AppState, persona_id: &str) -> PathBuf {
    state.data_dir.join("sprites").join(persona_id)
}

fn migrate_legacy_persona_sprites_if_unambiguous(
    state: &AppState,
    persona_id: &str,
) -> AppResult<()> {
    let legacy_dir = legacy_persona_sprites_dir(state, persona_id);
    let persona_namespace_dir = state.data_dir.join("sprites").join("personas");
    if legacy_dir == persona_namespace_dir
        || !legacy_dir.exists()
        || state.storage.get("characters", persona_id)?.is_some()
    {
        return Ok(());
    }

    let next_dir = persona_sprites_dir(state, persona_id);
    if next_dir.exists() {
        move_directory_contents_without_overwrite(&legacy_dir, &next_dir)?;
    } else {
        if let Some(parent) = next_dir.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::rename(&legacy_dir, &next_dir)?;
    }
    Ok(())
}

fn move_directory_contents_without_overwrite(src_dir: &Path, dst_dir: &Path) -> AppResult<()> {
    fs::create_dir_all(dst_dir)?;
    ensure_directory_merge_has_no_conflicts(src_dir, dst_dir)?;

    for entry in fs::read_dir(src_dir)? {
        let entry = entry?;
        let src_path = entry.path();
        let dst_path = dst_dir.join(entry.file_name());

        if dst_path.exists() {
            return Err(AppError::invalid_input(format!(
                "Persona sprite migration destination already exists: {}",
                dst_path.display()
            )));
        }

        if entry.file_type()?.is_dir() {
            fs::create_dir_all(&dst_path)?;
            move_directory_contents_without_overwrite(&src_path, &dst_path)?;
        } else {
            fs::rename(&src_path, &dst_path)?;
        }
    }

    fs::remove_dir_all(src_dir)?;
    Ok(())
}

fn ensure_directory_merge_has_no_conflicts(src_dir: &Path, dst_dir: &Path) -> AppResult<()> {
    for entry in fs::read_dir(src_dir)? {
        let entry = entry?;
        let dst_path = dst_dir.join(entry.file_name());

        if dst_path.exists() {
            return Err(AppError::invalid_input(format!(
                "Persona sprite migration destination already exists: {}",
                dst_path.display()
            )));
        }
    }

    Ok(())
}

fn sprite_file_paths(dir: &Path) -> AppResult<Vec<PathBuf>> {
    let mut paths = Vec::new();
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if path.is_file() && is_sprite_file(&path) {
            paths.push(path);
        }
    }
    Ok(paths)
}

fn file_name(path: &Path) -> AppResult<String> {
    path.file_name()
        .and_then(|value| value.to_str())
        .map(ToOwned::to_owned)
        .ok_or_else(|| AppError::invalid_input("Invalid sprite filename"))
}

fn expression_from_path(path: &Path) -> String {
    path.file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_string()
}

fn is_sprite_file(path: &Path) -> bool {
    extension(path).is_some_and(|ext| SPRITE_EXTENSIONS.contains(&ext.as_str()))
}

fn is_cleanup_file(path: &Path) -> bool {
    extension(path).is_some_and(|ext| CLEANUP_EXTENSIONS.contains(&ext.as_str()))
}

fn cleanup_file_rejection_message(path: &Path) -> &'static str {
    if extension(path).is_some_and(|ext| ext == "avif") {
        return "AVIF sprites are supported for storage, but background cleanup does not support AVIF yet";
    }
    "Only PNG, JPEG, and WEBP sprites can be background-cleaned"
}

fn extension(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
}

fn normalize_sprite_expression(raw: &str) -> String {
    raw.trim()
        .to_ascii_lowercase()
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .collect()
}

fn cleanup_strength(body: &Value) -> u8 {
    body.get("cleanupStrength")
        .and_then(Value::as_u64)
        .unwrap_or(35)
        .min(100) as u8
}

fn cleanup_engine(body: &Value) -> String {
    match body
        .get("engine")
        .and_then(Value::as_str)
        .unwrap_or("auto")
        .to_ascii_lowercase()
        .as_str()
    {
        "backgroundremover" | "background-remover" | "ai" => "backgroundremover".to_string(),
        "builtin" | "built-in" | "matte" | "white" => "builtin".to_string(),
        _ => "auto".to_string(),
    }
}

fn env_bool(name: &str) -> bool {
    env::var(name)
        .ok()
        .map(|value| {
            matches!(
                value.trim().to_ascii_lowercase().as_str(),
                "1" | "true" | "yes" | "on"
            )
        })
        .unwrap_or(false)
}

#[cfg(test)]
fn sprite_cleanup_test_delay() {
    if let Ok(value) = env::var("SPRITE_CLEANUP_TEST_DELAY_MS") {
        if let Ok(delay_ms) = value.trim().parse::<u64>() {
            if delay_ms > 0 {
                thread::sleep(Duration::from_millis(delay_ms));
            }
        }
    }
}

fn backgroundremover_timeout() -> Duration {
    env::var("BACKGROUNDREMOVER_TIMEOUT_MS")
        .ok()
        .and_then(|value| value.trim().parse::<u64>().ok())
        .filter(|value| *value > 0)
        .map(Duration::from_millis)
        .unwrap_or_else(|| Duration::from_millis(BACKGROUNDREMOVER_DEFAULT_TIMEOUT_MS))
}

fn sprite_generation_timeout() -> Duration {
    env::var("SPRITE_GENERATION_TIMEOUT_MS")
        .or_else(|_| env::var("IMAGE_GEN_TIMEOUT_MS"))
        .ok()
        .and_then(|value| value.trim().parse::<u64>().ok())
        .filter(|value| *value > 0)
        .map(Duration::from_millis)
        .unwrap_or_else(|| Duration::from_millis(SPRITE_GENERATION_DEFAULT_TIMEOUT_MS))
}

impl SpriteGenerationDeadline {
    fn new(timeout: Duration) -> Self {
        Self {
            started: Instant::now(),
            timeout,
        }
    }

    fn timeout(self) -> Duration {
        self.timeout
    }

    fn remaining(self) -> AppResult<Duration> {
        let remaining = self.timeout.saturating_sub(self.started.elapsed());
        if remaining.is_zero() {
            Err(sprite_generation_timeout_error(self.timeout))
        } else {
            Ok(remaining)
        }
    }
}

fn sprite_generation_timeout_error(timeout: Duration) -> AppError {
    AppError::new(
        "sprite_generation_timeout",
        format!(
            "Sprite generation timed out after {} seconds",
            timeout.as_secs()
        ),
    )
}

fn sprite_generation_timeout_for_request(state: &AppState, body: &Value) -> AppResult<Duration> {
    let connection_id = required_string(body, "connectionId")?;
    let connection = connection_secrets::connection_for_runtime(state, connection_id)?;
    let plan = build_sprite_plan(body, Some(&connection));
    let sequential_calls = if plan.should_generate_individually() {
        plan.expressions.len().max(1) as u32
    } else {
        1
    };
    Ok(sprite_generation_timeout().saturating_mul(sequential_calls))
}

fn preferred_background_removal_engine() -> String {
    let raw = env::var("SPRITE_BACKGROUND_REMOVAL_ENGINE")
        .or_else(|_| env::var("BACKGROUND_REMOVAL_ENGINE"))
        .unwrap_or_else(|_| "auto".to_string())
        .trim()
        .to_ascii_lowercase();
    match raw.as_str() {
        "backgroundremover" | "background-remover" | "ai" => "backgroundremover".to_string(),
        "builtin" | "built-in" | "sharp" | "matte" | "white" => "builtin".to_string(),
        _ => "auto".to_string(),
    }
}

fn background_remover_runtime_dir(state: &AppState) -> PathBuf {
    state.data_dir.join("background-remover")
}

fn bundled_background_remover_roots(state: &AppState) -> Vec<PathBuf> {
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
    roots
}

fn platform_runtime_dirs(root: &Path) -> Vec<PathBuf> {
    let os = if cfg!(windows) {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "unknown"
    };
    let arch = if cfg!(target_arch = "x86_64") {
        "x64"
    } else if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "generic"
    };
    vec![
        root.join(format!("{os}-{arch}")),
        root.join(os),
        root.join("common"),
        root.to_path_buf(),
    ]
}

fn executable_exists(path: &Path) -> bool {
    path.is_file()
}

fn local_venv_executable(state: &AppState, name: &str) -> PathBuf {
    let venv = background_remover_runtime_dir(state).join(".venv");
    if cfg!(windows) {
        venv.join("Scripts").join(if name == "python" {
            "python.exe"
        } else {
            "backgroundremover.exe"
        })
    } else {
        venv.join("bin").join(name)
    }
}

fn path_executable_names(name: &str) -> Vec<String> {
    if !cfg!(windows) {
        return vec![name.to_string()];
    }
    env::var("PATHEXT")
        .unwrap_or_else(|_| ".EXE;.CMD;.BAT;.COM".to_string())
        .split(';')
        .filter_map(|ext| {
            let ext = ext.trim();
            (!ext.is_empty()).then(|| format!("{name}{}", ext.to_ascii_lowercase()))
        })
        .collect()
}

/// Where backgroundremover work and capture dirs go. Tests point this at a
/// scratch folder instead of changing the process-wide TMP/TEMP, which every
/// concurrently running test also reads.
fn backgroundremover_temp_root() -> PathBuf {
    #[cfg(test)]
    if let Some(root) = env::var_os("BACKGROUNDREMOVER_TEST_TEMP_ROOT") {
        return PathBuf::from(root);
    }
    env::temp_dir()
}

/// Tests override the search path here instead of clearing the process-wide
/// PATH, which would break every concurrently running test that spawns a process.
fn executable_search_path() -> Option<std::ffi::OsString> {
    #[cfg(test)]
    if let Some(path) = env::var_os("SPRITE_TEST_EXECUTABLE_PATH") {
        return Some(path);
    }
    env::var_os("PATH")
}

fn find_executable_on_path(name: &str) -> Option<PathBuf> {
    let path = executable_search_path()?;
    for entry in env::split_paths(&path) {
        for executable in path_executable_names(name) {
            let candidate = entry.join(executable);
            if executable_exists(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

fn bundled_runtime_executable(dir: &Path, name: &str) -> Option<PathBuf> {
    for executable in path_executable_names(name) {
        for parent in [dir.to_path_buf(), dir.join("bin"), dir.join("Scripts")] {
            let candidate = parent.join(&executable);
            if executable_exists(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

fn resolve_bundled_backgroundremover_command(state: &AppState) -> Option<BackgroundRemoverCommand> {
    for root in bundled_background_remover_roots(state) {
        for dir in platform_runtime_dirs(&root) {
            if let Some(command) = bundled_runtime_executable(&dir, "backgroundremover") {
                return Some(BackgroundRemoverCommand {
                    label: command.to_string_lossy().to_string(),
                    command,
                    args_prefix: Vec::new(),
                    source: "bundled",
                });
            }
            if let Some(command) = bundled_runtime_executable(&dir, "python") {
                return Some(BackgroundRemoverCommand {
                    label: format!("{} -m backgroundremover.cmd.cli", command.to_string_lossy()),
                    command,
                    args_prefix: vec!["-m".to_string(), "backgroundremover.cmd.cli".to_string()],
                    source: "bundled",
                });
            }
        }
    }
    None
}

fn resolve_backgroundremover_command(state: &AppState) -> Option<BackgroundRemoverCommand> {
    if let Some(command) = resolve_bundled_backgroundremover_command(state) {
        return Some(command);
    }
    if let Ok(command) = env::var("BACKGROUNDREMOVER_COMMAND") {
        let command = command.trim();
        if !command.is_empty() {
            return Some(BackgroundRemoverCommand {
                command: PathBuf::from(command),
                args_prefix: Vec::new(),
                label: command.to_string(),
                source: "env",
            });
        }
    }
    if let Ok(python) = env::var("BACKGROUNDREMOVER_PYTHON") {
        let python = python.trim();
        if !python.is_empty() {
            return Some(BackgroundRemoverCommand {
                command: PathBuf::from(python),
                args_prefix: vec!["-m".to_string(), "backgroundremover.cmd.cli".to_string()],
                label: format!("{python} -m backgroundremover.cmd.cli"),
                source: "env",
            });
        }
    }
    let local_cli = local_venv_executable(state, "backgroundremover");
    if executable_exists(&local_cli) {
        return Some(BackgroundRemoverCommand {
            label: local_cli.to_string_lossy().to_string(),
            command: local_cli,
            args_prefix: Vec::new(),
            source: "local",
        });
    }
    let local_python = local_venv_executable(state, "python");
    if executable_exists(&local_python) {
        return Some(BackgroundRemoverCommand {
            label: format!(
                "{} -m backgroundremover.cmd.cli",
                local_python.to_string_lossy()
            ),
            command: local_python,
            args_prefix: vec!["-m".to_string(), "backgroundremover.cmd.cli".to_string()],
            source: "local",
        });
    }
    find_executable_on_path("backgroundremover").map(|command| BackgroundRemoverCommand {
        label: command.to_string_lossy().to_string(),
        command,
        args_prefix: Vec::new(),
        source: "path",
    })
}

fn background_remover_status(state: &AppState) -> Value {
    let engine = preferred_background_removal_engine();
    let disabled = env_bool("BACKGROUNDREMOVER_DISABLED");
    let command = if disabled || engine == "builtin" {
        None
    } else {
        resolve_backgroundremover_command(state)
    };
    json!({
        "engine": engine,
        "installed": command.is_some(),
        "command": command.as_ref().map(|command| command.label.clone()),
        "source": command.as_ref().map(|command| command.source),
        "runtimeDir": background_remover_runtime_dir(state).to_string_lossy(),
        "reason": if disabled {
            Value::String("backgroundremover is disabled by BACKGROUNDREMOVER_DISABLED".to_string())
        } else if engine == "builtin" {
            Value::String("Built-in matte cleanup is forced by SPRITE_BACKGROUND_REMOVAL_ENGINE".to_string())
        } else if command.is_some() {
            Value::Null
        } else {
            Value::String("No bundled backgroundremover runtime was found for this platform. De-Koi will use built-in matte cleanup unless BACKGROUNDREMOVER_COMMAND/BACKGROUNDREMOVER_PYTHON or PATH provides backgroundremover.".to_string())
        }
    })
}

fn cleanup_engine_status(state: &AppState) -> Value {
    let engine = preferred_background_removal_engine();
    let background_remover = background_remover_status(state);
    let background_remover_installed = background_remover
        .get("installed")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let background_remover_reason = background_remover
        .get("reason")
        .cloned()
        .unwrap_or(Value::Null);
    let forced_background_remover = engine == "backgroundremover";
    let installed = !forced_background_remover || background_remover_installed;
    json!({
        "engine": engine,
        "installed": installed,
        "command": background_remover.get("command").cloned().unwrap_or(Value::Null),
        "source": if background_remover_installed {
            background_remover.get("source").cloned().unwrap_or(Value::Null)
        } else if installed {
            json!("builtin")
        } else {
            Value::Null
        },
        "runtimeDir": background_remover_runtime_dir(state).to_string_lossy(),
        "reason": if installed {
            if engine == "builtin" {
                background_remover_reason.clone().as_str().map_or_else(|| {
                    Value::String("Built-in matte cleanup is forced by SPRITE_BACKGROUND_REMOVAL_ENGINE".to_string())
                }, |_| background_remover_reason.clone())
            } else if background_remover_installed {
                Value::Null
            } else if background_remover_reason
                .as_str()
                .map(|reason| reason.contains("disabled"))
                .unwrap_or(false)
            {
                background_remover_reason.clone()
            } else {
                Value::String("Using built-in matte cleanup; no bundled or external backgroundremover runtime is available.".to_string())
            }
        } else {
            background_remover_reason.as_str().map_or_else(|| {
                Value::String("backgroundremover is required but unavailable.".to_string())
            }, |_| background_remover_reason.clone())
        }
    })
}

fn backgroundremover_process_output(
    mut process: Command,
    timeout: Duration,
) -> std::io::Result<BackgroundRemoverProcessOutput> {
    let capture_dir = BackgroundRemoverCaptureDir::create()?;
    let stdout_path = capture_dir.path().join("stdout.log");
    let stderr_path = capture_dir.path().join("stderr.log");
    process.stdout(Stdio::from(fs::File::create(&stdout_path)?));
    process.stderr(Stdio::from(fs::File::create(&stderr_path)?));
    configure_backgroundremover_process_tree(&mut process);
    let started = Instant::now();
    let mut child = process.spawn()?;
    let process_tree = BackgroundRemoverProcessTree::track(&child);
    loop {
        let status = match child.try_wait() {
            Ok(status) => status,
            Err(error) => {
                process_tree.kill(&mut child);
                let _ = child.wait();
                return Err(error);
            }
        };
        if let Some(status) = status {
            #[cfg(test)]
            if env_bool("BACKGROUNDREMOVER_TEST_DELETE_CAPTURE_STDOUT_BEFORE_READ") {
                let _ = fs::remove_file(&stdout_path);
            }
            let output = Output {
                status,
                stdout: fs::read(&stdout_path)?,
                stderr: fs::read(&stderr_path)?,
            };
            return Ok(BackgroundRemoverProcessOutput::Completed(output));
        }
        if started.elapsed() >= timeout {
            process_tree.kill(&mut child);
            let _ = child.wait();
            return Ok(BackgroundRemoverProcessOutput::TimedOut);
        }
        let remaining = timeout.saturating_sub(started.elapsed());
        thread::sleep(remaining.min(BACKGROUNDREMOVER_POLL_INTERVAL));
    }
}

#[cfg(unix)]
fn configure_backgroundremover_process_tree(process: &mut Command) {
    use std::os::unix::process::CommandExt;
    process.process_group(0);
}

#[cfg(not(unix))]
fn configure_backgroundremover_process_tree(_process: &mut Command) {}

/// The backgroundremover process and everything it starts. On Unix that is
/// its process group. On Windows it is a Job Object the child joins right after
/// spawning; processes it starts join the job too, so a timeout ends the whole
/// tree at once without running taskkill.
struct BackgroundRemoverProcessTree {
    #[cfg(windows)]
    job: Option<windows_job::Job>,
}

impl BackgroundRemoverProcessTree {
    #[cfg(windows)]
    fn track(child: &Child) -> Self {
        Self {
            job: windows_job::Job::assign(child),
        }
    }

    #[cfg(not(windows))]
    fn track(_child: &Child) -> Self {
        Self {}
    }

    #[cfg(unix)]
    fn kill(&self, child: &mut Child) {
        if let Ok(process_group_id) = i32::try_from(child.id()) {
            unix_process_group::kill_group(process_group_id);
        }
        let _ = child.kill();
    }

    #[cfg(windows)]
    fn kill(&self, child: &mut Child) {
        match &self.job {
            Some(job) => job.terminate(),
            None => {
                // The job could not be created or joined; fall back to
                // taskkill, without letting it open a console window.
                use std::os::windows::process::CommandExt;
                let pid = child.id().to_string();
                let _ = Command::new("taskkill")
                    .args(["/PID", &pid, "/T", "/F"])
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .creation_flags(0x08000000)
                    .status();
            }
        }
        let _ = child.kill();
    }

    #[cfg(not(any(unix, windows)))]
    fn kill(&self, child: &mut Child) {
        let _ = child.kill();
    }
}

#[cfg(unix)]
mod unix_process_group {
    use std::os::raw::c_int;

    const SIGKILL: c_int = 9;

    unsafe extern "C" {
        #[link_name = "kill"]
        fn unix_kill(pid: c_int, sig: c_int) -> c_int;
    }

    pub(super) fn kill_group(process_group_id: c_int) {
        if process_group_id <= 0 {
            return;
        }
        unsafe {
            let _ = unix_kill(-process_group_id, SIGKILL);
        }
    }
}

#[cfg(windows)]
mod windows_job {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;

    type Handle = *mut c_void;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateJobObjectW(attributes: *const c_void, name: *const u16) -> Handle;
        fn AssignProcessToJobObject(job: Handle, process: Handle) -> i32;
        fn TerminateJobObject(job: Handle, exit_code: u32) -> i32;
        fn CloseHandle(handle: Handle) -> i32;
    }

    /// An anonymous Job Object holding one child process and its descendants.
    pub(super) struct Job(Handle);

    impl Job {
        pub(super) fn assign(child: &Child) -> Option<Self> {
            let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
            if handle.is_null() {
                return None;
            }
            let job = Self(handle);
            let assigned =
                unsafe { AssignProcessToJobObject(job.0, child.as_raw_handle() as Handle) };
            (assigned != 0).then_some(job)
        }

        pub(super) fn terminate(&self) {
            unsafe {
                let _ = TerminateJobObject(self.0, 1);
            }
        }
    }

    impl Drop for Job {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

fn backgroundremover_failure_detail(output: &Output) -> String {
    [
        String::from_utf8_lossy(&output.stdout).to_string(),
        String::from_utf8_lossy(&output.stderr).to_string(),
    ]
    .into_iter()
    .filter(|value| !value.trim().is_empty())
    .collect::<Vec<_>>()
    .join("\n")
}

fn is_corrupt_backgroundremover_model_cache(detail: &str) -> bool {
    let detail = detail.to_ascii_lowercase();
    [
        "unpicklingerror",
        "invalid load key",
        "pickle data was truncated",
        "pytorchstreamreader",
        "failed finding central directory",
        "not a zip archive",
        "bad magic number",
        "unexpected eof",
        "file is corrupted",
        "corrupt model",
        "corrupted model",
    ]
    .iter()
    .any(|pattern| detail.contains(pattern))
}

fn clear_backgroundremover_managed_model_cache(model_dir: &Path) -> AppResult<()> {
    #[cfg(test)]
    if env_bool("BACKGROUNDREMOVER_TEST_FAIL_MANAGED_CACHE_CLEAR") {
        return Err(AppError::new(
            "backgroundremover_cache_clear_failed",
            "forced managed model cache clear failure",
        ));
    }
    if model_dir.exists() {
        fs::remove_dir_all(model_dir)?;
    }
    fs::create_dir_all(model_dir)?;
    Ok(())
}

fn backgroundremover_model_env_paths(model_dir: &Path) -> (PathBuf, PathBuf, PathBuf) {
    (
        env::var_os("U2NET_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| model_dir.to_path_buf()),
        env::var_os("U2NET_PATH")
            .map(PathBuf::from)
            .unwrap_or_else(|| model_dir.join("u2net.pth")),
        env::var_os("U2NETP_PATH")
            .map(PathBuf::from)
            .unwrap_or_else(|| model_dir.join("u2netp.pth")),
    )
}

fn backgroundremover_uses_managed_model_cache(model_dir: &Path) -> bool {
    let (home, u2net, u2netp) = backgroundremover_model_env_paths(model_dir);
    [home, u2net, u2netp]
        .iter()
        .any(|path| path.starts_with(model_dir))
}

fn run_backgroundremover_once(
    command: &BackgroundRemoverCommand,
    args: &[String],
    model_dir: &Path,
    output_path: &Path,
    timeout: Duration,
) -> Result<Option<Vec<u8>>, BackgroundRemoverFailure> {
    let (u2net_home, u2net_path, u2netp_path) = backgroundremover_model_env_paths(model_dir);
    let mut process = Command::new(&command.command);
    process.args(args).env(
        "KMP_DUPLICATE_LIB_OK",
        env::var("KMP_DUPLICATE_LIB_OK").unwrap_or_else(|_| "TRUE".to_string()),
    );
    process.env("U2NET_HOME", u2net_home);
    process.env("U2NET_PATH", u2net_path);
    process.env("U2NETP_PATH", u2netp_path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        process.creation_flags(0x08000000);
    }

    match backgroundremover_process_output(process, timeout) {
        Ok(BackgroundRemoverProcessOutput::Completed(output))
            if output.status.success() && output_path.exists() =>
        {
            fs::read(output_path)
                .map(Some)
                .map_err(|error| BackgroundRemoverFailure {
                    code: "backgroundremover_failed",
                    message: error.to_string(),
                })
        }
        Ok(BackgroundRemoverProcessOutput::Completed(output)) => {
            let detail = backgroundremover_failure_detail(&output);
            Err(BackgroundRemoverFailure {
                code: "backgroundremover_failed",
                message: if detail.trim().is_empty() {
                    "backgroundremover did not write an output image".to_string()
                } else {
                    detail
                },
            })
        }
        Ok(BackgroundRemoverProcessOutput::TimedOut) => Err(BackgroundRemoverFailure {
            code: "backgroundremover_timeout",
            message: format!(
                "backgroundremover timed out after {} ms",
                timeout.as_millis()
            ),
        }),
        Err(error) => Err(BackgroundRemoverFailure {
            code: "backgroundremover_failed",
            message: error.to_string(),
        }),
    }
}

fn try_remove_background_with_backgroundremover(
    state: &AppState,
    input: &[u8],
    required: bool,
    timeout_override: Option<Duration>,
) -> AppResult<Option<Vec<u8>>> {
    let engine = preferred_background_removal_engine();
    let disabled = env_bool("BACKGROUNDREMOVER_DISABLED");
    if engine == "builtin" || disabled {
        if required {
            return Err(AppError::new(
                "backgroundremover_unavailable",
                if disabled {
                    "backgroundremover is disabled by BACKGROUNDREMOVER_DISABLED."
                } else {
                    "backgroundremover cannot run while SPRITE_BACKGROUND_REMOVAL_ENGINE is set to builtin."
                },
            ));
        }
        return Ok(None);
    }
    let Some(command) = resolve_backgroundremover_command(state) else {
        if required || engine == "backgroundremover" {
            return Err(AppError::new(
                "backgroundremover_unavailable",
                "backgroundremover is not available. Add a bundled runtime or set BACKGROUNDREMOVER_COMMAND/BACKGROUNDREMOVER_PYTHON.",
            ));
        }
        return Ok(None);
    };
    let runtime_dir = background_remover_runtime_dir(state);
    let model_dir = runtime_dir.join("models");
    fs::create_dir_all(&model_dir)?;
    let work_dir = BackgroundRemoverWorkDir::create()?;
    let input_path = work_dir.path().join("input.png");
    let output_path = work_dir.path().join("output.png");
    let png_input = encode_png(decode_sprite_image(input)?)?;
    fs::write(&input_path, png_input)?;

    let mut args = command.args_prefix.clone();
    args.push("-i".to_string());
    args.push(input_path.to_string_lossy().to_string());
    args.push("-o".to_string());
    args.push(output_path.to_string_lossy().to_string());

    let mut backgroundremover_bytes = None;
    let mut last_failure = None;
    let cleanup_started = Instant::now();
    for attempt in 0..2 {
        let process_timeout = if let Some(timeout) = timeout_override {
            let remaining = timeout.saturating_sub(cleanup_started.elapsed());
            if remaining.is_zero() {
                return Err(AppError::new(
                    "backgroundremover_timeout",
                    "backgroundremover timed out before it could start",
                ));
            }
            remaining
        } else {
            backgroundremover_timeout()
        };
        match run_backgroundremover_once(&command, &args, &model_dir, &output_path, process_timeout)
        {
            Ok(bytes) => {
                backgroundremover_bytes = bytes;
                last_failure = None;
                break;
            }
            Err(failure)
                if attempt == 0
                    && backgroundremover_uses_managed_model_cache(&model_dir)
                    && is_corrupt_backgroundremover_model_cache(&failure.message) =>
            {
                log::warn!(
                    "backgroundremover managed model cache appears corrupt; clearing {} and retrying once",
                    model_dir.display()
                );
                match clear_backgroundremover_managed_model_cache(&model_dir) {
                    Ok(()) => {
                        last_failure = Some(failure);
                    }
                    Err(error) => {
                        last_failure = Some(BackgroundRemoverFailure {
                            code: "backgroundremover_cache_clear_failed",
                            message: error.message,
                        });
                        break;
                    }
                }
            }
            Err(failure) => {
                last_failure = Some(failure);
                break;
            }
        }
        let _ = fs::remove_file(&output_path);
    }
    let result = if let Some(bytes) = backgroundremover_bytes {
        Ok(Some(bytes))
    } else if let Some(failure) = last_failure {
        if required || engine == "backgroundremover" {
            Err(AppError::new(failure.code, failure.message))
        } else {
            Ok(None)
        }
    } else {
        Ok(None)
    };
    let _ = fs::remove_file(&input_path);
    let _ = fs::remove_file(&output_path);
    result
}

fn validate_safe_segment(value: &str, label: &str) -> AppResult<()> {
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

fn image_error(error: image::ImageError) -> AppError {
    AppError::new("image_processing_error", error.to_string())
}

#[cfg(test)]
mod sprite_decode_guard_tests {
    use super::*;

    fn encode_test_png(width: u32, height: u32) -> Vec<u8> {
        let image = RgbaImage::from_pixel(width, height, Rgba([255, 0, 0, 255]));
        let mut bytes = Vec::new();
        image
            .write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png)
            .expect("test image should encode");
        bytes
    }

    #[test]
    fn rejects_oversized_sprite_dimensions_before_decode() {
        let error = decode_sprite_image(&encode_test_png(MAX_SPRITE_IMAGE_DIMENSION + 1, 1))
            .expect_err("oversized sprite image should reject");
        assert_eq!(error.code, "invalid_input");
        assert!(error
            .message
            .contains("Sprite image dimensions are too large"));
    }

    #[test]
    fn decodes_in_bounds_sprite_image() {
        assert!(decode_sprite_image(&encode_test_png(4, 4)).is_ok());
    }
}

#[cfg(test)]
mod sprite_prompt_override_tests {
    use super::*;
    use std::fs;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn test_state(label: &str) -> (AppState, PathBuf) {
        let root = env::temp_dir().join(format!("marinara-sprite-prompt-{label}-{}", now_millis()));
        let data_dir = root.join("data");
        let state = AppState::from_data_dir_with_resource_dir(data_dir, Vec::new(), None)
            .expect("test state should initialize");
        state
            .storage
            .upsert_with_id(
                "connections",
                "image-conn",
                json!({
                    "provider": "image_generation",
                    "model": "stable-diffusion"
                }),
            )
            .expect("image connection should write");
        state
            .storage
            .upsert_with_id(
                "connections",
                "image-conn-gpt",
                json!({
                    "provider": "image_generation",
                    "model": "gpt-image-1"
                }),
            )
            .expect("gpt image connection should write");
        state
            .storage
            .upsert_with_id(
                "connections",
                "image-conn-gpt2",
                json!({
                    "provider": "image_generation",
                    "model": "gpt-image-2"
                }),
            )
            .expect("gpt image 2 connection should write");
        (state, root)
    }

    async fn preview_item(state: &AppState, body: Value) -> Value {
        generate_sprite_sheet_preview(state, body)
            .await
            .expect("sprite preview should build")
            .get("items")
            .and_then(Value::as_array)
            .and_then(|items| items.first())
            .cloned()
            .expect("preview item should be returned")
    }

    async fn preview_prompt(state: &AppState, body: Value) -> String {
        let item = preview_item(state, body).await;
        item.get("prompt")
            .and_then(Value::as_str)
            .expect("preview prompt should be returned")
            .to_string()
    }

    fn base_body(sprite_type: &str, expressions: Vec<&str>, cols: u32, rows: u32) -> Value {
        json!({
            "connectionId": "image-conn",
            "appearance": "silver hair, green cloak",
            "expressions": expressions,
            "cols": cols,
            "rows": rows,
            "spriteType": sprite_type
        })
    }

    fn test_png_base64(width: u32, height: u32) -> String {
        let image = RgbaImage::from_pixel(width, height, Rgba([255, 255, 255, 255]));
        let mut bytes = Vec::new();
        image
            .write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png)
            .expect("test image should encode");
        general_purpose::STANDARD.encode(bytes)
    }

    fn find_header_end(bytes: &[u8]) -> Option<usize> {
        bytes.windows(4).position(|window| window == b"\r\n\r\n")
    }

    fn content_length(headers: &str) -> usize {
        headers
            .lines()
            .find_map(|line| {
                let (name, value) = line.split_once(':')?;
                if name.eq_ignore_ascii_case("content-length") {
                    value.trim().parse::<usize>().ok()
                } else {
                    None
                }
            })
            .unwrap_or(0)
    }

    async fn serve_openai_sprite_image_response() -> (String, tokio::task::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test image server should bind");
        let address = listener
            .local_addr()
            .expect("test image server address should be readable");
        let image = test_png_base64(32, 32);
        let handle = tokio::spawn(async move {
            let (mut stream, _) = listener
                .accept()
                .await
                .expect("test image server should accept one request");
            let mut request = Vec::new();
            let mut buffer = [0_u8; 1024];
            loop {
                let read = stream
                    .read(&mut buffer)
                    .await
                    .expect("test image server should read request");
                if read == 0 {
                    break;
                }
                request.extend_from_slice(&buffer[..read]);
                if let Some(header_end) = find_header_end(&request) {
                    let headers = String::from_utf8_lossy(&request[..header_end]);
                    let expected_len = header_end + 4 + content_length(&headers);
                    if request.len() >= expected_len {
                        break;
                    }
                }
            }
            let body = format!(r#"{{"data":[{{"b64_json":"{image}"}}]}}"#);
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream
                .write_all(response.as_bytes())
                .await
                .expect("test image server should write response");
            String::from_utf8_lossy(&request).to_string()
        });
        (format!("http://{address}"), handle)
    }

    /// Sets env vars for one test and restores them on drop, including when
    /// the test panics. Hold `PROCESS_ENV_TEST_LOCK` for as long as it lives.
    struct ScopedEnv {
        saved: Vec<(&'static str, Option<std::ffi::OsString>)>,
    }

    impl ScopedEnv {
        fn set(vars: &[(&'static str, &str)]) -> Self {
            let saved = vars
                .iter()
                .map(|(name, value)| {
                    let old = env::var_os(name);
                    env::set_var(name, value);
                    (*name, old)
                })
                .collect();
            Self { saved }
        }
    }

    impl Drop for ScopedEnv {
        fn drop(&mut self) {
            for (name, old) in self.saved.drain(..).rev() {
                match old {
                    Some(value) => env::set_var(name, value),
                    None => env::remove_var(name),
                }
            }
        }
    }

    #[tokio::test]
    async fn sprite_preview_uses_registered_overrides_for_all_builder_keys() {
        let (state, root) = test_state("all-keys");
        for key in [
            SPRITE_PORTRAIT_SINGLE_PROMPT_KEY,
            SPRITE_EXPRESSION_SHEET_PROMPT_KEY,
            SPRITE_FULL_BODY_SINGLE_PROMPT_KEY,
            SPRITE_FULL_BODY_SHEET_PROMPT_KEY,
            SPRITE_FULL_BODY_EXPRESSION_SHEET_PROMPT_KEY,
        ] {
            state
                .storage
                .upsert_with_id(
                    "prompt-overrides",
                    key,
                    json!({
                        "id": key,
                        "key": key,
                        "template": format!("REGISTERED {key} ${{defaultPrompt}}"),
                        "enabled": true
                    }),
                )
                .expect("prompt override should write");
        }

        let cases = [
            (
                SPRITE_PORTRAIT_SINGLE_PROMPT_KEY,
                base_body("expressions", vec!["happy"], 1, 1),
            ),
            (
                SPRITE_EXPRESSION_SHEET_PROMPT_KEY,
                base_body("expressions", vec!["neutral", "happy"], 2, 1),
            ),
            (
                SPRITE_FULL_BODY_SINGLE_PROMPT_KEY,
                base_body("full-body", vec!["idle"], 1, 1),
            ),
            (
                SPRITE_FULL_BODY_SHEET_PROMPT_KEY,
                base_body("full-body", vec!["idle", "attack"], 2, 1),
            ),
            (SPRITE_FULL_BODY_EXPRESSION_SHEET_PROMPT_KEY, {
                let mut body = base_body("full-body", vec!["neutral", "happy"], 2, 1);
                body.as_object_mut()
                    .expect("body should be object")
                    .insert("fullBodyExpressionMode".to_string(), json!(true));
                body
            }),
            (SPRITE_PORTRAIT_SINGLE_PROMPT_KEY, {
                let mut body = base_body("expressions", vec!["neutral", "happy"], 2, 1);
                body.as_object_mut()
                    .expect("body should be object")
                    .insert("connectionId".to_string(), json!("image-conn-gpt"));
                body
            }),
        ];

        for (key, body) in cases {
            let prompt = preview_prompt(&state, body).await;
            assert!(
                prompt.starts_with(&format!("REGISTERED {key} ")),
                "{key} should use the registered prompt override"
            );
        }

        let _ = fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn sprite_preview_supports_legacy_sprite_override_aliases() {
        let (state, root) = test_state("legacy-aliases");
        for (key, template) in [
            (
                SPRITE_EXPRESSION_SHEET_PROMPT_KEY,
                "LEGACY ${expressionList} ${expressionCount} ${cellWidth}x${cellHeight}",
            ),
            (SPRITE_FULL_BODY_SINGLE_PROMPT_KEY, "LEGACY ${pose}"),
            (
                SPRITE_FULL_BODY_SHEET_PROMPT_KEY,
                "LEGACY ${poseList} ${poseCount} ${cellCount} ${cellWidth}x${cellHeight}",
            ),
        ] {
            state
                .storage
                .upsert_with_id(
                    "prompt-overrides",
                    key,
                    json!({
                        "id": key,
                        "key": key,
                        "template": template,
                        "enabled": true
                    }),
                )
                .expect("prompt override should write");
        }

        assert!(preview_prompt(
            &state,
            base_body("expressions", vec!["neutral", "happy"], 2, 1)
        )
        .await
        .starts_with("LEGACY neutral, happy 2 512x512\n\nMANDATORY SPRITE SHEET LAYOUT"));
        assert!(
            preview_prompt(&state, base_body("full-body", vec!["idle"], 1, 1))
                .await
                .starts_with("LEGACY idle\n\nMANDATORY SPRITE SHEET LAYOUT")
        );
        assert!(
            preview_prompt(&state, base_body("full-body", vec!["idle", "attack"], 2, 1))
                .await
                .starts_with("LEGACY idle, attack 2 2 512x768\n\nMANDATORY SPRITE SHEET LAYOUT")
        );

        let _ = fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn gpt_image_2_expression_sheet_keeps_sheet_plan_and_layout_contract() {
        let (state, root) = test_state("gpt-image-2-sheet");
        let mut body = base_body("expressions", vec!["neutral", "happy"], 2, 1);
        body.as_object_mut()
            .expect("body should be object")
            .insert("connectionId".to_string(), json!("image-conn-gpt2"));

        let item = preview_item(&state, body).await;

        assert_eq!(item.get("width").and_then(Value::as_u64), Some(1024));
        assert_eq!(item.get("height").and_then(Value::as_u64), Some(512));
        assert!(item
            .get("prompt")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .contains("MANDATORY SPRITE SHEET LAYOUT"));
        let negative_prompt = item
            .get("negativePrompt")
            .and_then(Value::as_str)
            .unwrap_or_default();
        assert!(negative_prompt.contains("missing cells"));
        assert!(negative_prompt.contains("3x3 grid"));

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn sprite_generation_timeout_scales_for_sequential_expression_calls() {
        let (state, root) = test_state("sequential-timeout");
        let mut gpt_body = base_body("expressions", vec!["neutral", "happy"], 2, 1);
        gpt_body
            .as_object_mut()
            .expect("body should be object")
            .insert("connectionId".to_string(), json!("image-conn-gpt"));
        let mut gpt2_body = base_body("expressions", vec!["neutral", "happy"], 2, 1);
        gpt2_body
            .as_object_mut()
            .expect("body should be object")
            .insert("connectionId".to_string(), json!("image-conn-gpt2"));
        let base = sprite_generation_timeout();

        assert_eq!(
            sprite_generation_timeout_for_request(&state, &gpt_body)
                .expect("timeout should resolve"),
            base.saturating_mul(2)
        );
        assert_eq!(
            sprite_generation_timeout_for_request(&state, &gpt2_body)
                .expect("timeout should resolve"),
            base
        );

        let _ = fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn sprite_sheet_cleanup_obeys_generation_timeout() {
        let _env_lock = PROCESS_ENV_TEST_LOCK.lock().await;
        let _env = ScopedEnv::set(&[
            ("IMAGE_PROVIDER_LOCAL_URLS_ENABLED", "1"),
            ("SPRITE_CLEANUP_TEST_DELAY_MS", "500"),
        ]);

        let (state, root) = test_state("sheet-cleanup-timeout");
        let (base_url, request_handle) = serve_openai_sprite_image_response().await;
        state
            .storage
            .upsert_with_id(
                "connections",
                "image-conn-gpt2",
                json!({
                    "provider": "image_generation",
                    "imageGenerationSource": "openai",
                    "baseUrl": base_url,
                    "model": "gpt-image-2"
                }),
            )
            .expect("gpt image 2 connection should write");
        let mut body = base_body("expressions", vec!["neutral", "happy"], 2, 1);
        body.as_object_mut()
            .expect("body should be object")
            .extend([
                ("connectionId".to_string(), json!("image-conn-gpt2")),
                ("noBackground".to_string(), json!(true)),
            ]);

        let error = generate_sprite_sheet_inner(
            &state,
            body,
            SpriteGenerationDeadline::new(Duration::from_millis(50)),
        )
        .await
        .expect_err("slow sheet cleanup should hit sprite generation timeout");

        assert_eq!(error.code, "sprite_generation_timeout");
        assert!(request_handle
            .await
            .expect("test server should return captured request")
            .starts_with("POST /v1/images/generations "));

        let _ = fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn individual_expression_cleanup_obeys_generation_timeout() {
        let _env_lock = PROCESS_ENV_TEST_LOCK.lock().await;
        let _env = ScopedEnv::set(&[
            ("IMAGE_PROVIDER_LOCAL_URLS_ENABLED", "1"),
            ("SPRITE_CLEANUP_TEST_DELAY_MS", "500"),
        ]);

        let (state, root) = test_state("individual-cleanup-timeout");
        let (base_url, request_handle) = serve_openai_sprite_image_response().await;
        state
            .storage
            .upsert_with_id(
                "connections",
                "image-conn-gpt",
                json!({
                    "provider": "image_generation",
                    "imageGenerationSource": "openai",
                    "baseUrl": base_url,
                    "model": "gpt-image-1"
                }),
            )
            .expect("gpt image connection should write");
        let mut body = base_body("expressions", vec!["neutral", "happy"], 2, 1);
        body.as_object_mut()
            .expect("body should be object")
            .extend([
                ("connectionId".to_string(), json!("image-conn-gpt")),
                ("noBackground".to_string(), json!(true)),
            ]);

        let error = generate_sprite_sheet_inner(
            &state,
            body,
            SpriteGenerationDeadline::new(Duration::from_millis(50)),
        )
        .await
        .expect_err("slow individual cleanup should hit sprite generation timeout");

        assert_eq!(error.code, "sprite_generation_timeout");
        assert!(request_handle
            .await
            .expect("test server should return captured request")
            .starts_with("POST /v1/images/generations "));

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn transparent_prompt_recognizes_existing_transparent_instructions() {
        let prompt = transparent_prompt(
            "single character sprite, transparent png".to_string(),
            &json!({ "nativeTransparentPng": true }),
            "gpt-image-2",
        );

        assert!(!prompt.contains("transparent png, no background"));
        assert!(prompt.contains("flat pure white"));
    }

    #[tokio::test]
    async fn sprite_preview_round_trips_negative_prompts() {
        let (state, root) = test_state("negative-prompts");
        let mut body = base_body("expressions", vec!["neutral", "happy"], 2, 1);
        body.as_object_mut()
            .expect("body should be object")
            .insert("negativePrompt".to_string(), json!("bad anatomy"));

        let item = preview_item(&state, body.clone()).await;
        let negative_prompt = item
            .get("negativePrompt")
            .and_then(Value::as_str)
            .unwrap_or_default();
        assert!(negative_prompt.starts_with("bad anatomy, missing cells"));

        let prompt_id = sprite_prompt_review_id("sheet", "expressions", "2x1-neutral,happy");
        body.as_object_mut().expect("body should be object").insert(
            "promptOverrides".to_string(),
            json!([{ "id": prompt_id, "prompt": "EDITED PROMPT", "negativePrompt": "edited negative" }]),
        );
        let item = preview_item(&state, body.clone()).await;
        assert!(item
            .get("prompt")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .starts_with("EDITED PROMPT\n\nMANDATORY SPRITE SHEET LAYOUT"));
        let negative_prompt = item
            .get("negativePrompt")
            .and_then(Value::as_str)
            .unwrap_or_default();
        assert!(negative_prompt.starts_with("edited negative, missing cells"));

        body.as_object_mut().expect("body should be object").insert(
            "promptOverrides".to_string(),
            json!([{ "id": prompt_id, "prompt": "EDITED PROMPT", "negativePrompt": "" }]),
        );
        let item = preview_item(&state, body).await;
        let negative_prompt = item
            .get("negativePrompt")
            .and_then(Value::as_str)
            .unwrap_or_default();
        assert!(negative_prompt.starts_with("missing cells"));

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn sprite_prompt_override_negative_prompt_replaces_generation_options() {
        let base_options = ImageGenerationOptions {
            negative_prompt: Some("base negative".to_string()),
            reference_images: vec!["reference-image".to_string()],
            transparent_background: true,
            apply_prompt_defaults: true,
        };
        let edited = ImagePromptOverride {
            prompt: "edited prompt".to_string(),
            negative_prompt: Some("edited negative".to_string()),
            has_negative_prompt: true,
        };
        let options = image_options_for_prompt_override(&base_options, Some(&edited));
        assert_eq!(options.negative_prompt, Some("edited negative".to_string()));
        assert_eq!(options.reference_images, base_options.reference_images);
        assert!(options.transparent_background);

        let cleared = ImagePromptOverride {
            prompt: "edited prompt".to_string(),
            negative_prompt: None,
            has_negative_prompt: true,
        };
        assert_eq!(
            image_options_for_prompt_override(&base_options, Some(&cleared)).negative_prompt,
            None
        );

        let prompt_only = ImagePromptOverride {
            prompt: "edited prompt".to_string(),
            negative_prompt: None,
            has_negative_prompt: false,
        };
        assert_eq!(
            image_options_for_prompt_override(&base_options, Some(&prompt_only)).negative_prompt,
            Some("base negative".to_string())
        );
    }

    #[tokio::test]
    async fn sprite_preview_falls_back_when_registered_override_is_invalid_or_disabled() {
        let (state, root) = test_state("fallback");
        state
            .storage
            .upsert_with_id(
                "prompt-overrides",
                SPRITE_PORTRAIT_SINGLE_PROMPT_KEY,
                json!({
                    "id": SPRITE_PORTRAIT_SINGLE_PROMPT_KEY,
                    "key": SPRITE_PORTRAIT_SINGLE_PROMPT_KEY,
                    "template": "BROKEN ${missing}",
                    "enabled": true
                }),
            )
            .expect("prompt override should write");

        let prompt = preview_prompt(&state, base_body("expressions", vec!["happy"], 1, 1)).await;

        assert!(prompt.contains("single character portrait sprite"));
        assert!(!prompt.contains("BROKEN"));

        state
            .storage
            .upsert_with_id(
                "prompt-overrides",
                SPRITE_PORTRAIT_SINGLE_PROMPT_KEY,
                json!({
                    "id": SPRITE_PORTRAIT_SINGLE_PROMPT_KEY,
                    "key": SPRITE_PORTRAIT_SINGLE_PROMPT_KEY,
                    "template": "DISABLED ${defaultPrompt}",
                    "enabled": false
                }),
            )
            .expect("prompt override should write");

        let prompt = preview_prompt(&state, base_body("expressions", vec!["happy"], 1, 1)).await;

        assert!(prompt.contains("single character portrait sprite"));
        assert!(!prompt.contains("DISABLED"));

        let _ = fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn sprite_preview_transient_override_wins_over_registered_override() {
        let (state, root) = test_state("transient-wins");
        state
            .storage
            .upsert_with_id(
                "prompt-overrides",
                SPRITE_EXPRESSION_SHEET_PROMPT_KEY,
                json!({
                    "id": SPRITE_EXPRESSION_SHEET_PROMPT_KEY,
                    "key": SPRITE_EXPRESSION_SHEET_PROMPT_KEY,
                    "template": "REGISTERED ${defaultPrompt}",
                    "enabled": true
                }),
            )
            .expect("prompt override should write");

        let mut body = base_body("expressions", vec!["neutral", "happy"], 2, 1);
        let prompt_id = sprite_prompt_review_id("sheet", "expressions", "2x1-neutral,happy");
        body.as_object_mut().expect("body should be object").insert(
            "promptOverrides".to_string(),
            json!([{ "id": prompt_id, "prompt": "TRANSIENT PROMPT" }]),
        );

        let prompt = preview_prompt(&state, body).await;

        assert!(prompt.starts_with("TRANSIENT PROMPT\n\nMANDATORY SPRITE SHEET LAYOUT"));

        let mut body = base_body("expressions", vec!["neutral", "happy"], 2, 1);
        let prompt_id = sprite_prompt_review_id("expression", "expressions", "neutral");
        body.as_object_mut()
            .expect("body should be object")
            .insert("connectionId".to_string(), json!("image-conn-gpt"));
        body.as_object_mut().expect("body should be object").insert(
            "promptOverrides".to_string(),
            json!([{ "id": prompt_id, "prompt": "GPT TRANSIENT PROMPT" }]),
        );

        let prompt = preview_prompt(&state, body).await;

        assert_eq!(prompt, "GPT TRANSIENT PROMPT");

        let _ = fs::remove_dir_all(root);
    }
}

#[cfg(test)]
mod sprite_cleanup_restore_point_tests {
    use super::*;
    use std::fs;

    fn test_sprite_dir(label: &str) -> (PathBuf, PathBuf) {
        let root = env::temp_dir().join(format!(
            "marinara-sprite-restore-prune-{label}-{}",
            now_millis()
        ));
        let sprite_dir = root.join("data").join("sprites").join("character-1");
        fs::create_dir_all(&sprite_dir).expect("sprite dir should be created");
        (root, sprite_dir)
    }

    fn test_state(label: &str) -> (AppState, PathBuf, PathBuf) {
        let root = env::temp_dir().join(format!(
            "marinara-sprite-restore-prune-{label}-{}",
            now_millis()
        ));
        let data_dir = root.join("data");
        let state = AppState::from_data_dir_with_resource_dir(data_dir, Vec::new(), None)
            .expect("test state should initialize");
        let sprite_dir = state.data_dir.join("sprites").join("character-1");
        fs::create_dir_all(&sprite_dir).expect("sprite dir should be created");
        (state, root, sprite_dir)
    }

    fn seed_restore_point(sprite_dir: &Path, id: &str) -> PathBuf {
        let path = sprite_cleanup_restore_points_dir(sprite_dir).join(id);
        fs::create_dir_all(&path).expect("restore point dir should be created");
        fs::write(path.join("manifest.json"), b"{}").expect("manifest should be written");
        path
    }

    #[test]
    fn prune_restore_points_keeps_latest_generated_dirs_and_manual_dirs() {
        let (root, sprite_dir) = test_sprite_dir("latest");
        let old = seed_restore_point(&sprite_dir, "100-old");
        let middle = seed_restore_point(&sprite_dir, "200-middle");
        let newest = seed_restore_point(&sprite_dir, "300-newest");
        let manual = sprite_cleanup_restore_points_dir(&sprite_dir).join("manual-backup");
        fs::create_dir_all(&manual).expect("manual dir should be created");
        let loose_file = sprite_cleanup_restore_points_dir(&sprite_dir).join("999-loose-file");
        fs::write(&loose_file, b"not a dir").expect("loose file should be written");

        prune_sprite_cleanup_restore_points(&sprite_dir, 2, None);

        assert!(!old.exists());
        assert!(middle.exists());
        assert!(newest.exists());
        assert!(manual.exists());
        assert!(loose_file.exists());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn clean_saved_sprites_does_not_prune_restore_points_when_nothing_processed() {
        let (state, root, sprite_dir) = test_state("all-failed");
        let old_points = (1..=6)
            .map(|index| seed_restore_point(&sprite_dir, &format!("{}-old", index * 100)))
            .collect::<Vec<_>>();
        fs::write(sprite_dir.join("neutral.gif"), b"not cleaned")
            .expect("unsupported sprite should be written");

        let result =
            clean_saved_sprites(&state, "character-1", json!({ "engine": "builtin" }), None)
                .expect("all-failed cleanup should still return partial result");

        assert_eq!(result.get("processed").and_then(Value::as_u64), Some(0));
        assert!(result.get("restorePointId").is_some_and(Value::is_null));
        assert_eq!(
            result.get("failed").and_then(Value::as_array).map(Vec::len),
            Some(1)
        );
        for point in old_points {
            assert!(point.exists());
        }
        assert_eq!(collect_sprite_cleanup_restore_points(&sprite_dir).len(), 6);

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn clean_saved_sprites_reports_avif_cleanup_as_unsupported() {
        let (state, root, sprite_dir) = test_state("avif-unsupported");
        fs::write(sprite_dir.join("neutral.avif"), b"not decoded")
            .expect("avif sprite should be written");

        let result = clean_saved_sprites(
            &state,
            "character-1",
            json!({ "engine": "builtin", "expressions": ["neutral"] }),
            None,
        )
        .expect("unsupported avif cleanup should return partial result");

        assert_eq!(result.get("processed").and_then(Value::as_u64), Some(0));
        assert!(result.get("restorePointId").is_some_and(Value::is_null));
        let failed = result
            .get("failed")
            .and_then(Value::as_array)
            .expect("avif cleanup should report failure");
        assert_eq!(failed.len(), 1);
        assert_eq!(
            failed[0].get("error").and_then(Value::as_str),
            Some(
                "AVIF sprites are supported for storage, but background cleanup does not support AVIF yet"
            )
        );
        assert!(sprite_dir.join("neutral.avif").exists());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn clean_saved_sprites_prunes_after_manifest_backed_restore_point_exists() {
        let (state, root, sprite_dir) = test_state("success");
        let old_points = (1..=5)
            .map(|index| seed_restore_point(&sprite_dir, &format!("{}-old", index * 100)))
            .collect::<Vec<_>>();
        let png = encode_png(DynamicImage::ImageRgba8(RgbaImage::from_pixel(
            2,
            2,
            Rgba([255, 255, 255, 255]),
        )))
        .expect("sprite png should encode");
        fs::write(sprite_dir.join("neutral.png"), png).expect("sprite should be written");

        let result = clean_saved_sprites(
            &state,
            "character-1",
            json!({ "engine": "builtin", "expressions": ["neutral"] }),
            None,
        )
        .expect("successful cleanup should return result");

        let restore_point_id = result
            .get("restorePointId")
            .and_then(Value::as_str)
            .expect("successful cleanup should return restore point");
        let restore_point_dir =
            sprite_cleanup_restore_points_dir(&sprite_dir).join(restore_point_id);
        assert!(restore_point_dir.join("manifest.json").exists());
        assert!(!old_points[0].exists());
        for point in old_points.iter().skip(1) {
            assert!(point.exists());
        }
        assert_eq!(
            collect_sprite_cleanup_restore_points(&sprite_dir).len(),
            SPRITE_CLEANUP_RESTORE_POINT_LIMIT
        );

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn prune_restore_points_keeps_protected_point_inside_cap() {
        let (root, sprite_dir) = test_sprite_dir("protected");
        let protected = seed_restore_point(&sprite_dir, "100-protected");
        let middle = seed_restore_point(&sprite_dir, "200-middle");
        let newest = seed_restore_point(&sprite_dir, "300-newest");

        prune_sprite_cleanup_restore_points(&sprite_dir, 2, Some("100-protected"));

        assert!(protected.exists());
        assert!(!middle.exists());
        assert!(newest.exists());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn restore_point_fails_when_no_saved_sprite_restores() {
        let (state, root, sprite_dir) = test_state("restore-all-failed");
        let restore_point_id = "100-all-failed";
        let restore_point_dir =
            sprite_cleanup_restore_points_dir(&sprite_dir).join(restore_point_id);
        fs::create_dir_all(&restore_point_dir).expect("restore point dir should be created");
        fs::write(
            restore_point_dir.join("manifest.json"),
            serde_json::to_vec_pretty(&json!({
                "id": restore_point_id,
                "entries": [{
                    "expression": "neutral",
                    "originalFilename": "neutral.png",
                    "cleanedFilename": "neutral-cleaned.png",
                    "restorePointFilename": "missing-neutral.png"
                }]
            }))
            .expect("manifest should serialize"),
        )
        .expect("manifest should be written");

        let error = restore_sprite_cleanup_point(
            &state,
            "character-1",
            json!({ "restorePointId": restore_point_id }),
            None,
        )
        .expect_err("all-failed restore should fail visibly");

        assert_eq!(error.code, "sprite_restore_failed");
        assert_eq!(error.message, "No saved sprites were restored");

        let _ = fs::remove_dir_all(root);
    }
}

#[cfg(test)]
mod sprite_upload_tests {
    use super::*;
    use std::fs;

    const TINY_GIF: &str = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    const TINY_PNG: &str =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

    fn test_state(label: &str) -> (AppState, PathBuf) {
        let root = env::temp_dir().join(format!("marinara-sprite-upload-{label}-{}", now_millis()));
        let data_dir = root.join("data");
        let state = AppState::from_data_dir_with_resource_dir(data_dir, Vec::new(), None)
            .expect("test state should initialize");
        (state, root)
    }

    fn sprite_dir_names(state: &AppState, owner_id: &str) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(state.data_dir.join("sprites").join(owner_id))
            .expect("sprite dir should exist")
            .map(|entry| {
                entry
                    .expect("dir entry")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .filter(|name| !name.starts_with('.'))
            .collect();
        names.sort();
        names
    }

    #[test]
    fn saving_a_png_replaces_the_same_sprite_in_another_format() {
        let (state, root) = test_state("replace-other-format");
        let dir = state.data_dir.join("sprites").join("character-1");
        fs::create_dir_all(&dir).expect("sprite dir");
        fs::write(dir.join("sad.jpg"), b"old jpeg").expect("old jpg");
        fs::write(dir.join("sad_2.png"), b"other").expect("other sprite");
        fs::write(dir.join("happy.webp"), b"other").expect("other sprite");

        upload_sprite(
            &state,
            "character-1",
            json!({ "expression": "sad", "image": format!("data:image/png;base64,{TINY_PNG}") }),
            None,
        )
        .expect("upload should succeed");

        assert_eq!(
            sprite_dir_names(&state, "character-1"),
            ["happy.webp", "sad.png", "sad_2.png"]
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn saving_under_a_hand_placed_name_replaces_that_file() {
        let (state, root) = test_state("replace-raw-name");
        let dir = state.data_dir.join("sprites").join("character-1");
        fs::create_dir_all(&dir).expect("sprite dir");
        fs::write(dir.join("Very Happy.png"), b"old").expect("old sprite");
        fs::write(dir.join("very happy too.png"), b"other").expect("other sprite");

        upload_sprite(
            &state,
            "character-1",
            json!({ "expression": "Very Happy", "image": format!("data:image/png;base64,{TINY_PNG}") }),
            None,
        )
        .expect("upload should succeed");

        assert_eq!(
            sprite_dir_names(&state, "character-1"),
            ["very happy too.png", "very_happy.png"]
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn saving_the_same_png_again_keeps_it() {
        let (state, root) = test_state("replace-same-file");
        for _ in 0..2 {
            upload_sprite(
                &state,
                "character-1",
                json!({ "expression": "happy", "image": format!("data:image/png;base64,{TINY_PNG}") }),
                None,
            )
            .expect("upload should succeed");
        }
        assert_eq!(sprite_dir_names(&state, "character-1"), ["happy.png"]);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn persona_save_only_replaces_the_persona_sprite() {
        let (state, root) = test_state("replace-persona");
        state
            .storage
            .create(
                "characters",
                json!({ "id": "shared-id", "data": { "name": "Shared Character" } }),
            )
            .expect("character should be created");
        let character_dir = state.data_dir.join("sprites").join("shared-id");
        fs::create_dir_all(&character_dir).expect("character dir");
        fs::write(character_dir.join("sad.jpg"), b"character jpg").expect("character sprite");
        let persona_dir = state
            .data_dir
            .join("sprites")
            .join("personas")
            .join("shared-id");
        fs::create_dir_all(&persona_dir).expect("persona dir");
        fs::write(persona_dir.join("sad.jpg"), b"persona jpg").expect("persona sprite");

        upload_sprite(
            &state,
            "shared-id",
            json!({ "expression": "sad", "image": format!("data:image/png;base64,{TINY_PNG}") }),
            Some("persona"),
        )
        .expect("upload should succeed");

        assert!(character_dir.join("sad.jpg").exists());
        assert!(!persona_dir.join("sad.jpg").exists());
        assert!(persona_dir.join("sad.png").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn bulk_upload_replaces_old_formats_but_keeps_everything_it_wrote() {
        let (state, root) = test_state("bulk-replace");
        let dir = state.data_dir.join("sprites").join("character-1");
        fs::create_dir_all(&dir).expect("sprite dir");
        fs::write(dir.join("angry.gif"), b"old gif").expect("old gif");
        fs::write(dir.join("calm.png"), b"other").expect("other sprite");

        let result = upload_sprites(
            &state,
            "character-1",
            json!({
                "sprites": [
                    { "expression": "angry", "image": format!("data:image/png;base64,{TINY_PNG}") },
                    { "expression": "happy", "image": format!("data:image/png;base64,{TINY_PNG}") },
                    { "expression": "happy", "image": format!("data:image/gif;base64,{TINY_GIF}") }
                ]
            }),
            None,
        )
        .expect("bulk upload should succeed");

        assert_eq!(result.get("imported").and_then(Value::as_u64), Some(3));
        assert_eq!(
            sprite_dir_names(&state, "character-1"),
            ["angry.png", "calm.png", "happy.gif", "happy.png"]
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn deleting_a_hand_placed_name_removes_that_file_only() {
        let (state, root) = test_state("delete-hand-placed");
        let dir = state.data_dir.join("sprites").join("character-1");
        fs::create_dir_all(&dir).expect("sprite dir");
        fs::write(dir.join("Very Happy.png"), b"hand placed").expect("hand-placed sprite");
        fs::write(dir.join("very_happy.png"), b"other").expect("separate sprite");
        fs::write(dir.join("sad.jpg"), b"other").expect("other sprite");

        let result = delete_sprite(&state, "character-1", "Very Happy", None)
            .expect("delete should succeed");

        assert_eq!(result.get("deleted").and_then(Value::as_bool), Some(true));
        assert!(!dir.join("Very Happy.png").exists());
        assert!(dir.join("very_happy.png").exists());
        assert!(dir.join("sad.jpg").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn deleting_by_the_rule_form_still_finds_every_format() {
        let (state, root) = test_state("delete-rule-form");
        let dir = state.data_dir.join("sprites").join("character-1");
        fs::create_dir_all(&dir).expect("sprite dir");
        fs::write(dir.join("happy.png"), b"png").expect("png");
        fs::write(dir.join("happy.jpg"), b"jpg").expect("jpg");
        fs::write(dir.join("happy_2.png"), b"other").expect("other sprite");

        let result =
            delete_sprite(&state, "character-1", " Happy ", None).expect("delete should succeed");

        assert_eq!(result.get("deleted").and_then(Value::as_bool), Some(true));
        assert!(!dir.join("happy.png").exists());
        assert!(!dir.join("happy.jpg").exists());
        assert!(dir.join("happy_2.png").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn bulk_upload_validation_failures_do_not_write_partial_sprites() {
        let (state, root) = test_state("bulk");
        let result = upload_sprites(
            &state,
            "character-1",
            json!({
                "sprites": [
                    { "expression": "Happy Face", "image": format!("data:image/png;base64,{TINY_PNG}") },
                    { "expression": "missing-image" },
                    { "expression": "bad-image", "image": "not base64!" }
                ]
            }),
            None,
        )
        .expect("bulk upload should report validation failures without partial writes");

        assert_eq!(result.get("imported").and_then(Value::as_u64), Some(0));
        assert_eq!(
            result.get("failed").and_then(Value::as_array).map(Vec::len),
            Some(2)
        );
        let sprites = result
            .get("sprites")
            .and_then(Value::as_array)
            .expect("sprites list should be returned");
        assert!(sprites.is_empty());
        assert!(!state
            .data_dir
            .join("sprites")
            .join("characters")
            .join("character-1")
            .join("happy_face.png")
            .exists());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn bulk_upload_rejects_unsafe_character_id() {
        let (state, root) = test_state("unsafe-id");
        let error = upload_sprites(
            &state,
            "../character-1",
            json!({ "sprites": [{ "expression": "happy", "image": format!("data:image/png;base64,{TINY_PNG}") }] }),
            None,
        )
        .expect_err("unsafe character IDs should be rejected");

        assert_eq!(error.code, "invalid_input");

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn blank_sprite_owner_type_is_rejected() {
        let (state, root) = test_state("blank-owner-type");
        let error = list_sprites(&state, "character-1", Some(" "))
            .expect_err("blank owner types should be rejected");

        assert_eq!(error.code, "invalid_input");

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn persona_sprite_owner_is_namespaced_from_character_with_same_id() {
        let (state, root) = test_state("owner-namespace");
        state
            .storage
            .create(
                "characters",
                json!({
                    "id": "shared-id",
                    "data": { "name": "Shared Character" }
                }),
            )
            .expect("character should be created");

        upload_sprite(
            &state,
            "shared-id",
            json!({ "expression": "neutral", "image": format!("data:image/png;base64,{TINY_PNG}") }),
            None,
        )
        .expect("character sprite upload should succeed");
        upload_sprite(
            &state,
            "shared-id",
            json!({ "expression": "neutral", "image": format!("data:image/png;base64,{TINY_PNG}") }),
            Some("persona"),
        )
        .expect("persona sprite upload should succeed");

        let character_path = state
            .data_dir
            .join("sprites")
            .join("shared-id")
            .join("neutral.png");
        let persona_path = state
            .data_dir
            .join("sprites")
            .join("personas")
            .join("shared-id")
            .join("neutral.png");
        assert!(character_path.exists());
        assert!(persona_path.exists());

        delete_sprite(&state, "shared-id", "neutral", Some("persona"))
            .expect("persona sprite delete should succeed");

        assert!(character_path.exists());
        assert!(!persona_path.exists());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn persona_sprite_owner_migrates_legacy_dir_when_no_character_conflicts() {
        let (state, root) = test_state("legacy-persona");
        let legacy_dir = state.data_dir.join("sprites").join("persona-legacy");
        fs::create_dir_all(&legacy_dir).expect("legacy dir should be created");
        fs::write(legacy_dir.join("happy.png"), b"legacy")
            .expect("legacy sprite should be written");

        let sprites = list_sprites(&state, "persona-legacy", Some("persona"))
            .expect("legacy persona sprites should list");

        assert_eq!(
            sprites
                .as_array()
                .and_then(|items| items.first())
                .and_then(|item| item.get("expression"))
                .and_then(Value::as_str),
            Some("happy"),
        );
        assert!(!legacy_dir.exists());
        assert!(state
            .data_dir
            .join("sprites")
            .join("personas")
            .join("persona-legacy")
            .join("happy.png")
            .exists());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn persona_sprite_owner_merges_legacy_dir_when_target_exists() {
        let (state, root) = test_state("legacy-persona-merge");
        let legacy_dir = state.data_dir.join("sprites").join("persona-merge");
        let next_dir = state
            .data_dir
            .join("sprites")
            .join("personas")
            .join("persona-merge");
        fs::create_dir_all(&legacy_dir).expect("legacy dir should be created");
        fs::create_dir_all(&next_dir).expect("target dir should be created");
        fs::write(legacy_dir.join("happy.png"), b"legacy")
            .expect("legacy sprite should be written");
        fs::write(next_dir.join("sad.png"), b"target").expect("target sprite should be written");

        let sprites = list_sprites(&state, "persona-merge", Some("persona"))
            .expect("legacy persona sprites should merge into existing target");

        let expressions: Vec<_> = sprites
            .as_array()
            .expect("sprites should be an array")
            .iter()
            .filter_map(|item| item.get("expression").and_then(Value::as_str))
            .collect();
        assert_eq!(expressions, vec!["happy", "sad"]);
        assert!(!legacy_dir.exists());
        assert!(next_dir.join("happy.png").exists());
        assert!(next_dir.join("sad.png").exists());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn persona_sprite_owner_rejects_legacy_merge_conflicts() {
        let (state, root) = test_state("legacy-persona-conflict");
        let legacy_dir = state.data_dir.join("sprites").join("persona-conflict");
        let next_dir = state
            .data_dir
            .join("sprites")
            .join("personas")
            .join("persona-conflict");
        fs::create_dir_all(&legacy_dir).expect("legacy dir should be created");
        fs::create_dir_all(&next_dir).expect("target dir should be created");
        fs::write(legacy_dir.join("happy.png"), b"legacy")
            .expect("legacy sprite should be written");
        fs::write(next_dir.join("happy.png"), b"target").expect("target sprite should be written");

        let error = list_sprites(&state, "persona-conflict", Some("persona"))
            .expect_err("conflicting legacy persona sprites should fail");

        assert_eq!(error.code, "invalid_input");
        assert!(legacy_dir.join("happy.png").exists());
        assert_eq!(
            fs::read(next_dir.join("happy.png")).expect("target sprite should remain readable"),
            b"target"
        );

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn persona_sprite_owner_does_not_migrate_namespace_root() {
        let (state, root) = test_state("namespace-root");
        let namespace_dir = state.data_dir.join("sprites").join("personas");
        fs::create_dir_all(&namespace_dir).expect("namespace dir should be created");

        let sprites = list_sprites(&state, "personas", Some("persona"))
            .expect("persona namespace ID should list safely");

        assert!(sprites.as_array().is_some_and(Vec::is_empty));
        assert!(namespace_dir.exists());
        assert!(namespace_dir.join("personas").exists());

        let _ = fs::remove_dir_all(root);
    }

    fn editor_save(
        state: &AppState,
        expression: &str,
        image: &str,
        keep_restore_point: bool,
    ) -> Value {
        upload_sprite(
            state,
            "character-1",
            json!({ "expression": expression, "image": image, "keepRestorePoint": keep_restore_point }),
            None,
        )
        .expect("upload should succeed")
    }

    fn restore(state: &AppState, restore_point_id: &str, overwrite_changed: bool) -> Value {
        restore_sprite_cleanup_point(
            state,
            "character-1",
            json!({ "restorePointId": restore_point_id, "overwriteChanged": overwrite_changed }),
            None,
        )
        .expect("restore should succeed")
    }

    #[test]
    fn an_editor_save_keeps_a_restore_point_that_undoes_it() {
        let (state, root) = test_state("editor-restore-point");
        let dir = state.data_dir.join("sprites").join("character-1");
        fs::create_dir_all(&dir).expect("sprite dir");
        fs::write(dir.join("sad.jpg"), b"old jpeg").expect("old jpg");

        let saved = editor_save(
            &state,
            "sad",
            &format!("data:image/png;base64,{TINY_PNG}"),
            true,
        );
        let restore_point_id = saved
            .get("restorePointId")
            .and_then(Value::as_str)
            .expect("an editor save over a sprite keeps a restore point")
            .to_string();
        assert_eq!(sprite_dir_names(&state, "character-1"), ["sad.png"]);

        let result = restore(&state, &restore_point_id, false);

        assert_eq!(result.get("restored").and_then(Value::as_u64), Some(1));
        assert_eq!(sprite_dir_names(&state, "character-1"), ["sad.jpg"]);
        assert_eq!(
            fs::read(dir.join("sad.jpg")).expect("restored jpg"),
            b"old jpeg"
        );
        assert!(!sprite_cleanup_restore_points_dir(&dir)
            .join(&restore_point_id)
            .exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn plain_uploads_and_new_sprites_keep_no_restore_point() {
        let (state, root) = test_state("no-restore-point");
        let dir = state.data_dir.join("sprites").join("character-1");
        let image = format!("data:image/png;base64,{TINY_PNG}");

        let new_sprite = editor_save(&state, "happy", &image, true);
        let replaced_without_asking = editor_save(&state, "happy", &image, false);

        assert!(new_sprite.get("restorePointId").is_none());
        assert!(replaced_without_asking.get("restorePointId").is_none());
        assert!(!sprite_cleanup_restore_points_dir(&dir).exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn restoring_over_a_sprite_saved_since_asks_first() {
        let (state, root) = test_state("changed-since");
        let dir = state.data_dir.join("sprites").join("character-1");
        fs::create_dir_all(&dir).expect("sprite dir");
        fs::write(dir.join("sad.jpg"), b"old jpeg").expect("old jpg");
        let saved = editor_save(
            &state,
            "sad",
            &format!("data:image/png;base64,{TINY_PNG}"),
            true,
        );
        let restore_point_id = saved
            .get("restorePointId")
            .and_then(Value::as_str)
            .expect("restore point")
            .to_string();
        // A later save of the same sprite, from anywhere (another editor save, a generation run, an upload).
        editor_save(
            &state,
            "sad",
            &format!("data:image/gif;base64,{TINY_GIF}"),
            false,
        );

        let asked = restore(&state, &restore_point_id, false);

        assert_eq!(asked.get("restored").and_then(Value::as_u64), Some(0));
        assert_eq!(asked.get("changedSince"), Some(&json!(["sad"])));
        assert_eq!(sprite_dir_names(&state, "character-1"), ["sad.gif"]);
        assert!(sprite_cleanup_restore_points_dir(&dir)
            .join(&restore_point_id)
            .exists());

        let confirmed = restore(&state, &restore_point_id, true);

        assert_eq!(confirmed.get("restored").and_then(Value::as_u64), Some(1));
        assert_eq!(confirmed.get("changedSince"), Some(&json!([])));
        assert!(sprite_dir_names(&state, "character-1").contains(&"sad.jpg".to_string()));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn restoring_a_sprite_deleted_since_asks_first() {
        let (state, root) = test_state("deleted-since");
        let dir = state.data_dir.join("sprites").join("character-1");
        fs::create_dir_all(&dir).expect("sprite dir");
        fs::write(dir.join("sad.png"), b"old png").expect("old png");
        let saved = editor_save(
            &state,
            "sad",
            &format!("data:image/png;base64,{TINY_PNG}"),
            true,
        );
        let restore_point_id = saved
            .get("restorePointId")
            .and_then(Value::as_str)
            .expect("restore point")
            .to_string();
        fs::remove_file(dir.join("sad.png")).expect("delete the edited sprite");

        let asked = restore(&state, &restore_point_id, false);

        assert_eq!(asked.get("changedSince"), Some(&json!(["sad"])));
        assert!(sprite_dir_names(&state, "character-1").is_empty());
        let _ = fs::remove_dir_all(root);
    }
}

#[cfg(test)]
mod background_remover_runtime_tests {
    use super::*;
    use std::fs;

    fn temp_path(label: &str) -> PathBuf {
        env::temp_dir().join(format!("marinara-bgrem-{label}-{}", now_millis()))
    }

    fn test_state(data_dir: PathBuf, resource_dir: Option<PathBuf>) -> AppState {
        AppState::from_data_dir_with_resource_dir(data_dir, Vec::new(), resource_dir)
            .expect("test state should initialize")
    }

    fn encode_test_png() -> Vec<u8> {
        let image = RgbaImage::from_pixel(2, 2, Rgba([255, 0, 0, 255]));
        let mut bytes = Vec::new();
        image
            .write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png)
            .expect("test image should encode");
        bytes
    }

    fn write_corrupt_backgroundremover_command(root: &Path) -> PathBuf {
        if cfg!(windows) {
            let command = root.join("fake-backgroundremover.cmd");
            fs::write(
                &command,
                "@echo _pickle.UnpicklingError: invalid load key 1>&2\r\nexit /b 1\r\n",
            )
            .expect("fake command should write");
            command
        } else {
            let command = root.join("fake-backgroundremover.sh");
            fs::write(
                &command,
                "#!/bin/sh\necho '_pickle.UnpicklingError: invalid load key' >&2\nexit 1\n",
            )
            .expect("fake command should write");
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mut permissions = fs::metadata(&command)
                    .expect("fake command metadata")
                    .permissions();
                permissions.set_mode(0o755);
                fs::set_permissions(&command, permissions)
                    .expect("fake command should be executable");
            }
            command
        }
    }

    #[test]
    fn bundled_backgroundremover_is_preferred_before_env_and_path() {
        let _guard = PROCESS_ENV_TEST_LOCK.blocking_lock();
        let old_command = env::var_os("BACKGROUNDREMOVER_COMMAND");
        env::set_var("BACKGROUNDREMOVER_COMMAND", "external-backgroundremover");

        let root = temp_path("bundled");
        let data_dir = root.join("data");
        let resource_dir = root.join("resources-root");
        let bundled_dir = resource_dir
            .join("resources")
            .join("background-remover")
            .join(
                platform_runtime_dirs(Path::new(""))
                    .into_iter()
                    .next()
                    .expect("platform dir"),
            );
        fs::create_dir_all(&bundled_dir).expect("runtime dir");
        let command_path = bundled_dir.join(if cfg!(windows) {
            "backgroundremover.exe"
        } else {
            "backgroundremover"
        });
        fs::write(&command_path, b"fake").expect("fake command");

        let state = test_state(data_dir, Some(resource_dir));
        let command = resolve_backgroundremover_command(&state).expect("bundled runtime");

        assert_eq!(command.source, "bundled");
        assert_eq!(command.command, command_path);

        if let Some(value) = old_command {
            env::set_var("BACKGROUNDREMOVER_COMMAND", value);
        } else {
            env::remove_var("BACKGROUNDREMOVER_COMMAND");
        }
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn builtin_fallback_reports_builtin_source() {
        let _guard = PROCESS_ENV_TEST_LOCK.blocking_lock();
        let old_engine = env::var_os("SPRITE_BACKGROUND_REMOVAL_ENGINE");
        env::set_var("SPRITE_BACKGROUND_REMOVAL_ENGINE", "builtin");

        let root = temp_path("builtin");
        let state = test_state(root.join("data"), Some(root.join("resources-root")));
        let status = cleanup_engine_status(&state);

        assert_eq!(
            status.get("source").and_then(Value::as_str),
            Some("builtin")
        );
        assert!(status
            .get("reason")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .contains("Built-in matte cleanup is forced"));

        if let Some(value) = old_engine {
            env::set_var("SPRITE_BACKGROUND_REMOVAL_ENGINE", value);
        } else {
            env::remove_var("SPRITE_BACKGROUND_REMOVAL_ENGINE");
        }
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn forced_backgroundremover_unavailable_does_not_claim_builtin_source() {
        let _guard = PROCESS_ENV_TEST_LOCK.blocking_lock();
        let old_engine = env::var_os("SPRITE_BACKGROUND_REMOVAL_ENGINE");
        let old_command = env::var_os("BACKGROUNDREMOVER_COMMAND");
        let old_python = env::var_os("BACKGROUNDREMOVER_PYTHON");
        let old_path = env::var_os("SPRITE_TEST_EXECUTABLE_PATH");
        env::set_var("SPRITE_BACKGROUND_REMOVAL_ENGINE", "backgroundremover");
        env::remove_var("BACKGROUNDREMOVER_COMMAND");
        env::remove_var("BACKGROUNDREMOVER_PYTHON");
        env::set_var("SPRITE_TEST_EXECUTABLE_PATH", "");

        let root = temp_path("required-missing");
        let state = test_state(root.join("data"), Some(root.join("resources-root")));
        let status = cleanup_engine_status(&state);

        assert_eq!(
            status.get("installed").and_then(Value::as_bool),
            Some(false)
        );
        assert_eq!(status.get("source").and_then(Value::as_str), None);
        assert!(status
            .get("reason")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .contains("No bundled backgroundremover runtime"));

        if let Some(value) = old_engine {
            env::set_var("SPRITE_BACKGROUND_REMOVAL_ENGINE", value);
        } else {
            env::remove_var("SPRITE_BACKGROUND_REMOVAL_ENGINE");
        }
        if let Some(value) = old_command {
            env::set_var("BACKGROUNDREMOVER_COMMAND", value);
        } else {
            env::remove_var("BACKGROUNDREMOVER_COMMAND");
        }
        if let Some(value) = old_python {
            env::set_var("BACKGROUNDREMOVER_PYTHON", value);
        } else {
            env::remove_var("BACKGROUNDREMOVER_PYTHON");
        }
        if let Some(value) = old_path {
            env::set_var("SPRITE_TEST_EXECUTABLE_PATH", value);
        } else {
            env::remove_var("SPRITE_TEST_EXECUTABLE_PATH");
        }
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn backgroundremover_timeout_uses_env_override_and_default() {
        let _guard = PROCESS_ENV_TEST_LOCK.blocking_lock();
        let old_timeout = env::var_os("BACKGROUNDREMOVER_TIMEOUT_MS");

        env::set_var("BACKGROUNDREMOVER_TIMEOUT_MS", "1234");
        assert_eq!(backgroundremover_timeout(), Duration::from_millis(1234));

        env::set_var("BACKGROUNDREMOVER_TIMEOUT_MS", "0");
        assert_eq!(
            backgroundremover_timeout(),
            Duration::from_millis(BACKGROUNDREMOVER_DEFAULT_TIMEOUT_MS)
        );

        if let Some(value) = old_timeout {
            env::set_var("BACKGROUNDREMOVER_TIMEOUT_MS", value);
        } else {
            env::remove_var("BACKGROUNDREMOVER_TIMEOUT_MS");
        }
    }

    #[test]
    fn backgroundremover_process_is_killed_after_timeout() {
        let _guard = PROCESS_ENV_TEST_LOCK.blocking_lock();
        let old_timeout = env::var_os("BACKGROUNDREMOVER_TIMEOUT_MS");
        env::set_var("BACKGROUNDREMOVER_TIMEOUT_MS", "100");

        let command = if cfg!(windows) {
            let mut command = Command::new("powershell");
            command.args(["-NoProfile", "-Command", "Start-Sleep -Seconds 5"]);
            command
        } else {
            let mut command = Command::new("sleep");
            command.arg("5");
            command
        };
        let started = Instant::now();
        let output = backgroundremover_process_output(command, backgroundremover_timeout())
            .expect("process should spawn");

        assert!(matches!(output, BackgroundRemoverProcessOutput::TimedOut));
        assert!(started.elapsed() < Duration::from_secs(2));

        if let Some(value) = old_timeout {
            env::set_var("BACKGROUNDREMOVER_TIMEOUT_MS", value);
        } else {
            env::remove_var("BACKGROUNDREMOVER_TIMEOUT_MS");
        }
    }

    #[test]
    fn backgroundremover_timeout_returns_with_descendant_output_handle_open() {
        let _guard = PROCESS_ENV_TEST_LOCK.blocking_lock();
        let old_timeout = env::var_os("BACKGROUNDREMOVER_TIMEOUT_MS");
        env::set_var("BACKGROUNDREMOVER_TIMEOUT_MS", "100");

        let command = if cfg!(windows) {
            let mut command = Command::new("powershell");
            command.args([
                "-NoProfile",
                "-Command",
                "Start-Process powershell -ArgumentList '-NoProfile','-Command','Start-Sleep -Seconds 5' -NoNewWindow; Start-Sleep -Seconds 5",
            ]);
            command
        } else {
            let mut command = Command::new("sh");
            command.args(["-c", "(sleep 5 >&2) & sleep 5"]);
            command
        };
        let started = Instant::now();
        let output = backgroundremover_process_output(command, backgroundremover_timeout())
            .expect("process should spawn");

        assert!(matches!(output, BackgroundRemoverProcessOutput::TimedOut));
        assert!(started.elapsed() < Duration::from_secs(2));

        if let Some(value) = old_timeout {
            env::set_var("BACKGROUNDREMOVER_TIMEOUT_MS", value);
        } else {
            env::remove_var("BACKGROUNDREMOVER_TIMEOUT_MS");
        }
    }

    #[test]
    fn backgroundremover_timeout_kills_descendant_processes() {
        let _guard = PROCESS_ENV_TEST_LOCK.blocking_lock();
        let old_timeout = env::var_os("BACKGROUNDREMOVER_TIMEOUT_MS");
        env::set_var("BACKGROUNDREMOVER_TIMEOUT_MS", "100");

        let root = temp_path("timeout-process-tree");
        fs::create_dir_all(&root).expect("marker root");
        let marker_path = root.join("descendant-survived.txt");
        let mut command = if cfg!(windows) {
            let mut command = Command::new("powershell");
            command.args([
                "-NoProfile",
                "-Command",
                // A windowless descendant, like backgroundremover's own workers.
                "$i = New-Object System.Diagnostics.ProcessStartInfo 'powershell', '-NoProfile -Command \"Start-Sleep -Seconds 2; Set-Content -LiteralPath $env:MARINARA_BGREM_MARKER -Value alive\"'; $i.UseShellExecute = $false; $i.CreateNoWindow = $true; [System.Diagnostics.Process]::Start($i) | Out-Null; Start-Sleep -Seconds 5",
            ]);
            command
        } else {
            let mut command = Command::new("sh");
            command.args([
                "-c",
                "(sleep 2; printf alive > \"$MARINARA_BGREM_MARKER\") & sleep 5",
            ]);
            command
        };
        command.env("MARINARA_BGREM_MARKER", &marker_path);

        let output = backgroundremover_process_output(command, backgroundremover_timeout())
            .expect("process should spawn");

        assert!(matches!(output, BackgroundRemoverProcessOutput::TimedOut));
        thread::sleep(Duration::from_secs(3));
        assert!(
            !marker_path.exists(),
            "timeout should terminate descendant processes before they continue the cleanup job"
        );

        if let Some(value) = old_timeout {
            env::set_var("BACKGROUNDREMOVER_TIMEOUT_MS", value);
        } else {
            env::remove_var("BACKGROUNDREMOVER_TIMEOUT_MS");
        }
        let _ = fs::remove_dir_all(root);
    }

    #[cfg(windows)]
    #[test]
    fn backgroundremover_windows_job_ends_the_whole_tree() {
        let root = temp_path("windows-job-tree");
        fs::create_dir_all(&root).expect("marker root");
        let marker_path = root.join("descendant-survived.txt");
        let mut command = Command::new("powershell");
        command.args([
            "-NoProfile",
            "-Command",
            "$i = New-Object System.Diagnostics.ProcessStartInfo 'powershell', '-NoProfile -Command \"Start-Sleep -Seconds 2; Set-Content -LiteralPath $env:MARINARA_BGREM_MARKER -Value alive\"'; $i.UseShellExecute = $false; $i.CreateNoWindow = $true; [System.Diagnostics.Process]::Start($i) | Out-Null; Start-Sleep -Seconds 10",
        ]);
        command.env("MARINARA_BGREM_MARKER", &marker_path);
        command.stdout(Stdio::null()).stderr(Stdio::null());

        let mut child = command.spawn().expect("process should spawn");
        let process_tree = BackgroundRemoverProcessTree::track(&child);
        assert!(
            process_tree.job.is_some(),
            "the child should join a Job Object so its descendants can be ended with it"
        );
        // Let the descendant start, then end the tree through the job alone.
        thread::sleep(Duration::from_millis(1500));
        process_tree.job.as_ref().expect("job").terminate();
        let _ = child.wait();

        thread::sleep(Duration::from_secs(3));
        assert!(
            !marker_path.exists(),
            "terminating the job should also end processes the child started"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn backgroundremover_process_drains_large_output_while_waiting() {
        let _guard = PROCESS_ENV_TEST_LOCK.blocking_lock();
        let old_timeout = env::var_os("BACKGROUNDREMOVER_TIMEOUT_MS");
        // A full output pipe would block the child forever, so this timeout only has to catch a hang. Keep it well
        // above a cold PowerShell start on a busy Windows runner, which took 5 s once in CI.
        env::set_var("BACKGROUNDREMOVER_TIMEOUT_MS", "30000");

        let command = if cfg!(windows) {
            let mut command = Command::new("powershell");
            command.args([
                "-NoProfile",
                "-Command",
                "$text = 'x' * 200000; [Console]::Error.Write($text)",
            ]);
            command
        } else {
            let mut command = Command::new("sh");
            command.args([
                "-c",
                "i=0; while [ $i -lt 5000 ]; do printf 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\n' >&2; i=$((i+1)); done",
            ]);
            command
        };
        let output = backgroundremover_process_output(command, backgroundremover_timeout())
            .expect("process should spawn");

        match output {
            BackgroundRemoverProcessOutput::Completed(output) => {
                assert!(output.status.success());
                assert!(output.stderr.len() >= 200_000);
            }
            BackgroundRemoverProcessOutput::TimedOut => {
                panic!("large-output subprocess should not block until timeout");
            }
        }

        if let Some(value) = old_timeout {
            env::set_var("BACKGROUNDREMOVER_TIMEOUT_MS", value);
        } else {
            env::remove_var("BACKGROUNDREMOVER_TIMEOUT_MS");
        }
    }

    #[test]
    fn backgroundremover_output_read_failure_cleans_capture_dir() {
        let _guard = PROCESS_ENV_TEST_LOCK.blocking_lock();
        let old_delete_capture =
            env::var_os("BACKGROUNDREMOVER_TEST_DELETE_CAPTURE_STDOUT_BEFORE_READ");
        let old_temp_root = env::var_os("BACKGROUNDREMOVER_TEST_TEMP_ROOT");

        let root = temp_path("capture-read-failure-cleanup");
        let temp_root = root.join("tmp");
        fs::create_dir_all(&temp_root).expect("temp root should exist");
        env::set_var(
            "BACKGROUNDREMOVER_TEST_DELETE_CAPTURE_STDOUT_BEFORE_READ",
            "1",
        );
        env::set_var("BACKGROUNDREMOVER_TEST_TEMP_ROOT", &temp_root);

        let command = if cfg!(windows) {
            let mut command = Command::new("powershell");
            command.args(["-NoProfile", "-Command", "Write-Output done"]);
            command
        } else {
            let mut command = Command::new("sh");
            command.args(["-c", "printf done"]);
            command
        };

        let error = match backgroundremover_process_output(command, backgroundremover_timeout()) {
            Ok(_) => panic!("forced capture read failure should return an error"),
            Err(error) => error,
        };

        assert_eq!(error.kind(), std::io::ErrorKind::NotFound);
        let leaked_capture_dirs = fs::read_dir(&temp_root)
            .expect("temp root should be readable")
            .filter_map(Result::ok)
            .filter(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("marinara-bgrem-output-")
            })
            .collect::<Vec<_>>();
        assert!(
            leaked_capture_dirs.is_empty(),
            "post-spawn output read failure should not leak capture dirs"
        );

        if let Some(value) = old_delete_capture {
            env::set_var(
                "BACKGROUNDREMOVER_TEST_DELETE_CAPTURE_STDOUT_BEFORE_READ",
                value,
            );
        } else {
            env::remove_var("BACKGROUNDREMOVER_TEST_DELETE_CAPTURE_STDOUT_BEFORE_READ");
        }
        if let Some(value) = old_temp_root {
            env::set_var("BACKGROUNDREMOVER_TEST_TEMP_ROOT", value);
        } else {
            env::remove_var("BACKGROUNDREMOVER_TEST_TEMP_ROOT");
        }
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn corrupt_backgroundremover_model_cache_errors_are_detected() {
        assert!(is_corrupt_backgroundremover_model_cache(
            "_pickle.UnpicklingError: invalid load key"
        ));
        assert!(is_corrupt_backgroundremover_model_cache(
            "PytorchStreamReader failed finding central directory"
        ));
        assert!(!is_corrupt_backgroundremover_model_cache(
            "backgroundremover did not write an output image"
        ));
    }

    #[test]
    fn clear_backgroundremover_managed_model_cache_removes_only_model_dir() {
        // The cache-clear failure test forces this function to fail through env.
        let _guard = PROCESS_ENV_TEST_LOCK.blocking_lock();
        let root = temp_path("clear-model-cache");
        let model_dir = root.join("models");
        let sibling_dir = root.join("other-cache");
        fs::create_dir_all(&model_dir).expect("model dir");
        fs::create_dir_all(&sibling_dir).expect("sibling dir");
        fs::write(model_dir.join("u2net.pth"), b"corrupt").expect("model");
        fs::write(sibling_dir.join("keep.txt"), b"keep").expect("sibling");

        clear_backgroundremover_managed_model_cache(&model_dir).expect("cache clears");

        assert!(model_dir.exists());
        assert!(!model_dir.join("u2net.pth").exists());
        assert!(sibling_dir.join("keep.txt").exists());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn backgroundremover_managed_cache_detection_respects_custom_model_paths() {
        let _guard = PROCESS_ENV_TEST_LOCK.blocking_lock();
        let old_home = env::var_os("U2NET_HOME");
        let old_u2net = env::var_os("U2NET_PATH");
        let old_u2netp = env::var_os("U2NETP_PATH");
        let root = temp_path("managed-model-env");
        let model_dir = root.join("models");
        let custom_dir = root.join("custom");

        env::remove_var("U2NET_HOME");
        env::remove_var("U2NET_PATH");
        env::remove_var("U2NETP_PATH");
        assert!(backgroundremover_uses_managed_model_cache(&model_dir));

        env::set_var("U2NET_HOME", custom_dir.join("home"));
        env::set_var("U2NET_PATH", custom_dir.join("u2net.pth"));
        env::set_var("U2NETP_PATH", custom_dir.join("u2netp.pth"));
        assert!(!backgroundremover_uses_managed_model_cache(&model_dir));

        if let Some(value) = old_home {
            env::set_var("U2NET_HOME", value);
        } else {
            env::remove_var("U2NET_HOME");
        }
        if let Some(value) = old_u2net {
            env::set_var("U2NET_PATH", value);
        } else {
            env::remove_var("U2NET_PATH");
        }
        if let Some(value) = old_u2netp {
            env::set_var("U2NETP_PATH", value);
        } else {
            env::remove_var("U2NETP_PATH");
        }
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn backgroundremover_cache_clear_failure_cleans_temp_work_dir() {
        let _guard = PROCESS_ENV_TEST_LOCK.blocking_lock();
        let old_engine = env::var_os("SPRITE_BACKGROUND_REMOVAL_ENGINE");
        let old_command = env::var_os("BACKGROUNDREMOVER_COMMAND");
        let old_home = env::var_os("U2NET_HOME");
        let old_u2net = env::var_os("U2NET_PATH");
        let old_u2netp = env::var_os("U2NETP_PATH");
        let old_fail_clear = env::var_os("BACKGROUNDREMOVER_TEST_FAIL_MANAGED_CACHE_CLEAR");
        let old_temp_root = env::var_os("BACKGROUNDREMOVER_TEST_TEMP_ROOT");

        let root = temp_path("cache-clear-failure-cleanup");
        let temp_root = root.join("tmp");
        fs::create_dir_all(&temp_root).expect("temp root should exist");
        let state = test_state(root.join("data"), Some(root.join("resources-root")));
        let command = write_corrupt_backgroundremover_command(&root);

        env::set_var("SPRITE_BACKGROUND_REMOVAL_ENGINE", "backgroundremover");
        env::set_var("BACKGROUNDREMOVER_COMMAND", &command);
        env::remove_var("U2NET_HOME");
        env::remove_var("U2NET_PATH");
        env::remove_var("U2NETP_PATH");
        env::set_var("BACKGROUNDREMOVER_TEST_FAIL_MANAGED_CACHE_CLEAR", "1");
        env::set_var("BACKGROUNDREMOVER_TEST_TEMP_ROOT", &temp_root);

        let error =
            try_remove_background_with_backgroundremover(&state, &encode_test_png(), true, None)
                .expect_err("forced cache-clear failure should return an error");

        assert_eq!(error.code, "backgroundremover_cache_clear_failed");
        let leaked_work_dirs = fs::read_dir(&temp_root)
            .expect("temp root should be readable")
            .filter_map(Result::ok)
            .filter(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("marinara-bgrem-")
            })
            .collect::<Vec<_>>();
        assert!(
            leaked_work_dirs.is_empty(),
            "cache-clear failure should not leak temp backgroundremover work dirs"
        );

        if let Some(value) = old_engine {
            env::set_var("SPRITE_BACKGROUND_REMOVAL_ENGINE", value);
        } else {
            env::remove_var("SPRITE_BACKGROUND_REMOVAL_ENGINE");
        }
        if let Some(value) = old_command {
            env::set_var("BACKGROUNDREMOVER_COMMAND", value);
        } else {
            env::remove_var("BACKGROUNDREMOVER_COMMAND");
        }
        if let Some(value) = old_home {
            env::set_var("U2NET_HOME", value);
        } else {
            env::remove_var("U2NET_HOME");
        }
        if let Some(value) = old_u2net {
            env::set_var("U2NET_PATH", value);
        } else {
            env::remove_var("U2NET_PATH");
        }
        if let Some(value) = old_u2netp {
            env::set_var("U2NETP_PATH", value);
        } else {
            env::remove_var("U2NETP_PATH");
        }
        if let Some(value) = old_fail_clear {
            env::set_var("BACKGROUNDREMOVER_TEST_FAIL_MANAGED_CACHE_CLEAR", value);
        } else {
            env::remove_var("BACKGROUNDREMOVER_TEST_FAIL_MANAGED_CACHE_CLEAR");
        }
        if let Some(value) = old_temp_root {
            env::set_var("BACKGROUNDREMOVER_TEST_TEMP_ROOT", value);
        } else {
            env::remove_var("BACKGROUNDREMOVER_TEST_TEMP_ROOT");
        }
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn optional_backgroundremover_cache_clear_failure_falls_back() {
        let _guard = PROCESS_ENV_TEST_LOCK.blocking_lock();
        let old_engine = env::var_os("SPRITE_BACKGROUND_REMOVAL_ENGINE");
        let old_legacy_engine = env::var_os("BACKGROUND_REMOVAL_ENGINE");
        let old_command = env::var_os("BACKGROUNDREMOVER_COMMAND");
        let old_home = env::var_os("U2NET_HOME");
        let old_u2net = env::var_os("U2NET_PATH");
        let old_u2netp = env::var_os("U2NETP_PATH");
        let old_fail_clear = env::var_os("BACKGROUNDREMOVER_TEST_FAIL_MANAGED_CACHE_CLEAR");

        let root = temp_path("optional-cache-clear-failure-fallback");
        let state = test_state(root.join("data"), Some(root.join("resources-root")));
        let command = write_corrupt_backgroundremover_command(&root);

        env::set_var("SPRITE_BACKGROUND_REMOVAL_ENGINE", "auto");
        env::remove_var("BACKGROUND_REMOVAL_ENGINE");
        env::set_var("BACKGROUNDREMOVER_COMMAND", &command);
        env::remove_var("U2NET_HOME");
        env::remove_var("U2NET_PATH");
        env::remove_var("U2NETP_PATH");
        env::set_var("BACKGROUNDREMOVER_TEST_FAIL_MANAGED_CACHE_CLEAR", "1");

        let result =
            try_remove_background_with_backgroundremover(&state, &encode_test_png(), false, None)
                .expect("optional cache-clear failure should fall back");

        assert!(
            result.is_none(),
            "optional cache-clear failure should allow built-in fallback"
        );

        if let Some(value) = old_engine {
            env::set_var("SPRITE_BACKGROUND_REMOVAL_ENGINE", value);
        } else {
            env::remove_var("SPRITE_BACKGROUND_REMOVAL_ENGINE");
        }
        if let Some(value) = old_legacy_engine {
            env::set_var("BACKGROUND_REMOVAL_ENGINE", value);
        } else {
            env::remove_var("BACKGROUND_REMOVAL_ENGINE");
        }
        if let Some(value) = old_command {
            env::set_var("BACKGROUNDREMOVER_COMMAND", value);
        } else {
            env::remove_var("BACKGROUNDREMOVER_COMMAND");
        }
        if let Some(value) = old_home {
            env::set_var("U2NET_HOME", value);
        } else {
            env::remove_var("U2NET_HOME");
        }
        if let Some(value) = old_u2net {
            env::set_var("U2NET_PATH", value);
        } else {
            env::remove_var("U2NET_PATH");
        }
        if let Some(value) = old_u2netp {
            env::set_var("U2NETP_PATH", value);
        } else {
            env::remove_var("U2NETP_PATH");
        }
        if let Some(value) = old_fail_clear {
            env::set_var("BACKGROUNDREMOVER_TEST_FAIL_MANAGED_CACHE_CLEAR", value);
        } else {
            env::remove_var("BACKGROUNDREMOVER_TEST_FAIL_MANAGED_CACHE_CLEAR");
        }
        let _ = fs::remove_dir_all(root);
    }
}
