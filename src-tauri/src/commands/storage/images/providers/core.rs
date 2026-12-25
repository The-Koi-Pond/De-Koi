use std::time::Duration;

use base64::{engine::general_purpose, Engine as _};
use marinara_security::redact_sensitive_text;
use reqwest::{header::CONTENT_TYPE, Client, RequestBuilder, Response, Url};
use serde_json::Value;

use marinara_core::{AppError, AppResult};

use super::super::{
    build_pinned_http_client, codex_subscription::generate_codex_subscription_image, now_millis,
    provider_local_urls_enabled, validate_outbound_url_with_resolution,
    validate_provider_url_for_request, validate_provider_url_with_resolution,
};
use super::{comfyui, google, local_and_community, novelai, openai_compat, stability};

pub(super) const IMAGE_PROVIDER_ERROR_MAX_BYTES: usize = 256 * 1024;
pub(super) const IMAGE_PROVIDER_JSON_ENVELOPE_MAX_BYTES: usize = 48 * 1024 * 1024;
pub(super) const IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES: usize = 32 * 1024 * 1024;
pub(super) const IMAGE_PROVIDER_LOCAL_URLS_ENV: &str = "IMAGE_PROVIDER_LOCAL_URLS_ENABLED";
pub(super) const DEFAULT_IMAGE_TIMEOUT_SECS: u64 = 300;
pub(super) const COMFYUI_MAX_REFERENCE_IMAGES: usize = 4;
pub(super) const COMFYUI_PLACEHOLDER_REFERENCE_BASE64: &str =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";

#[derive(Clone, Debug)]
pub(crate) struct ImageGenerationOptions {
    pub(crate) negative_prompt: Option<String>,
    pub(crate) reference_images: Vec<String>,
    pub(crate) transparent_background: bool,
    pub(crate) apply_prompt_defaults: bool,
}

impl Default for ImageGenerationOptions {
    fn default() -> Self {
        Self {
            negative_prompt: None,
            reference_images: Vec::new(),
            transparent_background: false,
            apply_prompt_defaults: true,
        }
    }
}

pub(crate) async fn generate_image_with_connection(
    connection: &Value,
    prompt: &str,
    width: u64,
    height: u64,
) -> AppResult<(String, String)> {
    generate_image_with_options(
        connection,
        prompt,
        width,
        height,
        ImageGenerationOptions::default(),
    )
    .await
}

pub(crate) async fn generate_image_with_options(
    connection: &Value,
    prompt: &str,
    width: u64,
    height: u64,
    options: ImageGenerationOptions,
) -> AppResult<(String, String)> {
    if connection.get("provider").and_then(Value::as_str) != Some("image_generation") {
        return Err(AppError::invalid_input(
            "Selected connection is not an image-generation connection",
        ));
    }

    let source = image_source(connection);
    if source != "codex_subscription" {
        let base = connection_base_url(connection, &source);
        let local_urls_allowed = provider_local_urls_enabled(IMAGE_PROVIDER_LOCAL_URLS_ENV)
            || matches!(source.as_str(), "automatic1111" | "drawthings" | "comfyui");
        validate_provider_url_for_request(&base, local_urls_allowed, IMAGE_PROVIDER_LOCAL_URLS_ENV)
            .await?;
    }

    match source.as_str() {
        "pollinations" => {
            local_and_community::generate_pollinations_image(
                connection, prompt, width, height, &options,
            )
            .await
        }
        "stability" => {
            stability::generate_stability_image(connection, prompt, width, height, &options).await
        }
        "automatic1111" | "drawthings" => {
            local_and_community::generate_automatic1111_image(
                connection, prompt, width, height, &options,
            )
            .await
        }
        "comfyui" => {
            comfyui::generate_comfyui_image(connection, prompt, width, height, &options).await
        }
        "runpod_comfyui" => {
            comfyui::generate_runpod_comfyui_image(connection, prompt, width, height, &options)
                .await
        }
        "horde" => {
            local_and_community::generate_horde_image(connection, prompt, width, height, &options)
                .await
        }
        "novelai" => {
            novelai::generate_novelai_image(connection, prompt, width, height, &options).await
        }
        "openrouter" | "gemini_image" => {
            openai_compat::generate_chat_image(connection, &source, prompt, width, height, &options)
                .await
        }
        "google_image" => {
            google::generate_google_image(connection, prompt, width, height, &options).await
        }
        "codex_subscription" => {
            generate_codex_subscription_image(
                prompt,
                width,
                height,
                options.negative_prompt.as_deref(),
                options.transparent_background,
                &options.reference_images,
            )
            .await
        }
        "xai" => {
            openai_compat::generate_xai_image(connection, prompt, width, height, &options).await
        }
        "nanogpt" => {
            openai_compat::generate_nanogpt_image(connection, prompt, width, height, &options).await
        }
        "togetherai" => {
            openai_compat::generate_together_image(connection, prompt, width, height, &options)
                .await
        }
        "openai" | "blockentropy" | "" => {
            openai_compat::generate_openai_image(
                connection, &source, prompt, width, height, &options,
            )
            .await
        }
        other => Err(AppError::invalid_input(format!(
            "Unsupported image generation service: {other}"
        ))),
    }
}

pub(crate) fn connection_base_url(connection: &Value, source: &str) -> String {
    if let Some(base) = connection
        .get("baseUrl")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return base.trim_end_matches('/').to_string();
    }

    match source {
        "stability" => "https://api.stability.ai/v2beta",
        "togetherai" => "https://api.together.xyz/v1",
        "novelai" => "https://image.novelai.net",
        "openrouter" | "gemini_image" => "https://openrouter.ai/api/v1",
        "google_image" => "https://generativelanguage.googleapis.com/v1beta",
        "xai" => "https://api.x.ai/v1",
        "pollinations" => "https://image.pollinations.ai",
        "horde" => "https://stablehorde.net/api/v2",
        "automatic1111" | "drawthings" => "http://localhost:7860",
        "comfyui" => "http://127.0.0.1:8188",
        "runpod_comfyui" => "https://api.runpod.ai/v2",
        "nanogpt" => "https://nano-gpt.com/api/v1",
        "blockentropy" => "https://api.blockentropy.ai",
        _ => "https://api.openai.com/v1",
    }
    .to_string()
}

pub(crate) fn image_source(connection: &Value) -> String {
    let explicit = ["imageGenerationSource", "imageService", "service"]
        .into_iter()
        .find_map(|key| {
            connection
                .get(key)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
        })
        .unwrap_or("");
    let model = connection
        .get("model")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    let base_url = connection
        .get("baseUrl")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");

    infer_image_source(if explicit.is_empty() { model } else { explicit }, base_url)
}

pub(super) fn infer_image_source(model_or_source: &str, base_url: &str) -> String {
    let model = model_or_source.trim().to_ascii_lowercase();
    let url = base_url.trim().to_ascii_lowercase();

    match model.as_str() {
        "openai" | "stability" | "togetherai" | "novelai" | "pollinations" | "horde"
        | "blockentropy" | "openrouter" | "xai" | "comfyui" | "automatic1111"
        | "runpod_comfyui" | "gemini_image" | "google_image" | "nanogpt" | "codex_subscription" => {
            return model
        }
        "drawthings" => return "automatic1111".to_string(),
        _ => {}
    }

    if url.contains("generativelanguage.googleapis.com") {
        return "google_image".to_string();
    }
    if url.contains("nano-gpt.com") {
        return "nanogpt".to_string();
    }
    if url.contains("openrouter.ai") {
        return "openrouter".to_string();
    }
    if url.contains("api.x.ai") || url.contains("x.ai") {
        return "xai".to_string();
    }
    if (model.starts_with("grok-") && model.contains("image"))
        || (model.contains("grok") && model.contains("imagine"))
    {
        return "xai".to_string();
    }
    if model.starts_with("dall-e") || model.starts_with("gpt-image") || url.contains("openai.com") {
        return "openai".to_string();
    }
    if model.starts_with("sd3") || url.contains("stability.ai") {
        return "stability".to_string();
    }
    if model.contains("nai-diffusion") || url.contains("novelai.net") {
        return "novelai".to_string();
    }
    if model == "pollinations" || url.contains("pollinations.ai") {
        return "pollinations".to_string();
    }
    if model.contains("black-forest") || model.contains("flux") || url.contains("together.xyz") {
        return "togetherai".to_string();
    }
    if url.contains("stablehorde.net") {
        return "horde".to_string();
    }
    if url.contains("blockentropy") {
        return "blockentropy".to_string();
    }
    if url.contains(":8188") || url.contains("comfyui") {
        return "comfyui".to_string();
    }
    if url.contains("runpod.ai") {
        return "runpod_comfyui".to_string();
    }
    if is_arliai_or_sdapi_url(base_url, &url) {
        return "automatic1111".to_string();
    }
    if url.contains(":7860") && !url.contains("drawthings") {
        return "automatic1111".to_string();
    }
    if (model.contains("gemini") && model.contains("image")) || model.contains("imagen") {
        return "gemini_image".to_string();
    }

    "openai".to_string()
}

fn is_arliai_or_sdapi_url(raw_base_url: &str, lower_url: &str) -> bool {
    if let Ok(parsed) = Url::parse(raw_base_url.trim()) {
        if let Some(host) = parsed.host_str() {
            let host_lower = host.to_ascii_lowercase();
            if host_lower == "arliai.com" || host_lower.ends_with(".arliai.com") {
                return true;
            }
        }
        if parsed.path().to_ascii_lowercase().contains("/sdapi/v1") {
            return true;
        }
        return false;
    }
    lower_url.contains("/sdapi/v1")
}

pub(crate) fn image_model(connection: &Value, source: &str) -> Option<String> {
    let effective = if source.trim().is_empty() {
        "openai"
    } else {
        source.trim()
    };

    match effective {
        "pollinations" => None,
        "stability" => {
            let base = connection_base_url(connection, "stability");
            if stability::is_stability_v1_base(&base) {
                let raw = configured_model(connection).unwrap_or_default();
                Some(stability::normalize_stability_v1_engine(&raw))
            } else {
                Some(connection_model(connection, "stable-image-core"))
            }
        }
        "automatic1111" | "drawthings" | "horde" | "comfyui" | "runpod_comfyui" => {
            configured_model(connection)
        }
        "novelai" => {
            let base = connection_base_url(connection, "novelai");
            let default = if base.to_ascii_lowercase().contains("novelai.net") {
                "nai-diffusion-4-5-full"
            } else {
                "google/gemini-2.5-flash-image"
            };
            Some(connection_model(connection, default))
        }
        "google_image" => Some(google::normalize_google_model(&connection_model(
            connection,
            "gemini-2.5-flash-image",
        ))),
        "openrouter" | "gemini_image" => Some(connection_model(
            connection,
            "google/gemini-2.5-flash-image",
        )),
        "xai" => Some(connection_model(connection, "grok-2-image")),
        "togetherai" => Some(connection_model(
            connection,
            "black-forest-labs/FLUX.1-schnell-Free",
        )),
        "nanogpt" | "openai" | "blockentropy" => Some(connection_model(connection, "gpt-image-1")),
        _ => configured_model(connection),
    }
}

pub(super) fn configured_model(connection: &Value) -> Option<String> {
    connection
        .get("model")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

pub(super) fn connection_model(connection: &Value, default: &str) -> String {
    configured_model(connection).unwrap_or_else(|| default.to_string())
}

pub(super) fn connection_api_key(connection: &Value) -> &str {
    connection
        .get("apiKey")
        .and_then(Value::as_str)
        .unwrap_or("")
}

pub(super) fn default_parameters_object(connection: &Value) -> Option<Value> {
    let value = connection.get("defaultParameters")?;
    match value {
        Value::Object(_) => Some(value.clone()),
        Value::String(raw) => serde_json::from_str::<Value>(raw)
            .ok()
            .filter(Value::is_object),
        _ => None,
    }
}

pub(super) fn image_generation_profile(connection: &Value, service: &str) -> Option<Value> {
    let params = default_parameters_object(connection)?;
    let profile = params.get("imageGeneration")?;
    if profile.get("service").and_then(Value::as_str) == Some(service) {
        Some(profile.clone())
    } else {
        None
    }
}

pub(super) fn resolve_seed(connection: &Value) -> u64 {
    if let Some(seed) = default_parameters_object(connection)
        .and_then(|params| params.get("imageGeneration").cloned())
        .and_then(|profile| profile.get("seed").and_then(Value::as_i64))
    {
        if seed >= 0 {
            return seed as u64;
        }
    }
    (now_millis() as u64) % 4_294_967_295
}

pub(super) fn merge_prompt(prefix: &str, prompt: &str) -> String {
    let p = prefix.trim();
    let t = prompt.trim();
    if p.is_empty() {
        t.to_string()
    } else if t.is_empty() {
        p.to_string()
    } else {
        format!("{p}, {t}")
    }
}

pub(super) fn sanitize_error(text: &str) -> String {
    let redacted = redact_sensitive_text(text);
    let cleaned = redacted.replace(['\n', '\r', '\t'], " ");
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(300).collect()
}

pub(super) fn http_client(timeout_secs: u64) -> AppResult<Client> {
    Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|err| AppError::new("image_client_error", sanitize_error(&err.to_string())))
}

pub(super) async fn pinned_http_client(
    url: &str,
    allow_local: bool,
    timeout_secs: u64,
) -> AppResult<Client> {
    let allow = allow_local || provider_local_urls_enabled(IMAGE_PROVIDER_LOCAL_URLS_ENV);
    let (parsed, resolved) =
        validate_provider_url_with_resolution(url, allow, IMAGE_PROVIDER_LOCAL_URLS_ENV).await?;
    build_pinned_http_client(
        &parsed,
        resolved.as_deref(),
        Duration::from_secs(timeout_secs),
        "image_client_error",
    )
}

pub(super) fn validate_url_path_segment<'a>(value: &'a str, label: &str) -> AppResult<&'a str> {
    let trimmed = value.trim();
    let valid = !trimmed.is_empty()
        && trimmed != "."
        && trimmed != ".."
        && !trimmed.contains("..")
        && !trimmed.bytes().any(|b| {
            matches!(b, b'/' | b'\\' | b'?' | b'#' | b'%')
                || b.is_ascii_whitespace()
                || b.is_ascii_control()
        });
    if valid {
        Ok(trimmed)
    } else {
        Err(AppError::invalid_input(format!(
            "Invalid {label} path segment"
        )))
    }
}

pub(super) fn bearer(req: RequestBuilder, api_key: &str) -> RequestBuilder {
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        req
    } else {
        req.bearer_auth(trimmed)
    }
}

pub(super) async fn read_capped_error_body(mut response: Response) -> String {
    let mut buf = Vec::new();
    let mut truncated = false;
    while let Ok(Some(chunk)) = response.chunk().await {
        if buf.len().saturating_add(chunk.len()) > IMAGE_PROVIDER_ERROR_MAX_BYTES {
            let remaining = IMAGE_PROVIDER_ERROR_MAX_BYTES.saturating_sub(buf.len());
            buf.extend_from_slice(&chunk[..remaining]);
            truncated = true;
            break;
        }
        buf.extend_from_slice(&chunk);
    }
    let mut text = String::from_utf8_lossy(&buf).into_owned();
    if truncated {
        text.push_str(" [truncated]");
    }
    text
}

pub(super) async fn ensure_success(response: Response, provider: &str) -> AppResult<Response> {
    if response.status().is_success() {
        return Ok(response);
    }
    let status = response.status();
    let body = read_capped_error_body(response).await;
    Err(AppError::new(
        "image_provider_error",
        format!(
            "{provider} returned HTTP {status}: {}",
            sanitize_error(&body)
        ),
    ))
}

pub(super) async fn read_limited_response_bytes(
    mut response: Response,
    max_bytes: usize,
) -> AppResult<Vec<u8>> {
    if response
        .content_length()
        .is_some_and(|len| len > max_bytes as u64)
    {
        return Err(AppError::new(
            "image_response_error",
            format!("Image provider response exceeds {max_bytes} bytes"),
        ));
    }

    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|err| AppError::new("image_network_error", sanitize_error(&err.to_string())))?
    {
        if body.len().saturating_add(chunk.len()) > max_bytes {
            return Err(AppError::new(
                "image_response_error",
                format!("Image provider response exceeds {max_bytes} bytes"),
            ));
        }
        body.extend_from_slice(&chunk);
    }

    Ok(body)
}

pub(super) async fn response_json(response: Response, provider: &str) -> AppResult<Value> {
    let response = ensure_success(response, provider).await?;
    let bytes =
        read_limited_response_bytes(response, IMAGE_PROVIDER_JSON_ENVELOPE_MAX_BYTES).await?;
    serde_json::from_slice(&bytes).map_err(|err| {
        AppError::new(
            "image_response_error",
            format!(
                "{provider} returned invalid JSON: {}",
                sanitize_error(&err.to_string())
            ),
        )
    })
}

pub(super) async fn response_bytes(
    response: Response,
    provider: &str,
) -> AppResult<(Vec<u8>, Option<String>)> {
    let response = ensure_success(response, provider).await?;
    let content_type = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let bytes = read_limited_response_bytes(response, IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES).await?;
    Ok((bytes, content_type))
}

pub(super) async fn image_response_base64(
    response: Response,
    provider: &str,
) -> AppResult<(String, String)> {
    let (bytes, content_type) = response_bytes(response, provider).await?;
    normalized_image_bytes(&bytes, content_type.as_deref())
}

pub(super) fn detect_image_mime_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 4 && &bytes[..4] == b"\x89PNG" {
        Some("image/png")
    } else if bytes.len() >= 3 && &bytes[..3] == b"\xFF\xD8\xFF" {
        Some("image/jpeg")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else if bytes.len() >= 6 && (&bytes[..6] == b"GIF87a" || &bytes[..6] == b"GIF89a") {
        Some("image/gif")
    } else {
        None
    }
}

fn supported_declared_mime(mime: &str) -> Option<&'static str> {
    let base = mime
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    match base.as_str() {
        "image/png" => Some("image/png"),
        "image/jpeg" | "image/jpg" => Some("image/jpeg"),
        "image/webp" => Some("image/webp"),
        "image/gif" => Some("image/gif"),
        _ => None,
    }
}

pub(super) fn normalize_mime_type(bytes: &[u8], declared: Option<&str>) -> String {
    detect_image_mime_type(bytes)
        .or_else(|| declared.and_then(supported_declared_mime))
        .unwrap_or("image/png")
        .to_string()
}

pub(crate) fn image_extension_from_mime_type(mime_type: &str) -> &'static str {
    let lower = mime_type.to_ascii_lowercase();
    if lower.contains("jpeg") || lower.contains("jpg") {
        "jpg"
    } else if lower.contains("webp") {
        "webp"
    } else if lower.contains("gif") {
        "gif"
    } else {
        "png"
    }
}

pub(super) fn normalized_image_bytes(
    bytes: &[u8],
    declared_mime: Option<&str>,
) -> AppResult<(String, String)> {
    if bytes.is_empty() {
        return Err(AppError::new(
            "image_response_error",
            "Image provider returned empty image data",
        ));
    }
    if bytes.len() > IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES {
        return Err(AppError::new(
            "image_response_error",
            format!("Image provider response exceeds {IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES} bytes"),
        ));
    }
    let mime = normalize_mime_type(bytes, declared_mime);
    Ok((general_purpose::STANDARD.encode(bytes), mime))
}

pub(super) fn strip_data_url(raw: &str) -> (Option<&str>, &str) {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("data:") {
        if let Some(comma) = rest.find(',') {
            let meta = &rest[..comma];
            let payload = &rest[comma + 1..];
            let mime = meta
                .split(';')
                .next()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            return (mime, payload);
        }
    }
    (None, trimmed)
}

fn estimated_base64_decoded_len(raw: &str) -> usize {
    let mut non_ws = 0usize;
    let mut last_two = [0u8; 2];
    for b in raw.bytes() {
        if !b.is_ascii_whitespace() {
            non_ws += 1;
            last_two[0] = last_two[1];
            last_two[1] = b;
        }
    }
    if non_ws == 0 {
        return 0;
    }
    let padding =
        usize::from(last_two[1] == b'=') + usize::from(last_two[1] == b'=' && last_two[0] == b'=');
    let full_groups = (non_ws / 4) * 3;
    let rem = non_ws % 4;
    if rem == 0 {
        full_groups.saturating_sub(padding)
    } else {
        full_groups + rem.saturating_sub(1)
    }
}

pub(super) fn validated_base64_image(
    raw_base64: &str,
    declared_mime: &str,
) -> AppResult<(String, String)> {
    let estimated = estimated_base64_decoded_len(raw_base64);
    if estimated == 0 {
        return Err(AppError::new(
            "image_response_error",
            "Image provider returned empty image data",
        ));
    }
    if estimated > IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES {
        return Err(AppError::new(
            "image_response_error",
            format!("Image provider response exceeds {IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES} bytes"),
        ));
    }

    let cleaned: String = raw_base64
        .chars()
        .filter(|ch| !ch.is_whitespace())
        .collect();
    if cleaned.is_empty() {
        return Err(AppError::new(
            "image_response_error",
            "Image provider returned empty image data",
        ));
    }

    let decoded = general_purpose::STANDARD.decode(&cleaned).map_err(|err| {
        AppError::new(
            "image_response_error",
            format!(
                "Image provider returned invalid base64: {}",
                sanitize_error(&err.to_string())
            ),
        )
    })?;
    normalized_image_bytes(&decoded, Some(declared_mime))
}

pub(super) fn decode_reference_image(reference: &str) -> AppResult<(Vec<u8>, String)> {
    let trimmed = reference.trim();
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return Err(AppError::invalid_input(
            "Reference images for this provider must be base64 image data",
        ));
    }

    let (declared_mime, payload) = strip_data_url(trimmed);
    let estimated = estimated_base64_decoded_len(payload);
    if estimated == 0 {
        return Err(AppError::invalid_input("Reference image data is empty"));
    }
    if estimated > IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES {
        return Err(AppError::invalid_input(format!(
            "Reference image exceeds {IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES} bytes"
        )));
    }
    let cleaned: String = payload.chars().filter(|ch| !ch.is_whitespace()).collect();
    if cleaned.is_empty() {
        return Err(AppError::invalid_input("Reference image data is empty"));
    }

    let bytes = general_purpose::STANDARD
        .decode(&cleaned)
        .map_err(|_| AppError::invalid_input("Reference image is not valid base64"))?;
    if bytes.is_empty() {
        return Err(AppError::invalid_input("Reference image data is empty"));
    }
    if bytes.len() > IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES {
        return Err(AppError::invalid_input(format!(
            "Reference image exceeds {IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES} bytes"
        )));
    }

    let mime = declared_mime
        .map(str::trim)
        .filter(|m| m.to_ascii_lowercase().starts_with("image/"))
        .map(|m| m.to_ascii_lowercase())
        .or_else(|| detect_image_mime_type(&bytes).map(str::to_string))
        .unwrap_or_else(|| "image/png".to_string());

    Ok((bytes, mime))
}

pub(super) fn reference_base64(reference: &str) -> AppResult<String> {
    let (bytes, _) = decode_reference_image(reference)?;
    Ok(general_purpose::STANDARD.encode(bytes))
}

pub(super) fn image_data_url(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed.starts_with("data:")
        || trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
    {
        return trimmed.to_string();
    }

    let prefix_chars: String = trimmed
        .chars()
        .filter(|ch| ch.is_ascii() && !ch.is_ascii_whitespace())
        .take(128)
        .collect();
    let aligned_len = (prefix_chars.len() / 4) * 4;
    let mime = if aligned_len >= 4 {
        general_purpose::STANDARD
            .decode(&prefix_chars[..aligned_len])
            .ok()
            .and_then(|bytes| detect_image_mime_type(&bytes))
            .unwrap_or("image/png")
    } else {
        "image/png"
    };

    format!("data:{mime};base64,{trimmed}")
}

pub(super) async fn fetch_image_url(
    _client: &Client,
    url: &str,
    allow_private_or_reserved: bool,
) -> AppResult<(String, String)> {
    const MAX_REDIRECT_HOPS: usize = 3;
    let allow_local =
        allow_private_or_reserved || provider_local_urls_enabled(IMAGE_PROVIDER_LOCAL_URLS_ENV);
    let mut current_url = url.to_string();

    for hop in 0..=MAX_REDIRECT_HOPS {
        let (parsed, resolved) = validate_outbound_url_with_resolution(
            &current_url,
            allow_local,
            IMAGE_PROVIDER_LOCAL_URLS_ENV,
        )
        .await?;
        let pinned_client = build_pinned_http_client(
            &parsed,
            resolved.as_deref(),
            Duration::from_secs(120),
            "image_client_error",
        )?;
        let response = pinned_client
            .get(parsed.clone())
            .send()
            .await
            .map_err(|err| {
                AppError::new("image_network_error", sanitize_error(&err.to_string()))
            })?;
        if response.status().is_redirection() {
            if hop == MAX_REDIRECT_HOPS {
                return Err(AppError::new(
                    "image_network_error",
                    "Image URL exceeded maximum redirect hops",
                ));
            }
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|value| value.to_str().ok())
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .ok_or_else(|| {
                    AppError::new(
                        "image_network_error",
                        "Image URL redirect was missing Location header",
                    )
                })?;
            let next_url = parsed.join(location).map_err(|err| {
                AppError::invalid_input(format!(
                    "Image redirect URL is invalid: {}",
                    sanitize_error(&err.to_string())
                ))
            })?;
            current_url = next_url.to_string();
            continue;
        }
        let (bytes, content_type) = response_bytes(response, "image URL").await?;
        if detect_image_mime_type(&bytes).is_none() {
            return Err(AppError::new(
                "image_response_error",
                "Image URL did not return a supported image payload",
            ));
        }
        return normalized_image_bytes(&bytes, content_type.as_deref());
    }

    Err(AppError::new(
        "image_network_error",
        "Image URL exceeded maximum redirect hops",
    ))
}

pub(super) async fn parse_image_json(
    client: &Client,
    json: &Value,
    allow_private_or_reserved_downloads: bool,
) -> AppResult<Option<(String, String)>> {
    if let Some(b64) = json
        .pointer("/data/0/b64_json")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return Ok(Some(validated_base64_image(b64, "image/png")?));
    }

    if let Some(url) = json
        .pointer("/data/0/url")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if url.starts_with("data:image/") {
            let (mime, b64) = strip_data_url(url);
            return Ok(Some(validated_base64_image(
                b64,
                mime.unwrap_or("image/png"),
            )?));
        }
        return Ok(Some(
            fetch_image_url(client, url, allow_private_or_reserved_downloads).await?,
        ));
    }

    if let Some(found) = find_image_string(json) {
        if found.starts_with("data:image/") {
            let (mime, b64) = strip_data_url(&found);
            return Ok(Some(validated_base64_image(
                b64,
                mime.unwrap_or("image/png"),
            )?));
        }
        return Ok(Some(
            fetch_image_url(client, &found, allow_private_or_reserved_downloads).await?,
        ));
    }

    Ok(None)
}

fn find_image_string(value: &Value) -> Option<String> {
    match value {
        Value::String(s) => extract_image_candidate_from_str(s),
        Value::Array(items) => items.iter().find_map(find_image_string),
        Value::Object(map) => map.values().find_map(find_image_string),
        _ => None,
    }
}

fn extract_image_candidate_from_str(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.starts_with("data:image/") {
        return Some(trimmed.to_string());
    }

    if let Some(start) = raw.find("data:image/") {
        let rest = &raw[start..];
        let end = rest
            .find(|c: char| c.is_whitespace() || matches!(c, ')' | '"' | '\'' | '<'))
            .unwrap_or(rest.len());
        let candidate = &rest[..end];
        if !candidate.is_empty() {
            return Some(candidate.to_string());
        }
    }

    let mut search_from = 0;
    while search_from < raw.len() {
        let slice = &raw[search_from..];
        let next_http = slice.find("http://");
        let next_https = slice.find("https://");
        let rel_start = match (next_http, next_https) {
            (Some(a), Some(b)) => a.min(b),
            (Some(a), None) => a,
            (None, Some(b)) => b,
            (None, None) => break,
        };
        let rest = &slice[rel_start..];
        let end = rest
            .find(|c: char| c.is_whitespace() || matches!(c, ')' | '"' | '\'' | '<'))
            .unwrap_or(rest.len());
        let candidate = &rest[..end];
        let lower = candidate.to_ascii_lowercase();
        if lower.contains(".png")
            || lower.contains(".jpg")
            || lower.contains(".jpeg")
            || lower.contains(".webp")
            || lower.contains(".gif")
        {
            return Some(candidate.to_string());
        }
        search_from += rel_start + end.max(1);
    }

    None
}

pub(super) fn closest_aspect_ratio<'a>(
    width: u64,
    height: u64,
    candidates: &[(&'a str, f64)],
) -> &'a str {
    let target = width as f64 / height.max(1) as f64;
    candidates
        .iter()
        .min_by(|(_, a), (_, b)| {
            (a - target)
                .abs()
                .partial_cmp(&(b - target).abs())
                .unwrap_or(std::cmp::Ordering::Equal)
        })
        .map(|(label, _)| *label)
        .unwrap_or("1:1")
}

pub(super) fn image_provider_json_error(json: &Value) -> Option<String> {
    for ptr in ["/error/message", "/error", "/message", "/detail"] {
        if let Some(msg) = json
            .pointer(ptr)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return Some(msg.to_string());
        }
    }
    if let Some(errors) = json.get("errors").and_then(Value::as_array) {
        let parts: Vec<&str> = errors
            .iter()
            .filter_map(|item| {
                item.get("message")
                    .and_then(Value::as_str)
                    .or_else(|| item.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
            })
            .collect();
        if !parts.is_empty() {
            return Some(parts.join("; "));
        }
    }
    None
}
