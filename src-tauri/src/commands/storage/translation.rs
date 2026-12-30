use super::{connection_secrets, images, llm, shared};
use crate::state::AppState;
use marinara_core::{AppError, AppResult};
use serde_json::{json, Value};
use std::net::SocketAddr;
use std::time::Duration;

const TRANSLATION_TEXT_MAX_CHARS: usize = 50_000;
const DEEPLX_LOCAL_URLS_ENABLED_FLAG: &str = "DEEPLX_LOCAL_URLS_ENABLED";
const GOOGLE_TRANSLATE_MAX_BYTES: usize = 5_000;

pub(crate) async fn translate_text(state: &AppState, body: Value) -> AppResult<Value> {
    let text = shared::required_string(&body, "text")?;
    if text.chars().count() > TRANSLATION_TEXT_MAX_CHARS {
        return Err(AppError::invalid_input(format!(
            "text must be {TRANSLATION_TEXT_MAX_CHARS} characters or fewer"
        )));
    }
    let provider = shared::required_string(&body, "provider")?.trim();
    let target_language = shared::required_string(&body, "targetLanguage")?.trim();

    let translated = match provider {
        "ai" => translate_with_ai(state, &body, text, target_language).await?,
        "deeplx" => translate_with_deeplx(&body, text, target_language).await?,
        "deepl" => translate_with_deepl(&body, text, target_language).await?,
        "google" => translate_with_google(text, target_language).await?,
        other => {
            return Err(AppError::invalid_input(format!(
                "Unsupported translation provider: {other}. Expected ai, deeplx, deepl, or google."
            )));
        }
    };

    Ok(json!({ "translatedText": translated }))
}

async fn translate_with_ai(
    state: &AppState,
    body: &Value,
    text: &str,
    target_language: &str,
) -> AppResult<String> {
    let connection_id = shared::required_string(body, "connectionId")?;
    let connection = connection_secrets::connection_for_runtime(state, connection_id)?;
    let request = marinara_llm::LlmRequest {
        connection: llm::llm_connection_from_value(&connection)?,
        messages: vec![
            marinara_llm::LlmMessage {
                role: "system".to_string(),
                content: "You are a translator. Translate accurately, preserving markdown, formatting, names, and action asterisks. Output only the translated text.".to_string(),
                name: None,
                images: Vec::new(),
                tool_call_id: None,
                tool_calls: None,
                provider_metadata: None,
            },
            marinara_llm::LlmMessage {
                role: "user".to_string(),
                content: format!("Translate the following text to {target_language}:\n\n{text}"),
                name: None,
                images: Vec::new(),
                tool_call_id: None,
                tool_calls: None,
                provider_metadata: None,
            },
        ],
        parameters: json!({ "temperature": 0.3 }),
        tools: Vec::new(),
    };
    let response = marinara_llm::complete(request).await?;
    Ok(response.trim().to_string())
}

fn build_deeplx_translate_url(raw: &str) -> AppResult<reqwest::Url> {
    let mut url = reqwest::Url::parse(raw.trim()).map_err(|error| {
        AppError::invalid_input(format!(
            "deeplxUrl is invalid: {}",
            marinara_security::redact_sensitive_text(&error.to_string())
        ))
    })?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(AppError::invalid_input("deeplxUrl must use http or https"));
    }
    if url.host_str().is_none() {
        return Err(AppError::invalid_input("deeplxUrl must include a hostname"));
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err(AppError::invalid_input(
            "deeplxUrl must not include query parameters or a fragment",
        ));
    }
    {
        let mut segments = url
            .path_segments_mut()
            .map_err(|_| AppError::invalid_input("deeplxUrl cannot be a base URL"))?;
        segments.pop_if_empty();
        segments.push("translate");
    }
    Ok(url)
}

async fn validate_deeplx_translate_url(
    raw: &str,
    allow_local_urls: bool,
) -> AppResult<(reqwest::Url, Option<Vec<SocketAddr>>)> {
    let url = build_deeplx_translate_url(raw)?;
    shared::validate_outbound_url_with_resolution(
        url.as_str(),
        allow_local_urls,
        DEEPLX_LOCAL_URLS_ENABLED_FLAG,
    )
    .await
}

async fn translate_with_deeplx(
    body: &Value,
    text: &str,
    target_language: &str,
) -> AppResult<String> {
    let deeplx_url = shared::required_string(body, "deeplxUrl")?;
    let allow_local_urls = shared::provider_local_urls_enabled(DEEPLX_LOCAL_URLS_ENABLED_FLAG);
    let (url, resolved_addresses) =
        validate_deeplx_translate_url(deeplx_url, allow_local_urls).await?;
    let client = shared::build_pinned_http_client(
        &url,
        resolved_addresses.as_deref(),
        Duration::from_secs(15),
        "translation_client_error",
    )?;
    let response = client
        .post(url)
        .json(&json!({
            "text": text,
            "source_lang": "auto",
            "target_lang": target_language.to_ascii_uppercase(),
        }))
        .send()
        .await
        .map_err(|error| {
            AppError::new(
                "translation_failed",
                marinara_security::redact_sensitive_text(&error.to_string()),
            )
        })?;
    if !response.status().is_success() {
        return Err(AppError::new(
            "translation_failed",
            format!("DeepLX returned {}", response.status()),
        ));
    }
    let payload: Value = response.json().await.map_err(|error| {
        AppError::new(
            "translation_failed",
            marinara_security::redact_sensitive_text(&error.to_string()),
        )
    })?;
    let translated = payload
        .get("data")
        .and_then(Value::as_str)
        .or_else(|| {
            payload
                .get("alternatives")
                .and_then(Value::as_array)
                .and_then(|items| items.first())
                .and_then(Value::as_str)
        })
        .unwrap_or("")
        .to_string();
    Ok(translated)
}

async fn translate_with_deepl(
    body: &Value,
    text: &str,
    target_language: &str,
) -> AppResult<String> {
    let api_key = shared::required_string(body, "deeplApiKey")?.trim();
    let endpoint = if api_key.ends_with(":fx") {
        "https://api-free.deepl.com/v2/translate"
    } else {
        "https://api.deepl.com/v2/translate"
    };
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|error| {
            AppError::new(
                "translation_client_error",
                marinara_security::redact_sensitive_text(&error.to_string()),
            )
        })?;
    let response = client
        .post(endpoint)
        .header("Authorization", format!("DeepL-Auth-Key {api_key}"))
        .json(&json!({
            "text": [text],
            "target_lang": target_language.to_ascii_uppercase(),
        }))
        .send()
        .await
        .map_err(|error| {
            AppError::new(
                "translation_failed",
                marinara_security::redact_sensitive_text(&error.to_string()),
            )
        })?;
    if !response.status().is_success() {
        return Err(AppError::new(
            "translation_failed",
            format!("DeepL returned {}", response.status()),
        ));
    }
    let payload: Value = response.json().await.map_err(|error| {
        AppError::new(
            "translation_failed",
            marinara_security::redact_sensitive_text(&error.to_string()),
        )
    })?;
    let translated = payload
        .get("translations")
        .and_then(Value::as_array)
        .and_then(|items| items.first())
        .and_then(|item| item.get("text"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    Ok(translated)
}

async fn translate_with_google(text: &str, target_language: &str) -> AppResult<String> {
    if text.len() > GOOGLE_TRANSLATE_MAX_BYTES {
        return Err(AppError::invalid_input(
            "Text too long for Google Translate. Use DeepL or AI translation for longer text.",
        ));
    }
    let endpoint = format!(
        "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl={}&dt=t&q={}",
        images::percent_encode_component(target_language),
        images::percent_encode_component(text),
    );
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|error| {
            AppError::new(
                "translation_client_error",
                marinara_security::redact_sensitive_text(&error.to_string()),
            )
        })?;
    let response = client.get(endpoint).send().await.map_err(|error| {
        AppError::new(
            "translation_failed",
            marinara_security::redact_sensitive_text(&error.to_string()),
        )
    })?;
    if !response.status().is_success() {
        return Err(AppError::new(
            "translation_failed",
            format!("Google Translate returned {}", response.status()),
        ));
    }
    let payload: Value = response.json().await.map_err(|error| {
        AppError::new(
            "translation_failed",
            marinara_security::redact_sensitive_text(&error.to_string()),
        )
    })?;
    let translated = payload
        .get(0)
        .and_then(Value::as_array)
        .map(|segments| {
            segments
                .iter()
                .filter_map(|segment| segment.get(0).and_then(Value::as_str))
                .collect::<String>()
        })
        .unwrap_or_default();
    Ok(translated)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "marinara-translation-{label}-{}-{nonce}",
            std::process::id()
        ));
        if path.exists() {
            fs::remove_dir_all(&path).expect("stale temp translation dir should be removable");
        }
        AppState::from_data_dir(path, Vec::new()).expect("test app state should initialize")
    }

    #[tokio::test]
    async fn translate_text_rejects_missing_and_unknown_providers_without_fallback() {
        let state = test_state("provider-validation");

        let missing = translate_text(
            &state,
            json!({
                "text": "Hello",
                "targetLanguage": "es",
            }),
        )
        .await
        .expect_err("missing provider should be rejected");
        assert_eq!(missing.code, "invalid_input");

        let unknown = translate_text(
            &state,
            json!({
                "text": "Hello",
                "provider": "libretranslate",
                "targetLanguage": "es",
            }),
        )
        .await
        .expect_err("unknown provider must be rejected without falling back to google");
        assert_eq!(unknown.code, "invalid_input");
        assert!(unknown
            .message
            .contains("Unsupported translation provider: libretranslate"));

        let _ = fs::remove_dir_all(&state.data_dir);
    }

    #[tokio::test]
    async fn translate_text_rejects_blank_target_language_and_oversized_text() {
        let state = test_state("input-validation");

        let blank_lang = translate_text(
            &state,
            json!({
                "text": "Hello",
                "provider": "google",
                "targetLanguage": "   ",
            }),
        )
        .await
        .expect_err("blank targetLanguage should be rejected");
        assert_eq!(blank_lang.code, "invalid_input");

        let oversized = "a".repeat(TRANSLATION_TEXT_MAX_CHARS + 1);
        let too_long = translate_text(
            &state,
            json!({
                "text": oversized,
                "provider": "google",
                "targetLanguage": "es",
            }),
        )
        .await
        .expect_err("text exceeding max chars should be rejected");
        assert_eq!(too_long.code, "invalid_input");
        assert!(too_long
            .message
            .contains(&TRANSLATION_TEXT_MAX_CHARS.to_string()));

        let _ = fs::remove_dir_all(&state.data_dir);
    }

    #[test]
    fn deeplx_url_appends_translate_segment() {
        let root = build_deeplx_translate_url("https://deeplx.example.com")
            .expect("base URL without trailing slash should parse");
        assert_eq!(root.as_str(), "https://deeplx.example.com/translate");

        let trailing = build_deeplx_translate_url("https://deeplx.example.com/v1/")
            .expect("base URL with trailing slash should parse");
        assert_eq!(trailing.as_str(), "https://deeplx.example.com/v1/translate");
    }

    #[tokio::test]
    async fn deeplx_rejects_private_and_loopback_without_opt_in_and_allows_loopback_with_opt_in() {
        let private_error = validate_deeplx_translate_url("http://192.168.1.20:1188", false)
            .await
            .expect_err("private DeepLX target must be rejected without opt-in");
        assert_eq!(private_error.code, "invalid_input");
        assert!(private_error
            .message
            .contains(DEEPLX_LOCAL_URLS_ENABLED_FLAG));

        let loopback_error = validate_deeplx_translate_url("http://127.0.0.1:1188", false)
            .await
            .expect_err("loopback DeepLX target must be rejected without opt-in");
        assert_eq!(loopback_error.code, "invalid_input");
        assert!(loopback_error
            .message
            .contains(DEEPLX_LOCAL_URLS_ENABLED_FLAG));

        let (allowed_url, resolved_addresses) =
            validate_deeplx_translate_url("http://127.0.0.1:1188", true)
                .await
                .expect("loopback DeepLX target should be allowed with opt-in");
        assert_eq!(allowed_url.as_str(), "http://127.0.0.1:1188/translate");
        assert!(resolved_addresses.is_none());
    }
}
