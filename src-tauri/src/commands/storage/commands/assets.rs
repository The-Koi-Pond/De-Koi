use super::{backgrounds, fonts, http, lorebook_images, managed_thumbnails, shared};
use crate::state::AppState;
use marinara_core::AppError;
use serde_json::{json, Value};
use std::collections::HashMap;
use tauri::State;

#[tauri::command]
pub fn backgrounds_list(state: State<'_, AppState>) -> Result<Value, AppError> {
    backgrounds::backgrounds_call(&state, "GET", &[], Value::Null)
}

#[tauri::command]
pub fn backgrounds_tags(state: State<'_, AppState>) -> Result<Value, AppError> {
    backgrounds::backgrounds_call(&state, "GET", &["tags"], Value::Null)
}

#[tauri::command]
pub fn background_upload(state: State<'_, AppState>, body: Value) -> Result<Value, AppError> {
    backgrounds::backgrounds_call(&state, "POST", &["upload"], body)
}

#[tauri::command]
pub fn background_delete(state: State<'_, AppState>, filename: String) -> Result<Value, AppError> {
    backgrounds::backgrounds_call(&state, "DELETE", &[&filename], Value::Null)
}

#[tauri::command]
pub fn background_tags_update(
    state: State<'_, AppState>,
    filename: String,
    tags: Vec<String>,
) -> Result<Value, AppError> {
    backgrounds::backgrounds_call(
        &state,
        "PATCH",
        &[&filename, "tags"],
        json!({ "tags": tags }),
    )
}

#[tauri::command]
pub fn background_rename(
    state: State<'_, AppState>,
    filename: String,
    name: String,
) -> Result<Value, AppError> {
    backgrounds::backgrounds_call(
        &state,
        "PATCH",
        &[&filename, "rename"],
        json!({ "name": name }),
    )
}

#[tauri::command]
pub async fn fonts_list(state: State<'_, AppState>) -> Result<Value, AppError> {
    fonts::fonts_call(&state, "GET", &[], Value::Null).await
}

#[tauri::command]
pub async fn fonts_google_download(
    state: State<'_, AppState>,
    family: String,
) -> Result<Value, AppError> {
    fonts::fonts_call(
        &state,
        "POST",
        &["google", "download"],
        json!({ "family": family }),
    )
    .await
}

#[tauri::command]
pub async fn fonts_upload(state: State<'_, AppState>, body: Value) -> Result<Value, AppError> {
    fonts::fonts_call(&state, "POST", &["upload"], body).await
}

#[tauri::command]
pub async fn fonts_open_folder(state: State<'_, AppState>) -> Result<Value, AppError> {
    fonts::fonts_call(&state, "POST", &["open-folder"], Value::Null).await
}

#[tauri::command]
pub fn background_file_path(
    state: State<'_, AppState>,
    filename: String,
) -> Result<Value, AppError> {
    backgrounds::backgrounds_call(&state, "GET", &["file-path", &filename], Value::Null)
}

#[tauri::command]
pub fn lorebook_image_file_path(
    state: State<'_, AppState>,
    filename: String,
) -> Result<Value, AppError> {
    lorebook_images::lorebook_image_file_path(&state, &filename)
}

#[tauri::command]
pub fn managed_asset_thumbnail_file_path(
    state: State<'_, AppState>,
    kind: String,
    path: String,
    size: Option<u32>,
) -> Result<Value, AppError> {
    managed_thumbnails::managed_asset_thumbnail_file_path(&state, &kind, &path, size)
}

#[tauri::command]
pub fn gif_config(state: State<'_, AppState>) -> Result<Value, AppError> {
    http::giphy_config(&state)
}

#[tauri::command]
pub fn gif_update_config(state: State<'_, AppState>, body: Value) -> Result<Value, AppError> {
    http::giphy_update_config(&state, body)
}

#[tauri::command]
pub async fn gif_search(
    state: State<'_, AppState>,
    q: Option<String>,
    limit: Option<u32>,
    pos: Option<String>,
) -> Result<Value, AppError> {
    let mut query = HashMap::new();
    if let Some(q) = q.filter(|value| !value.trim().is_empty()) {
        query.insert("q".to_string(), q);
    }
    if let Some(limit) = limit {
        query.insert("limit".to_string(), limit.to_string());
    }
    if let Some(pos) = pos.filter(|value| !value.trim().is_empty()) {
        query.insert("pos".to_string(), pos);
    }
    http::gifs_search(
        &state,
        &shared::ParsedPath {
            parts: Vec::new(),
            query,
        },
    )
    .await
}
