use super::super::images::percent_encode_component;
use super::super::shared::ParsedPath;
use super::core::{
    apply_headers, clear_setting, decoded_path, encode_path_preserving_slashes, header,
    image_binary, json_post, percent_decode_path_component, pooled_http_client, provider_secret,
    query_param, query_param_opt, query_string_owned, store_provider_secret, upstream_json,
};
use crate::state::AppState;
use marinara_core::{new_id, now_millis, AppError, AppResult};
use serde_json::{json, Value};

const DATACAT_API_BASE: &str = "https://datacat.run";
const DATACAT_IMAGE_BASE: &str = "https://ella.janitorai.com/bot-avatars";
const DATACAT_SESSION_KEY: &str = "bot-browser-datacat-session-token";
const DATACAT_DEFAULT_MIN_TOTAL_TOKENS: &str = "889";
const DATACAT_ALLOWED_IMAGE_HOSTS: &[(&str, bool)] = &[("ella.janitorai.com", false)];

fn normalized_csv(raw: &str) -> String {
    raw.split(',')
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .collect::<Vec<_>>()
        .join(",")
}

fn non_empty_query(route: &ParsedPath, key: &str, fallback: &str) -> String {
    query_param_opt(route, key)
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| fallback.to_string())
}

pub(crate) fn build_datacat_recent_url(route: &ParsedPath) -> String {
    let mut params = vec![
        ("limit".to_string(), non_empty_query(route, "limit", "80")),
        ("offset".to_string(), non_empty_query(route, "offset", "0")),
        ("summary".to_string(), "1".to_string()),
        (
            "minTotalTokens".to_string(),
            non_empty_query(route, "min_tokens", DATACAT_DEFAULT_MIN_TOTAL_TOKENS),
        ),
    ];

    if let Some(tag_ids) = query_param_opt(route, "tagIds") {
        let cleaned = normalized_csv(&tag_ids);
        if !cleaned.is_empty() {
            params.push(("tagIds".to_string(), cleaned));
        }
    }
    if let Some(q) = query_param_opt(route, "q") {
        let trimmed = q.trim();
        if !trimmed.is_empty() {
            params.push(("search".to_string(), trimmed.to_string()));
        }
    }

    format!(
        "{DATACAT_API_BASE}/api/characters/recent-public?{}",
        query_string_owned(&params)
    )
}

pub(crate) fn build_datacat_fresh_url(route: &ParsedPath) -> String {
    let params = vec![
        ("summary".to_string(), "1".to_string()),
        (
            "sortBy".to_string(),
            non_empty_query(route, "sortBy", "score"),
        ),
        (
            "limit24".to_string(),
            non_empty_query(route, "limit24", "80"),
        ),
        (
            "limitWeek".to_string(),
            non_empty_query(route, "limitWeek", "20"),
        ),
    ];

    format!(
        "{DATACAT_API_BASE}/api/characters/fresh?{}",
        query_string_owned(&params)
    )
}

pub(crate) fn build_datacat_tags_url(route: &ParsedPath) -> String {
    let mut params = vec![
        ("mode".to_string(), "recent".to_string()),
        (
            "minTotalTokens".to_string(),
            non_empty_query(route, "min_tokens", DATACAT_DEFAULT_MIN_TOTAL_TOKENS),
        ),
    ];

    if let Some(active_tag_ids) = query_param_opt(route, "activeTagIds") {
        let cleaned = normalized_csv(&active_tag_ids);
        if !cleaned.is_empty() {
            params.push(("activeTagIds".to_string(), cleaned));
        }
    }

    format!(
        "{DATACAT_API_BASE}/api/tags/faceted?{}",
        query_string_owned(&params)
    )
}

pub(crate) fn build_datacat_character_url(id: &str) -> String {
    let encoded = percent_encode_component(&percent_decode_path_component(id));
    format!("{DATACAT_API_BASE}/api/characters/{encoded}")
}

pub(crate) fn build_datacat_download_url(id: &str, timestamp_ms: u128) -> String {
    let encoded = percent_encode_component(&percent_decode_path_component(id));
    format!("{DATACAT_API_BASE}/api/characters/{encoded}/download?t={timestamp_ms}")
}

pub(crate) fn build_datacat_creator_url(id: &str) -> String {
    let encoded = percent_encode_component(&percent_decode_path_component(id));
    format!("{DATACAT_API_BASE}/api/creators/{encoded}")
}

pub(crate) fn build_datacat_creator_characters_url(id: &str, route: &ParsedPath) -> String {
    let encoded = percent_encode_component(&percent_decode_path_component(id));
    let params = vec![
        ("limit".to_string(), non_empty_query(route, "limit", "24")),
        ("offset".to_string(), non_empty_query(route, "offset", "0")),
        (
            "sortBy".to_string(),
            non_empty_query(route, "sortBy", "chat_count"),
        ),
    ];
    format!(
        "{DATACAT_API_BASE}/api/creators/{encoded}/characters?{}",
        query_string_owned(&params)
    )
}

pub(crate) fn build_datacat_avatar_url(path: &[&str]) -> String {
    let raw = decoded_path(path);
    if raw.starts_with("http://") || raw.starts_with("https://") {
        raw
    } else {
        let trimmed = raw.trim_start_matches('/');
        format!(
            "{DATACAT_IMAGE_BASE}/{}",
            encode_path_preserving_slashes(trimmed)
        )
    }
}

pub(crate) fn datacat_recent_as_fresh_response(recent: Value, reason: &str) -> AppResult<Value> {
    if recent.get("success").and_then(Value::as_bool) != Some(true) {
        return Err(AppError::new(
            "upstream_response_error",
            "DataCat recent-public fallback did not report success",
        ));
    }
    let Some(characters) = recent.get("characters").and_then(Value::as_array) else {
        return Err(AppError::new(
            "upstream_response_error",
            "DataCat recent-public fallback response missing characters array",
        ));
    };

    let last24h_window = json!({
        "count": characters.len(),
        "characters": characters,
        "available": true,
    });
    let this_week_window = json!({
        "count": 0,
        "characters": [],
        "available": false,
        "unavailable": true,
        "reason": reason,
    });

    Ok(json!({
        "success": true,
        "windows": {
            "last24h": last24h_window,
            "thisWeek": this_week_window,
        },
        "last24h": last24h_window,
        "thisWeek": this_week_window,
        "fallback": {
            "source": "recent-public",
            "reason": reason,
            "partial": true,
            "unavailableWindows": ["thisWeek"],
        },
    }))
}

pub(crate) async fn mint_datacat_session_token() -> AppResult<String> {
    let url = format!("{DATACAT_API_BASE}/api/liberator/identify");
    let body = json!({ "deviceToken": new_id() });
    let headers = [
        header("Accept", "application/json"),
        header("Origin", DATACAT_API_BASE),
        header("Referer", format!("{DATACAT_API_BASE}/")),
    ];
    let response = json_post(&url, &body, &headers).await?;
    let token = response
        .get("sessionToken")
        .or_else(|| response.get("token"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            AppError::new(
                "upstream_response_error",
                "DataCat identify response did not include a session token",
            )
        })?;
    Ok(token.to_string())
}

pub(crate) async fn get_datacat_session_token(
    state: &AppState,
    force_refresh: bool,
) -> AppResult<String> {
    if !force_refresh {
        let existing = provider_secret(state, DATACAT_SESSION_KEY)?;
        if !existing.is_empty() {
            return Ok(existing);
        }
    }
    let minted = mint_datacat_session_token().await?;
    store_provider_secret(state, DATACAT_SESSION_KEY, &minted)?;
    Ok(minted)
}

async fn datacat_json_get(state: &AppState, url: &str) -> AppResult<Value> {
    let client = pooled_http_client(30)?;
    let mut token = get_datacat_session_token(state, false).await?;

    for attempt in 0..2 {
        let headers = [
            header("Accept", "application/json"),
            header("Authorization", format!("Bearer {token}")),
            header("Origin", DATACAT_API_BASE),
            header("Referer", format!("{DATACAT_API_BASE}/")),
        ];
        let response = apply_headers(client.get(url), &headers)
            .send()
            .await
            .map_err(|error| AppError::new("upstream_request_failed", error.to_string()))?;

        if response.status() == reqwest::StatusCode::UNAUTHORIZED && attempt == 0 {
            let _ = clear_setting(state, DATACAT_SESSION_KEY);
            token = get_datacat_session_token(state, true).await?;
            continue;
        }

        return upstream_json(response).await;
    }

    Err(AppError::new(
        "upstream_request_failed",
        "DataCat request failed after session token refresh",
    ))
}

pub(crate) async fn recent(state: &AppState, route: &ParsedPath) -> AppResult<Value> {
    datacat_json_get(state, &build_datacat_recent_url(route)).await
}

pub(crate) async fn fresh(state: &AppState, route: &ParsedPath) -> AppResult<Value> {
    match datacat_json_get(state, &build_datacat_fresh_url(route)).await {
        Ok(value) => Ok(value),
        Err(error) if error.code == "upstream_json_error" => {
            let limit = query_param(route, "limit24", "80");
            let fallback_params = vec![
                (
                    "limit".to_string(),
                    if limit.trim().is_empty() {
                        "80".to_string()
                    } else {
                        limit
                    },
                ),
                ("offset".to_string(), "0".to_string()),
                ("summary".to_string(), "1".to_string()),
                (
                    "minTotalTokens".to_string(),
                    DATACAT_DEFAULT_MIN_TOTAL_TOKENS.to_string(),
                ),
            ];
            let fallback_url = format!(
                "{DATACAT_API_BASE}/api/characters/recent-public?{}",
                query_string_owned(&fallback_params)
            );
            let recent_payload = datacat_json_get(state, &fallback_url).await?;
            datacat_recent_as_fresh_response(recent_payload, &error.message)
        }
        Err(error) => Err(error),
    }
}

pub(crate) async fn tags(state: &AppState, route: &ParsedPath) -> AppResult<Value> {
    datacat_json_get(state, &build_datacat_tags_url(route)).await
}

pub(crate) async fn character(state: &AppState, id: &str) -> AppResult<Value> {
    datacat_json_get(state, &build_datacat_character_url(id)).await
}

pub(crate) async fn download(state: &AppState, id: &str) -> AppResult<Value> {
    datacat_json_get(state, &build_datacat_download_url(id, now_millis())).await
}

pub(crate) async fn creator(state: &AppState, id: &str) -> AppResult<Value> {
    datacat_json_get(state, &build_datacat_creator_url(id)).await
}

pub(crate) async fn creator_characters(
    state: &AppState,
    id: &str,
    route: &ParsedPath,
) -> AppResult<Value> {
    datacat_json_get(state, &build_datacat_creator_characters_url(id, route)).await
}

pub(crate) async fn avatar(path: &[&str]) -> AppResult<Value> {
    let url = build_datacat_avatar_url(path);
    image_binary(&url, "image/webp", DATACAT_ALLOWED_IMAGE_HOSTS).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn datacat_recent_as_fresh_response_transforms_valid_and_rejects_invalid_payloads() {
        let recent = json!({
            "success": true,
            "characters": [
                { "id": "c1", "name": "Alpha" },
                { "id": "c2", "name": "Beta" }
            ]
        });

        let fresh = datacat_recent_as_fresh_response(recent, "upstream returned invalid json")
            .expect("valid recent payload should convert to fresh shape");

        assert_eq!(fresh["success"], json!(true));
        assert_eq!(fresh["windows"]["last24h"]["count"], json!(2));
        assert_eq!(fresh["windows"]["last24h"]["available"], json!(true));
        assert_eq!(
            fresh["windows"]["last24h"]["characters"][0]["id"],
            json!("c1")
        );
        assert_eq!(fresh["last24h"], fresh["windows"]["last24h"]);

        assert_eq!(fresh["windows"]["thisWeek"]["available"], json!(false));
        assert_eq!(fresh["windows"]["thisWeek"]["unavailable"], json!(true));
        assert_eq!(fresh["windows"]["thisWeek"]["characters"], json!([]));
        assert_eq!(fresh["thisWeek"], fresh["windows"]["thisWeek"]);

        assert_eq!(fresh["fallback"]["source"], json!("recent-public"));
        assert_eq!(
            fresh["fallback"]["reason"],
            json!("upstream returned invalid json")
        );
        assert_eq!(fresh["fallback"]["partial"], json!(true));
        assert_eq!(fresh["fallback"]["unavailableWindows"], json!(["thisWeek"]));

        let err_false = datacat_recent_as_fresh_response(
            json!({ "success": false, "characters": [] }),
            "reason",
        )
        .unwrap_err();
        assert_eq!(err_false.code, "upstream_response_error");

        let err_missing_success =
            datacat_recent_as_fresh_response(json!({ "characters": [] }), "reason").unwrap_err();
        assert_eq!(err_missing_success.code, "upstream_response_error");

        let err_missing_chars =
            datacat_recent_as_fresh_response(json!({ "success": true }), "reason").unwrap_err();
        assert_eq!(err_missing_chars.code, "upstream_response_error");
    }

    #[test]
    fn datacat_url_builders_format_recent_fresh_tags_creator_characters_and_avatar() {
        let default_recent = build_datacat_recent_url(&ParsedPath::new("/datacat/recent"));
        assert_eq!(
            default_recent,
            "https://datacat.run/api/characters/recent-public?limit=80&offset=0&summary=1&minTotalTokens=889"
        );

        let custom_recent = build_datacat_recent_url(&ParsedPath::new(
            "/datacat/recent?limit=40&offset=80&min_tokens=500&tagIds=1,%202,,3&q=%20dragon+knight%20",
        ));
        assert_eq!(
            custom_recent,
            "https://datacat.run/api/characters/recent-public?limit=40&offset=80&summary=1&minTotalTokens=500&tagIds=1%2C2%2C3&search=dragon%20knight"
        );

        let default_fresh = build_datacat_fresh_url(&ParsedPath::new("/datacat/fresh"));
        assert_eq!(
            default_fresh,
            "https://datacat.run/api/characters/fresh?summary=1&sortBy=score&limit24=80&limitWeek=20"
        );

        let custom_fresh = build_datacat_fresh_url(&ParsedPath::new(
            "/datacat/fresh?sortBy=newest&limit24=50&limitWeek=0",
        ));
        assert_eq!(
            custom_fresh,
            "https://datacat.run/api/characters/fresh?summary=1&sortBy=newest&limit24=50&limitWeek=0"
        );

        let tags_url = build_datacat_tags_url(&ParsedPath::new(
            "/datacat/tags?min_tokens=1000&activeTagIds=10,%2020",
        ));
        assert_eq!(
            tags_url,
            "https://datacat.run/api/tags/faceted?mode=recent&minTotalTokens=1000&activeTagIds=10%2C20"
        );

        let creator_chars = build_datacat_creator_characters_url(
            "creator%20one",
            &ParsedPath::new(
                "/datacat/creator/creator%20one/characters?limit=12&offset=24&sortBy=newest",
            ),
        );
        assert_eq!(
            creator_chars,
            "https://datacat.run/api/creators/creator%20one/characters?limit=12&offset=24&sortBy=newest"
        );

        assert_eq!(
            build_datacat_avatar_url(&["https%3A%2F%2Fella.janitorai.com%2Fbot-avatars%2Fa.webp"]),
            "https://ella.janitorai.com/bot-avatars/a.webp"
        );
        assert_eq!(
            build_datacat_avatar_url(&["folder", "my%20avatar.webp"]),
            "https://ella.janitorai.com/bot-avatars/folder/my%20avatar.webp"
        );
    }
}
