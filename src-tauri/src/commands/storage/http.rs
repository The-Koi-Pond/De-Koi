use super::connection_secrets;
use super::shared::ParsedPath;
use crate::state::AppState;
use base64::{engine::general_purpose, Engine as _};
use marinara_core::{AppError, AppResult};
use serde_json::{json, Value};
use std::fs::{self, File, OpenOptions};
use std::io::Read;
use std::net::{IpAddr, SocketAddr};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

const MAX_BINARY_RESPONSE_BYTES: u64 = 25 * 1024 * 1024;
const MAX_BINARY_REDIRECTS: usize = 5;
const MAX_JSON_RESPONSE_BYTES: usize = 10 * 1024 * 1024;
const GIPHY_SETTINGS_KEY: &str = "giphy";
const GIPHY_API_KEY_ENCRYPTED_FIELD: &str = "apiKeyEncrypted";
const GIPHY_API_KEY_FIELD: &str = "apiKey";
const GIPHY_API_KEY_MAX_LEN: usize = 256;
const LOCAL_BINARY_ASSET_DIRS: &[&str] = &[
    "avatars",
    "backgrounds",
    "fonts",
    "gallery",
    "knowledge-sources",
    "lorebooks/images",
    "sprites",
    "voice-notes",
];

fn validate_outbound_url(url: &str) -> AppResult<reqwest::Url> {
    if !marinara_security::is_allowed_outbound_url(url, false) {
        return Err(AppError::invalid_input(format!(
            "Outbound URL is not allowed: {url}"
        )));
    }
    reqwest::Url::parse(url).map_err(|error| {
        AppError::invalid_input(format!("Outbound URL is not allowed: {url} ({error})"))
    })
}

fn normalize_url_host(host: &str) -> &str {
    host.strip_prefix('[')
        .and_then(|value| value.strip_suffix(']'))
        .unwrap_or(host)
}

async fn resolve_outbound_addresses(url: &reqwest::Url) -> AppResult<Option<Vec<SocketAddr>>> {
    let Some(raw_host) = url.host_str() else {
        return Err(AppError::invalid_input(format!(
            "Outbound URL is not allowed: {url}"
        )));
    };
    let host = normalize_url_host(raw_host);
    if let Ok(ip) = host.parse::<IpAddr>() {
        if marinara_security::is_local_or_reserved_ip(ip) {
            return Err(AppError::invalid_input(format!(
                "Outbound URL is not allowed: {url}"
            )));
        }
        return Ok(None);
    }

    let port = url.port_or_known_default().unwrap_or(443);
    let addresses = tokio::net::lookup_host((host, port))
        .await
        .map_err(|error| {
            AppError::invalid_input(format!(
                "Outbound URL host '{host}' did not resolve: {error}"
            ))
        })?
        .collect::<Vec<_>>();
    if addresses.is_empty() {
        return Err(AppError::invalid_input(format!(
            "Outbound URL host '{host}' did not resolve"
        )));
    }
    if addresses
        .iter()
        .any(|addr| marinara_security::is_local_or_reserved_ip(addr.ip()))
    {
        return Err(AppError::invalid_input(format!(
            "Outbound URL is not allowed: {url}"
        )));
    }
    Ok(Some(addresses))
}

fn resolve_redirect_url(current_url: &reqwest::Url, location: &str) -> AppResult<reqwest::Url> {
    let joined = current_url
        .join(location)
        .map_err(|error| AppError::invalid_input(format!("Invalid redirect URL: {error}")))?;
    validate_outbound_url(joined.as_str())
}

fn build_outbound_client(
    url: &reqwest::Url,
    resolved: Option<&[SocketAddr]>,
    timeout: Duration,
) -> AppResult<reqwest::Client> {
    let mut builder = reqwest::Client::builder()
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::none());
    if let (Some(host), Some(addresses)) = (url.host_str(), resolved) {
        builder = builder.resolve_to_addrs(normalize_url_host(host), addresses);
    }
    builder
        .build()
        .map_err(|error| AppError::new("http_client_error", error.to_string()))
}

async fn send_outbound_get_with_redirects(
    url: &str,
    timeout: Duration,
    accept_json: bool,
) -> AppResult<reqwest::Response> {
    let mut current_url = validate_outbound_url(url)?;
    for redirect_count in 0..=MAX_BINARY_REDIRECTS {
        let resolved = resolve_outbound_addresses(&current_url).await?;
        let client = build_outbound_client(&current_url, resolved.as_deref(), timeout)?;
        let mut request = client.get(current_url.clone());
        if accept_json {
            request = request.header(reqwest::header::ACCEPT, "application/json");
        }
        let response = request
            .send()
            .await
            .map_err(|error| AppError::new("upstream_request_failed", error.to_string()))?;

        if response.status().is_redirection() {
            if let Some(location) = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|value| value.to_str().ok())
            {
                if redirect_count == MAX_BINARY_REDIRECTS {
                    return Err(AppError::invalid_input(
                        "Remote URL exceeded redirect limit",
                    ));
                }
                current_url = resolve_redirect_url(&current_url, location)?;
                continue;
            }
        }
        return Ok(response);
    }

    Err(AppError::invalid_input(
        "Remote URL exceeded redirect limit",
    ))
}

pub(crate) async fn http_json(url: &str) -> AppResult<Value> {
    let mut response = send_outbound_get_with_redirects(url, Duration::from_secs(30), true).await?;
    let status = response.status();
    if !status.is_success() {
        let text = response.text().await.unwrap_or_default();
        return Err(AppError::with_details(
            "upstream_request_failed",
            format!("Upstream returned {status}"),
            json!({ "body": text.chars().take(500).collect::<String>() }),
        ));
    }

    if response
        .content_length()
        .is_some_and(|len| len > MAX_JSON_RESPONSE_BYTES as u64)
    {
        return Err(AppError::new(
            "upstream_json_error",
            "Upstream JSON response exceeded maximum allowed size",
        ));
    }

    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| AppError::new("upstream_json_error", error.to_string()))?
    {
        if bytes.len().saturating_add(chunk.len()) > MAX_JSON_RESPONSE_BYTES {
            return Err(AppError::new(
                "upstream_json_error",
                "Upstream JSON response exceeded maximum allowed size",
            ));
        }
        bytes.extend_from_slice(&chunk);
    }

    serde_json::from_slice(&bytes)
        .map_err(|error| AppError::new("upstream_json_error", error.to_string()))
}

pub(crate) async fn http_binary(url: &str, fallback_mime: &str) -> AppResult<Value> {
    let mut response =
        send_outbound_get_with_redirects(url, Duration::from_secs(60), false).await?;
    let status = response.status();
    if !status.is_success() {
        return Err(AppError::new(
            "upstream_request_failed",
            format!("Upstream returned {status}"),
        ));
    }

    let raw_mime = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or(fallback_mime);
    let normalized = raw_mime
        .split(';')
        .next()
        .unwrap_or(fallback_mime)
        .trim()
        .to_ascii_lowercase();
    let mime_type = if normalized.is_empty() {
        fallback_mime.trim().to_ascii_lowercase()
    } else {
        normalized
    };
    let supported = mime_type.starts_with("image/")
        || mime_type.starts_with("audio/")
        || mime_type.starts_with("video/")
        || mime_type == "application/octet-stream"
        || mime_type == "binary/octet-stream";
    if !supported {
        return Err(AppError::invalid_input(format!(
            "Unsupported remote content type: {mime_type}"
        )));
    }

    if response
        .content_length()
        .is_some_and(|len| len > MAX_BINARY_RESPONSE_BYTES)
    {
        return Err(AppError::invalid_input("Remote file is too large"));
    }

    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| AppError::new("upstream_body_error", error.to_string()))?
    {
        if (bytes.len() as u64).saturating_add(chunk.len() as u64) > MAX_BINARY_RESPONSE_BYTES {
            return Err(AppError::invalid_input("Remote file is too large"));
        }
        bytes.extend_from_slice(&chunk);
    }

    Ok(json!({
        "base64": general_purpose::STANDARD.encode(bytes),
        "mimeType": mime_type,
    }))
}

pub(crate) async fn load_url_binary_for_state(
    state: &AppState,
    url: &str,
    fallback_mime: &str,
) -> AppResult<Value> {
    if let Some(response) = load_local_asset_binary(state, url, fallback_mime)? {
        return Ok(response);
    }
    http_binary(url, fallback_mime).await
}

fn load_local_asset_binary(
    state: &AppState,
    url: &str,
    fallback_mime: &str,
) -> AppResult<Option<Value>> {
    let trimmed = url.trim();
    if !trimmed.starts_with("asset://localhost/") && !trimmed.starts_with("http://asset.localhost/")
    {
        return Ok(None);
    }
    let parsed_path = local_asset_path_from_url(trimmed)
        .ok_or_else(|| AppError::invalid_input("Managed local asset URL is invalid"))?;
    let candidate_path = if parsed_path.is_absolute() {
        parsed_path
    } else {
        state.data_dir.join(parsed_path)
    };

    let canonical_path = fs::canonicalize(&candidate_path).map_err(|error| {
        AppError::new(
            "local_asset_not_found",
            format!("Managed local asset could not be read: {error}"),
        )
    })?;
    let data_dir = fs::canonicalize(&state.data_dir).map_err(AppError::from)?;
    if !canonical_path.starts_with(&data_dir) {
        return Err(AppError::invalid_input(
            "Managed local asset URL is outside the app data directory",
        ));
    }
    if !is_managed_local_binary_asset(&data_dir, &canonical_path) {
        return Err(AppError::invalid_input(
            "Managed local asset URL is outside allowed media directories",
        ));
    }

    let expected_handle = same_file::Handle::from_path(&canonical_path).map_err(AppError::from)?;
    let bytes = read_verified_local_binary_file(&canonical_path, &expected_handle)?;

    Ok(Some(json!({
        "base64": general_purpose::STANDARD.encode(bytes),
        "mimeType": local_binary_mime_type(&canonical_path, fallback_mime),
    })))
}

fn read_verified_local_binary_file(
    canonical_path: &Path,
    expected_handle: &same_file::Handle,
) -> AppResult<Vec<u8>> {
    let file = open_local_binary_file(canonical_path).map_err(AppError::from)?;
    let cloned = file.try_clone().map_err(AppError::from)?;
    let opened_handle = same_file::Handle::from_file(cloned).map_err(AppError::from)?;
    if opened_handle != *expected_handle {
        return Err(AppError::invalid_input(
            "Managed local asset changed before it could be read",
        ));
    }

    let metadata = file.metadata().map_err(AppError::from)?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(AppError::invalid_input(
            "Managed local asset URL does not point to a file",
        ));
    }
    if metadata.len() > MAX_BINARY_RESPONSE_BYTES {
        return Err(AppError::invalid_input("Local asset file is too large"));
    }

    let mut bytes = Vec::new();
    let mut reader = file.take(MAX_BINARY_RESPONSE_BYTES + 1);
    reader.read_to_end(&mut bytes).map_err(AppError::from)?;
    if bytes.len() as u64 > MAX_BINARY_RESPONSE_BYTES {
        return Err(AppError::invalid_input("Local asset file is too large"));
    }
    Ok(bytes)
}

fn open_local_binary_file(path: &Path) -> std::io::Result<File> {
    let mut options = OpenOptions::new();
    options.read(true);
    configure_no_follow_open(&mut options);
    options.open(path)
}

#[cfg(unix)]
fn configure_no_follow_open(options: &mut OpenOptions) {
    use std::os::unix::fs::OpenOptionsExt;

    options.custom_flags(libc::O_NOFOLLOW);
}

#[cfg(windows)]
fn configure_no_follow_open(options: &mut OpenOptions) {
    use std::os::windows::fs::OpenOptionsExt;

    const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
}

#[cfg(not(any(unix, windows)))]
fn configure_no_follow_open(_options: &mut OpenOptions) {}

fn local_asset_path_from_url(url: &str) -> Option<PathBuf> {
    let trimmed = url.trim();
    let encoded = trimmed
        .strip_prefix("asset://localhost/")
        .or_else(|| trimmed.strip_prefix("http://asset.localhost/"))?;
    let encoded = encoded
        .split(['?', '#'])
        .next()
        .filter(|value| !value.is_empty())?;

    if encoded.contains('/') {
        let mut relative = PathBuf::new();
        for segment in encoded.split('/') {
            let decoded = percent_decode(segment)?;
            if decoded.is_empty()
                || decoded.contains('\0')
                || decoded == "."
                || decoded == ".."
                || decoded.contains('/')
                || decoded.contains('\\')
            {
                return None;
            }
            relative.push(decoded);
        }
        if relative.as_os_str().is_empty()
            || relative.is_absolute()
            || relative.components().any(|component| {
                matches!(
                    component,
                    Component::CurDir
                        | Component::ParentDir
                        | Component::RootDir
                        | Component::Prefix(_)
                )
            })
        {
            return None;
        }
        Some(relative)
    } else {
        let decoded = percent_decode(encoded)?;
        if decoded.is_empty() || decoded.contains('\0') {
            return None;
        }
        let path = PathBuf::from(decoded);
        if !path.is_absolute() {
            return None;
        }
        if path
            .components()
            .any(|component| matches!(component, Component::CurDir | Component::ParentDir))
        {
            return None;
        }
        Some(path)
    }
}

fn is_managed_local_binary_asset(data_dir: &Path, path: &Path) -> bool {
    LOCAL_BINARY_ASSET_DIRS.iter().any(|asset_dir| {
        fs::canonicalize(data_dir.join(asset_dir))
            .ok()
            .is_some_and(|allowed_root| path.starts_with(allowed_root))
    })
}

fn local_binary_mime_type(path: &Path, fallback_mime: &str) -> String {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "webm" => "video/webm",
        "mp4" => "video/mp4",
        _ => fallback_mime,
    }
    .to_string()
}

fn percent_decode(value: &str) -> Option<String> {
    let bytes = value.as_bytes();
    let mut output = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'%' if index + 2 < bytes.len() => {
                if let (Some(hi), Some(lo)) =
                    (hex_value(bytes[index + 1]), hex_value(bytes[index + 2]))
                {
                    output.push((hi << 4) | lo);
                    index += 3;
                } else {
                    output.push(bytes[index]);
                    index += 1;
                }
            }
            byte => {
                output.push(byte);
                index += 1;
            }
        }
    }
    String::from_utf8(output).ok()
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn is_valid_giphy_api_key(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= GIPHY_API_KEY_MAX_LEN
        && !value.chars().any(char::is_whitespace)
}

fn stored_giphy_api_key(state: &AppState) -> AppResult<Option<String>> {
    let Some(record) = state.storage.get("app-settings", GIPHY_SETTINGS_KEY)? else {
        return Ok(None);
    };
    if let Some(encrypted) = record
        .get(GIPHY_API_KEY_ENCRYPTED_FIELD)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        if let Ok(decrypted) = connection_secrets::decrypt_secret_with_aad(
            state,
            encrypted,
            connection_secrets::SECRET_DOMAIN_GIPHY,
        ) {
            let trimmed = decrypted.trim();
            if is_valid_giphy_api_key(trimmed) {
                return Ok(Some(trimmed.to_string()));
            }
        }
        return Ok(None);
    }
    if let Some(plaintext) = record
        .get(GIPHY_API_KEY_FIELD)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| is_valid_giphy_api_key(value))
    {
        return Ok(Some(plaintext.to_string()));
    }
    Ok(None)
}

fn env_giphy_api_key() -> Option<String> {
    ["GIPHY_API_KEY", "VITE_GIPHY_API_KEY"]
        .into_iter()
        .find_map(|name| {
            std::env::var(name)
                .ok()
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty())
        })
}

pub(crate) fn giphy_config(state: &AppState) -> AppResult<Value> {
    let stored = stored_giphy_api_key(state)?;
    let env = env_giphy_api_key();
    let source = if stored.is_some() {
        "stored"
    } else if env.is_some() {
        "env"
    } else {
        "missing"
    };
    Ok(json!({
        "hasApiKey": stored.is_some() || env.is_some(),
        "apiKey": if stored.is_some() {
            json!(connection_secrets::API_KEY_MASK)
        } else {
            Value::Null
        },
        "source": source,
        "envConfigured": env.is_some(),
    }))
}

pub(crate) fn giphy_update_config(state: &AppState, body: Value) -> AppResult<Value> {
    let object = body
        .as_object()
        .ok_or_else(|| AppError::invalid_input("apiKey is required"))?;
    let raw_key = object
        .get(GIPHY_API_KEY_FIELD)
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::invalid_input("apiKey is required"))?;
    let api_key = raw_key.trim();
    if api_key.is_empty() {
        state.storage.delete("app-settings", GIPHY_SETTINGS_KEY)?;
        return giphy_config(state);
    }
    if !is_valid_giphy_api_key(api_key) {
        return Err(AppError::invalid_input(
            "Paste only the GIPHY API key, without spaces or line breaks.",
        ));
    }
    let encrypted = connection_secrets::encrypt_secret_with_aad(
        state,
        api_key,
        connection_secrets::SECRET_DOMAIN_GIPHY,
    )?;
    state.storage.upsert_with_id(
        "app-settings",
        GIPHY_SETTINGS_KEY,
        json!({
            GIPHY_API_KEY_ENCRYPTED_FIELD: encrypted,
        }),
    )?;
    giphy_config(state)
}

pub(crate) async fn gifs_search(state: &AppState, route: &ParsedPath) -> AppResult<Value> {
    let api_key = match stored_giphy_api_key(state)? {
        Some(key) => key,
        None => env_giphy_api_key().ok_or_else(|| {
            AppError::new(
                "external_service_unavailable",
                "GIF search requires a GIPHY API key",
            )
        })?,
    };
    let q = route.query.get("q").map_or("", |value| value.trim());
    let limit = route
        .query
        .get("limit")
        .and_then(|value| value.parse::<u32>().ok())
        .filter(|value| *value > 0)
        .unwrap_or(20)
        .min(50);
    let offset = route
        .query
        .get("pos")
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(0);

    let endpoint = if q.is_empty() {
        "https://api.giphy.com/v1/gifs/trending"
    } else {
        "https://api.giphy.com/v1/gifs/search"
    };
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| {
            AppError::new(
                "gif_request_failed",
                marinara_security::redact_sensitive_text(&error.to_string()),
            )
        })?;

    let limit_str = limit.to_string();
    let offset_str = offset.to_string();
    let mut query_params: Vec<(&str, &str)> = vec![
        ("api_key", api_key.as_str()),
        ("limit", limit_str.as_str()),
        ("offset", offset_str.as_str()),
        ("rating", "r"),
    ];
    if !q.is_empty() {
        query_params.push(("q", q));
    }

    let response = client
        .get(endpoint)
        .query(&query_params)
        .send()
        .await
        .map_err(|error| {
            AppError::new(
                "gif_request_failed",
                marinara_security::redact_sensitive_text(&error.to_string()),
            )
        })?;
    if !response.status().is_success() {
        return Err(AppError::new(
            "gif_request_failed",
            format!("GIPHY returned {}", response.status()),
        ));
    }

    let payload: Value = response.json().await.map_err(|error| {
        AppError::new(
            "gif_response_error",
            marinara_security::redact_sensitive_text(&error.to_string()),
        )
    })?;

    let results = payload
        .get("data")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .map(|item| {
                    let images = item.get("images");
                    let fixed_height = images.and_then(|imgs| imgs.get("fixed_height"));
                    let fixed_height_small = images.and_then(|imgs| imgs.get("fixed_height_small"));
                    let original = images.and_then(|imgs| imgs.get("original"));
                    let preview = fixed_height_small
                        .and_then(|img| img.get("url"))
                        .and_then(Value::as_str)
                        .or_else(|| {
                            fixed_height
                                .and_then(|img| img.get("url"))
                                .and_then(Value::as_str)
                        })
                        .unwrap_or("");
                    let url = original
                        .and_then(|img| img.get("url"))
                        .and_then(Value::as_str)
                        .or_else(|| {
                            fixed_height
                                .and_then(|img| img.get("url"))
                                .and_then(Value::as_str)
                        })
                        .unwrap_or("");
                    let width = parse_dimension(fixed_height.and_then(|img| img.get("width")));
                    let height = parse_dimension(fixed_height.and_then(|img| img.get("height")));
                    json!({
                        "id": item.get("id").and_then(Value::as_str).unwrap_or(""),
                        "title": item.get("title").and_then(Value::as_str).unwrap_or(""),
                        "preview": preview,
                        "url": url,
                        "width": width,
                        "height": height,
                    })
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let pagination = payload.get("pagination");
    let count = pagination
        .and_then(|value| value.get("count"))
        .and_then(Value::as_u64)
        .unwrap_or(results.len() as u64);
    let total_count = pagination
        .and_then(|value| value.get("total_count"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let next_offset = offset.saturating_add(count);
    let next = if next_offset < total_count {
        next_offset.to_string()
    } else {
        String::new()
    };

    Ok(json!({
        "results": results,
        "next": next,
    }))
}

fn parse_dimension(value: Option<&Value>) -> u32 {
    value
        .and_then(|raw| {
            raw.as_str()
                .and_then(|text| text.parse::<u32>().ok())
                .or_else(|| raw.as_u64().and_then(|num| u32::try_from(num).ok()))
        })
        .unwrap_or(200)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage_commands::media_uploads::file_path_asset_url;
    use crate::storage_commands::shared::PROCESS_ENV_TEST_LOCK;
    use std::ffi::OsString;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TempRoot(PathBuf);

    impl Drop for TempRoot {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn temp_root(label: &str) -> TempRoot {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "de-koi-http-{label}-{}-{nonce}",
            std::process::id()
        ));
        fs::create_dir_all(&path).expect("temp directory should be created");
        TempRoot(path)
    }

    struct ScopedEnv {
        saved: Vec<(&'static str, Option<OsString>)>,
    }

    impl ScopedEnv {
        fn apply(vars: &[(&'static str, Option<&str>)]) -> Self {
            let mut saved = Vec::with_capacity(vars.len());
            for (key, value) in vars {
                saved.push((*key, std::env::var_os(key)));
                match value {
                    Some(v) => std::env::set_var(key, v),
                    None => std::env::remove_var(key),
                }
            }
            Self { saved }
        }
    }

    impl Drop for ScopedEnv {
        fn drop(&mut self) {
            for (key, previous) in self.saved.iter().rev() {
                match previous {
                    Some(value) => std::env::set_var(key, value),
                    None => std::env::remove_var(key),
                }
            }
        }
    }

    #[test]
    fn local_asset_url_parsing_accepts_valid_and_rejects_malformed_shapes() {
        let relative = local_asset_path_from_url(
            "asset://localhost/avatars/characters/Hero%20One.png?v=2#preview",
        )
        .expect("relative managed asset url should parse");
        assert_eq!(relative, PathBuf::from("avatars/characters/Hero One.png"));

        let absolute_sample = std::env::temp_dir().join("avatars").join("Hero.png");
        let absolute_url = file_path_asset_url(&absolute_sample);
        let parsed_absolute = local_asset_path_from_url(&absolute_url)
            .expect("encoded absolute asset url should parse");
        assert_eq!(parsed_absolute, absolute_sample);

        for invalid in [
            "asset://localhost/",
            "asset://localhost/single-relative.png",
            "asset://localhost/avatars/../data/secrets/key",
            "asset://localhost/avatars/%2e%2e/secret.png",
            "asset://localhost/avatars/./secret.png",
            "asset://localhost/avatars/%2Fetc%2Fpasswd",
            "asset://localhost/avatars/foo%5Cbar.png",
            "asset://localhost/avatars/null%00.png",
            "asset://localhost//etc/passwd",
            "asset://evil.example/avatars/hero.png",
            "https://example.com/avatars/hero.png",
        ] {
            assert!(
                local_asset_path_from_url(invalid).is_none(),
                "expected malformed/non-local asset url to be rejected: {invalid}"
            );
        }
    }

    #[test]
    fn toctou_handle_mismatch_detects_file_replacement() {
        let root = temp_root("toctou");
        let first_path = root.0.join("first.png");
        let second_path = root.0.join("second.png");
        fs::write(&first_path, b"first-payload").expect("first file written");
        fs::write(&second_path, b"second-payload").expect("second file written");

        let expected_handle =
            same_file::Handle::from_path(&first_path).expect("handle from first path");
        let error = read_verified_local_binary_file(&second_path, &expected_handle)
            .expect_err("mismatched file handle must be rejected");
        assert_eq!(error.code, "invalid_input");
        assert!(error
            .message
            .contains("Managed local asset changed before it could be read"));

        // Move the original file aside before creating a new file at the same path so the OS
        // keeps the original file's identity distinct on both Unix and Windows.
        let moved_aside = root.0.join("moved-aside.png");
        fs::rename(&first_path, &moved_aside).expect("original file moved aside");
        fs::write(&first_path, b"replaced-payload").expect("replacement written at original path");

        let replaced_error = read_verified_local_binary_file(&first_path, &expected_handle)
            .expect_err("file replacement at path must be detected");
        assert_eq!(replaced_error.code, "invalid_input");
        assert!(replaced_error
            .message
            .contains("Managed local asset changed before it could be read"));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn unix_symlink_inside_managed_directory_reads_canonical_target() {
        let root = temp_root("unix-symlink");
        let state =
            AppState::from_data_dir(&root.0, Vec::new()).expect("test state should initialize");
        let avatar_dir = state.data_dir.join("avatars").join("characters");
        fs::create_dir_all(&avatar_dir).expect("avatar directory should be created");
        let target = avatar_dir.join("target.png");
        fs::write(&target, b"canonical-avatar-bytes").expect("target written");
        let symlink = avatar_dir.join("alias.png");
        std::os::unix::fs::symlink(&target, &symlink).expect("symlink created");

        let response = load_url_binary_for_state(
            &state,
            &file_path_asset_url(&symlink),
            "application/octet-stream",
        )
        .await
        .expect("managed symlink pointing within avatars should load canonical target");

        let decoded = general_purpose::STANDARD
            .decode(
                response["base64"]
                    .as_str()
                    .expect("response should include base64"),
            )
            .expect("base64 should decode");
        assert_eq!(decoded, b"canonical-avatar-bytes");
        assert_eq!(response["mimeType"], "image/png");
    }

    #[tokio::test]
    async fn ssrf_blocks_local_and_reserved_hosts() {
        for url in [
            "http://169.254.169.254/latest/meta-data",
            "http://localhost:8080/data.json",
            "http://127.0.0.1:8080/data.json",
            "http://10.0.0.5/data.json",
            "http://192.168.1.1/data.json",
            "http://[::1]:8080/data.json",
        ] {
            let json_err = http_json(url)
                .await
                .expect_err("http_json should reject local/reserved host");
            assert_eq!(json_err.code, "invalid_input");
            assert!(
                json_err.message.contains("Outbound URL is not allowed"),
                "unexpected error for {url}: {}",
                json_err.message
            );

            let binary_err = http_binary(url, "image/png")
                .await
                .expect_err("http_binary should reject local/reserved host");
            assert_eq!(binary_err.code, "invalid_input");
            assert!(
                binary_err.message.contains("Outbound URL is not allowed"),
                "unexpected error for {url}: {}",
                binary_err.message
            );
        }
    }

    #[test]
    fn redirect_revalidation_blocks_reserved_and_allows_public_relative_locations() {
        let base = reqwest::Url::parse("https://cdn.example.com/assets/avatar.png")
            .expect("base URL parses");

        let relative = resolve_redirect_url(&base, "/media/final.png")
            .expect("public relative redirect should be allowed");
        assert_eq!(relative.as_str(), "https://cdn.example.com/media/final.png");

        for blocked in [
            "http://127.0.0.1/secret",
            "http://169.254.169.254/latest/meta-data",
            "http://localhost/admin",
            "http://10.0.0.1/internal",
            "http://[::1]/loopback",
        ] {
            let err = resolve_redirect_url(&base, blocked)
                .expect_err("redirect to local/reserved host must be blocked");
            assert_eq!(err.code, "invalid_input");
        }
    }

    #[tokio::test]
    async fn dns_resolution_skips_ip_literals_and_rejects_localhost() {
        let public_ip =
            reqwest::Url::parse("https://93.184.216.34/image.png").expect("public IP URL parses");
        let resolved = resolve_outbound_addresses(&public_ip)
            .await
            .expect("public IP literal should succeed without DNS lookup");
        assert!(resolved.is_none());

        let reserved_ip =
            reqwest::Url::parse("http://127.0.0.1/image.png").expect("loopback IP URL parses");
        let reserved_err = resolve_outbound_addresses(&reserved_ip)
            .await
            .expect_err("reserved IP literal must be rejected");
        assert_eq!(reserved_err.code, "invalid_input");

        let localhost =
            reqwest::Url::parse("http://localhost/image.png").expect("localhost URL parses");
        let localhost_err = resolve_outbound_addresses(&localhost)
            .await
            .expect_err("localhost must be rejected by DNS resolution guard");
        assert_eq!(localhost_err.code, "invalid_input");
    }

    #[test]
    fn giphy_config_encrypts_masks_clears_and_falls_back_to_env() {
        let _env_lock = PROCESS_ENV_TEST_LOCK.blocking_lock();
        let root = temp_root("giphy-config");
        let state =
            AppState::from_data_dir(&root.0, Vec::new()).expect("test state should initialize");

        {
            let _env = ScopedEnv::apply(&[("GIPHY_API_KEY", None), ("VITE_GIPHY_API_KEY", None)]);
            let initial = giphy_config(&state).expect("initial config reads");
            assert_eq!(initial["hasApiKey"], false);
            assert_eq!(initial["apiKey"], Value::Null);
            assert_eq!(initial["source"], "missing");
            assert_eq!(initial["envConfigured"], false);

            let updated = giphy_update_config(&state, json!({ "apiKey": "giphy_secret_123" }))
                .expect("valid api key stores encrypted");
            assert_eq!(updated["hasApiKey"], true);
            assert_eq!(updated["apiKey"], connection_secrets::API_KEY_MASK);
            assert_eq!(updated["source"], "stored");
            assert_eq!(updated["envConfigured"], false);

            let raw_record = state
                .storage
                .get("app-settings", GIPHY_SETTINGS_KEY)
                .expect("storage get")
                .expect("giphy record exists");
            let encrypted = raw_record[GIPHY_API_KEY_ENCRYPTED_FIELD]
                .as_str()
                .expect("encrypted field should be stored");
            assert!(!encrypted.contains("giphy_secret_123"));
            assert!(raw_record.get(GIPHY_API_KEY_FIELD).is_none());

            let bad_space = giphy_update_config(&state, json!({ "apiKey": "bad key with spaces" }))
                .expect_err("whitespace in api key must be rejected");
            assert_eq!(bad_space.code, "invalid_input");
        }

        // Clearing stored key exposes env fallback.
        {
            let _env = ScopedEnv::apply(&[
                ("GIPHY_API_KEY", Some("env_giphy_key_456")),
                ("VITE_GIPHY_API_KEY", None),
            ]);
            let cleared = giphy_update_config(&state, json!({ "apiKey": "   " }))
                .expect("blank key clears stored record");
            assert_eq!(cleared["hasApiKey"], true);
            assert_eq!(cleared["apiKey"], Value::Null);
            assert_eq!(cleared["source"], "env");
            assert_eq!(cleared["envConfigured"], true);
            assert!(state
                .storage
                .get("app-settings", GIPHY_SETTINGS_KEY)
                .expect("storage get")
                .is_none());

            // Malformed encrypted stored key falls back to env without mutating stored record.
            state
                .storage
                .upsert_with_id(
                    "app-settings",
                    GIPHY_SETTINGS_KEY,
                    json!({ GIPHY_API_KEY_ENCRYPTED_FIELD: "v2:not-valid-ciphertext" }),
                )
                .expect("seed malformed encrypted record");
            let from_bad_encrypted = giphy_config(&state).expect("fallback on bad ciphertext");
            assert_eq!(from_bad_encrypted["hasApiKey"], true);
            assert_eq!(from_bad_encrypted["apiKey"], Value::Null);
            assert_eq!(from_bad_encrypted["source"], "env");
            assert_eq!(from_bad_encrypted["envConfigured"], true);
            let untouched_encrypted = state
                .storage
                .get("app-settings", GIPHY_SETTINGS_KEY)
                .expect("storage get")
                .expect("malformed encrypted record should not be deleted or mutated");
            assert_eq!(
                untouched_encrypted[GIPHY_API_KEY_ENCRYPTED_FIELD],
                "v2:not-valid-ciphertext"
            );

            // Malformed plaintext stored key falls back to env without mutating stored record.
            state
                .storage
                .upsert_with_id(
                    "app-settings",
                    GIPHY_SETTINGS_KEY,
                    json!({ GIPHY_API_KEY_FIELD: "malformed key with whitespace" }),
                )
                .expect("seed malformed plaintext record");
            let from_bad_plaintext = giphy_config(&state).expect("fallback on bad plaintext");
            assert_eq!(from_bad_plaintext["hasApiKey"], true);
            assert_eq!(from_bad_plaintext["apiKey"], Value::Null);
            assert_eq!(from_bad_plaintext["source"], "env");
            assert_eq!(from_bad_plaintext["envConfigured"], true);
            let untouched_plaintext = state
                .storage
                .get("app-settings", GIPHY_SETTINGS_KEY)
                .expect("storage get")
                .expect("malformed plaintext record should not be deleted or mutated");
            assert_eq!(
                untouched_plaintext[GIPHY_API_KEY_FIELD],
                "malformed key with whitespace"
            );
        }
    }
}
