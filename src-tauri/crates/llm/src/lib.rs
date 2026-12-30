use base64::{engine::general_purpose, Engine as _};
use chrono::{DateTime, SecondsFormat, Utc};
use futures_util::StreamExt;
use marinara_core::{AppError, AppResult};
use marinara_security::{
    is_allowed_provider_url, is_forbidden_provider_resolved_ip, is_loopback_provider_host,
    redact_sensitive_json, redact_sensitive_text,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    env, fs,
    io::Write,
    net::{IpAddr, SocketAddr},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
use uuid::Uuid;

mod provider_errors;
mod providers;

pub use provider_errors::{
    provider_empty_reply_message, provider_headers_timeout_message, provider_http_error_message,
    provider_stream_error_message, provider_transport_error_message,
    provider_unreadable_reply_message,
};

use providers::{
    anthropic::{complete_anthropic_rich, stream_anthropic},
    claude_subscription::{complete_claude_subscription_rich, stream_claude_subscription},
    cohere::{complete_cohere_rich, stream_cohere},
    google::{complete_google_rich, stream_google},
    openai::{complete_openai_compatible_rich, stream_openai_compatible, stream_openai_responses},
};
pub use providers::{
    claude_subscription::{
        check_claude_subscription_available, diagnose_claude_subscription_model,
        ClaudeSubscriptionCheck,
    },
    google::google_vertex_auth_headers_for_credential,
};

#[cfg(test)]
use providers::{anthropic::*, claude_subscription::*, google::*, openai::*, sse::*};
const OPENAI_CHATGPT_CODEX_BASE_URL: &str = "https://chatgpt.com/backend-api/codex";
const OPENAI_CHATGPT_REFRESH_URL: &str = "https://auth.openai.com/oauth/token";
const OPENAI_CHATGPT_CLIENT_ID: &str = "app_EMoamEEZ73f0CkXaXp7hrann";
const OPENAI_CHATGPT_TOKEN_REFRESH_INTERVAL_DAYS: i64 = 8;
const OPENAI_CHATGPT_EXPIRY_REFRESH_SKEW_SECONDS: i64 = 60;
const OPENAI_CHATGPT_DEFAULT_MODEL: &str = "gpt-5.4-mini";
const APP_VERSION: &str = "1.6.1";
const CLAUDE_SUBSCRIPTION_1M_SUFFIX: &str = "[1m]";
const CLAUDE_SUBSCRIPTION_1M_BETA: &str = "context-1m-2025-08-07";
const PROVIDER_LOCAL_URLS_ENABLED_FLAG: &str = "PROVIDER_LOCAL_URLS_ENABLED";
const PROVIDER_RESPONSE_MAX_BYTES: usize = 5 * 1024 * 1024;
const PROVIDER_RESPONSE_HEADERS_TIMEOUT_SECS: u64 = 5 * 60;
const PROVIDER_STREAM_IDLE_TIMEOUT_SECS: u64 = 2 * 60;
const PROVIDER_HTTP_CLIENT_CACHE_CAPACITY: usize = 32;
const PROVIDER_HTTP_CLIENT_CACHE_TTL: Duration = Duration::from_secs(5 * 60);
// ChatGPT reasoning models may emit no upstream bytes while hidden reasoning continues.
const OPENAI_CHATGPT_STREAM_IDLE_TIMEOUT_SECS: u64 = 10 * 60;
const GOOGLE_CLOUD_PLATFORM_SCOPE: &str = "https://www.googleapis.com/auth/cloud-platform";
const GOOGLE_OAUTH_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const GOOGLE_JWT_BEARER_GRANT_TYPE: &str = "urn:ietf:params:oauth:grant-type:jwt-bearer";
const GOOGLE_VERTEX_TOKEN_REFRESH_SKEW_SECONDS: i64 = 60;

#[derive(Debug, Clone)]
struct GoogleVertexCachedToken {
    access_token: String,
    expires_at: i64,
}

static GOOGLE_VERTEX_TOKEN_CACHE: OnceLock<Mutex<BTreeMap<String, GoogleVertexCachedToken>>> =
    OnceLock::new();

static PROVIDER_HTTP_CLIENT_CACHE: OnceLock<Mutex<ProviderHttpClientCache>> = OnceLock::new();

#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd)]
struct ProviderHttpClientCacheKey {
    host: Option<String>,
    resolved_addresses: Vec<SocketAddr>,
    read_timeout: Duration,
}

impl ProviderHttpClientCacheKey {
    fn new(
        host: Option<&str>,
        resolved_addresses: Option<&[SocketAddr]>,
        read_timeout: Duration,
    ) -> Self {
        let mut resolved_addresses = resolved_addresses.unwrap_or_default().to_vec();
        resolved_addresses.sort_unstable();
        resolved_addresses.dedup();
        Self {
            host: host.map(str::to_ascii_lowercase),
            resolved_addresses,
            read_timeout,
        }
    }
}

struct CachedProviderHttpClient {
    client: reqwest::Client,
    last_used: Instant,
}

#[derive(Default)]
struct ProviderHttpClientCache {
    clients: BTreeMap<ProviderHttpClientCacheKey, CachedProviderHttpClient>,
}

impl ProviderHttpClientCache {
    fn get_or_try_insert_with<F>(
        &mut self,
        key: ProviderHttpClientCacheKey,
        now: Instant,
        build: F,
    ) -> AppResult<reqwest::Client>
    where
        F: FnOnce() -> AppResult<reqwest::Client>,
    {
        self.clients.retain(|_, entry| {
            now.saturating_duration_since(entry.last_used) < PROVIDER_HTTP_CLIENT_CACHE_TTL
        });

        if let Some(entry) = self.clients.get_mut(&key) {
            entry.last_used = now;
            return Ok(entry.client.clone());
        }

        if self.clients.len() >= PROVIDER_HTTP_CLIENT_CACHE_CAPACITY {
            if let Some(oldest_key) = self
                .clients
                .iter()
                .min_by_key(|(_, entry)| entry.last_used)
                .map(|(key, _)| key.clone())
            {
                self.clients.remove(&oldest_key);
            }
        }

        let client = build()?;
        self.clients.insert(
            key,
            CachedProviderHttpClient {
                client: client.clone(),
                last_used: now,
            },
        );
        Ok(client)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum SseBlockStatus {
    Continue,
    /// Explicit provider finish reason received; satisfies stream completeness on
    /// clean EOF while continuing to read trailing metadata/usage chunks until
    /// `[DONE]` or EOF.
    Finished,
    Complete,
}

#[derive(Default)]
struct Utf8StreamDecoder {
    pending: Vec<u8>,
}

impl Utf8StreamDecoder {
    fn push_chunk(&mut self, chunk: &[u8], output: &mut String) {
        let mut bytes = Vec::with_capacity(self.pending.len() + chunk.len());
        bytes.append(&mut self.pending);
        bytes.extend_from_slice(chunk);
        let mut offset = 0;
        while offset < bytes.len() {
            match std::str::from_utf8(&bytes[offset..]) {
                Ok(valid) => {
                    output.push_str(valid);
                    return;
                }
                Err(error) => {
                    let valid_end = offset + error.valid_up_to();
                    if valid_end > offset {
                        let valid = std::str::from_utf8(&bytes[offset..valid_end])
                            .expect("valid UTF-8 prefix reported by decoder");
                        output.push_str(valid);
                    }
                    if let Some(error_len) = error.error_len() {
                        output.push('\u{FFFD}');
                        offset = valid_end + error_len;
                    } else {
                        self.pending.extend_from_slice(&bytes[valid_end..]);
                        return;
                    }
                }
            }
        }
    }

    fn finish(&mut self, output: &mut String) {
        if !self.pending.is_empty() {
            output.push_str(&String::from_utf8_lossy(&self.pending));
            self.pending.clear();
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct LlmMessage {
    pub role: String,
    pub content: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub images: Vec<String>,
    #[serde(default)]
    pub tool_call_id: Option<String>,
    #[serde(default)]
    pub tool_calls: Option<Value>,
    #[serde(
        rename = "providerMetadata",
        alias = "provider_metadata",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub provider_metadata: Option<Value>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct LlmConnection {
    pub provider: String,
    pub model: String,
    #[serde(rename = "apiKey", default)]
    pub api_key: String,
    #[serde(rename = "baseUrl", default)]
    pub base_url: String,
    #[serde(rename = "openrouterProvider", default)]
    pub openrouter_provider: Option<String>,
    #[serde(rename = "enableCaching", default)]
    pub enable_caching: bool,
    #[serde(rename = "cachingAtDepth", default)]
    pub caching_at_depth: Option<u64>,
    #[serde(rename = "maxTokensOverride", default)]
    pub max_tokens_override: Option<u64>,
    #[serde(rename = "claudeFastMode", default)]
    pub claude_fast_mode: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct LlmRequest {
    pub connection: LlmConnection,
    pub messages: Vec<LlmMessage>,
    #[serde(default)]
    pub parameters: Value,
    #[serde(default)]
    pub tools: Vec<Value>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct LlmCompletion {
    pub content: String,
    #[serde(rename = "toolCalls")]
    pub tool_calls: Vec<Value>,
    #[serde(
        rename = "finishReason",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub finish_reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<Value>,
    #[serde(
        rename = "providerMetadata",
        alias = "provider_metadata",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub provider_metadata: Option<Value>,
}

use providers::google_ai_plan::{complete_google_ai_plan_rich, stream_google_ai_plan};
pub use providers::google_ai_plan::{
    generate_google_ai_plan_dpop_key, google_ai_plan_exchange_code, google_ai_plan_models,
    google_ai_plan_oauth_client, google_ai_plan_random_b64url, google_ai_plan_refresh_token,
    google_ai_plan_revoke_token, google_ai_plan_sha256_b64url, GoogleAiPlanCredential,
    GoogleAiPlanDpopKey, GOOGLE_AI_PLAN_AUTH_URL, GOOGLE_AI_PLAN_MODELS, GOOGLE_AI_PLAN_NOTICE,
    GOOGLE_AI_PLAN_QUOTA_SCOPE,
};

pub async fn complete(request: LlmRequest) -> AppResult<String> {
    Ok(complete_rich(request).await?.content)
}

pub async fn complete_rich(request: LlmRequest) -> AppResult<LlmCompletion> {
    match request.connection.provider.as_str() {
        "anthropic" => complete_anthropic_rich(request).await,
        "google" | "google_vertex" => complete_google_rich(request).await,
        "google_ai_plan" => complete_google_ai_plan_rich(request).await,
        "claude_subscription" => complete_claude_subscription_rich(request).await,
        "cohere" if should_use_cohere_compatibility(&request) => {
            complete_openai_compatible_rich(request).await
        }
        "cohere" => complete_cohere_rich(request).await,
        _ => complete_openai_compatible_rich(request).await,
    }
}

pub async fn stream_events(
    request: LlmRequest,
    emit: impl FnMut(Value) -> AppResult<()> + Send,
) -> AppResult<()> {
    stream_events_reporting(request, false, emit).await
}

/// Like [`stream_events`], except that when the provider gives up on text it already streamed and
/// starts the reply over (Claude Code's own retry turns), it emits `{"type":"text_reset"}` and keeps
/// going instead of failing. The caller must drop the text it collected before each reset; the
/// tokens after the last one are the whole reply.
pub async fn stream_events_with_restarts(
    request: LlmRequest,
    emit: impl FnMut(Value) -> AppResult<()> + Send,
) -> AppResult<()> {
    stream_events_reporting(request, true, emit).await
}

async fn stream_events_reporting(
    request: LlmRequest,
    report_restarts: bool,
    mut emit: impl FnMut(Value) -> AppResult<()> + Send,
) -> AppResult<()> {
    emit(json!({ "type": "start" }))?;
    if should_use_openai_responses(&request) || request.connection.provider == "openai_chatgpt" {
        stream_openai_responses(request, &mut emit).await?;
    } else if request.connection.provider == "google"
        || request.connection.provider == "google_vertex"
    {
        stream_google(request, &mut emit).await?;
    } else if request.connection.provider == "google_ai_plan" {
        stream_google_ai_plan(request, &mut emit).await?;
    } else if request.connection.provider == "anthropic" {
        stream_anthropic(request, &mut emit).await?;
    } else if request.connection.provider == "cohere" && should_use_cohere_compatibility(&request) {
        stream_openai_compatible(request, &mut emit).await?;
    } else if request.connection.provider == "cohere" {
        stream_cohere(request, &mut emit).await?;
    } else if request.connection.provider == "claude_subscription" {
        stream_claude_subscription(request, report_restarts, &mut emit).await?;
    } else {
        stream_openai_compatible(request, &mut emit).await?;
    }
    emit(json!({ "type": "done" }))?;
    Ok(())
}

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

fn prompt_connection_diagnostics_enabled_values(
    log_preset: Option<&str>,
    explicit: Option<&str>,
) -> bool {
    is_prompt_connection_log_preset_value(log_preset) || explicit.is_some_and(enabled_env_flag)
}

fn prompt_connection_diagnostics_enabled() -> bool {
    let log_preset = normalize_env_value(env::var("LOG_PRESET").ok());
    let explicit = normalize_env_value(env::var("DE_KOI_PROMPT_CONNECTION_DIAGNOSTICS").ok())
        .or_else(|| normalize_env_value(env::var("MARINARA_PROMPT_CONNECTION_DIAGNOSTICS").ok()));
    prompt_connection_diagnostics_enabled_values(log_preset.as_deref(), explicit.as_deref())
}

fn redacted_endpoint(endpoint: &str) -> String {
    endpoint
        .split_once('?')
        .map(|(base, _)| format!("{base}?<redacted>"))
        .unwrap_or_else(|| endpoint.to_string())
}

fn compact_json(value: &Value) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| "<unserializable>".to_string())
}

fn log_prompt_connection_request(kind: &str, endpoint: &str, request: &LlmRequest, body: &Value) {
    if !prompt_connection_diagnostics_enabled() {
        return;
    }
    let messages = request_messages(request);
    eprintln!(
        "[prompt-connections] {kind} provider={} model={} endpoint={} messages={} tools={} parameters={}",
        request.connection.provider,
        request.connection.model,
        redacted_endpoint(endpoint),
        messages.len(),
        request.tools.len(),
        compact_json(&redact_sensitive_json(request.parameters.clone())),
    );
    for (index, message) in messages.iter().enumerate() {
        eprintln!(
            "[prompt-connections] message[{index}] role={} images={} chars={}\n{}",
            message.role,
            message.images.len(),
            message.content.chars().count(),
            message.content
        );
    }
    if !request.tools.is_empty() {
        eprintln!(
            "[prompt-connections] tools={}",
            compact_json(&redact_sensitive_json(json!(&request.tools)))
        );
    }
    eprintln!(
        "[prompt-connections] body={}",
        compact_json(&redact_sensitive_json(body.clone()))
    );
}

pub fn unavailable_payload(message: impl Into<String>) -> Value {
    json!({ "type": "error", "error": message.into() })
}

fn base_url(provider: &str, configured: &str) -> String {
    if provider == "openai_chatgpt" {
        return OPENAI_CHATGPT_CODEX_BASE_URL.to_string();
    }
    let configured = configured.trim().trim_end_matches('/');
    if !configured.is_empty() {
        if let Ok(mut parsed) = reqwest::Url::parse(configured) {
            if parsed.query().is_some() || parsed.fragment().is_some() {
                parsed.set_query(None);
                parsed.set_fragment(None);
                return parsed.to_string().trim_end_matches('/').to_string();
            }
        }
        return configured.to_string();
    }
    match provider {
        "anthropic" => "https://api.anthropic.com".to_string(),
        "google" => "https://generativelanguage.googleapis.com".to_string(),
        "google_vertex" => {
            "https://us-central1-aiplatform.googleapis.com/v1/projects/YOUR_PROJECT_ID/locations/us-central1"
                .to_string()
        }
        "mistral" => "https://api.mistral.ai/v1".to_string(),
        "cohere" => "https://api.cohere.ai/compatibility/v1".to_string(),
        "openrouter" => "https://openrouter.ai/api/v1".to_string(),
        "nanogpt" => "https://nano-gpt.com/api/v1".to_string(),
        "xai" => "https://api.x.ai/v1".to_string(),
        _ => "https://api.openai.com/v1".to_string(),
    }
}

fn cohere_base_url(configured: &str) -> String {
    let base = base_url("cohere", configured);
    if base.ends_with("/v1") && base.contains("api.cohere.") {
        return format!("{}/v2", base.trim_end_matches("/v1"));
    }
    base
}

fn should_use_cohere_compatibility(request: &LlmRequest) -> bool {
    base_url("cohere", &request.connection.base_url).ends_with("/compatibility/v1")
}

fn openai_compatible_chat_endpoint(request: &LlmRequest) -> String {
    let base = base_url(&request.connection.provider, &request.connection.base_url);
    format!("{base}/chat/completions")
}

fn cohere_chat_endpoint(configured: &str) -> String {
    let base = cohere_base_url(configured)
        .trim_end_matches('/')
        .to_string();
    if base.ends_with("/v2/chat") {
        base
    } else if base.ends_with("/v2") {
        format!("{base}/chat")
    } else {
        format!("{base}/v2/chat")
    }
}

fn temperature(parameters: &Value) -> Option<f64> {
    parameters.get("temperature").and_then(Value::as_f64)
}

fn param_f64(parameters: &Value, keys: &[&str]) -> Option<f64> {
    keys.iter()
        .find_map(|key| parameters.get(*key).and_then(Value::as_f64))
}

fn param_i64(parameters: &Value, keys: &[&str]) -> Option<i64> {
    keys.iter()
        .find_map(|key| parameters.get(*key).and_then(Value::as_i64))
}

fn param_string(parameters: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|key| {
        parameters
            .get(*key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string)
    })
}

fn param_boolish(parameters: &Value, keys: &[&str], fallback: bool) -> Option<bool> {
    keys.iter().find_map(|key| {
        let value = parameters.get(*key)?;
        match value {
            Value::Bool(value) => Some(*value),
            Value::Number(value) => value.as_i64().map(|value| value != 0),
            Value::String(value) => {
                let normalized = value.trim().to_ascii_lowercase();
                match normalized.as_str() {
                    "" => Some(fallback),
                    "false" | "0" | "no" | "off" => Some(false),
                    "true" | "1" | "yes" | "on" => Some(true),
                    _ => Some(fallback),
                }
            }
            _ => Some(fallback),
        }
    })
}

fn param_i64_array(parameters: &Value, keys: &[&str]) -> Option<Vec<i64>> {
    keys.iter().find_map(|key| {
        let values = parameters.get(*key)?.as_array()?;
        values.iter().map(Value::as_i64).collect()
    })
}

fn stop_sequences(parameters: &Value) -> Option<Vec<String>> {
    let value = parameters
        .get("stop")
        .or_else(|| parameters.get("stopSequences"))
        .or_else(|| parameters.get("stop_sequences"))?;
    if let Some(stop) = value
        .as_str()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        return Some(vec![stop.to_string()]);
    }
    let stops = value
        .as_array()?
        .iter()
        .filter_map(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .collect::<Vec<_>>();
    (!stops.is_empty()).then_some(stops)
}

fn data_url_image(value: &str) -> Option<(&str, &str)> {
    let (meta, data) = value.split_once(',')?;
    let mime = meta.strip_prefix("data:")?.split(';').next()?;
    if !meta.to_ascii_lowercase().contains(";base64")
        || !mime.starts_with("image/")
        || data.is_empty()
    {
        return None;
    }
    Some((mime, data))
}

fn max_tokens(parameters: &Value, fallback: u64) -> u64 {
    parameters
        .get("maxTokens")
        .or_else(|| parameters.get("max_tokens"))
        .and_then(Value::as_u64)
        .unwrap_or(fallback)
}

/// OpenRouter's free models nearly all think before answering whatever reasoning setting is sent (a reasoning token
/// cap is ignored and most refuse to switch thinking off), and the thinking counts against `max_tokens`. On
/// `openrouter/free` a two-line roleplay prompt used 120-850 thinking tokens, so a 900-token background job came back
/// with thinking and no answer, and a 4096-token reply sometimes stopped at the limit before any text. Free models
/// cost nothing, so they get room to think on top of the reply budget, as Anthropic thinking budgets do.
const FREE_MODEL_THINKING_HEADROOM_TOKENS: u64 = 4096;

fn is_openrouter_free_model(request: &LlmRequest) -> bool {
    let model = request.connection.model.trim();
    request.connection.provider == "openrouter"
        && (model == "openrouter/free" || model.ends_with(":free"))
}

fn request_max_tokens(request: &LlmRequest, fallback: u64) -> u64 {
    let mut value = max_tokens(&request.parameters, fallback);
    if is_openrouter_free_model(request) {
        value = value.saturating_add(FREE_MODEL_THINKING_HEADROOM_TOKENS);
    }
    // A Max Output cap set on the connection still wins.
    request
        .connection
        .max_tokens_override
        .filter(|cap| *cap > 0)
        .map(|cap| value.min(cap))
        .unwrap_or(value)
}

fn provider_local_urls_enabled() -> bool {
    std::env::var(PROVIDER_LOCAL_URLS_ENABLED_FLAG).is_ok_and(|value| {
        matches!(
            value.trim().to_ascii_lowercase().as_str(),
            "1" | "true" | "yes" | "on"
        )
    })
}

async fn provider_http_client_for_url(url: &str) -> AppResult<reqwest::Client> {
    provider_http_client_for_url_with_read_timeout(
        url,
        Duration::from_secs(PROVIDER_STREAM_IDLE_TIMEOUT_SECS),
    )
    .await
}

async fn provider_http_client_for_url_with_read_timeout(
    url: &str,
    read_timeout: Duration,
) -> AppResult<reqwest::Client> {
    let parsed = reqwest::Url::parse(url).map_err(|error| {
        AppError::invalid_input(format!(
            "Outbound URL is invalid: {}",
            redact_sensitive_text(&error.to_string())
        ))
    })?;
    let allow_private_or_reserved = provider_local_urls_enabled();
    if !is_allowed_provider_url(parsed.as_str(), allow_private_or_reserved) {
        return Err(provider_url_not_allowed_error(url));
    }
    let resolved = validate_provider_url_resolution(&parsed, allow_private_or_reserved).await?;
    provider_http_client(parsed.host_str(), resolved.as_deref(), read_timeout)
}

async fn validate_provider_url_resolution(
    url: &reqwest::Url,
    allow_private_or_reserved: bool,
) -> AppResult<Option<Vec<SocketAddr>>> {
    if allow_private_or_reserved {
        return Ok(None);
    }
    let Some(host) = url.host_str() else {
        return Err(provider_url_not_allowed_error(url.as_str()));
    };
    if is_loopback_provider_host(host) {
        return Ok(None);
    }
    if let Some(address) = provider_host_ip(host) {
        if is_forbidden_provider_resolved_ip(address, allow_private_or_reserved) {
            return Err(provider_url_not_allowed_error(url.as_str()));
        }
        return Ok(None);
    }
    let port = url.port_or_known_default().unwrap_or(443);
    let addresses = tokio::net::lookup_host((host, port))
        .await
        .map_err(|error| {
            AppError::invalid_input(format!(
                "Outbound URL host '{}' did not resolve: {}",
                redact_sensitive_text(host),
                redact_sensitive_text(&error.to_string())
            ))
        })?
        .collect::<Vec<_>>();
    validate_provider_resolved_addresses(url, allow_private_or_reserved, addresses)
}

fn validate_provider_resolved_addresses(
    url: &reqwest::Url,
    allow_private_or_reserved: bool,
    addresses: Vec<SocketAddr>,
) -> AppResult<Option<Vec<SocketAddr>>> {
    if addresses.is_empty() {
        Err(AppError::invalid_input(format!(
            "Outbound URL host '{}' did not resolve",
            redact_sensitive_text(url.host_str().unwrap_or("<missing>"))
        )))
    } else if addresses
        .iter()
        .any(|address| is_forbidden_provider_resolved_ip(address.ip(), allow_private_or_reserved))
    {
        Err(provider_url_not_allowed_error(url.as_str()))
    } else {
        Ok(Some(addresses))
    }
}

fn provider_host_ip(host: &str) -> Option<IpAddr> {
    let unbracketed = host
        .strip_prefix('[')
        .and_then(|value| value.strip_suffix(']'))
        .unwrap_or(host);
    unbracketed.parse::<IpAddr>().ok()
}

fn provider_url_not_allowed_error(url: &str) -> AppError {
    AppError::invalid_input(format!(
        "Outbound URL points to a private, LAN, metadata, or reserved target: {}. Set {PROVIDER_LOCAL_URLS_ENABLED_FLAG}=true only if you trust that provider target.",
        redact_sensitive_text(url)
    ))
}

fn provider_http_client(
    host: Option<&str>,
    resolved_addresses: Option<&[SocketAddr]>,
    read_timeout: Duration,
) -> AppResult<reqwest::Client> {
    let key = ProviderHttpClientCacheKey::new(host, resolved_addresses, read_timeout);
    let mut cache = PROVIDER_HTTP_CLIENT_CACHE
        .get_or_init(|| Mutex::new(ProviderHttpClientCache::default()))
        .lock()
        .map_err(|_| AppError::new("llm_client_error", "Provider HTTP client cache unavailable"))?;
    cache.get_or_try_insert_with(key, Instant::now(), || {
        build_provider_http_client(host, resolved_addresses, read_timeout)
    })
}

fn build_provider_http_client(
    host: Option<&str>,
    resolved_addresses: Option<&[SocketAddr]>,
    read_timeout: Duration,
) -> AppResult<reqwest::Client> {
    let mut builder = reqwest::Client::builder()
        .connect_timeout(provider_response_headers_timeout())
        .read_timeout(read_timeout)
        .redirect(reqwest::redirect::Policy::none());
    if let (Some(host), Some(addresses)) = (host, resolved_addresses) {
        builder = builder.resolve_to_addrs(host, addresses);
    }
    builder
        .build()
        .map_err(|error| AppError::new("llm_client_error", error.to_string()))
}

fn provider_response_headers_timeout() -> Duration {
    Duration::from_secs(PROVIDER_RESPONSE_HEADERS_TIMEOUT_SECS)
}

fn provider_non_stream_read_timeout() -> Duration {
    provider_response_headers_timeout()
}

fn provider_stream_idle_timeout(provider: &str) -> Duration {
    let seconds = if provider == "openai_chatgpt" {
        OPENAI_CHATGPT_STREAM_IDLE_TIMEOUT_SECS
    } else {
        PROVIDER_STREAM_IDLE_TIMEOUT_SECS
    };
    Duration::from_secs(seconds)
}

async fn next_stream_chunk<S, T>(stream: &mut S, idle_timeout: Duration) -> AppResult<Option<T>>
where
    S: futures_util::Stream<Item = reqwest::Result<T>> + Unpin,
{
    match tokio::time::timeout(idle_timeout, stream.next()).await {
        Ok(Some(Ok(chunk))) => Ok(Some(chunk)),
        Ok(Some(Err(error))) => Err(AppError::new(
            "llm_stream_error",
            provider_transport_error_message(&error),
        )),
        Ok(None) => Ok(None),
        Err(_) => Err(AppError::new(
            "llm_stream_error",
            format!(
                "LLM provider stopped sending data for {} minutes. Retry the request.",
                (idle_timeout.as_secs() / 60).max(1)
            ),
        )),
    }
}

async fn send_provider_request(request: reqwest::RequestBuilder) -> AppResult<reqwest::Response> {
    send_provider_request_with_error_code(request, "llm_network_error").await
}

async fn send_provider_request_with_error_code(
    request: reqwest::RequestBuilder,
    error_code: &str,
) -> AppResult<reqwest::Response> {
    send_provider_request_with_timeout(request, error_code, provider_response_headers_timeout())
        .await
}

async fn send_provider_request_with_timeout(
    request: reqwest::RequestBuilder,
    error_code: &str,
    timeout: Duration,
) -> AppResult<reqwest::Response> {
    match tokio::time::timeout(timeout, request.send()).await {
        Ok(Ok(response)) => Ok(response),
        Ok(Err(error)) => Err(AppError::new(
            error_code,
            provider_transport_error_message(&error),
        )),
        Err(_) => Err(AppError::new(
            error_code,
            provider_headers_timeout_message(timeout),
        )),
    }
}

fn should_use_openai_responses(request: &LlmRequest) -> bool {
    if request.connection.provider == "openai_chatgpt" {
        return true;
    }
    if request.connection.provider != "openai" {
        return false;
    }
    let model = request.connection.model.to_ascii_lowercase();
    model.starts_with("gpt-5")
        || model.starts_with("o1")
        || model.starts_with("o3")
        || model.starts_with("o4")
        || model.contains("computer-use")
        || model.contains("codex")
}

pub fn normalize_openai_chatgpt_model(model: &str) -> String {
    let trimmed = model.trim();
    let normalized = trimmed.to_ascii_lowercase();
    if normalized == "chat-latest" || normalized.ends_with("-chat-latest") {
        OPENAI_CHATGPT_DEFAULT_MODEL.to_string()
    } else {
        trimmed.to_string()
    }
}

fn openai_model_id(model: &str) -> String {
    model
        .to_ascii_lowercase()
        .rsplit('/')
        .next()
        .unwrap_or("")
        .to_string()
}

fn gpt5_minor_version(model: &str) -> Option<u32> {
    let model = openai_model_id(model);
    let tail = model.strip_prefix("gpt-5.")?;
    let digits = tail
        .chars()
        .take_while(|ch| ch.is_ascii_digit())
        .collect::<String>();
    if digits.is_empty() {
        return None;
    }
    digits.parse::<u32>().ok()
}

fn is_openai_legacy_gpt5_pro_model(model: &str) -> bool {
    let model = openai_model_id(model);
    model == "gpt-5-pro" || model.starts_with("gpt-5-pro-")
}

fn is_openai_versioned_gpt5_pro_model(model: &str) -> bool {
    let model = openai_model_id(model);
    let Some(tail) = model.strip_prefix("gpt-5.") else {
        return false;
    };
    let digit_count = tail.chars().take_while(|ch| ch.is_ascii_digit()).count();
    if digit_count == 0 {
        return false;
    }
    let rest = &tail[digit_count..];
    rest == "-pro" || rest.starts_with("-pro-")
}

fn supports_openai_none_reasoning_model(model: &str) -> bool {
    let model_id = openai_model_id(model);
    if model_id.contains("codex")
        || is_openai_legacy_gpt5_pro_model(&model_id)
        || is_openai_versioned_gpt5_pro_model(&model_id)
    {
        return false;
    }
    gpt5_minor_version(model)
        .map(|minor| minor >= 1)
        .unwrap_or(false)
}

fn supports_openai_minimal_reasoning_model(model: &str) -> bool {
    let model = openai_model_id(model);
    !model.contains("codex")
        && !is_openai_legacy_gpt5_pro_model(&model)
        && !is_openai_versioned_gpt5_pro_model(&model)
        && (model == "gpt-5" || model.starts_with("gpt-5-"))
}

fn supports_openai_xhigh_reasoning_model(model: &str) -> bool {
    let model = openai_model_id(model);
    if model == "gpt-5-pro" || model.starts_with("gpt-5-pro-") {
        return false;
    }
    if model == "gpt-5.1-codex-max" || model.starts_with("gpt-5.1-codex-max-") {
        return true;
    }
    gpt5_minor_version(&model)
        .map(|minor| minor >= 2)
        .unwrap_or(false)
}

fn openai_reasoning_effort(request: &LlmRequest) -> Option<String> {
    let effort = param_string(
        &request.parameters,
        &["reasoningEffort", "reasoning_effort"],
    )?
    .to_ascii_lowercase();
    if is_openai_legacy_gpt5_pro_model(&request.connection.model) {
        return Some("high".to_string());
    }
    if is_openai_versioned_gpt5_pro_model(&request.connection.model) {
        return Some(
            match effort.as_str() {
                "maximum" | "xhigh" => "xhigh",
                "high" => "high",
                _ => "medium",
            }
            .to_string(),
        );
    }
    match effort.as_str() {
        "none" if supports_openai_none_reasoning_model(&request.connection.model) => {
            Some("none".to_string())
        }
        "minimal" if supports_openai_minimal_reasoning_model(&request.connection.model) => {
            Some("minimal".to_string())
        }
        "low" | "medium" | "high" => Some(effort),
        "maximum" | "xhigh" if supports_openai_xhigh_reasoning_model(&request.connection.model) => {
            Some("xhigh".to_string())
        }
        "maximum" | "xhigh" => Some("high".to_string()),
        _ => None,
    }
}

/// Whether an OpenAI Responses request reasons. GPT-5.1 and later default to no reasoning; GPT-5, the
/// o-series, Codex and the Pro models always reason. While a model reasons OpenAI rejects `temperature`,
/// `top_p` and `top_logprobs`.
fn openai_responses_reasoning_active(request: &LlmRequest) -> bool {
    match openai_reasoning_effort(request).as_deref() {
        Some("none") => false,
        Some(_) => true,
        None => openai_model_reasons_by_default(&request.connection.model),
    }
}

fn openai_model_reasons_by_default(model: &str) -> bool {
    if supports_openai_none_reasoning_model(model) {
        return false;
    }
    let id = openai_model_id(model);
    id.starts_with("gpt-5")
        || id.starts_with("o1")
        || id.starts_with("o3")
        || id.starts_with("o4")
        || id.contains("codex")
}

fn supports_mistral_adjustable_reasoning(model: &str) -> bool {
    let model = model.to_ascii_lowercase();
    matches!(
        model.as_str(),
        "mistral-small-latest" | "mistral-small-2603" | "mistral-medium-3-5"
    )
}

fn mistral_reasoning_effort(request: &LlmRequest) -> Option<&'static str> {
    if !supports_mistral_adjustable_reasoning(&request.connection.model) {
        return None;
    }
    if let Some(effort) = param_string(
        &request.parameters,
        &["reasoningEffort", "reasoning_effort"],
    )
    .map(|value| value.to_ascii_lowercase())
    {
        return match effort.as_str() {
            "none" | "minimal" | "low" => Some("none"),
            "high" | "maximum" | "xhigh" => Some("high"),
            _ => None,
        };
    }
    param_boolish(
        &request.parameters,
        &["showThoughts", "show_thoughts"],
        false,
    )
    .map(|show| if show { "high" } else { "none" })
}

fn supports_cohere_thinking(model: &str) -> bool {
    let model = model.to_ascii_lowercase();
    model.contains("command-a-reasoning") || model.contains("command-a-plus")
}

fn cohere_thinking_config(request: &LlmRequest) -> Option<Value> {
    if let Some(thinking) = request
        .parameters
        .get("thinking")
        .filter(|value| value.as_object().is_some_and(|object| !object.is_empty()))
    {
        return Some(thinking.clone());
    }
    if !supports_cohere_thinking(&request.connection.model) {
        return None;
    }

    let effort = param_string(
        &request.parameters,
        &["reasoningEffort", "reasoning_effort"],
    )
    .map(|value| value.to_ascii_lowercase());
    if matches!(effort.as_deref(), Some("none" | "minimal" | "low")) {
        return Some(json!({ "type": "disabled" }));
    }

    let budget = param_i64(&request.parameters, &["thinkingBudget", "thinking_budget"])
        .filter(|value| *value > 0);
    let show_thoughts = param_boolish(
        &request.parameters,
        &["showThoughts", "show_thoughts"],
        true,
    );
    if let Some(budget) = budget {
        let mut thinking = json!({ "token_budget": budget });
        if show_thoughts.unwrap_or(true)
            || matches!(
                effort.as_deref(),
                Some("medium" | "high" | "maximum" | "xhigh")
            )
        {
            thinking["type"] = json!("enabled");
        }
        return Some(thinking);
    }
    if let Some(show) = show_thoughts {
        return Some(json!({ "type": if show { "enabled" } else { "disabled" } }));
    }
    if matches!(
        effort.as_deref(),
        Some("medium" | "high" | "maximum" | "xhigh")
    ) {
        return Some(json!({ "type": "enabled" }));
    }
    None
}

fn model_contains(request: &LlmRequest, needle: &str) -> bool {
    request
        .connection
        .model
        .to_ascii_lowercase()
        .contains(needle)
}

fn claude_version_parts(model: &str, family: &str) -> Option<(u32, u32)> {
    let normalized = model.to_ascii_lowercase();
    let marker = format!("claude-{family}-");
    let start = normalized.find(&marker)? + marker.len();
    let tail = &normalized[start..];
    let parts = tail
        .split(|ch: char| !ch.is_ascii_digit())
        .filter(|part| !part.is_empty())
        .filter_map(|part| part.parse::<u32>().ok())
        .take(2)
        .collect::<Vec<_>>();
    let major = *parts.first()?;
    let minor = parts
        .get(1)
        .copied()
        .filter(|value| *value <= 99)
        .unwrap_or(0);
    Some((major, minor))
}

fn claude_version_at_least(model: &str, family: &str, major: u32, minor: u32) -> bool {
    let Some((model_major, model_minor)) = claude_version_parts(model, family) else {
        return false;
    };
    model_major > major || (model_major == major && model_minor >= minor)
}

fn is_claude_opus_adaptive_only_model(model: &str) -> bool {
    claude_version_at_least(model, "opus", 4, 7)
}

fn is_claude_fable_5_model(model: &str) -> bool {
    model.to_ascii_lowercase().contains("claude-fable-5")
}

fn is_claude_mythos_5_model(model: &str) -> bool {
    model.to_ascii_lowercase().contains("claude-mythos-5")
}

fn is_claude_adaptive_only_model(model: &str) -> bool {
    is_claude_opus_adaptive_only_model(model)
        || is_claude_fable_5_model(model)
        || is_claude_mythos_5_model(model)
}

fn is_anthropic_sampling_restricted_model(model: &str) -> bool {
    is_claude_adaptive_only_model(model)
        || claude_version_at_least(model, "sonnet", 4, 6)
        || claude_version_at_least(model, "haiku", 4, 5)
}

fn supports_anthropic_adaptive_thinking(model: &str) -> bool {
    is_claude_fable_5_model(model)
        || is_claude_mythos_5_model(model)
        || claude_version_at_least(model, "opus", 4, 6)
        || claude_version_at_least(model, "sonnet", 4, 6)
}

fn should_send_openai_sampling_parameters(request: &LlmRequest) -> bool {
    !is_anthropic_sampling_restricted_model(&request.connection.model)
}

fn is_nanogpt_glm_model(model: &str) -> bool {
    model
        .to_ascii_lowercase()
        .split(['/', ':', ' ', '\t'])
        .map(|segment| segment.trim_start_matches('~'))
        .any(|segment| {
            segment == "glm"
                || segment
                    .strip_prefix("glm-")
                    .is_some_and(starts_with_ascii_digit)
                || segment
                    .strip_prefix("glm_")
                    .is_some_and(starts_with_ascii_digit)
        })
}

fn starts_with_ascii_digit(value: &str) -> bool {
    value
        .as_bytes()
        .first()
        .is_some_and(|byte| byte.is_ascii_digit())
}

fn should_send_temperature(request: &LlmRequest) -> bool {
    should_send_openai_sampling_parameters(request)
}

fn is_sampling_parameter_key(key: &str) -> bool {
    matches!(
        key,
        "temperature"
            | "top_p"
            | "topP"
            | "top_k"
            | "topK"
            | "frequency_penalty"
            | "frequencyPenalty"
            | "presence_penalty"
            | "presencePenalty"
    )
}

fn is_stop_parameter_key(key: &str) -> bool {
    matches!(key, "stop" | "stopSequences" | "stop_sequences")
}

fn is_reserved_custom_parameter_key(key: &str) -> bool {
    matches!(
        key,
        "model" | "messages" | "input" | "contents" | "systemInstruction" | "stream" | "tools"
    )
}

const OPENAI_RESPONSES_UNSUPPORTED_CUSTOM_PARAMETER_KEYS: &[&str] = &[
    "top_k",
    "topK",
    "frequency_penalty",
    "frequencyPenalty",
    "presence_penalty",
    "presencePenalty",
    "stop",
    "stopSequences",
    "stop_sequences",
];

const OPENAI_RESPONSES_REASONING_UNSUPPORTED_CUSTOM_PARAMETER_KEYS: &[&str] = &[
    "top_k",
    "topK",
    "frequency_penalty",
    "frequencyPenalty",
    "presence_penalty",
    "presencePenalty",
    "stop",
    "stopSequences",
    "stop_sequences",
    "top_logprobs",
    "topLogprobs",
];

fn is_mistral_unsupported_custom_parameter_key(key: &str) -> bool {
    matches!(
        key,
        "seed"
            | "top_k"
            | "topK"
            | "safePrompt"
            | "randomSeed"
            | "promptCacheKey"
            | "promptMode"
            | "parallelToolCalls"
            | "reasoningEffort"
            | "responseFormat"
            | "service_tier"
            | "serviceTier"
    )
}

fn is_cohere_unsupported_body_parameter_key(key: &str) -> bool {
    matches!(
        key,
        "maxTokens"
            | "maxOutputTokens"
            | "max_output_tokens"
            | "topP"
            | "top_p"
            | "topK"
            | "top_k"
            | "stop"
            | "stopSequences"
            | "frequencyPenalty"
            | "presencePenalty"
            | "responseFormat"
            | "safetyMode"
            | "toolChoice"
            | "strictTools"
            | "reasoningEffort"
            | "reasoning_effort"
            | "showThoughts"
            | "show_thoughts"
            | "thinkingBudget"
            | "thinking_budget"
            | "random_seed"
            | "randomSeed"
            | "safe_prompt"
            | "safePrompt"
            | "prompt_cache_key"
            | "promptCacheKey"
            | "prompt_mode"
            | "promptMode"
            | "parallel_tool_calls"
            | "parallelToolCalls"
            | "service_tier"
            | "serviceTier"
            | "prediction"
    )
}

fn scrub_cohere_parameter_body(body: &mut Value, has_tools: bool) {
    let Some(body) = body.as_object_mut() else {
        return;
    };
    body.retain(|key, _| !is_cohere_unsupported_body_parameter_key(key));
    if has_tools {
        body.remove("response_format");
        body.remove("safety_mode");
    } else {
        body.remove("tool_choice");
        body.remove("strict_tools");
    }
}

fn xai_model_id(model: &str) -> String {
    model.trim().trim_start_matches("xai/").to_ascii_lowercase()
}

fn is_xai_grok_43_model(model: &str) -> bool {
    let id = xai_model_id(model);
    id == "latest" || id == "grok-4.3" || id.starts_with("grok-4.3-")
}

fn is_xai_multi_agent_model(model: &str) -> bool {
    xai_model_id(model).starts_with("grok-4.20-multi-agent")
}

fn is_xai_automatic_reasoning_model(model: &str) -> bool {
    let id = xai_model_id(model);
    if is_xai_grok_43_model(model) || is_xai_multi_agent_model(model) {
        return true;
    }
    if id.starts_with("grok-build") {
        return false;
    }
    id.starts_with("grok-4") && !id.contains("image")
}

fn xai_reasoning_effort(request: &LlmRequest) -> Option<&'static str> {
    if !is_xai_grok_43_model(&request.connection.model) {
        return None;
    }
    let effort = param_string(
        &request.parameters,
        &["reasoningEffort", "reasoning_effort"],
    )?
    .to_ascii_lowercase();
    match effort.as_str() {
        "none" => Some("none"),
        "minimal" => Some("low"),
        "low" => Some("low"),
        "medium" => Some("medium"),
        "high" | "maximum" | "xhigh" => Some("high"),
        _ => None,
    }
}

fn xai_reasoning_config(request: &LlmRequest) -> Option<Value> {
    if !is_xai_multi_agent_model(&request.connection.model) {
        return None;
    }
    if let Some(reasoning) = request
        .parameters
        .get("reasoning")
        .filter(|value| value.as_object().is_some())
    {
        return Some(reasoning.clone());
    }
    let effort = param_string(
        &request.parameters,
        &["reasoningEffort", "reasoning_effort"],
    )?
    .to_ascii_lowercase();
    match effort.as_str() {
        "low" | "minimal" => Some(json!({ "effort": "low" })),
        "medium" => Some(json!({ "effort": "medium" })),
        "high" => Some(json!({ "effort": "high" })),
        "xhigh" | "maximum" => Some(json!({ "effort": "xhigh" })),
        _ => None,
    }
}

fn xai_reasoning_active(request: &LlmRequest) -> bool {
    match xai_reasoning_effort(request) {
        Some("none") => false,
        Some(_) => true,
        None => is_xai_automatic_reasoning_model(&request.connection.model),
    }
}

fn is_xai_grok_420_or_newer_model(model: &str) -> bool {
    let id = xai_model_id(model);
    id.starts_with("grok-4.20") || id.starts_with("grok-4.3")
}

fn is_xai_unsupported_custom_parameter_key(key: &str, model: &str, reasoning_active: bool) -> bool {
    if matches!(
        key,
        "top_k"
            | "topK"
            | "reasoningEffort"
            | "reasoning_effort"
            | "serviceTier"
            | "service_tier"
            | "parallelToolCalls"
            | "parallel_tool_calls"
    ) {
        return true;
    }
    if reasoning_active
        && matches!(
            key,
            "frequencyPenalty"
                | "frequency_penalty"
                | "presencePenalty"
                | "presence_penalty"
                | "stop"
                | "stopSequences"
                | "stop_sequences"
        )
    {
        return true;
    }
    is_xai_grok_420_or_newer_model(model)
        && matches!(key, "logprobs" | "topLogprobs" | "top_logprobs")
}

fn apply_xai_custom_parameters_to_object(
    body: &mut Value,
    parameters: &Value,
    strip_sampling: bool,
    strip_stop: bool,
    model: &str,
    reasoning_active: bool,
) {
    let Some(entries) = parameters
        .get("customParameters")
        .or_else(|| parameters.get("custom_params"))
        .and_then(Value::as_object)
    else {
        return;
    };
    let Some(body) = body.as_object_mut() else {
        return;
    };
    for (key, value) in entries {
        if !should_apply_custom_parameter(key, strip_sampling, strip_stop, &[])
            || is_xai_unsupported_custom_parameter_key(key, model, reasoning_active)
        {
            continue;
        }
        if !body.contains_key(key) {
            body.insert(key.clone(), value.clone());
        }
    }
}

fn is_openai_service_tier(value: &str) -> bool {
    matches!(value, "auto" | "default" | "flex" | "scale" | "priority")
}

fn is_openrouter_service_tier(value: &str) -> bool {
    matches!(value, "flex" | "priority")
}

fn is_xai_service_tier(value: &str) -> bool {
    matches!(value, "default" | "priority")
}

fn is_anthropic_service_tier(value: &str) -> bool {
    matches!(value, "auto" | "standard_only")
}

fn is_cohere_safety_mode(value: &str) -> bool {
    matches!(value, "CONTEXTUAL" | "STRICT" | "OFF")
}

fn cohere_tool_choice(value: &str) -> Option<&'static str> {
    match value.trim().to_ascii_lowercase().as_str() {
        "required" | "any" => Some("REQUIRED"),
        "none" => Some("NONE"),
        _ => None,
    }
}

fn should_apply_custom_parameter(
    key: &str,
    strip_sampling: bool,
    strip_stop: bool,
    skip_keys: &[&str],
) -> bool {
    !(skip_keys.contains(&key)
        || is_reserved_custom_parameter_key(key)
        || strip_sampling && is_sampling_parameter_key(key)
        || strip_stop && is_stop_parameter_key(key))
}

fn apply_custom_parameters_to_object(
    body: &mut Value,
    parameters: &Value,
    strip_sampling: bool,
    strip_stop: bool,
    skip_keys: &[&str],
) {
    let Some(entries) = parameters
        .get("customParameters")
        .or_else(|| parameters.get("custom_params"))
        .and_then(Value::as_object)
    else {
        return;
    };
    let Some(body) = body.as_object_mut() else {
        return;
    };
    for (key, value) in entries {
        if !should_apply_custom_parameter(key, strip_sampling, strip_stop, skip_keys) {
            continue;
        }
        if !body.contains_key(key) {
            body.insert(key.clone(), value.clone());
        }
    }
}

fn gemini_model_suffix(model: &str) -> Option<&str> {
    let trimmed = model.trim();
    let tail = trimmed.rsplit('/').next().unwrap_or(trimmed);
    let tail = tail
        .strip_prefix('[')
        .and_then(|rest| rest.split_once(']').map(|(_, after)| after))
        .unwrap_or(tail);
    let bytes = tail.as_bytes();
    if bytes.len() >= "gemini-".len() && bytes[.."gemini-".len()].eq_ignore_ascii_case(b"gemini-") {
        Some(&tail["gemini-".len()..])
    } else {
        None
    }
}

fn is_gemini_model(model: &str) -> bool {
    gemini_model_suffix(model).is_some()
}

fn is_gemini_3_model(model: &str) -> bool {
    let Some(suffix) = gemini_model_suffix(model) else {
        return false;
    };
    let lower = suffix.to_ascii_lowercase();
    if lower.starts_with('3') || lower.starts_with('4') {
        return true;
    }
    ["helium", "neon", "hydrogen", "argon"]
        .into_iter()
        .any(|codename| {
            lower.strip_prefix(codename).is_some_and(|rest| {
                rest.is_empty() || matches!(rest.as_bytes()[0], b'-' | b'_' | b'.' | b':')
            })
        })
}

fn is_gemini_3_pro_model(model: &str) -> bool {
    is_gemini_3_model(model) && model.to_ascii_lowercase().contains("-pro")
}

fn is_gemini_25_model(model: &str) -> bool {
    let normalized = model.to_ascii_lowercase();
    normalized.starts_with("gemini-2.5")
        || normalized.starts_with("google/gemini-2.5")
        || normalized.contains("/gemini-2.5")
}

fn is_gemini_25_pro_model(model: &str) -> bool {
    is_gemini_25_model(model) && model.to_ascii_lowercase().contains("-pro")
}

fn google_thinking_level(model: &str, parameters: &Value) -> Option<&'static str> {
    let effort =
        param_string(parameters, &["reasoningEffort", "reasoning_effort"])?.to_ascii_lowercase();
    match effort.as_str() {
        "none" | "minimal" if is_gemini_3_pro_model(model) => Some("low"),
        "none" | "minimal" => Some("minimal"),
        "low" => Some("low"),
        "medium" => Some("medium"),
        "high" | "maximum" | "xhigh" => Some("high"),
        _ => None,
    }
}

fn google_thinking_budget(model: &str, parameters: &Value, max_output_tokens: u64) -> Option<i64> {
    let effort =
        param_string(parameters, &["reasoningEffort", "reasoning_effort"])?.to_ascii_lowercase();
    let pro = is_gemini_25_pro_model(model);
    let requested = match effort.as_str() {
        "none" | "minimal" if pro => Some(128),
        "none" | "minimal" => Some(0),
        "low" => Some(1024),
        "medium" => Some(8192),
        "high" | "maximum" | "xhigh" if pro => Some(32768),
        "high" | "maximum" | "xhigh" => Some(24576),
        _ => None,
    }?;
    Some(cap_google_thinking_budget(requested, max_output_tokens))
}

fn cap_google_thinking_budget(requested_budget: i64, max_output_tokens: u64) -> i64 {
    if max_output_tokens == 0 {
        return requested_budget;
    }
    if requested_budget <= 0 {
        return 0;
    }
    if max_output_tokens <= 1024 {
        let max_thinking_budget = (max_output_tokens / 2).max(1) as i64;
        return requested_budget.min(max_thinking_budget).max(1);
    }
    let visible_reserve = (max_output_tokens / 2).clamp(1024, 4096);
    let max_thinking_budget = max_output_tokens.saturating_sub(visible_reserve) as i64;
    requested_budget.clamp(0, max_thinking_budget)
}

fn google_thinking_config(
    model: &str,
    parameters: &Value,
    max_output_tokens: u64,
) -> Option<Value> {
    if is_gemini_3_model(model) {
        return google_thinking_level(model, parameters)
            .map(|level| json!({ "thinkingLevel": level, "includeThoughts": true }));
    }

    if is_gemini_25_model(model) {
        let budget = google_thinking_budget(model, parameters, max_output_tokens)?;
        return Some(json!({ "thinkingBudget": budget, "includeThoughts": true }));
    }

    None
}

fn is_google_gemini_3_unsupported_generation_config_key(key: &str) -> bool {
    matches!(
        key,
        "temperature" | "topP" | "top_p" | "topK" | "top_k" | "candidateCount" | "candidate_count"
    )
}

fn is_google_generation_config_custom_parameter_key(key: &str) -> bool {
    matches!(
        key,
        "stopSequences"
            | "stop_sequences"
            | "responseMimeType"
            | "response_mime_type"
            | "responseModalities"
            | "response_modalities"
            | "thinkingConfig"
            | "thinking_config"
            | "modelConfig"
            | "model_config"
            | "temperature"
            | "topP"
            | "top_p"
            | "topK"
            | "top_k"
            | "candidateCount"
            | "candidate_count"
            | "maxOutputTokens"
            | "max_output_tokens"
            | "responseLogprobs"
            | "response_logprobs"
            | "logprobs"
            | "presencePenalty"
            | "presence_penalty"
            | "frequencyPenalty"
            | "frequency_penalty"
            | "seed"
            | "responseSchema"
            | "response_schema"
            | "responseJsonSchema"
            | "response_json_schema"
            | "routingConfig"
            | "routing_config"
            | "audioTimestamp"
            | "audio_timestamp"
            | "mediaResolution"
            | "media_resolution"
            | "speechConfig"
            | "speech_config"
            | "enableAffectiveDialog"
            | "enable_affective_dialog"
            | "enableEnhancedCivicAnswers"
            | "enable_enhanced_civic_answers"
            | "imageConfig"
            | "image_config"
            | "responseFormat"
            | "response_format"
    )
}

fn anthropic_thinking_effort(model: &str, parameters: &Value) -> Option<&'static str> {
    let effort = param_string(parameters, &["reasoningEffort", "reasoning_effort"])?;
    match effort.as_str() {
        "low" => Some("low"),
        "medium" => Some("medium"),
        "high" => Some("high"),
        "xhigh" if is_claude_adaptive_only_model(model) => Some("xhigh"),
        "xhigh" => Some("high"),
        "maximum" | "max" => Some("max"),
        _ => None,
    }
}

fn anthropic_thinking_budget_tokens(effort: &str) -> u64 {
    match effort {
        "low" => 1024,
        "medium" => 8192,
        _ => 24576,
    }
}

fn should_use_anthropic_adaptive_thinking(
    model: &str,
    parameters: &Value,
    effort: Option<&str>,
) -> bool {
    if !supports_anthropic_adaptive_thinking(model) {
        return false;
    }
    if is_claude_adaptive_only_model(model) {
        return true;
    }
    if effort.is_some() {
        return true;
    }
    param_boolish(parameters, &["showThoughts", "show_thoughts"], false).unwrap_or(false)
}

fn should_send_top_k(request: &LlmRequest) -> bool {
    if request.connection.provider == "openrouter" {
        return !is_openrouter_openai_model(&request.connection.model);
    }
    if request.connection.provider == "nanogpt" && is_nanogpt_glm_model(&request.connection.model) {
        return false;
    }
    !matches!(
        request.connection.provider.as_str(),
        "openai" | "xai" | "mistral" | "cohere"
    )
}

fn is_openrouter_openai_model(model: &str) -> bool {
    let normalized = model.trim().trim_start_matches('~').to_ascii_lowercase();
    if normalized.starts_with("openai/") {
        return true;
    }
    if normalized.contains('/') {
        return false;
    }
    normalized.starts_with("gpt-")
        || normalized.starts_with("o1")
        || normalized.starts_with("o3")
        || normalized.starts_with("o4")
        || normalized.starts_with("codex")
}

fn openrouter_reasoning_effort(parameters: &Value) -> Option<&'static str> {
    let effort =
        param_string(parameters, &["reasoningEffort", "reasoning_effort"])?.to_ascii_lowercase();
    match effort.as_str() {
        "none" => Some("none"),
        "minimal" => Some("minimal"),
        "low" => Some("low"),
        "medium" => Some("medium"),
        "high" => Some("high"),
        "xhigh" | "maximum" => Some("xhigh"),
        _ => None,
    }
}

fn openrouter_reasoning_config(parameters: &Value) -> Option<Value> {
    if let Some(reasoning) = parameters
        .get("reasoning")
        .filter(|value| value.as_object().is_some())
    {
        return Some(reasoning.clone());
    }
    if parameters
        .get("customParameters")
        .or_else(|| parameters.get("custom_params"))
        .and_then(|value| value.get("reasoning"))
        .and_then(Value::as_object)
        .is_some()
    {
        return None;
    }
    if let Some(budget) = param_i64(
        parameters,
        &[
            "thinkingBudget",
            "thinking_budget",
            "reasoningMaxTokens",
            "reasoning_max_tokens",
        ],
    )
    .filter(|value| *value > 0)
    {
        return Some(json!({ "max_tokens": budget }));
    }
    openrouter_reasoning_effort(parameters).map(|effort| json!({ "effort": effort }))
}

fn is_openrouter_verbosity(value: &str) -> bool {
    matches!(value, "low" | "medium" | "high" | "xhigh" | "max")
}

fn nanogpt_reasoning_effort(parameters: &Value) -> Option<&'static str> {
    let effort =
        param_string(parameters, &["reasoningEffort", "reasoning_effort"])?.to_ascii_lowercase();
    match effort.as_str() {
        "none" => Some("none"),
        "minimal" => Some("minimal"),
        "low" => Some("low"),
        "medium" => Some("medium"),
        "high" => Some("high"),
        "xhigh" | "maximum" => Some("xhigh"),
        _ => None,
    }
}

fn nanogpt_prompt_caching_config(parameters: &Value) -> Option<Value> {
    let prompt_caching = parameters
        .get("promptCaching")
        .or_else(|| parameters.get("prompt_caching"))?;
    if prompt_caching.as_object().is_some() {
        return Some(prompt_caching.clone());
    }
    param_boolish(parameters, &["promptCaching", "prompt_caching"], false)
        .map(|enabled| json!({ "enabled": enabled }))
}

fn nanogpt_reasoning_config(parameters: &Value) -> Option<Value> {
    if let Some(reasoning) = parameters
        .get("reasoning")
        .filter(|value| value.as_object().is_some())
    {
        return Some(reasoning.clone());
    }
    if parameters
        .get("customParameters")
        .or_else(|| parameters.get("custom_params"))
        .and_then(|value| value.get("reasoning"))
        .and_then(Value::as_object)
        .is_some()
    {
        return None;
    }

    let mut reasoning = serde_json::Map::new();
    if let Some(show_thoughts) =
        param_boolish(parameters, &["showThoughts", "show_thoughts"], false)
    {
        reasoning.insert("exclude".to_string(), json!(!show_thoughts));
    }
    if reasoning.is_empty() {
        None
    } else {
        Some(Value::Object(reasoning))
    }
}

fn provider_error_text(details: &Value) -> Option<String> {
    [
        details.pointer("/error/message").and_then(Value::as_str),
        details.get("message").and_then(Value::as_str),
        details.pointer("/error").and_then(Value::as_str),
    ]
    .into_iter()
    .flatten()
    .map(str::trim)
    .find(|message| !message.is_empty())
    .map(|message| redact_sensitive_text(message).chars().take(500).collect())
}

fn provider_http_error(status: reqwest::StatusCode, details: Value) -> AppError {
    let details = redact_sensitive_json(details);
    let message =
        provider_http_error_message("Provider", status, provider_error_text(&details).as_deref());
    AppError::with_details("llm_provider_error", message, details)
}

fn sanitize_provider_error_text(text: &str) -> String {
    let trimmed = text.trim();
    let lower = trimmed.to_ascii_lowercase();
    if lower.contains("<html") || lower.contains("<!doctype") {
        return "Provider returned HTML instead of JSON".to_string();
    }
    redact_sensitive_text(trimmed).chars().take(500).collect()
}

fn provider_error_details_from_text(text: &str) -> Value {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return json!({});
    }
    serde_json::from_str::<Value>(trimmed)
        .map(redact_sensitive_json)
        .unwrap_or_else(|_| json!({ "message": sanitize_provider_error_text(trimmed) }))
}

/// The provider's own words from a raw error body: its JSON error message when it
/// has one, otherwise the trimmed, redacted body.
pub fn provider_error_body_summary(body: &str) -> String {
    provider_error_text(&provider_error_details_from_text(body))
        .unwrap_or_else(|| sanitize_provider_error_text(body))
}

fn assistant_prefill(parameters: &Value) -> Option<String> {
    param_string(parameters, &["assistantPrefill", "assistant_prefill"])
}

fn request_messages(request: &LlmRequest) -> Vec<LlmMessage> {
    let mut messages = request.messages.clone();
    if let Some(prefill) = assistant_prefill(&request.parameters) {
        messages.push(LlmMessage {
            role: "assistant".to_string(),
            content: prefill,
            name: None,
            images: Vec::new(),
            tool_call_id: None,
            tool_calls: None,
            provider_metadata: None,
        });
    }
    messages
}

#[derive(Debug, Clone)]
struct ChatGptAuth {
    access_token: String,
    account_id: Option<String>,
    is_fedramp: bool,
}

fn codex_auth_file_path() -> PathBuf {
    if let Ok(home) = env::var("CODEX_HOME") {
        let trimmed = home.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed).join("auth.json");
        }
    }
    let home = env::var("USERPROFILE")
        .or_else(|_| env::var("HOME"))
        .unwrap_or_default();
    PathBuf::from(home).join(".codex").join("auth.json")
}

fn string_value(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

fn bool_metadata_value(value: Option<&Value>) -> Option<bool> {
    match value? {
        Value::Bool(value) => Some(*value),
        Value::String(value) if value.eq_ignore_ascii_case("true") => Some(true),
        Value::String(value) if value.eq_ignore_ascii_case("false") => Some(false),
        _ => None,
    }
}

fn insert_string_metadata(
    map: &mut serde_json::Map<String, Value>,
    key: &str,
    value: Option<String>,
) {
    if let Some(value) = value {
        map.insert(key.to_string(), Value::String(value));
    }
}

fn insert_bool_metadata(map: &mut serde_json::Map<String, Value>, key: &str, value: Option<bool>) {
    if let Some(value) = value {
        map.insert(key.to_string(), Value::Bool(value));
    }
}

fn openai_chatgpt_auth_missing_message(error: &std::io::Error) -> String {
    format!(
        "No Codex ChatGPT login found in the local Codex auth.json credential file ({error}). Run `codex login` on this host."
    )
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ChatGptAuthMetadata {
    account_id: Option<String>,
    is_fedramp: bool,
}

fn openai_chatgpt_nested_auth_claims(
    claims: Option<&Value>,
) -> Option<&serde_json::Map<String, Value>> {
    claims?
        .get("https://api.openai.com/auth")
        .and_then(Value::as_object)
}

fn normalize_openai_chatgpt_id_token_info(value: Option<&Value>) -> Option<Value> {
    match value? {
        Value::String(token) => {
            let claims = decode_jwt_payload_json(token)?;
            let auth_claims = openai_chatgpt_nested_auth_claims(Some(&claims));
            let mut info = serde_json::Map::new();
            insert_string_metadata(
                &mut info,
                "chatgpt_account_id",
                string_value(auth_claims.and_then(|claims| claims.get("chatgpt_account_id"))),
            );
            insert_bool_metadata(
                &mut info,
                "chatgpt_account_is_fedramp",
                bool_metadata_value(
                    auth_claims.and_then(|claims| claims.get("chatgpt_account_is_fedramp")),
                ),
            );
            Some(Value::Object(info))
        }
        object @ Value::Object(_) => Some(object.clone()),
        _ => None,
    }
}

fn openai_chatgpt_auth_metadata(auth_json: &Value, access_token: &str) -> ChatGptAuthMetadata {
    let tokens = auth_json.get("tokens").and_then(Value::as_object);
    let id_token_info =
        normalize_openai_chatgpt_id_token_info(tokens.and_then(|tokens| tokens.get("id_token")));
    let access_claims = decode_jwt_payload_json(access_token);
    let access_auth_claims = openai_chatgpt_nested_auth_claims(access_claims.as_ref());
    let account_id = tokens
        .and_then(|tokens| string_value(tokens.get("account_id")))
        .or_else(|| {
            string_value(id_token_info.as_ref().and_then(|info| {
                info.get("chatgpt_account_id")
                    .or_else(|| info.get("account_id"))
            }))
        })
        .or_else(|| {
            string_value(access_auth_claims.and_then(|claims| claims.get("chatgpt_account_id")))
        });
    let is_fedramp = bool_metadata_value(
        id_token_info
            .as_ref()
            .and_then(|info| info.get("chatgpt_account_is_fedramp")),
    )
    .or_else(|| {
        bool_metadata_value(
            access_auth_claims.and_then(|claims| claims.get("chatgpt_account_is_fedramp")),
        )
    })
    .unwrap_or(false);

    ChatGptAuthMetadata {
        account_id,
        is_fedramp,
    }
}

static OPENAI_CHATGPT_REFRESH_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();

fn openai_chatgpt_refresh_lock() -> &'static tokio::sync::Mutex<()> {
    OPENAI_CHATGPT_REFRESH_LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn read_openai_chatgpt_auth_file(path: &Path) -> AppResult<(Value, String)> {
    let raw = fs::read_to_string(path).map_err(|error| {
        AppError::new(
            "openai_chatgpt_auth_missing",
            openai_chatgpt_auth_missing_message(&error),
        )
    })?;
    let auth_json: Value = serde_json::from_str(&raw)
        .map_err(|error| AppError::new("openai_chatgpt_auth_error", error.to_string()))?;
    let tokens = auth_json
        .get("tokens")
        .and_then(Value::as_object)
        .ok_or_else(|| {
            AppError::new(
                "openai_chatgpt_auth_error",
                "Codex auth is not ChatGPT OAuth. Run `codex login`.",
            )
        })?;
    let access_token = string_value(tokens.get("access_token")).ok_or_else(|| {
        AppError::new(
            "openai_chatgpt_auth_error",
            "Codex ChatGPT auth does not contain an access token. Run `codex login`.",
        )
    })?;
    Ok((auth_json, access_token))
}

async fn load_openai_chatgpt_auth() -> AppResult<ChatGptAuth> {
    let path = codex_auth_file_path();
    let (mut auth_json, mut access_token) = read_openai_chatgpt_auth_file(&path)?;
    if openai_chatgpt_auth_should_refresh(&auth_json, &access_token) {
        let _guard = openai_chatgpt_refresh_lock().lock().await;
        // Re-read inside the single-flight lock so concurrent callers reuse a
        // refresh completed while they were waiting instead of reusing a rotated token.
        let (latest_json, latest_token) = read_openai_chatgpt_auth_file(&path)?;
        auth_json = latest_json;
        access_token = latest_token;
        if openai_chatgpt_auth_should_refresh(&auth_json, &access_token) {
            let tokens = auth_json
                .get_mut("tokens")
                .and_then(Value::as_object_mut)
                .ok_or_else(|| {
                    AppError::new(
                        "openai_chatgpt_auth_error",
                        "Codex auth is not ChatGPT OAuth. Run `codex login`.",
                    )
                })?;
            let refresh_token = string_value(tokens.get("refresh_token"))
                .ok_or_else(openai_chatgpt_refresh_token_error)?;
            let refreshed = refresh_openai_chatgpt_auth(&refresh_token).await?;
            if let Some(next_access_token) =
                apply_openai_chatgpt_refreshed_tokens(tokens, &refreshed)
            {
                access_token = next_access_token;
            }
            auth_json["last_refresh"] = Value::String(chrono_like_now_iso());
            persist_openai_chatgpt_auth(&path, &auth_json)?;
        }
    }
    let metadata = openai_chatgpt_auth_metadata(&auth_json, &access_token);
    Ok(ChatGptAuth {
        access_token,
        account_id: metadata.account_id,
        is_fedramp: metadata.is_fedramp,
    })
}

pub async fn check_openai_chatgpt_auth() -> AppResult<String> {
    let auth = load_openai_chatgpt_auth().await?;
    let account = auth
        .account_id
        .as_deref()
        .map(|value| format!(" for account {value}"))
        .unwrap_or_default();
    Ok(format!(
        "ChatGPT login found via Codex auth{account}. Requests will use the local ChatGPT session."
    ))
}

fn decode_jwt_payload_json(token: &str) -> Option<Value> {
    let payload = token.split('.').nth(1).filter(|value| !value.is_empty())?;
    let decoded = general_purpose::URL_SAFE_NO_PAD
        .decode(payload)
        .or_else(|_| general_purpose::URL_SAFE.decode(payload))
        .ok()?;
    serde_json::from_slice::<Value>(&decoded).ok()
}

fn openai_chatgpt_access_token_expires_soon(access_token: &str) -> bool {
    let Some(payload) = decode_jwt_payload_json(access_token) else {
        return false;
    };
    let Some(exp) = payload.get("exp").and_then(Value::as_f64) else {
        return false;
    };
    if !exp.is_finite() {
        return false;
    }
    let now = Utc::now().timestamp() as f64;
    exp <= now + OPENAI_CHATGPT_EXPIRY_REFRESH_SKEW_SECONDS as f64
}

fn openai_chatgpt_last_refresh_is_stale(last_refresh: Option<&Value>) -> bool {
    let Some(raw) = string_value(last_refresh) else {
        return false;
    };
    let Ok(parsed) = DateTime::parse_from_rfc3339(&raw) else {
        return false;
    };
    let age = Utc::now().signed_duration_since(parsed.with_timezone(&Utc));
    age > chrono::Duration::days(OPENAI_CHATGPT_TOKEN_REFRESH_INTERVAL_DAYS)
}

fn openai_chatgpt_auth_should_refresh(auth_json: &Value, access_token: &str) -> bool {
    openai_chatgpt_access_token_expires_soon(access_token)
        || openai_chatgpt_last_refresh_is_stale(auth_json.get("last_refresh"))
}

fn openai_chatgpt_refresh_token_error() -> AppError {
    AppError::new(
        "openai_chatgpt_auth_error",
        "Codex ChatGPT access token is stale, but no refresh token is available. Run `codex login`.",
    )
}

fn apply_openai_chatgpt_refreshed_tokens(
    tokens: &mut serde_json::Map<String, Value>,
    refreshed: &Value,
) -> Option<String> {
    let next_access_token = string_value(refreshed.get("access_token"));
    if let Some(next_access_token) = next_access_token.clone() {
        tokens.insert(
            "access_token".to_string(),
            Value::String(next_access_token.clone()),
        );
    }
    if let Some(next_refresh_token) = string_value(refreshed.get("refresh_token")) {
        tokens.insert(
            "refresh_token".to_string(),
            Value::String(next_refresh_token),
        );
    }
    if let Some(next_id_token) = string_value(refreshed.get("id_token")) {
        tokens.insert("id_token".to_string(), Value::String(next_id_token));
    }
    next_access_token
}

fn persist_openai_chatgpt_auth(path: &Path, auth_json: &Value) -> AppResult<()> {
    let serialized = serde_json::to_string_pretty(auth_json).map_err(|error| {
        AppError::new(
            "openai_chatgpt_auth_error",
            format!("Failed to serialize Codex ChatGPT auth refresh: {error}"),
        )
    })?;
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let file_name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("auth.json");
    let temp_path = parent.join(format!(
        ".{file_name}.tmp-{}-{}",
        std::process::id(),
        marinara_core::new_id()
    ));
    let mut temp_file = fs::File::create(&temp_path).map_err(|error| {
        AppError::new(
            "openai_chatgpt_auth_error",
            format!("Failed to create temporary Codex auth file: {error}"),
        )
    })?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = temp_file.set_permissions(fs::Permissions::from_mode(0o600));
    }
    if let Err(error) =
        std::io::Write::write_all(&mut temp_file, format!("{serialized}\n").as_bytes())
            .and_then(|()| temp_file.sync_all())
    {
        let _ = fs::remove_file(&temp_path);
        return Err(AppError::new(
            "openai_chatgpt_auth_error",
            format!("Failed to write temporary Codex auth file: {error}"),
        ));
    }
    drop(temp_file);
    #[cfg(windows)]
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    fs::rename(&temp_path, path).map_err(|error| {
        let _ = fs::remove_file(&temp_path);
        AppError::new(
            "openai_chatgpt_auth_error",
            format!("Failed to replace local Codex auth.json credential file: {error}"),
        )
    })
}

async fn refresh_openai_chatgpt_auth(refresh_token: &str) -> AppResult<Value> {
    let response = send_provider_request_with_error_code(
        provider_http_client_for_url(OPENAI_CHATGPT_REFRESH_URL)
            .await?
            .post(OPENAI_CHATGPT_REFRESH_URL)
            .json(&json!({
                "client_id": OPENAI_CHATGPT_CLIENT_ID,
                "grant_type": "refresh_token",
                "refresh_token": refresh_token,
            })),
        "openai_chatgpt_auth_refresh_error",
    )
    .await?;
    parse_json_response(response, |json| Some(json.to_string()))
        .await
        .and_then(|raw| {
            serde_json::from_str::<Value>(&raw).map_err(|error| {
                AppError::new("openai_chatgpt_auth_refresh_error", error.to_string())
            })
        })
}

fn chrono_like_now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn apply_openai_auth_headers(
    req: reqwest::RequestBuilder,
    request: &LlmRequest,
) -> reqwest::RequestBuilder {
    let mut req = req;
    if !request.connection.api_key.trim().is_empty() {
        req = req.bearer_auth(request.connection.api_key.trim());
    }
    if request.connection.provider == "openrouter" {
        req = req
            .header("HTTP-Referer", "https://de-koi.local")
            .header("X-Title", "De-Koi");
    }
    req
}

async fn apply_chatgpt_auth_headers(
    req: reqwest::RequestBuilder,
) -> AppResult<reqwest::RequestBuilder> {
    let auth = load_openai_chatgpt_auth().await?;
    Ok(apply_chatgpt_auth_headers_with_auth(req, &auth))
}

fn apply_chatgpt_auth_headers_with_auth(
    req: reqwest::RequestBuilder,
    auth: &ChatGptAuth,
) -> reqwest::RequestBuilder {
    let mut req = req
        .bearer_auth(auth.access_token.as_str())
        .header("version", APP_VERSION)
        .header("originator", "De-Koi")
        .header("OAI-Language", "en")
        .header("User-Agent", format!("DeKoi/{APP_VERSION}"));
    if let Some(account_id) = auth.account_id.as_deref() {
        req = req.header("ChatGPT-Account-ID", account_id);
    }
    if auth.is_fedramp {
        req = req.header("X-OpenAI-Fedramp", "true");
    }
    req
}

fn openai_chatgpt_models_url() -> String {
    format!("{OPENAI_CHATGPT_CODEX_BASE_URL}/models?client_version={APP_VERSION}")
}

fn normalize_openai_chatgpt_models(json: &Value) -> Vec<Value> {
    json.get("models")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let id = string_value(item.get("slug")).or_else(|| string_value(item.get("id")))?;
            let name = string_value(item.get("display_name"))
                .or_else(|| string_value(item.get("name")))
                .unwrap_or_else(|| id.clone());
            Some(json!({ "id": id, "name": name, "provider": "openai_chatgpt" }))
        })
        .collect()
}

async fn fetch_openai_chatgpt_models_from_url(
    url: &str,
    auth: &ChatGptAuth,
) -> AppResult<Vec<Value>> {
    let response = send_provider_request_with_error_code(
        apply_chatgpt_auth_headers_with_auth(
            provider_http_client_for_url(url).await?.get(url),
            auth,
        ),
        "models_network_error",
    )
    .await?;
    let (status, json) = read_json_response(response).await?;
    if !status.is_success() {
        let details = redact_sensitive_json(json);
        let message = provider_error_text(&details)
            .map(|detail| format!("ChatGPT model catalog returned HTTP {status}: {detail}"))
            .unwrap_or_else(|| format!("ChatGPT model catalog returned HTTP {status}"));
        return Err(AppError::with_details(
            "models_provider_error",
            message,
            details,
        ));
    }
    let models = normalize_openai_chatgpt_models(&json);
    if models.is_empty() {
        return Err(AppError::new(
            "models_provider_error",
            "ChatGPT model catalog returned no models",
        ));
    }
    Ok(models)
}

pub async fn list_openai_chatgpt_models() -> AppResult<Vec<Value>> {
    let auth = load_openai_chatgpt_auth().await?;
    fetch_openai_chatgpt_models_from_url(&openai_chatgpt_models_url(), &auth).await
}

async fn read_error_response_details(response: reqwest::Response) -> AppResult<Value> {
    let text = read_capped_provider_error_text(response).await?;
    Ok(provider_error_details_from_text(&text))
}

async fn read_json_response(
    response: reqwest::Response,
) -> AppResult<(reqwest::StatusCode, Value)> {
    let status = response.status();
    if !status.is_success() {
        let text = read_capped_provider_error_text(response).await?;
        return Ok((status, provider_error_details_from_text(&text)));
    }
    let text = read_limited_provider_text(response).await?;
    let json = serde_json::from_str::<Value>(&text).map_err(|error| {
        AppError::with_details(
            "llm_response_error",
            provider_unreadable_reply_message(format!("not valid JSON: {error}")),
            json!({ "body": sanitize_provider_error_text(&text) }),
        )
    })?;
    Ok((status, json))
}

async fn read_limited_provider_text(mut response: reqwest::Response) -> AppResult<String> {
    if response
        .content_length()
        .is_some_and(|length| length > PROVIDER_RESPONSE_MAX_BYTES as u64)
    {
        return Err(provider_response_too_large_error());
    }

    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| {
        AppError::new(
            "llm_response_error",
            provider_transport_error_message(&error),
        )
    })? {
        if body.len().saturating_add(chunk.len()) > PROVIDER_RESPONSE_MAX_BYTES {
            return Err(provider_response_too_large_error());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(String::from_utf8_lossy(&body).into_owned())
}

async fn read_capped_provider_error_text(mut response: reqwest::Response) -> AppResult<String> {
    let mut body = Vec::new();
    let mut truncated = false;

    while let Some(chunk) = response.chunk().await.map_err(|error| {
        AppError::new(
            "llm_response_error",
            provider_transport_error_message(&error),
        )
    })? {
        let remaining = PROVIDER_RESPONSE_MAX_BYTES.saturating_sub(body.len());
        if chunk.len() > remaining {
            body.extend_from_slice(&chunk[..remaining]);
            truncated = true;
            break;
        }
        body.extend_from_slice(&chunk);
    }

    let mut text = String::from_utf8_lossy(&body).into_owned();
    if truncated {
        text.push_str(" [truncated]");
    }
    Ok(text)
}

fn provider_response_too_large_error() -> AppError {
    AppError::new(
        "llm_response_error",
        format!("Provider response exceeds {PROVIDER_RESPONSE_MAX_BYTES} bytes"),
    )
}

async fn parse_json_response<F>(response: reqwest::Response, extract: F) -> AppResult<String>
where
    F: Fn(&Value) -> Option<String>,
{
    let (status, json) = read_json_response(response).await?;
    if !status.is_success() {
        return Err(provider_http_error(status, json));
    }
    extract(&json).ok_or_else(|| {
        AppError::with_details(
            "llm_response_error",
            provider_empty_reply_message("Provider response did not contain assistant text"),
            redact_sensitive_json(json),
        )
    })
}

fn content_part_text(value: &Value) -> Option<String> {
    if let Some(text) = value.as_str() {
        return Some(text.to_string());
    }
    if value.get("type").and_then(Value::as_str) == Some("thinking") {
        return None;
    }
    if value
        .get("thought")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        return None;
    }
    if let Some(parts) = value.get("parts").and_then(Value::as_array) {
        let text = parts
            .iter()
            .filter_map(content_part_text)
            .collect::<Vec<_>>()
            .join("");
        return (!text.trim().is_empty()).then_some(text);
    }
    value
        .get("text")
        .and_then(Value::as_str)
        .or_else(|| value.get("content").and_then(Value::as_str))
        .map(str::to_string)
}

fn content_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter_map(content_part_text)
            .collect::<Vec<_>>()
            .join(""),
        Value::Object(_) => content_part_text(value).unwrap_or_default(),
        _ => String::new(),
    }
}

fn content_thinking_text(value: &Value) -> String {
    match value {
        Value::Array(parts) => parts
            .iter()
            .map(content_thinking_text)
            .filter(|text| !text.trim().is_empty())
            .collect::<Vec<_>>()
            .join(""),
        Value::Object(_)
            if value.get("type").and_then(Value::as_str) == Some("thinking")
                || value
                    .get("thought")
                    .and_then(Value::as_bool)
                    .unwrap_or(false) =>
        {
            value
                .get("thinking")
                .map(content_text)
                .filter(|text| !text.trim().is_empty())
                .or_else(|| {
                    value
                        .get("text")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                })
                .or_else(|| value.get("content").map(content_text))
                .unwrap_or_default()
        }
        Value::Object(_) => value
            .get("parts")
            .and_then(Value::as_array)
            .map(|parts| {
                parts
                    .iter()
                    .map(content_thinking_text)
                    .filter(|text| !text.trim().is_empty())
                    .collect::<Vec<_>>()
                    .join("")
            })
            .unwrap_or_default(),
        _ => String::new(),
    }
}

fn assistant_message_text(message: &Value) -> String {
    let content = message.get("content").map(content_text).unwrap_or_default();
    if !content.trim().is_empty() {
        return content;
    }
    message
        .get("refusal")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

fn positive_u64_at(value: &Value, pointer: &str) -> bool {
    value
        .pointer(pointer)
        .and_then(Value::as_u64)
        .is_some_and(|count| count > 0)
}

pub(crate) fn response_usage_has_reasoning_tokens(json: &Value) -> bool {
    [
        "/usage/completion_tokens_details/reasoning_tokens",
        "/usage/output_tokens_details/reasoning_tokens",
        "/usage/reasoning_tokens",
        "/usage/thoughtsTokenCount",
        "/usageMetadata/thoughtsTokenCount",
    ]
    .into_iter()
    .any(|pointer| positive_u64_at(json, pointer))
}

fn response_reasoning_text(choice: &Value, message: &Value) -> String {
    if let Some(content_reasoning) = message
        .get("content")
        .map(content_thinking_text)
        .filter(|text| !text.trim().is_empty())
    {
        return content_reasoning;
    }
    [
        message.get("reasoning"),
        message.get("reasoning_content"),
        message.get("thinking"),
        choice.get("reasoning"),
        choice.get("reasoning_content"),
    ]
    .into_iter()
    .flatten()
    .map(content_text)
    .find(|text| !text.trim().is_empty())
    .unwrap_or_default()
}

async fn parse_cohere_response_rich(response: reqwest::Response) -> AppResult<LlmCompletion> {
    let (status, json) = read_json_response(response).await?;
    if !status.is_success() {
        return Err(provider_http_error(status, json));
    }
    let message = json.get("message").unwrap_or(&json);
    let content = assistant_message_text(message);
    let tool_calls = message
        .get("tool_calls")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .map(normalize_tool_call)
        .collect::<Vec<_>>();
    if content.trim().is_empty() && tool_calls.is_empty() {
        let reasoning = message
            .get("content")
            .map(content_thinking_text)
            .filter(|text| !text.trim().is_empty())
            .unwrap_or_default();
        if !reasoning.trim().is_empty() {
            return Err(AppError::with_details(
                "llm_response_error",
                "Provider returned reasoning but no final assistant text. Increase Max Output Tokens or lower Reasoning Effort in this connection's generation controls.",
                redact_sensitive_json(json),
            ));
        }
        return Err(AppError::with_details(
            "llm_response_error",
            provider_empty_reply_message(
                "Provider response did not contain assistant text or tool calls",
            ),
            redact_sensitive_json(json),
        ));
    }
    Ok(LlmCompletion {
        content,
        tool_calls,
        finish_reason: message
            .get("finish_reason")
            .or_else(|| json.get("finish_reason"))
            .and_then(Value::as_str)
            .map(str::to_string),
        usage: json.get("usage").cloned(),
        provider_metadata: None,
    })
}

async fn parse_json_response_rich(response: reqwest::Response) -> AppResult<LlmCompletion> {
    let (status, json) = read_json_response(response).await?;
    if !status.is_success() {
        return Err(provider_http_error(status, json));
    }
    parse_openai_completion_json(json)
}

fn parse_openai_completion_json(json: Value) -> AppResult<LlmCompletion> {
    let choice = json
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|choices| choices.first())
        .ok_or_else(|| {
            AppError::with_details(
                "llm_response_error",
                provider_empty_reply_message(
                    "Provider response did not contain a completion choice",
                ),
                redact_sensitive_json(json.clone()),
            )
        })?;
    let message = choice.get("message").unwrap_or(choice);
    let mut content = assistant_message_text(message);
    if content.trim().is_empty() {
        content = choice.get("text").map(content_text).unwrap_or_default();
    }
    let tool_calls = message
        .get("tool_calls")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .map(normalize_tool_call)
        .collect::<Vec<_>>();
    let tool_calls = if tool_calls.is_empty() {
        message
            .get("function_call")
            .filter(|value| value.is_object())
            .cloned()
            .map(normalize_tool_call)
            .into_iter()
            .collect::<Vec<_>>()
    } else {
        tool_calls
    };
    if content.trim().is_empty() && tool_calls.is_empty() {
        let reasoning = response_reasoning_text(choice, message);
        if !reasoning.trim().is_empty() || response_usage_has_reasoning_tokens(&json) {
            return Err(AppError::with_details(
                "llm_response_error",
                "Provider returned reasoning but no final assistant text. Increase Max Output Tokens or lower Reasoning Effort in this connection's generation controls.",
                redact_sensitive_json(json),
            ));
        }
        return Err(AppError::with_details(
            "llm_response_error",
            provider_empty_reply_message(
                "Provider response did not contain assistant text or tool calls",
            ),
            redact_sensitive_json(json),
        ));
    }
    Ok(LlmCompletion {
        content,
        tool_calls,
        finish_reason: choice
            .get("finish_reason")
            .or_else(|| message.get("finish_reason"))
            .and_then(Value::as_str)
            .map(str::to_string),
        usage: json.get("usage").cloned(),
        provider_metadata: None,
    })
}

fn normalize_tool_call(call: Value) -> Value {
    let function = call.get("function").cloned().unwrap_or_else(|| json!({}));
    let name = function
        .get("name")
        .or_else(|| call.get("name"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let arguments = function
        .get("arguments")
        .or_else(|| call.get("arguments"))
        .and_then(Value::as_str)
        .unwrap_or("{}")
        .to_string();
    json!({
        "id": call.get("id").and_then(Value::as_str).unwrap_or("").to_string(),
        "name": name,
        "arguments": arguments,
        "function": {
            "name": name,
            "arguments": arguments
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn test_connection() -> LlmConnection {
        LlmConnection {
            provider: "claude_subscription".to_string(),
            model: "claude-sonnet-4-5".to_string(),
            api_key: String::new(),
            base_url: String::new(),
            openrouter_provider: None,
            enable_caching: false,
            caching_at_depth: None,
            max_tokens_override: None,
            claude_fast_mode: false,
        }
    }

    fn request_for(provider: &str, model: &str, parameters: Value) -> LlmRequest {
        LlmRequest {
            connection: LlmConnection {
                provider: provider.to_string(),
                model: model.to_string(),
                api_key: String::new(),
                base_url: String::new(),
                openrouter_provider: None,
                enable_caching: false,
                caching_at_depth: None,
                max_tokens_override: None,
                claude_fast_mode: false,
            },
            messages: Vec::new(),
            parameters,
            tools: Vec::new(),
        }
    }

    #[test]
    fn openrouter_free_models_get_room_to_think_on_top_of_the_reply_budget() {
        let budget = json!({ "maxTokens": 900 });
        let headroom = 900 + FREE_MODEL_THINKING_HEADROOM_TOKENS;
        assert_eq!(
            request_max_tokens(
                &request_for("openrouter", "openrouter/free", budget.clone()),
                1024
            ),
            headroom
        );
        assert_eq!(
            request_max_tokens(
                &request_for("openrouter", "google/gemma-4-31b-it:free", budget.clone()),
                1024
            ),
            headroom
        );
        // Paid models, and free-looking names on other providers, keep the budget they asked for.
        assert_eq!(
            request_max_tokens(
                &request_for("openrouter", "anthropic/claude-sonnet-4.5", budget.clone()),
                1024
            ),
            900
        );
        assert_eq!(
            request_max_tokens(
                &request_for("nanogpt", "some-model:free", budget.clone()),
                1024
            ),
            900
        );
        // The connection's own Max Output cap still wins.
        let mut capped = request_for("openrouter", "openrouter/free", budget);
        capped.connection.max_tokens_override = Some(2000);
        assert_eq!(request_max_tokens(&capped, 1024), 2000);
    }

    fn test_message(role: &str, content: &str) -> LlmMessage {
        LlmMessage {
            role: role.to_string(),
            content: content.to_string(),
            name: None,
            images: Vec::new(),
            tool_call_id: None,
            tool_calls: None,
            provider_metadata: None,
        }
    }

    fn unsigned_jwt_with_payload(payload: Value) -> String {
        let header = general_purpose::URL_SAFE_NO_PAD.encode(r#"{"alg":"none","typ":"JWT"}"#);
        let payload = general_purpose::URL_SAFE_NO_PAD.encode(payload.to_string());
        format!("{header}.{payload}.signature")
    }

    fn unsigned_jwt_with_exp(exp: i64) -> String {
        unsigned_jwt_with_payload(json!({ "exp": exp }))
    }

    async fn serve_response(
        status: &'static str,
        content_type: &'static str,
        body: Vec<u8>,
    ) -> String {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test LLM server should bind");
        let address = listener
            .local_addr()
            .expect("test LLM server address should be readable");
        tokio::spawn(async move {
            let (mut stream, _) = listener
                .accept()
                .await
                .expect("test LLM server should accept one request");
            let mut buffer = [0_u8; 1024];
            let _ = stream
                .read(&mut buffer)
                .await
                .expect("test LLM server should read request");
            let response = format!(
                "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            stream
                .write_all(response.as_bytes())
                .await
                .expect("test LLM server should write response headers");
            stream
                .write_all(&body)
                .await
                .expect("test LLM server should write response body");
        });
        format!("http://{address}")
    }

    async fn serve_chatgpt_models_response(
        status: &'static str,
        body: &'static str,
        assert_headers: bool,
    ) -> String {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test ChatGPT model server should bind");
        let address = listener
            .local_addr()
            .expect("test ChatGPT model server address should be readable");
        tokio::spawn(async move {
            let (mut stream, _) = listener
                .accept()
                .await
                .expect("test ChatGPT model server should accept one request");
            let mut buffer = [0_u8; 4096];
            let bytes = stream
                .read(&mut buffer)
                .await
                .expect("test ChatGPT model server should read request");
            let request = String::from_utf8_lossy(&buffer[..bytes]);
            assert!(request
                .lines()
                .next()
                .is_some_and(|line| line.starts_with("GET /models?client_version=1.6.1 ")));
            if assert_headers {
                let headers = request.to_ascii_lowercase();
                assert!(headers.contains("authorization: bearer access-secret"));
                assert!(headers.contains("chatgpt-account-id: account-1"));
                assert!(headers.contains("x-openai-fedramp: true"));
                assert!(headers.contains("originator: de-koi"));
                assert!(headers.contains("oai-language: en"));
            }
            let response = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream
                .write_all(response.as_bytes())
                .await
                .expect("test ChatGPT model server should write response");
        });
        format!("http://{address}/models?client_version=1.6.1")
    }

    async fn serve_chunked_response(
        status: &'static str,
        content_type: &'static str,
        chunks: Vec<Vec<u8>>,
    ) -> String {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test LLM server should bind");
        let address = listener
            .local_addr()
            .expect("test LLM server address should be readable");
        tokio::spawn(async move {
            let (mut stream, _) = listener
                .accept()
                .await
                .expect("test LLM server should accept one request");
            let mut buffer = [0_u8; 1024];
            let _ = stream
                .read(&mut buffer)
                .await
                .expect("test LLM server should read request");
            let response = format!(
                "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n",
            );
            stream
                .write_all(response.as_bytes())
                .await
                .expect("test LLM server should write response headers");
            for chunk in chunks {
                let header = format!("{:x}\r\n", chunk.len());
                stream
                    .write_all(header.as_bytes())
                    .await
                    .expect("test LLM server should write chunk header");
                stream
                    .write_all(&chunk)
                    .await
                    .expect("test LLM server should write chunk body");
                stream
                    .write_all(b"\r\n")
                    .await
                    .expect("test LLM server should write chunk terminator");
            }
            stream
                .write_all(b"0\r\n\r\n")
                .await
                .expect("test LLM server should write final chunk");
        });
        format!("http://{address}")
    }

    async fn serve_delayed_response_headers(delay: Duration) -> String {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("test LLM server should bind");
        let address = listener
            .local_addr()
            .expect("test LLM server address should be readable");
        tokio::spawn(async move {
            let (mut stream, _) = listener
                .accept()
                .await
                .expect("test LLM server should accept one request");
            let mut buffer = [0_u8; 1024];
            let _ = stream
                .read(&mut buffer)
                .await
                .expect("test LLM server should read request");
            tokio::time::sleep(delay).await;
            let _ = stream
                .write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}",
                )
                .await;
        });
        format!("http://{address}")
    }

    async fn response_from_url(url: String) -> reqwest::Response {
        reqwest::Client::new()
            .get(url)
            .send()
            .await
            .expect("test LLM response should arrive")
    }

    #[test]
    fn prompt_connection_diagnostics_follow_legacy_preset_and_explicit_flag() {
        assert!(is_prompt_connection_log_preset_value(Some(
            "prompt-connections"
        )));
        assert!(is_prompt_connection_log_preset_value(Some(
            "prompt_connections"
        )));
        assert!(prompt_connection_diagnostics_enabled_values(
            Some("prompt-connections"),
            None
        ));
        assert!(prompt_connection_diagnostics_enabled_values(
            None,
            Some("true")
        ));
        assert!(prompt_connection_diagnostics_enabled_values(
            None,
            Some("1")
        ));
        assert!(!prompt_connection_diagnostics_enabled_values(
            Some("default"),
            Some("false")
        ));
        assert!(!prompt_connection_diagnostics_enabled_values(None, None));
    }

    #[test]
    fn prompt_connection_endpoint_redaction_removes_query_secrets() {
        assert_eq!(
            redacted_endpoint("https://generativelanguage.googleapis.com/v1beta/models/gemini:generateContent?key=secret"),
            "https://generativelanguage.googleapis.com/v1beta/models/gemini:generateContent?<redacted>"
        );
        assert_eq!(
            redacted_endpoint("https://api.openai.com/v1/chat/completions"),
            "https://api.openai.com/v1/chat/completions"
        );
    }

    #[test]
    fn openai_chat_stream_accumulates_tool_call_deltas() {
        let mut emitted = Vec::new();
        let mut tool_calls = OpenAiToolCallAccumulator::default();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        let first_status = process_openai_sse_block(
            r#"data: {"choices":[{"delta":{"content":"Rolling...","tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"roll_dice","arguments":"{\"notation\""}}]}}]}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("first chunk should parse");
        let status = process_openai_sse_block(
            r#"data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":":\"1d20\"}"}}]}}]}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("second chunk should parse");

        let calls = tool_calls.into_tool_calls();
        assert_eq!(emitted[0]["type"], "token");
        assert_eq!(emitted[0]["text"], "Rolling...");
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0]["id"], "call_1");
        assert_eq!(calls[0]["function"]["name"], "roll_dice");
        assert_eq!(calls[0]["function"]["arguments"], r#"{"notation":"1d20"}"#);
        assert_eq!(first_status, SseBlockStatus::Continue);
        assert_eq!(status, SseBlockStatus::Continue);
    }

    #[test]
    fn openai_chat_stream_done_block_is_terminal() {
        let mut emitted = Vec::new();
        let mut tool_calls = OpenAiToolCallAccumulator::default();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        let status = process_openai_sse_block("data: [DONE]", &mut emit, &mut tool_calls)
            .expect("DONE chunk should parse");

        assert_eq!(status, SseBlockStatus::Complete);
        assert!(emitted.is_empty());
    }

    #[test]
    fn openai_chat_stream_finish_reason_allows_trailing_usage_chunk() {
        let mut emitted = Vec::new();
        let mut tool_calls = OpenAiToolCallAccumulator::default();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        let status = process_openai_sse_block(
            r#"data: {"choices":[{"delta":{"content":"done"},"finish_reason":"stop"}]}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("finish_reason chunk should parse");
        assert_eq!(status, SseBlockStatus::Finished);

        let usage_status = process_openai_sse_block(
            r#"data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":4,"total_tokens":14}}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("trailing usage chunk should parse");
        assert_eq!(usage_status, SseBlockStatus::Continue);
        assert_eq!(
            emitted[0],
            json!({ "type": "token", "text": "done", "data": "done" })
        );
        assert!(emitted.iter().any(|ev| {
            ev.get("type").and_then(Value::as_str) == Some("usage")
                && ev.pointer("/data/total_tokens") == Some(&json!(14))
        }));
    }

    #[test]
    fn openai_chat_stream_emits_finish_reason_metadata() {
        let mut emitted = Vec::new();
        let mut tool_calls = OpenAiToolCallAccumulator::default();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        let status = process_openai_sse_block(
            r#"data: {"choices":[{"delta":{"content":"cut short"},"finish_reason":"length"}]}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("finish_reason chunk should parse");

        assert_eq!(status, SseBlockStatus::Finished);
        assert_eq!(
            emitted.last(),
            Some(&json!({
                "type": "provider_metadata",
                "data": { "finishReason": "length" },
                "finishReason": "length"
            }))
        );
    }

    #[test]
    fn claude_subscription_non_streaming_is_error_returns_error_not_reply() {
        let error = parse_claude_subscription_output_rich(
            r#"{"type":"result","subtype":"success","is_error":true,"result":"API Error: 529 Overloaded"}"#,
            "claude-sonnet-4-6",
        )
        .expect_err("is_error: true must not become an assistant reply");
        assert_eq!(error.code, "claude_subscription_failed");
        assert!(error.message.contains("529 Overloaded"));
    }

    #[test]
    fn chatgpt_streams_allow_longer_silent_reasoning_than_ordinary_providers() {
        assert_eq!(
            provider_stream_idle_timeout("openai_chatgpt"),
            Duration::from_secs(10 * 60)
        );
        assert_eq!(
            provider_stream_idle_timeout("openai"),
            Duration::from_secs(PROVIDER_STREAM_IDLE_TIMEOUT_SECS)
        );
    }

    #[test]
    fn openai_stream_rejects_eof_without_terminal_event() {
        let error = ensure_stream_completed(false).expect_err("EOF must be incomplete");

        assert_eq!(error.code, "llm_stream_incomplete");
        assert!(error.message.contains("terminal event"));
    }

    #[tokio::test]
    async fn openai_stream_accepts_an_unterminated_final_terminal_block() {
        let url = serve_response(
            "200 OK",
            "text/event-stream",
            br#"data: {"choices":[{"delta":{"content":"done"},"finish_reason":"stop"}]}"#.to_vec(),
        )
        .await;
        let mut request = request_for("openai", "gpt-4o", json!({}));
        request.connection.base_url = url;
        let mut emitted = Vec::new();
        let mut emit = |value| {
            emitted.push(value);
            Ok(())
        };

        stream_openai_compatible(request, &mut emit)
            .await
            .expect("a complete final SSE event remains valid without a trailing blank line");

        assert!(emitted.iter().any(|event| event["type"] == "token"));
        assert!(emitted.iter().any(|event| event["finishReason"] == "stop"));
    }

    #[tokio::test]
    async fn openai_stream_rejects_an_unterminated_final_nonterminal_block() {
        let url = serve_response(
            "200 OK",
            "text/event-stream",
            br#"data: {"choices":[{"delta":{"content":"partial"}}]}"#.to_vec(),
        )
        .await;
        let mut request = request_for("openai", "gpt-4o", json!({}));
        request.connection.base_url = url;
        let mut emit = |_value| Ok(());

        let error = stream_openai_compatible(request, &mut emit)
            .await
            .expect_err("a nonterminal final SSE event must remain incomplete");

        assert_eq!(error.code, "llm_stream_incomplete");
    }

    #[tokio::test]
    async fn anthropic_stream_rejects_eof_without_message_stop() {
        let url = serve_response(
            "200 OK",
            "text/event-stream",
            b"event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"partial\"}}\n\n".to_vec(),
        )
        .await;
        let mut request = request_for("anthropic", "claude-sonnet-4-5", json!({}));
        request.connection.base_url = url;
        let mut emit = |_value| Ok(());

        let error = stream_anthropic(request, &mut emit)
            .await
            .expect_err("Anthropic EOF without message_stop must fail");

        assert_eq!(error.code, "llm_stream_incomplete");
    }

    #[tokio::test]
    async fn cohere_stream_rejects_eof_without_message_end() {
        let url = serve_response(
            "200 OK",
            "text/event-stream",
            b"data: {\"type\":\"content-delta\",\"delta\":{\"message\":{\"content\":{\"text\":\"partial\"}}}}\n\n".to_vec(),
        )
        .await;
        let mut request = request_for("cohere", "command-r", json!({}));
        request.connection.base_url = url;
        let mut emit = |_value| Ok(());

        let error = stream_cohere(request, &mut emit)
            .await
            .expect_err("Cohere EOF without message-end must fail");

        assert_eq!(error.code, "llm_stream_incomplete");
    }

    #[test]
    fn openai_responses_completed_event_is_terminal() {
        let mut emitted = Vec::new();
        let mut tool_calls = ResponsesToolCallAccumulator::default();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        let status = process_openai_responses_sse_block(
            r#"event: response.completed
data: {"type":"response.completed","response":{"usage":{"input_tokens":1,"output_tokens":2}}}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("response.completed should parse");

        assert_eq!(status, SseBlockStatus::Complete);
        assert_eq!(emitted[0]["type"], json!("usage"));
    }

    #[test]
    fn openai_responses_completed_event_emits_encrypted_reasoning_metadata() {
        let mut emitted = Vec::new();
        let mut tool_calls = ResponsesToolCallAccumulator::default();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        let status = process_openai_responses_sse_block(
            r#"event: response.completed
data: {"type":"response.completed","response":{"usage":{"input_tokens":1,"output_tokens":2},"output":[{"type":"reasoning","id":"rs_1","encrypted_content":"encrypted-payload"},{"type":"message","content":[{"type":"output_text","text":"done"}]}]}}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("response.completed should parse");

        assert_eq!(status, SseBlockStatus::Complete);
        assert_eq!(
            emitted[0],
            json!({ "type": "usage", "data": { "input_tokens": 1, "output_tokens": 2 } })
        );
        assert_eq!(emitted[1]["type"], json!("provider_metadata"));
        assert_eq!(
            emitted[1]["data"]["encryptedReasoningItems"][0],
            json!({ "type": "reasoning", "id": "rs_1", "encrypted_content": "encrypted-payload" })
        );
    }

    #[test]
    fn openai_responses_body_requests_and_replays_encrypted_reasoning() {
        let mut request = request_for(
            "openai",
            "gpt-5",
            json!({ "customParameters": { "include": ["web_search_call.action.sources"] } }),
        );
        let mut assistant = test_message("assistant", "Earlier answer.");
        assistant.provider_metadata = Some(json!({
            "encryptedReasoningItems": [
                { "type": "reasoning", "id": "rs_1", "encrypted_content": "encrypted-payload" }
            ]
        }));
        request.messages = vec![
            test_message("user", "Earlier question."),
            assistant,
            test_message("user", "Next question."),
        ];

        let body = build_openai_responses_body(&request, false);
        let includes = body["include"]
            .as_array()
            .expect("include should be an array");
        assert!(includes
            .iter()
            .any(|item| item.as_str() == Some("web_search_call.action.sources")));
        assert!(includes
            .iter()
            .any(|item| { item.as_str() == Some(OPENAI_RESPONSES_ENCRYPTED_REASONING_INCLUDE) }));
        let input = body["input"].as_array().expect("input should be an array");
        assert_eq!(input[0]["role"], json!("user"));
        assert_eq!(
            input[1],
            json!({ "type": "reasoning", "id": "rs_1", "encrypted_content": "encrypted-payload" })
        );
        assert_eq!(input[2]["role"], json!("assistant"));
        assert_eq!(input[3]["role"], json!("user"));
    }

    #[test]
    fn openai_responses_body_preserves_tool_roundtrip_shape() {
        let mut request = request_for("openai", "gpt-5", json!({}));
        let mut assistant = test_message("assistant", "I should use a tool.");
        assistant.tool_calls = Some(json!([
            {
                "id": "call_roll",
                "function": {
                    "name": "roll_dice",
                    "arguments": "{\"notation\":\"1d20\"}"
                }
            }
        ]));
        let mut tool = test_message("tool", "17");
        tool.tool_call_id = Some("call_roll".to_string());
        request.messages = vec![
            test_message("user", "Roll please."),
            assistant,
            tool,
            test_message("user", "What happened?"),
        ];

        let body = build_openai_responses_body(&request, false);
        let input = body["input"].as_array().expect("input should be an array");

        assert_eq!(
            input[0],
            json!({ "role": "user", "content": "Roll please." })
        );
        assert_eq!(
            input[1],
            json!({ "role": "assistant", "content": "I should use a tool." })
        );
        assert_eq!(
            input[2],
            json!({
                "type": "function_call",
                "id": "fc_mapped_1",
                "call_id": "fc_mapped_1",
                "name": "roll_dice",
                "arguments": "{\"notation\":\"1d20\"}"
            })
        );
        assert_eq!(
            input[3],
            json!({ "type": "function_call_output", "call_id": "fc_mapped_1", "output": "17" })
        );
        assert_eq!(
            input[4],
            json!({ "role": "user", "content": "What happened?" })
        );
    }

    #[test]
    fn openai_responses_stream_accumulates_function_call_deltas() {
        let mut emitted = Vec::new();
        let mut tool_calls = ResponsesToolCallAccumulator::default();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        process_openai_responses_sse_block(
            r#"event: response.output_item.added
data: {"type":"response.output_item.added","item":{"type":"function_call","call_id":"fc_1","name":"roll_dice","arguments":""}}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("function_call item should parse");
        process_openai_responses_sse_block(
            r#"event: response.function_call_arguments.delta
data: {"type":"response.function_call_arguments.delta","call_id":"fc_1","delta":"{\"notation\""}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("function_call argument delta should parse");
        process_openai_responses_sse_block(
            r#"event: response.function_call_arguments.delta
data: {"type":"response.function_call_arguments.delta","call_id":"fc_1","delta":":\"1d20\"}"}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("function_call argument delta should parse");
        process_openai_responses_sse_block(
            r#"event: response.function_call_arguments.done
data: {"type":"response.function_call_arguments.done","call_id":"fc_1","arguments":"{\"notation\":\"1d20\"}"}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("function_call arguments done should parse");
        process_openai_responses_sse_block(
            r#"event: response.output_item.done
data: {"type":"response.output_item.done","item":{"type":"function_call","call_id":"fc_1","name":"roll_dice"}}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("function_call item done should parse");

        assert!(emitted.is_empty());
        assert_eq!(
            tool_calls.into_tool_calls(),
            vec![json!({
                "id": "fc_1",
                "name": "roll_dice",
                "arguments": "{\"notation\":\"1d20\"}",
                "function": {
                    "name": "roll_dice",
                    "arguments": "{\"notation\":\"1d20\"}"
                }
            })]
        );
    }

    #[test]
    fn openai_responses_stream_binds_item_id_argument_deltas() {
        let mut emitted = Vec::new();
        let mut tool_calls = ResponsesToolCallAccumulator::default();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        process_openai_responses_sse_block(
            r#"event: response.output_item.added
data: {"type":"response.output_item.added","output_index":2,"item":{"type":"function_call","id":"item_1","call_id":"fc_1","name":"roll_dice","arguments":""}}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("function_call item should parse");
        process_openai_responses_sse_block(
            r#"event: response.function_call_arguments.delta
data: {"type":"response.function_call_arguments.delta","item_id":"item_1","delta":"{\"notation\""}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("item_id argument delta should parse");
        process_openai_responses_sse_block(
            r#"event: response.function_call_arguments.delta
data: {"type":"response.function_call_arguments.delta","output_index":2,"delta":":\"1d20\"}"}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("output_index argument delta should parse");
        process_openai_responses_sse_block(
            r#"event: response.function_call_arguments.done
data: {"type":"response.function_call_arguments.done","item_id":"item_1","arguments":"{\"notation\":\"1d20\"}"}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("item_id arguments done should parse");

        assert!(emitted.is_empty());
        assert_eq!(
            tool_calls.into_tool_calls(),
            vec![json!({
                "id": "fc_1",
                "name": "roll_dice",
                "arguments": "{\"notation\":\"1d20\"}",
                "function": {
                    "name": "roll_dice",
                    "arguments": "{\"notation\":\"1d20\"}"
                }
            })]
        );
    }

    #[test]
    fn openai_responses_stream_merges_stale_item_aliases() {
        let mut emitted = Vec::new();
        let mut tool_calls = ResponsesToolCallAccumulator::default();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        process_openai_responses_sse_block(
            r#"event: response.output_item.added
data: {"type":"response.output_item.added","output_index":2,"item":{"type":"function_call","id":"item_1","name":"roll_dice","arguments":""}}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("function_call item should parse");
        process_openai_responses_sse_block(
            r#"event: response.function_call_arguments.delta
data: {"type":"response.function_call_arguments.delta","item_id":"item_1","delta":"{\"notation\""}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("item_id argument delta should parse");
        process_openai_responses_sse_block(
            r#"event: response.output_item.done
data: {"type":"response.output_item.done","item":{"type":"function_call","id":"item_1","call_id":"fc_1","name":"roll_dice"}}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("function_call item done should merge ids");
        process_openai_responses_sse_block(
            r#"event: response.function_call_arguments.delta
data: {"type":"response.function_call_arguments.delta","output_index":2,"delta":":\"1d20\"}"}"#,
            &mut emit,
            &mut tool_calls,
        )
        .expect("output_index argument delta should resolve to merged call id");

        assert!(emitted.is_empty());
        assert_eq!(
            tool_calls.into_tool_calls(),
            vec![json!({
                "id": "fc_1",
                "name": "roll_dice",
                "arguments": "{\"notation\":\"1d20\"}",
                "function": {
                    "name": "roll_dice",
                    "arguments": "{\"notation\":\"1d20\"}"
                }
            })]
        );
    }

    #[test]
    fn openai_chatgpt_responses_body_does_not_replay_encrypted_reasoning() {
        let mut request = request_for("openai_chatgpt", "gpt-5-codex", json!({}));
        let mut assistant = test_message("assistant", "Earlier answer.");
        assistant.provider_metadata = Some(json!({
            "encryptedReasoningItems": [
                { "type": "reasoning", "encrypted_content": "encrypted-payload" }
            ]
        }));
        request.messages = vec![test_message("user", "Earlier question."), assistant];

        let body = build_openai_responses_body(&request, false);
        assert_eq!(body["include"], json!([]));
        let input = body["input"].as_array().expect("input should be an array");
        assert!(input
            .iter()
            .all(|item| item.get("encrypted_content").is_none()));
    }

    #[test]
    fn openai_chatgpt_responses_body_uses_codex_endpoint_shape() {
        let mut request = request_for(
            "openai_chatgpt",
            "gpt-5.4-mini",
            json!({
                "maxTokens": 4096,
                "temperature": 0.7,
                "topP": 0.9
            }),
        );
        request.messages = vec![test_message("user", "hi")];

        let body = build_openai_responses_body(&request, false);

        assert_eq!(body["model"], json!("gpt-5.4-mini"));
        assert_eq!(body["stream"], json!(false));
        assert_eq!(body["store"], json!(false));
        assert_eq!(body["include"], json!([]));
        assert_eq!(body["instructions"], json!("You are a helpful assistant."));
        assert_eq!(body["reasoning"], json!({ "effort": "low" }));
        assert_eq!(body["tools"], json!([]));
        assert_eq!(body["tool_choice"], json!("none"));
        assert_eq!(body["parallel_tool_calls"], json!(false));
        assert!(body.get("max_output_tokens").is_none());
        assert!(body.get("temperature").is_none());
        assert!(body.get("top_p").is_none());
        assert_eq!(
            body["input"],
            json!([
                {
                    "type": "message",
                    "role": "user",
                    "content": [
                        { "type": "input_text", "text": "hi" }
                    ]
                }
            ])
        );
    }

    #[test]
    fn openai_chatgpt_responses_body_preserves_requested_tool_choice() {
        let mut request = request_for(
            "openai_chatgpt",
            "gpt-5.4-mini",
            json!({
                "toolChoice": {
                    "type": "function",
                    "name": "read_deki_chats"
                }
            }),
        );
        request.messages = vec![test_message("user", "resume with approved chat access")];
        request.tools = vec![json!({
            "name": "read_deki_chats",
            "description": "List approved chat context.",
            "parameters": {
                "type": "object",
                "properties": {}
            }
        })];

        let body = build_openai_responses_body(&request, false);

        assert_eq!(
            body["tool_choice"],
            json!({
                "type": "function",
                "name": "read_deki_chats"
            })
        );
    }

    #[test]
    fn openai_chatgpt_legacy_chat_latest_aliases_normalize_to_default_model() {
        assert_eq!(
            normalize_openai_chatgpt_model("chat-latest"),
            "gpt-5.4-mini"
        );
        assert_eq!(
            normalize_openai_chatgpt_model("gpt-5.2-chat-latest"),
            "gpt-5.4-mini"
        );
        assert_eq!(
            normalize_openai_chatgpt_model(" gpt-5.4-mini "),
            "gpt-5.4-mini"
        );
    }

    #[test]
    fn openai_chatgpt_responses_body_moves_system_messages_to_instructions() {
        let mut request = request_for("openai_chatgpt", "gpt-5.4-mini", json!({}));
        request.messages = vec![
            test_message("system", "Use terse replies."),
            test_message("user", "hi"),
        ];

        let body = build_openai_responses_body(&request, true);

        assert_eq!(body["instructions"], json!("Use terse replies."));
        assert_eq!(
            body["input"],
            json!([
                {
                    "type": "message",
                    "role": "user",
                    "content": [
                        { "type": "input_text", "text": "hi" }
                    ]
                }
            ])
        );
    }

    #[test]
    fn openai_chatgpt_responses_body_preserves_mixed_system_and_tool_history() {
        let mut request = request_for("openai_chatgpt", "gpt-5.4-mini", json!({}));
        let mut assistant = test_message("assistant", "   ");
        assistant.tool_calls = Some(json!([
            {
                "id": "call_lookup",
                "type": "function",
                "function": {
                    "name": "lookup_fact",
                    "arguments": "{\"topic\":\"koi\"}"
                }
            }
        ]));
        let mut tool = test_message("tool", "Koi are ornamental carp.");
        tool.tool_call_id = Some("call_lookup".to_string());
        request.messages = vec![
            test_message("system", "  Use terse replies.  "),
            test_message("system", "  \t "),
            test_message("user", "hi"),
            test_message("system", "Prefer metric units.\n"),
            assistant,
            tool,
            test_message("user", "next"),
        ];

        let body = build_openai_responses_body(&request, false);
        let input = body["input"].as_array().expect("input should be an array");

        assert_eq!(
            body["instructions"],
            json!("  Use terse replies.  \n\nPrefer metric units.\n")
        );
        assert!(input
            .iter()
            .all(|item| item.get("role").and_then(Value::as_str) != Some("system")));
        assert_eq!(
            input,
            &vec![
                json!({
                    "type": "message",
                    "role": "user",
                    "content": [
                        { "type": "input_text", "text": "hi" }
                    ]
                }),
                json!({
                    "type": "function_call",
                    "id": "fc_mapped_1",
                    "call_id": "fc_mapped_1",
                    "name": "lookup_fact",
                    "arguments": "{\"topic\":\"koi\"}"
                }),
                json!({
                    "type": "function_call_output",
                    "call_id": "fc_mapped_1",
                    "output": "Koi are ornamental carp."
                }),
                json!({
                    "type": "message",
                    "role": "user",
                    "content": [
                        { "type": "input_text", "text": "next" }
                    ]
                })
            ]
        );
    }

    #[test]
    fn openai_chatgpt_responses_body_omits_empty_text_from_image_only_user_turns() {
        let mut request = request_for("openai_chatgpt", "gpt-5.4-mini", json!({}));
        let mut user = test_message("user", "");
        user.images = vec!["data:image/png;base64,abc123".to_string()];
        request.messages = vec![user];

        let body = build_openai_responses_body(&request, false);

        assert_eq!(
            body["input"],
            json!([
                {
                    "type": "message",
                    "role": "user",
                    "content": [
                        { "type": "input_image", "image_url": "data:image/png;base64,abc123" }
                    ]
                }
            ])
        );
    }

    #[test]
    fn openai_chatgpt_responses_body_preserves_sparse_assistant_image_turns() {
        let mut request = request_for("openai_chatgpt", "gpt-5.4-mini", json!({}));
        let mut assistant = test_message("assistant", "");
        assistant.images = vec!["data:image/png;base64,abc123".to_string()];
        request.messages = vec![assistant];

        let body = build_openai_responses_body(&request, false);

        assert_eq!(
            body["input"],
            json!([
                {
                    "type": "message",
                    "role": "assistant",
                    "content": [
                        { "type": "input_image", "image_url": "data:image/png;base64,abc123" }
                    ]
                }
            ])
        );
    }

    #[test]
    fn openai_chatgpt_base_url_ignores_configured_endpoint() {
        assert_eq!(
            base_url("openai_chatgpt", "https://api.example.com/v1"),
            OPENAI_CHATGPT_CODEX_BASE_URL
        );
    }

    #[tokio::test]
    async fn openai_chatgpt_models_live_success_normalizes_slug_and_name() {
        let url = serve_chatgpt_models_response(
            "200 OK",
            r#"{"models":[{"slug":"gpt-5-codex","display_name":"GPT-5 Codex"},{"id":"o3","name":"o3"}]}"#,
            true,
        )
        .await;
        let auth = ChatGptAuth {
            access_token: "access-secret".to_string(),
            account_id: Some("account-1".to_string()),
            is_fedramp: true,
        };

        let models = fetch_openai_chatgpt_models_from_url(&url, &auth)
            .await
            .expect("live ChatGPT model discovery should succeed");

        assert_eq!(models.len(), 2);
        assert_eq!(models[0]["id"], "gpt-5-codex");
        assert_eq!(models[0]["name"], "GPT-5 Codex");
        assert_eq!(models[0]["provider"], "openai_chatgpt");
        assert_eq!(models[1]["id"], "o3");
        assert_eq!(models[1]["name"], "o3");
    }

    #[tokio::test]
    async fn openai_chatgpt_models_headers_include_id_token_claim_metadata() {
        let id_token = unsigned_jwt_with_payload(json!({
            "https://api.openai.com/auth": {
                "chatgpt_account_id": "account-1",
                "chatgpt_account_is_fedramp": true
            }
        }));
        let auth_json = json!({
            "tokens": {
                "access_token": "access-secret",
                "id_token": id_token
            }
        });
        let metadata = openai_chatgpt_auth_metadata(&auth_json, "access-secret");
        let url =
            serve_chatgpt_models_response("200 OK", r#"{"models":[{"slug":"gpt-5-codex"}]}"#, true)
                .await;
        let auth = ChatGptAuth {
            access_token: "access-secret".to_string(),
            account_id: metadata.account_id,
            is_fedramp: metadata.is_fedramp,
        };

        let models = fetch_openai_chatgpt_models_from_url(&url, &auth)
            .await
            .expect("claim-derived ChatGPT metadata should be sent as headers");

        assert_eq!(models[0]["id"], "gpt-5-codex");
    }

    #[test]
    fn openai_chatgpt_auth_metadata_uses_access_token_account_fallback() {
        let access_token = unsigned_jwt_with_payload(json!({
            "https://api.openai.com/auth": {
                "chatgpt_account_id": "account-from-access",
                "chatgpt_account_is_fedramp": true
            }
        }));
        let auth_json = json!({
            "tokens": {
                "access_token": access_token
            }
        });

        let metadata = openai_chatgpt_auth_metadata(
            &auth_json,
            auth_json
                .pointer("/tokens/access_token")
                .and_then(Value::as_str)
                .expect("access token should be present"),
        );

        assert_eq!(metadata.account_id.as_deref(), Some("account-from-access"));
        assert!(metadata.is_fedramp);
    }

    #[tokio::test]
    async fn openai_chatgpt_models_headers_include_access_token_claim_metadata() {
        let access_token = unsigned_jwt_with_payload(json!({
            "https://api.openai.com/auth": {
                "chatgpt_account_id": "account-1",
                "chatgpt_account_is_fedramp": true
            }
        }));
        let auth_json = json!({
            "tokens": {
                "access_token": access_token
            }
        });
        let metadata = openai_chatgpt_auth_metadata(
            &auth_json,
            auth_json
                .pointer("/tokens/access_token")
                .and_then(Value::as_str)
                .expect("access token should be present"),
        );
        let url =
            serve_chatgpt_models_response("200 OK", r#"{"models":[{"slug":"gpt-5-codex"}]}"#, true)
                .await;
        let auth = ChatGptAuth {
            access_token: "access-secret".to_string(),
            account_id: metadata.account_id,
            is_fedramp: metadata.is_fedramp,
        };

        let models = fetch_openai_chatgpt_models_from_url(&url, &auth)
            .await
            .expect("access-token claim-derived metadata should be sent as headers");

        assert_eq!(models[0]["id"], "gpt-5-codex");
    }

    #[test]
    fn openai_chatgpt_auth_metadata_prefers_direct_account_id() {
        let id_token = unsigned_jwt_with_payload(json!({
            "https://api.openai.com/auth": {
                "chatgpt_account_id": "account-from-id-token",
                "chatgpt_account_is_fedramp": "true"
            }
        }));
        let auth_json = json!({
            "tokens": {
                "access_token": "access-secret",
                "account_id": "direct-account",
                "id_token": id_token
            }
        });

        let metadata = openai_chatgpt_auth_metadata(&auth_json, "access-secret");

        assert_eq!(metadata.account_id.as_deref(), Some("direct-account"));
        assert!(metadata.is_fedramp);
    }

    #[tokio::test]
    async fn openai_chatgpt_models_empty_live_result_returns_fallback_error() {
        let url = serve_chatgpt_models_response("200 OK", r#"{"models":[]}"#, false).await;
        let auth = ChatGptAuth {
            access_token: "access-secret".to_string(),
            account_id: None,
            is_fedramp: false,
        };

        let error = fetch_openai_chatgpt_models_from_url(&url, &auth)
            .await
            .expect_err("empty live ChatGPT catalog should trigger curated fallback");

        assert_eq!(error.code, "models_provider_error");
        assert!(error.message.contains("returned no models"));
    }

    #[tokio::test]
    async fn openai_chatgpt_models_provider_error_returns_fallback_error() {
        let url = serve_chatgpt_models_response(
            "401 Unauthorized",
            r#"{"error":{"message":"bad key sk-test-secret"}}"#,
            false,
        )
        .await;
        let auth = ChatGptAuth {
            access_token: "access-secret".to_string(),
            account_id: None,
            is_fedramp: false,
        };

        let error = fetch_openai_chatgpt_models_from_url(&url, &auth)
            .await
            .expect_err("provider error should trigger curated fallback");

        assert_eq!(error.code, "models_provider_error");
        assert!(error
            .message
            .contains("ChatGPT model catalog returned HTTP 401 Unauthorized"));
        assert!(!error.message.contains("sk-test-secret"));
        let details = serde_json::to_string(&error.details).expect("details should serialize");
        assert!(!details.contains("sk-test-secret"));
    }

    #[test]
    fn openai_chatgpt_auth_skips_fresh_recent_token() {
        let token = unsigned_jwt_with_exp(Utc::now().timestamp() + 3600);
        let auth = json!({
            "tokens": { "access_token": token },
            "last_refresh": Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
        });

        assert!(!openai_chatgpt_auth_should_refresh(
            &auth,
            auth.pointer("/tokens/access_token")
                .and_then(Value::as_str)
                .expect("token should be present")
        ));
    }

    #[test]
    fn openai_chatgpt_auth_refreshes_for_near_expiry_token() {
        let token = unsigned_jwt_with_exp(
            Utc::now().timestamp() + OPENAI_CHATGPT_EXPIRY_REFRESH_SKEW_SECONDS,
        );
        let auth = json!({
            "tokens": { "access_token": token },
            "last_refresh": Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
        });

        assert!(openai_chatgpt_auth_should_refresh(
            &auth,
            auth.pointer("/tokens/access_token")
                .and_then(Value::as_str)
                .expect("token should be present")
        ));
    }

    #[test]
    fn openai_chatgpt_auth_refreshes_for_stale_last_refresh() {
        let token = unsigned_jwt_with_exp(Utc::now().timestamp() + 3600);
        let auth = json!({
            "tokens": { "access_token": token },
            "last_refresh": (Utc::now()
                - chrono::Duration::days(OPENAI_CHATGPT_TOKEN_REFRESH_INTERVAL_DAYS + 1))
            .to_rfc3339_opts(SecondsFormat::Millis, true)
        });

        assert!(openai_chatgpt_auth_should_refresh(
            &auth,
            auth.pointer("/tokens/access_token")
                .and_then(Value::as_str)
                .expect("token should be present")
        ));
    }

    #[test]
    fn openai_chatgpt_missing_refresh_token_error_is_secret_safe() {
        let error = openai_chatgpt_refresh_token_error();

        assert_eq!(error.code, "openai_chatgpt_auth_error");
        assert!(error.message.contains("no refresh token is available"));
        assert!(!error.message.contains("sk-"));
        assert!(!error.message.contains("refresh-secret"));
    }

    #[test]
    fn openai_chatgpt_refresh_response_updates_tokens_for_persistence() {
        let mut auth = json!({
            "tokens": {
                "access_token": "old-access-secret",
                "refresh_token": "old-refresh-secret",
                "id_token": "old-id-secret"
            },
            "last_refresh": "2026-01-01T00:00:00.000Z"
        });
        let tokens = auth
            .get_mut("tokens")
            .and_then(Value::as_object_mut)
            .expect("tokens should be mutable");

        let access = apply_openai_chatgpt_refreshed_tokens(
            tokens,
            &json!({
                "access_token": "new-access-secret",
                "refresh_token": "new-refresh-secret",
                "id_token": "new-id-secret"
            }),
        )
        .expect("refreshed access token should be returned");
        auth["last_refresh"] = Value::String("2026-06-06T00:00:00.000Z".to_string());
        let serialized = serde_json::to_string_pretty(&auth).expect("auth should serialize");

        assert_eq!(access, "new-access-secret");
        assert!(serialized.contains("new-access-secret"));
        assert!(serialized.contains("new-refresh-secret"));
        assert!(serialized.contains("new-id-secret"));
        assert!(!serialized.contains("old-access-secret"));
        assert!(!serialized.contains("old-refresh-secret"));
        assert!(!serialized.contains("old-id-secret"));
    }

    #[test]
    fn cohere_default_base_uses_openai_compatible_endpoint() {
        let mut request = request_for("cohere", "command-a", json!({}));

        assert_eq!(
            base_url("cohere", ""),
            "https://api.cohere.ai/compatibility/v1"
        );
        assert!(should_use_cohere_compatibility(&request));
        assert_eq!(
            openai_compatible_chat_endpoint(&request),
            "https://api.cohere.ai/compatibility/v1/chat/completions"
        );

        request.connection.base_url = "https://api.cohere.com/v2".to_string();
        assert!(!should_use_cohere_compatibility(&request));
        assert_eq!(
            cohere_chat_endpoint(&request.connection.base_url),
            "https://api.cohere.com/v2/chat"
        );
    }

    #[test]
    fn openai_chatgpt_missing_auth_message_hides_local_path() {
        let error = std::io::Error::new(std::io::ErrorKind::NotFound, "missing");
        let message = openai_chatgpt_auth_missing_message(&error);

        assert!(message.contains("local Codex auth.json credential file"));
        assert!(!message.contains(":\\"));
        assert!(!message.contains("/Users/"));
        assert!(!message.contains("/home/"));
    }

    #[test]
    fn openai_responses_body_preserves_xhigh_for_supported_models() {
        let request = request_for(
            "openai",
            "gpt-5.2",
            json!({
                "reasoningEffort": "xhigh",
                "responseFormat": "json_object",
                "verbosity": "high",
                "customParameters": {
                    "metadata": { "surface": "preset-proof" }
                }
            }),
        );
        let body = build_openai_responses_body(&request, false);

        assert_eq!(
            body["reasoning"],
            json!({ "effort": "xhigh", "summary": "auto" })
        );
        assert_eq!(
            body["text"],
            json!({ "format": { "type": "json_object" }, "verbosity": "high" })
        );
        assert_eq!(body["metadata"], json!({ "surface": "preset-proof" }));
    }

    #[test]
    fn openai_responses_body_resolves_maximum_to_supported_xhigh() {
        let request = request_for(
            "openai",
            "gpt-5.2-codex",
            json!({ "reasoningEffort": "maximum" }),
        );
        let body = build_openai_responses_body(&request, false);

        assert_eq!(body["reasoning"]["effort"], json!("xhigh"));
    }

    #[test]
    fn openai_responses_body_preserves_xhigh_aliases_for_gpt51_codex_max() {
        let xhigh_request = request_for(
            "openai",
            "gpt-5.1-codex-max",
            json!({ "reasoningEffort": "xhigh" }),
        );
        let maximum_request = request_for(
            "openai",
            "gpt-5.1-codex-max",
            json!({ "reasoningEffort": "maximum" }),
        );

        assert_eq!(
            build_openai_responses_body(&xhigh_request, false)["reasoning"]["effort"],
            json!("xhigh")
        );
        assert_eq!(
            build_openai_responses_body(&maximum_request, false)["reasoning"]["effort"],
            json!("xhigh")
        );
    }

    #[test]
    fn openai_responses_body_downgrades_xhigh_for_unsupported_models() {
        let xhigh_request = request_for("openai", "gpt-5.1", json!({ "reasoningEffort": "xhigh" }));
        let maximum_request = request_for(
            "openai",
            "gpt-5-pro",
            json!({ "reasoningEffort": "maximum" }),
        );

        assert_eq!(
            build_openai_responses_body(&xhigh_request, false)["reasoning"]["effort"],
            json!("high")
        );
        assert_eq!(
            build_openai_responses_body(&maximum_request, false)["reasoning"]["effort"],
            json!("high")
        );
    }

    #[test]
    fn openrouter_reasoning_uses_unified_xhigh_effort() {
        let request = request_for(
            "openrouter",
            "anthropic/claude-3.7-sonnet",
            json!({ "reasoningEffort": "xhigh" }),
        );
        let mut body = json!({});
        apply_openai_parameters(&mut body, &request);

        assert_eq!(body["reasoning"], json!({ "effort": "xhigh" }));
    }

    #[test]
    fn nanogpt_glm_models_strip_top_k_from_openai_compatible_body() {
        for model in ["z-ai/glm-5.2", "glm-5.1", "glm"] {
            let request = request_for(
                "nanogpt",
                model,
                json!({
                    "temperature": 0.8,
                    "topP": 0.9,
                    "topK": 40,
                    "customParameters": { "top_k": 99 }
                }),
            );
            let mut body = json!({});
            apply_openai_parameters(&mut body, &request);

            assert_eq!(body["top_p"], json!(0.9));
            assert!(
                body.get("top_k").is_none(),
                "model {model} should strip top_k"
            );
        }
    }

    #[test]
    fn nanogpt_non_glm_keeps_top_k_in_openai_compatible_body() {
        for model in ["not-glm-model", "glm-router-test"] {
            let request = request_for(
                "nanogpt",
                model,
                json!({
                    "topK": 40
                }),
            );
            let mut body = json!({});
            apply_openai_parameters(&mut body, &request);

            assert_eq!(body["top_k"], json!(40));
        }
    }

    #[test]
    fn nanogpt_glm_52_omits_unsupported_no_reasoning_effort() {
        let request = request_for(
            "nanogpt",
            "zai-org/glm-5.2",
            json!({
                "reasoningEffort": "none",
                "customParameters": { "reasoning_effort": "none" }
            }),
        );
        let mut body = json!({});

        apply_openai_parameters(&mut body, &request);

        assert!(body.get("reasoning_effort").is_none());
    }

    #[test]
    fn nanogpt_glm_52_only_sends_supported_reasoning_efforts() {
        for (requested, expected) in [
            ("minimal", None),
            ("low", None),
            ("medium", None),
            ("high", Some("high")),
            ("xhigh", Some("max")),
            ("maximum", Some("max")),
        ] {
            let request = request_for(
                "nanogpt",
                "zai-org/glm-5.2",
                json!({ "reasoningEffort": requested }),
            );
            let mut body = json!({});

            apply_openai_parameters(&mut body, &request);

            assert_eq!(
                body.get("reasoning_effort").and_then(Value::as_str),
                expected,
                "requested effort {requested}"
            );
        }
    }

    #[test]
    fn nanogpt_non_glm_keeps_no_reasoning_effort() {
        let request = request_for(
            "nanogpt",
            "meta-llama/llama-3.3-70b-instruct",
            json!({ "reasoningEffort": "none" }),
        );
        let mut body = json!({});

        apply_openai_parameters(&mut body, &request);

        assert_eq!(body["reasoning_effort"], json!("none"));
    }

    // Story summaries send "none" three ways; NanoGPT answered 400 for these models.
    fn summary_style_no_reasoning_parameters() -> Value {
        json!({
            "reasoningEffort": "none",
            "reasoning_effort": "none",
            "customParameters": { "reasoning_effort": "none", "reasoning": { "exclude": true } }
        })
    }

    #[test]
    fn nanogpt_claude_switches_thinking_off_instead_of_no_reasoning_effort() {
        for model in ["anthropic/claude-opus-4.7", "anthropic/claude-haiku-5.5"] {
            let request = request_for("nanogpt", model, summary_style_no_reasoning_parameters());
            let mut body = json!({});

            apply_openai_parameters(&mut body, &request);

            assert!(body.get("reasoning_effort").is_none(), "model {model}");
            assert!(body.get("reasoningEffort").is_none(), "model {model}");
            assert_eq!(
                body["reasoning"],
                json!({ "exclude": true, "enabled": false }),
                "model {model}"
            );
        }
    }

    #[test]
    fn nanogpt_claude_plain_no_reasoning_effort_switches_thinking_off() {
        let request = request_for(
            "nanogpt",
            "anthropic/claude-haiku-5.5",
            json!({ "reasoningEffort": "none", "maxTokens": 900 }),
        );
        let mut body = json!({});

        apply_openai_parameters(&mut body, &request);

        assert!(body.get("reasoning_effort").is_none());
        assert_eq!(body["reasoning"], json!({ "enabled": false }));
    }

    #[test]
    fn nanogpt_claude_switches_thinking_off_when_not_asked_to_think() {
        // A background helper call sends only temperature and a token cap.
        for parameters in [
            json!({ "temperature": 0, "maxTokens": 900 }),
            json!({ "showThoughts": false }),
        ] {
            let request = request_for("nanogpt", "anthropic/claude-haiku-5.5", parameters.clone());
            let mut body = json!({});

            apply_openai_parameters(&mut body, &request);

            assert_eq!(
                body["reasoning"]["enabled"],
                json!(false),
                "parameters {parameters}"
            );
            assert!(
                body.get("reasoning_effort").is_none(),
                "parameters {parameters}"
            );
        }
    }

    #[test]
    fn nanogpt_claude_thinks_when_asked() {
        for parameters in [
            json!({ "reasoningEffort": "low" }),
            json!({ "reasoningEffort": "high", "showThoughts": false }),
            json!({ "showThoughts": true }),
            json!({ "thinkingBudget": 2048 }),
            json!({ "reasoning": { "effort": "medium" } }),
        ] {
            let request = request_for("nanogpt", "anthropic/claude-sonnet-4.6", parameters.clone());
            let mut body = json!({});

            apply_openai_parameters(&mut body, &request);

            assert_ne!(
                body["reasoning"]["enabled"],
                json!(false),
                "parameters {parameters}"
            );
        }
    }

    #[test]
    fn nanogpt_non_claude_models_get_no_thinking_switch() {
        for model in [
            "google/gemini-4-argon",
            "z-ai/glm-5.3-flash-uncensored",
            "moonshotai/kimi-k2.5",
        ] {
            let request = request_for(
                "nanogpt",
                model,
                json!({ "temperature": 0, "maxTokens": 900 }),
            );
            let mut body = json!({});

            apply_openai_parameters(&mut body, &request);

            assert!(body.get("reasoning").is_none(), "model {model}");
        }
    }

    #[test]
    fn nanogpt_gemini_sends_low_instead_of_no_reasoning_effort() {
        for model in [
            "google/gemini-4-argon",
            "google/gemini-3.8-flash",
            "google/gemini-helium",
        ] {
            let request = request_for("nanogpt", model, summary_style_no_reasoning_parameters());
            let mut body = json!({});

            apply_openai_parameters(&mut body, &request);

            assert_eq!(body["reasoning_effort"], json!("low"), "model {model}");
            assert!(body.get("reasoningEffort").is_none(), "model {model}");
        }
    }

    #[test]
    fn nanogpt_enable_caching_skips_gemini_models() {
        let mut gemini = request_for("nanogpt", "google/gemini-4-helium", json!({}));
        gemini.connection.enable_caching = true;
        let mut gemini_body = json!({});
        apply_openai_parameters(&mut gemini_body, &gemini);
        assert!(gemini_body.get("caching").is_none());

        let mut claude = request_for("nanogpt", "anthropic/claude-opus-4.7", json!({}));
        claude.connection.enable_caching = true;
        let mut claude_body = json!({});
        apply_openai_parameters(&mut claude_body, &claude);
        assert_eq!(claude_body["caching"], json!(true));
    }

    #[test]
    fn nanogpt_claude_and_gemini_keep_requested_reasoning_effort() {
        for model in ["anthropic/claude-opus-4.7", "google/gemini-4-argon"] {
            let request = request_for("nanogpt", model, json!({ "reasoningEffort": "medium" }));
            let mut body = json!({});

            apply_openai_parameters(&mut body, &request);

            assert_eq!(body["reasoning_effort"], json!("medium"), "model {model}");
        }
    }

    #[test]
    fn gemini_openai_compatible_bodies_send_high_for_xhigh_and_maximum() {
        for provider in ["nanogpt", "custom"] {
            for effort in ["xhigh", "maximum"] {
                let request = request_for(
                    provider,
                    "google/gemini-4-argon",
                    json!({ "reasoningEffort": effort }),
                );
                let mut body = json!({});

                apply_openai_parameters(&mut body, &request);

                assert_eq!(
                    body["reasoning_effort"],
                    json!("high"),
                    "{provider} {effort}"
                );
            }
        }
    }

    #[test]
    fn nanogpt_older_gemini_keeps_no_reasoning_effort() {
        for model in ["google/gemini-2.0-flash-001", "google/gemini-1.5-pro"] {
            let request = request_for("nanogpt", model, json!({ "reasoningEffort": "none" }));
            let mut body = json!({});

            apply_openai_parameters(&mut body, &request);

            assert_eq!(body["reasoning_effort"], json!("none"), "model {model}");
        }
    }

    #[tokio::test]
    async fn provider_http_client_redacts_query_secret() {
        let error = provider_http_client_for_url("ftp://example.test/models?key=sk-test-secret")
            .await
            .expect_err("disallowed URL should fail");

        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains("[REDACTED]"));
        assert!(!error.message.contains("sk-test-secret"));
    }

    #[test]
    fn provider_http_client_cache_reuses_identical_validated_targets() {
        let mut cache = ProviderHttpClientCache::default();
        let addresses = ["93.184.216.34:443"
            .parse()
            .expect("public provider address parses")];
        let key = ProviderHttpClientCacheKey::new(
            Some("example.test"),
            Some(&addresses),
            Duration::from_secs(120),
        );
        let now = std::time::Instant::now();
        let mut builds = 0;

        cache
            .get_or_try_insert_with(key.clone(), now, || {
                builds += 1;
                Ok(reqwest::Client::new())
            })
            .expect("first client build succeeds");
        cache
            .get_or_try_insert_with(key, now, || {
                builds += 1;
                Ok(reqwest::Client::new())
            })
            .expect("cached client lookup succeeds");

        assert_eq!(builds, 1);
    }

    #[test]
    fn provider_http_client_cache_separates_address_sets_and_timeouts() {
        let mut cache = ProviderHttpClientCache::default();
        let first_addresses = ["93.184.216.34:443"
            .parse()
            .expect("first public provider address parses")];
        let second_addresses = ["93.184.216.35:443"
            .parse()
            .expect("second public provider address parses")];
        let now = std::time::Instant::now();
        let mut builds = 0;

        for key in [
            ProviderHttpClientCacheKey::new(
                Some("example.test"),
                Some(&first_addresses),
                Duration::from_secs(120),
            ),
            ProviderHttpClientCacheKey::new(
                Some("example.test"),
                Some(&second_addresses),
                Duration::from_secs(120),
            ),
            ProviderHttpClientCacheKey::new(
                Some("example.test"),
                Some(&second_addresses),
                Duration::from_secs(600),
            ),
        ] {
            cache
                .get_or_try_insert_with(key, now, || {
                    builds += 1;
                    Ok(reqwest::Client::new())
                })
                .expect("client build succeeds");
        }

        assert_eq!(builds, 3);
    }

    #[test]
    fn provider_http_client_cache_expires_idle_clients() {
        let mut cache = ProviderHttpClientCache::default();
        let key =
            ProviderHttpClientCacheKey::new(Some("example.test"), None, Duration::from_secs(120));
        let now = std::time::Instant::now();
        let mut builds = 0;

        cache
            .get_or_try_insert_with(key.clone(), now, || {
                builds += 1;
                Ok(reqwest::Client::new())
            })
            .expect("first client build succeeds");
        cache
            .get_or_try_insert_with(key, now + PROVIDER_HTTP_CLIENT_CACHE_TTL, || {
                builds += 1;
                Ok(reqwest::Client::new())
            })
            .expect("expired client rebuild succeeds");

        assert_eq!(builds, 2);
    }

    #[test]
    fn provider_http_client_cache_evicts_past_its_capacity() {
        let mut cache = ProviderHttpClientCache::default();
        let now = std::time::Instant::now();

        for host_index in 0..=PROVIDER_HTTP_CLIENT_CACHE_CAPACITY {
            let host = format!("provider-{host_index}.example.test");
            let key = ProviderHttpClientCacheKey::new(Some(&host), None, Duration::from_secs(120));
            cache
                .get_or_try_insert_with(key, now, || Ok(reqwest::Client::new()))
                .expect("client build succeeds");
        }

        assert_eq!(cache.clients.len(), PROVIDER_HTTP_CLIENT_CACHE_CAPACITY);
    }

    #[test]
    fn provider_http_client_policy_blocks_private_dns_answers() {
        let url = reqwest::Url::parse("https://public-looking.example.test/v1/chat/completions")
            .expect("test URL should parse");
        let error = validate_provider_resolved_addresses(
            &url,
            false,
            vec![
                "10.0.0.1:443".parse().expect("private address parses"),
                "[::ffff:10.0.0.1]:443"
                    .parse()
                    .expect("mapped private address parses"),
            ],
        )
        .expect_err("private DNS answers should be rejected");

        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains(PROVIDER_LOCAL_URLS_ENABLED_FLAG));
    }

    #[test]
    fn provider_http_client_policy_blocks_loopback_dns_answers() {
        let url = reqwest::Url::parse("https://public-looking.example.test/v1/chat/completions")
            .expect("test URL should parse");
        let error = validate_provider_resolved_addresses(
            &url,
            false,
            vec![
                "127.0.0.1:443".parse().expect("loopback address parses"),
                "[::1]:443".parse().expect("IPv6 loopback address parses"),
                "[::ffff:127.0.0.1]:443"
                    .parse()
                    .expect("mapped loopback address parses"),
            ],
        )
        .expect_err("loopback DNS answers should be rejected");

        assert_eq!(error.code, "invalid_input");
        assert!(error.message.contains(PROVIDER_LOCAL_URLS_ENABLED_FLAG));
    }

    #[tokio::test]
    async fn provider_http_client_policy_keeps_literal_loopback_allowed() {
        for url in [
            "http://127.0.0.1:11434/api/chat",
            "http://localhost:11434/api/chat",
            "http://[::ffff:127.0.0.1]:11434/api/chat",
        ] {
            let url = reqwest::Url::parse(url).expect("test URL should parse");
            let allowed = validate_provider_url_resolution(&url, false)
                .await
                .expect("literal loopback host should keep local provider allowance");

            assert!(allowed.is_none());
        }
    }

    #[tokio::test]
    async fn provider_request_times_out_waiting_for_response_headers() {
        let url = serve_delayed_response_headers(Duration::from_millis(250)).await;
        let request = provider_http_client_for_url(&url)
            .await
            .expect("loopback test provider URL should be allowed")
            .get(&url);

        let error = send_provider_request_with_timeout(
            request,
            "llm_network_error",
            Duration::from_millis(25),
        )
        .await
        .expect_err("slow provider headers should time out");

        assert_eq!(error.code, "llm_network_error");
        assert_eq!(
            error.message,
            "The model didn't start answering within a second. Retry, or check that the provider is up."
        );
    }

    #[test]
    fn non_stream_completions_can_wait_longer_than_stream_idle_timeout() {
        assert!(provider_non_stream_read_timeout() > provider_stream_idle_timeout("openai"));
    }

    #[tokio::test]
    async fn openai_compatible_complete_rich_preserves_result_metadata() {
        let url = serve_response(
            "200 OK",
            "application/json",
            br#"{"choices":[{"finish_reason":"tool_calls","message":{"content":"Need a roll.","tool_calls":[{"id":"call_1","function":{"name":"roll_dice","arguments":"{\"notation\":\"1d20\"}"}}]}}],"usage":{"prompt_tokens":11,"completion_tokens":7}}"#.to_vec(),
        )
        .await;
        let mut request = request_for("openai", "gpt-4o", json!({}));
        request.connection.base_url = url;
        request.messages = vec![test_message("user", "Roll.")];

        let completion = complete_openai_compatible_rich(request)
            .await
            .expect("rich completion should parse");

        assert_eq!(completion.content, "Need a roll.");
        assert_eq!(completion.finish_reason.as_deref(), Some("tool_calls"));
        assert_eq!(
            completion.usage.as_ref().unwrap()["prompt_tokens"],
            json!(11)
        );
        assert_eq!(completion.tool_calls[0]["id"], json!("call_1"));
        assert_eq!(
            completion.tool_calls[0]["function"]["name"],
            json!("roll_dice")
        );
    }

    #[test]
    fn openai_chatgpt_rich_completion_marks_tool_calls_finish() {
        let mut collector = ChatGptResponsesRichCollector::default();
        collector.ingest_event(&json!({
            "type": "token",
            "text": "Need a roll."
        }));
        collector.ingest_event(&json!({
            "type": "tool_call",
            "data": {
                "id": "fc_1",
                "name": "roll_dice",
                "arguments": "{\"notation\":\"1d20\"}",
                "function": {
                    "name": "roll_dice",
                    "arguments": "{\"notation\":\"1d20\"}"
                }
            }
        }));

        let completion = collector
            .into_completion()
            .expect("tool-call completion should parse");

        assert_eq!(completion.content, "Need a roll.");
        assert_eq!(completion.finish_reason.as_deref(), Some("tool_calls"));
        assert_eq!(completion.tool_calls[0]["id"], json!("fc_1"));
    }

    #[test]
    fn openai_chatgpt_rich_completion_keeps_completed_for_text_only() {
        let mut collector = ChatGptResponsesRichCollector::default();
        collector.ingest_event(&json!({
            "type": "token",
            "text": "Done."
        }));

        let completion = collector
            .into_completion()
            .expect("text-only completion should parse");

        assert_eq!(completion.content, "Done.");
        assert_eq!(completion.finish_reason.as_deref(), Some("completed"));
        assert!(completion.tool_calls.is_empty());
    }

    #[test]
    fn claude_subscription_output_rich_preserves_usage_metadata() {
        let completion = parse_claude_subscription_output_rich(
            r#"{"type":"result","subtype":"success","result":"OK","usage":{"input_tokens":10,"output_tokens":2},"fast_mode_state":"off","modelUsage":{"claude-sonnet-4-5":{"input_tokens":10,"output_tokens":2}}}"#,
            "claude-sonnet-4-5",
        )
        .expect("Claude subscription result should parse");

        assert_eq!(completion.content, "OK");
        assert_eq!(completion.finish_reason.as_deref(), Some("success"));
        let usage = completion.usage.expect("usage should be preserved");
        assert_eq!(usage["input_tokens"], json!(10));
        assert_eq!(
            usage["modelUsage"]["claude-sonnet-4-5"]["output_tokens"],
            json!(2)
        );
        assert_eq!(usage["fastModeState"], json!("off"));
    }

    #[test]
    fn google_vertex_default_base_uses_aiplatform_endpoint() {
        assert_eq!(
            base_url("google_vertex", ""),
            "https://us-central1-aiplatform.googleapis.com/v1/projects/YOUR_PROJECT_ID/locations/us-central1"
        );
        assert_eq!(
            google_vertex_endpoint(
                "https://us-central1-aiplatform.googleapis.com/v1/projects/demo/locations/us-central1/publishers/google/models",
                "gemini-2.5-pro",
                "generateContent",
            ),
            "https://us-central1-aiplatform.googleapis.com/v1/projects/demo/locations/us-central1/publishers/google/models/gemini-2.5-pro:generateContent"
        );
    }

    #[test]
    fn google_linkapi_console_hosts_normalize_to_api_host() {
        assert_eq!(
            normalize_google_base_url("https://home.linkapi.ai".to_string()),
            "https://api.linkapi.ai"
        );
        assert_eq!(
            normalize_google_base_url("https://www.linkapi.ai/v1beta".to_string()),
            "https://api.linkapi.ai/v1beta"
        );
    }

    #[test]
    fn google_stream_endpoint_uses_sse_stream_generate_content() {
        let request = request_for("google", "gemini-3.5-flash", json!({}));

        assert_eq!(
            google_endpoint(&request, "streamGenerateContent", true),
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:streamGenerateContent?key=&alt=sse"
        );
    }

    #[test]
    fn google_linkapi_stream_endpoint_uses_api_host_and_sse() {
        let mut request = request_for("google", "gemini-3.5-flash", json!({}));
        request.connection.base_url = "https://home.linkapi.ai".to_string();

        assert_eq!(
            google_endpoint(&request, "streamGenerateContent", true),
            "https://api.linkapi.ai/v1beta/models/gemini-3.5-flash:streamGenerateContent?key=&alt=sse"
        );
    }

    #[test]
    fn provider_http_error_preserves_text_error_body() {
        let details = provider_error_details_from_text("error code: 1033");
        let error = provider_http_error(
            reqwest::StatusCode::from_u16(530).expect("530 should be a valid status"),
            details,
        );

        assert_eq!(error.code, "llm_provider_error");
        assert!(error.message.contains("error code: 1033"));
    }

    #[test]
    fn provider_http_error_redacts_sensitive_error_body() {
        let details = provider_error_details_from_text(
            r#"{"error":{"message":"Invalid API key sk-test-secret"},"api_key":"sk-test-secret","usage":{"input_tokens":12}}"#,
        );
        let error = provider_http_error(reqwest::StatusCode::UNAUTHORIZED, details);

        assert_eq!(error.code, "llm_provider_error");
        assert!(error.message.contains("[REDACTED]"));
        assert!(!error.message.contains("sk-test-secret"));
        let details = error.details.expect("provider details should be attached");
        assert_eq!(details["api_key"], "[REDACTED]");
        assert_eq!(details["usage"]["input_tokens"], 12);
        assert!(!details.to_string().contains("sk-test-secret"));
    }

    #[tokio::test]
    async fn oversized_llm_error_body_preserves_provider_status() {
        let url = serve_response(
            "429 Too Many Requests",
            "text/plain",
            vec![b'x'; PROVIDER_RESPONSE_MAX_BYTES + 1024],
        )
        .await;
        let response = response_from_url(url).await;
        let error = parse_json_response(response, |json| Some(json.to_string()))
            .await
            .expect_err("oversized provider error should stay status-bearing");

        assert_eq!(error.code, "llm_provider_error");
        assert!(error
            .message
            .contains("Provider returned HTTP 429 Too Many Requests"));
        assert!(!error.message.contains("exceeds"));
        assert!(error.message.len() < 700);
    }

    #[tokio::test]
    async fn chunked_llm_error_body_is_bounded_redacted_and_status_bearing() {
        let url = serve_chunked_response(
            "401 Unauthorized",
            "text/plain",
            vec![
                b"bad key sk-test-secret ".to_vec(),
                vec![b'x'; PROVIDER_RESPONSE_MAX_BYTES + 1024],
            ],
        )
        .await;
        let response = response_from_url(url).await;
        let error_body = read_error_response_details(response)
            .await
            .expect("chunked provider error details should read bounded diagnostic");
        let error = provider_http_error(reqwest::StatusCode::UNAUTHORIZED, error_body);

        assert_eq!(error.code, "llm_provider_error");
        assert!(error
            .message
            .contains("Provider returned HTTP 401 Unauthorized"));
        assert!(error.message.contains("[REDACTED]"));
        assert!(!error.message.contains("sk-test-secret"));
        assert!(!error.message.contains("exceeds"));
        assert!(error.message.len() < 700);
    }

    #[test]
    fn google_top_k_zero_is_not_sent() {
        let mut request = request_for("google", "gemini-2.5-flash", json!({ "topK": 0 }));
        assert!(should_send_top_k(&request));
        assert!(param_i64(&request.parameters, &["topK", "top_k"])
            .filter(|value| *value > 0)
            .is_none());
        request.parameters = json!({ "topK": 40 });
        assert_eq!(
            param_i64(&request.parameters, &["topK", "top_k"]).filter(|value| *value > 0),
            Some(40)
        );
    }

    #[test]
    fn gemini_3_thinking_config_sends_thinking_only_shape() {
        let config = google_thinking_config(
            "gemini-3-pro",
            &json!({ "reasoningEffort": "medium" }),
            4096,
        )
        .expect("Gemini 3 reasoning effort should create thinking config");
        assert_eq!(config["thinkingLevel"], json!("medium"));
        assert_eq!(config["includeThoughts"], json!(true));

        let flash_config = google_thinking_config(
            "gemini-3.5-flash",
            &json!({ "reasoningEffort": "minimal" }),
            4096,
        )
        .expect("Gemini 3.5 Flash minimal effort should create thinking config");
        assert_eq!(flash_config["thinkingLevel"], json!("minimal"));

        let pro_config = google_thinking_config(
            "gemini-3.1-pro-preview",
            &json!({ "reasoningEffort": "minimal" }),
            4096,
        )
        .expect("Gemini 3.1 Pro should clamp minimal effort to a supported level");
        assert_eq!(pro_config["thinkingLevel"], json!("low"));
    }

    #[test]
    fn gemini_25_thinking_budget_is_capped_by_visible_output_tokens() {
        let config = google_thinking_config(
            "gemini-2.5-flash",
            &json!({ "reasoningEffort": "high" }),
            4096,
        )
        .expect("Gemini 2.5 reasoning effort should create thinking config");

        assert_eq!(config["thinkingBudget"], json!(2048));
        assert_eq!(config["includeThoughts"], json!(true));
    }

    #[test]
    fn gemini_25_thinking_budget_keeps_reasoning_for_low_output_caps() {
        let pro_minimal = google_thinking_config(
            "gemini-2.5-pro",
            &json!({ "reasoningEffort": "minimal" }),
            512,
        )
        .expect("Gemini 2.5 Pro minimal effort should create thinking config");
        assert_eq!(pro_minimal["thinkingBudget"], json!(128));

        let high = google_thinking_config(
            "gemini-2.5-flash",
            &json!({ "reasoningEffort": "high" }),
            512,
        )
        .expect("Gemini 2.5 high effort should retain a nonzero thinking budget");
        assert_eq!(high["thinkingBudget"], json!(256));
    }

    #[test]
    fn gemini_35_flash_uses_gemini_3_rules() {
        for model in [
            "gemini-3.5-flash",
            "google/gemini-3.5-flash",
            "gemini-helium",
            "gemini-neon",
            "gemini-hydrogen",
            "google/gemini-4-helium",
            "[SP]gemini-helium",
        ] {
            assert!(is_gemini_model(model), "expected Gemini model: {model}");
            assert!(
                is_gemini_3_model(model),
                "expected Gemini 3+ model: {model}"
            );
        }
        assert!(!is_gemini_3_model("gemini-2.5-flash"));
        assert!(!is_gemini_3_model("google/gemini-2.0-flash-001"));
    }

    #[test]
    fn google_gemini_3_generation_config_keeps_max_tokens_and_strips_sampling() {
        let request = request_for(
            "google",
            "gemini-3.5-flash",
            json!({
                "maxTokens": 4096,
                "reasoningEffort": "high",
                "temperature": 0.8,
                "topP": 0.9,
                "topK": 40,
                "frequencyPenalty": 0.2,
                "presencePenalty": 0.3,
                "stop": ["</END>"],
                "customParameters": {
                    "generationConfig": {
                        "candidateCount": 2,
                        "topP": 0.4,
                        "responseMimeType": "application/json"
                    },
                    "safetySettings": [
                        {
                            "category": "HARM_CATEGORY_HARASSMENT",
                            "threshold": "BLOCK_ONLY_HIGH"
                        }
                    ]
                }
            }),
        );
        let body = google_generate_body(&request);
        let config = &body["generationConfig"];

        assert_eq!(config["maxOutputTokens"], json!(4096));
        assert_eq!(config["thinkingConfig"]["thinkingLevel"], json!("high"));
        assert_eq!(config["thinkingConfig"]["includeThoughts"], json!(true));
        assert!(config.get("temperature").is_none());
        assert!(config.get("topP").is_none());
        assert!(config.get("topK").is_none());
        assert!(config.get("candidateCount").is_none());
        assert_eq!(config["frequencyPenalty"], json!(0.2));
        assert_eq!(config["presencePenalty"], json!(0.3));
        assert_eq!(config["stopSequences"], json!(["</END>"]));
        assert_eq!(config["responseMimeType"], json!("application/json"));
        assert_eq!(
            body["safetySettings"][0]["category"],
            json!("HARM_CATEGORY_HARASSMENT")
        );
    }

    #[test]
    fn custom_gemini_openai_body_defaults_json_requests_to_no_reasoning() {
        let request = request_for(
            "custom",
            "gemini-3.5-flash",
            json!({
                "responseFormat": "json_object"
            }),
        );
        let mut body = json!({});

        apply_openai_parameters(&mut body, &request);

        assert_eq!(body["reasoning_effort"], json!("none"));
        assert_eq!(body["response_format"], json!({ "type": "json_object" }));
    }

    #[test]
    fn custom_gemini_openai_body_preserves_explicit_reasoning_effort() {
        let request = request_for(
            "custom",
            "gemini-3.5-flash",
            json!({
                "reasoningEffort": "low",
                "responseFormat": "json_object"
            }),
        );
        let mut body = json!({});

        apply_openai_parameters(&mut body, &request);

        assert_eq!(body["reasoning_effort"], json!("low"));
    }

    #[test]
    fn custom_gemini_2_5_openai_body_omits_unsupported_no_reasoning_effort() {
        let request = request_for(
            "custom",
            "gemini-2.5-flash",
            json!({
                "reasoningEffort": "none",
                "responseFormat": "json_object"
            }),
        );
        let mut body = json!({});

        apply_openai_parameters(&mut body, &request);

        assert!(body.get("reasoning_effort").is_none());
        assert_eq!(body["response_format"], json!({ "type": "json_object" }));
    }

    #[test]
    fn nanogpt_gemini_2_5_openai_body_omits_unsupported_no_reasoning_effort() {
        let request = request_for(
            "nanogpt",
            "gemini-2.5-flash",
            json!({
                "reasoningEffort": "none",
                "responseFormat": "json_object"
            }),
        );
        let mut body = json!({});

        apply_openai_parameters(&mut body, &request);

        assert!(body.get("reasoning_effort").is_none());
        assert_eq!(body["response_format"], json!({ "type": "json_object" }));
    }

    #[test]
    fn nanogpt_gemini_2_5_openai_body_strips_custom_no_reasoning_effort_passthrough() {
        let request = request_for(
            "nanogpt",
            "gemini-2.5-flash",
            json!({
                "customParameters": {
                    "reasoning_effort": "none"
                }
            }),
        );
        let mut body = json!({});

        apply_openai_parameters(&mut body, &request);

        assert!(body.get("reasoning_effort").is_none());
    }

    #[test]
    fn custom_non_gemini_openai_body_does_not_add_reasoning_effort() {
        let request = request_for(
            "custom",
            "llama-3.1-70b",
            json!({ "responseFormat": "json_object" }),
        );
        let mut body = json!({});

        apply_openai_parameters(&mut body, &request);

        assert!(body.get("reasoning_effort").is_none());
    }

    #[test]
    fn openai_responses_body_strips_sampling_for_restricted_models() {
        let request = request_for(
            "openai",
            "anthropic/claude-opus-4-7",
            json!({
                "reasoningEffort": "high",
                "temperature": 0.8,
                "topP": 0.9,
                "customParameters": {
                    "temperature": 0.4,
                    "top_p": 0.5
                }
            }),
        );

        let body = build_openai_responses_body(&request, false);

        assert!(body.get("temperature").is_none());
        assert!(body.get("top_p").is_none());
        assert_eq!(body["reasoning"]["effort"], json!("high"));
    }

    #[test]
    fn openai_responses_body_keeps_temperature_for_supported_models() {
        let request = request_for(
            "openai",
            "gpt-4o",
            json!({
                "temperature": 0.8,
                "topP": 0.9
            }),
        );

        let body = build_openai_responses_body(&request, false);

        assert_eq!(body["temperature"], json!(0.8));
        assert_eq!(body["top_p"], json!(0.9));
    }

    #[test]
    fn openai_responses_body_strips_sampling_while_reasoning() {
        let sampling = json!({
            "temperature": 0.8,
            "topP": 0.9,
            "customParameters": { "temperature": 0.4, "top_p": 0.5, "top_logprobs": 3 }
        });
        let with_effort = |model: &str, effort: Option<&str>| {
            let mut parameters = sampling.clone();
            if let Some(effort) = effort {
                parameters["reasoningEffort"] = json!(effort);
            }
            build_openai_responses_body(&request_for("openai", model, parameters), false)
        };

        // Reasoning on: an explicit effort, or a model that always reasons.
        for body in [
            with_effort("gpt-5.2", Some("medium")),
            with_effort("gpt-5", None),
            with_effort("o4-mini", None),
            with_effort("gpt-5.1-codex", None),
        ] {
            assert!(body.get("temperature").is_none(), "{body}");
            assert!(body.get("top_p").is_none(), "{body}");
            assert!(body.get("top_logprobs").is_none(), "{body}");
        }

        // GPT-5.1 and later default to no reasoning, and "none" switches it off.
        for body in [
            with_effort("gpt-5.2", Some("none")),
            with_effort("gpt-5.1", None),
        ] {
            assert_eq!(body["temperature"], json!(0.8), "{body}");
            assert_eq!(body["top_p"], json!(0.9), "{body}");
            assert_eq!(body["top_logprobs"], json!(3), "{body}");
        }
    }

    #[test]
    fn openai_compatible_content_reads_gemini_parts_object() {
        let message = json!({
            "content": {
                "parts": [
                    { "text": "visible " },
                    { "text": "private thought", "thought": true },
                    { "text": "answer" }
                ]
            }
        });

        assert_eq!(assistant_message_text(&message), "visible answer");
        assert_eq!(
            content_thinking_text(&message["content"]),
            "private thought"
        );
    }

    #[test]
    fn google_candidate_text_preserves_all_visible_parts() {
        let candidate = json!({
            "content": {
                "parts": [
                    { "text": "visible " },
                    { "text": "private thought", "thought": true },
                    { "text": "answer" }
                ]
            }
        });

        assert_eq!(
            google_candidate_text(&candidate).as_deref(),
            Some("visible answer")
        );
    }

    #[test]
    fn empty_completion_with_hidden_reasoning_tokens_reports_reasoning_exhaustion() {
        let openai_hidden = parse_openai_completion_json(json!({
            "choices": [{
                "finish_reason": "length",
                "message": { "role": "assistant", "content": "" }
            }],
            "usage": {
                "completion_tokens": 1800,
                "completion_tokens_details": { "reasoning_tokens": 1800 }
            }
        }))
        .expect_err("hidden reasoning exhaustion should return an error");
        assert!(openai_hidden
            .message
            .contains("Provider returned reasoning but no final assistant text"));

        let openai_empty = parse_openai_completion_json(json!({
            "choices": [{
                "finish_reason": "stop",
                "message": { "role": "assistant", "content": "" }
            }],
            "usage": { "completion_tokens": 0 }
        }))
        .expect_err("empty reply without reasoning should return an error");
        assert!(openai_empty
            .message
            .contains("Provider response did not contain assistant text or tool calls"));

        let google_thoughts = parse_google_completion_json(json!({
            "candidates": [{
                "finishReason": "MAX_TOKENS",
                "content": { "parts": [{ "text": "thinking...", "thought": true }] }
            }],
            "usageMetadata": { "thoughtsTokenCount": 1800 }
        }))
        .expect_err("Gemini thoughts-only candidate should return an error");
        assert!(google_thoughts
            .message
            .contains("Provider returned reasoning but no final assistant text"));
    }

    #[test]
    fn google_stream_sse_emits_thinking_tokens_and_usage() {
        let mut emitted = Vec::new();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        let status = process_google_sse_block(
            r#"data: {"candidates":[{"content":{"parts":[{"text":"pondering","thought":true},{"text":"hello"}]}}],"usageMetadata":{"promptTokenCount":1,"candidatesTokenCount":2,"totalTokenCount":3}}"#,
            &mut emit,
        )
        .expect("Gemini stream block should parse");

        assert_eq!(emitted[0]["type"], json!("usage"));
        assert_eq!(
            emitted[1],
            json!({ "type": "thinking", "text": "pondering", "data": "pondering" })
        );
        assert_eq!(
            emitted[2],
            json!({ "type": "token", "text": "hello", "data": "hello" })
        );
        assert_eq!(status, SseBlockStatus::Continue);
    }

    #[test]
    fn google_stream_finish_reason_is_terminal_after_tokens() {
        let mut emitted = Vec::new();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        let status = process_google_sse_block(
            r#"data: {"candidates":[{"content":{"parts":[{"text":"hello"}]},"finishReason":"STOP"}]}"#,
            &mut emit,
        )
        .expect("Gemini terminal block should parse");

        assert_eq!(status, SseBlockStatus::Complete);
        assert_eq!(
            emitted[0],
            json!({ "type": "token", "text": "hello", "data": "hello" })
        );
    }

    #[test]
    fn google_stream_finish_reason_is_terminal_without_parts() {
        let mut emitted = Vec::new();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        let status = process_google_sse_block(
            r#"data: {"candidates":[{"finishReason":"STOP"}],"usageMetadata":{"totalTokenCount":3}}"#,
            &mut emit,
        )
        .expect("Gemini terminal metadata block should parse");

        assert_eq!(status, SseBlockStatus::Complete);
        assert_eq!(
            emitted[0],
            json!({ "type": "usage", "data": { "totalTokenCount": 3 } })
        );
    }

    #[test]
    fn google_stream_max_tokens_finish_reason_is_terminal_after_tokens() {
        let mut emitted = Vec::new();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        let status = process_google_sse_block(
            r#"data: {"candidates":[{"content":{"parts":[{"text":"Above the Skyport, the great brass heating lens lets out a wet,"}]},"finishReason":"MAX_TOKENS"}]}"#,
            &mut emit,
        )
        .expect("Gemini MAX_TOKENS finish reason should complete after delivered text");

        assert_eq!(status, SseBlockStatus::Complete);
        assert_eq!(
            emitted[0],
            json!({ "type": "token", "text": "Above the Skyport, the great brass heating lens lets out a wet,", "data": "Above the Skyport, the great brass heating lens lets out a wet," })
        );
    }

    #[test]
    fn google_stream_allowed_finish_reports_its_stop_reason() {
        for reason in ["STOP", "MAX_TOKENS"] {
            let mut emitted = Vec::new();
            let mut emit = |value: Value| {
                emitted.push(value);
                Ok(())
            };

            let status = process_google_sse_block(
                &format!(
                    r#"data: {{"candidates":[{{"content":{{"parts":[{{"text":"hello"}}]}},"finishReason":"{reason}"}}]}}"#
                ),
                &mut emit,
            )
            .expect("Gemini terminal block should parse");

            assert_eq!(status, SseBlockStatus::Complete);
            assert_eq!(
                emitted.last(),
                Some(&json!({ "type": "provider_metadata", "data": { "stopReason": reason } }))
            );
            assert!(emitted
                .iter()
                .all(|event| event.pointer("/data/finishReason").is_none()));
        }
    }

    #[test]
    fn google_stream_blocked_finish_keeps_its_finish_reason_in_the_error_details() {
        let mut emitted = Vec::new();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        let error = process_google_sse_block(
            r#"data: {"candidates":[{"content":{"parts":[{"text":"The door"}]},"finishReason":"SAFETY"}]}"#,
            &mut emit,
        )
        .expect_err("a blocked Gemini finish should fail");

        assert_eq!(error.code, "llm_stream_incomplete");
        assert_eq!(error.details, Some(json!({ "finishReason": "SAFETY" })));
        assert_eq!(
            emitted,
            [json!({ "type": "token", "text": "The door", "data": "The door" })]
        );
    }

    #[test]
    fn google_stream_requires_terminal_event() {
        let error = ensure_google_stream_completed(false)
            .expect_err("abrupt Gemini stream close should fail");

        assert_eq!(error.code, "llm_stream_incomplete");
        assert!(error
            .message
            .contains("ended before Gemini sent a finish reason"));
    }

    #[test]
    fn sse_stream_buffer_cap_rejects_boundaryless_stream() {
        let at_limit = "x".repeat(PROVIDER_RESPONSE_MAX_BYTES);
        assert!(ensure_sse_buffer_within_limit(&at_limit).is_ok());

        let over_limit = "x".repeat(PROVIDER_RESPONSE_MAX_BYTES + 1);
        let error = ensure_sse_buffer_within_limit(&over_limit)
            .expect_err("un-terminated SSE buffer over the cap should abort the stream");
        assert_eq!(error.code, "llm_stream_error");
    }

    #[test]
    fn sse_block_splitter_handles_lf_and_crlf_boundaries() {
        let mut buffer = "data: {\"a\":1}\r\n\r\ndata: {\"b\":2}\n\npartial".to_string();

        assert_eq!(
            take_sse_block(&mut buffer),
            Some("data: {\"a\":1}".to_string())
        );
        assert_eq!(
            take_sse_block(&mut buffer),
            Some("data: {\"b\":2}".to_string())
        );
        assert_eq!(take_sse_block(&mut buffer), None);
        assert_eq!(buffer, "partial");
    }

    #[test]
    fn openrouter_claude_opus_adaptive_model_strips_sampling_parameters() {
        let request = request_for(
            "openrouter",
            "anthropic/claude-opus-4-7",
            json!({
                "temperature": 0.8,
                "topP": 0.9,
                "topK": 40,
                "frequencyPenalty": 0.2,
                "presencePenalty": 0.3,
                "customParameters": { "top_p": 0.5, "temperature": 0.4 }
            }),
        );
        let mut body = json!({});
        apply_openai_parameters(&mut body, &request);

        assert!(!should_send_temperature(&request));
        assert!(body.get("top_p").is_none());
        assert!(body.get("top_k").is_none());
        assert!(body.get("frequency_penalty").is_none());
        assert!(body.get("presence_penalty").is_none());
        assert!(body.get("temperature").is_none());
    }

    #[test]
    fn openrouter_claude_mythos_5_strips_sampling_parameters() {
        let request = request_for(
            "openrouter",
            "anthropic/claude-mythos-5",
            json!({
                "temperature": 0.8,
                "topP": 0.9,
                "topK": 40,
                "frequencyPenalty": 0.2,
                "presencePenalty": 0.3,
                "customParameters": { "top_p": 0.5, "temperature": 0.4 }
            }),
        );
        let mut body = json!({});
        apply_openai_parameters(&mut body, &request);

        assert!(!should_send_temperature(&request));
        assert!(body.get("top_p").is_none());
        assert!(body.get("top_k").is_none());
        assert!(body.get("frequency_penalty").is_none());
        assert!(body.get("presence_penalty").is_none());
        assert!(body.get("temperature").is_none());
    }

    #[test]
    fn anthropic_adaptive_thinking_model_detection_matches_main_branch_rules() {
        assert!(supports_anthropic_adaptive_thinking("claude-fable-5"));
        assert!(supports_anthropic_adaptive_thinking(
            "anthropic/claude-fable-5"
        ));
        assert!(supports_anthropic_adaptive_thinking("claude-mythos-5"));
        assert!(supports_anthropic_adaptive_thinking(
            "anthropic/claude-mythos-5"
        ));
        assert!(supports_anthropic_adaptive_thinking("claude-opus-4-8"));
        assert!(supports_anthropic_adaptive_thinking("claude-opus-4-7"));
        assert!(supports_anthropic_adaptive_thinking("claude-opus-4-6"));
        assert!(supports_anthropic_adaptive_thinking("claude-opus-5-6"));
        assert!(supports_anthropic_adaptive_thinking("claude-sonnet-4-6"));
        assert!(is_anthropic_sampling_restricted_model(
            "anthropic/claude-fable-5"
        ));
        assert!(is_anthropic_sampling_restricted_model(
            "anthropic/claude-mythos-5"
        ));
        assert!(!supports_anthropic_adaptive_thinking("claude-sonnet-4-5"));
        assert!(!supports_anthropic_adaptive_thinking(
            "claude-opus-4-20250514"
        ));
    }

    #[test]
    fn anthropic_cache_disabled_preserves_joined_system_and_text_content_shapes() {
        let mut request = request_for("anthropic", "claude-test", json!({}));
        request.messages = vec![
            test_message("system", "First instruction."),
            test_message("system", "Second instruction."),
            test_message("user", "Hello."),
        ];

        let body = build_anthropic_body(&request, false);

        assert_eq!(
            body["system"],
            json!("First instruction.\n\nSecond instruction.")
        );
        assert_eq!(body["messages"][0]["content"], json!("Hello."));
        assert!(!body.to_string().contains("cache_control"));
    }

    #[test]
    fn anthropic_cache_enabled_marks_last_system_text_block() {
        let mut request = request_for("anthropic", "claude-test", json!({}));
        request.connection.enable_caching = true;
        request.messages = vec![
            test_message("system", "First instruction."),
            test_message("system", "Second instruction."),
        ];

        let body = build_anthropic_body(&request, false);

        assert_eq!(
            body["system"],
            json!([
                { "type": "text", "text": "First instruction." },
                {
                    "type": "text",
                    "text": "Second instruction.",
                    "cache_control": { "type": "ephemeral" }
                }
            ])
        );
    }

    #[test]
    fn anthropic_cache_depth_zero_marks_newest_non_system_message() {
        let mut request = request_for("anthropic", "claude-test", json!({}));
        request.connection.enable_caching = true;
        request.connection.caching_at_depth = Some(0);
        request.messages = vec![
            test_message("user", "Older."),
            test_message("assistant", "Newest."),
        ];

        let body = build_anthropic_body(&request, false);

        assert_eq!(body["messages"][0]["content"], json!("Older."));
        assert_eq!(
            body["messages"][1]["content"],
            json!([{
                "type": "text",
                "text": "Newest.",
                "cache_control": { "type": "ephemeral" }
            }])
        );
    }

    #[test]
    fn anthropic_cache_nonzero_and_default_depth_clamp_to_oldest_message() {
        let mut request = request_for("anthropic", "claude-test", json!({}));
        request.connection.enable_caching = true;
        request.connection.caching_at_depth = Some(1);
        request.messages = vec![
            test_message("user", "Oldest."),
            test_message("assistant", "Middle."),
            test_message("user", "Newest."),
        ];

        let body = build_anthropic_body(&request, false);
        assert_eq!(
            body["messages"][1]["content"],
            json!([{
                "type": "text",
                "text": "Middle.",
                "cache_control": { "type": "ephemeral" }
            }])
        );

        request.connection.caching_at_depth = Some(99);
        let clamped_body = build_anthropic_body(&request, false);
        assert_eq!(
            clamped_body["messages"][0]["content"],
            json!([{
                "type": "text",
                "text": "Oldest.",
                "cache_control": { "type": "ephemeral" }
            }])
        );

        request.connection.caching_at_depth = None;
        let default_depth_body = build_anthropic_body(&request, false);
        assert_eq!(
            default_depth_body["messages"][0]["content"],
            json!([{
                "type": "text",
                "text": "Oldest.",
                "cache_control": { "type": "ephemeral" }
            }])
        );
    }

    #[test]
    fn anthropic_cache_selected_image_message_retains_text_images_and_marks_final_block() {
        let mut request = request_for("anthropic", "claude-test", json!({}));
        request.connection.enable_caching = true;
        request.connection.caching_at_depth = Some(0);
        let mut message = test_message("user", "Describe this.");
        message.images = vec![
            "data:image/png;base64,aW1hZ2U=".to_string(),
            "not-a-data-url".to_string(),
        ];
        request.messages = vec![message];

        let body = build_anthropic_body(&request, false);

        assert_eq!(
            body["messages"][0]["content"],
            json!([
                { "type": "text", "text": "Describe this." },
                {
                    "type": "image",
                    "source": {
                        "type": "base64",
                        "media_type": "image/png",
                        "data": "aW1hZ2U="
                    },
                    "cache_control": { "type": "ephemeral" }
                }
            ])
        );
    }

    #[test]
    fn anthropic_cache_enabled_with_no_non_system_messages_marks_only_system() {
        let mut request = request_for("anthropic", "claude-test", json!({}));
        request.connection.enable_caching = true;
        request.messages = vec![test_message("system", "Only instruction.")];

        let body = build_anthropic_body(&request, false);

        assert_eq!(body["messages"], json!([]));
        assert_eq!(
            body["system"],
            json!([{
                "type": "text",
                "text": "Only instruction.",
                "cache_control": { "type": "ephemeral" }
            }])
        );
    }

    #[test]
    fn anthropic_budget_thinking_body_drops_temperature_and_top_k() {
        let request = request_for(
            "anthropic",
            "claude-sonnet-4-5",
            json!({
                "maxTokens": 600,
                "reasoningEffort": "low",
                "temperature": 0.8,
                "topP": 0.9,
                "topK": 40,
                "customParameters": { "temperature": 0.4, "top_k": 20 }
            }),
        );
        let body = build_anthropic_body(&request, false);

        assert_eq!(
            body["thinking"],
            json!({ "type": "enabled", "budget_tokens": 1024 })
        );
        assert_eq!(body["max_tokens"], json!(1624));
        assert!(body.get("temperature").is_none(), "{body}");
        assert!(body.get("top_k").is_none(), "{body}");
        // top_p below 0.95 is rejected while thinking.
        assert!(body.get("top_p").is_none(), "{body}");

        let mut allowed = request.clone();
        allowed.parameters["topP"] = json!(0.97);
        assert_eq!(build_anthropic_body(&allowed, false)["top_p"], json!(0.97));

        let mut no_thinking = request;
        no_thinking.parameters["reasoningEffort"] = json!("none");
        let body = build_anthropic_body(&no_thinking, false);
        assert!(body.get("thinking").is_none());
        assert_eq!(body["temperature"], json!(0.8));
        assert_eq!(body["top_k"], json!(40));
    }

    #[test]
    fn anthropic_fable_5_body_uses_adaptive_thinking_and_strips_sampling() {
        let request = request_for(
            "anthropic",
            "claude-fable-5",
            json!({
                "maxTokens": 4096,
                "reasoningEffort": "xhigh",
                "temperature": 0.8,
                "topP": 0.9,
                "topK": 40
            }),
        );
        let body = build_anthropic_body(&request, false);

        assert_eq!(body["model"], json!("claude-fable-5"));
        assert_eq!(body["max_tokens"], json!(4096));
        assert_eq!(
            body["thinking"],
            json!({ "type": "adaptive", "display": "summarized" })
        );
        assert_eq!(body["output_config"]["effort"], json!("xhigh"));
        assert!(body.get("temperature").is_none());
        assert!(body.get("top_p").is_none());
        assert!(body.get("top_k").is_none());
    }

    #[test]
    fn anthropic_mythos_5_body_uses_adaptive_thinking_and_strips_sampling() {
        let request = request_for(
            "anthropic",
            "claude-mythos-5",
            json!({
                "maxTokens": 64000,
                "reasoningEffort": "xhigh",
                "temperature": 0.8,
                "topP": 0.9,
                "topK": 40
            }),
        );
        let body = build_anthropic_body(&request, false);

        assert_eq!(body["model"], json!("claude-mythos-5"));
        assert_eq!(body["max_tokens"], json!(64000));
        assert_eq!(
            body["thinking"],
            json!({ "type": "adaptive", "display": "summarized" })
        );
        assert_eq!(body["output_config"]["effort"], json!("xhigh"));
        assert!(body.get("temperature").is_none());
        assert!(body.get("top_p").is_none());
        assert!(body.get("top_k").is_none());
    }

    #[test]
    fn anthropic_adaptive_thinking_respects_max_tokens_override() {
        let mut request = request_for(
            "anthropic",
            "claude-fable-5",
            json!({
                "maxTokens": 64000,
                "reasoningEffort": "maximum"
            }),
        );
        request.connection.max_tokens_override = Some(4096);
        let body = build_anthropic_body(&request, false);

        assert_eq!(body["max_tokens"], json!(4096));
        assert_eq!(
            body["thinking"],
            json!({ "type": "adaptive", "display": "summarized" })
        );
    }

    #[test]
    fn anthropic_opus_48_body_uses_adaptive_maximum_and_strips_sampling() {
        let request = request_for(
            "anthropic",
            "claude-opus-4-8",
            json!({
                "maxTokens": 64000,
                "reasoningEffort": "maximum",
                "temperature": 0.8,
                "topP": 0.9,
                "topK": 40,
                "showThoughts": true
            }),
        );
        let body = build_anthropic_body(&request, false);

        assert_eq!(body["model"], json!("claude-opus-4-8"));
        assert_eq!(body["max_tokens"], json!(64000));
        assert_eq!(
            body["thinking"],
            json!({ "type": "adaptive", "display": "summarized" })
        );
        assert_eq!(body["output_config"]["effort"], json!("max"));
        assert!(body.get("temperature").is_none());
        assert!(body.get("top_p").is_none());
        assert!(body.get("top_k").is_none());
    }

    #[test]
    fn anthropic_opus_48_body_requests_adaptive_thinking_without_effort() {
        let request = request_for(
            "anthropic",
            "claude-opus-4-8",
            json!({
                "maxTokens": 16000
            }),
        );
        let body = build_anthropic_body(&request, false);

        assert_eq!(body["max_tokens"], json!(16000));
        assert_eq!(
            body["thinking"],
            json!({ "type": "adaptive", "display": "summarized" })
        );
        assert!(body.get("output_config").is_none());
    }

    #[test]
    fn anthropic_opus_48_body_ignores_stale_show_thoughts_false() {
        let request = request_for(
            "anthropic",
            "claude-opus-4-8",
            json!({
                "maxTokens": 16000,
                "showThoughts": false
            }),
        );
        let body = build_anthropic_body(&request, false);

        assert_eq!(body["max_tokens"], json!(16000));
        assert_eq!(
            body["thinking"],
            json!({ "type": "adaptive", "display": "summarized" })
        );
        assert!(body.get("output_config").is_none());
    }

    #[test]
    fn anthropic_opus_48_stream_body_sets_stream_true() {
        let request = request_for(
            "anthropic",
            "claude-opus-4-8",
            json!({
                "reasoningEffort": "xhigh",
                "showThoughts": false
            }),
        );
        let body = build_anthropic_body(&request, true);

        assert_eq!(body["stream"], json!(true));
        assert_eq!(body["max_tokens"], json!(1024));
        assert_eq!(
            body["thinking"],
            json!({ "type": "adaptive", "display": "summarized" })
        );
        assert_eq!(body["output_config"]["effort"], json!("xhigh"));
    }

    #[test]
    fn anthropic_opus_48_stream_body_requests_summarized_thinking_by_default() {
        let request = request_for(
            "anthropic",
            "claude-opus-4-8",
            json!({
                "reasoningEffort": "high"
            }),
        );
        let body = build_anthropic_body(&request, true);

        assert_eq!(
            body["thinking"],
            json!({ "type": "adaptive", "display": "summarized" })
        );
    }

    #[test]
    fn anthropic_text_content_preserves_multiple_text_blocks() {
        let items = vec![
            json!({ "type": "thinking", "thinking": "hidden" }),
            json!({ "type": "text", "text": "First paragraph." }),
            json!({ "type": "redacted_thinking" }),
            json!({ "type": "text", "text": "Second paragraph." }),
        ];

        assert_eq!(
            anthropic_text_content(&items).as_deref(),
            Some("First paragraph.\n\nSecond paragraph.")
        );
    }

    #[test]
    fn anthropic_stream_sse_emits_usage_thinking_and_text_tokens() {
        let mut emitted = Vec::new();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        process_anthropic_sse_block(
            r#"event: message_start
data: {"type":"message_start","message":{"usage":{"input_tokens":3,"output_tokens":0}}}"#,
            &mut emit,
        )
        .expect("message_start should parse");
        process_anthropic_sse_block(
            r#"event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"pondering"}}"#,
            &mut emit,
        )
        .expect("thinking delta should parse");
        let status = process_anthropic_sse_block(
            r#"event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"hello"}}"#,
            &mut emit,
        )
        .expect("text delta should parse");

        assert_eq!(emitted[0]["type"], json!("usage"));
        assert_eq!(
            emitted[1],
            json!({ "type": "thinking", "text": "pondering", "data": "pondering" })
        );
        assert_eq!(
            emitted[2],
            json!({ "type": "token", "text": "hello", "data": "hello" })
        );
        assert_eq!(status, SseBlockStatus::Continue);
    }

    #[test]
    fn anthropic_stream_message_stop_is_terminal() {
        let mut emitted = Vec::new();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        let status = process_anthropic_sse_block(
            r#"event: message_stop
data: {"type":"message_stop"}"#,
            &mut emit,
        )
        .expect("message_stop should parse");

        assert_eq!(status, SseBlockStatus::Complete);
        assert!(emitted.is_empty());
    }

    #[test]
    fn anthropic_stream_message_delta_reports_its_stop_reason() {
        let mut emitted = Vec::new();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        let status = process_anthropic_sse_block(
            r#"event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"refusal","stop_sequence":null},"usage":{"output_tokens":7}}"#,
            &mut emit,
        )
        .expect("message_delta should parse");

        assert_eq!(status, SseBlockStatus::Continue);
        assert_eq!(emitted[0]["type"], json!("usage"));
        assert_eq!(
            emitted[1],
            json!({ "type": "provider_metadata", "data": { "stopReason": "refusal" } })
        );
        assert_eq!(emitted.len(), 2);
    }

    #[test]
    fn claude_subscription_stream_does_not_report_the_message_delta_stop_reason() {
        let (events, result) = claude_subscription_stream_events(
            &[
                r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}}"#,
                r#"{"type":"stream_event","event":{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}}"#,
                r#"{"type":"result","subtype":"success","is_error":false,"result":"Hi"}"#,
            ],
            claude_subscription_clean_exit(),
        );
        result.expect("stream should finish");
        assert!(events
            .iter()
            .all(|event| event["type"] != "provider_metadata"));
    }

    #[test]
    fn anthropic_stream_sse_emits_summarized_thinking_shape() {
        let mut emitted = Vec::new();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        process_anthropic_sse_block(
            r#"event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"","signature":""}}"#,
            &mut emit,
        )
        .expect("empty thinking block start should parse");
        process_anthropic_sse_block(
            r#"event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"summary chunk"}}"#,
            &mut emit,
        )
        .expect("summarized thinking delta should parse");
        process_anthropic_sse_block(
            r#"event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"opaque"}}"#,
            &mut emit,
        )
        .expect("signature delta should parse");
        process_anthropic_sse_block(
            r#"event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"answer"}}"#,
            &mut emit,
        )
        .expect("text delta should parse");

        assert_eq!(emitted.len(), 2);
        assert_eq!(
            emitted[0],
            json!({ "type": "thinking", "text": "summary chunk", "data": "summary chunk" })
        );
        assert_eq!(
            emitted[1],
            json!({ "type": "token", "text": "answer", "data": "answer" })
        );
    }

    #[test]
    fn anthropic_stream_sse_emits_thinking_when_delta_text_shape_varies() {
        let mut emitted = Vec::new();
        let mut emit = |value: Value| {
            emitted.push(value);
            Ok(())
        };

        process_anthropic_sse_block(
            r#"event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","text":"summary fallback"}}"#,
            &mut emit,
        )
        .expect("thinking delta text fallback should parse");
        process_anthropic_sse_block(
            r#"event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"thinking":"summary without type"}}"#,
            &mut emit,
        )
        .expect("thinking field without delta type should parse");

        assert_eq!(
            emitted,
            vec![
                json!({ "type": "thinking", "text": "summary fallback", "data": "summary fallback" }),
                json!({ "type": "thinking", "text": "summary without type", "data": "summary without type" })
            ]
        );
    }

    fn command_args(command: &Command) -> Vec<String> {
        command
            .get_args()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn claude_subscription_command_replaces_claude_code_prompt_and_runs_in_isolated_dir() {
        let base = env::temp_dir().join(format!("claude-subscription-base-{}", Uuid::new_v4()));
        fs::create_dir_all(&base).unwrap();
        let workspace =
            claude_subscription_workspace_in(&base).expect("workspace should be created");
        let isolated = workspace.path().to_path_buf();
        assert!(isolated.is_dir());
        assert_eq!(
            fs::read_dir(&isolated).unwrap().count(),
            0,
            "workspace must start empty"
        );
        let selection = claude_subscription_model_selection("claude-opus-4-8");
        let command = claude_subscription_command_for(
            "claude",
            &isolated,
            false,
            &selection,
            Some("You are Simon."),
            ClaudeSubscriptionOutput::Stream,
            None,
        );
        let args = command_args(&command);
        assert_eq!(command.get_current_dir(), Some(isolated.as_path()));
        let format_flag = args
            .iter()
            .position(|arg| arg == "--output-format")
            .expect("output format flag");
        assert_eq!(args[format_flag + 1], "stream-json");
        for flag in ["--include-partial-messages", "--verbose"] {
            assert!(args.iter().any(|arg| arg == flag), "missing {flag}");
        }
        let prompt_flag = args
            .iter()
            .position(|arg| arg == "--system-prompt")
            .expect("system prompt flag");
        assert_eq!(args[prompt_flag + 1], "You are Simon.");
        assert!(!args.iter().any(|arg| arg == "--append-system-prompt"));
        for flag in [
            "--safe-mode",
            "--no-session-persistence",
            "--disable-slash-commands",
        ] {
            assert!(args.iter().any(|arg| arg == flag), "missing {flag}");
        }
        let tools_flag = args
            .iter()
            .position(|arg| arg == "--tools")
            .expect("tools flag");
        assert_eq!(args[tools_flag + 1], "");
        drop(workspace);
        assert!(
            !isolated.exists(),
            "workspace must be removed once the request is done"
        );
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn claude_subscription_workspaces_are_private_and_never_reuse_an_existing_path() {
        let base = env::temp_dir().join(format!("claude-subscription-base-{}", Uuid::new_v4()));
        fs::create_dir_all(&base).unwrap();
        let first = claude_subscription_workspace_in(&base).unwrap();
        let second = claude_subscription_workspace_in(&base).unwrap();
        assert_ne!(
            first.path(),
            second.path(),
            "each request gets its own directory"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(first.path()).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o700);
        }
        drop(first);
        drop(second);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn claude_subscription_command_without_system_text_still_drops_claude_code_prompt() {
        let selection = claude_subscription_model_selection("claude-opus-4-8");
        let command = claude_subscription_command_for(
            "claude",
            Path::new("."),
            false,
            &selection,
            Some("  "),
            ClaudeSubscriptionOutput::Json,
            None,
        );
        let args = command_args(&command);
        let format_flag = args
            .iter()
            .position(|arg| arg == "--output-format")
            .expect("output format flag");
        assert_eq!(args[format_flag + 1], "json");
        assert!(!args.iter().any(|arg| arg == "--include-partial-messages"));
        let prompt_flag = args
            .iter()
            .position(|arg| arg == "--system-prompt")
            .expect("system prompt flag");
        assert_eq!(
            args[prompt_flag + 1],
            CLAUDE_SUBSCRIPTION_NEUTRAL_SYSTEM_PROMPT
        );
        assert!(args.iter().any(|arg| arg == "--safe-mode"));
    }

    #[test]
    fn claude_subscription_child_failure_reaps_the_process() {
        // `true` exits at once without reading stdin, so a large prompt write hits a broken pipe.
        #[cfg(unix)]
        {
            let child = Command::new("true")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .expect("true should spawn");
            let pid = child.id();
            let prompt = vec![b'x'; 8 * 1024 * 1024];
            let result = claude_subscription_run_child(child, &prompt);
            if let Err(error) = result {
                assert_eq!(error.code, "claude_subscription_io_error");
            }
            assert!(
                !Path::new(&format!("/proc/{pid}")).exists(),
                "the child must be reaped, not left running or as a zombie"
            );
        }
    }

    #[test]
    #[cfg(unix)]
    fn claude_subscription_child_that_writes_before_reading_does_not_deadlock() {
        // Fills the stdout pipe before it reads any of a prompt larger than the stdin pipe buffer.
        let child = Command::new("sh")
            .args(["-c", "head -c 1048576 /dev/zero; cat > /dev/null"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("sh should spawn");
        let (sender, receiver) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = sender.send(claude_subscription_run_child(
                child,
                &vec![b'x'; 1024 * 1024],
            ));
        });
        let output = receiver
            .recv_timeout(Duration::from_secs(20))
            .expect("the runner must not deadlock")
            .expect("output should be collected");
        assert!(output.status.success());
        assert_eq!(output.stdout.len(), 1024 * 1024);
    }

    #[test]
    #[cfg(unix)]
    fn claude_subscription_child_output_is_collected() {
        let child = Command::new("cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("cat should spawn");
        let output =
            claude_subscription_run_child(child, b"hello").expect("output should be collected");
        assert!(output.status.success());
        assert_eq!(String::from_utf8_lossy(&output.stdout), "hello");
    }

    fn claude_subscription_stream_events(
        lines: &[&str],
        exit: ClaudeSubscriptionStreamExit,
    ) -> (Vec<Value>, AppResult<()>) {
        claude_subscription_stream_events_reporting(lines, exit, false)
    }

    fn claude_subscription_stream_events_reporting(
        lines: &[&str],
        exit: ClaudeSubscriptionStreamExit,
        report_restarts: bool,
    ) -> (Vec<Value>, AppResult<()>) {
        let mut events = Vec::new();
        let mut emit = |event: Value| {
            events.push(event);
            Ok(())
        };
        let mut state = ClaudeSubscriptionStreamState {
            report_restarts,
            ..ClaudeSubscriptionStreamState::default()
        };
        for line in lines {
            process_claude_subscription_stream_line(line, &mut state, &mut emit)
                .expect("line should be handled");
        }
        let result = finish_claude_subscription_stream(state, &exit, "claude-opus-5-5", &mut emit);
        (events, result)
    }

    fn claude_subscription_clean_exit() -> ClaudeSubscriptionStreamExit {
        ClaudeSubscriptionStreamExit {
            success: true,
            stderr: String::new(),
        }
    }

    #[test]
    fn claude_subscription_stream_sends_partial_text_once_then_final_usage() {
        // Shapes from Claude Code 2.1.289 `-p --output-format stream-json --include-partial-messages`.
        let (events, result) = claude_subscription_stream_events(
            &[
                r#"{"type":"system","subtype":"init","model":"claude-opus-5-5"}"#,
                r#"{"type":"stream_event","event":{"type":"message_start","message":{"usage":{"input_tokens":433,"output_tokens":1}}}}"#,
                r#"{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"","signature":""}}}"#,
                r#"{"type":"system","subtype":"thinking_tokens","estimated_tokens":50,"estimated_tokens_delta":50}"#,
                r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"","estimated_tokens":50}}}"#,
                r#"{"type":"stream_event","event":{"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}}"#,
                r#"{"type":"stream_event","event":{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"One"}}}"#,
                r#"{"type":"stream_event","event":{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"\nTwo"}}}"#,
                r#"{"type":"assistant","message":{"content":[{"type":"text","text":"One\nTwo"}]}}"#,
                r#"{"type":"stream_event","event":{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":4}}}"#,
                r#"{"type":"stream_event","event":{"type":"message_stop"}}"#,
                r#"{"type":"rate_limit_event","rate_limit_info":{"status":"allowed"}}"#,
                r#"{"type":"result","subtype":"success","is_error":false,"result":"One\nTwo","usage":{"input_tokens":433,"output_tokens":4},"modelUsage":{"claude-opus-5-5":{}},"fast_mode_state":"off"}"#,
            ],
            claude_subscription_clean_exit(),
        );
        result.expect("stream should finish");
        let tokens = events
            .iter()
            .filter(|event| event["type"] == "token")
            .map(|event| event["text"].as_str().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(tokens, ["One", "\nTwo"]);
        assert!(
            !events.iter().any(|event| event["type"] == "thinking"),
            "hidden thinking has no text to show"
        );
        let progress = events
            .iter()
            .find(|event| event["type"] == "thinking_progress")
            .expect("thinking progress");
        assert_eq!(progress["data"]["estimatedTokens"], 50);
        let last = events.last().expect("usage event");
        assert_eq!(last["type"], "usage");
        assert_eq!(last["data"]["output_tokens"], 4);
        assert!(last["data"]["modelUsage"]["claude-opus-5-5"].is_object());
    }

    #[test]
    fn claude_subscription_stream_without_partial_text_sends_the_final_result() {
        let (events, result) = claude_subscription_stream_events(
            &[r#"{"type":"result","subtype":"success","is_error":false,"result":"Hello."}"#],
            claude_subscription_clean_exit(),
        );
        result.expect("stream should finish");
        assert_eq!(events[0]["type"], "token");
        assert_eq!(events[0]["text"], "Hello.");
    }

    #[test]
    fn claude_subscription_stream_fallback_never_keeps_a_partial_reply() {
        // Claude Code retries a broken stream without streaming; its final text can extend or
        // replace what was already sent.
        let partial = r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"The lamp"}}}"#;
        let (events, result) = claude_subscription_stream_events(
            &[
                partial,
                r#"{"type":"result","subtype":"success","is_error":false,"result":"The lamp went out."}"#,
            ],
            claude_subscription_clean_exit(),
        );
        result.expect("a continued reply should finish");
        let tokens = events
            .iter()
            .filter(|event| event["type"] == "token")
            .map(|event| event["text"].as_str().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(tokens, ["The lamp", " went out."]);

        let (_, result) = claude_subscription_stream_events(
            &[
                partial,
                r#"{"type":"result","subtype":"success","is_error":false,"result":"A different reply."}"#,
            ],
            claude_subscription_clean_exit(),
        );
        assert_eq!(
            result
                .expect_err("a replaced reply must not keep the streamed text")
                .code,
            "claude_subscription_stream_replaced"
        );
    }

    /// The reply a caller of `stream_events_with_restarts` ends up with: the tokens after the last
    /// `text_reset`.
    fn text_after_last_reset(events: &[Value]) -> String {
        let start = events
            .iter()
            .rposition(|event| event["type"] == "text_reset")
            .map_or(0, |index| index + 1);
        events[start..]
            .iter()
            .filter(|event| event["type"] == "token")
            .map(|event| event["text"].as_str().unwrap())
            .collect()
    }

    #[test]
    fn claude_subscription_retry_turns_reset_the_streamed_reply_when_reported() {
        // Claude Code rejects a reply with a malformed tool call, adds a synthetic user turn, and
        // asks again; its result holds only the second reply (seen with Claude Code 2.1.304).
        let rejected = r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Batch the searches.\n<invoke name=\"mcp__deki__command\">"}}}"#;
        let retry_turn = r#"{"type":"user","message":{"role":"user","content":[{"type":"text","text":"The previous response failed to produce a valid tool call. Please retry the tool call now."}]},"isSynthetic":true}"#;
        let retried = r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"{\"commands\":[],\"stop\":true}"}}}"#;
        let result = r#"{"type":"result","subtype":"success","is_error":false,"result":"{\"commands\":[],\"stop\":true}"}"#;

        let (events, outcome) = claude_subscription_stream_events_reporting(
            &[rejected, retry_turn, retried, result],
            claude_subscription_clean_exit(),
            true,
        );
        outcome.expect("a retried reply should finish");
        assert_eq!(
            events
                .iter()
                .filter(|event| event["type"] == "text_reset")
                .count(),
            1
        );
        assert_eq!(
            text_after_last_reset(&events),
            r#"{"commands":[],"stop":true}"#
        );

        // Callers that cannot drop text keep failing instead of showing both replies.
        let (events, outcome) = claude_subscription_stream_events(
            &[rejected, retry_turn, retried, result],
            claude_subscription_clean_exit(),
        );
        assert_eq!(
            outcome.expect_err("unreported restarts still fail").code,
            "claude_subscription_stream_replaced"
        );
        assert!(events.iter().all(|event| event["type"] != "text_reset"));
    }

    #[test]
    fn claude_subscription_replaced_results_win_when_restarts_are_reported() {
        let partial = r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"The lamp"}}}"#;
        let (events, outcome) = claude_subscription_stream_events_reporting(
            &[
                partial,
                r#"{"type":"result","subtype":"success","is_error":false,"result":"A different reply.","usage":{"input_tokens":3,"output_tokens":4}}"#,
            ],
            claude_subscription_clean_exit(),
            true,
        );
        outcome.expect("a replaced reply should finish");
        assert_eq!(text_after_last_reset(&events), "A different reply.");
        assert!(events.iter().any(|event| event["type"] == "usage"));

        // A retry that only arrives in the result after a reset is sent whole.
        let (events, outcome) = claude_subscription_stream_events_reporting(
            &[
                partial,
                r#"{"type":"user","message":{"role":"user","content":[]},"isSynthetic":true}"#,
                r#"{"type":"result","subtype":"success","is_error":false,"result":"The lamp went out."}"#,
            ],
            claude_subscription_clean_exit(),
            true,
        );
        outcome.expect("a result-only retry should finish");
        assert_eq!(text_after_last_reset(&events), "The lamp went out.");
    }

    #[test]
    fn claude_subscription_stream_errors_never_become_reply_text() {
        let (events, result) = claude_subscription_stream_events(
            &[
                r#"{"type":"result","subtype":"success","is_error":true,"api_error_status":529,"result":"API Error: 529 Overloaded"}"#,
            ],
            ClaudeSubscriptionStreamExit {
                success: false,
                stderr: String::new(),
            },
        );
        let error = result.expect_err("a reported error must fail the stream");
        assert_eq!(error.code, "claude_subscription_failed");
        assert_eq!(error.message, "API Error: 529 Overloaded");
        assert!(events.is_empty());

        let (_, result) = claude_subscription_stream_events(
            &[],
            ClaudeSubscriptionStreamExit {
                success: false,
                stderr: "Invalid API key".to_string(),
            },
        );
        assert_eq!(
            result.expect_err("a failed exit must fail").message,
            "Invalid API key"
        );

        let (_, result) = claude_subscription_stream_events(
            &[
                r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Half a"}}}"#,
            ],
            claude_subscription_clean_exit(),
        );
        assert_eq!(
            result
                .expect_err("a reply without its result line is incomplete")
                .code,
            "claude_subscription_incomplete"
        );
    }

    #[tokio::test]
    #[cfg(unix)]
    async fn claude_subscription_streaming_child_sends_lines_as_written_and_dropping_kills_it() {
        let child = Command::new("sh")
            .args(["-c", "cat > /dev/null; echo first; sleep 30; echo late"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("sh should spawn");
        let pid = child.id();
        let mut stream = ClaudeSubscriptionStreamingChild::start(child, b"prompt".to_vec(), None)
            .expect("stream should start");
        let first = tokio::time::timeout(Duration::from_secs(10), stream.next_line())
            .await
            .expect("the first line must arrive while the process is still running")
            .expect("a line")
            .expect("line should be read");
        assert_eq!(first.trim(), "first");
        let dropped_at = Instant::now();
        drop(stream);
        assert!(
            dropped_at.elapsed() < Duration::from_secs(10),
            "dropping must kill the process, not wait for it to finish"
        );
        assert!(
            !Path::new(&format!("/proc/{pid}")).exists(),
            "a cancelled reply must kill and reap Claude Code"
        );
    }

    #[test]
    fn claude_subscription_command_passes_effort_only_when_requested() {
        let selection = claude_subscription_model_selection("claude-opus-5-5");
        let with_effort = command_args(&claude_subscription_command_for(
            "claude",
            Path::new("."),
            false,
            &selection,
            Some("You are Simon."),
            ClaudeSubscriptionOutput::Stream,
            Some("low"),
        ));
        let effort_flag = with_effort
            .iter()
            .position(|arg| arg == "--effort")
            .expect("effort flag");
        assert_eq!(with_effort[effort_flag + 1], "low");
        let without_effort = command_args(&claude_subscription_command_for(
            "claude",
            Path::new("."),
            false,
            &selection,
            Some("You are Simon."),
            ClaudeSubscriptionOutput::Stream,
            None,
        ));
        assert!(!without_effort.iter().any(|arg| arg == "--effort"));
    }

    #[test]
    fn claude_subscription_effort_maps_reasoning_effort_to_claude_code_levels() {
        let effort = |model: &str, value: Value| claude_subscription_effort(model, &value);
        let opus = "claude-opus-5-5";
        assert_eq!(effort(opus, json!({})), None);
        assert_eq!(effort(opus, json!({ "reasoningEffort": null })), None);
        assert_eq!(
            effort(opus, json!({ "reasoningEffort": "none" })),
            Some("low")
        );
        assert_eq!(
            effort(opus, json!({ "reasoningEffort": "minimal" })),
            Some("low")
        );
        assert_eq!(
            effort(opus, json!({ "reasoningEffort": "low" })),
            Some("low")
        );
        assert_eq!(
            effort(opus, json!({ "reasoning_effort": "medium" })),
            Some("medium")
        );
        assert_eq!(
            effort(opus, json!({ "reasoningEffort": "high" })),
            Some("high")
        );
        assert_eq!(
            effort(opus, json!({ "reasoningEffort": "xhigh" })),
            Some("xhigh")
        );
        assert_eq!(
            effort(opus, json!({ "reasoningEffort": "maximum" })),
            Some("max")
        );
        assert_eq!(effort(opus, json!({ "reasoningEffort": "turbo" })), None);
        assert_eq!(
            effort("claude-sonnet-4-6", json!({ "reasoningEffort": "xhigh" })),
            Some("high")
        );
    }

    #[test]
    fn claude_subscription_probe_reads_how_claude_code_answered_a_blank_prompt() {
        let accepted = "\nError: Input contained only whitespace. Provide a prompt with text through stdin or as a prompt argument when using --print";
        assert!(matches!(
            claude_subscription_classify_probe(accepted),
            ClaudeSubscriptionProbe::Accepted {
                effort_ignored: false
            }
        ));
        assert!(matches!(
            claude_subscription_classify_probe(&format!(
                "Warning: Unknown --effort value 'xhigh' — ignoring it and using the default effort.{accepted}"
            )),
            ClaudeSubscriptionProbe::Accepted {
                effort_ignored: true
            }
        ));
        assert!(matches!(
            claude_subscription_classify_probe("\nerror: unknown option '--safe-mode'"),
            ClaudeSubscriptionProbe::Rejected(error)
                if error.code == "claude_subscription_unsupported_cli"
        ));
        assert!(matches!(
            claude_subscription_classify_probe("\nerror: unknown option '--effort'"),
            ClaudeSubscriptionProbe::Rejected(error)
                if error.message == CLAUDE_SUBSCRIPTION_EFFORT_REQUIRED
        ));
        assert!(matches!(
            claude_subscription_classify_probe("wrapper: not configured\n"),
            ClaudeSubscriptionProbe::Inconclusive
        ));
        assert!(matches!(
            claude_subscription_classify_probe("\n"),
            ClaudeSubscriptionProbe::Inconclusive
        ));
    }

    #[test]
    fn claude_subscription_version_is_read_from_the_claude_code_line() {
        let version = claude_subscription_parse_version;
        assert_eq!(
            version("2.1.299 (Claude Code)\n"),
            Some(ClaudeSubscriptionCliVersion(2, 1, 299))
        );
        assert_eq!(
            version("node v22.1.0\nv2.1.300-beta.1 (Claude Code)"),
            Some(ClaudeSubscriptionCliVersion(2, 1, 300))
        );
        assert_eq!(version("2.1.299"), None);
        assert_eq!(version("wrapper ready (Claude Code)"), None);
        assert_eq!(version("2.1 (Claude Code)"), None);
    }

    #[test]
    fn claude_subscription_rejected_options_ask_for_an_update() {
        let safe_mode =
            claude_subscription_rejected_option_error("error: unknown option '--safe-mode'\n")
                .expect("--safe-mode rejection");
        assert_eq!(safe_mode.code, "claude_subscription_unsupported_cli");
        assert!(safe_mode.message.contains("claude update"));
        let effort = claude_subscription_rejected_option_error("error: unknown option '--effort'")
            .expect("--effort rejection");
        assert_eq!(effort.message, CLAUDE_SUBSCRIPTION_EFFORT_REQUIRED);
        assert!(claude_subscription_rejected_option_error("Not logged in").is_none());
    }

    #[test]
    fn claude_subscription_without_runtime_chat_uses_transcript_fold() {
        let request = LlmRequest {
            connection: test_connection(),
            messages: vec![
                LlmMessage {
                    role: "system".to_string(),
                    content: "Rules.".to_string(),
                    name: None,
                    images: Vec::new(),
                    tool_call_id: None,
                    tool_calls: None,
                    provider_metadata: None,
                },
                LlmMessage {
                    role: "user".to_string(),
                    content: "Hello.".to_string(),
                    name: None,
                    images: Vec::new(),
                    tool_call_id: None,
                    tool_calls: None,
                    provider_metadata: None,
                },
            ],
            parameters: json!({}),
            tools: Vec::new(),
        };
        let prompt = claude_subscription_prompt(&request).expect("prompt should be supported");
        assert_eq!(prompt.system_prompt.as_deref(), Some("Rules."));
        assert_eq!(prompt.prompt, "User: Hello.");
        assert_eq!(prompt.session_id, None);
        assert_eq!(prompt.prompt_shape, "transcript-fold");
    }

    #[test]
    fn claude_subscription_runtime_chat_uses_stable_session_prompt() {
        let request = LlmRequest {
            connection: test_connection(),
            messages: vec![
                LlmMessage {
                    role: "system".to_string(),
                    content: "Rules.".to_string(),
                    name: None,
                    images: Vec::new(),
                    tool_call_id: None,
                    tool_calls: None,
                    provider_metadata: None,
                },
                LlmMessage {
                    role: "assistant".to_string(),
                    content: "Earlier reply.".to_string(),
                    name: None,
                    images: Vec::new(),
                    tool_call_id: None,
                    tool_calls: None,
                    provider_metadata: None,
                },
                LlmMessage {
                    role: "user".to_string(),
                    content: "Next turn.".to_string(),
                    name: None,
                    images: Vec::new(),
                    tool_call_id: None,
                    tool_calls: None,
                    provider_metadata: None,
                },
            ],
            parameters: json!({ "_marinara": { "chatId": "chat-1", "mode": "roleplay" } }),
            tools: Vec::new(),
        };
        let prompt = claude_subscription_prompt(&request).expect("prompt should be supported");
        assert_eq!(prompt.system_prompt.as_deref(), Some("Rules."));
        assert!(prompt
            .prompt
            .contains("Previous Marinara conversation:\nAssistant: Earlier reply."));
        assert!(prompt.prompt.contains("Current turn:\nUser: Next turn."));
        assert_eq!(prompt.prompt_shape, "trailing-user");
        let expected_session_id = claude_subscription_session_id("chat-1");
        assert_eq!(
            prompt.session_id.as_deref(),
            Some(expected_session_id.as_str())
        );
        assert!(Uuid::parse_str(prompt.session_id.as_deref().unwrap()).is_ok());
    }

    #[test]
    fn claude_subscription_regeneration_uses_transcript_fold() {
        let request = LlmRequest {
            connection: test_connection(),
            messages: vec![LlmMessage {
                role: "user".to_string(),
                content: "Regenerate from here.".to_string(),
                name: None,
                images: Vec::new(),
                tool_call_id: None,
                tool_calls: None,
                provider_metadata: None,
            }],
            parameters: json!({
                "_marinara": {
                    "chatId": "chat-1",
                    "regenerateMessageId": "message-1"
                }
            }),
            tools: Vec::new(),
        };
        let prompt = claude_subscription_prompt(&request).expect("prompt should be supported");
        assert_eq!(prompt.prompt, "User: Regenerate from here.");
        assert_eq!(prompt.session_id, None);
        assert_eq!(prompt.prompt_shape, "transcript-fold");
    }

    #[test]
    fn claude_subscription_transcript_sends_images_as_stream_json_blocks() {
        let mut image_turn = test_message("user", "What does this say?");
        image_turn.images = vec!["data:image/png;base64,abc".to_string()];
        let request = LlmRequest {
            connection: test_connection(),
            messages: vec![image_turn],
            parameters: json!({
                "_marinara": {
                    "chatId": "chat-1",
                    "regenerateMessageId": "message-1"
                }
            }),
            tools: Vec::new(),
        };

        let prompt = claude_subscription_prompt(&request).expect("images are supported");
        assert_eq!(
            prompt.images,
            vec![ClaudeSubscriptionImage {
                media_type: "image/png".to_string(),
                data: "abc".to_string(),
            }]
        );

        let payload = String::from_utf8(prompt.stdin_payload()).expect("utf-8 payload");
        assert!(payload.ends_with('\n'));
        let line: Value = serde_json::from_str(payload.trim()).expect("one JSON line");
        assert_eq!(line["type"], "user");
        let content = line["message"]["content"]
            .as_array()
            .expect("content blocks");
        assert_eq!(content[0]["type"], "image");
        assert_eq!(content[0]["source"]["media_type"], "image/png");
        assert_eq!(content[0]["source"]["data"], "abc");
        assert_eq!(content[1]["type"], "text");
        assert!(content[1]["text"]
            .as_str()
            .unwrap()
            .contains("What does this say?"));
    }

    #[test]
    fn claude_subscription_stream_output_completes_from_the_result_line_only() {
        let stdout = [
            r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"ERR"}}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"ERR-4417"}]}}"#,
            r#"{"type":"result","subtype":"success","is_error":false,"result":"ERR-4417"}"#,
        ]
        .join("\n");

        let line = claude_subscription_stream_result_line(&stdout).expect("result line");
        let completion =
            parse_claude_subscription_output_rich(line, "claude-sonnet-5-5").expect("completion");

        assert_eq!(completion.content, "ERR-4417");
    }

    #[test]
    fn claude_subscription_without_images_keeps_the_plain_prompt_on_stdin() {
        let request = LlmRequest {
            connection: test_connection(),
            messages: vec![test_message("user", "Hello")],
            parameters: json!({}),
            tools: Vec::new(),
        };

        let prompt = claude_subscription_prompt(&request).expect("plain prompt");
        assert!(prompt.images.is_empty());
        assert_eq!(prompt.stdin_payload(), prompt.prompt.clone().into_bytes());
    }

    #[test]
    fn claude_subscription_refuses_linked_images_with_the_reason() {
        let mut linked = test_message("user", "Look");
        linked.images = vec!["https://example.com/cat.png".to_string()];
        let request = LlmRequest {
            connection: test_connection(),
            messages: vec![test_message("assistant", "Earlier reply."), linked],
            parameters: json!({ "_marinara": { "chatId": "chat-1", "mode": "roleplay" } }),
            tools: Vec::new(),
        };

        let error = claude_subscription_prompt(&request)
            .expect_err("a linked image cannot be sent to Claude Code");

        assert_eq!(error.code, "claude_subscription_unsupported_capability");
        assert!(error.message.contains("embedded"));
    }

    #[test]
    fn claude_subscription_impersonation_uses_transcript_fold() {
        let request = LlmRequest {
            connection: test_connection(),
            messages: vec![
                LlmMessage {
                    role: "assistant".to_string(),
                    content: "Existing reply.".to_string(),
                    name: None,
                    images: Vec::new(),
                    tool_call_id: None,
                    tool_calls: None,
                    provider_metadata: None,
                },
                LlmMessage {
                    role: "user".to_string(),
                    content: "Impersonated turn.".to_string(),
                    name: None,
                    images: Vec::new(),
                    tool_call_id: None,
                    tool_calls: None,
                    provider_metadata: None,
                },
            ],
            parameters: json!({
                "_marinara": {
                    "chatId": "chat-1",
                    "impersonate": true
                }
            }),
            tools: Vec::new(),
        };
        let prompt = claude_subscription_prompt(&request).expect("prompt should be supported");
        assert!(prompt.prompt.contains("Assistant: Existing reply."));
        assert!(prompt.prompt.contains("User: Impersonated turn."));
        assert_eq!(prompt.session_id, None);
        assert_eq!(prompt.prompt_shape, "transcript-fold");
    }

    #[test]
    fn claude_subscription_1m_suffix_maps_to_beta_arg_and_base_model() {
        let selection = claude_subscription_model_selection("claude-opus-4-8[1m]");

        assert_eq!(selection.configured_model, "claude-opus-4-8[1m]");
        assert_eq!(selection.cli_model, "claude-opus-4-8");
        assert!(selection.long_context_beta);
        assert_eq!(
            claude_subscription_model_args(&selection),
            vec![
                "--model".to_string(),
                "claude-opus-4-8".to_string(),
                "--betas".to_string(),
                "context-1m-2025-08-07".to_string(),
            ]
        );
    }

    #[test]
    fn claude_subscription_plain_model_does_not_add_beta_arg() {
        let selection = claude_subscription_model_selection("claude-sonnet-4-6");

        assert_eq!(selection.cli_model, "claude-sonnet-4-6");
        assert!(!selection.long_context_beta);
        assert_eq!(
            claude_subscription_model_args(&selection),
            vec!["--model".to_string(), "claude-sonnet-4-6".to_string()]
        );
    }

    #[test]
    fn claude_subscription_empty_json_result_is_an_error() {
        let error = parse_claude_subscription_output_rich(
            r#"{"type":"result","subtype":"success","result":"","usage":{"input_tokens":10,"output_tokens":0},"fast_mode_state":"off","modelUsage":{"claude-sonnet-4-5":{}}}"#,
            "claude-sonnet-4-5",
        )
        .expect_err("empty result JSON should fail");
        assert_eq!(error.code, "claude_subscription_empty");
        assert!(error.message.contains("output_tokens=0"));
        assert!(error.details.is_some());
    }
}
