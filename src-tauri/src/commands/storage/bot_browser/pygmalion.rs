use super::super::images::percent_encode_component;
use super::super::shared::ParsedPath;
use super::core::{
    apply_headers, clear_setting, decoded_path, encode_path_preserving_slashes, header,
    image_binary, json_get, pooled_http_client, provider_secret, query_param, query_param_opt,
    store_provider_secret, truthy_query, upstream_json,
};
use crate::state::AppState;
use marinara_core::{AppError, AppResult};
use serde_json::{json, Map, Value};

const PYGMALION_API_BASE: &str = "https://server.pygmalion.chat/galatea.v1.PublicCharacterService";
const PYGMALION_ORIGIN: &str = "https://pygmalion.chat";
const PYGMALION_ASSETS_BASE: &str = "https://assets.pygmalion.chat";
const PYGMALION_TOKEN_KEY: &str = "bot-browser-pygmalion-token";
const PYGMALION_ALLOWED_IMAGE_HOSTS: &[(&str, bool)] = &[("assets.pygmalion.chat", false)];
const PYGMALION_MAX_TOKEN_LEN: usize = 8192;

pub(crate) fn split_csv(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(ToOwned::to_owned)
        .collect()
}

pub(crate) fn pygmalion_message(route: &ParsedPath) -> Value {
    let query = query_param(route, "q", "");
    let order_by_raw = query_param(route, "orderBy", "downloads");
    let order_by = if order_by_raw.trim().is_empty() {
        "downloads".to_string()
    } else {
        order_by_raw
    };
    let order_descending = query_param_opt(route, "orderDescending")
        .map(|value| {
            !matches!(
                value.trim().to_ascii_lowercase().as_str(),
                "false" | "0" | "no"
            )
        })
        .unwrap_or(true);
    let page_size = query_param(route, "pageSize", "48")
        .parse::<u64>()
        .ok()
        .filter(|&value| value > 0)
        .unwrap_or(48);
    let page = query_param(route, "page", "0").parse::<u64>().unwrap_or(0);

    let mut message = Map::new();
    message.insert("query".to_string(), json!(query));
    message.insert("orderBy".to_string(), json!(order_by));
    message.insert("orderDescending".to_string(), json!(order_descending));
    message.insert("pageSize".to_string(), json!(page_size));
    message.insert("page".to_string(), json!(page));

    if let Some(tags_include) = query_param_opt(route, "tagsInclude") {
        let tags = split_csv(&tags_include);
        if !tags.is_empty() {
            message.insert("tagsNamesInclude".to_string(), json!(tags));
        }
    }
    if let Some(tags_exclude) = query_param_opt(route, "tagsExclude") {
        let tags = split_csv(&tags_exclude);
        if !tags.is_empty() {
            message.insert("tagsNamesExclude".to_string(), json!(tags));
        }
    }

    Value::Object(message)
}

pub(crate) fn build_pygmalion_avatar_url(path: &[&str]) -> String {
    let raw = decoded_path(path);
    if raw.starts_with("http://") || raw.starts_with("https://") {
        raw
    } else {
        let trimmed = raw.trim_start_matches('/');
        format!(
            "{PYGMALION_ASSETS_BASE}/{}",
            encode_path_preserving_slashes(trimmed)
        )
    }
}

fn pygmalion_public_headers() -> Vec<(&'static str, String)> {
    vec![
        header("Accept", "application/json"),
        header("Origin", PYGMALION_ORIGIN),
        header("Referer", format!("{PYGMALION_ORIGIN}/")),
    ]
}

fn pygmalion_auth_headers(token: &str) -> Vec<(&'static str, String)> {
    vec![
        header("Accept", "application/json"),
        header("Content-Type", "application/json"),
        header("Connect-Protocol-Version", "1"),
        header("Authorization", format!("Bearer {token}")),
        header("Origin", PYGMALION_ORIGIN),
        header("Referer", format!("{PYGMALION_ORIGIN}/")),
    ]
}

async fn pygmalion_public_get(method: &str, message: &Value) -> AppResult<Value> {
    let encoded = percent_encode_component(
        &serde_json::to_string(message)
            .map_err(|error| AppError::new("serialization_error", error.to_string()))?,
    );
    let url = format!("{PYGMALION_API_BASE}/{method}?connect=v1&encoding=json&message={encoded}");
    json_get(&url, &pygmalion_public_headers()).await
}

async fn pygmalion_auth_post(
    state: &AppState,
    method: &str,
    message: &Value,
    token: &str,
) -> AppResult<Value> {
    let client = pooled_http_client(30)?;
    let url = format!("{PYGMALION_API_BASE}/{method}");
    let response = apply_headers(
        client.post(&url).json(message),
        &pygmalion_auth_headers(token),
    )
    .send()
    .await
    .map_err(|error| AppError::new("upstream_request_failed", error.to_string()))?;

    let status = response.status();
    if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
        let _ = clear_setting(state, PYGMALION_TOKEN_KEY);
    }

    upstream_json(response).await
}

pub(crate) async fn search(state: &AppState, route: &ParsedPath) -> AppResult<Value> {
    let mut message = pygmalion_message(route);
    let token = provider_secret(state, PYGMALION_TOKEN_KEY)?;
    if !token.is_empty() && truthy_query(route, "includeSensitive") {
        if let Some(obj) = message.as_object_mut() {
            obj.insert("includeSensitive".to_string(), json!(true));
        }
        pygmalion_auth_post(state, "CharacterSearch", &message, &token).await
    } else {
        pygmalion_public_get("CharacterSearch", &message).await
    }
}

pub(crate) async fn character(state: &AppState, route: &ParsedPath) -> AppResult<Value> {
    let id = query_param(route, "id", "");
    let trimmed_id = id.trim();
    if trimmed_id.is_empty() {
        return Err(AppError::invalid_input("Missing character id"));
    }

    let mut message = Map::new();
    message.insert("characterMetaId".to_string(), json!(trimmed_id));
    if let Some(version_id) = query_param_opt(route, "versionId") {
        let trimmed_version = version_id.trim();
        if !trimmed_version.is_empty() {
            message.insert("characterVersionId".to_string(), json!(trimmed_version));
        }
    }
    let payload = Value::Object(message);

    let token = provider_secret(state, PYGMALION_TOKEN_KEY)?;
    if !token.is_empty() {
        pygmalion_auth_post(state, "CharacterById", &payload, &token).await
    } else {
        pygmalion_public_get("CharacterById", &payload).await
    }
}

pub(crate) async fn avatar(path: &[&str]) -> AppResult<Value> {
    let url = build_pygmalion_avatar_url(path);
    image_binary(&url, "image/webp", PYGMALION_ALLOWED_IMAGE_HOSTS).await
}

pub(crate) fn session(state: &AppState) -> AppResult<Value> {
    let active = !provider_secret(state, PYGMALION_TOKEN_KEY)?.is_empty();
    Ok(json!({ "active": active, "hasToken": active }))
}

pub(crate) fn set_token(state: &AppState, body: &Value) -> AppResult<Value> {
    let raw = body
        .get("token")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim_start();
    let stripped = raw
        .strip_prefix("Bearer ")
        .or_else(|| raw.strip_prefix("bearer "))
        .unwrap_or(raw)
        .trim();
    if stripped.is_empty() {
        return Err(AppError::invalid_input("Missing Pygmalion auth token"));
    }
    if stripped.len() > PYGMALION_MAX_TOKEN_LEN {
        return Err(AppError::invalid_input("Pygmalion auth token is too long"));
    }
    if stripped.chars().any(char::is_whitespace) {
        return Err(AppError::invalid_input("Invalid Pygmalion auth token"));
    }
    store_provider_secret(state, PYGMALION_TOKEN_KEY, stripped)?;
    Ok(json!({ "ok": true, "stored": true }))
}

pub(crate) async fn validate(state: &AppState) -> AppResult<Value> {
    let token = provider_secret(state, PYGMALION_TOKEN_KEY)?;
    if token.is_empty() {
        return Ok(json!({ "valid": false, "reason": "no token stored" }));
    }

    let client = pooled_http_client(15)?;
    let url = format!("{PYGMALION_API_BASE}/CharacterSearch");
    let body = json!({
        "query": "",
        "orderBy": "downloads",
        "orderDescending": true,
        "pageSize": 1,
        "page": 0,
        "includeSensitive": true
    });
    let response = apply_headers(
        client.post(&url).json(&body),
        &pygmalion_auth_headers(&token),
    )
    .send()
    .await
    .map_err(|error| AppError::new("upstream_request_failed", error.to_string()))?;

    let status = response.status();
    if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
        let _ = clear_setting(state, PYGMALION_TOKEN_KEY);
        return Ok(json!({ "valid": false, "reason": "token expired or unauthorized" }));
    }
    if !status.is_success() {
        return Ok(json!({
            "valid": false,
            "reason": format!("upstream returned {status}")
        }));
    }

    Ok(json!({ "valid": true }))
}

pub(crate) fn logout(state: &AppState) -> AppResult<Value> {
    clear_setting(state, PYGMALION_TOKEN_KEY)?;
    Ok(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_state(label: &str) -> (AppState, std::path::PathBuf) {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let root =
            std::env::temp_dir().join(format!("de-koi-{label}-{}-{suffix}", std::process::id()));
        let state =
            AppState::from_data_dir(&root, Vec::new()).expect("test state should initialize");
        (state, root)
    }

    #[test]
    fn pygmalion_message_applies_defaults_sorting_paging_and_csv_tags() {
        let default_msg = pygmalion_message(&ParsedPath::new("/pygmalion/search"));
        assert_eq!(
            default_msg,
            json!({
                "query": "",
                "orderBy": "downloads",
                "orderDescending": true,
                "pageSize": 48,
                "page": 0
            })
        );

        let custom_msg = pygmalion_message(&ParsedPath::new(
            "/pygmalion/search?q=cyber+knight&orderBy=stars&orderDescending=false&pageSize=24&page=3&tagsInclude=sci-fi,%20mecha,,&tagsExclude=%20gore,%20angst",
        ));
        assert_eq!(
            custom_msg,
            json!({
                "query": "cyber knight",
                "orderBy": "stars",
                "orderDescending": false,
                "pageSize": 24,
                "page": 3,
                "tagsNamesInclude": ["sci-fi", "mecha"],
                "tagsNamesExclude": ["gore", "angst"]
            })
        );

        let fallback_msg = pygmalion_message(&ParsedPath::new(
            "/pygmalion/search?orderBy=&orderDescending=0&pageSize=0&page=bad&tagsInclude=,,",
        ));
        assert_eq!(fallback_msg["orderBy"], json!("downloads"));
        assert_eq!(fallback_msg["orderDescending"], json!(false));
        assert_eq!(fallback_msg["pageSize"], json!(48));
        assert_eq!(fallback_msg["page"], json!(0));
        assert!(fallback_msg.get("tagsNamesInclude").is_none());
    }

    #[test]
    fn pygmalion_token_lifecycle_strips_bearer_validates_encrypts_and_clears() {
        let (state, root) = test_state("pygmalion-token");

        assert_eq!(
            session(&state).expect("empty session should succeed"),
            json!({ "active": false, "hasToken": false })
        );

        for invalid in [
            json!({}),
            json!({ "token": "" }),
            json!({ "token": "   " }),
            json!({ "token": "Bearer   " }),
            json!({ "token": "bearer   " }),
            json!({ "token": "token with spaces" }),
            json!({ "token": "Bearer two parts" }),
            json!({ "token": "line1\nline2" }),
            json!({ "token": "a".repeat(PYGMALION_MAX_TOKEN_LEN + 1) }),
        ] {
            let err = set_token(&state, &invalid).unwrap_err();
            assert_eq!(err.code, "invalid_input");
        }

        assert_eq!(
            set_token(&state, &json!({ "token": "Bearer secret-jwt-123" }))
                .expect("Bearer-prefixed token should store"),
            json!({ "ok": true, "stored": true })
        );
        assert_eq!(
            session(&state).expect("active session should report true"),
            json!({ "active": true, "hasToken": true })
        );
        assert_eq!(
            provider_secret(&state, PYGMALION_TOKEN_KEY).expect("token should decrypt"),
            "secret-jwt-123"
        );

        let raw_record = state
            .storage
            .get("app-settings", PYGMALION_TOKEN_KEY)
            .expect("storage read should succeed")
            .expect("token record should exist");
        assert!(raw_record
            .get("encryptedValue")
            .and_then(Value::as_str)
            .is_some());
        assert!(raw_record.get("value").is_none());

        set_token(&state, &json!({ "token": "bearer lower-jwt-456" }))
            .expect("lowercase bearer token should store");
        assert_eq!(
            provider_secret(&state, PYGMALION_TOKEN_KEY).expect("token should decrypt"),
            "lower-jwt-456"
        );

        assert_eq!(
            logout(&state).expect("logout should succeed"),
            json!({ "ok": true })
        );
        assert_eq!(
            session(&state).expect("session after logout should report false"),
            json!({ "active": false, "hasToken": false })
        );

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn build_pygmalion_avatar_url_normalizes_full_and_relative_paths() {
        assert_eq!(
            build_pygmalion_avatar_url(&["https%3A%2F%2Fassets.pygmalion.chat%2Favatars%2Fa.webp"]),
            "https://assets.pygmalion.chat/avatars/a.webp"
        );
        assert_eq!(
            build_pygmalion_avatar_url(&["avatars", "my%20bot", "pic.webp"]),
            "https://assets.pygmalion.chat/avatars/my%20bot/pic.webp"
        );
    }
}
