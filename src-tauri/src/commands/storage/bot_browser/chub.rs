use super::super::http::{http_binary, http_json};
use super::super::shared::ParsedPath;
use super::core::{
    decoded_path, encode_path_preserving_slashes, query_param, query_param_opt, query_string_owned,
};
use marinara_core::{now_millis, AppResult};
use serde_json::Value;

const CHUB_API_BASE: &str = "https://api.chub.ai";
// api.chub.ai answers character reads with a "Blocked" page; the site itself reads them from the gateway.
const CHUB_GATEWAY_BASE: &str = "https://gateway.chub.ai";
const CHUB_AVATAR_BASE: &str = "https://avatars.charhub.io/avatars";

const CHUB_PASSTHROUGH_PARAMS: &[(&str, &str)] = &[
    ("asc", "asc"),
    ("max_days_ago", "max_days_ago"),
    ("special_mode", "special_mode"),
    ("username", "username"),
    ("max_tokens", "max_tokens"),
    ("tags", "topics"),
    ("excludeTags", "excludetopics"),
];

const CHUB_BOOLEAN_FLAGS: &[&str] = &[
    "require_images",
    "require_lore",
    "require_expressions",
    "require_alternate_greetings",
];

pub(crate) fn build_chub_search_url(route: &ParsedPath) -> String {
    let nsfw = query_param(route, "nsfw", "true");
    let mut params = vec![
        ("search".to_string(), query_param(route, "q", "")),
        ("first".to_string(), "48".to_string()),
        ("page".to_string(), query_param(route, "page", "1")),
        ("nsfw".to_string(), nsfw.clone()),
        ("nsfl".to_string(), nsfw),
        ("include_forks".to_string(), "true".to_string()),
        ("venus".to_string(), "false".to_string()),
        (
            "min_tokens".to_string(),
            query_param(route, "min_tokens", "50"),
        ),
    ];

    let sort = query_param(route, "sort", "download_count");
    if sort != "default" && !sort.is_empty() {
        params.push(("sort".to_string(), sort));
    }

    for (source_key, target_key) in CHUB_PASSTHROUGH_PARAMS {
        if let Some(value) = query_param_opt(route, source_key) {
            params.push(((*target_key).to_string(), value));
        }
    }

    for flag in CHUB_BOOLEAN_FLAGS {
        if query_param_opt(route, flag).as_deref() == Some("true") {
            params.push(((*flag).to_string(), "true".to_string()));
        }
    }

    format!("{CHUB_API_BASE}/search?{}", query_string_owned(&params))
}

pub(crate) fn build_chub_character_url(path: &[&str], nocache: u128) -> String {
    let full_path = encode_path_preserving_slashes(&decoded_path(path));
    format!("{CHUB_GATEWAY_BASE}/api/characters/{full_path}?full=true&nocache={nocache}")
}

pub(crate) fn build_chub_avatar_urls(path: &[&str]) -> (String, String) {
    let full_path = encode_path_preserving_slashes(&decoded_path(path));
    (
        format!("{CHUB_AVATAR_BASE}/{full_path}/avatar.webp"),
        format!("{CHUB_AVATAR_BASE}/{full_path}/chara_card_v2.png"),
    )
}

pub(crate) fn build_chub_download_url(path: &[&str]) -> String {
    let full_path = encode_path_preserving_slashes(&decoded_path(path));
    format!("{CHUB_AVATAR_BASE}/{full_path}/chara_card_v2.png")
}

pub(crate) async fn search(route: &ParsedPath) -> AppResult<Value> {
    http_json(&build_chub_search_url(route)).await
}

pub(crate) async fn character(path: &[&str]) -> AppResult<Value> {
    http_json(&build_chub_character_url(path, now_millis())).await
}

pub(crate) async fn avatar(path: &[&str]) -> AppResult<Value> {
    let (primary, fallback) = build_chub_avatar_urls(path);
    match http_binary(&primary, "image/webp").await {
        Ok(value) => Ok(value),
        Err(_) => http_binary(&fallback, "image/png").await,
    }
}

pub(crate) async fn download(path: &[&str]) -> AppResult<Value> {
    http_binary(&build_chub_download_url(path), "image/png").await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_chub_search_url_maps_tags_sort_and_boolean_flags() {
        let route = ParsedPath::new(
            "/chub/search?q=knight+errant&page=2&nsfw=false&sort=star_count&tags=fantasy,rpg&excludeTags=gore&require_images=true&require_lore=false&require_expressions=true&username=alice",
        );
        let url = build_chub_search_url(&route);

        assert!(url.starts_with("https://api.chub.ai/search?"));
        assert!(url.contains("search=knight%20errant"));
        assert!(url.contains("first=48"));
        assert!(url.contains("page=2"));
        assert!(url.contains("nsfw=false"));
        assert!(url.contains("nsfl=false"));
        assert!(url.contains("include_forks=true"));
        assert!(url.contains("venus=false"));
        assert!(url.contains("min_tokens=50"));
        assert!(url.contains("sort=star_count"));
        assert!(url.contains("topics=fantasy%2Crpg"));
        assert!(url.contains("excludetopics=gore"));
        assert!(url.contains("username=alice"));
        assert!(url.contains("require_images=true"));
        assert!(url.contains("require_expressions=true"));
        assert!(!url.contains("require_lore="));
        assert!(!url.contains("require_alternate_greetings="));
    }

    #[test]
    fn build_chub_search_url_omits_default_sort_and_uses_defaults() {
        let route = ParsedPath::new("/chub/search?sort=default");
        let url = build_chub_search_url(&route);

        assert!(!url.contains("sort="));
        assert!(!url.contains("search="));
        assert!(url.contains("page=1"));
        assert!(url.contains("nsfw=true"));
        assert!(url.contains("nsfl=true"));
        assert!(url.contains("min_tokens=50"));
    }

    #[test]
    fn build_chub_asset_and_character_urls_preserve_slashes() {
        assert_eq!(
            build_chub_character_url(&["author", "my%20bot"], 12345),
            "https://gateway.chub.ai/api/characters/author/my%20bot?full=true&nocache=12345"
        );
        let (primary, fallback) = build_chub_avatar_urls(&["author", "my%20bot"]);
        assert_eq!(
            primary,
            "https://avatars.charhub.io/avatars/author/my%20bot/avatar.webp"
        );
        assert_eq!(
            fallback,
            "https://avatars.charhub.io/avatars/author/my%20bot/chara_card_v2.png"
        );
        assert_eq!(
            build_chub_download_url(&["author", "my%20bot"]),
            "https://avatars.charhub.io/avatars/author/my%20bot/chara_card_v2.png"
        );
    }
}
