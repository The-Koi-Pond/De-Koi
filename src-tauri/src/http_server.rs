use crate::http_dispatch::{dispatch_for_runtime_owner_with_source_access, InvokeRequest};
use crate::state::AppState;
use crate::storage_commands::{
    avatars, connection_secrets, deki, entity_images, fonts, imports, integrations, llm,
    lorebook_images, managed_thumbnails, profile, prompts, sidecar,
};
use axum::body::Body;
use axum::extract::multipart::Field;
use axum::extract::{
    ConnectInfo, DefaultBodyLimit, Extension, Multipart, Path, Query, RawQuery, State,
};
use axum::http::{header, HeaderMap, HeaderName, HeaderValue, Method, Request, StatusCode};
use axum::middleware::{self, Next};
use axum::response::sse::{Event, KeepAlive, KeepAliveStream, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use base64::{engine::general_purpose, Engine as _};
use marinara_core::{AppError, AppResult};
use marinara_security::redact_sensitive_text;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::convert::Infallible;
use std::env;
use std::io::ErrorKind;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::path::{Path as FsPath, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::mpsc;
use tokio_stream::wrappers::ReceiverStream;
use tower_http::cors::{AllowOrigin, CorsLayer};

mod runner_gate;

const CSRF_HEADER_NAME: &str = "x-marinara-csrf";
const CSRF_HEADER_VALUE: &str = "1";
const ADMIN_SECRET_HEADER_NAME: &str = "x-admin-secret";
const MAX_API_BODY_BYTES: usize = 256 * 1024 * 1024;
const MAX_PROFILE_UPLOAD_BYTES: usize = 1024 * 1024 * 1024;
const MAX_PROFILE_UPLOAD_BODY_BYTES: usize = MAX_PROFILE_UPLOAD_BYTES + 1024 * 1024;
const SSE_EVENT_CHANNEL_CAPACITY: usize = 256;
const MAX_LLM_SSE_BACKLOG_BYTES: usize = 4 * 1024 * 1024;
const DEFAULT_API_RATE_LIMIT: u32 = 600;
const INVOKE_PRE_EXTRACTION_API_RATE_LIMIT: u32 = DEFAULT_API_RATE_LIMIT * 10;
const DEFAULT_API_RATE_WINDOW: Duration = Duration::from_secs(60);
const RATE_LIMIT_SWEEP_INTERVAL: Duration = Duration::from_secs(60);
const RATE_LIMIT_MAX_BUCKETS: usize = 4096;
const RATE_LIMIT_IPV6_BUCKET_PREFIX: u8 = 64;
const HEALTH_WRITABLE_PROBE_TTL: Duration = Duration::from_secs(5);
const LICENSE_TEXT: &str = include_str!("../../LICENSE.txt");
const NOTICE_TEXT: &str = include_str!("../../NOTICE.md");
const SOURCE_REPOSITORY_URL: &str = "https://github.com/The-Koi-Pond/De-Koi";
const DEFAULT_CORS_ORIGINS: [&str; 7] = [
    "http://localhost:1420",
    "http://127.0.0.1:1420",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
];

fn normalize_env_value(value: Option<String>) -> Option<String> {
    value
        .map(|item| item.trim().to_string())
        .filter(|item| !item.is_empty())
}

fn enabled_env_flag(value: &str) -> bool {
    matches!(
        value.trim().to_ascii_lowercase().as_str(),
        "1" | "true" | "yes" | "on"
    )
}

fn is_prompt_connection_log_preset_value(value: Option<&str>) -> bool {
    value
        .map(|item| item.trim().to_ascii_lowercase().replace('_', "-"))
        .as_deref()
        == Some("prompt-connections")
}

fn is_request_logging_disabled_values(log_preset: Option<&str>, disabled: Option<&str>) -> bool {
    if is_prompt_connection_log_preset_value(log_preset) {
        return true;
    }
    disabled.is_some_and(enabled_env_flag)
}

fn is_request_logging_disabled() -> bool {
    let log_preset = normalize_env_value(env::var("LOG_PRESET").ok());
    let disabled = normalize_env_value(env::var("LOG_DISABLE_REQUEST_LOGGING").ok());
    is_request_logging_disabled_values(log_preset.as_deref(), disabled.as_deref())
}

fn request_log(message: impl AsRef<str>) {
    if !is_request_logging_disabled() {
        println!("{}", message.as_ref());
    }
}

#[derive(Clone)]
pub struct HttpState {
    app: AppState,
    controls: HttpControls,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmStreamRequest {
    stream_id: String,
    request: Value,
}

#[derive(Debug, Deserialize)]
struct ProfileExportQuery {
    format: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
struct HealthQuery {
    probe: Option<String>,
}

impl HealthQuery {
    fn requests_writable_probe(&self) -> bool {
        self.probe
            .as_deref()
            .is_some_and(|value| value.is_empty() || enabled_env_flag(value))
    }
}

pub async fn serve(state: AppState, addr: SocketAddr) -> Result<(), std::io::Error> {
    let listener = tokio::net::TcpListener::bind(addr).await?;
    serve_listener(state, listener, std::future::pending()).await
}

pub async fn serve_listener<F>(
    state: AppState,
    listener: tokio::net::TcpListener,
    shutdown: F,
) -> Result<(), std::io::Error>
where
    F: std::future::Future<Output = ()> + Send + 'static,
{
    // Before any client loads, so a moved Spotify sign-in finds the Music Player switched on.
    integrations::migrate_legacy_spotify_sign_in(&state);
    cleanup_stale_profile_uploads(&state);
    axum::serve(
        listener,
        router(state).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown)
    .await
}

fn cleanup_stale_profile_uploads(state: &AppState) {
    let dir = state.data_dir.join(".profile-upload-imports");
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            let _ = std::fs::remove_file(path);
        }
    }
}

pub fn router(state: AppState) -> Router {
    crate::http_storage_events::install_storage_change_feed();
    let security = SecurityConfig::from_env();
    let cors_security = security.clone();
    let controls = HttpControls::new(security.clone());
    integrations::check_spotify_redirect_uri_config();
    Router::new()
        .route("/health", get(health))
        .route("/license", get(license_text))
        .route("/notice", get(notice_text))
        .route("/source", get(source_info))
        .route(SPOTIFY_CALLBACK_PATH, get(spotify_callback))
        .route(
            runner_gate::RUNNER_AUTHORIZE_PATH,
            post(runner_gate::runner_authorize),
        )
        .route("/api/invoke", post(invoke))
        .route("/api/profile/export", get(profile_export_download))
        .route(
            "/api/profile/import/preview",
            post(profile_import_preview_upload)
                .layer(DefaultBodyLimit::max(MAX_PROFILE_UPLOAD_BODY_BYTES)),
        )
        .route(
            "/api/profile/import",
            post(profile_import_upload).layer(DefaultBodyLimit::max(MAX_PROFILE_UPLOAD_BODY_BYTES)),
        )
        .route(
            "/api/profile/import/events",
            post(profile_import_upload_stream)
                .layer(DefaultBodyLimit::max(MAX_PROFILE_UPLOAD_BODY_BYTES)),
        )
        .route("/api/import/st-bulk/run", post(import_st_bulk_run_stream))
        .route("/api/deki/prompt/stream", post(deki_prompt_stream))
        .route("/api/events/stream", post(storage_events_stream))
        .route("/api/sidecar/v1/embeddings", post(sidecar_embeddings))
        .route("/api/assets/{kind}/{*path}", get(managed_asset))
        .route("/api/llm/stream", post(llm_stream))
        .route(
            "/api/llm/stream/{stream_id}/cancel",
            post(llm_stream_cancel),
        )
        .layer(build_cors_layer(cors_security))
        .layer(DefaultBodyLimit::max(MAX_API_BODY_BYTES))
        .layer(middleware::from_fn_with_state(
            controls.clone(),
            api_controls_middleware,
        ))
        .with_state(HttpState {
            app: state,
            controls,
        })
}

async fn health(State(state): State<HttpState>, Query(query): Query<HealthQuery>) -> Json<Value> {
    if query.requests_writable_probe() {
        let writable = state
            .controls
            .health_probe_cache
            .data_dir_writable(&state.app.data_dir.join("data"), Instant::now())
            .await;
        return Json(json!({ "ok": true, "runtime": "de-koi-server", "writable": writable }));
    }

    Json(json!({ "ok": true, "runtime": "de-koi-server" }))
}

const SPOTIFY_CALLBACK_PATH: &str = "/spotify/callback";

/// Finishes a Spotify sign-in on the hosted server. Needs no login (the browser coming back from
/// Spotify has none), so it accepts only GET and only finishes a waiting single-use sign-in.
async fn spotify_callback(
    State(state): State<HttpState>,
    method: Method,
    RawQuery(query): RawQuery,
) -> Response {
    // axum also routes HEAD to GET handlers.
    if method != Method::GET {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let (status, page) =
        integrations::spotify_callback_page(&state.app, query.as_deref().unwrap_or_default()).await;
    let mut response = (
        StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_REQUEST),
        page,
    )
        .into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/html; charset=utf-8"),
    );
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn license_text() -> Response {
    static_text_response("text/plain; charset=utf-8", LICENSE_TEXT)
}

async fn notice_text() -> Response {
    static_text_response("text/markdown; charset=utf-8", NOTICE_TEXT)
}

async fn source_info() -> Json<Value> {
    Json(json!({
        "name": "De-Koi",
        "runtime": "de-koi-server",
        "version": env!("CARGO_PKG_VERSION"),
        "sourceRepository": SOURCE_REPOSITORY_URL,
        "sourceCommit": option_env!("DE_KOI_SOURCE_COMMIT"),
        "license": "AGPL-3.0-or-later",
        "licensePath": "LICENSE.txt",
        "noticePath": "NOTICE.md",
        "correspondingSource": "Use the source repository and release source commit for the exact version you received or interact with."
    }))
}

fn static_text_response(content_type: &'static str, body: &'static str) -> Response {
    let mut response = body.into_response();
    response
        .headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
    response
}

fn health_probe_filename() -> String {
    let suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or_default();
    format!(".de-koi-health-{}-{suffix}.tmp", std::process::id())
}

async fn probe_data_dir_writable(data_dir: &FsPath) -> bool {
    if tokio::fs::create_dir_all(data_dir).await.is_err() {
        return false;
    }

    let path = data_dir.join(health_probe_filename());
    if tokio::fs::write(&path, b"ok").await.is_err() {
        return false;
    }

    tokio::fs::remove_file(&path).await.is_ok()
}

#[derive(Debug, Clone)]
struct HealthProbeCache {
    state: Arc<Mutex<Option<HealthProbeCacheEntry>>>,
}

#[derive(Debug, Clone, Copy)]
struct HealthProbeCacheEntry {
    writable: bool,
    checked_at: Instant,
}

impl Default for HealthProbeCache {
    fn default() -> Self {
        Self {
            state: Arc::new(Mutex::new(None)),
        }
    }
}

impl HealthProbeCache {
    async fn data_dir_writable(&self, data_dir: &FsPath, now: Instant) -> bool {
        if let Some(writable) = self.cached_writable(now) {
            return writable;
        }

        let writable = probe_data_dir_writable(data_dir).await;
        let mut state = self
            .state
            .lock()
            .expect("health probe cache should not be poisoned");
        *state = Some(HealthProbeCacheEntry {
            writable,
            checked_at: now,
        });
        writable
    }

    fn cached_writable(&self, now: Instant) -> Option<bool> {
        let state = self
            .state
            .lock()
            .expect("health probe cache should not be poisoned");
        let entry = state.as_ref()?;
        now.checked_duration_since(entry.checked_at)
            .filter(|elapsed| *elapsed < HEALTH_WRITABLE_PROBE_TTL)
            .map(|_| entry.writable)
    }
}

async fn managed_asset(
    State(state): State<HttpState>,
    Path((kind, path)): Path<(String, String)>,
) -> Result<Response, HttpError> {
    let path = managed_asset_path(&state.app, &kind, &path)?;
    let mut file = tokio::fs::File::open(&path)
        .await
        .map_err(|error| match error.kind() {
            ErrorKind::NotFound => AppError::not_found("Managed asset was not found"),
            _ => AppError::from(error),
        })?;
    let metadata = file.metadata().await.map_err(AppError::from)?;
    let (tx, rx) = mpsc::channel::<Result<Vec<u8>, std::io::Error>>(2);
    tokio::spawn(async move {
        let mut buffer = vec![0; 64 * 1024];
        loop {
            match file.read(&mut buffer).await {
                Ok(0) => break,
                Ok(count) => {
                    if tx.send(Ok(buffer[..count].to_vec())).await.is_err() {
                        break;
                    }
                }
                Err(error) => {
                    let _ = tx.send(Err(error)).await;
                    break;
                }
            }
        }
    });
    let mut response = Body::from_stream(ReceiverStream::new(rx)).into_response();
    apply_managed_asset_headers(response.headers_mut(), &kind, &path, &metadata);
    Ok(response)
}

fn apply_managed_asset_headers(
    headers: &mut HeaderMap,
    kind: &str,
    path: &FsPath,
    metadata: &std::fs::Metadata,
) {
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(content_type_for_path(path)),
    );
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; style-src 'unsafe-inline'; sandbox"),
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static(cache_control_for_managed_asset(kind)),
    );
    if let Some(etag) = asset_etag(metadata) {
        headers.insert(header::ETAG, etag);
    }
}

fn cache_control_for_managed_asset(kind: &str) -> &'static str {
    match kind {
        "avatar" | "avatar-thumbnail" | "thumbnail" => "no-cache",
        _ => "public, max-age=86400",
    }
}

fn asset_etag(metadata: &std::fs::Metadata) -> Option<HeaderValue> {
    let modified = metadata
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_nanos();
    HeaderValue::from_str(&format!("\"{:x}-{modified:x}\"", metadata.len())).ok()
}

fn managed_asset_path(state: &AppState, kind: &str, path: &str) -> Result<PathBuf, AppError> {
    match kind {
        "avatar" => avatar_asset_path(state, path),
        "avatar-thumbnail" => avatar_thumbnail_asset_path(state, path),
        "background" => state.background_path(path),
        "font" => fonts::font_file_path(state, path),
        "gallery" => gallery_asset_path(state, path),
        "entity-image" => entity_image_asset_path(state, path),
        "lorebook" => {
            let response = lorebook_images::lorebook_image_file_path(state, path)?;
            response
                .get("path")
                .and_then(Value::as_str)
                .map(PathBuf::from)
                .ok_or_else(|| AppError::not_found("Lorebook image was not found"))
        }
        "thumbnail" => managed_thumbnail_asset_path(state, path),
        "sprite" => sprite_asset_path(state, path),
        "voice-note" => voice_note_asset_path(state, path),
        _ => Err(AppError::not_found("Managed asset type was not found")),
    }
}

fn entity_image_asset_path(state: &AppState, path: &str) -> Result<PathBuf, AppError> {
    let mut segments = path.split('/');
    let collection = managed_asset_path_segment(
        segments
            .next()
            .ok_or_else(|| AppError::not_found("Entity image was not found"))?,
        "Entity image was not found",
    )?;
    let filename = managed_asset_filename(
        segments
            .next()
            .ok_or_else(|| AppError::not_found("Entity image was not found"))?,
        "Entity image was not found",
    )?;
    if segments.next().is_some() {
        return Err(AppError::not_found("Entity image was not found"));
    }
    let response = entity_images::entity_image_file_path(state, &collection, &filename)?;
    response
        .get("path")
        .and_then(Value::as_str)
        .map(PathBuf::from)
        .ok_or_else(|| AppError::not_found("Entity image was not found"))
}

fn managed_thumbnail_asset_path(state: &AppState, path: &str) -> Result<PathBuf, AppError> {
    let mut segments = path.split('/');
    let kind = managed_asset_path_segment(
        segments
            .next()
            .ok_or_else(|| AppError::not_found("Managed thumbnail asset was not found"))?,
        "Managed thumbnail asset was not found",
    )?;
    let size = managed_asset_path_segment(
        segments
            .next()
            .ok_or_else(|| AppError::not_found("Managed thumbnail asset was not found"))?,
        "Managed thumbnail asset was not found",
    )?
    .parse::<u32>()
    .map_err(|_| AppError::invalid_input("Unsupported managed thumbnail size"))?;
    let asset_path = segments.collect::<Vec<_>>().join("/");
    if asset_path.trim().is_empty() {
        return Err(AppError::not_found("Managed thumbnail asset was not found"));
    }
    let kind = managed_thumbnails::ManagedThumbnailKind::parse(&kind)?;
    managed_thumbnails::managed_thumbnail_path(state, kind, &asset_path, size)
}

fn sprite_asset_path(state: &AppState, path: &str) -> Result<PathBuf, AppError> {
    let mut segments = path.split('/');
    let owner_type = managed_asset_path_segment(
        segments
            .next()
            .ok_or_else(|| AppError::not_found("Sprite asset was not found"))?,
        "Sprite asset was not found",
    )?;
    let owner_id = managed_asset_path_segment(
        segments
            .next()
            .ok_or_else(|| AppError::not_found("Sprite asset was not found"))?,
        "Sprite asset was not found",
    )?;
    let filename = managed_asset_filename(
        segments
            .next()
            .ok_or_else(|| AppError::not_found("Sprite asset was not found"))?,
        "Sprite asset was not found",
    )?;
    if segments.next().is_some() {
        return Err(AppError::not_found("Sprite asset was not found"));
    }

    match owner_type.as_str() {
        "character" => Ok(state.data_dir.join("sprites").join(owner_id).join(filename)),
        "persona" => Ok(state
            .data_dir
            .join("sprites")
            .join("personas")
            .join(owner_id)
            .join(filename)),
        _ => Err(AppError::not_found("Sprite asset was not found")),
    }
}

fn managed_asset_path_segment(
    value: &str,
    not_found_message: &'static str,
) -> Result<String, AppError> {
    let value = value.trim();
    if value.is_empty()
        || value == "."
        || value == ".."
        || value.contains("..")
        || value.contains('\\')
        || value.contains(':')
    {
        return Err(AppError::not_found(not_found_message));
    }
    Ok(value.to_string())
}

/// `<chat id>/<file name>` inside `voice-notes/`.
fn voice_note_asset_path(state: &AppState, path: &str) -> Result<PathBuf, AppError> {
    const NOT_FOUND: &str = "Voice note was not found";
    let (chat_id, filename) = path
        .split_once('/')
        .ok_or_else(|| AppError::not_found(NOT_FOUND))?;
    let chat_id = managed_asset_path_segment(chat_id, NOT_FOUND)?;
    Ok(state
        .data_dir
        .join(crate::storage_commands::integrations::VOICE_NOTES_DIR)
        .join(chat_id)
        .join(managed_asset_filename(filename, NOT_FOUND)?))
}

fn gallery_asset_path(state: &AppState, path: &str) -> Result<PathBuf, AppError> {
    Ok(state
        .data_dir
        .join("gallery")
        .join(managed_asset_filename(path, "Gallery asset was not found")?))
}

fn managed_asset_filename(path: &str, not_found_message: &'static str) -> Result<String, AppError> {
    let filename = path.trim();
    if filename.is_empty()
        || filename == "."
        || filename == ".."
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains(':')
    {
        return Err(AppError::not_found(not_found_message));
    }
    Ok(filename.to_string())
}

fn avatar_asset_path(state: &AppState, path: &str) -> Result<PathBuf, AppError> {
    let segments = avatar_asset_path_segments(path)?;
    let mut asset_path = state.data_dir.join("avatars");
    if segments.len() == 1 {
        asset_path = asset_path.join("characters").join(&segments[0]);
    } else {
        let collection = segments
            .first()
            .ok_or_else(|| AppError::not_found("Avatar asset was not found"))?;
        if !is_avatar_asset_collection(collection) {
            return Err(AppError::not_found("Avatar asset was not found"));
        }
        for segment in segments {
            asset_path = asset_path.join(segment);
        }
    }
    Ok(asset_path)
}

fn avatar_thumbnail_asset_path(state: &AppState, path: &str) -> Result<PathBuf, AppError> {
    let (size, avatar_path) = avatar_thumbnail_request(path)?;
    if let Some(filename) = avatar_path.strip_prefix("inline/") {
        return inline_avatar_thumbnail_asset_path(state, size, filename);
    }
    let source = avatar_asset_path(state, avatar_path)?;
    avatars::avatar_thumbnail_path_for_source(state, &source, size)
}

fn inline_avatar_thumbnail_asset_path(
    state: &AppState,
    size: u32,
    filename: &str,
) -> Result<PathBuf, AppError> {
    if !matches!(size, 64 | 96 | 128 | 256) {
        return Err(AppError::invalid_input("Unsupported avatar thumbnail size"));
    }
    if !is_inline_avatar_thumbnail_filename(filename) {
        return Err(AppError::not_found("Avatar thumbnail asset was not found"));
    }
    Ok(state
        .data_dir
        .join(".avatar-thumbnails")
        .join(size.to_string())
        .join("inline")
        .join(filename))
}

fn is_inline_avatar_thumbnail_filename(filename: &str) -> bool {
    let Some(hash) = filename.strip_suffix(".thumb.png") else {
        return false;
    };
    hash.len() == 64 && hash.as_bytes().iter().all(u8::is_ascii_hexdigit)
}

fn avatar_thumbnail_request(path: &str) -> Result<(u32, &str), AppError> {
    let (size, avatar_path) = path
        .trim()
        .split_once('/')
        .ok_or_else(|| AppError::not_found("Avatar thumbnail asset was not found"))?;
    let size = size
        .parse::<u32>()
        .map_err(|_| AppError::invalid_input("Unsupported avatar thumbnail size"))?;
    if avatar_path.trim().is_empty() {
        return Err(AppError::not_found("Avatar thumbnail asset was not found"));
    }
    Ok((size, avatar_path))
}

fn avatar_asset_filename(path: &str) -> Result<String, AppError> {
    managed_asset_filename(path, "Avatar asset was not found")
}

fn avatar_asset_path_segments(path: &str) -> Result<Vec<String>, AppError> {
    let value = path.trim();
    if value.is_empty() {
        return Err(AppError::not_found("Avatar asset was not found"));
    }
    let mut segments = Vec::new();
    for segment in value.split('/') {
        segments.push(avatar_asset_filename(segment)?);
    }
    if segments.is_empty() {
        return Err(AppError::not_found("Avatar asset was not found"));
    }
    Ok(segments)
}

fn is_avatar_asset_collection(value: &str) -> bool {
    matches!(
        value,
        "characters" | "personas" | "character-groups" | "persona-groups" | "npc"
    )
}

fn content_type_for_path(path: &FsPath) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "avif" => "image/avif",
        "gif" => "image/gif",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "otf" => "font/otf",
        "ttf" => "font/ttf",
        "wav" => "audio/wav",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "webm" => "video/webm",
        _ => "application/octet-stream",
    }
}

/// ` entity=<name>` for a storage command that names its entity, so a slow `storage_list` in the request log can
/// be traced to one collection. Only short plain names are logged; anything else logs nothing.
fn invoke_entity_log_note(request: &InvokeRequest) -> String {
    request
        .args
        .as_ref()
        .and_then(|args| args.get("entity"))
        .and_then(Value::as_str)
        .filter(|entity| {
            !entity.is_empty()
                && entity.len() <= 64
                && entity
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        })
        .map(|entity| format!(" entity={entity}"))
        .unwrap_or_default()
}

async fn invoke(
    State(state): State<HttpState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Extension(AuthorizedDekiRuntimeOwner(runtime_owner)): Extension<AuthorizedDekiRuntimeOwner>,
    headers: HeaderMap,
    Json(request): Json<InvokeRequest>,
) -> Response {
    let command = request.command.clone();
    let entity_note = invoke_entity_log_note(&request);
    let started = Instant::now();
    request_log(format!("invoke {command} started{entity_note}"));
    let rate_limit =
        state
            .controls
            .rate_limiter
            .check_invoke_command(addr.ip(), &command, Instant::now());
    if let Some(outcome) = rate_limit.as_ref().filter(|outcome| !outcome.is_allowed()) {
        let mut response = api_json_error_response(
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "Too many requests",
        );
        apply_rate_limit_headers(response.headers_mut(), outcome);
        return response;
    }
    if let Err(error) = require_admin_access_for_command(&command, &headers, addr.ip()) {
        let mut response = app_error_response(error);
        if let Some(outcome) = &rate_limit {
            apply_rate_limit_headers(response.headers_mut(), outcome);
        }
        return response;
    }
    if let Err(error) =
        require_admin_access_for_invoke_request(&state.app, &request, &headers, addr.ip())
    {
        let mut response = app_error_response(error);
        if let Some(outcome) = &rate_limit {
            apply_rate_limit_headers(response.headers_mut(), outcome);
        }
        return response;
    }
    let allow_source_edits =
        env_value("ADMIN_SECRET").is_none() || caller_has_admin_access(addr.ip(), &headers);
    match dispatch_for_runtime_owner_with_source_access(
        &state.app,
        request,
        runtime_owner,
        allow_source_edits,
    )
    .await
    {
        Ok(value) => {
            request_log(format!(
                "invoke {command} ok in {}ms{entity_note}",
                started.elapsed().as_millis()
            ));
            let mut response = Json(value).into_response();
            if let Some(outcome) = &rate_limit {
                apply_rate_limit_headers(response.headers_mut(), outcome);
            }
            response
        }
        Err(error) => {
            request_log(format!(
                "invoke {command} error code={} message={} in {}ms{entity_note}",
                error.code,
                redact_sensitive_text(&error.message),
                started.elapsed().as_millis()
            ));
            let mut response = app_error_response(error);
            if let Some(outcome) = &rate_limit {
                apply_rate_limit_headers(response.headers_mut(), outcome);
            }
            response
        }
    }
}

async fn profile_export_download(
    State(state): State<HttpState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Query(query): Query<ProfileExportQuery>,
) -> Result<Response, HttpError> {
    require_admin_access_for_command("profile_export", &headers, addr.ip())?;
    let started = Instant::now();
    request_log("profile_export_download started");
    let app = state.app.clone();
    let format = query.format;
    let download = run_blocking_profile_export_download(move || {
        profile::export_profile_download(&app, format.as_deref())
    })
    .await?;
    request_log(format!(
        "profile_export_download ok bytes={} in {}ms",
        download.bytes.len(),
        started.elapsed().as_millis()
    ));
    let content_length = download.bytes.len();
    let mut response = Body::from(download.bytes).into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(download.content_type),
    );
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!(
            "attachment; filename=\"{}\"",
            download.filename.replace('"', "")
        ))
        .unwrap_or_else(|_| HeaderValue::from_static("attachment")),
    );
    if let Ok(value) = HeaderValue::from_str(&content_length.to_string()) {
        response.headers_mut().insert(header::CONTENT_LENGTH, value);
    }
    Ok(response)
}

async fn run_blocking_profile_export_download<T: Send + 'static>(
    operation: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tokio::task::spawn_blocking(operation)
        .await
        .map_err(|error| AppError::new("task_join_error", error.to_string()))?
}

async fn profile_import_upload(
    State(state): State<HttpState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    mut multipart: Multipart,
) -> Response {
    let started = Instant::now();
    request_log("profile_import_upload started");
    let result = async {
        require_admin_access_for_command("profile_import_upload", &headers, addr.ip())?;
        let upload_guard = profile_upload_temp_file(&state.app, &mut multipart).await?;
        profile::import_profile_file(&state.app, upload_guard.path())
    }
    .await;

    match result {
        Ok(value) => {
            request_log(format!(
                "profile_import_upload ok in {}ms",
                started.elapsed().as_millis()
            ));
            Json(value).into_response()
        }
        Err(error) => {
            request_log(format!(
                "profile_import_upload error code={} message={} in {}ms",
                error.code,
                redact_sensitive_text(&error.message),
                started.elapsed().as_millis()
            ));
            app_error_response(error)
        }
    }
}

async fn profile_import_upload_stream(
    State(state): State<HttpState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    mut multipart: Multipart,
) -> Result<Sse<KeepAliveStream<ReceiverStream<Result<Event, Infallible>>>>, HttpError> {
    require_admin_access_for_command("profile_import_upload_stream", &headers, addr.ip())?;
    let upload_guard = profile_upload_temp_file(&state.app, &mut multipart).await?;
    let (tx, rx) = mpsc::channel::<Result<Event, Infallible>>(SSE_EVENT_CHANNEL_CAPACITY);
    tokio::spawn(async move {
        let started = Instant::now();
        request_log("profile_import_upload_stream started");
        let import_state = state.app.clone();
        let import_path = upload_guard.path().to_path_buf();
        let progress_tx = tx.clone();
        let result = match tokio::task::spawn_blocking(move || {
            profile::import_profile_file_with_preview_fingerprint_and_progress(
                &import_state,
                &import_path,
                None,
                |event| {
                    progress_tx
                        .blocking_send(Ok(Event::default().data(event.to_string())))
                        .map_err(|error| AppError::new("sse_stream_error", error.to_string()))
                },
            )
        })
        .await
        {
            Ok(result) => result,
            Err(error) => Err(AppError::new(
                "profile_import_task_error",
                error.to_string(),
            )),
        };
        drop(upload_guard);
        match result {
            Ok(value) => {
                request_log(format!(
                    "profile_import_upload_stream ok in {}ms",
                    started.elapsed().as_millis()
                ));
                let payload = json!({ "type": "done", "data": value });
                let _ = tx
                    .send(Ok(Event::default().data(payload.to_string())))
                    .await;
            }
            Err(error) => {
                request_log(format!(
                    "profile_import_upload_stream error code={} message={} in {}ms",
                    error.code,
                    redact_sensitive_text(&error.message),
                    started.elapsed().as_millis()
                ));
                let payload = profile_import_error_payload(&error);
                let _ = tx
                    .send(Ok(Event::default().data(payload.to_string())))
                    .await;
            }
        }
    });

    Ok(Sse::new(ReceiverStream::new(rx)).keep_alive(KeepAlive::default()))
}

fn profile_import_error_payload(error: &AppError) -> Value {
    json!({
        "type": "error",
        "data": {
            "code": error.code.clone(),
            "message": redact_sensitive_text(&error.message),
            "details": error.details.clone(),
        },
    })
}

async fn profile_import_preview_upload(
    State(state): State<HttpState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    mut multipart: Multipart,
) -> Response {
    let started = Instant::now();
    request_log("profile_import_preview_upload started");
    let result = async {
        require_admin_access_for_command("profile_import_preview_upload", &headers, addr.ip())?;
        let upload_guard = profile_upload_temp_file(&state.app, &mut multipart).await?;
        profile::preview_profile_file(&state.app, upload_guard.path())
    }
    .await;

    match result {
        Ok(value) => {
            request_log(format!(
                "profile_import_preview_upload ok in {}ms",
                started.elapsed().as_millis()
            ));
            Json(value).into_response()
        }
        Err(error) => {
            request_log(format!(
                "profile_import_preview_upload error code={} message={} in {}ms",
                error.code,
                redact_sensitive_text(&error.message),
                started.elapsed().as_millis()
            ));
            app_error_response(error)
        }
    }
}

struct TempFileGuard {
    path: PathBuf,
}

impl TempFileGuard {
    fn new(path: PathBuf) -> Self {
        Self { path }
    }

    fn path(&self) -> &FsPath {
        &self.path
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        if let Err(error) = std::fs::remove_file(&self.path) {
            if error.kind() != ErrorKind::NotFound {
                log::warn!(
                    "failed to remove temporary profile upload {}: {error}",
                    self.path.display()
                );
            }
        }
    }
}

async fn profile_upload_temp_file(
    state: &AppState,
    multipart: &mut Multipart,
) -> Result<TempFileGuard, AppError> {
    let mut upload_guard: Option<TempFileGuard> = None;
    while let Some(field) = multipart.next_field().await.map_err(|error| {
        AppError::invalid_input(format!("Could not read profile upload: {error}"))
    })? {
        if upload_guard.is_some() {
            return Err(AppError::invalid_input(
                "Profile upload must contain a single file",
            ));
        }
        upload_guard = Some(write_profile_upload_field(state, field).await?);
    }
    upload_guard.ok_or_else(|| AppError::invalid_input("Profile upload file is required"))
}

async fn write_profile_upload_field(
    state: &AppState,
    mut field: Field<'_>,
) -> AppResult<TempFileGuard> {
    let filename = field.file_name().map(ToOwned::to_owned);
    let content_type = field.content_type().map(ToOwned::to_owned);
    let extension = profile_upload_extension(filename.as_deref(), content_type.as_deref())?;
    let upload_dir = state.data_dir.join(".profile-upload-imports");
    tokio::fs::create_dir_all(&upload_dir).await?;
    let (path, mut output) = open_unique_profile_upload_file(&upload_dir, &extension).await?;
    let guard = TempFileGuard::new(path);
    let mut written = 0usize;

    while let Some(chunk) = field.chunk().await.map_err(|error| {
        AppError::invalid_input(format!("Could not read profile upload: {error}"))
    })? {
        written = written
            .checked_add(chunk.len())
            .ok_or_else(profile_upload_too_large_error)?;
        if written > MAX_PROFILE_UPLOAD_BYTES {
            return Err(profile_upload_too_large_error());
        }
        output.write_all(&chunk).await?;
    }
    output.flush().await?;
    drop(output);
    if written == 0 {
        return Err(AppError::invalid_input("Profile upload file is empty"));
    }
    Ok(guard)
}

async fn open_unique_profile_upload_file(
    upload_dir: &FsPath,
    extension: &str,
) -> AppResult<(PathBuf, tokio::fs::File)> {
    for attempt in 0..100 {
        let path = upload_dir.join(profile_upload_temp_filename(extension, attempt));
        match tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .await
        {
            Ok(file) => return Ok((path, file)),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.into()),
        }
    }
    Err(AppError::new(
        "profile_upload_temp_error",
        "Could not create a unique profile upload file",
    ))
}

fn profile_upload_extension(
    filename: Option<&str>,
    content_type: Option<&str>,
) -> AppResult<String> {
    if let Some(extension) = filename
        .and_then(|value| FsPath::new(value).extension())
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
        .filter(|value| matches!(value.as_str(), "json" | "zip" | "db" | "sqlite" | "sqlite3"))
    {
        return Ok(extension);
    }
    let content_type = content_type.unwrap_or_default().to_ascii_lowercase();
    if content_type.contains("json") {
        Ok("json".to_string())
    } else if content_type.contains("zip") {
        Ok("zip".to_string())
    } else if content_type.contains("sqlite") {
        Ok("db".to_string())
    } else {
        Err(AppError::invalid_input(
            "Profile upload must be a .json, .zip, or legacy SQLite .db/.sqlite/.sqlite3 file",
        ))
    }
}

fn profile_upload_temp_filename(extension: &str, attempt: usize) -> String {
    let suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or_default();
    format!(
        "profile-import-{}-{suffix}-{attempt}.{extension}",
        std::process::id()
    )
}

fn profile_upload_too_large_error() -> AppError {
    AppError::with_details(
        "request_body_too_large",
        "Profile upload is too large",
        json!({
            "limitBytes": MAX_PROFILE_UPLOAD_BYTES,
        }),
    )
}

async fn import_st_bulk_run_stream(
    State(state): State<HttpState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<Sse<KeepAliveStream<ReceiverStream<Result<Event, Infallible>>>>, HttpError> {
    require_admin_access_for_command("import_st_bulk_run", &headers, addr.ip())?;
    let (tx, rx) = mpsc::channel::<Result<Event, Infallible>>(SSE_EVENT_CHANNEL_CAPACITY);
    tokio::spawn(async move {
        let started = Instant::now();
        request_log("import_st_bulk_run_stream started");
        let import_state = state.app.clone();
        let progress_tx = tx.clone();
        let result = match tokio::task::spawn_blocking(move || {
            imports::import_stream_callback(&import_state, &["st-bulk", "run"], body, |event| {
                progress_tx
                    .blocking_send(Ok(Event::default().data(event.to_string())))
                    .map_err(|error| AppError::new("sse_stream_error", error.to_string()))
            })
        })
        .await
        {
            Ok(result) => result,
            Err(error) => Err(AppError::new(
                "import_st_bulk_task_error",
                error.to_string(),
            )),
        };

        match result {
            Ok(()) => {
                request_log(format!(
                    "import_st_bulk_run_stream ok in {}ms",
                    started.elapsed().as_millis()
                ));
            }
            Err(error) => {
                request_log(format!(
                    "import_st_bulk_run_stream error code={} message={} in {}ms",
                    error.code,
                    error.message,
                    started.elapsed().as_millis()
                ));
                let payload = json!({
                    "type": "error",
                    "data": {
                        "code": error.code,
                        "message": error.message,
                        "details": error.details,
                    },
                });
                let _ = tx
                    .send(Ok(Event::default().data(payload.to_string())))
                    .await;
            }
        }
    });

    Ok(Sse::new(ReceiverStream::new(rx)).keep_alive(KeepAlive::default()))
}

/// The stream route takes the same `{ "request": DekiPromptRequest }` envelope
/// `/api/invoke` uses for `deki_prompt`; anything else is rejected up front.
fn deki_stream_prompt_request(body: &Value) -> AppResult<Value> {
    match body.get("request") {
        Some(request @ Value::Object(_)) => Ok(request.clone()),
        _ => Err(AppError::invalid_input(
            "Deki prompt streams require a JSON body of the form {\"request\": {...}}.",
        )),
    }
}

/// Hostable streaming variant of `deki_prompt`. Live workspace events are sent
/// as they happen; the stream ends with `done` (carrying the final response,
/// including the complete bounded trace) or `error`.
/// Live storage-change events so other open clients refresh what changed (see `http_storage_events`).
async fn storage_events_stream() -> Sse<KeepAliveStream<ReceiverStream<Result<Event, Infallible>>>>
{
    let events = crate::http_storage_events::spawn_storage_event_stream();
    Sse::new(ReceiverStream::new(events)).keep_alive(KeepAlive::default())
}

async fn deki_prompt_stream(
    State(state): State<HttpState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Extension(AuthorizedDekiRuntimeOwner(runtime_owner)): Extension<AuthorizedDekiRuntimeOwner>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<Sse<KeepAliveStream<ReceiverStream<Result<Event, Infallible>>>>, HttpError> {
    let allow_source_edits =
        env_value("ADMIN_SECRET").is_none() || caller_has_admin_access(addr.ip(), &headers);
    let request = deki_stream_prompt_request(&body)?;
    let (tx, rx) = mpsc::channel::<Result<Event, Infallible>>(SSE_EVENT_CHANNEL_CAPACITY);
    tokio::spawn(async move {
        let started = Instant::now();
        request_log("deki_prompt_stream started");
        let event_tx = tx.clone();
        // A Deki turn emits far fewer events than the channel holds. If a
        // stalled client still fills it, live events are skipped rather than
        // blocking the runtime; `done` carries the authoritative trace.
        let events = deki::DekiEventSink::new(move |event| {
            let _ = event_tx.try_send(Ok(Event::default().data(event.to_string())));
        });
        let session = json!({ "sessionId": request.get("sessionId").cloned() });
        let result = deki::deki_prompt_with_events_and_source_access(
            &state.app,
            request,
            &runtime_owner,
            events,
            allow_source_edits,
        )
        .await;
        let payload = match result {
            Ok(response) => {
                request_log(format!(
                    "deki_prompt_stream ok in {}ms",
                    started.elapsed().as_millis()
                ));
                let done = json!({ "type": "done", "data": response });
                if tx
                    .send(Ok(Event::default().data(done.to_string())))
                    .await
                    .is_err()
                {
                    // The client left before the reply finished (tab closed,
                    // connection dropped): save the reply so it is there when
                    // the user comes back.
                    let app = state.app.clone();
                    let reply = done["data"].clone();
                    let saved = tokio::task::spawn_blocking(move || {
                        deki::persist_detached_reply(&app, &session, &reply)
                    })
                    .await;
                    request_log(format!(
                        "deki_prompt_stream client gone; reply saved={}",
                        matches!(saved, Ok(Ok(true)))
                    ));
                }
                return;
            }
            Err(error) => {
                let redacted_message = redact_sensitive_text(&error.message);
                request_log(format!(
                    "deki_prompt_stream error code={} message={} in {}ms",
                    error.code,
                    redacted_message,
                    started.elapsed().as_millis()
                ));
                json!({
                    "type": "error",
                    "data": {
                        "code": error.code,
                        "message": redacted_message,
                        "details": error.details,
                    },
                })
            }
        };
        let _ = tx
            .send(Ok(Event::default().data(payload.to_string())))
            .await;
    });

    Ok(Sse::new(ReceiverStream::new(rx)).keep_alive(KeepAlive::default()))
}

fn is_privileged_remote_command(command: &str) -> bool {
    matches!(
        command,
        "profile_export"
            | "profile_import"
            | "profile_import_preview_upload"
            | "profile_import_upload"
            | "profile_import_upload_stream"
            | "backup_create"
            | "backup_list"
            | "backup_delete"
            | "backup_download"
            | "import_list_directory"
            | "import_st_bulk_scan"
            | "import_st_bulk_run"
            | "admin_expunge_command"
            | "admin_clear_all_command"
            | "update_apply"
            | "local_sidecar_status"
            | "local_sidecar_log_tail"
            | "local_sidecar_update_config"
            | "local_sidecar_runtime_install"
            | "local_sidecar_download_curated"
            | "local_sidecar_list_huggingface_models"
            | "local_sidecar_download_custom"
            | "local_sidecar_download_cancel"
            | "local_sidecar_delete_model"
            | "local_sidecar_start"
            | "local_sidecar_stop"
            | "local_sidecar_restart"
            | "local_sidecar_test_message"
    )
}

const RUNNER_CALLER_ADMIN_HEADER_NAME: &str = "x-de-koi-runner-caller-admin";

fn build_cors_layer(cors_security: SecurityConfig) -> CorsLayer {
    let allowed_methods = [Method::GET, Method::POST, Method::OPTIONS];
    let allowed_headers = [
        header::AUTHORIZATION,
        header::CONTENT_TYPE,
        header::ACCEPT,
        HeaderName::from_static(CSRF_HEADER_NAME),
        HeaderName::from_static(ADMIN_SECRET_HEADER_NAME),
    ];
    if cors_security.cors_wildcard {
        // Wildcard CORS must never reflect arbitrary Origins with Allow-Credentials: true.
        CorsLayer::new()
            .allow_origin(AllowOrigin::any())
            .allow_methods(allowed_methods)
            .allow_headers(allowed_headers)
    } else {
        CorsLayer::new()
            .allow_origin(AllowOrigin::predicate(move |origin, parts| {
                !parts.uri.path().starts_with("/internal/")
                    && origin
                        .to_str()
                        .ok()
                        .is_some_and(|value| cors_security.is_cors_origin_allowed(value))
            }))
            .allow_methods(allowed_methods)
            .allow_headers(allowed_headers)
            .allow_credentials(true)
    }
}

pub(super) fn caller_has_admin_access(ip: IpAddr, headers: &HeaderMap) -> bool {
    let runner_marked_non_admin = headers
        .get(HeaderName::from_static(RUNNER_CALLER_ADMIN_HEADER_NAME))
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| matches!(value.trim(), "0" | "false"));
    if is_loopback(ip)
        && !runner_marked_non_admin
        && !env_flag_enabled("DE_KOI_REQUIRE_ADMIN_SECRET_ON_LOOPBACK")
        && !env_flag_enabled("MARINARA_REQUIRE_ADMIN_SECRET_ON_LOOPBACK")
    {
        return true;
    }
    let Some(expected) = env_value("ADMIN_SECRET") else {
        return false;
    };
    headers
        .get(HeaderName::from_static(ADMIN_SECRET_HEADER_NAME))
        .and_then(|value| value.to_str().ok())
        .is_some_and(|provided| constant_time_eq(provided.as_bytes(), expected.as_bytes()))
}

fn require_admin_access_for_command(
    command: &str,
    headers: &HeaderMap,
    ip: IpAddr,
) -> Result<(), AppError> {
    if !is_privileged_remote_command(command) {
        return Ok(());
    }
    let runner_marked_non_admin = headers
        .get(HeaderName::from_static(RUNNER_CALLER_ADMIN_HEADER_NAME))
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| matches!(value.trim(), "0" | "false"));
    if is_loopback(ip)
        && !runner_marked_non_admin
        && !env_flag_enabled("DE_KOI_REQUIRE_ADMIN_SECRET_ON_LOOPBACK")
        && !env_flag_enabled("MARINARA_REQUIRE_ADMIN_SECRET_ON_LOOPBACK")
    {
        return Ok(());
    }

    let Some(expected) = env_value("ADMIN_SECRET") else {
        return Err(AppError::new(
            "admin_access_required",
            "This remote command requires ADMIN_SECRET on the runtime.",
        ));
    };
    let Some(header_value) = headers.get(HeaderName::from_static(ADMIN_SECRET_HEADER_NAME)) else {
        return Err(AppError::new(
            "admin_access_required",
            "This remote command requires Admin Access.",
        ));
    };
    let Ok(provided) = header_value.to_str() else {
        return Err(AppError::new(
            "admin_access_invalid",
            "Admin Access header is invalid.",
        ));
    };
    if constant_time_eq(provided.as_bytes(), expected.as_bytes()) {
        Ok(())
    } else {
        Err(AppError::new(
            "admin_access_invalid",
            "Admin Access secret did not match.",
        ))
    }
}

fn request_connection_id(body: &Value) -> Option<&str> {
    body.get("connectionId")
        .or_else(|| body.get("connection_id"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn value_uses_sidecar_provider(value: &Value) -> bool {
    value
        .get("provider")
        .and_then(Value::as_str)
        .is_some_and(|provider| provider.trim() == "sidecar")
}

fn connection_value_uses_sidecar_id(connection: &Value) -> bool {
    connection
        .get("id")
        .and_then(Value::as_str)
        .is_some_and(sidecar::is_sidecar_connection_id)
        || value_uses_sidecar_provider(connection)
}

fn connection_value_uses_sidecar_embedding_target(connection: &Value) -> bool {
    connection_value_uses_sidecar_id(connection)
        || connection
            .get("embeddingConnectionId")
            .and_then(Value::as_str)
            .map(str::trim)
            .is_some_and(sidecar::is_sidecar_connection_id)
}

fn connection_value_has_embedding_model(connection: &Value) -> bool {
    !matches!(
        connection.get("provider").and_then(Value::as_str),
        Some("openai_chatgpt" | "claude_subscription" | "google_ai_plan")
    ) && connection
        .get("embeddingModel")
        .and_then(Value::as_str)
        .is_some_and(|value| !value.trim().is_empty())
}

fn request_connection_object(body: &Value) -> Option<&Value> {
    body.get("connection").filter(|value| value.is_object())
}

fn default_llm_request_uses_sidecar_connection(state: &AppState) -> AppResult<bool> {
    let connections = connection_secrets::connections_for_runtime(state)?;
    let selected = connections
        .iter()
        .find(|connection| {
            connection
                .get("isDefault")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        })
        .or_else(|| connections.first());
    Ok(selected.is_some_and(connection_value_uses_sidecar_id))
}

fn embedding_connection_id_uses_sidecar(state: &AppState, connection_id: &str) -> AppResult<bool> {
    if sidecar::is_sidecar_connection_id(connection_id) {
        return Ok(true);
    }
    let Ok(connection) = connection_secrets::connection_for_runtime(state, connection_id) else {
        return Ok(false);
    };
    Ok(connection_value_uses_sidecar_embedding_target(&connection))
}

fn default_embedding_request_uses_sidecar_connection(
    state: &AppState,
    explicit_model: Option<&str>,
) -> AppResult<bool> {
    let requires_embedding_model = explicit_model
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .is_none();
    let connections = connection_secrets::connections_for_runtime(state)?;

    for candidate in connections
        .iter()
        .filter(|connection| {
            connection
                .get("isDefault")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        })
        .chain(connections.iter().filter(|connection| {
            !connection
                .get("isDefault")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        }))
    {
        if connection_value_uses_sidecar_embedding_target(candidate) {
            return Ok(true);
        }
        let Some(connection_id) = candidate.get("id").and_then(Value::as_str) else {
            continue;
        };
        let Ok((_, embedding_connection)) =
            prompts::resolve_embedding_connection_for_id(state, connection_id)
        else {
            continue;
        };
        if !requires_embedding_model || connection_value_has_embedding_model(&embedding_connection)
        {
            return Ok(false);
        }
    }

    Ok(false)
}

fn llm_request_uses_sidecar_connection(state: &AppState, body: &Value) -> AppResult<bool> {
    if let Some(connection) = request_connection_object(body) {
        return Ok(connection_value_uses_sidecar_id(connection));
    }
    if body
        .get("connection_id")
        .and_then(Value::as_str)
        .is_some_and(sidecar::is_sidecar_connection_id)
    {
        return Ok(true);
    }
    if let Some(connection_id) = body
        .get("connectionId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        return Ok(sidecar::is_sidecar_connection_id(connection_id));
    }
    if value_uses_sidecar_provider(body) {
        return Ok(true);
    }
    if body.get("provider").is_some() && body.get("model").is_some() {
        return Ok(false);
    }
    default_llm_request_uses_sidecar_connection(state)
}

fn embedding_request_uses_sidecar_connection(state: &AppState, body: &Value) -> AppResult<bool> {
    if let Some(connection) = request_connection_object(body) {
        return Ok(connection_value_uses_sidecar_embedding_target(connection));
    }
    if body.get("provider").is_some() {
        return Ok(value_uses_sidecar_provider(body));
    }
    if let Some(connection_id) = request_connection_id(body) {
        return embedding_connection_id_uses_sidecar(state, connection_id);
    }
    default_embedding_request_uses_sidecar_connection(
        state,
        body.get("model").and_then(Value::as_str),
    )
}

fn sidecar_embeddings_endpoint_uses_sidecar(state: &AppState, body: &Value) -> AppResult<bool> {
    if let Some(connection) = request_connection_object(body) {
        return Ok(connection_value_uses_sidecar_embedding_target(connection));
    }
    if body.get("provider").is_some() {
        return Ok(value_uses_sidecar_provider(body));
    }
    if let Some(connection_id) = request_connection_id(body) {
        return embedding_connection_id_uses_sidecar(state, connection_id);
    }
    // `sidecar_embeddings_inner` falls back unconditionally to `sidecar::SIDECAR_CONNECTION_ID`
    // whenever no explicit connection, provider, or connectionId is provided.
    Ok(true)
}

fn invoke_request_uses_sidecar_llm(state: &AppState, request: &InvokeRequest) -> AppResult<bool> {
    let Some(args) = request.args.as_ref().and_then(Value::as_object) else {
        return Ok(false);
    };
    match request.command.as_str() {
        "llm_complete" => args
            .get("request")
            .map(|body| llm_request_uses_sidecar_connection(state, body))
            .unwrap_or(Ok(false)),
        "llm_embed" => args
            .get("body")
            .map(|body| embedding_request_uses_sidecar_connection(state, body))
            .unwrap_or(Ok(false)),
        "connection_test" | "connection_test_message" | "connection_models" => Ok(args
            .get("id")
            .and_then(Value::as_str)
            .is_some_and(sidecar::is_sidecar_connection_id)),
        "llm_list_models" => {
            if let Some(connection_id) = args
                .get("connectionId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
            {
                Ok(sidecar::is_sidecar_connection_id(connection_id))
            } else {
                default_llm_request_uses_sidecar_connection(state)
            }
        }
        "lorebook_vectorize" => {
            if let Some(connection_id) = args
                .get("body")
                .and_then(|body| body.get("connectionId"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
            {
                embedding_connection_id_uses_sidecar(state, connection_id)
            } else {
                default_embedding_request_uses_sidecar_connection(state, None)
            }
        }
        _ => Ok(false),
    }
}

fn require_admin_access_for_sidecar_llm_request(
    state: &AppState,
    body: &Value,
    headers: &HeaderMap,
    ip: IpAddr,
) -> Result<(), AppError> {
    if llm_request_uses_sidecar_connection(state, body)?
        || (inline_request_targets_local_provider(body) && env_value("ADMIN_SECRET").is_some())
    {
        require_admin_access_for_command("local_sidecar_start", headers, ip)
    } else {
        Ok(())
    }
}

fn require_admin_access_for_sidecar_embedding_request(
    state: &AppState,
    body: &Value,
    headers: &HeaderMap,
    ip: IpAddr,
) -> Result<(), AppError> {
    if sidecar_embeddings_endpoint_uses_sidecar(state, body)?
        || (inline_request_targets_local_provider(body) && env_value("ADMIN_SECRET").is_some())
    {
        require_admin_access_for_command("local_sidecar_start", headers, ip)
    } else {
        Ok(())
    }
}

fn is_local_image_source_name(source: &str) -> bool {
    matches!(
        source.trim().to_ascii_lowercase().as_str(),
        "automatic1111"
            | "comfyui"
            | "forge"
            | "sdnext"
            | "drawthings"
            | "invokeai"
            | "swarmui"
            | "fooocus"
            | "codex_subscription"
    )
}

fn value_targets_local_or_private_url(value: Option<&Value>) -> bool {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|url| !url.is_empty())
        .is_some_and(|url| !marinara_security::is_allowed_outbound_url(url, false))
}

fn payload_targets_local_image_source(payload: &Value) -> bool {
    let explicit_match = ["imageGenerationSource", "imageService", "service", "model"]
        .into_iter()
        .filter_map(|key| payload.get(key).and_then(Value::as_str))
        .any(is_local_image_source_name);
    if explicit_match {
        return true;
    }
    if payload
        .get("provider")
        .and_then(Value::as_str)
        .is_some_and(|provider| provider.trim().eq_ignore_ascii_case("image_generation"))
    {
        let inferred = crate::storage_commands::images::image_generation_source(payload);
        if is_local_image_source_name(&inferred) {
            return true;
        }
    }
    false
}

fn connection_payload_targets_local_provider(payload: &Value) -> bool {
    let local_base = value_targets_local_or_private_url(payload.get("baseUrl"))
        || value_targets_local_or_private_url(payload.get("base_url"))
        || value_targets_local_or_private_url(payload.get("embeddingBaseUrl"))
        || value_targets_local_or_private_url(payload.get("embedding_base_url"));
    let is_local_provider =
        payload
            .get("provider")
            .and_then(Value::as_str)
            .is_some_and(|provider| {
                matches!(
                    provider.trim().to_ascii_lowercase().as_str(),
                    "ollama" | "sidecar" | "local" | "codex_subscription"
                )
            });
    local_base || is_local_provider || payload_targets_local_image_source(payload)
}

fn inline_request_targets_local_provider(body: &Value) -> bool {
    if let Some(connection) = request_connection_object(body) {
        if connection_payload_targets_local_provider(connection) {
            return true;
        }
    }
    connection_payload_targets_local_provider(body)
}

fn invoke_request_targets_local_provider(state: &AppState, request: &InvokeRequest) -> bool {
    let args = request.args.as_ref().unwrap_or(&Value::Null);
    match request.command.as_str() {
        "llm_complete" => args
            .get("request")
            .is_some_and(inline_request_targets_local_provider),
        "llm_embed" => args
            .get("body")
            .is_some_and(inline_request_targets_local_provider),
        "tts_update_config" => {
            let body = args
                .get("config")
                .or_else(|| args.get("body"))
                .unwrap_or(&Value::Null);
            let is_pockettts = body
                .get("source")
                .and_then(Value::as_str)
                .is_some_and(|source| source.trim().eq_ignore_ascii_case("pockettts"));
            is_pockettts || value_targets_local_or_private_url(body.get("baseUrl"))
        }
        "storage_create" | "storage_update" => {
            if args.get("entity").and_then(Value::as_str) != Some("connections") {
                return false;
            }
            let payload = args
                .get("value")
                .or_else(|| args.get("patch"))
                .or_else(|| args.get("payload"))
                .unwrap_or(&Value::Null);
            if connection_payload_targets_local_provider(payload) {
                return true;
            }
            if request.command == "storage_update" {
                if let Some(id) = args.get("id").and_then(Value::as_str) {
                    if let Ok(Some(existing)) = state.storage.get("connections", id) {
                        if connection_payload_targets_local_provider(&existing) {
                            return true;
                        }
                    }
                }
            }
            false
        }
        _ => false,
    }
}

fn require_admin_access_for_invoke_request(
    state: &AppState,
    request: &InvokeRequest,
    headers: &HeaderMap,
    ip: IpAddr,
) -> Result<(), AppError> {
    if invoke_request_uses_sidecar_llm(state, request)? {
        return require_admin_access_for_command("local_sidecar_start", headers, ip);
    }
    if invoke_request_targets_local_provider(state, request) && env_value("ADMIN_SECRET").is_some()
    {
        return require_admin_access_for_command("local_sidecar_start", headers, ip);
    }
    Ok(())
}

async fn sidecar_embeddings(
    State(state): State<HttpState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<Json<Value>, HttpError> {
    require_admin_access_for_sidecar_embedding_request(&state.app, &body, &headers, addr.ip())?;
    let started = Instant::now();
    request_log("sidecar_embeddings started");
    let result = sidecar_embeddings_inner(&state.app, body).await;
    match result {
        Ok(value) => {
            request_log(format!(
                "sidecar_embeddings ok in {}ms",
                started.elapsed().as_millis()
            ));
            Ok(Json(value))
        }
        Err(error) => {
            request_log(format!(
                "sidecar_embeddings error code={} message={} in {}ms",
                error.code,
                redact_sensitive_text(&error.message),
                started.elapsed().as_millis()
            ));
            Err(error.into())
        }
    }
}

async fn sidecar_embeddings_inner(state: &AppState, body: Value) -> Result<Value, AppError> {
    let inputs = sidecar_embedding_inputs(&body)?;
    let (connection_id, mut connection) = if let Some(connection) =
        body.get("connection").filter(|value| value.is_object())
    {
        ("request".to_string(), connection.clone())
    } else if body.get("provider").is_some() {
        ("request".to_string(), body.clone())
    } else if let Some(connection_id) = body
        .get("connectionId")
        .or_else(|| body.get("connection_id"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        prompts::resolve_embedding_connection_for_id_async(state, connection_id).await?
    } else {
        prompts::resolve_embedding_connection_for_id_async(state, sidecar::SIDECAR_CONNECTION_ID)
            .await?
    };
    let model = prompts::embedding_model(&connection, body.get("model").and_then(Value::as_str))?;
    if let Some(object) = connection.as_object_mut() {
        object.insert("model".to_string(), Value::String(model.clone()));
    }
    let _sidecar_lease = if sidecar::is_sidecar_connection_id(&connection_id) {
        Some(sidecar::begin_inference_request(state, true).await?)
    } else {
        None
    };

    let prompt_tokens = inputs
        .iter()
        .map(|input| approximate_embedding_tokens(input))
        .sum::<usize>();
    let mut embeddings = Vec::with_capacity(inputs.len());
    for chunk in inputs.chunks(prompts::EMBEDDING_BATCH_SIZE) {
        let texts = chunk.iter().map(String::as_str).collect::<Vec<_>>();
        embeddings.extend(prompts::embed_texts(&connection, &model, &texts).await?);
    }
    let data = embeddings
        .into_iter()
        .enumerate()
        .map(|(index, embedding)| {
            json!({
                "object": "embedding",
                "index": index,
                "embedding": embedding
            })
        })
        .collect::<Vec<_>>();

    Ok(json!({
        "object": "list",
        "data": data,
        "model": model,
        "usage": {
            "prompt_tokens": prompt_tokens,
            "total_tokens": prompt_tokens
        },
        "marinara": {
            "runtime": "de-koi-server",
            "replacementFor": "/api/sidecar/v1/embeddings",
            "embeddingConnectionId": connection_id
        }
    }))
}

fn sidecar_embedding_inputs(body: &Value) -> Result<Vec<String>, AppError> {
    let input = body
        .get("input")
        .ok_or_else(|| AppError::invalid_input("input is required"))?;
    match input {
        Value::String(value) => Ok(vec![value.clone()]),
        Value::Array(items) => {
            let values = items
                .iter()
                .map(|item| {
                    item.as_str()
                        .map(ToOwned::to_owned)
                        .ok_or_else(|| AppError::invalid_input("input array must contain strings"))
                })
                .collect::<Result<Vec<_>, _>>()?;
            if values.is_empty() {
                Err(AppError::invalid_input("input must not be empty"))
            } else {
                Ok(values)
            }
        }
        _ => Err(AppError::invalid_input(
            "input must be a string or an array of strings",
        )),
    }
}

fn approximate_embedding_tokens(input: &str) -> usize {
    input.split_whitespace().count().max(1)
}

async fn llm_stream(
    State(state): State<HttpState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<LlmStreamRequest>,
) -> Result<Sse<KeepAliveStream<ReceiverStream<Result<Event, Infallible>>>>, HttpError> {
    require_admin_access_for_sidecar_llm_request(&state.app, &body.request, &headers, addr.ip())?;
    let (tx, rx) = mpsc::channel::<Result<Event, Infallible>>(SSE_EVENT_CHANNEL_CAPACITY);
    tokio::spawn(async move {
        let stream_id = body.stream_id.clone();
        let started = Instant::now();
        request_log(format!("llm_stream {stream_id} started"));
        let disconnect_tx = tx.clone();
        let mut backlog = LlmSseBacklog::new(tx);
        let result = tokio::select! {
            _ = disconnect_tx.closed() => {
                request_log(format!(
                    "llm_stream {stream_id} client disconnected in {}ms",
                    started.elapsed().as_millis()
                ));
                return;
            }
            result = llm::llm_stream_events(&state.app, body.stream_id, body.request, |event| {
                backlog.enqueue(event)
            }) => result,
        };

        match result {
            Ok(()) => match backlog.flush().await {
                Ok(()) => {
                    request_log(format!(
                        "llm_stream {stream_id} ok in {}ms",
                        started.elapsed().as_millis()
                    ));
                }
                Err(error) => {
                    request_log(format!(
                        "llm_stream {stream_id} error code={} message={} in {}ms",
                        error.code,
                        redact_sensitive_text(&error.message),
                        started.elapsed().as_millis()
                    ));
                }
            },
            Err(error) => {
                let redacted_message = redact_sensitive_text(&error.message);
                request_log(format!(
                    "llm_stream {stream_id} error code={} message={} in {}ms",
                    error.code,
                    redacted_message,
                    started.elapsed().as_millis()
                ));
                let payload = json!({
                    "type": "error",
                    "code": error.code,
                    "message": redacted_message,
                    "data": error.details,
                });
                if backlog.flush().await.is_ok() {
                    let _ = backlog.send(payload).await;
                }
            }
        }
    });

    Ok(Sse::new(ReceiverStream::new(rx)).keep_alive(KeepAlive::default()))
}

struct LlmSseBacklog {
    sender: mpsc::Sender<Result<Event, Infallible>>,
    pending: VecDeque<String>,
    pending_bytes: usize,
}

impl LlmSseBacklog {
    fn new(sender: mpsc::Sender<Result<Event, Infallible>>) -> Self {
        Self {
            sender,
            pending: VecDeque::new(),
            pending_bytes: 0,
        }
    }

    fn enqueue(&mut self, event: Value) -> AppResult<()> {
        self.flush_ready()?;
        let data = serde_json::to_string(&event)?;
        if !self.pending.is_empty() {
            return self.buffer(data);
        }

        match self
            .sender
            .try_send(Ok(Event::default().data(data.clone())))
        {
            Ok(()) => Ok(()),
            Err(mpsc::error::TrySendError::Full(_)) => self.buffer(data),
            Err(mpsc::error::TrySendError::Closed(_)) => Err(AppError::new(
                "sse_stream_error",
                "Remote LLM stream reader disconnected",
            )),
        }
    }

    fn flush_ready(&mut self) -> AppResult<()> {
        while let Some(data) = self.pending.pop_front() {
            self.pending_bytes = self.pending_bytes.saturating_sub(data.len());
            match self
                .sender
                .try_send(Ok(Event::default().data(data.clone())))
            {
                Ok(()) => {}
                Err(mpsc::error::TrySendError::Full(_)) => {
                    self.pending_bytes += data.len();
                    self.pending.push_front(data);
                    break;
                }
                Err(mpsc::error::TrySendError::Closed(_)) => {
                    return Err(AppError::new(
                        "sse_stream_error",
                        "Remote LLM stream reader disconnected",
                    ));
                }
            }
        }
        Ok(())
    }

    fn buffer(&mut self, data: String) -> AppResult<()> {
        let next_bytes = self.pending_bytes.saturating_add(data.len());
        if next_bytes > MAX_LLM_SSE_BACKLOG_BYTES {
            return Err(AppError::new(
                "sse_stream_backlog_overflow",
                "Remote LLM stream reader remained stalled beyond the safe backlog limit",
            ));
        }
        self.pending_bytes = next_bytes;
        self.pending.push_back(data);
        Ok(())
    }

    async fn flush(&mut self) -> AppResult<()> {
        while let Some(data) = self.pending.pop_front() {
            self.pending_bytes = self.pending_bytes.saturating_sub(data.len());
            self.sender
                .send(Ok(Event::default().data(data)))
                .await
                .map_err(|_| {
                    AppError::new("sse_stream_error", "Remote LLM stream reader disconnected")
                })?;
        }
        Ok(())
    }

    async fn send(&self, event: Value) -> AppResult<()> {
        let data = serde_json::to_string(&event)?;
        self.sender
            .send(Ok(Event::default().data(data)))
            .await
            .map_err(|_| AppError::new("sse_stream_error", "Remote LLM stream reader disconnected"))
    }
}

async fn llm_stream_cancel(
    State(state): State<HttpState>,
    Path(stream_id): Path<String>,
) -> Result<Json<Value>, HttpError> {
    let started = Instant::now();
    request_log(format!("llm_stream_cancel {stream_id} started"));
    match llm::llm_stream_cancel(&state.app, &stream_id) {
        Ok(value) => {
            request_log(format!(
                "llm_stream_cancel {stream_id} ok in {}ms",
                started.elapsed().as_millis()
            ));
            Ok(Json(value))
        }
        Err(error) => {
            request_log(format!(
                "llm_stream_cancel {stream_id} error code={} message={} in {}ms",
                error.code,
                redact_sensitive_text(&error.message),
                started.elapsed().as_millis()
            ));
            Err(error.into())
        }
    }
}

struct HttpError(AppError);

impl From<AppError> for HttpError {
    fn from(value: AppError) -> Self {
        Self(value)
    }
}

fn app_error_response(error: AppError) -> Response {
    HttpError(error).into_response()
}

impl IntoResponse for HttpError {
    fn into_response(self) -> Response {
        let status = http_status_for_app_error(&self.0);
        let payload = json!({
            "code": self.0.code,
            "message": redact_sensitive_text(&self.0.message),
            "details": self.0.details,
        });
        (status, Json(payload)).into_response()
    }
}

fn http_status_for_app_error(error: &AppError) -> StatusCode {
    match error.code.as_str() {
        "not_found" => StatusCode::NOT_FOUND,
        "conflict" => StatusCode::CONFLICT,
        "invalid_input" | "invalid_image" => StatusCode::BAD_REQUEST,
        "openrouter_login_invalid_code"
        | "openrouter_login_expired"
        | "openrouter_login_wrong_mode"
        | "openrouter_login_wrong_provider"
        | "openrouter_login_rejected"
        | "google_ai_plan_invalid_code"
        | "google_ai_plan_login_expired"
        | "google_ai_plan_login_rejected"
        | "google_ai_plan_login_failed"
        | "google_ai_plan_no_refresh_token"
        | "google_ai_plan_missing_scope" => StatusCode::BAD_REQUEST,
        "google_ai_plan_auth_missing"
        | "google_ai_plan_auth_expired"
        | "google_ai_plan_unauthorized" => StatusCode::UNAUTHORIZED,
        "google_ai_plan_network" | "google_ai_plan_refresh_failed" => StatusCode::BAD_GATEWAY,
        "openrouter_login_missing_connection" => StatusCode::NOT_FOUND,
        "openrouter_login_network" | "openrouter_login_no_key" => StatusCode::BAD_GATEWAY,
        "request_body_too_large" => StatusCode::PAYLOAD_TOO_LARGE,
        "sidecar_inference_busy" => StatusCode::CONFLICT,
        "admin_access_invalid" => StatusCode::UNAUTHORIZED,
        "admin_access_required" => StatusCode::FORBIDDEN,
        "sprite_generation_timeout" => StatusCode::GATEWAY_TIMEOUT,
        "custom_tool_script_unsupported" => StatusCode::UNPROCESSABLE_ENTITY,
        "embedding_network_error"
        | "embedding_provider_error"
        | "embedding_response_error"
        | "llm_network_error"
        | "llm_provider_error"
        | "llm_response_error"
        | "connection_network_error"
        | "connection_provider_error"
        | "connection_response_error" => StatusCode::BAD_GATEWAY,
        "unsupported_command" => StatusCode::NOT_IMPLEMENTED,
        "io_error" if is_storage_unavailable_io_error(error) => StatusCode::SERVICE_UNAVAILABLE,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

fn is_storage_unavailable_io_error(error: &AppError) -> bool {
    let details = error
        .details
        .as_ref()
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_ascii_lowercase();
    let message = error.message.to_ascii_lowercase();

    let storage_unavailable_message = [
        "permission denied",
        "read-only",
        "read only",
        "readonly",
        "database is locked",
        "database is busy",
        "resource busy",
        "storage is unavailable",
        "storage full",
        "no space left on device",
        "disk full",
        "quota exceeded",
    ]
    .iter()
    .any(|needle| message.contains(needle));

    matches!(
        details.as_str(),
        "permission denied"
            | "read-only filesystem"
            | "resource busy"
            | "operation would block"
            | "timed out"
            | "operation interrupted"
            | "storage full"
            | "quota exceeded"
            | "write zero"
    ) || storage_unavailable_message
}

#[derive(Debug, Clone)]
struct HttpControls {
    security: SecurityConfig,
    rate_limiter: ApiRateLimiter,
    health_probe_cache: HealthProbeCache,
}

impl HttpControls {
    fn new(security: SecurityConfig) -> Self {
        Self {
            security,
            rate_limiter: ApiRateLimiter::default(),
            health_probe_cache: HealthProbeCache::default(),
        }
    }
}

#[derive(Debug, Clone)]
struct SecurityConfig {
    cors_wildcard: bool,
    cors_origins: Vec<String>,
    basic_auth: Option<BasicAuthConfig>,
    basic_auth_realm: String,
    ip_allowlist: Option<Vec<CidrEntry>>,
    trusted_proxies: Option<Vec<CidrEntry>>,
    trusted_private_networks: Vec<CidrEntry>,
    allow_unauthenticated_private_network: bool,
    allow_unauthenticated_remote: bool,
    bypass_tailscale: bool,
    bypass_docker: bool,
    require_auth_for_docker_proxy: bool,
    csrf_trusted_origins: Vec<String>,
}

#[derive(Debug, Clone)]
struct BasicAuthConfig {
    principal: String,
    expected_header: Vec<u8>,
}

#[derive(Debug, Clone)]
struct CidrEntry {
    network: IpAddr,
    prefix: u8,
}

#[derive(Debug)]
struct SecurityRejection {
    status: StatusCode,
    code: &'static str,
    message: String,
    www_authenticate: Option<String>,
}

#[derive(Debug, Clone)]
struct ApiRateLimiter {
    state: Arc<Mutex<ApiRateLimiterState>>,
}

#[derive(Debug, Default)]
struct ApiRateLimiterState {
    buckets: HashMap<String, ApiRateLimitBucket>,
    last_sweep_at: Option<Instant>,
}

#[derive(Debug)]
struct ApiRateLimitBucket {
    count: u32,
    reset_at: Instant,
}

#[derive(Debug, Clone, Copy)]
struct ApiRateLimitRule {
    key: &'static str,
    limit: u32,
    window: Duration,
}

#[derive(Debug)]
struct ApiRateLimitOutcome {
    limit: u32,
    remaining: u32,
    reset_after: Duration,
    retry_after: Option<Duration>,
}

#[derive(Clone, Debug)]
struct AuthorizedDekiRuntimeOwner(crate::storage_commands::deki::DekiRuntimeOwner);

impl Default for ApiRateLimiter {
    fn default() -> Self {
        Self {
            state: Arc::new(Mutex::new(ApiRateLimiterState::default())),
        }
    }
}

async fn api_controls_middleware(
    State(controls): State<HttpControls>,
    mut request: Request<Body>,
    next: Next,
) -> Response {
    let path = request.uri().path().to_string();
    let peer = remote_ip(&request);
    let client_ip = controls.security.resolve_client_ip(peer, request.headers());
    if client_ip != peer {
        let port = request
            .extensions()
            .get::<ConnectInfo<SocketAddr>>()
            .map(|ConnectInfo(addr)| addr.port())
            .unwrap_or(0);
        request
            .extensions_mut()
            .insert(ConnectInfo(SocketAddr::new(client_ip, port)));
    }
    if let Some(response) = reject_oversized_api_body(&request) {
        return response;
    }

    let rate_limit = controls
        .rate_limiter
        .check(remote_ip(&request), &path, Instant::now());
    if let Some(outcome) = rate_limit.as_ref().filter(|outcome| !outcome.is_allowed()) {
        let mut response = api_json_error_response(
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "Too many requests",
        );
        apply_rate_limit_headers(response.headers_mut(), outcome);
        apply_security_headers(response.headers_mut());
        apply_api_no_store_headers(response.headers_mut(), &path);
        return response;
    }

    match controls.security.evaluate_request(&request) {
        Ok(()) => {
            let runtime_owner = controls
                .security
                .deki_runtime_owner(client_ip, request.headers());
            request
                .extensions_mut()
                .insert(AuthorizedDekiRuntimeOwner(runtime_owner));
            let mut response = next.run(request).await;
            if let Some(outcome) = &rate_limit {
                apply_rate_limit_headers_when_missing(response.headers_mut(), outcome);
            }
            apply_security_headers(response.headers_mut());
            apply_api_no_store_headers(response.headers_mut(), &path);
            response
        }
        Err(rejection) => {
            let mut response = rejection.into_response(&controls.security);
            if let Some(outcome) = &rate_limit {
                apply_rate_limit_headers(response.headers_mut(), outcome);
            }
            apply_api_no_store_headers(response.headers_mut(), &path);
            response
        }
    }
}

impl ApiRateLimiter {
    fn check(&self, ip: IpAddr, path: &str, now: Instant) -> Option<ApiRateLimitOutcome> {
        if path == "/health" {
            return Some(self.check_rule(ip, health_rate_limit_rule(), now));
        }

        if !path.starts_with("/api/") {
            return None;
        }

        let rule = rate_limit_rule_for_path(path);
        Some(self.check_rule(ip, rule, now))
    }

    fn check_invoke_command(
        &self,
        ip: IpAddr,
        command: &str,
        now: Instant,
    ) -> Option<ApiRateLimitOutcome> {
        Some(self.check_rule(ip, rate_limit_rule_for_invoke_command(command), now))
    }

    fn check_rule(&self, ip: IpAddr, rule: ApiRateLimitRule, now: Instant) -> ApiRateLimitOutcome {
        let key = format!("{}:{}", rule.key, rate_limit_client_id(ip));
        let mut state = self
            .state
            .lock()
            .expect("API rate limiter state should not be poisoned");
        sweep_expired_rate_limit_buckets(&mut state, now);
        if state.buckets.len() >= RATE_LIMIT_MAX_BUCKETS && !state.buckets.contains_key(&key) {
            // At capacity for a new client: reclaim expired buckets now instead
            // of waiting for the timed sweep.
            state.last_sweep_at = Some(now);
            state.buckets.retain(|_, bucket| bucket.reset_at > now);
            // Loopback may allocate past the cap (it contributes at most a
            // handful of buckets), so a remote flood that saturates the map
            // cannot clip the operator's own control traffic.
            if state.buckets.len() >= RATE_LIMIT_MAX_BUCKETS && !ip.to_canonical().is_loopback() {
                // Deny-by-default: never grow the bucket map past the cap.
                return ApiRateLimitOutcome {
                    limit: rule.limit,
                    remaining: 0,
                    reset_after: rule.window,
                    retry_after: Some(rule.window),
                };
            }
        }
        let bucket = state
            .buckets
            .entry(key)
            .and_modify(|bucket| {
                if bucket.reset_at <= now {
                    bucket.count = 0;
                    bucket.reset_at = now + rule.window;
                }
            })
            .or_insert_with(|| ApiRateLimitBucket {
                count: 0,
                reset_at: now + rule.window,
            });

        bucket.count = bucket.count.saturating_add(1);
        let remaining = rule.limit.saturating_sub(bucket.count);
        let reset_after = bucket
            .reset_at
            .checked_duration_since(now)
            .unwrap_or_default();
        let retry_after = (bucket.count > rule.limit).then_some(reset_after);

        ApiRateLimitOutcome {
            limit: rule.limit,
            remaining,
            reset_after,
            retry_after,
        }
    }
}

impl ApiRateLimitOutcome {
    fn is_allowed(&self) -> bool {
        self.retry_after.is_none()
    }
}

fn sweep_expired_rate_limit_buckets(state: &mut ApiRateLimiterState, now: Instant) {
    let should_sweep = state
        .last_sweep_at
        .and_then(|last| now.checked_duration_since(last))
        .is_none_or(|elapsed| elapsed >= RATE_LIMIT_SWEEP_INTERVAL);
    if !should_sweep {
        return;
    }
    state.last_sweep_at = Some(now);
    state.buckets.retain(|_, bucket| bucket.reset_at > now);
}

fn rate_limit_client_id(ip: IpAddr) -> String {
    match ip.to_canonical() {
        IpAddr::V4(v4) => v4.to_string(),
        IpAddr::V6(v6) => Ipv6Addr::from(masked_v6(v6, RATE_LIMIT_IPV6_BUCKET_PREFIX)).to_string(),
    }
}

fn rate_limit_rule_for_path(path: &str) -> ApiRateLimitRule {
    if api_llm_stream_cancel_path(path) {
        ApiRateLimitRule {
            key: "llm-stream-cancel",
            limit: DEFAULT_API_RATE_LIMIT,
            window: DEFAULT_API_RATE_WINDOW,
        }
    } else if api_route_matches(path, "/api/llm/stream") {
        ApiRateLimitRule {
            key: "generate",
            limit: 60,
            window: DEFAULT_API_RATE_WINDOW,
        }
    } else if api_route_matches(path, "/api/deki") {
        ApiRateLimitRule {
            key: "deki",
            limit: 30,
            window: DEFAULT_API_RATE_WINDOW,
        }
    } else if api_route_matches(path, "/api/sidecar") {
        ApiRateLimitRule {
            key: "sidecar",
            limit: 20,
            window: DEFAULT_API_RATE_WINDOW,
        }
    } else if api_route_matches(path, "/api/import/st-bulk") {
        ApiRateLimitRule {
            key: "bulk-import",
            limit: 20,
            window: DEFAULT_API_RATE_WINDOW,
        }
    } else if api_route_matches(path, "/api/profile") {
        ApiRateLimitRule {
            key: "profile-transfer",
            limit: 20,
            window: DEFAULT_API_RATE_WINDOW,
        }
    } else if api_route_matches(path, "/api/invoke") {
        ApiRateLimitRule {
            key: "invoke-pre-extraction",
            limit: INVOKE_PRE_EXTRACTION_API_RATE_LIMIT,
            window: DEFAULT_API_RATE_WINDOW,
        }
    } else {
        default_api_rate_limit_rule()
    }
}

fn rate_limit_rule_for_invoke_command(command: &str) -> ApiRateLimitRule {
    if command == "update_apply" {
        ApiRateLimitRule {
            key: "command-updates-apply",
            limit: 5,
            window: DEFAULT_API_RATE_WINDOW,
        }
    } else if command.starts_with("backup_") {
        ApiRateLimitRule {
            key: "command-backup",
            limit: 30,
            window: DEFAULT_API_RATE_WINDOW,
        }
    } else if matches!(command, "import_st_bulk_run" | "import_st_bulk_scan") {
        ApiRateLimitRule {
            key: "command-bulk-import",
            limit: 20,
            window: DEFAULT_API_RATE_WINDOW,
        }
    } else {
        default_api_rate_limit_rule()
    }
}

fn default_api_rate_limit_rule() -> ApiRateLimitRule {
    ApiRateLimitRule {
        key: "default",
        limit: DEFAULT_API_RATE_LIMIT,
        window: DEFAULT_API_RATE_WINDOW,
    }
}

fn health_rate_limit_rule() -> ApiRateLimitRule {
    ApiRateLimitRule {
        key: "health",
        limit: DEFAULT_API_RATE_LIMIT,
        window: DEFAULT_API_RATE_WINDOW,
    }
}

fn api_llm_stream_cancel_path(path: &str) -> bool {
    path.starts_with("/api/llm/stream/") && path.ends_with("/cancel")
}

fn api_route_matches(path: &str, prefix: &str) -> bool {
    path == prefix
        || path
            .strip_prefix(prefix)
            .is_some_and(|rest| rest.starts_with('/'))
}

fn reject_oversized_api_body(request: &Request<Body>) -> Option<Response> {
    let path = request.uri().path();
    if !path.starts_with("/api/") || !is_unsafe_method(request.method()) {
        return None;
    }

    let content_length = request
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<usize>().ok())?;
    let limit = max_api_body_bytes_for_path(path);
    if content_length <= limit {
        return None;
    }

    let mut response = api_json_error_response(
        StatusCode::PAYLOAD_TOO_LARGE,
        "request_body_too_large",
        "Request body is too large",
    );
    apply_security_headers(response.headers_mut());
    apply_api_no_store_headers(response.headers_mut(), path);
    Some(response)
}

fn max_api_body_bytes_for_path(path: &str) -> usize {
    if api_route_matches(path, "/api/profile/import") {
        MAX_PROFILE_UPLOAD_BODY_BYTES
    } else {
        MAX_API_BODY_BYTES
    }
}

fn api_json_error_response(
    status: StatusCode,
    code: &'static str,
    message: &'static str,
) -> Response {
    (
        status,
        Json(json!({
            "code": code,
            "message": message,
        })),
    )
        .into_response()
}

impl SecurityConfig {
    fn from_env() -> Self {
        let cors_origins = parse_origin_list("CORS_ORIGINS").unwrap_or_else(|| {
            DEFAULT_CORS_ORIGINS
                .iter()
                .map(|value| value.to_string())
                .collect()
        });
        let cors_wildcard = cors_origins.iter().any(|origin| origin == "*");
        let csrf_trusted_origins = parse_origin_list("CSRF_TRUSTED_ORIGINS").unwrap_or_default();
        let user = env_value("BASIC_AUTH_USER");
        let pass = env_value("BASIC_AUTH_PASS");
        let basic_auth_realm =
            env_value("BASIC_AUTH_REALM").unwrap_or_else(|| "De-Koi".to_string());
        let basic_auth = match (user, pass) {
            (Some(user), Some(pass)) => Some(BasicAuthConfig {
                principal: user.clone(),
                expected_header: format!(
                    "Basic {}",
                    general_purpose::STANDARD.encode(format!("{user}:{pass}"))
                )
                .into_bytes(),
            }),
            _ => None,
        };

        Self {
            cors_wildcard,
            cors_origins,
            basic_auth,
            basic_auth_realm,
            ip_allowlist: if env_flag_disabled("IP_ALLOWLIST_ENABLED") {
                None
            } else {
                parse_cidr_list("IP_ALLOWLIST")
            },
            trusted_proxies: parse_cidr_list("TRUSTED_PROXIES"),
            trusted_private_networks: parse_cidr_list("TRUSTED_PRIVATE_NETWORKS")
                .unwrap_or_else(default_private_networks),
            allow_unauthenticated_private_network: env_flag_enabled(
                "ALLOW_UNAUTHENTICATED_PRIVATE_NETWORK",
            ),
            allow_unauthenticated_remote: env_flag_enabled("ALLOW_UNAUTHENTICATED_REMOTE"),
            bypass_tailscale: env_flag_enabled("BYPASS_AUTH_TAILSCALE"),
            bypass_docker: env_flag_enabled("BYPASS_AUTH_DOCKER"),
            require_auth_for_docker_proxy: env_flag_enabled("REQUIRE_AUTH_FOR_DOCKER_PROXY"),
            csrf_trusted_origins,
        }
    }

    /// True when `ip` would receive an auth bypass purely from its address
    /// (loopback, Docker/Tailscale bypass interface, IP allowlist, or the
    /// unauthenticated-private-network opt-in). A forwarded client must never
    /// inherit one of these by resolving to such an address.
    /// True when `ip` would receive an auth bypass purely from its address
    /// (loopback, Docker/Tailscale interface, IP allowlist, or the
    /// unauthenticated-private-network opt-in). Used to demote an untrusted peer
    /// that presents forwarded headers, so its forwarded clients cannot inherit
    /// that bypass.
    fn ip_has_bypass_privilege(&self, ip: IpAddr) -> bool {
        is_loopback(ip)
            || self.is_trusted_interface_ip(ip)
            || self.is_ip_allowlisted(ip)
            || (self.allow_unauthenticated_private_network
                && cidr_list_contains(&self.trusted_private_networks, ip))
    }

    /// True when `ip` is proxy machinery rather than a client: a loopback or
    /// unspecified address, or one in the Docker/Tailscale interface-bypass
    /// space. A trusted proxy must never resolve a forwarded client to such an
    /// address (it would resurrect an address bypass), but a legitimately
    /// allowlisted or private-network forwarded client is NOT machinery and must
    /// be preserved for the downstream allowlist/private-network gates to admit.
    fn ip_is_proxy_machinery(&self, ip: IpAddr) -> bool {
        let ip = ip.to_canonical();
        is_loopback(ip) || ip.is_unspecified() || self.is_trusted_interface_ip(ip)
    }

    fn resolve_client_ip(&self, peer: IpAddr, headers: &HeaderMap) -> IpAddr {
        if let Some(trusted) = self
            .trusted_proxies
            .as_deref()
            .filter(|trusted| cidr_list_contains(trusted, peer))
        {
            // Reject only machinery identities (another trusted proxy or a
            // bypass-address); a real forwarded client, including an allowlisted
            // or private-network one, is preserved for the auth gates to judge.
            return forwarded_client_ip(headers, trusted)
                .filter(|ip| !cidr_list_contains(trusted, *ip) && !self.ip_is_proxy_machinery(*ip))
                .unwrap_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED));
        }
        if self.ip_has_bypass_privilege(peer) && forwarded_headers_present(headers) {
            // Proxy-style headers from an untrusted peer that would otherwise
            // bypass auth by its address (loopback, Docker/Tailscale interface,
            // allowlist, or private-network opt-in) mean the real client is
            // unknown; never extend that bypass to it without a configured
            // trusted proxy.
            return IpAddr::V4(Ipv4Addr::UNSPECIFIED);
        }
        peer
    }

    fn authenticated_principal<'a>(&'a self, headers: &HeaderMap) -> Option<&'a str> {
        let config = self.basic_auth.as_ref()?;
        let provided = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
        constant_time_eq(provided.as_bytes(), &config.expected_header)
            .then_some(config.principal.as_str())
    }

    fn deki_runtime_owner(
        &self,
        client_ip: IpAddr,
        headers: &HeaderMap,
    ) -> crate::storage_commands::deki::DekiRuntimeOwner {
        // A requester the auth gate admits without a principal gets the shared
        // trusted-network owner even when it also sends a header, so its
        // prompt, status, and Stop always resolve to the same owner.
        if self.admits_without_principal(client_ip) {
            return crate::storage_commands::deki::DekiRuntimeOwner::TrustedNetwork;
        }
        match self.authenticated_principal(headers) {
            Some(principal) => crate::storage_commands::deki::DekiRuntimeOwner::Authenticated(
                principal.to_string(),
            ),
            None => crate::storage_commands::deki::DekiRuntimeOwner::UnauthenticatedRemote,
        }
    }

    fn evaluate_request(&self, request: &Request<Body>) -> Result<(), SecurityRejection> {
        let path = request.uri().path();
        let method = request.method();
        if method == Method::OPTIONS
            || is_public_runtime_info_path(path)
            || (method == Method::GET && path == SPOTIFY_CALLBACK_PATH)
        {
            return Ok(());
        }

        self.evaluate_caller(remote_ip(request), method, path, request.headers())
    }

    /// The access rules for a caller already resolved to `ip` (see
    /// `resolve_client_ip`). Shared with the reply runner's gate
    /// (`runner_gate.rs`), so both admit exactly the same callers.
    fn evaluate_caller(
        &self,
        ip: IpAddr,
        method: &Method,
        path: &str,
        headers: &HeaderMap,
    ) -> Result<(), SecurityRejection> {
        self.enforce_ip_allowlist(ip)?;
        self.enforce_basic_auth(ip, headers)?;
        self.enforce_csrf(method, path, headers)?;
        Ok(())
    }

    fn enforce_ip_allowlist(&self, ip: IpAddr) -> Result<(), SecurityRejection> {
        let Some(allowlist) = &self.ip_allowlist else {
            return Ok(());
        };
        if is_loopback(ip) || self.is_trusted_interface_ip(ip) || cidr_list_contains(allowlist, ip)
        {
            Ok(())
        } else {
            Err(SecurityRejection::forbidden(
                "ip_not_allowed",
                "Client IP is not allowed to access this runtime",
            ))
        }
    }

    /// True when the auth gate admits `ip` without a Basic Auth principal:
    /// loopback or a Docker/Tailscale bypass interface always, and with no
    /// Basic Auth configured also an allowlisted address or one covered by the
    /// unauthenticated remote/private-network opt-ins.
    fn admits_without_principal(&self, ip: IpAddr) -> bool {
        if is_loopback(ip) || self.is_trusted_interface_ip(ip) {
            return true;
        }
        self.basic_auth.is_none()
            && (self.is_ip_allowlisted(ip)
                || self.allow_unauthenticated_remote
                || (self.allow_unauthenticated_private_network
                    && cidr_list_contains(&self.trusted_private_networks, ip)))
    }

    fn enforce_basic_auth(&self, ip: IpAddr, headers: &HeaderMap) -> Result<(), SecurityRejection> {
        if self.admits_without_principal(ip) {
            return Ok(());
        }

        if self.basic_auth.is_none() {
            return Err(SecurityRejection::forbidden(
                "remote_auth_required",
                "Non-loopback access requires BASIC_AUTH_USER and BASIC_AUTH_PASS, IP_ALLOWLIST, or an explicit unauthenticated remote opt-in",
            ));
        }

        if self.authenticated_principal(headers).is_some() {
            Ok(())
        } else {
            Err(SecurityRejection::challenge("Authentication required"))
        }
    }

    fn enforce_csrf(
        &self,
        method: &Method,
        path: &str,
        headers: &HeaderMap,
    ) -> Result<(), SecurityRejection> {
        if !is_unsafe_method(method)
            || (!path.starts_with("/api/") && !path.starts_with("/internal/"))
        {
            return Ok(());
        }

        let origin = first_header(headers, header::ORIGIN);
        let referer = first_header(headers, header::REFERER);
        let sec_fetch_site = first_header(headers, HeaderName::from_static("sec-fetch-site"));
        let browser_signal_present =
            origin.is_some() || referer.is_some() || sec_fetch_site.is_some();

        if let Some(site) = sec_fetch_site.as_deref().map(str::to_ascii_lowercase) {
            let safe_fetch_site = matches!(site.as_str(), "same-origin" | "same-site" | "none");
            if !safe_fetch_site
                && !origin
                    .as_deref()
                    .is_some_and(|value| self.is_origin_trusted(value))
            {
                return Err(SecurityRejection::forbidden(
                    "csrf_cross_site",
                    "Cross-site unsafe requests are not allowed",
                ));
            }
        }

        if let Some(origin) = origin.as_deref() {
            if !self.is_origin_trusted(origin) {
                return Err(SecurityRejection::forbidden(
                    "csrf_origin_not_trusted",
                    format!("Origin '{origin}' is not trusted for remote runtime requests"),
                ));
            }
        } else if let Some(referer) = referer.as_deref() {
            if !self.is_origin_trusted(referer) {
                return Err(SecurityRejection::forbidden(
                    "csrf_referer_not_trusted",
                    format!("Referer '{referer}' is not trusted for remote runtime requests"),
                ));
            }
        }

        if browser_signal_present
            && first_header(headers, HeaderName::from_static(CSRF_HEADER_NAME)).as_deref()
                != Some(CSRF_HEADER_VALUE)
        {
            return Err(SecurityRejection::forbidden(
                "csrf_missing_header",
                format!("Missing {CSRF_HEADER_NAME} header"),
            ));
        }

        Ok(())
    }

    fn is_ip_allowlisted(&self, ip: IpAddr) -> bool {
        self.ip_allowlist
            .as_ref()
            .is_some_and(|entries| cidr_list_contains(entries, ip))
    }

    fn is_trusted_interface_ip(&self, ip: IpAddr) -> bool {
        (self.bypass_tailscale
            && parse_cidr("100.64.0.0/10").is_some_and(|entry| cidr_contains(&entry, ip)))
            || (self.bypass_docker
                && !self.require_auth_for_docker_proxy
                && parse_cidr("172.16.0.0/12").is_some_and(|entry| cidr_contains(&entry, ip)))
    }

    fn is_cors_origin_allowed(&self, origin: &str) -> bool {
        self.cors_wildcard || self.cors_origins.iter().any(|allowed| allowed == origin)
    }

    fn is_exact_cors_origin_allowed(&self, origin: &str) -> bool {
        self.cors_origins
            .iter()
            .any(|allowed| allowed != "*" && normalize_origin(allowed).as_deref() == Some(origin))
    }

    fn is_origin_trusted(&self, origin_or_referer: &str) -> bool {
        let Some(origin) = normalize_origin(origin_or_referer) else {
            return false;
        };
        self.is_exact_cors_origin_allowed(&origin)
            || self.csrf_trusted_origins.iter().any(|trusted| {
                trusted == "*" || normalize_origin(trusted).as_deref() == Some(origin.as_str())
            })
    }
}

fn is_public_runtime_info_path(path: &str) -> bool {
    matches!(path, "/health" | "/license" | "/notice" | "/source")
}

impl SecurityRejection {
    fn forbidden(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::FORBIDDEN,
            code,
            message: message.into(),
            www_authenticate: None,
        }
    }

    fn challenge(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::UNAUTHORIZED,
            code: "authentication_required",
            message: message.into(),
            www_authenticate: None,
        }
    }

    fn into_response(mut self, security: &SecurityConfig) -> Response {
        if self.status == StatusCode::UNAUTHORIZED {
            self.www_authenticate = Some(format!(
                "Basic realm=\"{}\", charset=\"UTF-8\"",
                security
                    .basic_auth_realm
                    .replace('\\', "\\\\")
                    .replace('"', "\\\"")
            ));
        }
        let mut response = (
            self.status,
            Json(json!({
                "code": self.code,
                "message": self.message,
            })),
        )
            .into_response();
        if let Some(value) = self.www_authenticate {
            if let Ok(header_value) = HeaderValue::from_str(&value) {
                response
                    .headers_mut()
                    .insert(header::WWW_AUTHENTICATE, header_value);
            }
        }
        apply_security_headers(response.headers_mut());
        response
    }
}

fn apply_security_headers(headers: &mut HeaderMap) {
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        HeaderName::from_static("referrer-policy"),
        HeaderValue::from_static("strict-origin-when-cross-origin"),
    );
    headers.insert(
        HeaderName::from_static("x-frame-options"),
        HeaderValue::from_static("DENY"),
    );
    headers.insert(
        HeaderName::from_static("x-permitted-cross-domain-policies"),
        HeaderValue::from_static("none"),
    );
    headers.insert(
        HeaderName::from_static("origin-agent-cluster"),
        HeaderValue::from_static("?1"),
    );
    headers.insert(
        HeaderName::from_static("permissions-policy"),
        HeaderValue::from_static(
            "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), xr-spatial-tracking=()",
        ),
    );
}

fn apply_api_no_store_headers(headers: &mut HeaderMap, path: &str) {
    if path.starts_with("/api/") && !headers.contains_key(header::CACHE_CONTROL) {
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
}

fn apply_rate_limit_headers(headers: &mut HeaderMap, outcome: &ApiRateLimitOutcome) {
    if let Ok(value) = HeaderValue::from_str(&outcome.limit.to_string()) {
        headers.insert(HeaderName::from_static("ratelimit-limit"), value);
    }
    if let Ok(value) = HeaderValue::from_str(&outcome.remaining.to_string()) {
        headers.insert(HeaderName::from_static("ratelimit-remaining"), value);
    }
    if let Ok(value) = HeaderValue::from_str(&duration_header_seconds(outcome.reset_after)) {
        headers.insert(HeaderName::from_static("ratelimit-reset"), value);
    }
    if let Some(retry_after) = outcome.retry_after {
        if let Ok(value) = HeaderValue::from_str(&duration_header_seconds(retry_after)) {
            headers.insert(header::RETRY_AFTER, value);
        }
    }
}

fn apply_rate_limit_headers_when_missing(headers: &mut HeaderMap, outcome: &ApiRateLimitOutcome) {
    if !headers.contains_key("ratelimit-limit") {
        apply_rate_limit_headers(headers, outcome);
    }
}

fn duration_header_seconds(duration: Duration) -> String {
    duration.as_secs().max(1).to_string()
}

fn remote_ip(request: &Request<Body>) -> IpAddr {
    request
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|ConnectInfo(addr)| addr.ip().to_canonical())
        .unwrap_or(IpAddr::V4(Ipv4Addr::LOCALHOST))
}

fn forwarded_headers_present(headers: &HeaderMap) -> bool {
    ["x-forwarded-for", "forwarded", "x-real-ip"]
        .iter()
        .any(|name| headers.contains_key(HeaderName::from_static(name)))
}

fn forwarded_client_ip(headers: &HeaderMap, trusted_proxies: &[CidrEntry]) -> Option<IpAddr> {
    let mut hops: Vec<IpAddr> = Vec::new();
    for value in headers
        .get_all(HeaderName::from_static("x-forwarded-for"))
        .iter()
    {
        let value = value.to_str().ok()?;
        for hop in value.split(',') {
            // Non-IP tokens such as `unknown` carry no client identity; spoof
            // resistance comes from rightmost-untrusted selection over the
            // IP-valued hops, so skipping them never picks a more attacker-
            // controlled hop.
            if let Some(ip) = parse_forwarded_hop(hop.trim()) {
                hops.push(ip);
            }
        }
    }
    let selected = match hops.first() {
        Some(leftmost) => hops
            .iter()
            .rev()
            .copied()
            .find(|hop| !cidr_list_contains(trusted_proxies, *hop))
            .unwrap_or(*leftmost),
        None => x_real_ip_client(headers, trusted_proxies)?,
    };
    // A proxy-resolved client must never inherit loopback or unspecified-IP
    // privileges, even from an all-trusted chain.
    let selected = selected.to_canonical();
    if is_loopback(selected) || selected.is_unspecified() {
        return None;
    }
    Some(selected)
}

fn x_real_ip_client(headers: &HeaderMap, trusted_proxies: &[CidrEntry]) -> Option<IpAddr> {
    let value = headers
        .get(HeaderName::from_static("x-real-ip"))?
        .to_str()
        .ok()?;
    let ip = parse_forwarded_hop(value.trim())?;
    if cidr_list_contains(trusted_proxies, ip) {
        return None;
    }
    Some(ip)
}

fn parse_forwarded_hop(raw: &str) -> Option<IpAddr> {
    if let Ok(ip) = raw.parse::<IpAddr>() {
        return Some(ip.to_canonical());
    }
    if let Ok(addr) = raw.parse::<SocketAddr>() {
        return Some(addr.ip().to_canonical());
    }
    raw.strip_prefix('[')
        .and_then(|rest| rest.split(']').next())
        .and_then(|inner| inner.parse::<IpAddr>().ok())
        .map(|ip| ip.to_canonical())
}

fn env_value(key: &str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn env_flag_enabled(key: &str) -> bool {
    env_value(key).is_some_and(|value| {
        matches!(
            value.to_ascii_lowercase().as_str(),
            "1" | "true" | "yes" | "on"
        )
    })
}

fn env_flag_disabled(key: &str) -> bool {
    env_value(key).is_some_and(|value| {
        matches!(
            value.to_ascii_lowercase().as_str(),
            "0" | "false" | "no" | "off"
        )
    })
}

fn parse_origin_list(key: &str) -> Option<Vec<String>> {
    let values: Vec<String> = env_value(key)?
        .split(',')
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| value.to_string())
        .collect();
    if values.is_empty() {
        None
    } else {
        Some(values)
    }
}

fn parse_cidr_list(key: &str) -> Option<Vec<CidrEntry>> {
    let entries: Vec<CidrEntry> = env_value(key)?
        .split(',')
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .filter_map(parse_cidr)
        .collect();
    if entries.is_empty() {
        None
    } else {
        Some(entries)
    }
}

fn default_private_networks() -> Vec<CidrEntry> {
    [
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "169.254.0.0/16",
        "100.64.0.0/10",
        "fc00::/7",
        "fe80::/10",
    ]
    .iter()
    .filter_map(|entry| parse_cidr(entry))
    .collect()
}

fn parse_cidr(raw: &str) -> Option<CidrEntry> {
    let (addr, prefix) = raw
        .split_once('/')
        .map_or((raw, None), |(addr, prefix)| (addr, Some(prefix)));
    let network: IpAddr = addr.parse().ok()?;
    let max_prefix = match network {
        IpAddr::V4(_) => 32,
        IpAddr::V6(_) => 128,
    };
    let prefix = match prefix {
        Some(value) => value.parse::<u8>().ok()?,
        None => max_prefix,
    };
    if prefix > max_prefix {
        return None;
    }
    if let IpAddr::V6(v6) = network {
        if let Some(v4) = v6.to_ipv4_mapped() {
            if prefix >= 96 {
                return Some(CidrEntry {
                    network: IpAddr::V4(v4),
                    prefix: prefix - 96,
                });
            }
        }
    }
    Some(CidrEntry { network, prefix })
}

fn cidr_list_contains(entries: &[CidrEntry], ip: IpAddr) -> bool {
    let ip = ip.to_canonical();
    entries.iter().any(|entry| cidr_contains(entry, ip))
}

fn cidr_contains(entry: &CidrEntry, ip: IpAddr) -> bool {
    let ip = ip.to_canonical();
    match (entry.network, ip) {
        (IpAddr::V4(network), IpAddr::V4(candidate)) => {
            masked_v4(network, entry.prefix) == masked_v4(candidate, entry.prefix)
        }
        (IpAddr::V6(network), IpAddr::V6(candidate)) => {
            masked_v6(network, entry.prefix) == masked_v6(candidate, entry.prefix)
        }
        _ => false,
    }
}

fn masked_v4(ip: Ipv4Addr, prefix: u8) -> u32 {
    let value = u32::from(ip);
    if prefix == 0 {
        0
    } else {
        value & (!0u32 << (32 - prefix))
    }
}

fn masked_v6(ip: Ipv6Addr, prefix: u8) -> u128 {
    let value = u128::from(ip);
    if prefix == 0 {
        0
    } else {
        value & (!0u128 << (128 - prefix))
    }
}

fn is_loopback(ip: IpAddr) -> bool {
    ip.to_canonical().is_loopback()
}

fn is_unsafe_method(method: &Method) -> bool {
    matches!(
        *method,
        Method::POST | Method::PUT | Method::PATCH | Method::DELETE
    )
}

fn first_header(headers: &HeaderMap, name: HeaderName) -> Option<String> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(',').next())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| value.to_string())
}

fn normalize_origin(value: &str) -> Option<String> {
    let parsed = reqwest::Url::parse(value).ok()?;
    let scheme = parsed.scheme();
    let host = parsed.host_str()?;
    let port = parsed
        .port()
        .map(|port| format!(":{port}"))
        .unwrap_or_default();
    Some(format!("{scheme}://{host}{port}"))
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    left.iter()
        .zip(right.iter())
        .fold(0u8, |acc, (left, right)| acc | (left ^ right))
        == 0
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{mpsc as std_mpsc, Mutex, OnceLock};

    fn test_state(label: &str) -> AppState {
        let root = std::env::temp_dir().join(format!(
            "marinara-http-server-{label}-{}",
            health_probe_filename()
        ));
        if root.exists() {
            std::fs::remove_dir_all(&root).expect("stale test data dir should be removed");
        }
        AppState::from_data_dir(root, Vec::new()).expect("test app state should initialize")
    }

    pub(super) fn test_security() -> SecurityConfig {
        SecurityConfig {
            cors_wildcard: false,
            cors_origins: DEFAULT_CORS_ORIGINS
                .iter()
                .map(|value| value.to_string())
                .collect(),
            basic_auth: None,
            basic_auth_realm: "De-Koi".to_string(),
            ip_allowlist: None,
            trusted_proxies: None,
            trusted_private_networks: default_private_networks(),
            allow_unauthenticated_private_network: false,
            allow_unauthenticated_remote: false,
            bypass_tailscale: false,
            bypass_docker: false,
            require_auth_for_docker_proxy: true,
            csrf_trusted_origins: Vec::new(),
        }
    }

    #[tokio::test]
    async fn llm_sse_backlog_preserves_events_while_receiver_is_stalled() {
        let (tx, rx) = mpsc::channel::<Result<Event, Infallible>>(1);
        let mut backlog = LlmSseBacklog::new(tx);

        backlog
            .enqueue(json!({ "type": "start" }))
            .expect("first event should enter the bounded channel");
        backlog
            .enqueue(json!({ "type": "token", "text": "one" }))
            .expect("a full channel should buffer instead of aborting generation");
        backlog
            .enqueue(json!({ "type": "token", "text": "two" }))
            .expect("subsequent events should remain buffered");
        backlog
            .enqueue(json!({ "type": "done" }))
            .expect("the terminal event should remain buffered");

        let response = Sse::new(ReceiverStream::new(rx)).into_response();
        let drain = tokio::spawn(async move {
            axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .expect("every buffered event should eventually be delivered")
        });

        backlog
            .flush()
            .await
            .expect("resuming the reader should flush the backlog");
        drop(backlog);

        let body = drain.await.expect("drain task should finish");
        let events = String::from_utf8(body.to_vec())
            .expect("SSE output should be UTF-8")
            .lines()
            .filter_map(|line| line.strip_prefix("data: "))
            .map(|data| {
                serde_json::from_str::<Value>(data).expect("SSE data should stay valid JSON")
            })
            .collect::<Vec<_>>();
        assert_eq!(
            events,
            vec![
                json!({ "type": "start" }),
                json!({ "type": "token", "text": "one" }),
                json!({ "type": "token", "text": "two" }),
                json!({ "type": "done" }),
            ]
        );
    }

    #[test]
    fn llm_sse_backlog_keeps_stalled_reader_memory_bounded() {
        let (tx, _rx) = mpsc::channel::<Result<Event, Infallible>>(1);
        let mut backlog = LlmSseBacklog::new(tx);
        backlog
            .enqueue(json!({ "type": "start" }))
            .expect("first event should enter the bounded channel");

        let error = backlog
            .enqueue(json!({
                "type": "token",
                "text": "x".repeat(MAX_LLM_SSE_BACKLOG_BYTES),
            }))
            .expect_err("an unsafe stalled-reader backlog should stop the stream");

        assert_eq!(error.code, "sse_stream_backlog_overflow");
    }

    fn request(method: Method, path: &str, ip: IpAddr, headers: &[(&str, &str)]) -> Request<Body> {
        let mut builder = Request::builder().method(method).uri(path);
        for (name, value) in headers {
            builder = builder.header(*name, *value);
        }
        let mut request = builder.body(Body::empty()).expect("request should build");
        request
            .extensions_mut()
            .insert(ConnectInfo(SocketAddr::new(ip, 54321)));
        request
    }

    #[tokio::test(flavor = "current_thread")]
    async fn profile_export_download_worker_leaves_tokio_available() {
        const PROBE_TIMEOUT: Duration = Duration::from_secs(5);

        let (started_tx, started_rx) = std_mpsc::channel();
        let (progress_tx, progress_rx) = std_mpsc::channel();
        let (release_tx, release_rx) = std_mpsc::channel();
        let (entered_tx, entered_rx) = tokio::sync::oneshot::channel();
        let watchdog = std::thread::spawn(move || {
            let started = started_rx.recv_timeout(PROBE_TIMEOUT).is_ok();
            let progressed = started && progress_rx.recv_timeout(PROBE_TIMEOUT).is_ok();
            let _ = release_tx.send(());
            progressed
        });

        let work = tokio::spawn(run_blocking_profile_export_download(move || {
            started_tx
                .send(())
                .expect("watchdog should observe the blocking operation");
            entered_tx
                .send(())
                .expect("Tokio test should observe the blocking operation");
            release_rx
                .recv_timeout(PROBE_TIMEOUT)
                .expect("watchdog should release the blocking operation");
            Ok(json!({ "download": "complete" }))
        }));

        tokio::time::timeout(PROBE_TIMEOUT, entered_rx)
            .await
            .expect("profile export should enter its blocking body before the deadline")
            .expect("profile export should notify the Tokio test");
        let unrelated = tokio::spawn(async move {
            let _ = progress_tx.send(());
        });
        tokio::time::timeout(PROBE_TIMEOUT, unrelated)
            .await
            .expect("unrelated Tokio work should complete before the deadline")
            .expect("unrelated Tokio work should not panic");

        assert_eq!(
            tokio::time::timeout(PROBE_TIMEOUT, work)
                .await
                .expect("profile export worker should complete before the deadline")
                .expect("profile export worker should not panic")
                .expect("profile export worker should succeed"),
            json!({ "download": "complete" })
        );
        assert!(
            tokio::time::timeout(
                PROBE_TIMEOUT,
                tokio::task::spawn_blocking(move || watchdog.join())
            )
            .await
            .expect("watchdog should join before the deadline")
            .expect("watchdog task should not panic")
            .expect("watchdog thread should not panic"),
            "unrelated Tokio work should progress before profile export is released"
        );
    }

    #[tokio::test]
    async fn profile_export_download_endpoint_preserves_download_contract() {
        let state = HttpState {
            app: test_state("profile-export-download-contract"),
            controls: HttpControls::new(test_security()),
        };
        let response = match profile_export_download(
            State(state),
            ConnectInfo(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 54321)),
            HeaderMap::new(),
            Query(ProfileExportQuery {
                format: Some("native".to_string()),
            }),
        )
        .await
        {
            Ok(response) => response,
            Err(_) => panic!("native profile export endpoint should succeed"),
        };

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|value| value.to_str().ok()),
            Some("application/json")
        );
        assert_eq!(
            response
                .headers()
                .get(header::CONTENT_DISPOSITION)
                .and_then(|value| value.to_str().ok()),
            Some("attachment; filename=\"de-koi-profile.json\"")
        );
        let content_length = response
            .headers()
            .get(header::CONTENT_LENGTH)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<usize>().ok())
            .expect("download should include content length");
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("download body should be readable");
        assert_eq!(bytes.len(), content_length);
        let body: Value = serde_json::from_slice(&bytes).expect("native profile should be JSON");
        assert!(
            body.is_object(),
            "native profile should remain a JSON object"
        );
    }

    fn basic_auth(user: &str, pass: &str) -> BasicAuthConfig {
        BasicAuthConfig {
            principal: user.to_string(),
            expected_header: format!(
                "Basic {}",
                general_purpose::STANDARD.encode(format!("{user}:{pass}"))
            )
            .into_bytes(),
        }
    }

    #[test]
    fn profile_upload_extension_accepts_legacy_sqlite_filenames() {
        assert_eq!(
            profile_upload_extension(Some("marinara-engine.db"), None).unwrap(),
            "db"
        );
        assert_eq!(
            profile_upload_extension(Some("profile.sqlite3"), None).unwrap(),
            "sqlite3"
        );
        assert_eq!(
            profile_upload_extension(None, Some("application/vnd.sqlite3")).unwrap(),
            "db"
        );
    }

    fn admin_secret_lock() -> &'static Mutex<()> {
        static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
        LOCK.get_or_init(|| Mutex::new(()))
    }

    struct AdminSecretGuard {
        original_admin_secret: Option<String>,
        original_loopback_secret_required: Option<String>,
    }

    impl AdminSecretGuard {
        fn capture() -> Self {
            Self {
                original_admin_secret: env::var("ADMIN_SECRET").ok(),
                original_loopback_secret_required: env::var(
                    "MARINARA_REQUIRE_ADMIN_SECRET_ON_LOOPBACK",
                )
                .ok(),
            }
        }
    }

    impl Drop for AdminSecretGuard {
        fn drop(&mut self) {
            match &self.original_admin_secret {
                Some(value) => env::set_var("ADMIN_SECRET", value),
                None => env::remove_var("ADMIN_SECRET"),
            }
            match &self.original_loopback_secret_required {
                Some(value) => env::set_var("MARINARA_REQUIRE_ADMIN_SECRET_ON_LOOPBACK", value),
                None => env::remove_var("MARINARA_REQUIRE_ADMIN_SECRET_ON_LOOPBACK"),
            }
        }
    }

    #[test]
    fn inline_avatar_thumbnail_asset_path_serves_cached_thumbnail() {
        let state = test_state("inline-thumbnail-asset");
        let filename = format!("{}.thumb.png", "a".repeat(64));

        let path = avatar_thumbnail_asset_path(&state, &format!("128/inline/{filename}"))
            .expect("inline thumbnail route should map to cache file");

        assert_eq!(
            path,
            state
                .data_dir
                .join(".avatar-thumbnails")
                .join("128")
                .join("inline")
                .join(filename)
        );
    }

    #[test]
    fn inline_avatar_thumbnail_asset_path_rejects_non_cache_names() {
        let state = test_state("inline-thumbnail-asset-invalid");

        for request_path in [
            "128/inline/../avatar.thumb.png",
            "128/inline/not-a-hash.thumb.png",
            "128/inline/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png",
            "512/inline/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.thumb.png",
        ] {
            assert!(
                avatar_thumbnail_asset_path(&state, request_path).is_err(),
                "{request_path} should be rejected"
            );
        }
    }

    #[test]
    fn managed_asset_headers_include_cache_and_validation_metadata() {
        let state = test_state("managed-asset-headers");
        let avatar_dir = state.data_dir.join("avatars").join("characters");
        std::fs::create_dir_all(&avatar_dir).expect("avatar dir should be created");
        let asset_path = avatar_dir.join("hero.png");
        std::fs::write(&asset_path, b"avatar").expect("asset should be written");
        let metadata = std::fs::metadata(&asset_path).expect("asset metadata should load");

        let mut headers = HeaderMap::new();
        apply_managed_asset_headers(&mut headers, "avatar", &asset_path, &metadata);

        assert_eq!(
            headers
                .get(header::CONTENT_TYPE)
                .and_then(|value| value.to_str().ok()),
            Some("image/png")
        );
        assert_eq!(
            headers
                .get(header::CACHE_CONTROL)
                .and_then(|value| value.to_str().ok()),
            Some("no-cache")
        );
        assert!(
            headers.get(header::ETAG).is_some(),
            "managed assets should expose validation metadata"
        );

        let mut gallery_headers = HeaderMap::new();
        apply_managed_asset_headers(&mut gallery_headers, "gallery", &asset_path, &metadata);
        assert_eq!(
            gallery_headers
                .get(header::CACHE_CONTROL)
                .and_then(|value| value.to_str().ok()),
            Some("public, max-age=86400")
        );
    }

    #[test]
    fn api_no_store_headers_apply_only_to_api_responses() {
        let mut api_headers = HeaderMap::new();
        apply_api_no_store_headers(&mut api_headers, "/api/invoke");
        assert_eq!(
            api_headers
                .get(header::CACHE_CONTROL)
                .and_then(|value| value.to_str().ok()),
            Some("no-store")
        );

        let mut preserved_headers = HeaderMap::new();
        preserved_headers.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=86400"),
        );
        apply_api_no_store_headers(&mut preserved_headers, "/api/assets/gallery/scene.png");
        assert_eq!(
            preserved_headers
                .get(header::CACHE_CONTROL)
                .and_then(|value| value.to_str().ok()),
            Some("public, max-age=86400")
        );

        let mut asset_headers = HeaderMap::new();
        apply_api_no_store_headers(&mut asset_headers, "/assets/app.js");
        assert!(asset_headers.get(header::CACHE_CONTROL).is_none());
    }

    #[tokio::test]
    async fn api_body_size_rejects_oversized_unsafe_api_requests() {
        for path in [
            "/api/invoke",
            "/api/import/st-bulk/run",
            "/api/sidecar/v1/embeddings",
            "/api/llm/stream",
        ] {
            let request = request(
                Method::POST,
                path,
                IpAddr::V4(Ipv4Addr::LOCALHOST),
                &[("content-length", &(MAX_API_BODY_BYTES + 1).to_string())],
            );

            let response = reject_oversized_api_body(&request)
                .unwrap_or_else(|| panic!("{path} should reject oversized API bodies"));
            assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
            let cache_control = response
                .headers()
                .get(header::CACHE_CONTROL)
                .and_then(|value| value.to_str().ok())
                .map(ToOwned::to_owned);
            let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .expect("oversized body response should be readable");
            let payload: Value =
                serde_json::from_slice(&bytes).expect("oversized body response should be JSON");
            assert_eq!(
                payload.get("code").and_then(Value::as_str),
                Some("request_body_too_large")
            );
            assert_eq!(cache_control.as_deref(), Some("no-store"));
        }
    }

    #[test]
    fn api_body_size_allows_legacy_limit_boundary_for_json_upload_routes() {
        for path in [
            "/api/invoke",
            "/api/import/st-bulk/run",
            "/api/sidecar/v1/embeddings",
            "/api/llm/stream",
        ] {
            let request = request(
                Method::POST,
                path,
                IpAddr::V4(Ipv4Addr::LOCALHOST),
                &[("content-length", &MAX_API_BODY_BYTES.to_string())],
            );

            assert!(
                reject_oversized_api_body(&request).is_none(),
                "{path} should allow API bodies at the legacy 256 MiB boundary"
            );
        }
    }

    #[test]
    fn api_body_size_uses_larger_profile_upload_limit() {
        let profile_upload = request(
            Method::POST,
            "/api/profile/import",
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            &[("content-length", &(MAX_API_BODY_BYTES + 1).to_string())],
        );
        assert!(reject_oversized_api_body(&profile_upload).is_none());

        let profile_upload_with_envelope = request(
            Method::POST,
            "/api/profile/import",
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            &[(
                "content-length",
                &(MAX_PROFILE_UPLOAD_BYTES + 1).to_string(),
            )],
        );
        assert!(reject_oversized_api_body(&profile_upload_with_envelope).is_none());

        let oversized_profile_upload = request(
            Method::POST,
            "/api/profile/import",
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            &[(
                "content-length",
                &(MAX_PROFILE_UPLOAD_BODY_BYTES + 1).to_string(),
            )],
        );
        let response = reject_oversized_api_body(&oversized_profile_upload)
            .expect("profile upload should still reject bodies above profile request cap");
        assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
    }

    #[test]
    fn api_body_size_does_not_reject_non_api_or_safe_requests() {
        let asset_request = request(
            Method::POST,
            "/assets/upload",
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            &[("content-length", &(MAX_API_BODY_BYTES + 1).to_string())],
        );
        assert!(reject_oversized_api_body(&asset_request).is_none());

        let get_request = request(
            Method::GET,
            "/api/assets/gallery/scene.png",
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            &[("content-length", &(MAX_API_BODY_BYTES + 1).to_string())],
        );
        assert!(reject_oversized_api_body(&get_request).is_none());
    }

    #[test]
    fn api_rate_limiter_returns_retry_after_when_route_bucket_is_exhausted() {
        let limiter = ApiRateLimiter::default();
        let ip = IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10));
        let now = Instant::now();

        for _ in 0..5 {
            let outcome = limiter
                .check_invoke_command(ip, "update_apply", now)
                .expect("invoke command should be rate limited");
            assert!(outcome.is_allowed());
            assert!(outcome.retry_after.is_none());
        }

        let blocked = limiter
            .check_invoke_command(ip, "update_apply", now)
            .expect("invoke command should be rate limited");
        assert!(!blocked.is_allowed());
        assert_eq!(blocked.limit, 5);
        assert_eq!(blocked.remaining, 0);
        assert!(blocked.retry_after.is_some());

        let mut headers = HeaderMap::new();
        apply_rate_limit_headers(&mut headers, &blocked);
        let retry_after = headers
            .get(header::RETRY_AFTER)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<u64>().ok())
            .expect("retry-after should be present");
        assert!((1..=60).contains(&retry_after));
        assert_eq!(
            headers
                .get("ratelimit-limit")
                .and_then(|value| value.to_str().ok()),
            Some("5")
        );
    }

    #[test]
    fn api_rate_limiter_bounds_bucket_map_and_aggregates_ipv6_per_64_prefix() {
        let limiter = ApiRateLimiter::default();
        let now = Instant::now();

        // Rotating within one /64 shares a single bucket and budget.
        let first = IpAddr::V6(Ipv6Addr::new(0x2001, 0xdb8, 1, 2, 0, 0, 0, 1));
        let rotated = IpAddr::V6(Ipv6Addr::new(0x2001, 0xdb8, 1, 2, 0xdead, 0xbeef, 0, 2));
        for _ in 0..DEFAULT_API_RATE_LIMIT {
            let outcome = limiter
                .check(first, "/api/backup", now)
                .expect("API path should be rate limited");
            assert!(outcome.is_allowed());
        }
        let blocked = limiter
            .check(rotated, "/api/backup", now)
            .expect("API path should be rate limited");
        assert!(!blocked.is_allowed());

        // Distinct sources beyond the cap are denied instead of allocated.
        let flood = ApiRateLimiter::default();
        for i in 0..RATE_LIMIT_MAX_BUCKETS as u32 {
            let ip = IpAddr::V4(Ipv4Addr::from(0x0100_0000u32 + i));
            assert!(flood
                .check(ip, "/api/backup", now)
                .expect("API path should be rate limited")
                .is_allowed());
        }
        let overflow = flood
            .check(
                IpAddr::V4(Ipv4Addr::new(203, 0, 113, 99)),
                "/api/backup",
                now,
            )
            .expect("API path should be rate limited");
        assert!(!overflow.is_allowed());
        assert!(overflow.retry_after.is_some());
        assert_eq!(
            flood.state.lock().expect("state").buckets.len(),
            RATE_LIMIT_MAX_BUCKETS
        );

        // Loopback control traffic still allocates while the map is saturated
        // with live remote buckets.
        let local = flood
            .check(IpAddr::V4(Ipv4Addr::LOCALHOST), "/api/backup", now)
            .expect("API path should be rate limited");
        assert!(local.is_allowed());
        assert_eq!(
            flood.state.lock().expect("state").buckets.len(),
            RATE_LIMIT_MAX_BUCKETS + 1
        );
    }

    #[test]
    fn api_rate_limiter_uses_default_bucket_health_bucket_and_skips_other_non_api_paths() {
        let limiter = ApiRateLimiter::default();
        let ip = IpAddr::V4(Ipv4Addr::new(203, 0, 113, 11));
        let now = Instant::now();

        let api = limiter
            .check(ip, "/api/backup", now)
            .expect("API path should be rate limited");
        assert_eq!(api.limit, DEFAULT_API_RATE_LIMIT);
        assert!(api.is_allowed());

        let health = limiter
            .check(ip, "/health", now)
            .expect("health path should be rate limited");
        assert_eq!(health.limit, DEFAULT_API_RATE_LIMIT);
        assert!(health.is_allowed());

        assert!(limiter.check(ip, "/assets/upload", now).is_none());
    }

    #[test]
    fn api_route_specific_rules_cover_dedicated_remote_paths() {
        assert_eq!(rate_limit_rule_for_path("/api/llm/stream").limit, 60);
        assert_eq!(
            rate_limit_rule_for_path("/api/llm/stream/stream-1/cancel").key,
            "llm-stream-cancel"
        );
        assert_eq!(
            rate_limit_rule_for_path("/api/llm/stream/stream-1/cancel").limit,
            DEFAULT_API_RATE_LIMIT
        );
        assert_eq!(
            rate_limit_rule_for_path("/api/import/st-bulk/run").limit,
            20
        );
        assert_eq!(
            rate_limit_rule_for_path("/api/sidecar/v1/embeddings").limit,
            20
        );
        assert_eq!(rate_limit_rule_for_path("/api/profile/import").limit, 20);
        assert_eq!(
            rate_limit_rule_for_path("/api/profile/export").key,
            "profile-transfer"
        );
        assert_eq!(
            rate_limit_rule_for_path("/api/invoke").limit,
            INVOKE_PRE_EXTRACTION_API_RATE_LIMIT
        );
        assert_eq!(rate_limit_rule_for_path("/api/backup").limit, 600);
    }

    #[test]
    fn api_invoke_pre_extraction_bucket_does_not_undercut_command_budget() {
        let path_rule = rate_limit_rule_for_path("/api/invoke");
        let command_rule = rate_limit_rule_for_invoke_command("storage_list");
        assert_eq!(path_rule.key, "invoke-pre-extraction");
        assert!(path_rule.limit > command_rule.limit);

        let limiter = ApiRateLimiter::default();
        let ip = IpAddr::V4(Ipv4Addr::new(203, 0, 113, 12));
        let now = Instant::now();

        for _ in 0..DEFAULT_API_RATE_LIMIT {
            let outcome = limiter
                .check(ip, "/api/invoke", now)
                .expect("invoke path should be rate limited before extraction");
            assert!(outcome.is_allowed());
        }

        let coarse_after_command_budget = limiter
            .check(ip, "/api/invoke", now)
            .expect("invoke path should be rate limited before extraction");
        assert!(coarse_after_command_budget.is_allowed());

        let command_after_coarse_budget = limiter
            .check_invoke_command(ip, "storage_list", now)
            .expect("invoke command should be rate limited after extraction");
        assert!(command_after_coarse_budget.is_allowed());
        assert_eq!(command_after_coarse_budget.limit, DEFAULT_API_RATE_LIMIT);
    }

    #[test]
    fn api_invoke_command_rules_cover_sensitive_dispatch_commands() {
        assert_eq!(rate_limit_rule_for_invoke_command("backup_list").limit, 30);
        assert_eq!(rate_limit_rule_for_invoke_command("update_apply").limit, 5);
        assert_eq!(
            rate_limit_rule_for_invoke_command("import_st_bulk_run").limit,
            20
        );
        assert_eq!(
            rate_limit_rule_for_invoke_command("storage_list").limit,
            DEFAULT_API_RATE_LIMIT
        );
    }

    #[tokio::test]
    async fn api_invoke_enforces_command_specific_rate_limit_at_dispatch_boundary() {
        let state = HttpState {
            app: test_state("invoke-command-rate-limit"),
            controls: HttpControls::new(test_security()),
        };
        let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 54321);

        for _ in 0..5 {
            let response = invoke(
                State(state.clone()),
                ConnectInfo(addr),
                Extension(AuthorizedDekiRuntimeOwner(
                    crate::storage_commands::deki::DekiRuntimeOwner::UnauthenticatedRemote,
                )),
                HeaderMap::new(),
                Json(InvokeRequest {
                    command: "update_apply".to_string(),
                    args: Some(json!({ "input": { "confirm": false } })),
                }),
            )
            .await;
            assert_eq!(response.status(), StatusCode::BAD_REQUEST);
            assert_eq!(
                response
                    .headers()
                    .get("ratelimit-limit")
                    .and_then(|value| value.to_str().ok()),
                Some("5")
            );
        }

        let blocked = invoke(
            State(state),
            ConnectInfo(addr),
            Extension(AuthorizedDekiRuntimeOwner(
                crate::storage_commands::deki::DekiRuntimeOwner::UnauthenticatedRemote,
            )),
            HeaderMap::new(),
            Json(InvokeRequest {
                command: "update_apply".to_string(),
                args: Some(json!({ "input": { "confirm": false } })),
            }),
        )
        .await;
        assert_eq!(blocked.status(), StatusCode::TOO_MANY_REQUESTS);
        let retry_after = blocked
            .headers()
            .get(header::RETRY_AFTER)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<u64>().ok())
            .expect("retry-after should be present");
        assert!((1..=60).contains(&retry_after));
    }

    #[test]
    fn health_query_probe_flag_only_accepts_enabled_values() {
        assert!(!HealthQuery::default().requests_writable_probe());
        assert!(HealthQuery {
            probe: Some(String::new())
        }
        .requests_writable_probe());
        assert!(HealthQuery {
            probe: Some("1".to_string())
        }
        .requests_writable_probe());
        assert!(HealthQuery {
            probe: Some("true".to_string())
        }
        .requests_writable_probe());
        assert!(!HealthQuery {
            probe: Some("0".to_string())
        }
        .requests_writable_probe());
        assert!(!HealthQuery {
            probe: Some("false".to_string())
        }
        .requests_writable_probe());
    }

    #[tokio::test]
    async fn health_liveness_skips_writable_probe_by_default() {
        let app = test_state("health-liveness-default");
        let data_dir = app.data_dir.clone();
        let data_path = data_dir.join("data");
        std::fs::remove_dir_all(&data_path).expect("data dir should be removable for health test");
        let state = HttpState {
            app,
            controls: HttpControls::new(test_security()),
        };

        let Json(payload) = health(State(state), Query(HealthQuery::default())).await;

        assert_eq!(payload.get("ok").and_then(Value::as_bool), Some(true));
        assert_eq!(
            payload.get("runtime").and_then(Value::as_str),
            Some("de-koi-server")
        );
        assert!(payload.get("writable").is_none());
        assert!(!data_path.exists());
        let _ = std::fs::remove_dir_all(data_dir);
    }

    #[tokio::test]
    async fn health_writable_probe_is_opt_in_and_cached() {
        let app = test_state("health-probe-cache-route");
        let data_dir = app.data_dir.clone();
        let data_path = data_dir.join("data");
        let state = HttpState {
            app,
            controls: HttpControls::new(test_security()),
        };

        let Json(first) = health(
            State(state.clone()),
            Query(HealthQuery {
                probe: Some("1".to_string()),
            }),
        )
        .await;
        assert_eq!(first.get("writable").and_then(Value::as_bool), Some(true));

        std::fs::remove_dir_all(&data_path)
            .expect("data dir should be removable after first probe");
        let Json(second) = health(
            State(state),
            Query(HealthQuery {
                probe: Some("true".to_string()),
            }),
        )
        .await;

        assert_eq!(second.get("writable").and_then(Value::as_bool), Some(true));
        assert!(!data_path.exists());
        let _ = std::fs::remove_dir_all(data_dir);
    }

    #[tokio::test]
    async fn license_endpoint_serves_embedded_agpl_text() {
        let response = license_text().await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|value| value.to_str().ok()),
            Some("text/plain; charset=utf-8")
        );

        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("license response should be readable");
        let body = String::from_utf8(bytes.to_vec()).expect("license should be UTF-8 text");
        assert!(body.contains("GNU Affero General Public License"));
    }

    #[tokio::test]
    async fn notice_endpoint_serves_fork_notice() {
        let response = notice_text().await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|value| value.to_str().ok()),
            Some("text/markdown; charset=utf-8")
        );

        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("notice response should be readable");
        let body = String::from_utf8(bytes.to_vec()).expect("notice should be UTF-8 text");
        assert!(body.contains("De-Koi is an unofficial project that began as a fork"));
        assert!(body.contains("not an official Marinara Engine release"));
    }

    #[tokio::test]
    async fn source_endpoint_reports_repository_and_license_metadata() {
        let Json(payload) = source_info().await;

        assert_eq!(payload.get("name").and_then(Value::as_str), Some("De-Koi"));
        assert_eq!(
            payload.get("sourceRepository").and_then(Value::as_str),
            Some(SOURCE_REPOSITORY_URL)
        );
        assert_eq!(
            payload.get("license").and_then(Value::as_str),
            Some("AGPL-3.0-or-later")
        );
        assert_eq!(
            payload.get("licensePath").and_then(Value::as_str),
            Some("LICENSE.txt")
        );
        assert_eq!(
            payload.get("noticePath").and_then(Value::as_str),
            Some("NOTICE.md")
        );
    }

    #[tokio::test]
    async fn api_invoke_router_preserves_command_specific_rate_limit_headers() {
        let listener =
            tokio::net::TcpListener::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0))
                .await
                .expect("test server should bind");
        let addr = listener.local_addr().expect("test server addr should load");
        let server = tokio::spawn(async move {
            axum::serve(
                listener,
                router(test_state("invoke-router-rate-limit-headers"))
                    .into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await
            .expect("test server should run");
        });

        let response = reqwest::Client::new()
            .post(format!("http://{addr}/api/invoke"))
            .header(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
            .json(&json!({
                "command": "update_apply",
                "args": { "input": { "confirm": false } }
            }))
            .send()
            .await
            .expect("invoke request should complete");

        assert_ne!(response.status(), reqwest::StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(
            response
                .headers()
                .get("ratelimit-limit")
                .and_then(|value| value.to_str().ok()),
            Some("5")
        );

        server.abort();
    }

    async fn serve_one_llm_provider_error() -> String {
        let listener =
            tokio::net::TcpListener::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0))
                .await
                .expect("test provider server should bind");
        let addr = listener
            .local_addr()
            .expect("test provider server addr should load");
        tokio::spawn(async move {
            let (mut stream, _) = listener
                .accept()
                .await
                .expect("test provider server should accept one request");
            let mut buffer = [0_u8; 4096];
            let _ = stream
                .read(&mut buffer)
                .await
                .expect("test provider server should read request");
            let body = br#"{"error":{"message":"synthetic upstream failure"}}"#;
            let response = format!(
                "HTTP/1.1 500 Internal Server Error\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            stream
                .write_all(response.as_bytes())
                .await
                .expect("test provider server should write headers");
            stream
                .write_all(body)
                .await
                .expect("test provider server should write body");
        });
        format!("http://{addr}")
    }

    #[tokio::test]
    async fn api_invoke_llm_provider_failure_returns_structured_json_error() {
        let provider_url = serve_one_llm_provider_error().await;
        let listener =
            tokio::net::TcpListener::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0))
                .await
                .expect("test server should bind");
        let addr = listener.local_addr().expect("test server addr should load");
        let server = tokio::spawn(async move {
            axum::serve(
                listener,
                router(test_state("invoke-llm-provider-error-json"))
                    .into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await
            .expect("test server should run");
        });

        let response = reqwest::Client::new()
            .post(format!("http://{addr}/api/invoke"))
            .header(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
            .json(&json!({
                "command": "llm_complete",
                "args": {
                    "request": {
                        "connection": {
                            "provider": "custom",
                            "model": "test-model",
                            "baseUrl": provider_url,
                            "apiKey": "sk-test-key"
                        },
                        "messages": [{ "role": "user", "content": "hello" }]
                    }
                }
            }))
            .send()
            .await
            .expect("invoke request should complete");

        assert_eq!(response.status(), reqwest::StatusCode::BAD_GATEWAY);
        let payload: Value = response
            .json()
            .await
            .expect("LLM invoke errors should have a structured JSON body");

        assert_eq!(
            payload.get("code").and_then(Value::as_str),
            Some("llm_provider_error")
        );
        assert!(
            payload
                .get("message")
                .and_then(Value::as_str)
                .is_some_and(|message| message.contains("synthetic upstream failure")),
            "error payload should preserve the provider diagnostic"
        );
        assert!(payload.get("details").is_some());

        server.abort();
    }

    #[tokio::test]
    async fn health_probe_reports_writable_storage_and_cleans_up() {
        let root =
            std::env::temp_dir().join(format!("marinara-health-test-{}", health_probe_filename()));
        std::fs::create_dir_all(&root).expect("health test directory should be created");

        assert!(probe_data_dir_writable(&root).await);
        assert_eq!(
            std::fs::read_dir(&root)
                .expect("health test directory should remain readable")
                .count(),
            0
        );

        std::fs::remove_dir_all(&root).expect("health test directory should be removed");
    }

    #[tokio::test]
    async fn health_probe_cache_reuses_recent_probe_and_expires() {
        let root =
            std::env::temp_dir().join(format!("marinara-health-cache-{}", health_probe_filename()));
        let cache = HealthProbeCache::default();
        let now = Instant::now();

        assert!(cache.data_dir_writable(&root, now).await);
        std::fs::remove_dir_all(&root).expect("probe-created data dir should be removable");

        assert!(
            cache
                .data_dir_writable(&root, now + Duration::from_secs(1))
                .await
        );
        assert!(!root.exists());

        assert!(
            cache
                .data_dir_writable(
                    &root,
                    now + HEALTH_WRITABLE_PROBE_TTL + Duration::from_secs(1)
                )
                .await
        );
        assert!(root.exists());

        std::fs::remove_dir_all(&root).expect("health cache test directory should be removed");
    }

    #[test]
    fn io_errors_map_to_storage_unavailable_http_status() {
        let error = AppError::with_details(
            "io_error",
            "database is read-only",
            std::io::ErrorKind::PermissionDenied.to_string(),
        );

        let response = HttpError::from(error).into_response();

        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    }

    #[test]
    fn locked_database_io_errors_map_to_storage_unavailable_http_status() {
        let error = AppError::with_details(
            "io_error",
            "database is locked",
            std::io::ErrorKind::Other.to_string(),
        );

        let response = HttpError::from(error).into_response();

        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    }

    #[test]
    fn message_only_storage_io_errors_map_to_storage_unavailable_http_status() {
        for message in ["Permission denied", "No space left on device"] {
            let response = HttpError::from(AppError::new("io_error", message)).into_response();

            assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        }
    }

    #[test]
    fn uncategorized_io_errors_keep_internal_server_error_status() {
        let error = AppError::with_details(
            "io_error",
            "Collection path is not a regular file",
            std::io::ErrorKind::Other.to_string(),
        );

        let response = HttpError::from(error).into_response();

        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
    }

    #[test]
    fn request_logging_disable_values_match_legacy_env_knobs() {
        assert!(is_prompt_connection_log_preset_value(Some(
            "prompt-connections"
        )));
        assert!(is_prompt_connection_log_preset_value(Some(
            "prompt_connections"
        )));
        assert!(is_request_logging_disabled_values(
            Some("prompt-connections"),
            None
        ));
        assert!(is_request_logging_disabled_values(
            Some("default"),
            Some("true")
        ));
        assert!(is_request_logging_disabled_values(None, Some("1")));
        assert!(!is_request_logging_disabled_values(
            Some("default"),
            Some("false")
        ));
        assert!(!is_request_logging_disabled_values(None, None));
    }

    #[test]
    fn sidecar_embedding_inputs_accept_openai_style_inputs() {
        assert_eq!(
            sidecar_embedding_inputs(&json!({ "input": "hello world" })).unwrap(),
            vec!["hello world".to_string()]
        );
        assert_eq!(
            sidecar_embedding_inputs(&json!({ "input": ["one", "two"] })).unwrap(),
            vec!["one".to_string(), "two".to_string()]
        );
        assert!(sidecar_embedding_inputs(&json!({ "input": [] })).is_err());
        assert!(sidecar_embedding_inputs(&json!({ "input": [1] })).is_err());
    }

    #[tokio::test]
    async fn sidecar_embeddings_batch_compatible_provider_inputs() {
        let listener =
            tokio::net::TcpListener::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0))
                .await
                .expect("test embedding provider should bind");
        let address = listener
            .local_addr()
            .expect("test embedding provider address should load");
        tokio::spawn(async move {
            let (mut stream, _) = listener
                .accept()
                .await
                .expect("test embedding provider should accept one batch");
            let mut buffer = [0_u8; 4096];
            let read = stream
                .read(&mut buffer)
                .await
                .expect("test embedding provider should read request");
            let request = String::from_utf8_lossy(&buffer[..read]);
            let body = request
                .split("\r\n\r\n")
                .nth(1)
                .expect("embedding request should contain a body");
            let body: Value =
                serde_json::from_str(body).expect("embedding request body should be JSON");
            assert_eq!(body["input"], json!(["first", "second"]));

            let body = r#"{"data":[{"index":1,"embedding":[2.0]},{"index":0,"embedding":[1.0]}]}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream
                .write_all(response.as_bytes())
                .await
                .expect("test embedding provider should write response");
        });

        let state = test_state("batched-sidecar-embeddings");
        let result = sidecar_embeddings_inner(
            &state,
            json!({
                "connection": {
                    "provider": "openai",
                    "baseUrl": format!("http://{address}/v1"),
                    "apiKey": "sk-test-key",
                    "embeddingModel": "test-embedding-model"
                },
                "input": ["first", "second"]
            }),
        )
        .await
        .expect("compatible provider should receive one batch");

        assert_eq!(result["data"][0]["embedding"], json!([1.0]));
        assert_eq!(result["data"][1]["embedding"], json!([2.0]));
    }

    #[test]
    fn avatar_asset_filename_rejects_parent_directory_tokens() {
        assert!(avatar_asset_filename("..").is_err());
        assert!(avatar_asset_filename(".").is_err());
        assert!(avatar_asset_filename("characters/avatar.png").is_err());
        assert!(avatar_asset_filename("characters\\avatar.png").is_err());
        assert!(avatar_asset_filename("C:evil.png").is_err());
        assert!(avatar_asset_filename("X:avatar.png").is_err());
        assert_eq!(
            avatar_asset_filename("avatar one.png").expect("valid avatar filename"),
            "avatar one.png"
        );
    }

    #[test]
    fn avatar_asset_path_routes_known_avatar_collections() {
        let state = test_state("avatar-collections");
        assert_eq!(
            avatar_asset_path(&state, "avatar.png")
                .expect("legacy character filename should resolve"),
            state
                .data_dir
                .join("avatars")
                .join("characters")
                .join("avatar.png")
        );
        assert_eq!(
            avatar_asset_path(&state, "characters/character.png")
                .expect("character collection should resolve"),
            state
                .data_dir
                .join("avatars")
                .join("characters")
                .join("character.png")
        );
        assert_eq!(
            avatar_asset_path(&state, "personas/persona.png")
                .expect("persona collection should resolve"),
            state
                .data_dir
                .join("avatars")
                .join("personas")
                .join("persona.png")
        );
        assert_eq!(
            avatar_asset_path(&state, "npc/chat-1/innkeeper.png")
                .expect("npc subpath should resolve"),
            state
                .data_dir
                .join("avatars")
                .join("npc")
                .join("chat-1")
                .join("innkeeper.png")
        );
        assert!(avatar_asset_path(&state, "sprites/mari.png").is_err());
        assert!(avatar_asset_path(&state, "personas/../avatar.png").is_err());
    }

    #[test]
    fn gallery_asset_path_routes_managed_gallery_files() {
        let state = test_state("gallery-assets");

        assert_eq!(
            gallery_asset_path(&state, "scene one.png").expect("gallery filename should resolve"),
            state.data_dir.join("gallery").join("scene one.png")
        );
    }

    #[test]
    fn voice_note_asset_path_routes_chat_voice_notes_only() {
        let state = test_state("voice-note-assets");

        assert_eq!(
            voice_note_asset_path(&state, "chat-1/voice-a.mp3").expect("voice note should resolve"),
            state
                .data_dir
                .join("voice-notes")
                .join("chat-1")
                .join("voice-a.mp3")
        );
        for bad in [
            "voice-a.mp3",
            "../chat-1/voice-a.mp3",
            "chat-1/../x.mp3",
            "chat-1/a/b.mp3",
            "C:x/a.mp3",
        ] {
            assert!(
                voice_note_asset_path(&state, bad).is_err(),
                "{bad:?} should be refused"
            );
        }
    }

    #[test]
    fn gallery_asset_path_rejects_path_tokens() {
        let state = test_state("gallery-asset-sanitize");

        assert!(gallery_asset_path(&state, "..").is_err());
        assert!(gallery_asset_path(&state, ".").is_err());
        assert!(gallery_asset_path(&state, "gallery/scene.png").is_err());
        assert!(gallery_asset_path(&state, "gallery\\scene.png").is_err());
        assert!(gallery_asset_path(&state, "C:scene.png").is_err());
    }

    #[test]
    fn sprite_asset_path_routes_character_and_persona_sprites() {
        let state = test_state("sprite-assets");

        assert_eq!(
            sprite_asset_path(&state, "character/character-1/happy.png")
                .expect("character sprite filename should resolve"),
            state
                .data_dir
                .join("sprites")
                .join("character-1")
                .join("happy.png")
        );
        assert_eq!(
            sprite_asset_path(&state, "persona/persona-1/happy.png")
                .expect("persona sprite filename should resolve"),
            state
                .data_dir
                .join("sprites")
                .join("personas")
                .join("persona-1")
                .join("happy.png")
        );
    }

    #[test]
    fn sprite_asset_path_rejects_path_tokens() {
        let state = test_state("sprite-asset-sanitize");

        assert!(sprite_asset_path(&state, "character/../happy.png").is_err());
        assert!(sprite_asset_path(&state, "character/character-1/../happy.png").is_err());
        assert!(sprite_asset_path(&state, "character/character-1/nested/happy.png").is_err());
        assert!(sprite_asset_path(&state, "unknown/character-1/happy.png").is_err());
        assert!(sprite_asset_path(&state, "persona/persona:1/happy.png").is_err());
    }

    #[test]
    fn hostable_security_allows_loopback_without_auth() {
        let security = test_security();
        let request = request(
            Method::POST,
            "/api/invoke",
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            &[],
        );

        assert!(security.evaluate_request(&request).is_ok());
    }

    #[test]
    fn deki_stream_route_requires_the_prompt_request_envelope() {
        let request = json!({ "sessionId": "s", "userMessage": "hi" });

        assert_eq!(
            deki_stream_prompt_request(&json!({ "request": request.clone() })).expect("envelope"),
            request
        );
        for body in [
            request,
            json!({ "request": null }),
            json!({}),
            json!("text"),
        ] {
            assert_eq!(
                deki_stream_prompt_request(&body)
                    .expect_err("non-envelope bodies are rejected")
                    .code,
                "invalid_input",
                "{body}"
            );
        }
    }

    #[test]
    fn deki_runtime_owner_uses_the_authenticated_principal_before_shared_ip() {
        let client_ip = IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10));
        let mut alice_security = test_security();
        alice_security.basic_auth = Some(basic_auth("alice", "pass"));
        let mut alice_headers = HeaderMap::new();
        alice_headers.insert(
            header::AUTHORIZATION,
            HeaderValue::from_static("Basic YWxpY2U6cGFzcw=="),
        );
        let mut bob_security = test_security();
        bob_security.basic_auth = Some(basic_auth("bob", "pass"));
        let mut bob_headers = HeaderMap::new();
        bob_headers.insert(
            header::AUTHORIZATION,
            HeaderValue::from_static("Basic Ym9iOnBhc3M="),
        );

        assert_eq!(
            alice_security.deki_runtime_owner(client_ip, &alice_headers),
            crate::storage_commands::deki::DekiRuntimeOwner::Authenticated("alice".to_string())
        );
        assert_eq!(
            bob_security.deki_runtime_owner(client_ip, &bob_headers),
            crate::storage_commands::deki::DekiRuntimeOwner::Authenticated("bob".to_string())
        );
    }

    #[test]
    fn deki_runtime_owner_is_canonical_for_auth_bypass_with_optional_header() {
        let client_ip = IpAddr::V4(Ipv4Addr::LOCALHOST);
        let mut security = test_security();
        security.basic_auth = Some(basic_auth("alice", "pass"));
        let mut authenticated_headers = HeaderMap::new();
        authenticated_headers.insert(
            header::AUTHORIZATION,
            HeaderValue::from_static("Basic YWxpY2U6cGFzcw=="),
        );

        assert_eq!(
            security.deki_runtime_owner(client_ip, &authenticated_headers),
            crate::storage_commands::deki::DekiRuntimeOwner::TrustedNetwork
        );
        assert_eq!(
            security.deki_runtime_owner(client_ip, &HeaderMap::new()),
            crate::storage_commands::deki::DekiRuntimeOwner::TrustedNetwork
        );
    }

    #[test]
    fn deki_runtime_owner_admits_trusted_lan_installs_without_basic_auth() {
        // The Pi trusted-LAN compose: the web container proxies from the Docker
        // bridge with BYPASS_AUTH_DOCKER and no Basic Auth.
        let mut docker = test_security();
        docker.bypass_docker = true;
        docker.require_auth_for_docker_proxy = false;
        assert_eq!(
            docker.deki_runtime_owner(IpAddr::V4(Ipv4Addr::new(172, 18, 0, 3)), &HeaderMap::new()),
            crate::storage_commands::deki::DekiRuntimeOwner::TrustedNetwork
        );

        let mut private = test_security();
        private.allow_unauthenticated_private_network = true;
        let lan_ip = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 40));
        assert_eq!(
            private.deki_runtime_owner(lan_ip, &HeaderMap::new()),
            crate::storage_commands::deki::DekiRuntimeOwner::TrustedNetwork
        );

        // Once Basic Auth is configured, a private-network address must log in.
        private.basic_auth = Some(basic_auth("alice", "pass"));
        assert_eq!(
            private.deki_runtime_owner(lan_ip, &HeaderMap::new()),
            crate::storage_commands::deki::DekiRuntimeOwner::UnauthenticatedRemote
        );
    }

    #[test]
    fn hostable_security_demotes_loopback_peer_with_untrusted_forwarded_headers() {
        let security = test_security();
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static("x-forwarded-for"),
            HeaderValue::from_static("203.0.113.10"),
        );
        assert_eq!(
            security.resolve_client_ip(IpAddr::V4(Ipv4Addr::LOCALHOST), &headers),
            IpAddr::V4(Ipv4Addr::UNSPECIFIED)
        );
    }

    /// The trusted-LAN Pi: nginx in `de-koi-web` appends the peer it saw to
    /// X-Forwarded-For, and docker-compose.pi.trusted-lan.yml trusts the Docker
    /// range as proxies. Visitors are judged by their own address whether they
    /// come straight to port 7860 or through `tailscale serve` on the host.
    #[test]
    fn trusted_lan_pi_judges_visitors_behind_web_container_and_tailscale_serve() {
        let security = SecurityConfig {
            trusted_proxies: Some(vec![parse_cidr("172.16.0.0/12").expect("valid cidr")]),
            allow_unauthenticated_private_network: true,
            bypass_docker: true,
            require_auth_for_docker_proxy: false,
            ..test_security()
        };
        let web_container = IpAddr::V4(Ipv4Addr::new(172, 18, 0, 3));
        let forwarded = |value: &'static str| {
            let mut headers = HeaderMap::new();
            headers.insert(
                HeaderName::from_static("x-forwarded-for"),
                HeaderValue::from_static(value),
            );
            headers
        };

        // Straight to port 7860 from a tailnet or LAN device.
        let tailnet = security.resolve_client_ip(web_container, &forwarded("100.76.80.79"));
        assert_eq!(tailnet, IpAddr::V4(Ipv4Addr::new(100, 76, 80, 79)));
        assert!(security.admits_without_principal(tailnet));
        let lan = security.resolve_client_ip(web_container, &forwarded("192.168.1.157"));
        assert!(security.admits_without_principal(lan));

        // Through `tailscale serve`: it adds the visitor, nginx adds the Docker gateway.
        let served =
            security.resolve_client_ip(web_container, &forwarded("100.76.80.79, 172.18.0.1"));
        assert_eq!(served, IpAddr::V4(Ipv4Addr::new(100, 76, 80, 79)));
        assert!(security.admits_without_principal(served));

        // A spoofed hop is ignored: nginx's own appended address is what counts.
        let spoofed = security.resolve_client_ip(web_container, &forwarded("127.0.0.1, 8.8.8.8"));
        assert_eq!(spoofed, IpAddr::V4(Ipv4Addr::new(8, 8, 8, 8)));
        assert!(!security.admits_without_principal(spoofed));

        // Only Docker machinery in the chain (e.g. curl on the Pi itself) gets no bypass.
        let machinery = security.resolve_client_ip(web_container, &forwarded("172.18.0.1"));
        assert!(!security.admits_without_principal(machinery));
    }

    #[test]
    fn hostable_security_resolves_forwarded_client_through_trusted_proxy() {
        let security = SecurityConfig {
            trusted_proxies: Some(vec![parse_cidr("127.0.0.1/32").expect("valid cidr")]),
            ..test_security()
        };
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static("x-forwarded-for"),
            HeaderValue::from_static("203.0.113.10, 127.0.0.1"),
        );
        // Rightmost untrusted hop wins; the proxied internet client is not loopback.
        assert_eq!(
            security.resolve_client_ip(IpAddr::V4(Ipv4Addr::LOCALHOST), &headers),
            IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10))
        );
        // Missing/unparsable forwarding info from a trusted proxy fails closed.
        assert_eq!(
            security.resolve_client_ip(IpAddr::V4(Ipv4Addr::LOCALHOST), &HeaderMap::new()),
            IpAddr::V4(Ipv4Addr::UNSPECIFIED)
        );
    }

    #[test]
    fn hostable_security_demotes_trusted_interface_peer_with_untrusted_forwarded_headers() {
        let security = SecurityConfig {
            bypass_docker: true,
            require_auth_for_docker_proxy: false,
            ..test_security()
        };
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static("x-forwarded-for"),
            HeaderValue::from_static("203.0.113.10"),
        );
        // A Docker bridge peer relaying proxy-style headers without
        // TRUSTED_PROXIES must not keep its interface bypass.
        assert_eq!(
            security.resolve_client_ip(IpAddr::V4(Ipv4Addr::new(172, 17, 0, 1)), &headers),
            IpAddr::V4(Ipv4Addr::UNSPECIFIED)
        );
    }

    #[test]
    fn hostable_security_resolves_x_real_ip_client_through_trusted_proxy() {
        let security = SecurityConfig {
            trusted_proxies: Some(vec![parse_cidr("127.0.0.1/32").expect("valid cidr")]),
            ..test_security()
        };
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static("x-real-ip"),
            HeaderValue::from_static("203.0.113.10"),
        );
        assert_eq!(
            security.resolve_client_ip(IpAddr::V4(Ipv4Addr::LOCALHOST), &headers),
            IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10))
        );
    }

    #[test]
    fn hostable_security_skips_non_ip_forwarded_hops() {
        let security = SecurityConfig {
            trusted_proxies: Some(vec![parse_cidr("127.0.0.1/32").expect("valid cidr")]),
            ..test_security()
        };
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static("x-forwarded-for"),
            HeaderValue::from_static("unknown, 203.0.113.10, 127.0.0.1"),
        );
        assert_eq!(
            security.resolve_client_ip(IpAddr::V4(Ipv4Addr::LOCALHOST), &headers),
            IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10))
        );
    }

    #[test]
    fn hostable_security_demotes_all_trusted_loopback_forwarded_chain() {
        let security = SecurityConfig {
            trusted_proxies: Some(vec![parse_cidr("127.0.0.1/32").expect("valid cidr")]),
            ..test_security()
        };
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static("x-forwarded-for"),
            HeaderValue::from_static("127.0.0.1, 127.0.0.1"),
        );
        // Every hop is a trusted proxy and loopback; the loopback bypass must
        // not resurrect through the leftmost-hop fallback.
        assert_eq!(
            security.resolve_client_ip(IpAddr::V4(Ipv4Addr::LOCALHOST), &headers),
            IpAddr::V4(Ipv4Addr::UNSPECIFIED)
        );
    }

    #[test]
    fn hostable_security_demotes_forwarded_chain_resolving_to_bypass_interface() {
        let security = SecurityConfig {
            bypass_docker: true,
            require_auth_for_docker_proxy: false,
            trusted_proxies: Some(vec![parse_cidr("172.17.0.1/32").expect("valid cidr")]),
            ..test_security()
        };
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static("x-forwarded-for"),
            HeaderValue::from_static("172.17.0.99"),
        );
        // A forwarded identity inside a bypass-interface range must not become
        // an authenticated client through trusted-proxy resolution.
        assert_eq!(
            security.resolve_client_ip(IpAddr::V4(Ipv4Addr::new(172, 17, 0, 1)), &headers),
            IpAddr::V4(Ipv4Addr::UNSPECIFIED)
        );
    }

    #[test]
    fn hostable_security_demotes_x_real_ip_resolving_to_bypass_interface() {
        let security = SecurityConfig {
            bypass_docker: true,
            require_auth_for_docker_proxy: false,
            trusted_proxies: Some(vec![parse_cidr("127.0.0.1/32").expect("valid cidr")]),
            ..test_security()
        };
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static("x-real-ip"),
            HeaderValue::from_static("172.17.0.99"),
        );
        assert_eq!(
            security.resolve_client_ip(IpAddr::V4(Ipv4Addr::LOCALHOST), &headers),
            IpAddr::V4(Ipv4Addr::UNSPECIFIED)
        );
    }

    #[test]
    fn hostable_security_keeps_trusted_interface_peer_without_forwarded_headers() {
        let security = SecurityConfig {
            bypass_docker: true,
            require_auth_for_docker_proxy: false,
            ..test_security()
        };
        // The default host-browser Docker flow sends no forwarded headers, so a
        // bridge-gateway peer keeps its interface bypass.
        let peer = IpAddr::V4(Ipv4Addr::new(172, 17, 0, 1));
        assert_eq!(security.resolve_client_ip(peer, &HeaderMap::new()), peer);
    }

    #[test]
    fn hostable_security_preserves_allowlisted_client_through_trusted_proxy() {
        let security = SecurityConfig {
            trusted_proxies: Some(vec![parse_cidr("203.0.113.1/32").expect("valid cidr")]),
            ip_allowlist: Some(vec![parse_cidr("198.51.100.20/32").expect("valid cidr")]),
            ..test_security()
        };
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static("x-forwarded-for"),
            HeaderValue::from_static("198.51.100.20"),
        );
        // A trusted proxy forwarding an allowlisted client must resolve to that
        // client so the allowlist gate admits it; it is not machinery.
        let resolved =
            security.resolve_client_ip(IpAddr::V4(Ipv4Addr::new(203, 0, 113, 1)), &headers);
        assert_eq!(resolved, IpAddr::V4(Ipv4Addr::new(198, 51, 100, 20)));
        assert!(security.enforce_ip_allowlist(resolved).is_ok());
    }

    #[test]
    fn hostable_security_preserves_private_network_client_through_trusted_proxy() {
        let security = SecurityConfig {
            trusted_proxies: Some(vec![parse_cidr("203.0.113.1/32").expect("valid cidr")]),
            allow_unauthenticated_private_network: true,
            ..test_security()
        };
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static("x-forwarded-for"),
            HeaderValue::from_static("192.168.1.77"),
        );
        // A trusted proxy forwarding an eligible private-network client must
        // preserve that client IP so the explicit opt-in admits it.
        let resolved =
            security.resolve_client_ip(IpAddr::V4(Ipv4Addr::new(203, 0, 113, 1)), &headers);
        assert_eq!(resolved, IpAddr::V4(Ipv4Addr::new(192, 168, 1, 77)));
        assert!(security
            .enforce_basic_auth(resolved, &HeaderMap::new())
            .is_ok());
    }

    #[test]
    fn hostable_security_demotes_allowlisted_peer_with_forwarded_headers() {
        let security = SecurityConfig {
            ip_allowlist: Some(vec![parse_cidr("203.0.113.7/32").expect("valid cidr")]),
            ..test_security()
        };
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static("x-forwarded-for"),
            HeaderValue::from_static("203.0.113.200"),
        );
        // An allowlisted reverse proxy without TRUSTED_PROXIES must not lend its
        // allowlist privilege to forwarded clients.
        assert_eq!(
            security.resolve_client_ip(IpAddr::V4(Ipv4Addr::new(203, 0, 113, 7)), &headers),
            IpAddr::V4(Ipv4Addr::UNSPECIFIED)
        );
    }

    #[test]
    fn hostable_security_demotes_unauthenticated_private_network_peer_with_forwarded_headers() {
        let security = SecurityConfig {
            allow_unauthenticated_private_network: true,
            ..test_security()
        };
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static("x-forwarded-for"),
            HeaderValue::from_static("203.0.113.200"),
        );
        // A proxy on the unauthenticated private network must not lend that
        // bypass to forwarded clients.
        assert_eq!(
            security.resolve_client_ip(IpAddr::V4(Ipv4Addr::new(192, 168, 1, 50)), &headers),
            IpAddr::V4(Ipv4Addr::UNSPECIFIED)
        );
    }

    #[test]
    fn hostable_security_fails_closed_for_non_loopback_without_auth() {
        let security = test_security();
        let request = request(
            Method::POST,
            "/api/invoke",
            IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10)),
            &[],
        );

        let rejection = security
            .evaluate_request(&request)
            .expect_err("public remote IP should require auth");
        assert_eq!(rejection.status, StatusCode::FORBIDDEN);
        assert_eq!(rejection.code, "remote_auth_required");
    }

    #[test]
    fn hostable_security_allows_public_runtime_info_without_auth() {
        let security = test_security();

        for path in ["/health", "/license", "/notice", "/source"] {
            let request = request(
                Method::GET,
                path,
                IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10)),
                &[],
            );

            assert!(
                security.evaluate_request(&request).is_ok(),
                "{path} should be public runtime info"
            );
        }
    }

    #[test]
    fn spotify_callback_needs_no_login_for_get_only() {
        let security = test_security();
        let remote = IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10));

        let get = request(Method::GET, SPOTIFY_CALLBACK_PATH, remote, &[]);
        assert!(security.evaluate_request(&get).is_ok());
        let post = request(Method::POST, SPOTIFY_CALLBACK_PATH, remote, &[]);
        assert!(security.evaluate_request(&post).is_err());
    }

    #[test]
    fn hostable_security_requires_admin_access_for_remote_backup_list() {
        let _guard = admin_secret_lock()
            .lock()
            .expect("admin secret test lock should acquire");
        let _admin_secret = AdminSecretGuard::capture();
        env::remove_var("MARINARA_REQUIRE_ADMIN_SECRET_ON_LOOPBACK");
        let headers = HeaderMap::new();
        let remote_ip = IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10));

        let error = require_admin_access_for_command("backup_list", &headers, remote_ip)
            .expect_err("remote backup_list should require Admin Access");
        assert_eq!(error.code, "admin_access_required");
        let sidecar_status_error =
            require_admin_access_for_command("local_sidecar_status", &headers, remote_ip)
                .expect_err("remote sidecar status should require Admin Access");
        assert_eq!(sidecar_status_error.code, "admin_access_required");
        let sidecar_huggingface_error = require_admin_access_for_command(
            "local_sidecar_list_huggingface_models",
            &headers,
            remote_ip,
        )
        .expect_err("remote sidecar Hugging Face listing should require Admin Access");
        assert_eq!(sidecar_huggingface_error.code, "admin_access_required");
        assert!(require_admin_access_for_command(
            "backup_list",
            &headers,
            IpAddr::V4(Ipv4Addr::LOCALHOST)
        )
        .is_ok());
        assert!(require_admin_access_for_command("storage_list", &headers, remote_ip).is_ok());
    }

    #[test]
    fn sidecar_llm_requests_require_admin_access_on_remote_runtime() {
        let _guard = admin_secret_lock()
            .lock()
            .expect("admin secret test lock should acquire");
        let _admin_secret = AdminSecretGuard::capture();
        env::remove_var("ADMIN_SECRET");
        env::remove_var("MARINARA_REQUIRE_ADMIN_SECRET_ON_LOOPBACK");
        let remote_ip = IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10));
        let headers = HeaderMap::new();
        let state = test_state("sidecar-llm-admin");
        let complete_request = InvokeRequest {
            command: "llm_complete".to_string(),
            args: Some(json!({
                "request": {
                    "connectionId": sidecar::SIDECAR_CONNECTION_ID,
                    "messages": [{ "role": "user", "content": "hi" }]
                }
            })),
        };
        let embed_request = InvokeRequest {
            command: "llm_embed".to_string(),
            args: Some(json!({
                "body": {
                    "connection_id": sidecar::SIDECAR_CONNECTION_ID,
                    "input": "hi"
                }
            })),
        };

        let complete_error =
            require_admin_access_for_invoke_request(&state, &complete_request, &headers, remote_ip)
                .expect_err("remote sidecar completion should require Admin Access");
        let embed_error =
            require_admin_access_for_invoke_request(&state, &embed_request, &headers, remote_ip)
                .expect_err("remote sidecar embedding should require Admin Access");
        let stream_error = require_admin_access_for_sidecar_llm_request(
            &state,
            &json!({ "connectionId": sidecar::SIDECAR_CONNECTION_ID }),
            &headers,
            remote_ip,
        )
        .expect_err("remote sidecar stream should require Admin Access");

        assert_eq!(complete_error.code, "admin_access_required");
        assert_eq!(embed_error.code, "admin_access_required");
        assert_eq!(stream_error.code, "admin_access_required");
        assert!(
            require_admin_access_for_invoke_request(
                &state,
                &InvokeRequest {
                    command: "llm_complete".to_string(),
                    args: Some(json!({ "request": { "connectionId": "regular-connection" } })),
                },
                &headers,
                remote_ip,
            )
            .is_ok(),
            "ordinary remote LLM requests should not become admin-only"
        );

        state
            .storage
            .create(
                "connections",
                json!({
                    "id": sidecar::SIDECAR_CONNECTION_ID,
                    "name": "Local Model",
                    "provider": "custom",
                    "model": sidecar::SIDECAR_MODEL,
                    "embeddingModel": sidecar::SIDECAR_MODEL,
                    "isDefault": true
                }),
            )
            .expect("sidecar default connection should be stored");
        let default_complete_request = InvokeRequest {
            command: "llm_complete".to_string(),
            args: Some(json!({
                "request": {
                    "messages": [{ "role": "user", "content": "hi" }]
                }
            })),
        };
        let default_embed_request = InvokeRequest {
            command: "llm_embed".to_string(),
            args: Some(json!({
                "body": {
                    "input": "hi",
                    "model": sidecar::SIDECAR_MODEL
                }
            })),
        };
        let default_complete_error = require_admin_access_for_invoke_request(
            &state,
            &default_complete_request,
            &headers,
            remote_ip,
        )
        .expect_err("remote default sidecar completion should require Admin Access");
        let default_embed_error = require_admin_access_for_invoke_request(
            &state,
            &default_embed_request,
            &headers,
            remote_ip,
        )
        .expect_err("remote default sidecar embedding should require Admin Access");
        let default_embedding_endpoint_error = require_admin_access_for_sidecar_embedding_request(
            &state,
            &json!({ "input": "hi", "model": sidecar::SIDECAR_MODEL }),
            &headers,
            remote_ip,
        )
        .expect_err("remote default sidecar embedding endpoint should require Admin Access");
        let default_stream_error = require_admin_access_for_sidecar_llm_request(
            &state,
            &json!({ "messages": [{ "role": "user", "content": "hi" }] }),
            &headers,
            remote_ip,
        )
        .expect_err("remote default sidecar stream should require Admin Access");

        assert_eq!(default_complete_error.code, "admin_access_required");
        assert_eq!(default_embed_error.code, "admin_access_required");
        assert_eq!(
            default_embedding_endpoint_error.code,
            "admin_access_required"
        );
        assert_eq!(default_stream_error.code, "admin_access_required");

        let delegated_embedding_connection = json!({
            "id": "regular-chat",
            "name": "Regular Chat",
            "provider": "custom",
            "model": "regular-model",
            "embeddingConnectionId": sidecar::SIDECAR_CONNECTION_ID
        });
        let delegated_embed_request = InvokeRequest {
            command: "llm_embed".to_string(),
            args: Some(json!({
                "body": {
                    "connection": delegated_embedding_connection,
                    "input": "hi",
                    "model": sidecar::SIDECAR_MODEL
                }
            })),
        };
        let delegated_embed_error = require_admin_access_for_invoke_request(
            &state,
            &delegated_embed_request,
            &headers,
            remote_ip,
        )
        .expect_err("remote delegated sidecar embedding should require Admin Access");
        let delegated_embedding_endpoint_error =
            require_admin_access_for_sidecar_embedding_request(
                &state,
                &json!({
                    "connection": {
                        "id": "regular-chat",
                        "name": "Regular Chat",
                        "provider": "custom",
                        "model": "regular-model",
                        "embeddingConnectionId": sidecar::SIDECAR_CONNECTION_ID
                    },
                    "input": "hi",
                    "model": sidecar::SIDECAR_MODEL
                }),
                &headers,
                remote_ip,
            )
            .expect_err("remote delegated sidecar embedding endpoint should require Admin Access");

        assert_eq!(delegated_embed_error.code, "admin_access_required");
        assert_eq!(
            delegated_embedding_endpoint_error.code,
            "admin_access_required"
        );

        let ordinary_state = test_state("ordinary-llm-admin");
        ordinary_state
            .storage
            .create(
                "connections",
                json!({
                    "id": "regular-connection",
                    "name": "Regular",
                    "provider": "custom",
                    "model": "regular-model",
                    "embeddingModel": "regular-embedding",
                    "isDefault": true
                }),
            )
            .expect("ordinary default connection should be stored");
        assert!(
            require_admin_access_for_invoke_request(
                &ordinary_state,
                &InvokeRequest {
                    command: "llm_complete".to_string(),
                    args: Some(json!({
                        "request": {
                            "messages": [{ "role": "user", "content": "hi" }]
                        }
                    })),
                },
                &headers,
                remote_ip,
            )
            .is_ok(),
            "ordinary default LLM requests should not become admin-only"
        );
        let omitted_sidecar_endpoint_error = require_admin_access_for_sidecar_embedding_request(
            &ordinary_state,
            &json!({ "input": "hi", "model": "regular-embedding" }),
            &headers,
            remote_ip,
        )
        .expect_err("omitted connection on /api/sidecar/v1/embeddings targets sidecar:local and must require Admin Access");
        assert_eq!(omitted_sidecar_endpoint_error.code, "admin_access_required");
        assert!(
            require_admin_access_for_command("local_sidecar_log_tail", &headers, remote_ip)
                .is_err(),
            "local_sidecar_log_tail must require Admin Access remotely"
        );
        assert!(
            require_admin_access_for_sidecar_llm_request(
                &ordinary_state,
                &json!({ "provider": "sidecar", "model": "local-sidecar" }),
                &headers,
                remote_ip,
            )
            .is_err(),
            "provider: sidecar without id must require Admin Access remotely"
        );
        assert!(
            require_admin_access_for_invoke_request(
                &ordinary_state,
                &InvokeRequest {
                    command: "connection_test_message".to_string(),
                    args: Some(json!({ "id": sidecar::SIDECAR_CONNECTION_ID })),
                },
                &headers,
                remote_ip,
            )
            .is_err(),
            "connection_test_message targeting sidecar:local must require Admin Access remotely"
        );
        let ordinary_embedding_connection = json!({
            "id": "regular-connection",
            "name": "Regular",
            "provider": "custom",
            "model": "regular-model",
            "embeddingModel": "regular-embedding"
        });
        assert!(
            require_admin_access_for_invoke_request(
                &ordinary_state,
                &InvokeRequest {
                    command: "llm_embed".to_string(),
                    args: Some(json!({
                        "body": {
                            "connection": ordinary_embedding_connection,
                            "input": "hi",
                            "model": "regular-embedding"
                        }
                    })),
                },
                &headers,
                remote_ip,
            )
            .is_ok(),
            "ordinary explicit embedding connection objects should not become admin-only"
        );
        assert!(
            require_admin_access_for_sidecar_embedding_request(
                &ordinary_state,
                &json!({
                    "connection": {
                        "id": "regular-connection",
                        "name": "Regular",
                        "provider": "custom",
                        "model": "regular-model",
                        "embeddingModel": "regular-embedding"
                    },
                    "input": "hi",
                    "model": "regular-embedding"
                }),
                &headers,
                remote_ip,
            )
            .is_ok(),
            "ordinary explicit embedding endpoint objects should not become admin-only"
        );

        env::set_var("ADMIN_SECRET", "expected-secret");
        let mut admin_headers = HeaderMap::new();
        admin_headers.insert(
            HeaderName::from_static(ADMIN_SECRET_HEADER_NAME),
            HeaderValue::from_static("expected-secret"),
        );
        assert!(require_admin_access_for_invoke_request(
            &state,
            &complete_request,
            &admin_headers,
            remote_ip
        )
        .is_ok());
        assert!(require_admin_access_for_sidecar_llm_request(
            &state,
            &json!({ "connectionId": sidecar::SIDECAR_CONNECTION_ID }),
            &admin_headers,
            remote_ip,
        )
        .is_ok());
    }

    #[test]
    fn hostable_security_can_require_admin_access_for_loopback_privileged_commands() {
        let _guard = admin_secret_lock()
            .lock()
            .expect("admin secret test lock should acquire");
        let _admin_secret = AdminSecretGuard::capture();
        env::set_var("ADMIN_SECRET", "expected-secret");
        env::set_var("MARINARA_REQUIRE_ADMIN_SECRET_ON_LOOPBACK", "true");
        let loopback_ip = IpAddr::V4(Ipv4Addr::LOCALHOST);
        let mut headers = HeaderMap::new();

        let missing_secret = require_admin_access_for_command("backup_list", &headers, loopback_ip)
            .expect_err("loopback backup_list should require Admin Access when hardened");

        assert_eq!(missing_secret.code, "admin_access_required");
        headers.insert(
            HeaderName::from_static(ADMIN_SECRET_HEADER_NAME),
            HeaderValue::from_static("expected-secret"),
        );
        assert!(require_admin_access_for_command("backup_list", &headers, loopback_ip).is_ok());
        assert!(
            require_admin_access_for_command("storage_list", &HeaderMap::new(), loopback_ip)
                .is_ok()
        );

        env::set_var("MARINARA_REQUIRE_ADMIN_SECRET_ON_LOOPBACK", "false");
        assert!(
            require_admin_access_for_command("backup_list", &HeaderMap::new(), loopback_ip).is_ok(),
            "explicit false should keep the legacy loopback bypass"
        );
    }

    #[tokio::test]
    async fn sidecar_embeddings_without_connection_defaults_to_managed_local_sidecar() {
        let state = test_state("sidecar-embeddings-defaults-local");
        state
            .storage
            .create(
                "connections",
                json!({
                    "id": "stored-embedding",
                    "name": "Stored embedding",
                    "provider": "custom",
                    "baseUrl": "http://127.0.0.1:9/v1",
                    "model": "stored-chat",
                    "embeddingModel": "stored-embedding-model",
                    "isDefault": true
                }),
            )
            .expect("stored embedding connection should be created");

        let error = sidecar_embeddings_inner(
            &state,
            json!({
                "input": "hello",
                "model": "legacy-sidecar-request"
            }),
        )
        .await
        .expect_err("missing connectionId should attempt managed sidecar setup first");

        assert_eq!(error.code, "invalid_input");
        assert_eq!(
            error.message,
            "Enable Local Model before using the sidecar connection"
        );
    }

    #[test]
    fn remote_st_bulk_scan_requires_admin_access() {
        let _guard = admin_secret_lock()
            .lock()
            .expect("admin secret test lock should acquire");
        let _admin_secret = AdminSecretGuard::capture();
        let remote_ip = IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10));
        env::remove_var("ADMIN_SECRET");

        let missing_secret =
            require_admin_access_for_command("import_st_bulk_scan", &HeaderMap::new(), remote_ip)
                .expect_err("non-loopback bulk scan should require ADMIN_SECRET");

        assert_eq!(missing_secret.code, "admin_access_required");

        env::set_var("ADMIN_SECRET", "expected-secret");
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static(ADMIN_SECRET_HEADER_NAME),
            HeaderValue::from_static("expected-secret"),
        );

        let result = require_admin_access_for_command("import_st_bulk_scan", &headers, remote_ip);

        assert!(result.is_ok());
    }

    #[test]
    fn hostable_security_requires_basic_auth_when_configured() {
        let mut security = test_security();
        security.basic_auth = Some(basic_auth("user", "pass"));
        let ip = IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10));

        let missing = request(Method::POST, "/api/invoke", ip, &[]);
        assert_eq!(
            security
                .evaluate_request(&missing)
                .expect_err("missing auth should challenge")
                .status,
            StatusCode::UNAUTHORIZED
        );

        let wrong = request(
            Method::POST,
            "/api/invoke",
            ip,
            &[("authorization", "Basic bm90OnRoZS1wYXNz")],
        );
        assert_eq!(
            security
                .evaluate_request(&wrong)
                .expect_err("wrong auth should challenge")
                .status,
            StatusCode::UNAUTHORIZED
        );

        let correct = request(
            Method::POST,
            "/api/invoke",
            ip,
            &[("authorization", "Basic dXNlcjpwYXNz")],
        );
        assert!(security.evaluate_request(&correct).is_ok());
    }

    #[test]
    fn remote_admin_clear_all_rejects_non_loopback_without_admin_secret() {
        let _guard = admin_secret_lock()
            .lock()
            .expect("admin secret test lock should acquire");
        let _admin_secret = AdminSecretGuard::capture();
        env::remove_var("ADMIN_SECRET");
        let headers = HeaderMap::new();

        let error = require_admin_access_for_command(
            "admin_clear_all_command",
            &headers,
            IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10)),
        )
        .expect_err("non-loopback clear all should require ADMIN_SECRET");

        assert_eq!(error.code, "admin_access_required");
    }

    #[test]
    fn remote_admin_clear_all_rejects_invalid_admin_secret() {
        let _guard = admin_secret_lock()
            .lock()
            .expect("admin secret test lock should acquire");
        let _admin_secret = AdminSecretGuard::capture();
        env::set_var("ADMIN_SECRET", "expected-secret");
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static(ADMIN_SECRET_HEADER_NAME),
            HeaderValue::from_static("wrong-secret"),
        );

        let error = require_admin_access_for_command(
            "admin_clear_all_command",
            &headers,
            IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10)),
        )
        .expect_err("non-loopback clear all should reject invalid ADMIN_SECRET");

        assert_eq!(error.code, "admin_access_invalid");
    }

    #[test]
    fn remote_admin_clear_all_accepts_valid_admin_secret() {
        let _guard = admin_secret_lock()
            .lock()
            .expect("admin secret test lock should acquire");
        let _admin_secret = AdminSecretGuard::capture();
        env::set_var("ADMIN_SECRET", "expected-secret");
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static(ADMIN_SECRET_HEADER_NAME),
            HeaderValue::from_static("expected-secret"),
        );

        let result = require_admin_access_for_command(
            "admin_clear_all_command",
            &headers,
            IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10)),
        );

        assert!(result.is_ok());
    }

    #[test]
    fn hostable_security_requires_basic_auth_for_allowlisted_ip_when_auth_is_configured() {
        let mut security = test_security();
        security.basic_auth = Some(basic_auth("user", "pass"));
        security.ip_allowlist = Some(vec![parse_cidr("192.168.1.5").unwrap()]);
        let ip = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 5));

        let missing = request(Method::POST, "/api/invoke", ip, &[]);
        assert_eq!(
            security
                .evaluate_request(&missing)
                .expect_err(
                    "allowlisted IP should still authenticate when Basic Auth is configured"
                )
                .status,
            StatusCode::UNAUTHORIZED
        );

        let correct = request(
            Method::POST,
            "/api/invoke",
            ip,
            &[("authorization", "Basic dXNlcjpwYXNz")],
        );
        assert!(security.evaluate_request(&correct).is_ok());
    }

    #[test]
    fn hostable_security_enforces_ip_allowlist_with_negative_control() {
        let mut security = test_security();
        security.ip_allowlist = Some(vec![parse_cidr("192.168.1.5").unwrap()]);

        let denied = request(
            Method::POST,
            "/api/invoke",
            IpAddr::V4(Ipv4Addr::new(192, 168, 1, 6)),
            &[],
        );
        let allowed = request(
            Method::POST,
            "/api/invoke",
            IpAddr::V4(Ipv4Addr::new(192, 168, 1, 5)),
            &[],
        );

        assert_eq!(
            security
                .evaluate_request(&denied)
                .expect_err("nearby IP should not match the allowlist")
                .code,
            "ip_not_allowed"
        );
        assert!(security.evaluate_request(&allowed).is_ok());
    }

    #[test]
    fn hostable_security_requires_explicit_trusted_interface_bypass() {
        let mut security = test_security();
        let tailscale = request(
            Method::POST,
            "/api/invoke",
            IpAddr::V4(Ipv4Addr::new(100, 64, 0, 2)),
            &[],
        );
        assert_eq!(
            security
                .evaluate_request(&tailscale)
                .expect_err("trusted-interface bypass should fail closed by default")
                .code,
            "remote_auth_required"
        );

        security.bypass_tailscale = true;
        assert!(security.evaluate_request(&tailscale).is_ok());
    }

    #[test]
    fn hostable_security_requires_csrf_header_for_trusted_browser_origins() {
        let security = test_security();
        let ip = IpAddr::V4(Ipv4Addr::LOCALHOST);

        let missing = request(
            Method::POST,
            "/api/invoke",
            ip,
            &[("origin", "http://localhost:1420")],
        );
        assert_eq!(
            security
                .evaluate_request(&missing)
                .expect_err("browser-origin unsafe request should need CSRF proof")
                .code,
            "csrf_missing_header"
        );

        let present = request(
            Method::POST,
            "/api/invoke",
            ip,
            &[
                ("origin", "http://localhost:1420"),
                (CSRF_HEADER_NAME, CSRF_HEADER_VALUE),
            ],
        );
        assert!(security.evaluate_request(&present).is_ok());
    }

    #[test]
    fn hostable_security_rejects_untrusted_origin_with_negative_control() {
        let security = test_security();
        let request = request(
            Method::POST,
            "/api/invoke",
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            &[
                ("origin", "https://evil.example"),
                (CSRF_HEADER_NAME, CSRF_HEADER_VALUE),
            ],
        );

        let rejection = security
            .evaluate_request(&request)
            .expect_err("untrusted browser origin should not pass with only the header");
        assert_eq!(rejection.status, StatusCode::FORBIDDEN);
        assert_eq!(rejection.code, "csrf_origin_not_trusted");
    }

    #[test]
    fn hostable_security_requires_exact_origin_for_browser_write_trust() {
        let mut security = test_security();
        security.cors_wildcard = true;
        security.cors_origins = vec!["*".to_string()];

        let request = request(
            Method::POST,
            "/api/invoke",
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            &[
                ("origin", "https://untrusted.example"),
                (CSRF_HEADER_NAME, CSRF_HEADER_VALUE),
            ],
        );

        let rejection = security
            .evaluate_request(&request)
            .expect_err("wildcard CORS should not grant browser-origin trust");
        assert_eq!(rejection.status, StatusCode::FORBIDDEN);
        assert_eq!(rejection.code, "csrf_origin_not_trusted");
    }

    #[test]
    fn hostable_security_adds_core_security_headers() {
        let mut headers = HeaderMap::new();
        apply_security_headers(&mut headers);

        assert_eq!(
            headers.get(header::X_CONTENT_TYPE_OPTIONS).unwrap(),
            "nosniff"
        );
        assert_eq!(headers.get("x-frame-options").unwrap(), "DENY");
        assert!(headers.get("permissions-policy").is_some());
    }

    #[test]
    fn managed_asset_headers_include_restrictive_sandbox_csp() {
        let dir =
            std::env::temp_dir().join(format!("de-koi-managed-headers-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let svg_path = dir.join("test.svg");
        std::fs::write(&svg_path, b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>")
            .expect("write svg fixture");
        let metadata = std::fs::metadata(&svg_path).expect("svg metadata");

        let mut headers = HeaderMap::new();
        apply_managed_asset_headers(&mut headers, "avatar", &svg_path, &metadata);
        let _ = std::fs::remove_dir_all(&dir);

        assert_eq!(headers.get(header::CONTENT_TYPE).unwrap(), "image/svg+xml");
        let csp = headers
            .get(header::CONTENT_SECURITY_POLICY)
            .and_then(|v| v.to_str().ok())
            .expect("managed assets should carry CSP");
        assert!(csp.contains("default-src 'none'"));
        assert!(csp.contains("sandbox"));
    }

    #[test]
    fn ipv4_mapped_ipv6_canonicalizes_for_loopback_and_cidrs() {
        let mapped_loopback: IpAddr = "::ffff:127.0.0.1".parse().unwrap();
        assert!(is_loopback(mapped_loopback));
        assert_eq!(
            parse_forwarded_hop("[::ffff:127.0.0.1]"),
            Some(IpAddr::V4(Ipv4Addr::LOCALHOST))
        );

        let v4_cidr = parse_cidr("10.0.0.0/8").expect("v4 cidr");
        let mapped_private: IpAddr = "::ffff:10.1.2.3".parse().unwrap();
        assert!(cidr_contains(&v4_cidr, mapped_private));

        let mapped_cidr = parse_cidr("::ffff:192.168.1.0/120").expect("mapped v6 cidr");
        assert!(cidr_contains(
            &mapped_cidr,
            IpAddr::V4(Ipv4Addr::new(192, 168, 1, 42))
        ));
    }

    #[test]
    fn internal_routes_enforce_csrf_and_reject_untrusted_browser_origins() {
        let security = test_security();
        let req = request(
            Method::POST,
            "/internal/runner/authorize",
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            &[("origin", "https://evil.example")],
        );
        let err = security
            .evaluate_request(&req)
            .expect_err("untrusted origin to /internal/ must be rejected");
        assert_eq!(err.status, StatusCode::FORBIDDEN);
        assert_eq!(err.code, "csrf_origin_not_trusted");
    }

    #[tokio::test]
    async fn wildcard_cors_omits_allow_credentials_and_does_not_reflect_origin() {
        async fn cors_response(security: SecurityConfig, origin: &str) -> reqwest::Response {
            let listener =
                tokio::net::TcpListener::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0))
                    .await
                    .unwrap();
            let addr = listener.local_addr().unwrap();
            let app = Router::new()
                .route("/health", get(|| async { "ok" }))
                .layer(build_cors_layer(security));
            let server = tokio::spawn(async move {
                let _ = axum::serve(listener, app).await;
            });
            let response = reqwest::Client::new()
                .get(format!("http://{addr}/health"))
                .header("origin", origin)
                .send()
                .await
                .unwrap();
            server.abort();
            response
        }

        let mut wildcard = test_security();
        wildcard.cors_wildcard = true;
        wildcard.cors_origins = vec!["*".to_string()];
        let response = cors_response(wildcard, "https://evil.example").await;
        assert_eq!(
            response
                .headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .and_then(|v| v.to_str().ok()),
            Some("*")
        );
        assert!(response
            .headers()
            .get(header::ACCESS_CONTROL_ALLOW_CREDENTIALS)
            .is_none());

        let mut explicit = test_security();
        explicit.cors_wildcard = false;
        explicit.cors_origins = vec!["https://app.example".to_string()];
        let response = cors_response(explicit, "https://app.example").await;
        assert_eq!(
            response
                .headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .and_then(|v| v.to_str().ok()),
            Some("https://app.example")
        );
        assert_eq!(
            response
                .headers()
                .get(header::ACCESS_CONTROL_ALLOW_CREDENTIALS)
                .and_then(|v| v.to_str().ok()),
            Some("true")
        );
    }

    #[test]
    fn runner_non_admin_marker_disables_loopback_admin_exemption() {
        let mut headers = HeaderMap::new();
        headers.insert(
            HeaderName::from_static(RUNNER_CALLER_ADMIN_HEADER_NAME),
            HeaderValue::from_static("0"),
        );
        let error = require_admin_access_for_command(
            "local_sidecar_start",
            &headers,
            IpAddr::V4(Ipv4Addr::LOCALHOST),
        )
        .expect_err("non-admin runner caller must not inherit loopback admin privilege");
        assert_eq!(error.code, "admin_access_required");
    }

    #[test]
    fn invoke_local_provider_detector_catches_pockettts_and_private_connection_urls() {
        let state = test_state("local-provider-detector");

        let pocket = InvokeRequest {
            command: "tts_update_config".to_string(),
            args: Some(
                json!({ "config": { "source": "pockettts", "baseUrl": "http://localhost:8000" } }),
            ),
        };
        assert!(invoke_request_targets_local_provider(&state, &pocket));

        let cloud_tts = InvokeRequest {
            command: "tts_update_config".to_string(),
            args: Some(
                json!({ "config": { "source": "openai", "baseUrl": "https://api.openai.com/v1" } }),
            ),
        };
        assert!(!invoke_request_targets_local_provider(&state, &cloud_tts));

        let local_create = InvokeRequest {
            command: "storage_create".to_string(),
            args: Some(json!({
                "entity": "connections",
                "value": { "provider": "image_generation", "service": "comfyui", "baseUrl": "https://example.com" }
            })),
        };
        assert!(invoke_request_targets_local_provider(&state, &local_create));

        let model_comfy = InvokeRequest {
            command: "storage_create".to_string(),
            args: Some(json!({
                "entity": "connections",
                "value": { "provider": "image_generation", "model": "comfyui" }
            })),
        };
        assert!(invoke_request_targets_local_provider(&state, &model_comfy));

        let local_conn = InvokeRequest {
            command: "storage_update".to_string(),
            args: Some(json!({
                "entity": "connections",
                "id": "conn-1",
                "patch": { "baseUrl": "http://127.0.0.1:11434/v1" }
            })),
        };
        assert!(invoke_request_targets_local_provider(&state, &local_conn));
    }
}
