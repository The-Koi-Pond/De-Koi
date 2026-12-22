use super::shared::ParsedPath;
use crate::state::AppState;
use marinara_core::{AppError, AppResult};
use serde_json::Value;

pub(crate) mod chartavern;
pub(crate) mod chub;
pub(crate) mod core;
pub(crate) mod datacat;
pub(crate) mod janny;
pub(crate) mod pygmalion;
pub(crate) mod wyvern;

pub(crate) async fn bot_browser_call(
    state: &AppState,
    method: &str,
    rest: &[&str],
    route: &ParsedPath,
    body: Value,
) -> AppResult<Value> {
    match (method, rest) {
        ("GET", ["chub", "search"]) => chub::search(route).await,
        ("GET", ["chub", "character", path @ ..]) if !path.is_empty() => {
            chub::character(path).await
        }
        ("GET", ["chub", "avatar", path @ ..]) if !path.is_empty() => chub::avatar(path).await,
        ("GET", ["chub", "download", path @ ..]) if !path.is_empty() => chub::download(path).await,

        ("GET", ["wyvern", "search"]) => wyvern::search(route).await,
        ("GET", ["wyvern", "character", id]) => wyvern::character(id).await,
        ("GET", ["wyvern", "search-users"]) => wyvern::search_users(route).await,
        ("GET", ["wyvern", "characters", "user", uid]) => wyvern::user_characters(uid).await,
        ("GET", ["wyvern", "avatar", path @ ..]) if !path.is_empty() => wyvern::avatar(path).await,

        ("GET", ["janny", "token"]) => janny::token(state, route).await,
        ("GET", ["janny", "search"]) => janny::search_get(state, route).await,
        ("POST", ["janny", "search"]) => janny::search_post(state, body).await,
        ("GET", ["janny", "character", char_id]) => janny::character(state, char_id, route).await,
        ("GET", ["janny", "avatar", path @ ..]) if !path.is_empty() => janny::avatar(path).await,

        ("GET", ["chartavern", "search"]) => chartavern::search(state, route).await,
        ("GET", ["chartavern", "character", author, slug]) => {
            chartavern::character(state, author, slug).await
        }
        ("GET", ["chartavern", "download", path @ ..]) if !path.is_empty() => {
            chartavern::download(path).await
        }
        ("GET", ["chartavern", "avatar", path @ ..]) if !path.is_empty() => {
            chartavern::avatar(path).await
        }
        ("GET", ["chartavern", "session"]) => chartavern::session(state),
        ("POST", ["chartavern", "set-cookie"]) => chartavern::set_cookie(state, &body),
        ("GET", ["chartavern", "validate"]) => chartavern::validate(state).await,
        ("POST", ["chartavern", "logout"]) => chartavern::logout(state),

        ("GET", ["pygmalion", "search"]) => pygmalion::search(state, route).await,
        ("GET", ["pygmalion", "character"]) => pygmalion::character(state, route).await,
        ("GET", ["pygmalion", "avatar", path @ ..]) if !path.is_empty() => {
            pygmalion::avatar(path).await
        }
        ("GET", ["pygmalion", "session"]) => pygmalion::session(state),
        ("POST", ["pygmalion", "set-token"]) => pygmalion::set_token(state, &body),
        ("GET", ["pygmalion", "validate"]) => pygmalion::validate(state).await,
        ("POST", ["pygmalion", "logout"]) => pygmalion::logout(state),

        ("GET", ["datacat", "recent"]) => datacat::recent(state, route).await,
        ("GET", ["datacat", "fresh"]) => datacat::fresh(state, route).await,
        ("GET", ["datacat", "tags"]) => datacat::tags(state, route).await,
        ("GET", ["datacat", "character", id]) => datacat::character(state, id).await,
        ("GET", ["datacat", "download", id]) => datacat::download(state, id).await,
        ("GET", ["datacat", "creator", id]) => datacat::creator(state, id).await,
        ("GET", ["datacat", "creator", id, "characters"]) => {
            datacat::creator_characters(state, id, route).await
        }
        ("GET", ["datacat", "avatar", path @ ..]) if !path.is_empty() => {
            datacat::avatar(path).await
        }

        _ => Err(AppError::new(
            "route_not_found",
            format!("Unknown bot-browser route: {method} /{}", rest.join("/")),
        )),
    }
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

    #[tokio::test]
    async fn bot_browser_call_returns_route_not_found_for_unknown_routes() {
        let (state, root) = test_state("bot-browser-router");

        let route = ParsedPath::new("/unknown/endpoint");
        let err = bot_browser_call(&state, "GET", &["unknown", "endpoint"], &route, Value::Null)
            .await
            .unwrap_err();
        assert_eq!(err.code, "route_not_found");
        assert_eq!(
            err.message,
            "Unknown bot-browser route: GET /unknown/endpoint"
        );

        let empty_avatar = ParsedPath::new("/chub/avatar");
        let err_empty = bot_browser_call(
            &state,
            "GET",
            &["chub", "avatar"],
            &empty_avatar,
            Value::Null,
        )
        .await
        .unwrap_err();
        assert_eq!(err_empty.code, "route_not_found");
        assert_eq!(
            err_empty.message,
            "Unknown bot-browser route: GET /chub/avatar"
        );

        let _ = std::fs::remove_dir_all(root);
    }
}
