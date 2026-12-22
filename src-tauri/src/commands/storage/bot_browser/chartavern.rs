use super::super::images::percent_encode_component;
use super::super::shared::ParsedPath;
use super::core::{
    apply_headers, clear_setting, decoded_path, encode_path_preserving_slashes, header,
    image_binary, percent_decode_path_component, pooled_http_client, provider_secret, query_param,
    query_param_opt, query_string_owned, store_provider_secret, truthy_query,
};
use crate::state::AppState;
use marinara_core::{AppError, AppResult};
use serde_json::{json, Map, Value};

const CT_SITE_BASE: &str = "https://character-tavern.com";
const CT_CARDS_CDN: &str = "https://cards.character-tavern.com";
const CT_CARDS_STORAGE: &str = "https://ct-cards.storage.character-tavern.com";
const CT_IMAGE_HOSTS: &[(&str, bool)] = &[
    ("ct-cards.storage.character-tavern.com", false),
    ("cards.character-tavern.com", false),
];
const CT_COOKIE_KEY: &str = "bot-browser-chartavern-cookie";
const DEVALUE_MAX_DEPTH: usize = 64;
const CT_MAX_COOKIE_LEN: usize = 4096;

pub(crate) fn ct_headers(cookie: &str) -> Vec<(&'static str, String)> {
    let mut headers = vec![
        header("Accept", "application/json"),
        header("Referer", format!("{CT_SITE_BASE}/")),
    ];
    if !cookie.is_empty() {
        headers.push(header("Cookie", cookie));
    }
    headers
}

pub(crate) fn chartavern_search_params(route: &ParsedPath) -> Vec<(String, String)> {
    let mut params = Vec::new();

    let query = query_param(route, "q", "");
    if !query.is_empty() {
        params.push(("query".to_string(), query));
    }

    params.push((
        "sort".to_string(),
        query_param(route, "sort", "most_popular"),
    ));
    params.push(("page".to_string(), query_param(route, "page", "1")));
    params.push(("limit".to_string(), query_param(route, "limit", "60")));

    if let Some(tags) = query_param_opt(route, "tags") {
        let trimmed = tags.trim();
        if !trimmed.is_empty() {
            params.push(("tags".to_string(), trimmed.to_string()));
        }
    }

    let mut excluded: Vec<String> = query_param_opt(route, "excludeTags")
        .map(|raw| {
            raw.split(',')
                .map(str::trim)
                .filter(|tag| !tag.is_empty())
                .map(ToOwned::to_owned)
                .collect()
        })
        .unwrap_or_default();

    let nsfw = query_param(route, "nsfw", "true");
    if nsfw != "true" && !excluded.iter().any(|tag| tag.eq_ignore_ascii_case("nsfw")) {
        excluded.push("nsfw".to_string());
    }
    if !excluded.is_empty() {
        params.push(("exclude_tags".to_string(), excluded.join(",")));
    }

    if let Some(min_tokens) = query_param_opt(route, "min_tokens") {
        let trimmed = min_tokens.trim();
        if !trimmed.is_empty() && trimmed != "0" {
            params.push(("minimum_tokens".to_string(), trimmed.to_string()));
        }
    }

    if let Some(max_tokens) = query_param_opt(route, "max_tokens") {
        let trimmed = max_tokens.trim();
        if !trimmed.is_empty() && trimmed != "0" {
            params.push(("maximum_tokens".to_string(), trimmed.to_string()));
        }
    }

    if truthy_query(route, "hasLorebook") {
        params.push(("hasLorebook".to_string(), "true".to_string()));
    }
    if truthy_query(route, "isOC") {
        params.push(("isOC".to_string(), "true".to_string()));
    }

    params
}

fn hydrate_devalue_child(flat: &[Value], value: &Value, depth: usize) -> Value {
    if let Some(index) = value.as_i64() {
        hydrate_devalue_index(flat, index, depth)
    } else {
        value.clone()
    }
}

fn hydrate_devalue_index(flat: &[Value], index: i64, depth: usize) -> Value {
    if depth > DEVALUE_MAX_DEPTH || index < 0 {
        return Value::Null;
    }
    let Some(item) = flat.get(index as usize) else {
        return Value::Null;
    };
    match item {
        Value::Array(items) => {
            if let Some(tag) = items.first().and_then(Value::as_str) {
                match tag {
                    "Date" => items.get(1).cloned().unwrap_or(Value::Null),
                    "Set" => Value::Array(
                        items[1..]
                            .iter()
                            .map(|entry| hydrate_devalue_child(flat, entry, depth + 1))
                            .collect(),
                    ),
                    _ => Value::Null,
                }
            } else {
                Value::Array(
                    items
                        .iter()
                        .map(|entry| hydrate_devalue_child(flat, entry, depth + 1))
                        .collect(),
                )
            }
        }
        Value::Object(map) => {
            let mut hydrated = Map::with_capacity(map.len());
            for (key, value) in map {
                hydrated.insert(key.clone(), hydrate_devalue_child(flat, value, depth + 1));
            }
            Value::Object(hydrated)
        }
        _ => item.clone(),
    }
}

pub(crate) fn devalue_unflatten(flat: &Value) -> Value {
    let Some(items) = flat.as_array() else {
        return Value::Null;
    };
    if items.is_empty() {
        return Value::Null;
    }
    hydrate_devalue_index(items, 0, 0)
}

pub(crate) fn parse_sveltekit_page_data(body: &str) -> AppResult<Value> {
    let first_line = body
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .ok_or_else(|| {
            AppError::new(
                "upstream_json_error",
                "Empty SvelteKit __data.json response",
            )
        })?;

    let parsed: Value = serde_json::from_str(first_line).map_err(|error| {
        AppError::with_details(
            "upstream_json_error",
            format!("Invalid SvelteKit __data.json response: {error}"),
            json!({ "body": body.chars().take(500).collect::<String>() }),
        )
    })?;

    match parsed.get("type").and_then(Value::as_str) {
        Some("data") => Ok(parsed),
        Some("redirect") => {
            let location = parsed.get("location").and_then(Value::as_str).unwrap_or("");
            let message = if location.is_empty() {
                "CharacterTavern redirected the request".to_string()
            } else {
                format!("CharacterTavern redirected to {location}")
            };
            Err(AppError::with_details(
                "upstream_request_failed",
                message,
                json!({ "location": location }),
            ))
        }
        _ => {
            let error_detail = parsed.get("error").cloned().unwrap_or(Value::Null);
            Err(AppError::with_details(
                "upstream_request_failed",
                "CharacterTavern returned an error response",
                json!({ "error": error_detail }),
            ))
        }
    }
}

pub(crate) fn sveltekit_node_field(page: &Value, field: &str) -> Option<Value> {
    let nodes = page.get("nodes").and_then(Value::as_array)?;
    for node in nodes.iter().rev() {
        if node.get("type").and_then(Value::as_str) != Some("data") {
            continue;
        }
        let Some(flat) = node.get("data") else {
            continue;
        };
        let hydrated = devalue_unflatten(flat);
        if let Some(value) = hydrated.get(field) {
            if !value.is_null() {
                return Some(value.clone());
            }
        }
    }
    None
}

pub(crate) fn chartavern_page_has_user(page: &Value) -> bool {
    sveltekit_node_field(page, "user").is_some_and(|value| !value.is_null())
}

pub(crate) fn chartavern_search_from_page_data(page: &Value) -> AppResult<Value> {
    let Some(mut results) = sveltekit_node_field(page, "searchResults") else {
        return Err(AppError::new(
            "upstream_response_error",
            "Missing searchResults in CharacterTavern response",
        ));
    };

    let Some(obj) = results.as_object_mut() else {
        return Err(AppError::new(
            "upstream_response_error",
            "Invalid searchResults in CharacterTavern response",
        ));
    };

    if let Some(hits) = obj.get_mut("hits").and_then(Value::as_array_mut) {
        for hit in hits {
            if let Some(hit_obj) = hit.as_object_mut() {
                if hit_obj.get("totalTokens").is_none_or(Value::is_null) {
                    if let Some(permanent) = hit_obj
                        .get("permanentTokens")
                        .filter(|value| !value.is_null())
                        .cloned()
                    {
                        hit_obj.insert("totalTokens".to_string(), permanent);
                    }
                }
            }
        }
    }

    Ok(results)
}

pub(crate) fn chartavern_character_from_page_data(page: &Value) -> AppResult<Value> {
    let Some(card) = sveltekit_node_field(page, "character").filter(Value::is_object) else {
        return Err(AppError::not_found("CharacterTavern character not found"));
    };
    Ok(json!({ "card": card }))
}

pub(crate) async fn ct_page_data(state: &AppState, url: &str) -> AppResult<Value> {
    let cookie = provider_secret(state, CT_COOKIE_KEY)?;
    let headers = ct_headers(&cookie);
    let client = pooled_http_client(30)?;
    let response = apply_headers(client.get(url), &headers)
        .send()
        .await
        .map_err(|error| AppError::new("upstream_request_failed", error.to_string()))?;

    let status = response.status();
    if status == reqwest::StatusCode::FORBIDDEN && !cookie.is_empty() {
        let _ = clear_setting(state, CT_COOKIE_KEY);
    }
    if !status.is_success() {
        let text = response.text().await.unwrap_or_default();
        return Err(AppError::with_details(
            "upstream_request_failed",
            format!("Upstream returned {status}"),
            json!({ "body": text.chars().take(500).collect::<String>() }),
        ));
    }

    let text = response
        .text()
        .await
        .map_err(|error| AppError::new("upstream_body_error", error.to_string()))?;
    parse_sveltekit_page_data(&text)
}

pub(crate) async fn ct_image_first_found(urls: &[String], fallback_mime: &str) -> AppResult<Value> {
    let mut last_error = None;
    for url in urls {
        match image_binary(url, fallback_mime, CT_IMAGE_HOSTS).await {
            Ok(value) => return Ok(value),
            Err(error) => last_error = Some(error),
        }
    }
    Err(last_error.unwrap_or_else(|| AppError::not_found("CharacterTavern image not found")))
}

pub(crate) async fn search(state: &AppState, route: &ParsedPath) -> AppResult<Value> {
    let params = chartavern_search_params(route);
    let url = format!(
        "{CT_SITE_BASE}/search/cards/__data.json?{}",
        query_string_owned(&params)
    );
    let page = ct_page_data(state, &url).await?;
    chartavern_search_from_page_data(&page)
}

pub(crate) async fn character(state: &AppState, author: &str, slug: &str) -> AppResult<Value> {
    let encoded_author = percent_encode_component(&percent_decode_path_component(author));
    let encoded_slug = percent_encode_component(&percent_decode_path_component(slug));
    let url = format!("{CT_SITE_BASE}/character/{encoded_author}/{encoded_slug}/__data.json");
    let page = ct_page_data(state, &url).await?;
    chartavern_character_from_page_data(&page)
}

pub(crate) async fn download(path: &[&str]) -> AppResult<Value> {
    let encoded = encode_path_preserving_slashes(&decoded_path(path));
    let urls = [
        format!("{CT_CARDS_STORAGE}/{encoded}.png?action=download"),
        format!("{CT_CARDS_CDN}/{encoded}.png"),
    ];
    ct_image_first_found(&urls, "image/png").await
}

pub(crate) async fn avatar(path: &[&str]) -> AppResult<Value> {
    let encoded = encode_path_preserving_slashes(&decoded_path(path));
    let urls = [
        format!("{CT_CARDS_STORAGE}/{encoded}.png?width=320&quality=85&format=auto"),
        format!("{CT_CARDS_CDN}/cdn-cgi/image/format=auto,width=320,quality=85/{encoded}.png"),
        format!("{CT_CARDS_CDN}/{encoded}.png"),
    ];
    ct_image_first_found(&urls, "image/webp").await
}

pub(crate) fn session(state: &AppState) -> AppResult<Value> {
    let cookie = provider_secret(state, CT_COOKIE_KEY)?;
    Ok(json!({ "active": !cookie.is_empty() }))
}

pub(crate) fn set_cookie(state: &AppState, body: &Value) -> AppResult<Value> {
    let raw = body
        .get("cookie")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    let stripped = raw.strip_prefix("session=").unwrap_or(raw);
    if stripped.is_empty() {
        return Err(AppError::invalid_input(
            "Missing CharacterTavern session cookie",
        ));
    }
    if stripped.len() > CT_MAX_COOKIE_LEN {
        return Err(AppError::invalid_input(
            "CharacterTavern session cookie is too long",
        ));
    }
    if stripped.contains(';') || stripped.chars().any(char::is_whitespace) {
        return Err(AppError::invalid_input(
            "Invalid CharacterTavern session cookie value",
        ));
    }
    store_provider_secret(state, CT_COOKIE_KEY, &format!("session={stripped}"))?;
    Ok(json!({ "ok": true, "stored": true }))
}

pub(crate) async fn validate(state: &AppState) -> AppResult<Value> {
    let cookie = provider_secret(state, CT_COOKIE_KEY)?;
    if cookie.is_empty() {
        return Ok(json!({ "valid": false, "reason": "no cookies stored" }));
    }

    let client = pooled_http_client(15)?;
    let url = format!("{CT_SITE_BASE}/search/cards/__data.json?query=test&limit=5");
    let response = apply_headers(client.get(&url), &ct_headers(&cookie))
        .send()
        .await
        .map_err(|error| AppError::new("upstream_request_failed", error.to_string()))?;

    let cleared_by_server = response
        .headers()
        .get_all(reqwest::header::SET_COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .any(|header_val| {
            header_val.contains("session=;")
                || header_val.to_ascii_lowercase().contains("max-age=0")
        });

    let status = response.status();
    if cleared_by_server || status == reqwest::StatusCode::FORBIDDEN {
        let _ = clear_setting(state, CT_COOKIE_KEY);
        return Ok(json!({ "valid": false, "reason": "session expired" }));
    }
    if !status.is_success() {
        return Ok(json!({
            "valid": false,
            "reason": format!("upstream returned {status}")
        }));
    }

    let text = response
        .text()
        .await
        .map_err(|error| AppError::new("upstream_body_error", error.to_string()))?;
    let page = parse_sveltekit_page_data(&text)?;
    if chartavern_page_has_user(&page) {
        Ok(json!({ "valid": true, "hasNsfw": false }))
    } else {
        Ok(json!({ "valid": false, "reason": "session not recognized" }))
    }
}

pub(crate) fn logout(state: &AppState) -> AppResult<Value> {
    clear_setting(state, CT_COOKIE_KEY)?;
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
    fn devalue_unflatten_resolves_refs_dates_sets_and_handles_edge_cases() {
        let flat = json!([
            {
                "name": 1,
                "missing": -1,
                "oob": 99,
                "createdAt": 2,
                "tags": 3,
                "unknown": 6,
                "nested": 7
            },
            "Aria",
            ["Date", "2026-05-01T12:00:00.000Z"],
            ["Set", 4, 5],
            "fantasy",
            "oc",
            ["BigInt", "9007199254740993"],
            [4, 8],
            { "count": 9 },
            42
        ]);

        let hydrated = devalue_unflatten(&flat);
        assert_eq!(
            hydrated,
            json!({
                "name": "Aria",
                "missing": null,
                "oob": null,
                "createdAt": "2026-05-01T12:00:00.000Z",
                "tags": ["fantasy", "oc"],
                "unknown": null,
                "nested": ["fantasy", { "count": 42 }]
            })
        );

        assert_eq!(devalue_unflatten(&json!({ "not": "array" })), Value::Null);
        assert_eq!(devalue_unflatten(&json!([])), Value::Null);
        assert_eq!(devalue_unflatten(&Value::Null), Value::Null);
    }

    #[test]
    fn devalue_unflatten_cuts_off_circular_references_at_depth_64() {
        let circular = json!([{ "next": 0 }]);
        let hydrated = devalue_unflatten(&circular);

        let mut cursor = &hydrated;
        let mut depth = 0;
        while let Some(next) = cursor.get("next") {
            if next.is_null() {
                break;
            }
            cursor = next;
            depth += 1;
        }
        assert_eq!(depth, DEVALUE_MAX_DEPTH);
        assert_eq!(cursor.get("next"), Some(&Value::Null));
    }

    #[test]
    fn parse_sveltekit_page_data_handles_multiline_html_redirect_and_error() {
        let multiline = "\n  {\"type\":\"data\",\"nodes\":[{\"type\":\"data\",\"data\":[{\"ok\":1},true]}]}\n{\"trailing\":true}\n";
        let ok =
            parse_sveltekit_page_data(multiline).expect("valid multiline payload should parse");
        assert_eq!(ok["type"], json!("data"));

        let html_err =
            parse_sveltekit_page_data("<!DOCTYPE html><html><body>502</body></html>").unwrap_err();
        assert_eq!(html_err.code, "upstream_json_error");

        let redirect_err =
            parse_sveltekit_page_data(r#"{"type":"redirect","location":"/login"}"#).unwrap_err();
        assert_eq!(redirect_err.code, "upstream_request_failed");
        assert!(redirect_err.message.contains("/login"));

        let error_node =
            parse_sveltekit_page_data(r#"{"type":"error","error":{"message":"Not Found"}}"#)
                .unwrap_err();
        assert_eq!(error_node.code, "upstream_request_failed");
        assert_eq!(
            error_node
                .details
                .as_ref()
                .and_then(|d| d.get("error"))
                .and_then(|e| e.get("message")),
            Some(&json!("Not Found"))
        );
    }

    #[test]
    fn chartavern_search_character_and_user_extract_from_page_data() {
        let page = json!({
            "type": "data",
            "nodes": [
                {
                    "type": "data",
                    "data": [{ "user": 1 }, { "id": 2 }, "user-42"]
                },
                {
                    "type": "data",
                    "data": [
                        { "searchResults": 1 },
                        { "hits": 2, "totalHits": 3, "totalPages": 4 },
                        [5, 8],
                        120,
                        2,
                        { "name": 6, "permanentTokens": 7 },
                        "Bot A",
                        650,
                        { "name": 9, "permanentTokens": 10, "totalTokens": 11 },
                        "Bot B",
                        300,
                        900
                    ]
                }
            ]
        });

        assert!(chartavern_page_has_user(&page));

        let results =
            chartavern_search_from_page_data(&page).expect("searchResults should extract");
        assert_eq!(results["totalHits"], json!(120));
        assert_eq!(results["totalPages"], json!(2));
        assert_eq!(results["hits"][0]["totalTokens"], json!(650));
        assert_eq!(results["hits"][1]["totalTokens"], json!(900));

        let missing_results = json!({
            "type": "data",
            "nodes": [{ "type": "data", "data": [{ "user": -1 }] }]
        });
        assert!(!chartavern_page_has_user(&missing_results));
        let err = chartavern_search_from_page_data(&missing_results).unwrap_err();
        assert_eq!(err.code, "upstream_response_error");

        let char_page = json!({
            "type": "data",
            "nodes": [
                {
                    "type": "data",
                    "data": [{ "character": 1 }, { "name": 2, "author": 3 }, "Knight", "alice"]
                }
            ]
        });
        let detail =
            chartavern_character_from_page_data(&char_page).expect("character should extract");
        assert_eq!(detail["card"]["name"], json!("Knight"));
        assert_eq!(detail["card"]["author"], json!("alice"));

        let missing_char = chartavern_character_from_page_data(&missing_results).unwrap_err();
        assert_eq!(missing_char.code, "not_found");
    }

    #[test]
    fn chartavern_search_params_applies_defaults_nsfw_tokens_and_flags() {
        let defaults = chartavern_search_params(&ParsedPath::new("/chartavern/search"));
        assert_eq!(
            defaults,
            vec![
                ("sort".to_string(), "most_popular".to_string()),
                ("page".to_string(), "1".to_string()),
                ("limit".to_string(), "60".to_string()),
            ]
        );

        let filtered = chartavern_search_params(&ParsedPath::new(
            "/chartavern/search?q=mage&nsfw=false&excludeTags=gore&min_tokens=0&max_tokens=2000&hasLorebook=true&isOC=1&tags=fantasy",
        ));
        assert_eq!(
            filtered,
            vec![
                ("query".to_string(), "mage".to_string()),
                ("sort".to_string(), "most_popular".to_string()),
                ("page".to_string(), "1".to_string()),
                ("limit".to_string(), "60".to_string()),
                ("tags".to_string(), "fantasy".to_string()),
                ("exclude_tags".to_string(), "gore,nsfw".to_string()),
                ("maximum_tokens".to_string(), "2000".to_string()),
                ("hasLorebook".to_string(), "true".to_string()),
                ("isOC".to_string(), "true".to_string()),
            ]
        );

        let deduped = chartavern_search_params(&ParsedPath::new(
            "/chartavern/search?nsfw=false&excludeTags=gore,NSFW&min_tokens=150&max_tokens=0",
        ));
        assert!(deduped.contains(&("exclude_tags".to_string(), "gore,NSFW".to_string())));
        assert!(deduped.contains(&("minimum_tokens".to_string(), "150".to_string())));
        assert!(!deduped.iter().any(|(k, _)| k == "maximum_tokens"));
    }

    #[test]
    fn chartavern_cookie_lifecycle_validates_encrypts_and_clears() {
        let (state, root) = test_state("chartavern-cookie");

        assert_eq!(
            session(&state).expect("empty session should succeed"),
            json!({ "active": false })
        );

        for invalid in [
            json!({}),
            json!({ "cookie": "" }),
            json!({ "cookie": "session=" }),
            json!({ "cookie": "abc; Path=/" }),
            json!({ "cookie": "abc def" }),
            json!({ "cookie": "abc\n123" }),
            json!({ "cookie": "x".repeat(CT_MAX_COOKIE_LEN + 1) }),
        ] {
            let err = set_cookie(&state, &invalid).unwrap_err();
            assert_eq!(err.code, "invalid_input");
        }

        let stored = set_cookie(&state, &json!({ "cookie": "session=secret-token-123" }))
            .expect("valid cookie with prefix should store");
        assert_eq!(stored, json!({ "ok": true, "stored": true }));
        assert_eq!(
            session(&state).expect("active session should report true"),
            json!({ "active": true })
        );

        let raw_record = state
            .storage
            .get("app-settings", CT_COOKIE_KEY)
            .expect("storage read should succeed")
            .expect("cookie record should exist");
        assert!(raw_record
            .get("encryptedValue")
            .and_then(Value::as_str)
            .is_some());
        assert!(raw_record.get("value").is_none());
        assert_eq!(
            provider_secret(&state, CT_COOKIE_KEY).expect("secret should decrypt"),
            "session=secret-token-123"
        );

        set_cookie(&state, &json!({ "cookie": "raw-token-456" }))
            .expect("cookie without prefix should store");
        assert_eq!(
            provider_secret(&state, CT_COOKIE_KEY).expect("secret should decrypt"),
            "session=raw-token-456"
        );

        assert_eq!(
            logout(&state).expect("logout should succeed"),
            json!({ "ok": true })
        );
        assert_eq!(
            session(&state).expect("session after logout should report false"),
            json!({ "active": false })
        );

        let _ = std::fs::remove_dir_all(root);
    }
}
