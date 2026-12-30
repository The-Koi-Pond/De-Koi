use super::super::connection_secrets;
use super::super::images::percent_encode_component;
use super::super::shared::{
    build_pinned_http_client, provider_local_urls_enabled, required_string,
    validate_provider_url_with_resolution,
};
use super::*;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, AUTHORIZATION, CONTENT_TYPE};
use std::collections::HashSet;

#[path = "tts_delivery_tag.rs"]
mod delivery_tag;
#[path = "tts_transcribe.rs"]
mod transcribe;
#[path = "tts_voice_note.rs"]
mod voice_note;

pub(crate) use voice_note::{voice_note_dir_for_chat, VOICE_NOTES_DIR};

const TTS_SETTINGS_KEY: &str = "tts";
const TTS_API_KEY_MASK: &str = "\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}";
const TTS_API_KEY_ENCRYPTED_FIELD: &str = "apiKeyEncrypted";
const MAX_TTS_AUDIO_BYTES: usize = 20 * 1024 * 1024;
const MAX_TTS_TEXT_CHARS: usize = 4_096;
const MAX_TTS_ERROR_BODY_BYTES: usize = 64 * 1024;
const DEFAULT_TTS_REQUEST_TIMEOUT_MS: u64 = 60_000;
const MIN_TTS_REQUEST_TIMEOUT_MS: u64 = 1_000;
const MAX_TTS_REQUEST_TIMEOUT_MS: u64 = 1_800_000;
const TTS_PROVIDER_LOCAL_URLS_ENABLED_FLAG: &str = "TTS_PROVIDER_LOCAL_URLS_ENABLED";
const ELEVENLABS_MAX_VOICE_PAGES: usize = 20;

const DEFAULT_OPENAI_BASE_URL: &str = "https://api.openai.com/v1";
const DEFAULT_ELEVENLABS_BASE_URL: &str = "https://api.elevenlabs.io";
const DEFAULT_POCKETTTS_BASE_URL: &str = "http://localhost:8000";

const OPENAI_FALLBACK_VOICES: &[&str] = &[
    "alloy", "ash", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer",
];

const POCKETTTS_FALLBACK_VOICES: &[&str] = &[
    "alba",
    "anna",
    "azelma",
    "bill_boerst",
    "caro_davy",
    "charles",
    "cosette",
    "eponine",
    "eve",
    "fantine",
    "george",
    "jane",
    "jean",
    "javert",
    "marius",
    "mary",
    "michael",
    "paul",
    "peter_yearsley",
    "stuart_bell",
    "vera",
];

const NANO_GPT_ELEVENLABS_VOICES: &[&str] = &[
    "Adam",
    "Alice",
    "Antoni",
    "Aria",
    "Arnold",
    "Bella",
    "Bill",
    "Brian",
    "Callum",
    "Charlie",
    "Charlotte",
    "Chris",
    "Daniel",
    "Domi",
    "Dorothy",
    "Drew",
    "Elli",
    "Emily",
    "Eric",
    "Ethan",
    "Fin",
    "Freya",
    "George",
    "Gigi",
    "Giovanni",
    "Grace",
    "James",
    "Jeremy",
    "Jessica",
    "Joseph",
    "Josh",
    "Laura",
    "Liam",
    "Lily",
    "Matilda",
    "Matthew",
    "Michael",
    "Nicole",
    "Rachel",
    "River",
    "Roger",
    "Ryan",
    "Sam",
    "Sarah",
    "Thomas",
    "Will",
];

pub(crate) async fn tts_call(
    state: &AppState,
    method: &str,
    rest: &[&str],
    body: Value,
) -> AppResult<Value> {
    match (method, rest) {
        ("GET", ["config"]) => get_config(state),
        ("PUT", ["config"]) => put_config(state, body),
        ("GET", ["voices"]) => voices(state).await,
        ("POST", ["speak"]) => speak(state, body).await,
        ("POST", ["transcribe"]) => transcribe::transcribe(state, body).await,
        ("POST", ["voice-note"]) => voice_note::create_voice_note(state, body).await,
        _ => Err(AppError::new(
            "route_not_found",
            format!("Unknown TTS route: {method} /{}", rest.join("/")),
        )),
    }
}

fn default_config() -> Value {
    json!({
        "enabled": false,
        "source": "openai",
        "baseUrl": DEFAULT_OPENAI_BASE_URL,
        "voicesPath": "",
        "speechInputProvider": false,
        "sttModel": "",
        "apiKey": "",
        "voice": "alloy",
        "narratorVoiceEnabled": false,
        "narratorVoice": "",
        "model": "tts-1",
        "audioFormat": "mp3",
        "requestTimeoutMs": DEFAULT_TTS_REQUEST_TIMEOUT_MS,
        "speed": 1.0,
        "elevenLabsStability": 0.5,
        "elevenLabsLanguageCode": "",
        "voiceMode": "single",
        "voiceAssignments": [],
        "npcDefaultVoicesEnabled": false,
        "npcDefaultMaleVoices": [],
        "npcDefaultFemaleVoices": [],
        "autoplayRP": false,
        "autoplayConvo": false,
        "autoplayGame": false,
        "autoplayStreaming": false,
        "dialogueOnly": false,
        "dialogueScope": "all",
        "dialogueCharacterName": "",
        "fanficSoundEffects": false,
        "voiceCallThinkingSounds": true,
    })
}

fn extract_stored_config_object(record: &Value) -> Option<Map<String, Value>> {
    if let Some(value) = record.get("value") {
        match value {
            Value::Object(map) => return Some(map.clone()),
            Value::String(raw) => {
                if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(raw) {
                    return Some(map);
                }
            }
            _ => {}
        }
    }
    record.as_object().map(|map| {
        map.iter()
            .filter(|(key, _)| !matches!(key.as_str(), "id" | "createdAt" | "updatedAt"))
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect()
    })
}

fn load_config(state: &AppState) -> AppResult<Value> {
    let mut merged = default_config().as_object().cloned().unwrap_or_default();

    if let Some(record) = state.storage.get("app-settings", TTS_SETTINGS_KEY)? {
        if let Some(stored) = extract_stored_config_object(&record) {
            for (key, value) in stored {
                merged.insert(key, value);
            }
        }
    }

    let encrypted = merged
        .remove(TTS_API_KEY_ENCRYPTED_FIELD)
        .and_then(|value| value.as_str().map(str::trim).map(ToOwned::to_owned))
        .filter(|value| !value.is_empty());

    if let Some(ciphertext) = encrypted {
        match connection_secrets::decrypt_secret_with_aad(
            state,
            &ciphertext,
            connection_secrets::SECRET_DOMAIN_TTS,
        ) {
            Ok(plain) => {
                merged.insert("apiKey".to_string(), Value::String(plain));
            }
            Err(_) => {
                log::warn!("[tts] stored API key could not be decrypted");
                merged.insert("apiKey".to_string(), Value::String(String::new()));
            }
        }
    } else if let Some(plain) = merged
        .get("apiKey")
        .and_then(Value::as_str)
        .map(str::trim)
        .map(ToOwned::to_owned)
    {
        if plain == TTS_API_KEY_MASK {
            merged.insert("apiKey".to_string(), Value::String(String::new()));
        } else {
            merged.insert("apiKey".to_string(), Value::String(plain));
        }
    } else {
        merged.insert("apiKey".to_string(), Value::String(String::new()));
    }

    Ok(Value::Object(merged))
}

fn get_config(state: &AppState) -> AppResult<Value> {
    let mut config = load_config(state)?;
    if let Some(object) = config.as_object_mut() {
        object.remove(TTS_API_KEY_ENCRYPTED_FIELD);
        let has_key = object
            .get("apiKey")
            .and_then(Value::as_str)
            .is_some_and(|value| !value.trim().is_empty());
        object.insert(
            "apiKey".to_string(),
            Value::String(if has_key {
                TTS_API_KEY_MASK.to_string()
            } else {
                String::new()
            }),
        );
    }
    Ok(config)
}

fn put_config(state: &AppState, body: Value) -> AppResult<Value> {
    let existing = load_config(state)?;
    let existing_key = existing
        .get("apiKey")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let existing_source = existing
        .get("source")
        .and_then(Value::as_str)
        .unwrap_or("openai")
        .trim()
        .to_ascii_lowercase();
    let existing_base = configured_base_url(&existing);

    let incoming = ensure_object(body)?;
    let mut merged = existing.as_object().cloned().unwrap_or_default();
    merged.remove(TTS_API_KEY_ENCRYPTED_FIELD);
    for (key, value) in &incoming {
        if key == TTS_API_KEY_ENCRYPTED_FIELD {
            continue;
        }
        merged.insert(key.clone(), value.clone());
    }

    let next_source = merged
        .get("source")
        .and_then(Value::as_str)
        .unwrap_or("openai")
        .trim()
        .to_ascii_lowercase();
    let next_base = configured_base_url(&Value::Object(merged.clone()));

    let same_endpoint = existing_source == next_source
        && match (
            connection_secrets::url_origin_key(&existing_base),
            connection_secrets::url_origin_key(&next_base),
        ) {
            (Some(prev_origin), Some(next_origin)) => prev_origin == next_origin,
            _ => false,
        };

    let effective_key = match incoming
        .get("apiKey")
        .and_then(Value::as_str)
        .map(str::trim)
    {
        Some(value) if value == TTS_API_KEY_MASK => {
            if same_endpoint && !existing_key.is_empty() {
                existing_key
            } else {
                String::new()
            }
        }
        Some(value) => value.to_string(),
        None => {
            if same_endpoint && !existing_key.is_empty() {
                existing_key
            } else {
                String::new()
            }
        }
    };

    if effective_key.is_empty() {
        merged.remove(TTS_API_KEY_ENCRYPTED_FIELD);
        merged.insert("apiKey".to_string(), Value::String(String::new()));
    } else {
        let encrypted = connection_secrets::encrypt_secret_with_aad(
            state,
            &effective_key,
            connection_secrets::SECRET_DOMAIN_TTS,
        )?;
        merged.insert(
            TTS_API_KEY_ENCRYPTED_FIELD.to_string(),
            Value::String(encrypted),
        );
        merged.insert("apiKey".to_string(), Value::String(String::new()));
    }

    state.storage.upsert_with_id(
        "app-settings",
        TTS_SETTINGS_KEY,
        json!({ "value": Value::Object(merged) }),
    )?;
    Ok(Value::Null)
}

fn configured_base_url(config: &Value) -> String {
    let source = config
        .get("source")
        .and_then(Value::as_str)
        .unwrap_or("openai")
        .trim()
        .to_ascii_lowercase();
    let raw = config
        .get("baseUrl")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    let chosen = if raw.is_empty() {
        match source.as_str() {
            "elevenlabs" => DEFAULT_ELEVENLABS_BASE_URL,
            "pockettts" => DEFAULT_POCKETTTS_BASE_URL,
            _ => DEFAULT_OPENAI_BASE_URL,
        }
    } else {
        raw
    };
    chosen.trim_end_matches('/').to_string()
}

fn is_nano_gpt_base_url(base_url: &str) -> bool {
    base_url
        .trim()
        .to_ascii_lowercase()
        .contains("nano-gpt.com")
}

fn elevenlabs_api_root(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return DEFAULT_ELEVENLABS_BASE_URL.to_string();
    }
    for suffix in ["/v1", "/v2"] {
        if let Some(root) = trimmed.strip_suffix(suffix) {
            return root.trim_end_matches('/').to_string();
        }
    }
    trimmed.to_string()
}

fn nano_gpt_v1_base_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/api/v1") || trimmed.ends_with("/v1") {
        trimmed.to_string()
    } else if trimmed.ends_with("/api") {
        format!("{trimmed}/v1")
    } else {
        format!("{trimmed}/api/v1")
    }
}

fn tts_request_timeout_ms(config: &Value) -> u64 {
    let raw = config.get("requestTimeoutMs").and_then(|value| {
        value.as_u64().or_else(|| {
            value
                .as_f64()
                .filter(|number| number.is_finite() && *number >= 0.0)
                .map(|number| number.round() as u64)
        })
    });
    raw.unwrap_or(DEFAULT_TTS_REQUEST_TIMEOUT_MS)
        .clamp(MIN_TTS_REQUEST_TIMEOUT_MS, MAX_TTS_REQUEST_TIMEOUT_MS)
}

fn tts_allows_local_urls(source: &str) -> bool {
    source.eq_ignore_ascii_case("pockettts")
        || provider_local_urls_enabled(TTS_PROVIDER_LOCAL_URLS_ENABLED_FLAG)
}

async fn tts_http_client_for_url(
    url: &str,
    source: &str,
    timeout: Duration,
    error_code: &'static str,
) -> AppResult<reqwest::Client> {
    let allow_local = tts_allows_local_urls(source);
    let (parsed_url, resolved) = validate_provider_url_with_resolution(
        url,
        allow_local,
        TTS_PROVIDER_LOCAL_URLS_ENABLED_FLAG,
    )
    .await?;
    build_pinned_http_client(&parsed_url, resolved.as_deref(), timeout, error_code)
}

fn header_value_from_secret(value: &str) -> AppResult<HeaderValue> {
    HeaderValue::from_str(value)
        .map_err(|_| AppError::invalid_input("TTS API key contains invalid header characters"))
}

fn openai_headers(api_key: &str) -> AppResult<HeaderMap> {
    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    let trimmed = api_key.trim();
    if !trimmed.is_empty() {
        headers.insert(
            AUTHORIZATION,
            header_value_from_secret(&format!("Bearer {trimmed}"))?,
        );
    }
    Ok(headers)
}

fn elevenlabs_headers(api_key: &str) -> AppResult<HeaderMap> {
    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    let trimmed = api_key.trim();
    if !trimmed.is_empty() {
        headers.insert(
            HeaderName::from_static("xi-api-key"),
            header_value_from_secret(trimmed)?,
        );
    }
    Ok(headers)
}

fn nano_gpt_headers(api_key: &str) -> AppResult<HeaderMap> {
    let mut headers = openai_headers(api_key)?;
    let trimmed = api_key.trim();
    if !trimmed.is_empty() {
        headers.insert(
            HeaderName::from_static("x-api-key"),
            header_value_from_secret(trimmed)?,
        );
    }
    Ok(headers)
}

fn provider_error_detail(body: &str, max_chars: usize) -> String {
    let extracted = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|parsed| {
            if let Some(detail) = parsed.get("detail") {
                if let Some(message) = detail.as_str().map(str::trim).filter(|v| !v.is_empty()) {
                    return Some(message.to_string());
                }
                if let Some(obj) = detail.as_object() {
                    let status = obj
                        .get("status")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|v| !v.is_empty());
                    let message = obj
                        .get("message")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|v| !v.is_empty());
                    match (status, message) {
                        (Some(s), Some(m)) => return Some(format!("{s}: {m}")),
                        (None, Some(m)) => return Some(m.to_string()),
                        (Some(s), None) => return Some(s.to_string()),
                        (None, None) => {}
                    }
                }
            }
            if let Some(error) = parsed.get("error") {
                if let Some(message) = error.as_str().map(str::trim).filter(|v| !v.is_empty()) {
                    return Some(message.to_string());
                }
                if let Some(message) = error
                    .get("message")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|v| !v.is_empty())
                {
                    return Some(message.to_string());
                }
            }
            parsed
                .get("message")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .map(ToOwned::to_owned)
        })
        .unwrap_or_else(|| body.trim().to_string());

    let redacted = marinara_security::redact_sensitive_text(&extracted);
    let cleaned = redacted.trim();
    if cleaned.is_empty() {
        return "No error details returned".to_string();
    }
    cleaned.chars().take(max_chars).collect()
}

fn provider_error_code(body: &str) -> Option<String> {
    let parsed = serde_json::from_str::<Value>(body).ok()?;
    let code = parsed
        .get("detail")
        .and_then(|detail| detail.get("status"))
        .and_then(Value::as_str)
        .or_else(|| {
            parsed
                .get("error")
                .and_then(|error| error.get("code").or_else(|| error.get("type")))
                .and_then(Value::as_str)
        })
        .or_else(|| parsed.get("code").and_then(Value::as_str))?;
    let trimmed = code.trim();
    (!trimmed.is_empty()).then(|| marinara_security::redact_sensitive_text(trimmed))
}

fn fallback_voices_response(
    source: &str,
    provider_error: Option<String>,
    provider_error_code: Option<String>,
) -> Value {
    let (voices, voice_options): (Vec<String>, Vec<Value>) = match source {
        "pockettts" => (
            POCKETTTS_FALLBACK_VOICES
                .iter()
                .map(|voice| (*voice).to_string())
                .collect(),
            POCKETTTS_FALLBACK_VOICES
                .iter()
                .map(|voice| {
                    json!({
                        "id": voice,
                        "name": voice,
                        "category": "PocketTTS built-in",
                    })
                })
                .collect(),
        ),
        "elevenlabs" => (Vec::new(), Vec::new()),
        _ => (
            OPENAI_FALLBACK_VOICES
                .iter()
                .map(|voice| (*voice).to_string())
                .collect(),
            OPENAI_FALLBACK_VOICES
                .iter()
                .map(|voice| json!({ "id": voice, "name": voice }))
                .collect(),
        ),
    };

    let mut response = json!({
        "voices": voices,
        "voiceOptions": voice_options,
        "fromProvider": false,
        "fallback": true,
        "source": source,
    });
    if let Some(error) = provider_error.filter(|value| !value.trim().is_empty()) {
        response["providerError"] = Value::String(error);
    }
    if let Some(code) = provider_error_code.filter(|value| !value.trim().is_empty()) {
        response["providerErrorCode"] = Value::String(code);
    }
    response
}

fn voice_option_from_object(item: &Map<String, Value>) -> Option<(String, Value)> {
    let id = item
        .get("voice_id")
        .or_else(|| item.get("id"))
        .or_else(|| item.get("voice"))
        .or_else(|| item.get("name"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())?
        .to_string();
    let name = item
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(&id)
        .to_string();

    let mut option = Map::new();
    option.insert("id".to_string(), Value::String(id.clone()));
    option.insert("name".to_string(), Value::String(name));
    if let Some(description) = item
        .get("description")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        option.insert(
            "description".to_string(),
            Value::String(description.to_string()),
        );
    }
    if let Some(preview_url) = item
        .get("preview_url")
        .or_else(|| item.get("previewUrl"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        option.insert(
            "previewUrl".to_string(),
            Value::String(preview_url.to_string()),
        );
    }
    if let Some(category) = item
        .get("category")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        option.insert("category".to_string(), Value::String(category.to_string()));
    }
    if let Some(labels) = item.get("labels").filter(|value| value.is_object()) {
        option.insert("labels".to_string(), labels.clone());
    }

    Some((id, Value::Object(option)))
}

async fn fetch_elevenlabs_voices(
    root: &str,
    api_key: &str,
    timeout: Duration,
) -> Result<(Vec<String>, Vec<Value>), (String, Option<String>)> {
    let headers = elevenlabs_headers(api_key).map_err(|error| (error.message, None))?;
    let mut seen_ids = HashSet::new();
    let mut voices = Vec::new();
    let mut voice_options = Vec::new();

    for voice_type in ["default", "non-default"] {
        let mut next_page_token: Option<String> = None;
        let mut seen_tokens = HashSet::new();

        for _ in 0..ELEVENLABS_MAX_VOICE_PAGES {
            let mut url = format!(
                "{root}/v2/voices?page_size=100&include_total_count=false&voice_type={voice_type}"
            );
            if let Some(ref token) = next_page_token {
                url.push_str("&next_page_token=");
                url.push_str(&percent_encode_component(token));
            }
            let client = tts_http_client_for_url(&url, "elevenlabs", timeout, "tts_client_error")
                .await
                .map_err(|error| (error.message, Some(error.code)))?;
            let response = client
                .get(&url)
                .headers(headers.clone())
                .send()
                .await
                .map_err(|error| {
                    (
                        marinara_security::redact_sensitive_text(&error.to_string()),
                        Some("network_error".to_string()),
                    )
                })?;
            let status = response.status();
            let text = response.text().await.map_err(|error| {
                (
                    marinara_security::redact_sensitive_text(&error.to_string()),
                    Some("network_error".to_string()),
                )
            })?;
            if !status.is_success() {
                let code = provider_error_code(&text)
                    .or_else(|| Some(format!("http_{}", status.as_u16())));
                let detail = provider_error_detail(&text, 300);
                return Err((format!("ElevenLabs returned HTTP {status}: {detail}"), code));
            }
            let parsed: Value = serde_json::from_str(&text).map_err(|_| {
                (
                    "ElevenLabs returned invalid JSON for voices".to_string(),
                    Some("invalid_json".to_string()),
                )
            })?;
            if let Some(entries) = parsed.get("voices").and_then(Value::as_array) {
                for entry in entries {
                    if let Some(object) = entry.as_object() {
                        if let Some((id, option)) = voice_option_from_object(object) {
                            if seen_ids.insert(id.clone()) {
                                voices.push(id);
                                voice_options.push(option);
                            }
                        }
                    }
                }
            }

            let has_more = parsed
                .get("has_more")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if !has_more {
                break;
            }
            let token = parsed
                .get("next_page_token")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(ToOwned::to_owned);
            match token {
                Some(token) if seen_tokens.insert(token.clone()) => {
                    next_page_token = Some(token);
                }
                _ => break,
            }
        }
    }

    Ok((voices, voice_options))
}

fn parse_openai_voices_payload(parsed: &Value) -> (Vec<String>, Vec<Value>) {
    let items = parsed
        .as_array()
        .or_else(|| parsed.get("voices").and_then(Value::as_array))
        .or_else(|| parsed.get("data").and_then(Value::as_array));
    let Some(items) = items else {
        return (Vec::new(), Vec::new());
    };
    let mut seen_ids = HashSet::new();
    let mut voices = Vec::new();
    let mut voice_options = Vec::new();
    for item in items {
        match item {
            Value::String(raw) => {
                let id = raw.trim();
                if !id.is_empty() && seen_ids.insert(id.to_string()) {
                    voices.push(id.to_string());
                    voice_options.push(json!({ "id": id, "name": id }));
                }
            }
            Value::Object(object) => {
                if let Some((id, option)) = voice_option_from_object(object) {
                    if seen_ids.insert(id.clone()) {
                        voices.push(id);
                        voice_options.push(option);
                    }
                }
            }
            _ => {}
        }
    }
    (voices, voice_options)
}

async fn voices(state: &AppState) -> AppResult<Value> {
    let config = load_config(state)?;
    let source = config
        .get("source")
        .and_then(Value::as_str)
        .unwrap_or("openai")
        .trim();
    let enabled = config
        .get("enabled")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    if !enabled {
        return Ok(fallback_voices_response(source, None, None));
    }

    if source == "pockettts" {
        return Ok(fallback_voices_response("pockettts", None, None));
    }

    let base = configured_base_url(&config);
    let api_key = config.get("apiKey").and_then(Value::as_str).unwrap_or("");
    let timeout = Duration::from_millis(tts_request_timeout_ms(&config));

    if source == "elevenlabs" {
        if is_nano_gpt_base_url(&base) {
            let voices: Vec<String> = NANO_GPT_ELEVENLABS_VOICES
                .iter()
                .map(|voice| (*voice).to_string())
                .collect();
            let voice_options: Vec<Value> = NANO_GPT_ELEVENLABS_VOICES
                .iter()
                .map(|voice| {
                    json!({
                        "id": voice,
                        "name": voice,
                        "category": "NanoGPT ElevenLabs",
                    })
                })
                .collect();
            return Ok(json!({
                "voices": voices,
                "voiceOptions": voice_options,
                "fromProvider": true,
                "fallback": false,
                "source": "elevenlabs",
            }));
        }

        if api_key.trim().is_empty() {
            return Ok(fallback_voices_response(
                "elevenlabs",
                Some("ElevenLabs API key is required to fetch voices".to_string()),
                Some("missing_api_key".to_string()),
            ));
        }

        let root = elevenlabs_api_root(&base);
        return match fetch_elevenlabs_voices(&root, api_key, timeout).await {
            Ok((voices, voice_options)) => Ok(json!({
                "voices": voices,
                "voiceOptions": voice_options,
                "fromProvider": true,
                "fallback": false,
                "source": "elevenlabs",
            })),
            Err((error, code)) => Ok(fallback_voices_response("elevenlabs", Some(error), code)),
        };
    }

    let voices_path = config
        .get("voicesPath")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("audio/voices");
    let model = config
        .get("model")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    let mut url = format!("{base}/{}", voices_path.trim_start_matches('/'));
    if !model.is_empty() {
        let separator = if url.contains('?') { '&' } else { '?' };
        url.push(separator);
        url.push_str("model=");
        url.push_str(&percent_encode_component(model));
    }

    let headers = if is_nano_gpt_base_url(&base) {
        nano_gpt_headers(api_key)
    } else {
        openai_headers(api_key)
    };
    let headers = match headers {
        Ok(headers) => headers,
        Err(error) => {
            return Ok(fallback_voices_response(
                source,
                Some(error.message),
                Some(error.code),
            ));
        }
    };

    let client = match tts_http_client_for_url(&url, source, timeout, "tts_client_error").await {
        Ok(client) => client,
        Err(error) => {
            return Ok(fallback_voices_response(
                source,
                Some(error.message),
                Some(error.code),
            ));
        }
    };

    let response = match client.get(&url).headers(headers).send().await {
        Ok(response) => response,
        Err(error) => {
            return Ok(fallback_voices_response(
                source,
                Some(marinara_security::redact_sensitive_text(&error.to_string())),
                Some("network_error".to_string()),
            ));
        }
    };
    let status = response.status();
    let text = match response.text().await {
        Ok(text) => text,
        Err(error) => {
            return Ok(fallback_voices_response(
                source,
                Some(marinara_security::redact_sensitive_text(&error.to_string())),
                Some("network_error".to_string()),
            ));
        }
    };
    if !status.is_success() {
        let code = provider_error_code(&text).or_else(|| Some(format!("http_{}", status.as_u16())));
        let detail = provider_error_detail(&text, 300);
        return Ok(fallback_voices_response(
            source,
            Some(format!("TTS provider returned HTTP {status}: {detail}")),
            code,
        ));
    }
    let parsed: Value = match serde_json::from_str(&text) {
        Ok(parsed) => parsed,
        Err(_) => {
            return Ok(fallback_voices_response(
                source,
                Some("TTS provider returned invalid JSON for voices".to_string()),
                Some("invalid_json".to_string()),
            ));
        }
    };

    let (voices, voice_options) = parse_openai_voices_payload(&parsed);
    if voices.is_empty() {
        return Ok(fallback_voices_response(
            source,
            Some("TTS provider returned an empty voices list".to_string()),
            Some("empty_voices".to_string()),
        ));
    }

    Ok(json!({
        "voices": voices,
        "voiceOptions": voice_options,
        "fromProvider": true,
        "fallback": false,
        "source": source,
    }))
}

fn normalize_nano_gpt_elevenlabs_model(model: &str) -> String {
    let trimmed = model.trim();
    match trimmed.to_ascii_lowercase().as_str() {
        "" | "eleven_v3" | "elevenlabs-v3" | "elevenlabs_v3" | "elevenlabs_tts_v3" | "tts_v3" => {
            "Elevenlabs-V3".to_string()
        }
        "eleven_turbo_v2_5" | "eleven_flash_v2_5" | "elevenlabs-turbo-v2.5" => {
            "Elevenlabs-Turbo-V2.5".to_string()
        }
        _ => trimmed.to_string(),
    }
}

fn normalize_elevenlabs_model(model: &str) -> String {
    let trimmed = model.trim();
    match trimmed.to_ascii_lowercase().as_str() {
        "" => "eleven_multilingual_v2".to_string(),
        "tts_v3" | "elevenlabs_v3" | "elevenlabs-v3" | "elevenlabs_tts_v3" => {
            "eleven_v3".to_string()
        }
        _ => trimmed.to_string(),
    }
}

fn build_elevenlabs_text_input(text: &str, tone: Option<&str>) -> String {
    let base_text = text.trim();
    let Some(tone) = tone.map(str::trim).filter(|value| !value.is_empty()) else {
        return base_text.to_string();
    };

    let mut tags = Vec::new();
    let mut seen = HashSet::new();
    for raw_tag in tone.split(',') {
        if raw_tag.contains('<') || raw_tag.contains('>') {
            continue;
        }
        let cleaned = raw_tag
            .chars()
            .filter(|ch| !matches!(ch, '[' | ']' | '"' | '\'' | '`'))
            .collect::<String>()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let trimmed = cleaned.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lower = trimmed.to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "main" | "side" | "extra" | "action" | "thought"
        ) || lower.starts_with("whisper")
        {
            continue;
        }
        if seen.insert(lower) {
            tags.push(format!("[{trimmed}]"));
        }
    }

    if tags.is_empty() {
        base_text.to_string()
    } else {
        format!("{} {base_text}", tags.join(" "))
    }
}

async fn read_bounded_error_body(mut response: reqwest::Response) -> String {
    let mut bytes = Vec::new();
    while let Ok(Some(chunk)) = response.chunk().await {
        let remaining = MAX_TTS_ERROR_BODY_BYTES.saturating_sub(bytes.len());
        if remaining == 0 {
            break;
        }
        let take = chunk.len().min(remaining);
        bytes.extend_from_slice(&chunk[..take]);
        if bytes.len() >= MAX_TTS_ERROR_BODY_BYTES {
            break;
        }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

async fn read_tts_audio_response(
    mut response: reqwest::Response,
    fallback_content_type: &str,
) -> AppResult<Value> {
    let status = response.status();
    if !status.is_success() {
        let error_text = read_bounded_error_body(response).await;
        let detail = provider_error_detail(&error_text, 500);
        let code = provider_error_code(&error_text);
        return Err(AppError::with_details(
            "tts_provider_error",
            format!("TTS provider returned HTTP {status}: {detail}"),
            json!({
                "status": status.as_u16(),
                "detail": detail,
                "providerErrorCode": code,
            }),
        ));
    }

    let content_type = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(fallback_content_type)
        .to_string();
    let mime = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if !mime.starts_with("audio/") && mime != "application/octet-stream" {
        let error_text = read_bounded_error_body(response).await;
        let detail = provider_error_detail(&error_text, 300);
        return Err(AppError::new(
            "tts_provider_error",
            format!("TTS provider returned non-audio content type ({content_type}): {detail}"),
        ));
    }

    if response
        .content_length()
        .is_some_and(|length| length > MAX_TTS_AUDIO_BYTES as u64)
    {
        return Err(AppError::new(
            "tts_response_too_large",
            "TTS audio response exceeded 20 MB limit",
        ));
    }

    let mut audio = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| {
        AppError::new(
            "tts_provider_error",
            marinara_security::redact_sensitive_text(&error.to_string()),
        )
    })? {
        if audio.len().saturating_add(chunk.len()) > MAX_TTS_AUDIO_BYTES {
            return Err(AppError::new(
                "tts_response_too_large",
                "TTS audio response exceeded 20 MB limit",
            ));
        }
        audio.extend_from_slice(&chunk);
    }

    if audio.is_empty() {
        return Err(AppError::new(
            "tts_provider_error",
            "TTS provider returned empty audio",
        ));
    }

    Ok(json!({
        "audioBase64": general_purpose::STANDARD.encode(audio),
        "contentType": content_type,
    }))
}

async fn speak_sound_effect(
    config: &Value,
    text: &str,
    body: &Value,
    timeout: Duration,
) -> AppResult<Value> {
    let duration_seconds = match body.get("durationSeconds") {
        None | Some(Value::Null) => None,
        Some(value) => {
            let seconds = value.as_f64().filter(|v| v.is_finite()).ok_or_else(|| {
                AppError::invalid_input(
                    "Sound effect durationSeconds must be a number between 0.5 and 30",
                )
            })?;
            if !(0.5..=30.0).contains(&seconds) {
                return Err(AppError::invalid_input(
                    "Sound effect durationSeconds must be between 0.5 and 30",
                ));
            }
            Some(seconds)
        }
    };

    let source = config
        .get("source")
        .and_then(Value::as_str)
        .unwrap_or("openai")
        .trim();
    let base = configured_base_url(config);
    if source != "elevenlabs" || is_nano_gpt_base_url(&base) {
        return Err(AppError::invalid_input(
            "Sound effects require ElevenLabs as the Text to Speech provider (direct, not NanoGPT)",
        ));
    }

    let api_key = config
        .get("apiKey")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    if api_key.is_empty() {
        return Err(AppError::invalid_input(
            "ElevenLabs API key is required for sound effects",
        ));
    }

    let url = format!(
        "{}/v1/sound-generation?output_format=mp3_44100_128",
        elevenlabs_api_root(&base)
    );
    let mut payload = json!({
        "text": text,
        "model_id": "eleven_text_to_sound_v2",
        "prompt_influence": 0.5,
    });
    if let Some(seconds) = duration_seconds {
        payload["duration_seconds"] = json!(seconds);
    }

    let client = tts_http_client_for_url(&url, "elevenlabs", timeout, "tts_client_error").await?;
    let response = client
        .post(&url)
        .headers(elevenlabs_headers(api_key)?)
        .json(&payload)
        .send()
        .await
        .map_err(|error| {
            AppError::new(
                "tts_provider_error",
                marinara_security::redact_sensitive_text(&error.to_string()),
            )
        })?;
    read_tts_audio_response(response, "audio/mpeg").await
}

async fn speak(state: &AppState, body: Value) -> AppResult<Value> {
    let text = required_string(&body, "text")?.trim();
    if text.chars().count() > MAX_TTS_TEXT_CHARS {
        return Err(AppError::invalid_input("TTS text is too long"));
    }

    let config = load_config(state)?;
    let timeout = Duration::from_millis(tts_request_timeout_ms(&config));
    let kind = body
        .get("kind")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("speech");

    if kind == "sound_effect" {
        return speak_sound_effect(&config, text, &body, timeout).await;
    }

    if !config
        .get("enabled")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        return Err(AppError::invalid_input("Text to Speech is disabled"));
    }

    let source = config
        .get("source")
        .and_then(Value::as_str)
        .unwrap_or("openai")
        .trim();
    let api_key = config
        .get("apiKey")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    let base = configured_base_url(&config);
    let use_nano_gpt = is_nano_gpt_base_url(&base);

    let voice = body
        .get("voice")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .or_else(|| {
            config
                .get("voice")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
        })
        .unwrap_or("")
        .to_string();
    let tone = body
        .get("tone")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let speed = body
        .get("speed")
        .and_then(Value::as_f64)
        .or_else(|| config.get("speed").and_then(Value::as_f64))
        .filter(|value| value.is_finite())
        .unwrap_or(1.0)
        .clamp(0.25, 4.0);
    let raw_model = config
        .get("model")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    let audio_format = match config
        .get("audioFormat")
        .and_then(Value::as_str)
        .map(str::trim)
    {
        Some("wav") => "wav",
        _ => "mp3",
    };
    let fallback_content_type = if audio_format == "wav" {
        "audio/wav"
    } else {
        "audio/mpeg"
    };

    if source == "pockettts" {
        let voice_url = if voice.is_empty() {
            "alba".to_string()
        } else {
            voice
        };
        let url = format!("{base}/tts");
        let client =
            tts_http_client_for_url(&url, "pockettts", timeout, "tts_client_error").await?;
        let form = reqwest::multipart::Form::new()
            .text("text", text.to_string())
            .text("voice_url", voice_url)
            .text("output_format", audio_format.to_string());
        let mut request = client.post(&url).multipart(form);
        if !api_key.is_empty() {
            request = request.header(
                AUTHORIZATION,
                header_value_from_secret(&format!("Bearer {api_key}"))?,
            );
        }
        let response = request.send().await.map_err(|error| {
            AppError::new(
                "tts_provider_error",
                marinara_security::redact_sensitive_text(&error.to_string()),
            )
        })?;
        return read_tts_audio_response(response, fallback_content_type).await;
    }

    if source == "elevenlabs" {
        if api_key.is_empty() {
            return Err(AppError::invalid_input("ElevenLabs API key is required"));
        }
        if voice.is_empty() {
            return Err(AppError::invalid_input("ElevenLabs voice is required"));
        }
    }

    if source == "elevenlabs" && !use_nano_gpt {
        let model_id = normalize_elevenlabs_model(raw_model);
        let mut spoken_text = text.to_string();
        if let Some(tag) = delivery_tag::delivery_tag_for_voice(&config, &voice, |character_id| {
            state.storage.get("characters", character_id).ok().flatten()
        }) {
            spoken_text = delivery_tag::tag_each_sentence(&spoken_text, &tag);
        }
        spoken_text = build_elevenlabs_text_input(&spoken_text, tone);

        let stability = config
            .get("elevenLabsStability")
            .and_then(Value::as_f64)
            .filter(|value| value.is_finite())
            .unwrap_or(0.5)
            .clamp(0.0, 1.0);
        let language_code = config
            .get("elevenLabsLanguageCode")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty());

        let url = format!(
            "{}/v1/text-to-speech/{}?output_format=mp3_44100_128",
            elevenlabs_api_root(&base),
            percent_encode_component(&voice)
        );
        let mut payload = json!({
            "text": spoken_text,
            "model_id": model_id,
            "voice_settings": {
                "stability": stability,
                "speed": speed,
            },
        });
        if let Some(language_code) = language_code {
            payload["language_code"] = Value::String(language_code.to_string());
        }

        let client =
            tts_http_client_for_url(&url, "elevenlabs", timeout, "tts_client_error").await?;
        let response = client
            .post(&url)
            .headers(elevenlabs_headers(api_key)?)
            .json(&payload)
            .send()
            .await
            .map_err(|error| {
                AppError::new(
                    "tts_provider_error",
                    marinara_security::redact_sensitive_text(&error.to_string()),
                )
            })?;
        return read_tts_audio_response(response, "audio/mpeg").await;
    }

    let effective_voice = if voice.is_empty() {
        "alloy".to_string()
    } else {
        voice
    };
    let model = if use_nano_gpt && source == "elevenlabs" {
        normalize_nano_gpt_elevenlabs_model(raw_model)
    } else if raw_model.is_empty() {
        "tts-1".to_string()
    } else {
        raw_model.to_string()
    };
    let url = if use_nano_gpt {
        format!("{}/audio/speech", nano_gpt_v1_base_url(&base))
    } else {
        format!("{base}/audio/speech")
    };
    let headers = if use_nano_gpt {
        nano_gpt_headers(api_key)?
    } else {
        openai_headers(api_key)?
    };
    let mut payload = json!({
        "model": model,
        "input": text,
        "voice": effective_voice,
        "speed": speed,
        "response_format": audio_format,
    });
    if let Some(instructions) = tone {
        payload["instructions"] = Value::String(instructions.to_string());
    }

    let client = tts_http_client_for_url(&url, source, timeout, "tts_client_error").await?;
    let response = client
        .post(&url)
        .headers(headers)
        .json(&payload)
        .send()
        .await
        .map_err(|error| {
            AppError::new(
                "tts_provider_error",
                marinara_security::redact_sensitive_text(&error.to_string()),
            )
        })?;
    read_tts_audio_response(response, fallback_content_type).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};
    use std::time::{SystemTime, UNIX_EPOCH};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn test_state(label: &str) -> (AppState, PathBuf) {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock after epoch")
            .as_nanos();
        let root =
            std::env::temp_dir().join(format!("de-koi-tts-{label}-{}-{nonce}", std::process::id()));
        let state = AppState::from_data_dir(&root, Vec::new()).expect("test state");
        (state, root)
    }

    #[test]
    fn config_encrypts_api_key_masks_on_read_and_guards_against_exfiltration() {
        let (state, root) = test_state("config-secret");

        let initial = get_config(&state).expect("default config");
        assert_eq!(initial["enabled"], false);
        assert_eq!(initial["source"], "openai");
        assert_eq!(initial["baseUrl"], DEFAULT_OPENAI_BASE_URL);
        assert_eq!(initial["apiKey"], "");
        assert_eq!(initial["voiceCallThinkingSounds"], true);
        assert!(initial.get(TTS_API_KEY_ENCRYPTED_FIELD).is_none());

        let saved = put_config(
            &state,
            json!({
                "enabled": true,
                "source": "openai",
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "sk-tts-secret-123"
            }),
        )
        .expect("put_config should succeed");
        assert!(saved.is_null());

        let raw = state
            .storage
            .get("app-settings", TTS_SETTINGS_KEY)
            .expect("storage get")
            .expect("tts row");
        assert_eq!(raw["value"]["apiKey"], "");
        assert!(raw["value"][TTS_API_KEY_ENCRYPTED_FIELD]
            .as_str()
            .is_some_and(|v| v.starts_with("v2:")));

        let masked = get_config(&state).expect("get_config");
        assert_eq!(masked["apiKey"], TTS_API_KEY_MASK);
        assert!(masked.get(TTS_API_KEY_ENCRYPTED_FIELD).is_none());

        // Same source (case-insensitive) + same origin preserves decrypted key.
        put_config(
            &state,
            json!({
                "source": "OpenAI",
                "baseUrl": "https://api.openai.com/v1/custom",
                "apiKey": TTS_API_KEY_MASK
            }),
        )
        .expect("same origin update");
        assert_eq!(load_config(&state).unwrap()["apiKey"], "sk-tts-secret-123");

        // Changing origin with masked key clears the stored key (anti-exfiltration).
        put_config(
            &state,
            json!({
                "source": "openai",
                "baseUrl": "https://attacker.example/v1",
                "apiKey": TTS_API_KEY_MASK
            }),
        )
        .expect("cross-origin update");
        assert_eq!(load_config(&state).unwrap()["apiKey"], "");
        assert_eq!(get_config(&state).unwrap()["apiKey"], "");

        // Re-save key then switch source with masked key -> clears key.
        put_config(
            &state,
            json!({
                "source": "openai",
                "baseUrl": "https://api.elevenlabs.io",
                "apiKey": "sk-second-key"
            }),
        )
        .expect("re-save key");
        put_config(
            &state,
            json!({
                "source": "elevenlabs",
                "baseUrl": "https://api.elevenlabs.io",
                "apiKey": TTS_API_KEY_MASK
            }),
        )
        .expect("source change with mask");
        assert_eq!(load_config(&state).unwrap()["apiKey"], "");

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn model_normalization_maps_nanogpt_and_elevenlabs_aliases() {
        assert_eq!(
            normalize_nano_gpt_elevenlabs_model("eleven_v3"),
            "Elevenlabs-V3"
        );
        assert_eq!(
            normalize_nano_gpt_elevenlabs_model("elevenlabs-v3"),
            "Elevenlabs-V3"
        );
        assert_eq!(
            normalize_nano_gpt_elevenlabs_model("elevenlabs_v3"),
            "Elevenlabs-V3"
        );
        assert_eq!(
            normalize_nano_gpt_elevenlabs_model("elevenlabs_tts_v3"),
            "Elevenlabs-V3"
        );
        assert_eq!(
            normalize_nano_gpt_elevenlabs_model("eleven_turbo_v2_5"),
            "Elevenlabs-Turbo-V2.5"
        );
        assert_eq!(
            normalize_nano_gpt_elevenlabs_model("eleven_flash_v2_5"),
            "Elevenlabs-Turbo-V2.5"
        );
        assert_eq!(normalize_elevenlabs_model("tts_v3"), "eleven_v3");
        assert_eq!(normalize_elevenlabs_model("elevenlabs_v3"), "eleven_v3");
        assert_eq!(normalize_elevenlabs_model("elevenlabs_tts_v3"), "eleven_v3");
        assert_eq!(
            normalize_elevenlabs_model("eleven_multilingual_v2"),
            "eleven_multilingual_v2"
        );
    }

    #[test]
    fn elevenlabs_text_input_sanitizes_and_filters_reserved_tags() {
        assert_eq!(
            build_elevenlabs_text_input("Hello there.", Some("warm, [amused], \"soft\"")),
            "[warm] [amused] [soft] Hello there."
        );
        assert_eq!(
            build_elevenlabs_text_input(
                "Watch out.",
                Some("main, side, extra, action, thought, whisper, whispered, whispering, <b>bad</b>, calm")
            ),
            "[calm] Watch out."
        );
        assert_eq!(
            build_elevenlabs_text_input("Plain line.", Some("whisper, main")),
            "Plain line."
        );
        assert_eq!(
            build_elevenlabs_text_input("Plain line.", None),
            "Plain line."
        );
    }

    #[test]
    fn url_helpers_and_timeout_clamping_handle_edge_cases() {
        assert_eq!(
            elevenlabs_api_root("https://api.elevenlabs.io/v1/"),
            "https://api.elevenlabs.io"
        );
        assert_eq!(
            elevenlabs_api_root("https://api.elevenlabs.io/v2"),
            "https://api.elevenlabs.io"
        );
        assert_eq!(
            nano_gpt_v1_base_url("https://nano-gpt.com"),
            "https://nano-gpt.com/api/v1"
        );
        assert_eq!(
            nano_gpt_v1_base_url("https://nano-gpt.com/api"),
            "https://nano-gpt.com/api/v1"
        );
        assert_eq!(
            nano_gpt_v1_base_url("https://nano-gpt.com/api/v1/"),
            "https://nano-gpt.com/api/v1"
        );
        assert_eq!(
            tts_request_timeout_ms(&json!({})),
            DEFAULT_TTS_REQUEST_TIMEOUT_MS
        );
        assert_eq!(
            tts_request_timeout_ms(&json!({ "requestTimeoutMs": 50 })),
            MIN_TTS_REQUEST_TIMEOUT_MS
        );
        assert_eq!(
            tts_request_timeout_ms(&json!({ "requestTimeoutMs": 9_999_999 })),
            MAX_TTS_REQUEST_TIMEOUT_MS
        );
    }

    #[test]
    fn provider_error_detail_preserves_elevenlabs_permission_code_and_redacts_secrets() {
        let elevenlabs_body = r#"{"detail":{"status":"missing_permissions","message":"Missing sound_generation permission for api_key=sk-secret-999"}}"#;
        let detail = provider_error_detail(elevenlabs_body, 300);
        assert!(detail.contains("missing_permissions"));
        assert!(detail.contains("sound_generation"));
        assert!(!detail.contains("sk-secret-999"));
        assert_eq!(
            provider_error_code(elevenlabs_body).as_deref(),
            Some("missing_permissions")
        );
    }

    #[tokio::test]
    async fn voices_returns_fallbacks_when_disabled_pockettts_or_nanogpt() {
        let (state, root) = test_state("voices-fallbacks");

        let disabled = voices(&state).await.expect("disabled voices");
        assert_eq!(disabled["fromProvider"], false);
        assert_eq!(disabled["fallback"], true);
        assert_eq!(
            disabled["voices"].as_array().unwrap().len(),
            OPENAI_FALLBACK_VOICES.len()
        );

        put_config(&state, json!({ "enabled": true, "source": "pockettts" })).unwrap();
        let pocket = voices(&state).await.expect("pockettts voices");
        assert_eq!(pocket["source"], "pockettts");
        assert_eq!(pocket["voiceOptions"][0]["category"], "PocketTTS built-in");
        assert_eq!(
            pocket["voices"].as_array().unwrap().len(),
            POCKETTTS_FALLBACK_VOICES.len()
        );

        put_config(
            &state,
            json!({
                "enabled": true,
                "source": "elevenlabs",
                "baseUrl": "https://nano-gpt.com/api/v1",
                "apiKey": "ng-key"
            }),
        )
        .unwrap();
        let nanogpt = voices(&state).await.expect("nanogpt voices");
        assert_eq!(nanogpt["fromProvider"], true);
        assert_eq!(nanogpt["voiceOptions"][0]["category"], "NanoGPT ElevenLabs");
        assert_eq!(
            nanogpt["voices"].as_array().unwrap().len(),
            NANO_GPT_ELEVENLABS_VOICES.len()
        );

        let _ = std::fs::remove_dir_all(root);
    }

    async fn read_http_request(socket: &mut tokio::net::TcpStream) -> String {
        let mut data = Vec::new();
        let mut buf = [0u8; 4096];
        let mut expected_total: Option<usize> = None;
        loop {
            let count = socket.read(&mut buf).await.unwrap_or(0);
            if count == 0 {
                break;
            }
            data.extend_from_slice(&buf[..count]);
            if expected_total.is_none() {
                if let Some(pos) = data.windows(4).position(|window| window == b"\r\n\r\n") {
                    let header_end = pos + 4;
                    let headers_text = String::from_utf8_lossy(&data[..header_end]);
                    let content_length = headers_text
                        .lines()
                        .find_map(|line| {
                            let (name, value) = line.split_once(':')?;
                            name.trim()
                                .eq_ignore_ascii_case("content-length")
                                .then(|| value.trim().parse::<usize>().ok())
                                .flatten()
                        })
                        .unwrap_or(0);
                    expected_total = Some(header_end + content_length);
                }
            }
            if expected_total.is_some_and(|total| data.len() >= total) {
                break;
            }
        }
        String::from_utf8_lossy(&data).into_owned()
    }

    #[tokio::test]
    async fn elevenlabs_voices_paginates_dedups_and_stops_on_repeated_token() {
        let (state, root) = test_state("voices-elevenlabs-pages");
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let server_requests = Arc::clone(&requests);

        let server = tokio::spawn(async move {
            for _ in 0..3 {
                let (mut socket, _) = listener.accept().await.expect("accept");
                let req = read_http_request(&mut socket).await;
                let first_line = req.lines().next().unwrap_or("").to_string();
                server_requests.lock().unwrap().push(first_line.clone());

                let body = if first_line.contains("voice_type=default")
                    && !first_line.contains("next_page_token=")
                {
                    json!({
                        "voices": [
                            { "voice_id": "v1", "name": "Rachel", "category": "premade" },
                            { "voice_id": "v2", "name": "Adam", "category": "premade" }
                        ],
                        "has_more": true,
                        "next_page_token": "tok-1"
                    })
                    .to_string()
                } else if first_line.contains("next_page_token=tok-1") {
                    // Repeated token must stop pagination cleanly.
                    json!({
                        "voices": [
                            { "voice_id": "v2", "name": "Adam Duplicate" },
                            { "voice_id": "v3", "name": "Bella" }
                        ],
                        "has_more": true,
                        "next_page_token": "tok-1"
                    })
                    .to_string()
                } else {
                    json!({
                        "voices": [
                            { "voice_id": "v4", "name": "Custom Voice", "category": "cloned" }
                        ],
                        "has_more": false
                    })
                    .to_string()
                };
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
                    body.len()
                );
                socket.write_all(response.as_bytes()).await.expect("write");
            }
        });

        put_config(
            &state,
            json!({
                "enabled": true,
                "source": "elevenlabs",
                "baseUrl": format!("http://{addr}"),
                "apiKey": "el-key-123"
            }),
        )
        .unwrap();

        let result = voices(&state).await.expect("voices should load");
        assert_eq!(result["fromProvider"], true);
        assert_eq!(result["voices"], json!(["v1", "v2", "v3", "v4"]));
        assert_eq!(requests.lock().unwrap().len(), 3);

        server.await.expect("server");
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn speak_validates_limits_sound_effects_and_streams_audio() {
        let (state, root) = test_state("speak-flow");

        // Overlong text fails before hitting provider.
        let too_long = speak(
            &state,
            json!({ "text": "x".repeat(MAX_TTS_TEXT_CHARS + 1) }),
        )
        .await
        .expect_err("overlong text should fail");
        assert_eq!(too_long.code, "invalid_input");
        assert!(too_long.message.contains("too long"));

        // Disabled config rejects speech, but sound_effect validates provider instead of enabled.
        let disabled_err = speak(&state, json!({ "text": "hello" }))
            .await
            .expect_err("disabled speech should fail");
        assert_eq!(disabled_err.code, "invalid_input");

        let bad_duration = speak(
            &state,
            json!({ "text": "rain", "kind": "sound_effect", "durationSeconds": 45.0 }),
        )
        .await
        .expect_err("duration > 30 should fail");
        assert_eq!(bad_duration.code, "invalid_input");

        // Sound effect works when config.enabled == false on direct ElevenLabs.
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let captured = Arc::new(Mutex::new(String::new()));
        let server_captured = Arc::clone(&captured);

        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.expect("accept");
            *server_captured.lock().unwrap() = read_http_request(&mut socket).await;
            let audio = b"ID3-fake-mp3-bytes";
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nContent-Length: {}\r\n\r\n",
                audio.len()
            );
            socket.write_all(header.as_bytes()).await.expect("header");
            socket.write_all(audio).await.expect("body");
        });

        put_config(
            &state,
            json!({
                "enabled": false,
                "source": "elevenlabs",
                "baseUrl": format!("http://{addr}"),
                "apiKey": "el-sfx-key"
            }),
        )
        .unwrap();

        let sfx = speak(
            &state,
            json!({
                "text": "Rain on a tin roof",
                "kind": "sound_effect",
                "durationSeconds": 4.5
            }),
        )
        .await
        .expect("sound effect should work while speech is disabled");
        assert_eq!(sfx["contentType"], "audio/mpeg");
        assert_eq!(
            general_purpose::STANDARD
                .decode(sfx["audioBase64"].as_str().unwrap())
                .unwrap(),
            b"ID3-fake-mp3-bytes"
        );
        let raw_req = captured.lock().unwrap().clone();
        assert!(raw_req.contains("POST /v1/sound-generation?output_format=mp3_44100_128"));
        assert!(raw_req.contains("eleven_text_to_sound_v2"));
        assert!(raw_req.contains("4.5"));
        server.await.expect("server");

        // Unknown route returns route_not_found.
        let unknown = tts_call(&state, "GET", &["nope"], Value::Null)
            .await
            .expect_err("unknown route");
        assert_eq!(unknown.code, "route_not_found");

        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn speak_rejects_non_audio_content_type_from_provider() {
        let (state, root) = test_state("speak-non-audio");
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");

        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.expect("accept");
            let _ = read_http_request(&mut socket).await;
            let body = r#"{"error":{"message":"unexpected html"}}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            );
            socket.write_all(response.as_bytes()).await.expect("write");
        });

        put_config(
            &state,
            json!({
                "enabled": true,
                "source": "openai",
                "baseUrl": format!("http://{addr}/v1"),
                "apiKey": "sk-test"
            }),
        )
        .unwrap();

        let error = speak(&state, json!({ "text": "hello" }))
            .await
            .expect_err("json response should be rejected as non-audio");
        assert_eq!(error.code, "tts_provider_error");
        assert!(error.message.contains("non-audio"));

        server.await.expect("server");
        let _ = std::fs::remove_dir_all(root);
    }
}
