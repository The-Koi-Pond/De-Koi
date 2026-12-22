use super::super::images::percent_encode_component;
use super::super::shared::ParsedPath;
use super::core::{
    decoded_path, header, image_binary, json_get, percent_decode_path_component, query_param,
    query_param_opt, query_string_owned,
};
use marinara_core::{AppError, AppResult};
use serde_json::Value;

const WYVERN_API_BASE: &str = "https://api.wyvern.chat";
const WYVERN_IMAGE_BASE: &str = "https://imagedelivery.net";
const WYVERN_ALLOWED_IMAGE_HOSTS: &[(&str, bool)] = &[("imagedelivery.net", true)];

pub(crate) fn build_wyvern_search_url(route: &ParsedPath) -> String {
    let mut params = vec![
        ("limit".to_string(), query_param(route, "limit", "48")),
        ("page".to_string(), query_param(route, "page", "1")),
    ];

    if let Some(tags) = query_param_opt(route, "tags") {
        params.push(("tags".to_string(), tags));
    }
    if let Some(rating) = query_param_opt(route, "rating") {
        params.push(("rating".to_string(), rating));
    }

    let q = query_param(route, "q", "");
    if q.trim().is_empty() {
        params.push(("sort".to_string(), query_param(route, "sort", "popular")));
        params.push(("order".to_string(), query_param(route, "order", "DESC")));
    } else {
        params.push(("q".to_string(), q));
    }

    format!(
        "{WYVERN_API_BASE}/exploreSearch/characters?{}",
        query_string_owned(&params)
    )
}

pub(crate) fn build_wyvern_character_url(id: &str) -> String {
    let encoded = percent_encode_component(&percent_decode_path_component(id));
    format!("{WYVERN_API_BASE}/characters/{encoded}")
}

pub(crate) fn build_wyvern_search_users_url(route: &ParsedPath) -> AppResult<String> {
    let q = query_param(route, "q", "");
    if q.trim().is_empty() {
        return Err(AppError::invalid_input("Missing query"));
    }
    let params = vec![
        ("q".to_string(), q),
        ("page".to_string(), query_param(route, "page", "1")),
        ("limit".to_string(), query_param(route, "limit", "10")),
    ];
    Ok(format!(
        "{WYVERN_API_BASE}/exploreSearch/users?{}",
        query_string_owned(&params)
    ))
}

pub(crate) fn build_wyvern_user_characters_url(uid: &str) -> String {
    let encoded = percent_encode_component(&percent_decode_path_component(uid));
    format!("{WYVERN_API_BASE}/characters/user/{encoded}")
}

pub(crate) fn build_wyvern_avatar_url(path: &[&str]) -> String {
    let raw = decoded_path(path);
    if raw.starts_with("http://") || raw.starts_with("https://") {
        raw
    } else if raw.contains("imagedelivery.net") {
        format!("https://{raw}")
    } else {
        format!("{WYVERN_IMAGE_BASE}/{raw}")
    }
}

pub(crate) async fn search(route: &ParsedPath) -> AppResult<Value> {
    json_get(
        &build_wyvern_search_url(route),
        &[header("Accept", "application/json")],
    )
    .await
}

pub(crate) async fn character(id: &str) -> AppResult<Value> {
    json_get(
        &build_wyvern_character_url(id),
        &[header("Accept", "application/json")],
    )
    .await
}

pub(crate) async fn search_users(route: &ParsedPath) -> AppResult<Value> {
    let url = build_wyvern_search_users_url(route)?;
    json_get(&url, &[header("Accept", "application/json")]).await
}

pub(crate) async fn user_characters(uid: &str) -> AppResult<Value> {
    json_get(
        &build_wyvern_user_characters_url(uid),
        &[header("Accept", "application/json")],
    )
    .await
}

pub(crate) async fn avatar(path: &[&str]) -> AppResult<Value> {
    let url = build_wyvern_avatar_url(path);
    image_binary(&url, "image/webp", WYVERN_ALLOWED_IMAGE_HOSTS).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_wyvern_search_url_handles_empty_and_non_empty_query() {
        let browse = ParsedPath::new("/wyvern/search?tags=sci-fi&rating=mature");
        let browse_url = build_wyvern_search_url(&browse);
        assert_eq!(
            browse_url,
            "https://api.wyvern.chat/exploreSearch/characters?limit=48&page=1&tags=sci-fi&rating=mature&sort=popular&order=DESC"
        );

        let search = ParsedPath::new("/wyvern/search?q=space+pirate&page=3&limit=24");
        let search_url = build_wyvern_search_url(&search);
        assert_eq!(
            search_url,
            "https://api.wyvern.chat/exploreSearch/characters?limit=24&page=3&q=space%20pirate"
        );
    }

    #[test]
    fn build_wyvern_search_users_url_rejects_missing_query() {
        let missing = ParsedPath::new("/wyvern/search-users?page=1");
        let err = build_wyvern_search_users_url(&missing).unwrap_err();
        assert_eq!(err.code, "invalid_input");
        assert_eq!(err.message, "Missing query");

        let valid = ParsedPath::new("/wyvern/search-users?q=alice+smith&page=2");
        assert_eq!(
            build_wyvern_search_users_url(&valid).expect("valid user search should build"),
            "https://api.wyvern.chat/exploreSearch/users?q=alice%20smith&page=2&limit=10"
        );
    }

    #[test]
    fn build_wyvern_avatar_url_normalizes_full_host_and_relative_paths() {
        assert_eq!(
            build_wyvern_avatar_url(&["https%3A%2F%2Fimagedelivery.net%2Fabc%2Fpublic"]),
            "https://imagedelivery.net/abc/public"
        );
        assert_eq!(
            build_wyvern_avatar_url(&["imagedelivery.net", "abc", "public"]),
            "https://imagedelivery.net/abc/public"
        );
        assert_eq!(
            build_wyvern_avatar_url(&["abc", "def", "public"]),
            "https://imagedelivery.net/abc/def/public"
        );
    }

    #[test]
    fn build_wyvern_character_and_user_urls_encode_ids() {
        assert_eq!(
            build_wyvern_character_url("char%20id%2F1"),
            "https://api.wyvern.chat/characters/char%20id%2F1"
        );
        assert_eq!(
            build_wyvern_user_characters_url("user%20name+42"),
            "https://api.wyvern.chat/characters/user/user%20name%2B42"
        );
    }
}
