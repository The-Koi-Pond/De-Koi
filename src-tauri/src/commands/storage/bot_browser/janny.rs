use super::super::images::percent_encode_component;
use super::super::shared::ParsedPath;
use super::core::{
    apply_headers, clear_setting, decoded_path, encode_path_preserving_slashes, header,
    image_binary, now_millis_u64, percent_decode_path_component, pooled_http_client, query_param,
    query_param_opt, truthy_query, upstream_json,
};
use crate::state::AppState;
use marinara_core::{AppError, AppResult};
use serde_json::{json, Map, Value};

const APP_SETTINGS_COLLECTION: &str = "app-settings";
const JANNY_SEARCH_URL: &str = "https://search.jannyai.com/multi-search";
const JANNY_IMAGE_BASE: &str = "https://image.jannyai.com/bot-avatars";
const JANNY_SITE_BASE: &str = "https://jannyai.com";
const JANNY_FALLBACK_TOKEN: &str =
    "88a6463b66e04fb07ba87ee3db06af337f492ce511d93df6e2d2968cb2ff2b30";
const JANNY_TOKEN_KEY: &str = "bot-browser-janny-token";
const JANNY_FALLBACK_TTL_MS: u64 = 60_000;
const JANNY_SCRAPED_TTL_MS: u64 = 5 * 60_000;
const JANNY_ALLOWED_IMAGE_HOSTS: &[(&str, bool)] = &[("image.jannyai.com", false)];

pub(crate) fn cached_janny_token(state: &AppState) -> AppResult<Option<String>> {
    cached_janny_token_at(state, now_millis_u64())
}

fn cached_janny_token_at(state: &AppState, now_ms: u64) -> AppResult<Option<String>> {
    let Some(record) = state
        .storage
        .get(APP_SETTINGS_COLLECTION, JANNY_TOKEN_KEY)?
    else {
        return Ok(None);
    };
    let Some(value) = record
        .get("value")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return Ok(None);
    };
    let Some(fetched_at) = record.get("fetchedAt").and_then(Value::as_u64) else {
        return Ok(None);
    };
    let is_fallback = record
        .get("isFallback")
        .and_then(Value::as_bool)
        .unwrap_or(false)
        || value == JANNY_FALLBACK_TOKEN;
    let ttl_ms = if is_fallback {
        JANNY_FALLBACK_TTL_MS
    } else {
        JANNY_SCRAPED_TTL_MS
    };
    if now_ms.saturating_sub(fetched_at) < ttl_ms {
        Ok(Some(value.to_string()))
    } else {
        Ok(None)
    }
}

fn store_janny_token(state: &AppState, token: &str, is_fallback: bool) -> AppResult<()> {
    state.storage.upsert_with_id(
        APP_SETTINGS_COLLECTION,
        JANNY_TOKEN_KEY,
        json!({
            "value": token,
            "isFallback": is_fallback,
            "fetchedAt": now_millis_u64(),
        }),
    )?;
    Ok(())
}

pub(crate) fn find_asset_js(content: &str, prefix: &str) -> Option<String> {
    if prefix.is_empty() {
        return None;
    }
    let bytes = content.as_bytes();
    let mut search_from = 0;
    while let Some(rel) = content[search_from..].find(prefix) {
        let start = search_from + rel;
        search_from = start + prefix.len();
        if start > 0 && bytes[start - 1].is_ascii_alphanumeric() {
            continue;
        }
        let mut end = start + prefix.len();
        while end < bytes.len()
            && (bytes[end].is_ascii_alphanumeric() || matches!(bytes[end], b'.' | b'-' | b'_'))
        {
            end += 1;
        }
        let candidate = &content[start..end];
        if !candidate.ends_with(".js") {
            continue;
        }
        let after_prefix = &candidate[prefix.len()..];
        let valid_stem = if prefix.ends_with('.') {
            after_prefix.len() > ".js".len()
        } else {
            after_prefix.starts_with('.') && after_prefix.len() > "..js".len()
        };
        if valid_stem {
            return Some(candidate.to_string());
        }
    }
    None
}

pub(crate) fn find_hex_token(content: &str) -> Option<String> {
    let bytes = content.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        if !bytes[index].is_ascii_alphanumeric() {
            index += 1;
            continue;
        }
        let start = index;
        let mut all_hex = true;
        while index < bytes.len() && bytes[index].is_ascii_alphanumeric() {
            if !bytes[index].is_ascii_hexdigit() {
                all_hex = false;
            }
            index += 1;
        }
        if all_hex && index - start == 64 {
            return Some(content[start..index].to_string());
        }
    }
    None
}

async fn fetch_text_direct(url: &str) -> Option<String> {
    let client = pooled_http_client(15).ok()?;
    let response = apply_headers(
        client.get(url),
        &[header(
            "Accept",
            "text/html,application/xhtml+xml,application/javascript,*/*",
        )],
    )
    .send()
    .await
    .ok()?;
    if !response.status().is_success() {
        return None;
    }
    response.text().await.ok().filter(|text| !text.is_empty())
}

async fn fetch_janny_text_with_proxy_fallback(url: &str) -> Option<String> {
    if let Some(body) = fetch_text_direct(url).await {
        return Some(body);
    }
    let proxied = format!(
        "https://corsproxy.io/?url={}",
        percent_encode_component(url)
    );
    fetch_text_direct(&proxied).await
}

async fn scrape_janny_token() -> (String, bool) {
    let search_url = format!("{JANNY_SITE_BASE}/characters/search");
    let Some(html) = fetch_janny_text_with_proxy_fallback(&search_url).await else {
        return (JANNY_FALLBACK_TOKEN.to_string(), true);
    };

    let mut config_js = find_asset_js(&html, "client-config.");
    if config_js.is_none() {
        if let Some(search_page_js) = find_asset_js(&html, "SearchPage.") {
            let search_page_url = format!("{JANNY_SITE_BASE}/_astro/{search_page_js}");
            if let Some(js) = fetch_janny_text_with_proxy_fallback(&search_page_url).await {
                config_js = find_asset_js(&js, "client-config.");
            }
        }
    }

    if let Some(config_file) = config_js {
        let config_url = format!("{JANNY_SITE_BASE}/_astro/{config_file}");
        if let Some(js) = fetch_janny_text_with_proxy_fallback(&config_url).await {
            if let Some(token) = find_hex_token(&js) {
                return (token, false);
            }
        }
    }

    (JANNY_FALLBACK_TOKEN.to_string(), true)
}

async fn resolve_janny_token(state: &AppState, force: bool) -> AppResult<String> {
    if !force {
        if let Some(cached) = cached_janny_token(state)? {
            return Ok(cached);
        }
    }
    let (token, is_fallback) = scrape_janny_token().await;
    store_janny_token(state, &token, is_fallback)?;
    Ok(token)
}

pub(crate) fn janny_search_payload_from_query(route: &ParsedPath) -> Value {
    let q = query_param(route, "q", "");
    let page = query_param(route, "page", "1")
        .parse::<u64>()
        .ok()
        .filter(|&value| value > 0)
        .unwrap_or(1);
    let limit = query_param(route, "limit", "80")
        .parse::<u64>()
        .ok()
        .filter(|&value| value > 0)
        .unwrap_or(80);
    let min_tokens = query_param(route, "min_tokens", "29")
        .parse::<u64>()
        .unwrap_or(29);
    let max_tokens = query_param(route, "max_tokens", "100000")
        .parse::<u64>()
        .unwrap_or(100_000);
    let sort = query_param(route, "sort", "newest");
    let nsfw = query_param(route, "nsfw", "true");
    let show_low_quality = query_param(route, "showLowQuality", "false");

    let mut filters = vec![
        format!("totalToken >= {min_tokens}"),
        format!("totalToken <= {max_tokens}"),
    ];
    if !nsfw.trim().eq_ignore_ascii_case("true") {
        filters.push("isNsfw = false".to_string());
    }
    if !show_low_quality.trim().eq_ignore_ascii_case("true") {
        filters.push("isLowQuality = false".to_string());
    }
    if let Some(tag_csv) = query_param_opt(route, "tagIds") {
        let tag_exprs: Vec<String> = tag_csv
            .split(',')
            .map(str::trim)
            .filter(|tag| !tag.is_empty())
            .map(|tag| format!("tagIds = {tag}"))
            .collect();
        if !tag_exprs.is_empty() {
            filters.push(tag_exprs.join(" AND "));
        }
    }

    let mut query_obj = Map::new();
    query_obj.insert("indexUid".to_string(), json!("janny-characters"));
    query_obj.insert("q".to_string(), json!(q));
    query_obj.insert(
        "facets".to_string(),
        json!(["isLowQuality", "isNsfw", "tagIds", "totalToken"]),
    );
    query_obj.insert("attributesToCrop".to_string(), json!(["description:300"]));
    query_obj.insert("cropMarker".to_string(), json!("..."));
    query_obj.insert(
        "attributesToHighlight".to_string(),
        json!(["name", "description"]),
    );
    query_obj.insert("highlightPreTag".to_string(), json!("__ais-highlight__"));
    query_obj.insert("highlightPostTag".to_string(), json!("__/ais-highlight__"));
    query_obj.insert("hitsPerPage".to_string(), json!(limit));
    query_obj.insert("page".to_string(), json!(page));
    query_obj.insert("filter".to_string(), json!(filters));

    let sort_value = match sort.trim() {
        "oldest" => Some(json!(["createdAtStamp:asc"])),
        "tokens_desc" => Some(json!(["totalToken:desc"])),
        "tokens_asc" => Some(json!(["totalToken:asc"])),
        "relevant" => None,
        _ => Some(json!(["createdAtStamp:desc"])),
    };
    if let Some(sort_arr) = sort_value {
        query_obj.insert("sort".to_string(), sort_arr);
    }

    json!({ "queries": [Value::Object(query_obj)] })
}

async fn janny_search(
    state: &AppState,
    payload: &Value,
    explicit_token: Option<&str>,
) -> AppResult<Value> {
    let client = pooled_http_client(30)?;
    let mut current_token = match explicit_token {
        Some(token) => token.to_string(),
        None => resolve_janny_token(state, false).await?,
    };

    for attempt in 0..2 {
        let headers = [
            header("Authorization", format!("Bearer {current_token}")),
            header("Accept", "*/*"),
            header("Content-Type", "application/json"),
            header("Origin", JANNY_SITE_BASE),
            header("Referer", format!("{JANNY_SITE_BASE}/")),
            header(
                "x-meilisearch-client",
                "Meilisearch instant-meilisearch (v0.19.0) ; Meilisearch JavaScript (v0.41.0)",
            ),
            header("Sec-Fetch-Dest", "empty"),
            header("Sec-Fetch-Mode", "cors"),
            header("Sec-Fetch-Site", "same-site"),
            header(
                "sec-ch-ua",
                "\"Chromium\";v=\"131\", \"Not_A Brand\";v=\"24\"",
            ),
            header("sec-ch-ua-mobile", "?0"),
            header("sec-ch-ua-platform", "\"Windows\""),
        ];

        let response = apply_headers(client.post(JANNY_SEARCH_URL).json(payload), &headers)
            .send()
            .await
            .map_err(|error| AppError::new("upstream_request_failed", error.to_string()))?;

        let status = response.status();
        let cf_mitigated = response.headers().get("cf-mitigated").is_some();

        if status == reqwest::StatusCode::FORBIDDEN && cf_mitigated {
            let _ = clear_setting(state, JANNY_TOKEN_KEY);
            return Err(AppError::new(
                "upstream_blocked",
                "JannyAI search request was blocked by Cloudflare",
            ));
        }

        if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
            let _ = clear_setting(state, JANNY_TOKEN_KEY);
            if explicit_token.is_none() && attempt == 0 {
                current_token = resolve_janny_token(state, true).await?;
                continue;
            }
        }

        return upstream_json(response).await;
    }

    Err(AppError::new(
        "upstream_request_failed",
        "JannyAI search failed after token refresh",
    ))
}

pub(crate) fn is_janny_challenge_html(html: &str) -> bool {
    html.len() < 1000
        || html.contains("Just a moment")
        || html.contains("cf-challenge")
        || html.contains("challenge-platform")
        || !html.contains("astro-island")
}

pub(crate) fn html_unescape(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(amp_idx) = rest.find('&') {
        out.push_str(&rest[..amp_idx]);
        let tail = &rest[amp_idx..];
        if let Some(after) = tail.strip_prefix("&quot;") {
            out.push('"');
            rest = after;
        } else if let Some(after) = tail.strip_prefix("&amp;") {
            out.push('&');
            rest = after;
        } else if let Some(after) = tail.strip_prefix("&lt;") {
            out.push('<');
            rest = after;
        } else if let Some(after) = tail.strip_prefix("&gt;") {
            out.push('>');
            rest = after;
        } else if let Some(after) = tail.strip_prefix("&#39;") {
            out.push('\'');
            rest = after;
        } else {
            out.push('&');
            rest = &tail[1..];
        }
    }
    out.push_str(rest);
    out
}

pub(crate) fn strip_html_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out
}

fn find_tag_end(html: &str, start: usize) -> Option<usize> {
    let bytes = html.as_bytes();
    let mut index = start;
    let mut quote: Option<u8> = None;
    while index < bytes.len() {
        let byte = bytes[index];
        match quote {
            Some(q) if byte == q => quote = None,
            Some(_) => {}
            None if byte == b'"' || byte == b'\'' => quote = Some(byte),
            None if byte == b'>' => return Some(index),
            None => {}
        }
        index += 1;
    }
    None
}

fn extract_html_attr<'a>(tag: &'a str, attr_name: &str) -> Option<&'a str> {
    let bytes = tag.as_bytes();
    let mut search_from = 0;
    while let Some(rel) = tag[search_from..].find(attr_name) {
        let start = search_from + rel;
        search_from = start + attr_name.len();
        if start > 0
            && (bytes[start - 1].is_ascii_alphanumeric() || matches!(bytes[start - 1], b'-' | b'_'))
        {
            continue;
        }
        let mut pos = start + attr_name.len();
        while pos < bytes.len() && bytes[pos].is_ascii_whitespace() {
            pos += 1;
        }
        if pos >= bytes.len() || bytes[pos] != b'=' {
            continue;
        }
        pos += 1;
        while pos < bytes.len() && bytes[pos].is_ascii_whitespace() {
            pos += 1;
        }
        if pos >= bytes.len() {
            return None;
        }
        let quote = bytes[pos];
        if quote == b'"' || quote == b'\'' {
            let val_start = pos + 1;
            let val_end = tag[val_start..].find(quote as char)? + val_start;
            return Some(&tag[val_start..val_end]);
        }
    }
    None
}

pub(crate) fn extract_janny_astro_props(html: &str) -> Option<Value> {
    let mut fallback: Option<Value> = None;
    let mut search_from = 0;
    let needle = "<astro-island";

    while let Some(rel) = html[search_from..].find(needle) {
        let start = search_from + rel;
        let after_name = start + needle.len();
        search_from = after_name;
        if let Some(next_byte) = html.as_bytes().get(after_name) {
            if !next_byte.is_ascii_whitespace() && *next_byte != b'>' {
                continue;
            }
        }
        let Some(tag_end) = find_tag_end(html, after_name) else {
            break;
        };
        let tag = &html[start..=tag_end];
        search_from = tag_end + 1;

        let Some(raw_props) = extract_html_attr(tag, "props") else {
            continue;
        };
        let unescaped = html_unescape(raw_props);
        let Ok(parsed) = serde_json::from_str::<Value>(&unescaped) else {
            continue;
        };

        if extract_html_attr(tag, "component-export") == Some("CharacterButtons") {
            return Some(parsed);
        }
        if fallback.is_none() && unescaped.contains("\"character\"") {
            fallback = Some(parsed);
        }
    }

    fallback
}

pub(crate) fn decode_astro_value(value: &Value) -> Value {
    match value {
        Value::Array(items) => {
            if items.len() == 2 {
                if let Some(kind) = items[0].as_u64() {
                    return match kind {
                        0 => decode_astro_value(&items[1]),
                        1 => match &items[1] {
                            Value::Array(elements) => {
                                Value::Array(elements.iter().map(decode_astro_value).collect())
                            }
                            other => decode_astro_value(other),
                        },
                        _ => items[1].clone(),
                    };
                }
            }
            Value::Array(items.iter().map(decode_astro_value).collect())
        }
        Value::Object(map) => {
            let mut decoded = Map::with_capacity(map.len());
            for (key, val) in map {
                decoded.insert(key.clone(), decode_astro_value(val));
            }
            Value::Object(decoded)
        }
        _ => value.clone(),
    }
}

pub(crate) fn extract_janny_creator_username(html: &str) -> Option<String> {
    let creator_pos = html.find("Creator:")?;
    let after_creator = &html[creator_pos + "Creator:".len()..];
    let lower = after_creator.to_ascii_lowercase();
    let mut search_from = 0;
    let a_start = loop {
        let rel = lower[search_from..].find("<a")?;
        let candidate = search_from + rel;
        let next = lower.as_bytes().get(candidate + 2).copied();
        if matches!(
            next,
            Some(b'>') | Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r')
        ) {
            break candidate;
        }
        search_from = candidate + 2;
    };
    let open_end = find_tag_end(after_creator, a_start + 2)?;
    let inner_start = open_end + 1;
    let close_rel = lower[inner_start..].find("</a>")?;
    let inner = &after_creator[inner_start..inner_start + close_rel];
    let stripped = strip_html_tags(inner);
    let unescaped = html_unescape(&stripped);
    let username = unescaped.trim().trim_start_matches('@').trim();
    if username.is_empty() {
        None
    } else {
        Some(username.to_string())
    }
}

pub(crate) async fn backfill_janny_from_search(
    state: &AppState,
    char_id: &str,
    character: &mut Value,
) {
    let needs_tags = character
        .get("tagIds")
        .and_then(Value::as_array)
        .is_none_or(Vec::is_empty);
    let needs_creator_id = character
        .get("creatorId")
        .and_then(Value::as_str)
        .map(str::trim)
        .is_none_or(str::is_empty);
    if !needs_tags && !needs_creator_id {
        return;
    }

    let Some(name) = character
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
    else {
        return;
    };

    let payload = json!({
        "queries": [{
            "indexUid": "janny-characters",
            "q": name,
            "hitsPerPage": 20,
            "page": 1
        }]
    });
    let Ok(response) = janny_search(state, &payload, None).await else {
        return;
    };
    let Some(hits) = response
        .get("results")
        .and_then(Value::as_array)
        .and_then(|results| results.first())
        .and_then(|first| first.get("hits"))
        .and_then(Value::as_array)
    else {
        return;
    };
    let Some(matched) = hits
        .iter()
        .find(|hit| hit.get("id").and_then(Value::as_str) == Some(char_id))
    else {
        return;
    };
    let Some(char_obj) = character.as_object_mut() else {
        return;
    };

    if needs_tags {
        if let Some(tag_ids) = matched
            .get("tagIds")
            .filter(|value| value.as_array().is_some_and(|items| !items.is_empty()))
        {
            char_obj.insert("tagIds".to_string(), tag_ids.clone());
        }
    }
    if needs_creator_id {
        if let Some(creator_id) = matched
            .get("creatorId")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            char_obj.insert(
                "creatorId".to_string(),
                Value::String(creator_id.to_string()),
            );
        }
    }
}

pub(crate) fn build_janny_avatar_url(path: &[&str]) -> String {
    format!(
        "{JANNY_IMAGE_BASE}/{}",
        encode_path_preserving_slashes(&decoded_path(path))
    )
}

pub(crate) async fn token(state: &AppState, route: &ParsedPath) -> AppResult<Value> {
    let force = truthy_query(route, "force");
    let resolved = resolve_janny_token(state, force).await?;
    Ok(json!({ "token": resolved }))
}

pub(crate) async fn search_get(state: &AppState, route: &ParsedPath) -> AppResult<Value> {
    let payload = janny_search_payload_from_query(route);
    janny_search(state, &payload, None).await
}

pub(crate) async fn search_post(state: &AppState, body: Value) -> AppResult<Value> {
    let explicit_token = body
        .get("token")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let payload = body.get("payload").cloned().unwrap_or(body);
    janny_search(state, &payload, explicit_token.as_deref()).await
}

pub(crate) async fn character(
    state: &AppState,
    char_id: &str,
    route: &ParsedPath,
) -> AppResult<Value> {
    let decoded_id = percent_decode_path_component(char_id);
    let slug = query_param(route, "slug", "character");
    let url = format!(
        "{JANNY_SITE_BASE}/characters/{}_{}",
        percent_encode_component(&decoded_id),
        percent_encode_component(&slug)
    );

    let client = pooled_http_client(30)?;
    let response = apply_headers(
        client.get(&url),
        &[header("Accept", "text/html,application/xhtml+xml,*/*")],
    )
    .send()
    .await
    .map_err(|error| AppError::new("upstream_request_failed", error.to_string()))?;

    let status = response.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        return Err(AppError::not_found("Character not found"));
    }
    if !status.is_success() {
        return Err(AppError::new(
            "upstream_request_failed",
            format!("Upstream returned {status}"),
        ));
    }

    let html = response
        .text()
        .await
        .map_err(|error| AppError::new("upstream_body_error", error.to_string()))?;
    if is_janny_challenge_html(&html) {
        return Err(AppError::not_found(
            "JannyAI character page returned a challenge or invalid HTML",
        ));
    }

    let props = extract_janny_astro_props(&html)
        .ok_or_else(|| AppError::not_found("Character data not found in JannyAI page"))?;
    let raw_character = props
        .get("character")
        .ok_or_else(|| AppError::not_found("Character props missing character payload"))?;
    let mut character = decode_astro_value(raw_character);

    if let Some(username) = extract_janny_creator_username(&html) {
        if let Some(char_obj) = character.as_object_mut() {
            let missing_username = char_obj
                .get("creatorUsername")
                .and_then(Value::as_str)
                .map(str::trim)
                .is_none_or(str::is_empty);
            if missing_username {
                char_obj.insert("creatorUsername".to_string(), Value::String(username));
            }
        }
    }

    backfill_janny_from_search(state, &decoded_id, &mut character).await;

    Ok(json!({
        "character": character,
        "success": true
    }))
}

pub(crate) async fn avatar(path: &[&str]) -> AppResult<Value> {
    let url = build_janny_avatar_url(path);
    image_binary(&url, "image/webp", JANNY_ALLOWED_IMAGE_HOSTS).await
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
    fn janny_search_payload_from_query_handles_defaults_filters_and_all_sorts() {
        let default_route = ParsedPath::new("/janny/search");
        let default_payload = janny_search_payload_from_query(&default_route);
        let q = &default_payload["queries"][0];
        assert_eq!(q["indexUid"], json!("janny-characters"));
        assert_eq!(q["q"], json!(""));
        assert_eq!(q["page"], json!(1));
        assert_eq!(q["hitsPerPage"], json!(80));
        assert_eq!(
            q["facets"],
            json!(["isLowQuality", "isNsfw", "tagIds", "totalToken"])
        );
        assert_eq!(q["attributesToCrop"], json!(["description:300"]));
        assert_eq!(q["cropMarker"], json!("..."));
        assert_eq!(q["attributesToHighlight"], json!(["name", "description"]));
        assert_eq!(q["highlightPreTag"], json!("__ais-highlight__"));
        assert_eq!(q["highlightPostTag"], json!("__/ais-highlight__"));
        assert_eq!(
            q["filter"],
            json!([
                "totalToken >= 29",
                "totalToken <= 100000",
                "isLowQuality = false"
            ])
        );
        assert_eq!(q["sort"], json!(["createdAtStamp:desc"]));

        let filtered_route = ParsedPath::new(
            "/janny/search?q=vampire+lord&page=3&limit=40&min_tokens=100&max_tokens=5000&nsfw=false&showLowQuality=true&tagIds=12,%2034,,56&sort=oldest",
        );
        let filtered_payload = janny_search_payload_from_query(&filtered_route);
        let fq = &filtered_payload["queries"][0];
        assert_eq!(fq["q"], json!("vampire lord"));
        assert_eq!(fq["page"], json!(3));
        assert_eq!(fq["hitsPerPage"], json!(40));
        assert_eq!(
            fq["filter"],
            json!([
                "totalToken >= 100",
                "totalToken <= 5000",
                "isNsfw = false",
                "tagIds = 12 AND tagIds = 34 AND tagIds = 56"
            ])
        );
        assert_eq!(fq["sort"], json!(["createdAtStamp:asc"]));

        let tokens_desc =
            janny_search_payload_from_query(&ParsedPath::new("/janny/search?sort=tokens_desc"));
        assert_eq!(
            tokens_desc["queries"][0]["sort"],
            json!(["totalToken:desc"])
        );

        let tokens_asc =
            janny_search_payload_from_query(&ParsedPath::new("/janny/search?sort=tokens_asc"));
        assert_eq!(tokens_asc["queries"][0]["sort"], json!(["totalToken:asc"]));

        let relevant =
            janny_search_payload_from_query(&ParsedPath::new("/janny/search?sort=relevant"));
        assert!(relevant["queries"][0].get("sort").is_none());

        let newest = janny_search_payload_from_query(&ParsedPath::new("/janny/search?sort=newest"));
        assert_eq!(newest["queries"][0]["sort"], json!(["createdAtStamp:desc"]));
    }

    #[test]
    fn find_asset_js_and_find_hex_token_match_valid_and_reject_invalid() {
        let html = r#"
            <script type="module" src="/_astro/SearchPage.Ab12_cd.js"></script>
            <script src="/_astro/client-config.notjs"></script>
            <script type="module" src="/_astro/client-config.Xy9-0_z.js?v=2"></script>
        "#;
        assert_eq!(
            find_asset_js(html, "SearchPage."),
            Some("SearchPage.Ab12_cd.js".to_string())
        );
        assert_eq!(
            find_asset_js(html, "client-config."),
            Some("client-config.Xy9-0_z.js".to_string())
        );
        assert_eq!(find_asset_js(html, "missing."), None);

        let valid_token = "a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0";
        assert_eq!(valid_token.len(), 64);
        let js_bundle = format!(
            r#"const short="abcdef1234"; const bad="{}g"; const key="{}";"#,
            &valid_token[..63],
            valid_token
        );
        assert_eq!(find_hex_token(&js_bundle), Some(valid_token.to_string()));

        let too_long = format!(r#"const key="{}a";"#, valid_token);
        assert_eq!(find_hex_token(&too_long), None);

        let too_short = format!(r#"const key="{}";"#, &valid_token[..63]);
        assert_eq!(find_hex_token(&too_short), None);
    }

    #[test]
    fn is_janny_challenge_html_detects_short_markers_and_missing_island() {
        let pad = "a".repeat(1200);
        let valid = format!("<html><body><astro-island>{pad}</astro-island></body></html>");
        assert!(!is_janny_challenge_html(&valid));

        assert!(is_janny_challenge_html(
            "<astro-island>too short</astro-island>"
        ));
        assert!(is_janny_challenge_html(&format!(
            "<html><title>Just a moment...</title><astro-island>{pad}</astro-island></html>"
        )));
        assert!(is_janny_challenge_html(&format!(
            "<html><div class=\"cf-challenge\"></div><astro-island>{pad}</astro-island></html>"
        )));
        assert!(is_janny_challenge_html(&format!(
            "<html><script src=\"/cdn-cgi/challenge-platform/h/b\"></script><astro-island>{pad}</astro-island></html>"
        )));
        assert!(is_janny_challenge_html(&format!(
            "<html><body>{pad}</body></html>"
        )));
    }

    #[test]
    fn extract_janny_astro_props_prefers_character_buttons_and_decodes_tuples() {
        let html = r#"
            <astro-island component-export="OtherWidget" props="{&quot;character&quot;:[0,{&quot;name&quot;:[0,&quot;Fallback&quot;]}]}"></astro-island>
            <astro-island component-export="CharacterButtons" props="{&quot;character&quot;:[0,{&quot;name&quot;:[0,&quot;Preferred&quot;],&quot;tagIds&quot;:[1,[[0,3],[0,7]]],&quot;createdAt&quot;:[2,&quot;2026-01-01T00:00:00Z&quot;],&quot;nested&quot;:[0,{&quot;flag&quot;:[0,true]}]}]}"></astro-island>
        "#;
        let props = extract_janny_astro_props(html).expect("should extract CharacterButtons props");
        let decoded = decode_astro_value(&props["character"]);
        assert_eq!(decoded["name"], json!("Preferred"));
        assert_eq!(decoded["tagIds"], json!([3, 7]));
        assert_eq!(decoded["createdAt"], json!("2026-01-01T00:00:00Z"));
        assert_eq!(decoded["nested"]["flag"], json!(true));

        let fallback_only = r#"
            <astro-island component-export="NavBar" props="{&quot;links&quot;:[1,[]]}"></astro-island>
            <astro-island component-export="SummaryCard" props="{&quot;character&quot;:[0,{&quot;name&quot;:[0,&quot;Fallback&quot;]}]}"></astro-island>
        "#;
        let fallback_props =
            extract_janny_astro_props(fallback_only).expect("should fall back to character island");
        assert_eq!(
            decode_astro_value(&fallback_props["character"])["name"],
            json!("Fallback")
        );

        let complex = json!({
            "plain": "hello",
            "tuple0": [0, { "inner": [0, 42] }],
            "tuple1": [1, [[0, "a"], [1, [[0, "b"]]]]],
            "tupleOther": [3, "raw-payload"],
            "plainArray": ["x", "y", "z"]
        });
        assert_eq!(
            decode_astro_value(&complex),
            json!({
                "plain": "hello",
                "tuple0": { "inner": 42 },
                "tuple1": ["a", ["b"]],
                "tupleOther": "raw-payload",
                "plainArray": ["x", "y", "z"]
            })
        );
    }

    #[test]
    fn extract_janny_creator_username_trims_at_strips_tags_and_unescapes_entities() {
        let html = r#"
            <div>Creator: <a href="/creators/123"><span> @Alice &amp; Co&#39;s &lt;Bot&gt; </span></a></div>
        "#;
        assert_eq!(
            extract_janny_creator_username(html),
            Some("Alice & Co's <Bot>".to_string())
        );

        let quoted = r#"<p>Creator:<a href="/u/bob">@@bob_dev</a></p>"#;
        assert_eq!(
            extract_janny_creator_username(quoted),
            Some("bob_dev".to_string())
        );

        assert_eq!(
            extract_janny_creator_username("<div>No creator link</div>"),
            None
        );
        assert_eq!(
            extract_janny_creator_username("<div>Creator: <a href=\"/\">  @  </a></div>"),
            None
        );
    }

    #[test]
    fn cached_janny_token_respects_ttl_fallback_and_blank_values() {
        let (state, root) = test_state("janny-token-cache");
        let base_ms = 1_000_000_u64;

        assert_eq!(
            cached_janny_token_at(&state, base_ms).expect("empty cache should succeed"),
            None
        );

        state
            .storage
            .upsert_with_id(
                APP_SETTINGS_COLLECTION,
                JANNY_TOKEN_KEY,
                json!({
                    "value": "   ",
                    "isFallback": false,
                    "fetchedAt": base_ms
                }),
            )
            .expect("blank token should write");
        assert_eq!(
            cached_janny_token_at(&state, base_ms + 100).expect("blank token should return None"),
            None
        );

        state
            .storage
            .upsert_with_id(
                APP_SETTINGS_COLLECTION,
                JANNY_TOKEN_KEY,
                json!({
                    "value": "scraped-token-value",
                    "isFallback": false,
                    "fetchedAt": base_ms
                }),
            )
            .expect("scraped token should write");
        assert_eq!(
            cached_janny_token_at(&state, base_ms + JANNY_SCRAPED_TTL_MS - 1)
                .expect("fresh scraped token should load"),
            Some("scraped-token-value".to_string())
        );
        assert_eq!(
            cached_janny_token_at(&state, base_ms + JANNY_SCRAPED_TTL_MS)
                .expect("expired scraped token should return None"),
            None
        );

        state
            .storage
            .upsert_with_id(
                APP_SETTINGS_COLLECTION,
                JANNY_TOKEN_KEY,
                json!({
                    "value": JANNY_FALLBACK_TOKEN,
                    "isFallback": false,
                    "fetchedAt": base_ms
                }),
            )
            .expect("fallback token should write");
        assert_eq!(
            cached_janny_token_at(&state, base_ms + JANNY_FALLBACK_TTL_MS - 1)
                .expect("fresh fallback token should load"),
            Some(JANNY_FALLBACK_TOKEN.to_string())
        );
        assert_eq!(
            cached_janny_token_at(&state, base_ms + JANNY_FALLBACK_TTL_MS)
                .expect("fallback token should expire after 60s even if isFallback flag is false"),
            None
        );

        let _ = std::fs::remove_dir_all(root);
    }
}
