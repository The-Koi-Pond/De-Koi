use crate::providers::sse::{
    ensure_sse_buffer_within_limit, ensure_sse_stream_completed, take_sse_block,
};
use crate::*;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use ring::digest::{digest, SHA256};
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_FIXED_SIGNING};

pub const GOOGLE_AI_PLAN_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
pub const GOOGLE_AI_PLAN_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
pub const GOOGLE_AI_PLAN_REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";
pub const GOOGLE_AI_PLAN_QUOTA_SCOPE: &str =
    "https://www.googleapis.com/auth/generative-language.peruserquota";
pub const GOOGLE_AI_PLAN_INTERACTIONS_URL: &str =
    "https://generativelanguage.googleapis.com/v1beta/interactions:createPerUserQuota";
pub const GOOGLE_AI_PLAN_CLIENT_ID_ENV: &str = "DE_KOI_GOOGLE_AI_PLAN_CLIENT_ID";
pub const GOOGLE_AI_PLAN_CLIENT_SECRET_ENV: &str = "DE_KOI_GOOGLE_AI_PLAN_CLIENT_SECRET";
pub const GOOGLE_AI_PLAN_NOTICE: &str = "Requests on your Google AI Ultra plan follow Google's Unpaid Services Terms: Google logs prompts, code and responses to improve its models, including through human review. https://ai.google.dev/gemini-api/terms#unpaid-services";
const GOOGLE_AI_PLAN_API_REVISION: &str = "2026-05-20";
const GOOGLE_AI_PLAN_USER_AGENT: &str = "opencode/2.6.4";

pub fn google_ai_plan_oauth_client() -> AppResult<(String, String)> {
    let client_id = std::env::var(GOOGLE_AI_PLAN_CLIENT_ID_ENV)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty());
    let client_secret = std::env::var(GOOGLE_AI_PLAN_CLIENT_SECRET_ENV)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty());
    match (client_id, client_secret) {
        (Some(id), Some(secret)) => Ok((id, secret)),
        _ => Err(AppError::new(
            "google_ai_plan_not_configured",
            "Google AI Ultra OAuth client is not configured on this server. Set DE_KOI_GOOGLE_AI_PLAN_CLIENT_ID and DE_KOI_GOOGLE_AI_PLAN_CLIENT_SECRET.",
        )),
    }
}

pub const GOOGLE_AI_PLAN_MODELS: &[(&str, &str)] = &[
    ("gemini-4-hydrogen", "Gemini 4 Hydrogen"),
    ("gemini-4-neon", "Gemini 4 Neon"),
    ("gemini-4-carbon", "Gemini 4 Carbon"),
    ("gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite"),
    ("gemini-flash-lite-latest", "Gemini Flash-Lite Latest"),
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GoogleAiPlanDpopKey {
    pub pkcs8_b64: String,
    pub x: String,
    pub y: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GoogleAiPlanCredential {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    pub sub: String,
    pub dpop_key: GoogleAiPlanDpopKey,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dpop_nonce: Option<String>,
}

pub fn google_ai_plan_models() -> Vec<Value> {
    GOOGLE_AI_PLAN_MODELS
        .iter()
        .map(|(id, name)| {
            json!({
                "id": id,
                "name": name,
                "provider": "google_ai_plan",
            })
        })
        .collect()
}

pub fn google_ai_plan_sha256_b64url(input: &str) -> String {
    URL_SAFE_NO_PAD.encode(digest(&SHA256, input.as_bytes()).as_ref())
}

pub fn google_ai_plan_random_b64url(num_bytes: usize) -> AppResult<String> {
    let rng = SystemRandom::new();
    let mut bytes = vec![0u8; num_bytes];
    rng.fill(&mut bytes).map_err(|_| {
        AppError::new(
            "google_ai_plan_random",
            "Could not generate random bytes for Google AI Plan login.",
        )
    })?;
    Ok(URL_SAFE_NO_PAD.encode(&bytes))
}

pub fn generate_google_ai_plan_dpop_key() -> AppResult<GoogleAiPlanDpopKey> {
    let rng = SystemRandom::new();
    let pkcs8 =
        EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).map_err(|_| {
            AppError::new(
                "google_ai_plan_key",
                "Could not generate DPoP keypair for Google AI Plan.",
            )
        })?;
    let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, pkcs8.as_ref(), &rng)
        .map_err(|_| {
            AppError::new(
                "google_ai_plan_key",
                "Could not parse generated DPoP keypair.",
            )
        })?;
    let pub_bytes = pair.public_key().as_ref();
    if pub_bytes.len() != 65 || pub_bytes[0] != 0x04 {
        return Err(AppError::new(
            "google_ai_plan_key",
            "Unexpected P-256 public key format.",
        ));
    }
    Ok(GoogleAiPlanDpopKey {
        pkcs8_b64: URL_SAFE_NO_PAD.encode(pkcs8.as_ref()),
        x: URL_SAFE_NO_PAD.encode(&pub_bytes[1..33]),
        y: URL_SAFE_NO_PAD.encode(&pub_bytes[33..65]),
    })
}

pub fn sign_google_ai_plan_dpop_proof(
    key: &GoogleAiPlanDpopKey,
    url: &str,
    jti: &str,
    iat: i64,
    nonce: Option<&str>,
) -> AppResult<String> {
    let pkcs8 = URL_SAFE_NO_PAD.decode(&key.pkcs8_b64).map_err(|error| {
        AppError::new(
            "google_ai_plan_key",
            format!("Invalid stored DPoP key: {error}"),
        )
    })?;
    let rng = SystemRandom::new();
    let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &pkcs8, &rng)
        .map_err(|_| AppError::new("google_ai_plan_key", "Could not load stored DPoP key."))?;
    let parsed_url = reqwest::Url::parse(url).map_err(|error| {
        AppError::new(
            "google_ai_plan_dpop",
            format!("Invalid token endpoint URL: {error}"),
        )
    })?;
    let htu = format!(
        "{}{}",
        parsed_url.origin().ascii_serialization(),
        parsed_url.path()
    );
    let header = json!({
        "typ": "dpop+jwt",
        "alg": "ES256",
        "jwk": {
            "kty": "EC",
            "crv": "P-256",
            "x": key.x,
            "y": key.y,
        }
    });
    let mut claims = json!({
        "jti": jti,
        "htm": "POST",
        "htu": htu,
        "iat": iat,
    });
    if let Some(nonce) = nonce.filter(|value| !value.trim().is_empty()) {
        claims["nonce"] = json!(nonce);
    }
    let signing_input = format!(
        "{}.{}",
        URL_SAFE_NO_PAD.encode(header.to_string().as_bytes()),
        URL_SAFE_NO_PAD.encode(claims.to_string().as_bytes()),
    );
    let sig = pair.sign(&rng, signing_input.as_bytes()).map_err(|_| {
        AppError::new(
            "google_ai_plan_dpop",
            "Could not sign DPoP proof for Google OAuth.",
        )
    })?;
    Ok(format!(
        "{signing_input}.{}",
        URL_SAFE_NO_PAD.encode(sig.as_ref())
    ))
}

struct TokenPostResult {
    status: u16,
    body: Option<Value>,
    error: Option<String>,
    nonce: Option<String>,
    server_time: Option<i64>,
}

async fn post_oauth_token(
    form: &[(&str, &str)],
    key: &GoogleAiPlanDpopKey,
    jti: &str,
    nonce: Option<&str>,
    iat_override: Option<i64>,
) -> AppResult<TokenPostResult> {
    let (client_id, client_secret) = google_ai_plan_oauth_client()?;
    let iat = iat_override.unwrap_or_else(|| chrono::Utc::now().timestamp());
    let dpop = sign_google_ai_plan_dpop_proof(key, GOOGLE_AI_PLAN_TOKEN_URL, jti, iat, nonce)?;
    let mut params: Vec<(&str, &str)> = form.to_vec();
    params.push(("client_id", client_id.as_str()));
    params.push(("client_secret", client_secret.as_str()));

    let client = provider_http_client_for_url(GOOGLE_AI_PLAN_TOKEN_URL).await?;
    let response = client
        .post(GOOGLE_AI_PLAN_TOKEN_URL)
        .header("DPoP", dpop)
        .form(&params)
        .send()
        .await
        .map_err(|error| {
            AppError::new(
                "google_ai_plan_network",
                format!("Couldn't reach Google OAuth: {error}"),
            )
        })?;
    let status = response.status().as_u16();
    let next_nonce = response
        .headers()
        .get("dpop-nonce")
        .and_then(|value| value.to_str().ok())
        .map(str::to_string);
    let server_time = response
        .headers()
        .get("date")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| chrono::DateTime::parse_from_rfc2822(value).ok())
        .map(|dt| dt.timestamp());
    let text = response.text().await.unwrap_or_default();
    let parsed = serde_json::from_str::<Value>(&text).ok();
    let error = parsed
        .as_ref()
        .and_then(|value| value.get("error"))
        .and_then(Value::as_str)
        .map(str::to_string);
    Ok(TokenPostResult {
        status,
        body: if status == 200 { parsed } else { None },
        error,
        nonce: next_nonce,
        server_time,
    })
}

pub async fn google_ai_plan_exchange_code(
    code: &str,
    redirect_uri: &str,
    verifier: &str,
    expected_nonce: &str,
    key: GoogleAiPlanDpopKey,
) -> AppResult<GoogleAiPlanCredential> {
    let jti = google_ai_plan_sha256_b64url(code);
    let result = post_oauth_token(
        &[
            ("grant_type", "authorization_code"),
            ("code", code),
            ("code_verifier", verifier),
            ("redirect_uri", redirect_uri),
        ],
        &key,
        &jti,
        None,
        None,
    )
    .await?;
    let tokens = result.body.ok_or_else(|| {
        AppError::new(
            "google_ai_plan_login_failed",
            format!(
                "Google sign-in failed: {}",
                result
                    .error
                    .unwrap_or_else(|| format!("HTTP {}", result.status))
            ),
        )
    })?;

    let access_token = tokens
        .get("access_token")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            AppError::new(
                "google_ai_plan_login_failed",
                "Google didn't return an access token.",
            )
        })?
        .to_string();
    let refresh_token = tokens
        .get("refresh_token")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            AppError::new(
                "google_ai_plan_no_refresh_token",
                "Google didn't return a refresh token. Sign in again to approve access.",
            )
        })?
        .to_string();
    let expires_in = tokens
        .get("expires_in")
        .and_then(Value::as_i64)
        .unwrap_or(3600);
    let scope = tokens
        .get("scope")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if !scope
        .split_whitespace()
        .any(|item| item == GOOGLE_AI_PLAN_QUOTA_SCOPE)
    {
        return Err(AppError::new(
            "google_ai_plan_missing_scope",
            "Google didn't grant access to your Google AI plan. Sign in again and approve access.",
        ));
    }

    let id_token = tokens
        .get("id_token")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            AppError::new(
                "google_ai_plan_login_failed",
                "Google didn't return an identity token. Sign in again.",
            )
        })?;
    let payload_b64 = id_token.split('.').nth(1).ok_or_else(|| {
        AppError::new(
            "google_ai_plan_login_failed",
            "Google returned a malformed identity token.",
        )
    })?;
    let payload_bytes = URL_SAFE_NO_PAD.decode(payload_b64).map_err(|_| {
        AppError::new(
            "google_ai_plan_login_failed",
            "Could not decode Google identity token.",
        )
    })?;
    let claims: Value = serde_json::from_slice(&payload_bytes).map_err(|_| {
        AppError::new(
            "google_ai_plan_login_failed",
            "Could not parse Google identity token.",
        )
    })?;
    let iss = claims
        .get("iss")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let aud = claims
        .get("aud")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let nonce = claims
        .get("nonce")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let exp = claims.get("exp").and_then(Value::as_i64).unwrap_or(0);
    let sub = claims
        .get("sub")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let email = claims
        .get("email")
        .and_then(Value::as_str)
        .map(str::to_string);
    let (client_id, _) = google_ai_plan_oauth_client()?;
    let now_ms = chrono::Utc::now().timestamp_millis();
    if !matches!(iss, "https://accounts.google.com" | "accounts.google.com")
        || aud != client_id
        || nonce != expected_nonce
        || exp * 1000 < now_ms - 60_000
        || sub.is_empty()
    {
        return Err(AppError::new(
            "google_ai_plan_login_failed",
            "Google returned an unexpected identity. Sign in again.",
        ));
    }

    let initial = GoogleAiPlanCredential {
        access_token,
        refresh_token,
        expires_ms: now_ms + expires_in * 1000,
        email,
        sub,
        dpop_key: key,
        dpop_nonce: result.nonce,
    };
    // Per Google's guidance: refresh once right away so a bad DPoP key or proof fails immediately.
    google_ai_plan_refresh_token(&initial).await
}

pub async fn google_ai_plan_refresh_token(
    cred: &GoogleAiPlanCredential,
) -> AppResult<GoogleAiPlanCredential> {
    let mut nonce = cred.dpop_nonce.clone();
    let mut iat_override: Option<i64> = None;
    let mut result = post_oauth_token(
        &[
            ("grant_type", "refresh_token"),
            ("refresh_token", &cred.refresh_token),
        ],
        &cred.dpop_key,
        &google_ai_plan_random_b64url(24)?,
        nonce.as_deref(),
        iat_override,
    )
    .await?;

    for _ in 0..2 {
        if result.error.as_deref() == Some("use_dpop_nonce") {
            if let Some(next_nonce) = result.nonce.clone() {
                if nonce.as_deref() != Some(next_nonce.as_str()) {
                    nonce = Some(next_nonce);
                    result = post_oauth_token(
                        &[
                            ("grant_type", "refresh_token"),
                            ("refresh_token", &cred.refresh_token),
                        ],
                        &cred.dpop_key,
                        &google_ai_plan_random_b64url(24)?,
                        nonce.as_deref(),
                        iat_override,
                    )
                    .await?;
                    continue;
                }
            }
        } else if result.error.as_deref() == Some("invalid_dpop_proof") && iat_override.is_none() {
            if let Some(server_time) = result.server_time {
                iat_override = Some(server_time);
                result = post_oauth_token(
                    &[
                        ("grant_type", "refresh_token"),
                        ("refresh_token", &cred.refresh_token),
                    ],
                    &cred.dpop_key,
                    &google_ai_plan_random_b64url(24)?,
                    nonce.as_deref(),
                    iat_override,
                )
                .await?;
                continue;
            }
        }
        break;
    }

    if matches!(
        result.error.as_deref(),
        Some("invalid_grant" | "unauthorized_client")
    ) {
        return Err(AppError::new(
            "google_ai_plan_auth_expired",
            "Your Google AI Ultra plan sign-in expired. Sign in with Google again in Connections.",
        ));
    }
    let tokens = result.body.ok_or_else(|| {
        AppError::new(
            "google_ai_plan_refresh_failed",
            format!(
                "Google AI Plan token refresh failed: {}",
                result
                    .error
                    .unwrap_or_else(|| format!("HTTP {}", result.status))
            ),
        )
    })?;
    let access_token = tokens
        .get("access_token")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            AppError::new(
                "google_ai_plan_refresh_failed",
                "Google token refresh response was missing access_token.",
            )
        })?
        .to_string();
    let refresh_token = tokens
        .get("refresh_token")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| cred.refresh_token.clone());
    let expires_in = tokens
        .get("expires_in")
        .and_then(Value::as_i64)
        .unwrap_or(3600);
    let now_ms = chrono::Utc::now().timestamp_millis();

    Ok(GoogleAiPlanCredential {
        access_token,
        refresh_token,
        expires_ms: now_ms + expires_in * 1000,
        email: cred.email.clone(),
        sub: cred.sub.clone(),
        dpop_key: cred.dpop_key.clone(),
        dpop_nonce: result.nonce.or(nonce),
    })
}

pub async fn google_ai_plan_revoke_token(refresh_token: &str) -> AppResult<()> {
    let client = provider_http_client_for_url(GOOGLE_AI_PLAN_REVOKE_URL).await?;
    let _ = client
        .post(GOOGLE_AI_PLAN_REVOKE_URL)
        .timeout(Duration::from_secs(5))
        .form(&[("token", refresh_token)])
        .send()
        .await;
    Ok(())
}

fn interactions_thinking_level(model: &str, parameters: &Value) -> Option<&'static str> {
    let effort =
        param_string(parameters, &["reasoningEffort", "reasoning_effort"])?.to_ascii_lowercase();
    let is_flash_lite = model.to_ascii_lowercase().contains("flash-lite");
    match effort.as_str() {
        "none" | "minimal" if is_flash_lite => Some("minimal"),
        "none" | "minimal" => Some("low"),
        "low" => Some("low"),
        "medium" => Some("medium"),
        "high" | "maximum" | "xhigh" => Some("high"),
        _ => None,
    }
}

pub(crate) fn google_ai_plan_interactions_body(request: &LlmRequest) -> Value {
    let model = request
        .connection
        .model
        .trim()
        .strip_prefix("google/")
        .unwrap_or(request.connection.model.trim());
    let mut system_parts: Vec<String> = Vec::new();
    let mut steps: Vec<Value> = Vec::new();

    for message in &request.messages {
        match message.role.as_str() {
            "system" => {
                let text = message.content.trim();
                if !text.is_empty() {
                    system_parts.push(text.to_string());
                }
            }
            "assistant" => {
                if !message.content.trim().is_empty() {
                    steps.push(json!({
                        "type": "model_output",
                        "content": [{ "type": "text", "text": message.content }],
                    }));
                }
                if let Some(tool_calls) = message.tool_calls.as_ref().and_then(Value::as_array) {
                    for call in tool_calls {
                        let id = call.get("id").and_then(Value::as_str).unwrap_or("call_0");
                        let func = call.get("function").unwrap_or(call);
                        let name = func.get("name").and_then(Value::as_str).unwrap_or("tool");
                        let arguments = match func.get("arguments") {
                            Some(Value::String(raw)) => {
                                serde_json::from_str::<Value>(raw).unwrap_or_else(|_| json!({}))
                            }
                            Some(Value::Object(map)) => Value::Object(map.clone()),
                            _ => json!({}),
                        };
                        steps.push(json!({
                            "type": "function_call",
                            "id": id,
                            "name": name,
                            "arguments": arguments,
                        }));
                    }
                }
            }
            "tool" => {
                let call_id = message.tool_call_id.as_deref().unwrap_or("call_0");
                let name = message.name.as_deref().unwrap_or("tool");
                steps.push(json!({
                    "type": "function_result",
                    "call_id": call_id,
                    "name": name,
                    "result": [{ "type": "text", "text": message.content }],
                    "is_error": false,
                }));
            }
            _ => {
                let mut content: Vec<Value> = Vec::new();
                if !message.content.is_empty() {
                    content.push(json!({ "type": "text", "text": message.content }));
                }
                for image in &message.images {
                    if let Some((mime_type, data)) = data_url_image(image) {
                        content.push(json!({
                            "type": "image",
                            "mime_type": mime_type,
                            "data": data,
                        }));
                    }
                }
                if content.is_empty() {
                    content.push(json!({ "type": "text", "text": " " }));
                }
                steps.push(json!({
                    "type": "user_input",
                    "content": content,
                }));
            }
        }
    }

    if steps.is_empty() {
        steps.push(json!({
            "type": "user_input",
            "content": [{ "type": "text", "text": "Continue." }],
        }));
    }

    let max_output_tokens = request_max_tokens(request, 8192);
    let mut generation_config = json!({
        "max_output_tokens": max_output_tokens,
        "thinking_summaries": "auto",
    });
    if let Some(level) = interactions_thinking_level(model, &request.parameters) {
        generation_config["thinking_level"] = json!(level);
    }
    if let Some(stop) = stop_sequences(&request.parameters) {
        generation_config["stop_sequences"] = json!(stop);
    }

    let mut body = json!({
        "model": model,
        "input": steps,
        "generation_config": generation_config,
        "store": false,
        "stream": true,
    });
    if !system_parts.is_empty() {
        body["system_instruction"] = json!(system_parts.join("\n\n"));
    }
    if !request.tools.is_empty() {
        let tools: Vec<Value> = request
            .tools
            .iter()
            .filter_map(|tool| {
                let func = tool.get("function").unwrap_or(tool);
                let name = func.get("name").and_then(Value::as_str)?.trim();
                if name.is_empty() {
                    return None;
                }
                let mut item = json!({
                    "type": "function",
                    "name": name,
                });
                if let Some(desc) = func.get("description").and_then(Value::as_str) {
                    item["description"] = json!(desc);
                }
                if let Some(params) = func.get("parameters") {
                    item["parameters"] = params.clone();
                }
                Some(item)
            })
            .collect();
        if !tools.is_empty() {
            body["tools"] = Value::Array(tools);
        }
    }
    body
}

fn google_ai_plan_http_error(status: reqwest::StatusCode, error_body: Value) -> AppError {
    if status.as_u16() == 401 {
        return AppError::with_details(
            "google_ai_plan_unauthorized",
            "Google AI Ultra plan token was rejected (HTTP 401).",
            redact_sensitive_json(error_body),
        );
    }
    let raw_message = provider_error_text(&error_body).unwrap_or_default();
    let lower = raw_message.to_ascii_lowercase();
    if status.as_u16() == 429 {
        if lower.contains("monthly") || lower.contains("allowance") || lower.contains("per month") {
            return AppError::with_details(
                "llm_provider_error",
                "You've reached your monthly Google AI Ultra allowance in third-party apps. Switch to another connection or wait for it to reset.",
                redact_sensitive_json(error_body),
            );
        }
        return AppError::with_details(
            "llm_provider_error",
            "Google AI Ultra is rate-limiting requests right now. Retry in a moment.",
            redact_sensitive_json(error_body),
        );
    }
    if status.as_u16() == 403 {
        return AppError::with_details(
            "llm_provider_error",
            "Your Google account doesn't have an eligible Google AI Ultra plan or access was denied.",
            redact_sensitive_json(error_body),
        );
    }
    provider_http_error(status, error_body)
}

#[derive(Default)]
struct InteractionsStreamState {
    current_tool: Option<(String, String, String)>,
    tool_calls: Vec<Value>,
    saw_completion: bool,
    finish_reason: Option<String>,
    usage: Option<Value>,
}

fn flush_current_tool(
    state: &mut InteractionsStreamState,
    emit: &mut (impl FnMut(Value) -> AppResult<()> + Send),
) -> AppResult<()> {
    if let Some((id, name, args_json)) = state.current_tool.take() {
        let call = json!({
            "id": id,
            "type": "function",
            "function": {
                "name": name,
                "arguments": if args_json.trim().is_empty() { "{}".to_string() } else { args_json },
            }
        });
        state.tool_calls.push(call.clone());
        emit(json!({ "type": "tool_call", "data": call }))?;
    }
    Ok(())
}

fn join_text_parts(value: Option<&Value>) -> String {
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("")
        })
        .unwrap_or_default()
}

fn process_interactions_sse_block(
    block: &str,
    state: &mut InteractionsStreamState,
    emit: &mut (impl FnMut(Value) -> AppResult<()> + Send),
) -> AppResult<SseBlockStatus> {
    let payload = block
        .lines()
        .filter_map(|line| line.trim_start().strip_prefix("data:"))
        .map(str::trim)
        .collect::<Vec<_>>()
        .join("\n");
    if payload.is_empty() {
        return Ok(SseBlockStatus::Continue);
    }
    if payload == "[DONE]" {
        flush_current_tool(state, emit)?;
        return Ok(SseBlockStatus::Complete);
    }
    let event: Value = serde_json::from_str(&payload).map_err(|error| {
        AppError::new(
            "llm_stream_parse_error",
            provider_unreadable_reply_message(error),
        )
    })?;
    let event_type = event
        .get("event_type")
        .or_else(|| event.get("type"))
        .and_then(Value::as_str)
        .unwrap_or_default();

    match event_type {
        "error" => {
            let err = event.get("error").cloned().unwrap_or_else(|| event.clone());
            let redacted = redact_sensitive_json(json!({ "error": err }));
            return Err(AppError::with_details(
                "llm_provider_error",
                provider_stream_error_message(
                    "Google AI Ultra",
                    provider_error_text(&redacted).as_deref(),
                ),
                redacted["error"].clone(),
            ));
        }
        "step.start" => {
            flush_current_tool(state, emit)?;
            if let Some(step) = event.get("step") {
                match step.get("type").and_then(Value::as_str).unwrap_or_default() {
                    "thought" => {
                        let initial = join_text_parts(step.get("summary"));
                        if !initial.is_empty() {
                            emit(json!({ "type": "thinking", "text": initial, "data": initial }))?;
                        }
                    }
                    "model_output" => {
                        let initial = join_text_parts(step.get("content"));
                        if !initial.is_empty() {
                            emit(json!({ "type": "token", "text": initial, "data": initial }))?;
                        }
                    }
                    "function_call" => {
                        let id = step
                            .get("id")
                            .and_then(Value::as_str)
                            .unwrap_or("call_0")
                            .to_string();
                        let name = step
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or("tool")
                            .to_string();
                        let args = step
                            .get("arguments")
                            .filter(|value| !value.is_null())
                            .map(|value| value.to_string())
                            .unwrap_or_default();
                        state.current_tool = Some((id, name, args));
                    }
                    _ => {}
                }
            }
        }
        "step.delta" => {
            if let Some(delta) = event.get("delta") {
                let delta_type = delta
                    .get("type")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                match delta_type {
                    "text" => {
                        if let Some(text) = delta
                            .get("text")
                            .and_then(Value::as_str)
                            .filter(|text| !text.is_empty())
                        {
                            emit(json!({ "type": "token", "text": text, "data": text }))?;
                        }
                    }
                    "thought" | "thought_summary" | "raw_thought" => {
                        let text = delta
                            .get("text")
                            .and_then(Value::as_str)
                            .map(str::to_string)
                            .or_else(|| {
                                delta
                                    .get("content")
                                    .and_then(Value::as_str)
                                    .map(str::to_string)
                            })
                            .or_else(|| {
                                let joined = join_text_parts(delta.get("content"));
                                (!joined.is_empty()).then_some(joined)
                            })
                            .or_else(|| {
                                delta
                                    .get("content")
                                    .and_then(|c| c.get("text"))
                                    .and_then(Value::as_str)
                                    .map(str::to_string)
                            })
                            .unwrap_or_default();
                        if !text.is_empty() {
                            emit(json!({ "type": "thinking", "text": text, "data": text }))?;
                        }
                    }
                    "arguments" | "arguments_delta" => {
                        let chunk = delta
                            .get("arguments")
                            .or_else(|| delta.get("text"))
                            .and_then(Value::as_str)
                            .unwrap_or_default();
                        if state.current_tool.is_none() {
                            let id = delta
                                .get("id")
                                .and_then(Value::as_str)
                                .unwrap_or("call_0")
                                .to_string();
                            let name = delta
                                .get("name")
                                .and_then(Value::as_str)
                                .unwrap_or("tool")
                                .to_string();
                            state.current_tool = Some((id, name, String::new()));
                        }
                        if let Some((_, _, buf)) = state.current_tool.as_mut() {
                            buf.push_str(chunk);
                        }
                    }
                    _ => {}
                }
            }
        }
        "step.stop" => {
            flush_current_tool(state, emit)?;
            if let Some(usage) = event.get("usage") {
                state.usage = Some(usage.clone());
            }
        }
        "interaction.completed" | "interaction.complete" => {
            flush_current_tool(state, emit)?;
            state.saw_completion = true;
            let interaction = event.get("interaction").unwrap_or(&event);
            if let Some(usage) = interaction.get("usage").or(state.usage.as_ref()) {
                let normalized = json!({
                    "prompt_tokens": usage.get("total_input_tokens").and_then(Value::as_u64).unwrap_or(0),
                    "completion_tokens": usage.get("total_output_tokens").and_then(Value::as_u64).unwrap_or(0)
                        + usage.get("total_thought_tokens").and_then(Value::as_u64).unwrap_or(0),
                    "total_tokens": usage.get("total_tokens").and_then(Value::as_u64).unwrap_or(0),
                });
                state.usage = Some(normalized.clone());
                emit(json!({ "type": "usage", "data": normalized }))?;
            }
            let status = interaction
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("completed");
            if matches!(status, "failed" | "cancelled" | "budget_exceeded") {
                return Err(AppError::new(
                    "llm_provider_error",
                    format!("Google AI Ultra ended with status: {status}"),
                ));
            }
            let reason = if status == "incomplete" {
                "length"
            } else if !state.tool_calls.is_empty() {
                "tool_calls"
            } else {
                "stop"
            };
            state.finish_reason = Some(reason.to_string());
            emit(json!({ "type": "provider_metadata", "data": { "stopReason": reason } }))?;
            return Ok(SseBlockStatus::Complete);
        }
        _ => {}
    }

    Ok(SseBlockStatus::Continue)
}

pub(crate) async fn stream_google_ai_plan(
    request: LlmRequest,
    emit: &mut (impl FnMut(Value) -> AppResult<()> + Send),
) -> AppResult<()> {
    let token = request.connection.api_key.trim();
    if token.is_empty() {
        return Err(AppError::new(
            "google_ai_plan_auth_missing",
            "Sign in with Google (AI Ultra) in Connections first.",
        ));
    }
    let body = google_ai_plan_interactions_body(&request);
    log_prompt_connection_request(
        "google_ai_plan.interactions",
        GOOGLE_AI_PLAN_INTERACTIONS_URL,
        &request,
        &body,
    );
    let client = provider_http_client_for_url(GOOGLE_AI_PLAN_INTERACTIONS_URL).await?;
    let request_builder = client
        .post(GOOGLE_AI_PLAN_INTERACTIONS_URL)
        .header("Authorization", format!("Bearer {token}"))
        .header("Content-Type", "application/json")
        .header("Api-Revision", GOOGLE_AI_PLAN_API_REVISION)
        .header("User-Agent", GOOGLE_AI_PLAN_USER_AGENT)
        .json(&body);

    let response = send_provider_request(request_builder).await?;
    let status = response.status();
    if !status.is_success() {
        let error_body = read_error_response_details(response).await?;
        return Err(google_ai_plan_http_error(status, error_body));
    }

    let mut stream = response.bytes_stream();
    let mut buffer = String::new();
    let mut decoder = Utf8StreamDecoder::default();
    let mut state = InteractionsStreamState::default();
    let mut completed = false;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|error| {
            AppError::new("llm_stream_error", provider_transport_error_message(&error))
        })?;
        decoder.push_chunk(&chunk, &mut buffer);
        ensure_sse_buffer_within_limit(&buffer)?;
        while let Some(block) = take_sse_block(&mut buffer) {
            if process_interactions_sse_block(&block, &mut state, emit)? == SseBlockStatus::Complete
            {
                completed = true;
                break;
            }
        }
        if completed {
            break;
        }
    }
    if !completed {
        decoder.finish(&mut buffer);
    }
    if !completed
        && !buffer.trim().is_empty()
        && process_interactions_sse_block(&buffer, &mut state, emit)? == SseBlockStatus::Complete
    {
        completed = true;
    }
    ensure_sse_stream_completed(
        completed || state.saw_completion,
        "Google AI Ultra stream ended before completion. Retry the request.",
    )
}

pub(crate) async fn complete_google_ai_plan_rich(request: LlmRequest) -> AppResult<LlmCompletion> {
    let mut content = String::new();
    let mut tool_calls: Vec<Value> = Vec::new();
    let mut finish_reason: Option<String> = None;
    let mut usage: Option<Value> = None;

    stream_google_ai_plan(request, &mut |event| {
        match event
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or_default()
        {
            "token" => {
                if let Some(text) = event.get("text").and_then(Value::as_str) {
                    content.push_str(text);
                }
            }
            "tool_call" => {
                if let Some(data) = event.get("data") {
                    tool_calls.push(data.clone());
                }
            }
            "usage" => {
                if let Some(data) = event.get("data") {
                    usage = Some(data.clone());
                }
            }
            "provider_metadata" => {
                if let Some(reason) = event
                    .get("data")
                    .and_then(|d| d.get("stopReason"))
                    .and_then(Value::as_str)
                {
                    finish_reason = Some(reason.to_string());
                }
            }
            _ => {}
        }
        Ok(())
    })
    .await?;

    if content.trim().is_empty() && tool_calls.is_empty() {
        let message = if finish_reason.as_deref() == Some("length") {
            "The model hit its output token limit while thinking and returned no reply text. Lower Reasoning Effort or raise Max Tokens, or try another model.".to_string()
        } else {
            provider_empty_reply_message("Provider response did not contain assistant text")
        };
        return Err(AppError::new("llm_response_error", message));
    }

    Ok(LlmCompletion {
        content,
        tool_calls,
        finish_reason,
        usage,
        provider_metadata: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dpop_key_and_proof_produce_valid_three_part_jwt() {
        let key = generate_google_ai_plan_dpop_key().expect("keypair");
        let proof = sign_google_ai_plan_dpop_proof(
            &key,
            GOOGLE_AI_PLAN_TOKEN_URL,
            "jti-123",
            1_700_000_000,
            Some("nonce-abc"),
        )
        .expect("dpop proof");
        let parts: Vec<&str> = proof.split('.').collect();
        assert_eq!(parts.len(), 3);
        let header: Value =
            serde_json::from_slice(&URL_SAFE_NO_PAD.decode(parts[0]).unwrap()).unwrap();
        let claims: Value =
            serde_json::from_slice(&URL_SAFE_NO_PAD.decode(parts[1]).unwrap()).unwrap();
        let sig = URL_SAFE_NO_PAD.decode(parts[2]).unwrap();
        assert_eq!(header["typ"], "dpop+jwt");
        assert_eq!(header["alg"], "ES256");
        assert_eq!(header["jwk"]["crv"], "P-256");
        assert_eq!(claims["htm"], "POST");
        assert_eq!(claims["htu"], GOOGLE_AI_PLAN_TOKEN_URL);
        assert_eq!(claims["nonce"], "nonce-abc");
        assert_eq!(sig.len(), 64);
    }

    #[test]
    fn interactions_sse_emits_thinking_tokens_and_usage() {
        let mut state = InteractionsStreamState::default();
        let mut events: Vec<Value> = Vec::new();
        let mut emit = |v: Value| {
            events.push(v);
            Ok(())
        };
        let blocks = [
            "data: {\"event_type\":\"step.delta\",\"delta\":{\"type\":\"thought\",\"text\":\"hmm\"}}",
            "data: {\"event_type\":\"step.delta\",\"delta\":{\"type\":\"text\",\"text\":\"Hello\"}}",
            "data: {\"event_type\":\"interaction.completed\",\"interaction\":{\"status\":\"completed\",\"usage\":{\"total_input_tokens\":10,\"total_output_tokens\":5,\"total_thought_tokens\":2,\"total_tokens\":17}}}",
        ];
        assert_eq!(
            process_interactions_sse_block(blocks[0], &mut state, &mut emit).unwrap(),
            SseBlockStatus::Continue
        );
        assert_eq!(
            process_interactions_sse_block(blocks[1], &mut state, &mut emit).unwrap(),
            SseBlockStatus::Continue
        );
        assert_eq!(
            process_interactions_sse_block(blocks[2], &mut state, &mut emit).unwrap(),
            SseBlockStatus::Complete
        );
        assert_eq!(events[0]["type"], "thinking");
        assert_eq!(events[0]["text"], "hmm");
        assert_eq!(events[1]["type"], "token");
        assert_eq!(events[1]["text"], "Hello");
        assert_eq!(events[2]["type"], "usage");
        assert_eq!(events[2]["data"]["completion_tokens"], 7);
    }
}
