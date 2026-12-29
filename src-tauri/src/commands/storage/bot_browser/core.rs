use super::super::connection_secrets::{
    decrypt_secret_with_aad, encrypt_secret_with_aad, SECRET_DOMAIN_BOT_BROWSER,
};
use super::super::images::percent_encode_component;
use super::super::shared::ParsedPath;
use crate::state::AppState;
use base64::{engine::general_purpose, Engine as _};
use marinara_core::{now_millis, AppError, AppResult};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

const APP_SETTINGS_COLLECTION: &str = "app-settings";
const BROWSER_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

static HTTP_CLIENTS: OnceLock<Mutex<HashMap<u64, reqwest::Client>>> = OnceLock::new();

fn http_client_cache() -> &'static Mutex<HashMap<u64, reqwest::Client>> {
    HTTP_CLIENTS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn get_or_build_client<T, F>(
    cache: &Mutex<HashMap<u64, T>>,
    timeout_secs: u64,
    build: F,
) -> AppResult<T>
where
    T: Clone,
    F: FnOnce(u64) -> AppResult<T>,
{
    {
        let guard = cache
            .lock()
            .map_err(|_| AppError::new("http_client_error", "HTTP client pool lock poisoned"))?;
        if let Some(existing) = guard.get(&timeout_secs) {
            return Ok(existing.clone());
        }
    }
    let built = build(timeout_secs)?;
    let mut guard = cache
        .lock()
        .map_err(|_| AppError::new("http_client_error", "HTTP client pool lock poisoned"))?;
    Ok(guard.entry(timeout_secs).or_insert(built).clone())
}

fn build_http_client(timeout_secs: u64) -> AppResult<reqwest::Client> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .redirect(reqwest::redirect::Policy::limited(10))
        .build()
        .map_err(|error| AppError::new("http_client_error", error.to_string()))
}

pub(crate) fn pooled_http_client(timeout_secs: u64) -> AppResult<reqwest::Client> {
    get_or_build_client(http_client_cache(), timeout_secs, build_http_client)
}

pub(crate) fn header(name: &'static str, value: impl Into<String>) -> (&'static str, String) {
    (name, value.into())
}

pub(crate) fn apply_headers(
    mut builder: reqwest::RequestBuilder,
    headers: &[(&str, String)],
) -> reqwest::RequestBuilder {
    builder = builder.header(reqwest::header::USER_AGENT, BROWSER_USER_AGENT);
    for (name, value) in headers {
        if !value.is_empty() {
            builder = builder.header(*name, value.as_str());
        }
    }
    builder
}

pub(crate) fn parse_upstream_json_body(
    status: reqwest::StatusCode,
    text: &str,
) -> AppResult<Value> {
    if !status.is_success() {
        return Err(AppError::with_details(
            "upstream_request_failed",
            format!("Upstream returned {status}"),
            json!({ "body": text.chars().take(500).collect::<String>() }),
        ));
    }
    serde_json::from_str::<Value>(text)
        .map_err(|error| AppError::new("upstream_json_error", error.to_string()))
}

pub(crate) async fn upstream_json(response: reqwest::Response) -> AppResult<Value> {
    let status = response.status();
    let text = if status.is_success() {
        response
            .text()
            .await
            .map_err(|error| AppError::new("upstream_json_error", error.to_string()))?
    } else {
        response.text().await.unwrap_or_default()
    };
    parse_upstream_json_body(status, &text)
}

pub(crate) async fn json_get(url: &str, headers: &[(&str, String)]) -> AppResult<Value> {
    let client = pooled_http_client(30)?;
    let response = apply_headers(client.get(url), headers)
        .send()
        .await
        .map_err(|error| AppError::new("upstream_request_failed", error.to_string()))?;
    upstream_json(response).await
}

pub(crate) async fn json_post(
    url: &str,
    body: &Value,
    headers: &[(&str, String)],
) -> AppResult<Value> {
    let client = pooled_http_client(30)?;
    let response = apply_headers(client.post(url).json(body), headers)
        .send()
        .await
        .map_err(|error| AppError::new("upstream_request_failed", error.to_string()))?;
    upstream_json(response).await
}

pub(crate) fn parse_allowed_https_url(
    url: &str,
    allowed_hosts: &[(&str, bool)],
) -> AppResult<reqwest::Url> {
    let parsed =
        reqwest::Url::parse(url).map_err(|_| AppError::invalid_input("Invalid upstream URL"))?;
    if parsed.scheme() != "https" {
        return Err(AppError::invalid_input(
            "Only HTTPS upstream URLs are allowed",
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(AppError::invalid_input(
            "Upstream URL must not contain credentials",
        ));
    }
    if parsed.port().is_some() {
        return Err(AppError::invalid_input(
            "Custom ports are not allowed on upstream URLs",
        ));
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| AppError::invalid_input("Upstream URL is missing a host"))?
        .to_ascii_lowercase();
    let allowed = allowed_hosts
        .iter()
        .any(|(allowed_host, include_subdomains)| {
            let expected = allowed_host.to_ascii_lowercase();
            host == expected
                || (*include_subdomains
                    && host
                        .strip_suffix(&format!(".{expected}"))
                        .is_some_and(|prefix| !prefix.is_empty() && !prefix.ends_with('.')))
        });
    if !allowed {
        return Err(AppError::invalid_input("Unsupported upstream asset host"));
    }
    Ok(parsed)
}

pub(crate) fn detect_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n']) {
        return Some("image/png");
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    None
}

pub(crate) fn resolve_image_mime(
    content_type: &str,
    bytes: &[u8],
    fallback_mime: &str,
) -> AppResult<String> {
    let normalized = content_type
        .split(';')
        .next()
        .unwrap_or(content_type)
        .trim();
    let header_is_image = normalized.to_ascii_lowercase().starts_with("image/");
    let detected = detect_image_mime(bytes);
    if !header_is_image && detected.is_none() {
        return Err(AppError::new(
            "unsupported_media_type",
            "Upstream response was not an image",
        ));
    }
    if header_is_image {
        Ok(normalized.to_string())
    } else {
        Ok(detected.unwrap_or(fallback_mime).to_string())
    }
}

const MAX_IMAGE_BINARY_BYTES: usize = 25 * 1024 * 1024;
const MAX_IMAGE_BINARY_REDIRECTS: usize = 5;

async fn resolve_public_https_addresses(
    url: &reqwest::Url,
) -> AppResult<Vec<std::net::SocketAddr>> {
    let host = url
        .host_str()
        .ok_or_else(|| AppError::invalid_input("Image URL is missing a host"))?;
    let port = url.port_or_known_default().unwrap_or(443);
    let addresses = tokio::net::lookup_host((host, port))
        .await
        .map_err(|error| AppError::new("upstream_request_failed", error.to_string()))?
        .collect::<Vec<_>>();
    if addresses.is_empty()
        || addresses
            .iter()
            .any(|addr| marinara_security::is_local_or_reserved_ip(addr.ip()))
    {
        return Err(AppError::invalid_input(
            "Image URL resolved to a disallowed local or reserved address",
        ));
    }
    Ok(addresses)
}

pub(crate) async fn image_binary(
    url: &str,
    fallback_mime: &str,
    allowed_hosts: &[(&str, bool)],
) -> AppResult<Value> {
    let mut current_url = parse_allowed_https_url(url, allowed_hosts)?;
    for redirects_followed in 0..=MAX_IMAGE_BINARY_REDIRECTS {
        let resolved = resolve_public_https_addresses(&current_url).await?;
        let mut client_builder = reqwest::Client::builder()
            .timeout(Duration::from_secs(60))
            .redirect(reqwest::redirect::Policy::none());
        if let Some(host) = current_url.host_str() {
            client_builder = client_builder.resolve_to_addrs(host, &resolved);
        }
        let client = client_builder
            .build()
            .map_err(|error| AppError::new("http_client_error", error.to_string()))?;
        let response = apply_headers(
            client.get(current_url.clone()),
            &[header("Accept", "image/*,*/*")],
        )
        .send()
        .await
        .map_err(|error| AppError::new("upstream_request_failed", error.to_string()))?;
        if response.status().is_redirection()
            && response.headers().contains_key(reqwest::header::LOCATION)
        {
            if redirects_followed == MAX_IMAGE_BINARY_REDIRECTS {
                return Err(AppError::invalid_input("Image URL exceeded redirect limit"));
            }
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|value| value.to_str().ok())
                .ok_or_else(|| {
                    AppError::invalid_input("Image redirect is missing a valid Location header")
                })?;
            let next_url = current_url.join(location).map_err(|error| {
                AppError::invalid_input(format!("Image redirect URL is invalid: {error}"))
            })?;
            current_url = parse_allowed_https_url(next_url.as_str(), allowed_hosts)?;
            continue;
        }
        let status = response.status();
        if !status.is_success() {
            return Err(AppError::new(
                "upstream_request_failed",
                format!("Upstream returned {status}"),
            ));
        }
        let content_type = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
            .to_string();
        let mut bytes = Vec::new();
        let mut response = response;
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|error| AppError::new("upstream_body_error", error.to_string()))?
        {
            if bytes.len().saturating_add(chunk.len()) > MAX_IMAGE_BINARY_BYTES {
                return Err(AppError::new(
                    "upstream_body_error",
                    "Upstream image exceeded maximum allowed size",
                ));
            }
            bytes.extend_from_slice(&chunk);
        }
        let mime_type = resolve_image_mime(&content_type, &bytes, fallback_mime)?;
        return Ok(json!({
            "base64": general_purpose::STANDARD.encode(&bytes),
            "mimeType": mime_type
        }));
    }
    Err(AppError::invalid_input("Image URL exceeded redirect limit"))
}

fn hex_nibble(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

pub(crate) fn percent_decode(value: &str, plus_as_space: bool) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let (Some(high), Some(low)) =
                (hex_nibble(bytes[index + 1]), hex_nibble(bytes[index + 2]))
            {
                out.push((high << 4) | low);
                index += 3;
                continue;
            }
        }
        if plus_as_space && bytes[index] == b'+' {
            out.push(b' ');
        } else {
            out.push(bytes[index]);
        }
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub(crate) fn percent_decode_query_component(value: &str) -> String {
    percent_decode(value, true)
}

pub(crate) fn percent_decode_path_component(value: &str) -> String {
    percent_decode(value, false)
}

pub(crate) fn query_param_opt(route: &ParsedPath, key: &str) -> Option<String> {
    route
        .query
        .get(key)
        .map(|value| percent_decode_query_component(value))
}

pub(crate) fn query_param(route: &ParsedPath, key: &str, fallback: &str) -> String {
    query_param_opt(route, key).unwrap_or_else(|| fallback.to_string())
}

pub(crate) fn truthy_query(route: &ParsedPath, key: &str) -> bool {
    query_param_opt(route, key).is_some_and(|value| {
        matches!(
            value.trim().to_ascii_lowercase().as_str(),
            "1" | "true" | "yes"
        )
    })
}

pub(crate) fn query_string_owned(params: &[(String, String)]) -> String {
    params
        .iter()
        .filter(|(_, value)| !value.is_empty())
        .map(|(key, value)| {
            format!(
                "{}={}",
                percent_encode_component(key),
                percent_encode_component(value)
            )
        })
        .collect::<Vec<_>>()
        .join("&")
}

pub(crate) fn decoded_path(path: &[&str]) -> String {
    path.iter()
        .map(|segment| percent_decode_path_component(segment))
        .collect::<Vec<_>>()
        .join("/")
}

pub(crate) fn encode_path_preserving_slashes(path: &str) -> String {
    path.split('/')
        .map(percent_encode_component)
        .collect::<Vec<_>>()
        .join("/")
}

pub(crate) fn now_millis_u64() -> u64 {
    now_millis().min(u64::MAX as u128) as u64
}

pub(crate) fn store_provider_secret(state: &AppState, key: &str, value: &str) -> AppResult<()> {
    let encrypted = encrypt_secret_with_aad(state, value, SECRET_DOMAIN_BOT_BROWSER)?;
    state.storage.upsert_with_id(
        APP_SETTINGS_COLLECTION,
        key,
        json!({ "encryptedValue": encrypted }),
    )?;
    Ok(())
}

pub(crate) fn provider_secret(state: &AppState, key: &str) -> AppResult<String> {
    let Some(record) = state.storage.get(APP_SETTINGS_COLLECTION, key)? else {
        return Ok(String::new());
    };
    if let Some(encrypted) = record
        .get("encryptedValue")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let secret = decrypt_secret_with_aad(state, encrypted, SECRET_DOMAIN_BOT_BROWSER)?;
        if record.get("value").is_some() {
            store_provider_secret(state, key, &secret)?;
        }
        return Ok(secret);
    }
    if let Some(legacy) = record
        .get("value")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        store_provider_secret(state, key, legacy)?;
        return Ok(legacy.to_string());
    }
    Ok(String::new())
}

#[cfg(test)]
pub(crate) fn store_setting_value(state: &AppState, key: &str, value: &str) -> AppResult<()> {
    state
        .storage
        .upsert_with_id(APP_SETTINGS_COLLECTION, key, json!({ "value": value }))?;
    Ok(())
}

pub(crate) fn clear_setting(state: &AppState, key: &str) -> AppResult<()> {
    let _ = state.storage.delete(APP_SETTINGS_COLLECTION, key)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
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
    fn pooled_client_reuses_cached_entry_and_retries_after_failed_build() {
        let cache: Mutex<HashMap<u64, String>> = Mutex::new(HashMap::new());
        let attempts = AtomicUsize::new(0);

        let first = get_or_build_client(&cache, 30, |_| {
            attempts.fetch_add(1, Ordering::SeqCst);
            Err(AppError::new("http_client_error", "transient failure"))
        });
        assert!(first.is_err());
        assert_eq!(attempts.load(Ordering::SeqCst), 1);

        let second = get_or_build_client(&cache, 30, |timeout| {
            attempts.fetch_add(1, Ordering::SeqCst);
            Ok(format!("client-{timeout}"))
        })
        .expect("retry after failed build should succeed");
        assert_eq!(second, "client-30");
        assert_eq!(attempts.load(Ordering::SeqCst), 2);

        let third = get_or_build_client(&cache, 30, |_| {
            attempts.fetch_add(1, Ordering::SeqCst);
            Ok("should-not-rebuild".to_string())
        })
        .expect("cached client should be reused");
        assert_eq!(third, "client-30");
        assert_eq!(attempts.load(Ordering::SeqCst), 2);

        let other_timeout = get_or_build_client(&cache, 60, |timeout| {
            attempts.fetch_add(1, Ordering::SeqCst);
            Ok(format!("client-{timeout}"))
        })
        .expect("distinct timeout should build separate client");
        assert_eq!(other_timeout, "client-60");
        assert_eq!(attempts.load(Ordering::SeqCst), 3);
    }

    #[test]
    fn parse_allowed_https_url_enforces_scheme_host_and_credentials() {
        let allowed = &[("imagedelivery.net", true), ("exact.example.com", false)];

        assert!(parse_allowed_https_url("https://imagedelivery.net/abc/public", allowed).is_ok());
        assert!(
            parse_allowed_https_url("https://imagedelivery.net:443/abc/public", allowed).is_ok()
        );
        assert!(
            parse_allowed_https_url("https://cdn.imagedelivery.net/abc/public", allowed).is_ok()
        );
        assert!(
            parse_allowed_https_url("https://CDN.ImageDelivery.NET/abc/public", allowed).is_ok()
        );
        assert!(parse_allowed_https_url("https://exact.example.com/a.png", allowed).is_ok());

        let err = parse_allowed_https_url("https://imagedelivery.net:8443/abc/public", allowed)
            .unwrap_err();
        assert_eq!(err.message, "Custom ports are not allowed on upstream URLs");

        let err =
            parse_allowed_https_url("https://.imagedelivery.net/abc/public", allowed).unwrap_err();
        assert_eq!(err.code, "invalid_input");

        let err =
            parse_allowed_https_url("https://sub.exact.example.com/a.png", allowed).unwrap_err();
        assert_eq!(err.code, "invalid_input");

        let err =
            parse_allowed_https_url("http://imagedelivery.net/abc/public", allowed).unwrap_err();
        assert_eq!(err.message, "Only HTTPS upstream URLs are allowed");

        let err = parse_allowed_https_url("https://evilimagedelivery.net/abc/public", allowed)
            .unwrap_err();
        assert_eq!(err.message, "Unsupported upstream asset host");

        let err = parse_allowed_https_url("https://127.0.0.1/abc/public", allowed).unwrap_err();
        assert_eq!(err.message, "Unsupported upstream asset host");

        let err = parse_allowed_https_url("https://user:pass@imagedelivery.net/abc", allowed)
            .unwrap_err();
        assert_eq!(err.code, "invalid_input");

        let err = parse_allowed_https_url("not a valid url", allowed).unwrap_err();
        assert_eq!(err.message, "Invalid upstream URL");
    }

    #[test]
    fn detect_image_mime_recognizes_supported_headers_and_rejects_unknown() {
        assert_eq!(
            detect_image_mime(&[0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n', 0x00]),
            Some("image/png")
        );
        assert_eq!(
            detect_image_mime(&[0xFF, 0xD8, 0xFF, 0xE0]),
            Some("image/jpeg")
        );
        assert_eq!(
            detect_image_mime(b"RIFF\x24\x00\x00\x00WEBPVP8 "),
            Some("image/webp")
        );
        assert_eq!(detect_image_mime(b"GIF87a\x01\x00"), Some("image/gif"));
        assert_eq!(detect_image_mime(b"GIF89a\x01\x00"), Some("image/gif"));
        assert_eq!(detect_image_mime(b"RIFF1234"), None);
        assert_eq!(detect_image_mime(b"<html>not image</html>"), None);
        assert_eq!(detect_image_mime(b""), None);
    }

    #[test]
    fn percent_decode_query_string_and_path_encoding_behave_as_expected() {
        assert_eq!(percent_decode("hello+world%21", true), "hello world!");
        assert_eq!(percent_decode("hello+world%21", false), "hello+world!");
        assert_eq!(percent_decode("bad%2G%2%zz", false), "bad%2G%2%zz");
        assert_eq!(percent_decode("caf%C3%A9", true), "café");

        let qs = query_string_owned(&[
            ("q".to_string(), "dark fantasy".to_string()),
            ("empty".to_string(), String::new()),
            ("tags".to_string(), "a,b+c".to_string()),
        ]);
        assert_eq!(qs, "q=dark%20fantasy&tags=a%2Cb%2Bc");

        assert_eq!(
            encode_path_preserving_slashes("creator/my card/v1+beta"),
            "creator/my%20card/v1%2Bbeta"
        );
    }

    #[test]
    fn provider_secret_round_trips_and_migrates_legacy_plaintext() {
        let (state, root) = test_state("bot-browser-secrets");
        let key = "bot-browser-test-secret";

        assert_eq!(
            provider_secret(&state, key).expect("missing secret should return empty"),
            ""
        );

        store_provider_secret(&state, key, "top-secret-token")
            .expect("secret should store encrypted");
        let stored = state
            .storage
            .get(APP_SETTINGS_COLLECTION, key)
            .expect("stored record should load")
            .expect("stored record should exist");
        assert!(stored
            .get("encryptedValue")
            .and_then(Value::as_str)
            .is_some());
        assert!(stored.get("value").is_none());
        assert_eq!(
            provider_secret(&state, key).expect("stored secret should decrypt"),
            "top-secret-token"
        );

        store_setting_value(&state, key, "legacy-plain-token")
            .expect("legacy plaintext fixture should write");
        assert_eq!(
            provider_secret(&state, key).expect("legacy secret should migrate and return"),
            "legacy-plain-token"
        );
        let migrated = state
            .storage
            .get(APP_SETTINGS_COLLECTION, key)
            .expect("migrated record should load")
            .expect("migrated record should exist");
        assert!(migrated
            .get("encryptedValue")
            .and_then(Value::as_str)
            .is_some());
        assert!(migrated.get("value").is_none());

        clear_setting(&state, key).expect("clear_setting should delete record");
        assert_eq!(
            provider_secret(&state, key).expect("cleared secret should return empty"),
            ""
        );

        let encrypted =
            encrypt_secret_with_aad(&state, "dual-field-secret", SECRET_DOMAIN_BOT_BROWSER)
                .expect("secret should encrypt");
        state
            .storage
            .upsert_with_id(
                APP_SETTINGS_COLLECTION,
                key,
                json!({
                    "encryptedValue": encrypted,
                    "value": "stale-plaintext"
                }),
            )
            .expect("dual-field fixture should write");
        assert_eq!(
            provider_secret(&state, key).expect("dual-field secret should decrypt"),
            "dual-field-secret"
        );
        let cleaned = state
            .storage
            .get(APP_SETTINGS_COLLECTION, key)
            .expect("cleaned record should load")
            .expect("cleaned record should exist");
        assert!(cleaned
            .get("encryptedValue")
            .and_then(Value::as_str)
            .is_some());
        assert!(cleaned.get("value").is_none());

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn resolve_image_mime_handles_headers_magic_bytes_and_non_images() {
        let err = resolve_image_mime("text/html", b"<html>nope</html>", "image/webp").unwrap_err();
        assert_eq!(err.code, "unsupported_media_type");

        let png_bytes = [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n', 0x00];
        assert_eq!(
            resolve_image_mime("application/octet-stream", &png_bytes, "image/webp")
                .expect("magic bytes should identify PNG"),
            "image/png"
        );

        assert_eq!(
            resolve_image_mime("image/webp; charset=utf-8", b"raw-webp", "image/png")
                .expect("image header with params should be preserved"),
            "image/webp"
        );
    }

    #[test]
    fn parse_upstream_json_body_truncates_errors_and_handles_invalid_json() {
        let long_body = "x".repeat(650);
        let err =
            parse_upstream_json_body(reqwest::StatusCode::BAD_GATEWAY, &long_body).unwrap_err();
        assert_eq!(err.code, "upstream_request_failed");
        let detail_body = err
            .details
            .as_ref()
            .and_then(|value| value.get("body"))
            .and_then(Value::as_str)
            .expect("error details should include body");
        assert_eq!(detail_body.chars().count(), 500);

        let err = parse_upstream_json_body(reqwest::StatusCode::OK, "{not valid json").unwrap_err();
        assert_eq!(err.code, "upstream_json_error");

        let ok = parse_upstream_json_body(reqwest::StatusCode::OK, r#"{"ok":true}"#)
            .expect("valid JSON should parse");
        assert_eq!(ok["ok"], json!(true));
    }

    #[test]
    fn truthy_query_parses_truthy_falsy_and_missing_values() {
        let route = ParsedPath::new("/test?a=1&b=true&c=YES&d=0&e=false");
        assert!(truthy_query(&route, "a"));
        assert!(truthy_query(&route, "b"));
        assert!(truthy_query(&route, "c"));
        assert!(!truthy_query(&route, "d"));
        assert!(!truthy_query(&route, "e"));
        assert!(!truthy_query(&route, "missing"));
    }
}
