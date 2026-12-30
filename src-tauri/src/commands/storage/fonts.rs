use super::images::percent_encode_component;
use super::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::{LazyLock, Mutex};

const FONT_EXTS: &[&str] = &["ttf", "otf", "woff", "woff2"];
const MAX_FONT_BYTES: usize = 10 * 1024 * 1024;
const GOOGLE_FONTS_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36";
const FONT_METADATA_FILENAME: &str = "font-metadata.json";
const GOOGLE_FONTS_TIMEOUT: Duration = Duration::from_secs(20);

static DOWNLOADING_GOOGLE_FONTS: LazyLock<Mutex<HashSet<String>>> =
    LazyLock::new(|| Mutex::new(HashSet::new()));
static GOOGLE_FONT_METADATA_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct FontFileMetadata {
    family: String,
    #[serde(default = "default_font_weight")]
    weight: String,
    #[serde(default = "default_font_style")]
    style: String,
    #[serde(default)]
    unicode_range: Option<String>,
    #[serde(default, alias = "managedBy")]
    source: Option<String>,
}

fn default_font_weight() -> String {
    "400".to_string()
}

fn default_font_style() -> String {
    "normal".to_string()
}

impl FontFileMetadata {
    fn is_google_managed(&self) -> bool {
        self.source
            .as_deref()
            .is_some_and(|source| source.eq_ignore_ascii_case("google"))
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ParsedGoogleFontFace {
    family: Option<String>,
    url: String,
    weight: String,
    style: String,
    unicode_range: Option<String>,
}

#[derive(Debug, Clone)]
struct DownloadedGoogleFontFace {
    family: String,
    weight: String,
    style: String,
    unicode_range: Option<String>,
    bytes: Vec<u8>,
}

#[derive(Debug)]
struct GoogleFontDownloadGuard {
    key: String,
}

impl GoogleFontDownloadGuard {
    fn acquire(family: &str) -> AppResult<Self> {
        let key = family.trim().to_ascii_lowercase();
        let mut active = DOWNLOADING_GOOGLE_FONTS
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if !active.insert(key.clone()) {
            return Err(AppError::new(
                "font_download_conflict",
                format!("Google Font '{family}' is already being downloaded"),
            ));
        }
        Ok(Self { key })
    }
}

impl Drop for GoogleFontDownloadGuard {
    fn drop(&mut self) {
        let mut active = DOWNLOADING_GOOGLE_FONTS
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        active.remove(&self.key);
    }
}

pub(crate) async fn fonts_call(
    state: &AppState,
    method: &str,
    rest: &[&str],
    body: Value,
) -> AppResult<Value> {
    match (method, rest) {
        ("GET", []) => list_fonts(state),
        ("GET", ["file", filename]) => read_font_file(state, filename),
        ("POST", ["open-folder"]) => open_fonts_folder(state),
        ("POST", ["upload"]) => upload_font(state, body),
        ("POST", ["google", "download"]) => download_google_font(state, body).await,
        _ => Err(AppError::new(
            "route_not_found",
            format!("fonts route {method} /{} was not found", rest.join("/")),
        )),
    }
}

pub(crate) fn upload_font(state: &AppState, body: Value) -> AppResult<Value> {
    let file = body
        .get("file")
        .ok_or_else(|| AppError::invalid_input("Font file is required"))?;
    let uploaded = shared::decode_uploaded_file_value_with_limit(
        file,
        MAX_FONT_BYTES,
        "Font uploads must be 10 MiB or smaller",
    )?;
    let (filename, ext) = validate_uploaded_font_filename(&uploaded.name)?;
    validate_font_magic_bytes(ext, &uploaded.bytes)?;

    let fonts_dir = state.data_dir.join("fonts");
    let target = {
        let _guard = GOOGLE_FONT_METADATA_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        fs::create_dir_all(&fonts_dir)?;
        let target = fonts_dir.join(&filename);
        if target.exists() || existing_font_filename_ci(&fonts_dir, &filename)?.is_some() {
            return Err(AppError::new(
                "font_upload_conflict",
                format!("Font file '{filename}' already exists"),
            ));
        }
        write_managed_file_atomically(&target, &uploaded.bytes)?;
        target
    };

    let installed = match find_listed_font(state, &filename) {
        Ok(Some(item)) => item,
        Ok(None) => {
            let _ = fs::remove_file(&target);
            return Err(AppError::new(
                "font_upload_verification_error",
                format!("Uploaded font '{filename}' could not be verified after writing"),
            ));
        }
        Err(error) => {
            let _ = fs::remove_file(&target);
            return Err(error);
        }
    };

    Ok(json!({
        "filename": installed["filename"],
        "family": installed["family"],
        "url": installed["url"],
        "files": [installed],
    }))
}

pub(crate) fn font_file_path(state: &AppState, filename: &str) -> AppResult<PathBuf> {
    let filename = filename.trim();
    if filename.is_empty()
        || filename == "."
        || filename == ".."
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains(':')
        || filename.contains('\0')
    {
        return Err(AppError::invalid_input("Invalid font filename"));
    }

    let mut components = Path::new(filename).components();
    match (components.next(), components.next()) {
        (Some(Component::Normal(_)), None) => {}
        _ => return Err(AppError::invalid_input("Invalid font filename")),
    }

    if font_extension(filename).is_none() {
        return Err(AppError::invalid_input("Unsupported font file type"));
    }

    let fonts_dir = state.data_dir.join("fonts");
    let canonical_dir = fs::canonicalize(&fonts_dir).map_err(|error| match error.kind() {
        std::io::ErrorKind::NotFound => AppError::not_found("Font file was not found"),
        _ => AppError::from(error),
    })?;
    let candidate = fonts_dir.join(filename);
    if !candidate.exists() {
        return Err(AppError::not_found("Font file was not found"));
    }
    let canonical_path = fs::canonicalize(&candidate).map_err(|error| match error.kind() {
        std::io::ErrorKind::NotFound => AppError::not_found("Font file was not found"),
        _ => AppError::from(error),
    })?;
    if !canonical_path.starts_with(&canonical_dir) || !canonical_path.is_file() {
        return Err(AppError::not_found("Font file was not found"));
    }
    Ok(canonical_path)
}

fn read_font_file(state: &AppState, filename: &str) -> AppResult<Value> {
    let path = font_file_path(state, filename)?;
    let bytes = fs::read(&path)?;
    let ext = font_extension(filename)
        .ok_or_else(|| AppError::invalid_input("Unsupported font file type"))?;
    let content_type = font_content_type(ext);
    Ok(json!({
        "base64": general_purpose::STANDARD.encode(&bytes),
        "contentType": content_type,
        "filename": filename.trim(),
    }))
}

fn open_fonts_folder(state: &AppState) -> AppResult<Value> {
    let fonts_dir = state.data_dir.join("fonts");
    fs::create_dir_all(&fonts_dir)?;

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        return Err(AppError::new(
            "unsupported_platform",
            "Opening the fonts folder is not supported on this platform",
        ));
    }

    #[cfg(target_os = "windows")]
    let spawn_result = std::process::Command::new("explorer")
        .arg(&fonts_dir)
        .spawn();

    #[cfg(target_os = "macos")]
    let spawn_result = std::process::Command::new("open").arg(&fonts_dir).spawn();

    #[cfg(all(
        unix,
        not(target_os = "macos"),
        not(target_os = "android"),
        not(target_os = "ios")
    ))]
    let spawn_result = std::process::Command::new("xdg-open")
        .arg(&fonts_dir)
        .spawn();

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        spawn_result.map_err(|error| {
            AppError::new(
                "open_folder_error",
                format!("Could not open fonts folder: {error}"),
            )
        })?;
        Ok(json!({
            "ok": true,
            "path": fonts_dir.to_string_lossy(),
        }))
    }
}

fn list_fonts(state: &AppState) -> AppResult<Value> {
    let fonts_dir = state.data_dir.join("fonts");
    if !fonts_dir.exists() {
        return Ok(Value::Array(Vec::new()));
    }

    let metadata = load_font_metadata(&fonts_dir);
    let mut disk_entries: Vec<(String, PathBuf)> = Vec::new();
    for entry in fs::read_dir(&fonts_dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(filename) = entry.file_name().to_str().map(ToOwned::to_owned) else {
            continue;
        };
        if font_extension(&filename).is_none() {
            continue;
        }
        disk_entries.push((filename, path));
    }

    let shadowed_legacy = shadowed_legacy_google_filenames(&disk_entries, &metadata);

    let mut items = Vec::new();
    for (filename, path) in disk_entries {
        if shadowed_legacy.contains(&filename.to_ascii_lowercase()) {
            continue;
        }
        let meta = metadata.get(&filename);
        let family = meta
            .map(|entry| entry.family.trim())
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| infer_font_family(&filename));
        let weight = meta
            .map(|entry| entry.weight.trim())
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| infer_font_weight(&filename).to_string());
        let style = meta
            .map(|entry| entry.style.trim())
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| infer_font_style(&filename).to_string());
        let unicode_range = meta
            .and_then(|entry| entry.unicode_range.as_deref())
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned);

        items.push((
            family.to_ascii_lowercase(),
            family.clone(),
            filename.clone(),
            json!({
                "filename": filename,
                "family": family,
                "url": font_api_url(&filename),
                "absolutePath": path.to_string_lossy(),
                "weight": weight,
                "style": style,
                "unicodeRange": unicode_range,
            }),
        ));
    }

    items.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then_with(|| a.1.cmp(&b.1))
            .then_with(|| a.2.cmp(&b.2))
    });

    Ok(Value::Array(
        items.into_iter().map(|(_, _, _, item)| item).collect(),
    ))
}

fn find_listed_font(state: &AppState, filename: &str) -> AppResult<Option<Value>> {
    let listed = list_fonts(state)?;
    Ok(listed.as_array().and_then(|items| {
        items
            .iter()
            .find(|item| item.get("filename").and_then(Value::as_str) == Some(filename))
            .cloned()
    }))
}

fn shadowed_legacy_google_filenames(
    disk_entries: &[(String, PathBuf)],
    metadata: &BTreeMap<String, FontFileMetadata>,
) -> HashSet<String> {
    let mut sharded_families: HashSet<String> = HashSet::new();
    let mut google_counts_by_family: HashMap<String, usize> = HashMap::new();

    for (filename, _) in disk_entries {
        let Some(entry) = metadata.get(filename) else {
            continue;
        };
        if !entry.is_google_managed() {
            continue;
        }
        let family_key = entry.family.trim().to_ascii_lowercase();
        if family_key.is_empty() {
            continue;
        }
        *google_counts_by_family
            .entry(family_key.clone())
            .or_default() += 1;
        if is_sharded_google_font_filename(filename, &entry.family) {
            sharded_families.insert(entry.family.trim().to_string());
        }
    }

    for (filename, _) in disk_entries {
        let Some(entry) = metadata.get(filename) else {
            continue;
        };
        if !entry.is_google_managed() {
            continue;
        }
        let family_key = entry.family.trim().to_ascii_lowercase();
        if google_counts_by_family
            .get(&family_key)
            .copied()
            .unwrap_or(0)
            > 1
        {
            sharded_families.insert(entry.family.trim().to_string());
        }
    }

    let mut shadowed = HashSet::new();
    for family in sharded_families {
        shadowed.insert(legacy_single_google_filename(&family));
    }
    shadowed
}

fn is_sharded_google_font_filename(filename: &str, family: &str) -> bool {
    let lower = filename.to_ascii_lowercase();
    let slug = google_font_slug(family);
    let prefix = format!("{slug}-");
    let Some(rest) = lower
        .strip_prefix(&prefix)
        .and_then(|value| value.strip_suffix(".woff2"))
    else {
        return false;
    };
    !rest.is_empty() && rest.bytes().all(|byte| byte.is_ascii_digit())
}

fn legacy_single_google_filename(family: &str) -> String {
    format!("{}.woff2", google_font_slug(family))
}

fn google_font_slug(family: &str) -> String {
    family
        .split_whitespace()
        .map(|part| part.to_ascii_lowercase())
        .collect::<Vec<_>>()
        .join("-")
}

fn font_api_url(filename: &str) -> String {
    format!(
        "tauri-api:/fonts/file/{}",
        percent_encode_component(filename)
    )
}

fn font_extension(filename: &str) -> Option<&'static str> {
    let ext = Path::new(filename)
        .extension()
        .and_then(|value| value.to_str())?
        .to_ascii_lowercase();
    FONT_EXTS
        .iter()
        .copied()
        .find(|candidate| *candidate == ext)
}

fn font_content_type(ext: &str) -> &'static str {
    match ext {
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    }
}

fn validate_uploaded_font_filename(raw: &str) -> AppResult<(String, &'static str)> {
    let filename = raw.trim();
    if filename.is_empty() || filename.len() > 200 {
        return Err(AppError::invalid_input(
            "Font filename must be between 1 and 200 characters",
        ));
    }
    if filename == "."
        || filename == ".."
        || filename.contains("..")
        || filename.contains('/')
        || filename.contains('\\')
        || !filename
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
    {
        return Err(AppError::invalid_input(
            "Font filename may only contain ASCII letters, numbers, dots, underscores, and hyphens",
        ));
    }
    let mut components = Path::new(filename).components();
    match (components.next(), components.next()) {
        (Some(Component::Normal(_)), None) => {}
        _ => return Err(AppError::invalid_input("Invalid font filename")),
    }
    let ext = font_extension(filename).ok_or_else(|| {
        AppError::invalid_input("Unsupported font file type. Use TTF, OTF, WOFF, or WOFF2.")
    })?;
    Ok((filename.to_string(), ext))
}

fn validate_font_magic_bytes(ext: &str, bytes: &[u8]) -> AppResult<()> {
    let valid = match ext {
        "ttf" => bytes.starts_with(&[0x00, 0x01, 0x00, 0x00]) || bytes.starts_with(b"true"),
        "otf" => bytes.starts_with(b"OTTO"),
        "woff" => bytes.starts_with(b"wOFF"),
        "woff2" => bytes.starts_with(b"wOF2"),
        _ => false,
    };
    if !valid {
        return Err(AppError::invalid_input(format!(
            "Uploaded file does not match the expected {ext} font format"
        )));
    }
    Ok(())
}

fn infer_font_family(filename: &str) -> String {
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or(filename);
    let normalized = stem.replace(['-', '_'], " ");
    let stripped = normalized
        .split_whitespace()
        .filter(|token| {
            !matches!(
                token.to_ascii_lowercase().as_str(),
                "regular" | "bold" | "italic" | "light" | "medium" | "semibold" | "black" | "thin"
            )
        })
        .collect::<Vec<_>>()
        .join(" ");
    if stripped.is_empty() {
        normalized.split_whitespace().collect::<Vec<_>>().join(" ")
    } else {
        stripped
    }
}

fn infer_font_weight(filename: &str) -> &'static str {
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or(filename)
        .to_ascii_lowercase();
    if stem.contains("semibold") || stem.contains("semi-bold") || stem.contains("semi_bold") {
        "600"
    } else if stem.contains("thin") {
        "100"
    } else if stem.contains("light") {
        "300"
    } else if stem.contains("medium") {
        "500"
    } else if stem.contains("bold") {
        "700"
    } else if stem.contains("black") {
        "900"
    } else {
        "400"
    }
}

fn infer_font_style(filename: &str) -> &'static str {
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or(filename)
        .to_ascii_lowercase();
    if stem.contains("italic") {
        "italic"
    } else {
        "normal"
    }
}

fn validate_google_font_family(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 100 {
        return Err(AppError::invalid_input(
            "Google Font family name must be between 1 and 100 characters",
        ));
    }
    if !trimmed
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == ' ')
        || !trimmed.chars().any(|ch| ch.is_ascii_alphanumeric())
    {
        return Err(AppError::invalid_input(
            "Google Font family name may only contain ASCII letters, numbers, and spaces",
        ));
    }
    Ok(trimmed.to_string())
}

async fn download_google_font(state: &AppState, body: Value) -> AppResult<Value> {
    let family_raw = body
        .get("family")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::invalid_input("Google Font family name is required"))?;
    let family = validate_google_font_family(family_raw)?;
    let _download_guard = GoogleFontDownloadGuard::acquire(&family)?;

    let client = reqwest::Client::builder()
        .timeout(GOOGLE_FONTS_TIMEOUT)
        .user_agent(GOOGLE_FONTS_USER_AGENT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| AppError::new("font_download_error", error.to_string()))?;

    let encoded = percent_encode_component(&family);
    let css2_url =
        format!("https://fonts.googleapis.com/css2?family={encoded}:wght@400&display=swap");
    let legacy_url = format!("https://fonts.googleapis.com/css?family={encoded}:400&display=swap");

    let css2_result = fetch_google_css(&client, &css2_url).await;
    let legacy_result = fetch_google_css(&client, &legacy_url).await;

    let css2_faces = css2_result
        .as_ref()
        .map(|css| parse_google_font_faces(css))
        .unwrap_or_default();
    let legacy_faces = legacy_result
        .as_ref()
        .map(|css| parse_google_font_faces(css))
        .unwrap_or_default();

    let selected_faces = select_google_font_faces(css2_faces, legacy_faces);
    if selected_faces.is_empty() {
        if let (Err(css2_err), Err(_)) = (&css2_result, &legacy_result) {
            return Err(AppError::new(
                "font_download_error",
                format!("Could not fetch Google Font '{family}': {css2_err}"),
            ));
        }
        return Err(AppError::not_found(format!(
            "Google Font '{family}' was not found or returned no downloadable font files"
        )));
    }

    let mut downloaded = Vec::with_capacity(selected_faces.len());
    for face in selected_faces {
        let bytes = fetch_google_font_woff2(&client, &face.url).await?;
        let resolved_family = face
            .family
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or(&family)
            .to_string();
        downloaded.push(DownloadedGoogleFontFace {
            family: resolved_family,
            weight: face.weight,
            style: face.style,
            unicode_range: face.unicode_range,
            bytes,
        });
    }

    install_google_font_faces(state, &family, downloaded, || Ok(()))
}

async fn fetch_google_css(client: &reqwest::Client, url: &str) -> AppResult<String> {
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|error| AppError::new("font_download_error", error.to_string()))?;
    if !response.status().is_success() {
        return Err(AppError::new(
            "font_download_error",
            format!(
                "Google Fonts CSS request returned HTTP {}",
                response.status()
            ),
        ));
    }
    response
        .text()
        .await
        .map_err(|error| AppError::new("font_download_error", error.to_string()))
}

async fn fetch_google_font_woff2(client: &reqwest::Client, url: &str) -> AppResult<Vec<u8>> {
    if !is_allowed_google_font_asset_url(url) {
        return Err(AppError::invalid_input(
            "Google Font asset URL must point to https://fonts.gstatic.com/",
        ));
    }
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|error| AppError::new("font_download_error", error.to_string()))?;
    if !response.status().is_success() {
        return Err(AppError::new(
            "font_download_error",
            format!(
                "Google Font file download returned HTTP {}",
                response.status()
            ),
        ));
    }
    if let Some(len) = response.content_length() {
        if len > MAX_FONT_BYTES as u64 {
            return Err(AppError::invalid_input(
                "Downloaded Google Font file must be 10 MiB or smaller",
            ));
        }
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| AppError::new("font_download_error", error.to_string()))?
    {
        if bytes.len().saturating_add(chunk.len()) > MAX_FONT_BYTES {
            return Err(AppError::invalid_input(
                "Downloaded Google Font file must be 10 MiB or smaller",
            ));
        }
        bytes.extend_from_slice(&chunk);
    }
    validate_font_magic_bytes("woff2", &bytes)?;
    Ok(bytes)
}

fn is_allowed_google_font_asset_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if !trimmed.starts_with("https://fonts.gstatic.com/") {
        return false;
    }
    let Ok(parsed) = reqwest::Url::parse(trimmed) else {
        return false;
    };
    parsed.scheme() == "https" && parsed.host_str() == Some("fonts.gstatic.com")
}

fn select_google_font_faces(
    css2_faces: Vec<ParsedGoogleFontFace>,
    legacy_faces: Vec<ParsedGoogleFontFace>,
) -> Vec<ParsedGoogleFontFace> {
    if legacy_faces.len() > css2_faces.len() {
        legacy_faces
    } else {
        css2_faces
    }
}

fn parse_google_font_faces(css: &str) -> Vec<ParsedGoogleFontFace> {
    let cleaned = strip_css_comments(css);
    let lower = cleaned.to_ascii_lowercase();
    let mut faces = Vec::new();
    let mut search_start = 0usize;

    while let Some(rel) = lower[search_start..].find("@font-face") {
        let marker = search_start + rel + "@font-face".len();
        let Some(open_rel) = cleaned[marker..].find('{') else {
            break;
        };
        let block_start = marker + open_rel + 1;
        let Some(close_rel) = cleaned[block_start..].find('}') else {
            break;
        };
        let block_end = block_start + close_rel;
        let block = &cleaned[block_start..block_end];
        if let Some(face) = parse_font_face_block(block) {
            faces.push(face);
        }
        search_start = block_end + 1;
    }

    faces
}

fn strip_css_comments(css: &str) -> String {
    let mut out = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(start) = rest.find("/*") {
        out.push_str(&rest[..start]);
        let after_start = &rest[start + 2..];
        if let Some(end) = after_start.find("*/") {
            rest = &after_start[end + 2..];
        } else {
            return out;
        }
    }
    out.push_str(rest);
    out
}

fn parse_font_face_block(block: &str) -> Option<ParsedGoogleFontFace> {
    let mut family: Option<String> = None;
    let mut weight = default_font_weight();
    let mut style = default_font_style();
    let mut unicode_range: Option<String> = None;
    let mut url: Option<String> = None;

    for declaration in block.split(';') {
        let Some((raw_prop, raw_val)) = declaration.split_once(':') else {
            continue;
        };
        let prop = raw_prop.trim().to_ascii_lowercase();
        let val = raw_val.trim();
        if val.is_empty() {
            continue;
        }
        match prop.as_str() {
            "font-family" => {
                let unquoted = trim_css_quotes(val);
                if !unquoted.is_empty() {
                    family = Some(unquoted.to_string());
                }
            }
            "font-weight" => {
                weight = val.to_string();
            }
            "font-style" => {
                style = val.to_string();
            }
            "unicode-range" => {
                unicode_range = Some(val.to_string());
            }
            "src" => {
                if let Some(extracted) = extract_gstatic_url_from_src(val) {
                    url = Some(extracted);
                }
            }
            _ => {}
        }
    }

    let url = url?;
    Some(ParsedGoogleFontFace {
        family,
        url,
        weight,
        style,
        unicode_range,
    })
}

fn trim_css_quotes(value: &str) -> &str {
    let trimmed = value.trim();
    if trimmed.len() >= 2
        && ((trimmed.starts_with('"') && trimmed.ends_with('"'))
            || (trimmed.starts_with('\'') && trimmed.ends_with('\'')))
    {
        trimmed[1..trimmed.len() - 1].trim()
    } else {
        trimmed
    }
}

fn extract_gstatic_url_from_src(src_value: &str) -> Option<String> {
    let lower = src_value.to_ascii_lowercase();
    let mut offset = 0usize;
    let mut fallback: Option<String> = None;

    while let Some(rel) = lower[offset..].find("url(") {
        let url_start = offset + rel + 4;
        let Some(close_rel) = src_value[url_start..].find(')') else {
            break;
        };
        let url_end = url_start + close_rel;
        let candidate = trim_css_quotes(&src_value[url_start..url_end]);
        offset = url_end + 1;

        if !is_allowed_google_font_asset_url(candidate) {
            continue;
        }
        let trailing = &lower[offset..];
        let is_woff2 = candidate.to_ascii_lowercase().ends_with(".woff2")
            || trailing.trim_start().starts_with("format('woff2')")
            || trailing.trim_start().starts_with("format(\"woff2\")")
            || trailing.trim_start().starts_with("format(woff2)");
        if is_woff2 {
            return Some(candidate.to_string());
        }
        if fallback.is_none() {
            fallback = Some(candidate.to_string());
        }
    }

    fallback
}

fn install_google_font_faces<F>(
    state: &AppState,
    requested_family: &str,
    faces: Vec<DownloadedGoogleFontFace>,
    before_metadata_write: F,
) -> AppResult<Value>
where
    F: FnOnce() -> AppResult<()>,
{
    if faces.is_empty() {
        return Err(AppError::not_found(format!(
            "Google Font '{requested_family}' returned no downloadable font files"
        )));
    }
    for face in &faces {
        if face.bytes.len() > MAX_FONT_BYTES {
            return Err(AppError::invalid_input(
                "Downloaded Google Font file must be 10 MiB or smaller",
            ));
        }
        validate_font_magic_bytes("woff2", &face.bytes)?;
    }

    let fonts_dir = state.data_dir.join("fonts");
    let slug = google_font_slug(requested_family);
    let legacy_single = format!("{slug}.woff2");
    let planned_files: Vec<(String, DownloadedGoogleFontFace)> = if faces.len() == 1 {
        let mut iter = faces.into_iter();
        let face = iter.next().expect("checked non-empty");
        vec![(legacy_single.clone(), face)]
    } else {
        faces
            .into_iter()
            .enumerate()
            .map(|(index, face)| (format!("{slug}-{}.woff2", index + 1), face))
            .collect()
    };
    let planned_names: Vec<String> = planned_files
        .iter()
        .map(|(filename, _)| filename.clone())
        .collect();
    let planned_name_set: HashSet<String> = planned_names.iter().cloned().collect();

    {
        let _guard = GOOGLE_FONT_METADATA_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        fs::create_dir_all(&fonts_dir)?;

        let metadata_path = fonts_dir.join(FONT_METADATA_FILENAME);
        let original_metadata_bytes = match fs::read(&metadata_path) {
            Ok(bytes) => Some(bytes),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.into()),
        };
        let existing_metadata: BTreeMap<String, FontFileMetadata> = match &original_metadata_bytes {
            Some(bytes) => serde_json::from_slice(bytes).map_err(|error| {
                AppError::new(
                    "font_metadata_corrupt",
                    format!("Could not parse {FONT_METADATA_FILENAME}: {error}"),
                )
            })?,
            None => BTreeMap::new(),
        };

        let managed_for_family: HashSet<String> = existing_metadata
            .iter()
            .filter(|(_, entry)| {
                entry.is_google_managed() && entry.family.eq_ignore_ascii_case(requested_family)
            })
            .map(|(filename, _)| filename.clone())
            .collect();
        let managed_for_family_ci: HashSet<String> = managed_for_family
            .iter()
            .map(|name| name.to_ascii_lowercase())
            .collect();

        // Refuse to overwrite non-Google-managed files or ambiguous legacy single files
        // that do not have Google metadata.
        for (target_name, _) in &planned_files {
            if let Some(existing_name) = existing_font_filename_ci(&fonts_dir, target_name)? {
                if !managed_for_family_ci.contains(&existing_name.to_ascii_lowercase()) {
                    return Err(AppError::new(
                        "font_download_conflict",
                        format!(
                            "Cannot overwrite existing non-Google-managed font file '{existing_name}'"
                        ),
                    ));
                }
            }
        }
        if let Some(existing_legacy) = existing_font_filename_ci(&fonts_dir, &legacy_single)? {
            if !managed_for_family_ci.contains(&existing_legacy.to_ascii_lowercase()) {
                return Err(AppError::new(
                    "font_download_conflict",
                    format!(
                        "Cannot replace ambiguous legacy font file '{existing_legacy}' without Google font metadata"
                    ),
                ));
            }
        }

        // Back up all existing files that may be overwritten or deleted so a mid-swap
        // failure can roll back cleanly.
        let mut backups: HashMap<String, Vec<u8>> = HashMap::new();
        for name in managed_for_family.iter().chain(planned_names.iter()) {
            let path = fonts_dir.join(name);
            if path.is_file() && !backups.contains_key(name) {
                backups.insert(name.clone(), fs::read(&path)?);
            }
        }

        let mut written_files: Vec<String> = Vec::new();
        let swap_result: AppResult<()> = (|| {
            for (filename, face) in &planned_files {
                write_managed_file_atomically(&fonts_dir.join(filename), &face.bytes)?;
                written_files.push(filename.clone());
            }

            let mut next_metadata = existing_metadata;
            for old_name in &managed_for_family {
                if !planned_name_set.contains(old_name) {
                    next_metadata.remove(old_name);
                }
            }
            for (filename, face) in &planned_files {
                next_metadata.insert(
                    filename.clone(),
                    FontFileMetadata {
                        family: face.family.clone(),
                        weight: face.weight.clone(),
                        style: face.style.clone(),
                        unicode_range: face.unicode_range.clone(),
                        source: Some("google".to_string()),
                    },
                );
            }

            before_metadata_write()?;
            let serialized = serde_json::to_vec_pretty(&next_metadata)?;
            write_managed_file_atomically(&metadata_path, &serialized)?;

            for old_name in &managed_for_family {
                if planned_name_set.contains(old_name) {
                    continue;
                }
                let old_path = fonts_dir.join(old_name);
                if let Err(error) = fs::remove_file(&old_path) {
                    if error.kind() != std::io::ErrorKind::NotFound {
                        return Err(error.into());
                    }
                }
            }
            Ok(())
        })();

        if let Err(error) = swap_result {
            for written in &written_files {
                if !backups.contains_key(written) {
                    let _ = fs::remove_file(fonts_dir.join(written));
                }
            }
            for (name, bytes) in &backups {
                let _ = write_managed_file_atomically(&fonts_dir.join(name), bytes);
            }
            match &original_metadata_bytes {
                Some(bytes) => {
                    let _ = write_managed_file_atomically(&metadata_path, bytes);
                }
                None => {
                    let _ = fs::remove_file(&metadata_path);
                }
            }
            return Err(error);
        }
    }

    let listed = list_fonts(state)?;
    let listed_by_name: HashMap<String, Value> = listed
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let name = item.get("filename").and_then(Value::as_str)?;
            Some((name.to_string(), item.clone()))
        })
        .collect();
    let installed_files: Vec<Value> = planned_names
        .iter()
        .filter_map(|name| listed_by_name.get(name).cloned())
        .collect();
    let primary = installed_files.first().ok_or_else(|| {
        AppError::new(
            "font_download_error",
            format!("Downloaded Google Font '{requested_family}' could not be verified"),
        )
    })?;

    Ok(json!({
        "filename": primary["filename"],
        "family": primary["family"],
        "url": primary["url"],
        "files": installed_files,
    }))
}

fn existing_font_filename_ci(fonts_dir: &Path, target: &str) -> AppResult<Option<String>> {
    let target_lower = target.to_ascii_lowercase();
    if !fonts_dir.exists() {
        return Ok(None);
    }
    for entry in fs::read_dir(fonts_dir)? {
        let entry = entry?;
        let Some(name) = entry.file_name().to_str().map(ToOwned::to_owned) else {
            continue;
        };
        if name.to_ascii_lowercase() == target_lower {
            return Ok(Some(name));
        }
    }
    Ok(None)
}

fn load_font_metadata(fonts_dir: &Path) -> BTreeMap<String, FontFileMetadata> {
    let path = fonts_dir.join(FONT_METADATA_FILENAME);
    let Ok(bytes) = fs::read(&path) else {
        return BTreeMap::new();
    };
    match serde_json::from_slice::<BTreeMap<String, FontFileMetadata>>(&bytes) {
        Ok(metadata) => metadata,
        Err(error) => {
            log::warn!("could not parse {}: {error}", path.display());
            BTreeMap::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after unix epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("de-koi-fonts-{label}-{nonce}"));
        if path.exists() {
            fs::remove_dir_all(&path).expect("stale temp dir should be removable");
        }
        AppState::from_data_dir(path, Vec::new()).expect("test app state should initialize")
    }

    fn upload_payload(name: &str, bytes: &[u8]) -> Value {
        json!({
            "file": {
                "name": name,
                "type": "font/woff2",
                "size": bytes.len(),
                "base64": general_purpose::STANDARD.encode(bytes),
            }
        })
    }

    #[test]
    fn upload_font_validates_magic_bytes_filenames_and_conflicts() {
        let state = test_state("upload");

        // Valid magic signatures for all 4 formats.
        for (name, header) in [
            ("Test-Regular.ttf", &b"\x00\x01\x00\x00abcd"[..]),
            ("True-Bold.ttf", &b"trueabcd"[..]),
            ("Display-Light.otf", &b"OTTOabcd"[..]),
            ("Web-Medium.woff", &b"wOFFabcd"[..]),
            ("Modern-SemiBold.woff2", &b"wOF2abcd"[..]),
        ] {
            let res = upload_font(&state, upload_payload(name, header))
                .unwrap_or_else(|err| panic!("expected {name} to upload: {err}"));
            assert_eq!(res["filename"], name);
            assert_eq!(res["files"].as_array().expect("files array").len(), 1);
            assert_eq!(
                res["url"],
                format!("tauri-api:/fonts/file/{}", percent_encode_component(name))
            );
        }

        // Duplicate filename conflict -> font_upload_conflict.
        let conflict = upload_font(
            &state,
            upload_payload("Test-Regular.ttf", b"\x00\x01\x00\x00zz"),
        )
        .expect_err("duplicate upload should fail");
        assert_eq!(conflict.code, "font_upload_conflict");

        // Invalid magic header rejected.
        let bad_magic = upload_font(&state, upload_payload("Fake.woff2", b"NOTAFONT"))
            .expect_err("invalid magic bytes should be rejected");
        assert_eq!(bad_magic.code, "invalid_input");

        // Path traversal and illegal characters rejected.
        for bad_name in [
            "../escape.woff2",
            "sub/dir.woff2",
            "sub\\dir.woff2",
            "bad name.woff2",
            "bad..name.woff2",
            "unsupported.exe",
        ] {
            let err = upload_font(&state, upload_payload(bad_name, b"wOF2abcd"))
                .expect_err("invalid font filename should be rejected");
            assert_eq!(err.code, "invalid_input", "failed for {bad_name}");
        }

        // Oversized upload rejected.
        let oversized = json!({
            "file": {
                "name": "Huge.woff2",
                "type": "font/woff2",
                "size": MAX_FONT_BYTES + 1,
                "base64": general_purpose::STANDARD.encode(b"wOF2abcd"),
            }
        });
        let size_err = upload_font(&state, oversized).expect_err("oversized upload should fail");
        assert_eq!(size_err.code, "invalid_input");
        assert!(size_err.message.contains("10 MiB"));
    }

    #[test]
    fn font_file_path_enforces_strict_security_checks() {
        let state = test_state("file-path");
        let fonts_dir = state.data_dir.join("fonts");
        fs::create_dir_all(&fonts_dir).expect("fonts dir");
        let valid_font = fonts_dir.join("Safe-Regular.woff2");
        fs::write(&valid_font, b"wOF21234").expect("write font");
        let non_font = fonts_dir.join("notes.txt");
        fs::write(&non_font, b"hello").expect("write txt");

        let resolved =
            font_file_path(&state, "Safe-Regular.woff2").expect("valid font file should resolve");
        assert_eq!(resolved, fs::canonicalize(&valid_font).expect("canonical"));

        for bad in [
            "",
            ".",
            "..",
            "../outside.woff2",
            "nested/Safe-Regular.woff2",
            "nested\\Safe-Regular.woff2",
            "C:Safe-Regular.woff2",
            "bad\0name.woff2",
            "notes.txt",
        ] {
            let err = font_file_path(&state, bad)
                .expect_err("unsafe or unsupported filename must be rejected");
            assert_eq!(
                err.code, "invalid_input",
                "expected invalid_input for {bad:?}"
            );
        }

        let missing = font_file_path(&state, "Missing.woff2").expect_err("missing font fails");
        assert_eq!(missing.code, "not_found");
    }

    #[test]
    fn parses_google_css_blocks_and_prefers_more_faces_with_css2_tie_break() {
        let css2 = r#"
            /* cyrillic */
            @font-face {
              font-family: 'Open Sans';
              font-style: normal;
              font-weight: 400;
              src: url(https://fonts.gstatic.com/s/opensans/v40/cyrillic.woff2) format('woff2');
              unicode-range: U+0301, U+0400-045F;
            }
            /* untrusted host must be ignored */
            @font-face {
              font-family: 'Open Sans';
              src: url(https://fonts.gstatic.com.evil.example/bad.woff2) format('woff2');
            }
            /* latin */
            @font-face {
              font-family: 'Open Sans';
              font-style: italic;
              font-weight: 400;
              src: local('Open Sans'), url("https://fonts.gstatic.com/s/opensans/v40/latin.woff2") format('woff2');
              unicode-range: U+0000-00FF;
            }
        "#;
        let legacy_two = r#"
            @font-face {
              font-family: 'Open Sans';
              src: url(https://fonts.gstatic.com/s/opensans/legacy/1.woff2) format('woff2');
            }
            @font-face {
              font-family: 'Open Sans';
              src: url(https://fonts.gstatic.com/s/opensans/legacy/2.woff2) format('woff2');
            }
        "#;
        let legacy_three = r#"
            @font-face { font-family: 'Open Sans'; src: url(https://fonts.gstatic.com/s/opensans/legacy/1.woff2); }
            @font-face { font-family: 'Open Sans'; src: url(https://fonts.gstatic.com/s/opensans/legacy/2.woff2); }
            @font-face { font-family: 'Open Sans'; src: url(https://fonts.gstatic.com/s/opensans/legacy/3.woff2); }
        "#;

        let parsed_css2 = parse_google_font_faces(css2);
        assert_eq!(parsed_css2.len(), 2);
        assert_eq!(parsed_css2[0].family.as_deref(), Some("Open Sans"));
        assert_eq!(
            parsed_css2[0].unicode_range.as_deref(),
            Some("U+0301, U+0400-045F")
        );
        assert_eq!(parsed_css2[1].style, "italic");

        // Tie prefers CSS2.
        let tie_choice =
            select_google_font_faces(parsed_css2.clone(), parse_google_font_faces(legacy_two));
        assert_eq!(tie_choice[0].url, parsed_css2[0].url);

        // Strictly more faces chooses legacy.
        let legacy_choice =
            select_google_font_faces(parsed_css2, parse_google_font_faces(legacy_three));
        assert_eq!(legacy_choice.len(), 3);
        assert!(legacy_choice[0].url.contains("/legacy/1.woff2"));
    }

    #[test]
    fn google_font_install_supports_managed_replacement_rollback_and_conflict_protection() {
        let state = test_state("google-swap");
        let fonts_dir = state.data_dir.join("fonts");

        let make_face = |family: &str, range: Option<&str>, tag: &[u8]| DownloadedGoogleFontFace {
            family: family.to_string(),
            weight: "400".to_string(),
            style: "normal".to_string(),
            unicode_range: range.map(ToOwned::to_owned),
            bytes: [b"wOF2".as_slice(), tag].concat(),
        };

        // Initial 2-shard Google Font install.
        let installed = install_google_font_faces(
            &state,
            "Open Sans",
            vec![
                make_face("Open Sans", Some("U+0000-00FF"), b"v1-a"),
                make_face("Open Sans", Some("U+0100-024F"), b"v1-b"),
            ],
            || Ok(()),
        )
        .expect("initial google font install should succeed");
        assert_eq!(installed["family"], "Open Sans");
        assert_eq!(installed["files"].as_array().expect("files").len(), 2);
        assert!(fonts_dir.join("open-sans-1.woff2").is_file());
        assert!(fonts_dir.join("open-sans-2.woff2").is_file());

        // Shadowed legacy single file is hidden by list_fonts when sharded Google files exist.
        fs::write(fonts_dir.join("open-sans.woff2"), b"wOF2legacy").expect("write legacy");
        let listed = list_fonts(&state).expect("list fonts");
        let listed_names: Vec<&str> = listed
            .as_array()
            .expect("array")
            .iter()
            .filter_map(|item| item["filename"].as_str())
            .collect();
        assert_eq!(listed_names, vec!["open-sans-1.woff2", "open-sans-2.woff2"]);

        // Ambiguous legacy single file without Google metadata causes font_download_conflict.
        let legacy_conflict = install_google_font_faces(
            &state,
            "Open Sans",
            vec![make_face("Open Sans", Some("U+0000-00FF"), b"v2-a")],
            || Ok(()),
        )
        .expect_err("ambiguous legacy single file without Google metadata must conflict");
        assert_eq!(legacy_conflict.code, "font_download_conflict");
        fs::remove_file(fonts_dir.join("open-sans.woff2")).expect("remove legacy");

        // Rollback restores original shards and metadata if metadata write fails.
        let rollback_err = install_google_font_faces(
            &state,
            "Open Sans",
            vec![
                make_face("Open Sans", Some("U+0000-00FF"), b"v2-a"),
                make_face("Open Sans", Some("U+0100-024F"), b"v2-b"),
                make_face("Open Sans", Some("U+0400-04FF"), b"v2-c"),
            ],
            || {
                Err(AppError::new(
                    "injected_error",
                    "simulated metadata write failure",
                ))
            },
        )
        .expect_err("injected failure should fail swap");
        assert_eq!(rollback_err.code, "injected_error");
        assert_eq!(
            fs::read(fonts_dir.join("open-sans-1.woff2")).expect("read shard 1"),
            b"wOF2v1-a"
        );
        assert_eq!(
            fs::read(fonts_dir.join("open-sans-2.woff2")).expect("read shard 2"),
            b"wOF2v1-b"
        );
        assert!(
            !fonts_dir.join("open-sans-3.woff2").exists(),
            "new shard must be removed on rollback"
        );

        // Managed replacement succeeds and removes stale shards when shard count shrinks.
        let replaced = install_google_font_faces(
            &state,
            "Open Sans",
            vec![make_face("Open Sans", Some("U+0000-00FF"), b"v3-only")],
            || Ok(()),
        )
        .expect("managed replacement should succeed");
        assert_eq!(replaced["filename"], "open-sans.woff2");
        assert!(fonts_dir.join("open-sans.woff2").is_file());
        assert!(!fonts_dir.join("open-sans-1.woff2").exists());
        assert!(!fonts_dir.join("open-sans-2.woff2").exists());

        // Refuses to overwrite non-Google-managed uploaded file.
        upload_font(&state, upload_payload("roboto.woff2", b"wOF2user"))
            .expect("user font upload should succeed");
        let user_conflict = install_google_font_faces(
            &state,
            "Roboto",
            vec![make_face("Roboto", None, b"google")],
            || Ok(()),
        )
        .expect_err("must not overwrite user-uploaded font");
        assert_eq!(user_conflict.code, "font_download_conflict");
        assert_eq!(
            fs::read(fonts_dir.join("roboto.woff2")).expect("user font untouched"),
            b"wOF2user"
        );
    }

    #[test]
    fn infers_font_display_name_weight_and_style_and_guards_concurrent_downloads() {
        assert_eq!(infer_font_family("Open_Sans-Regular.ttf"), "Open Sans");
        assert_eq!(
            infer_font_family("Fira-Code_SemiBold-Italic.woff2"),
            "Fira Code"
        );
        assert_eq!(infer_font_family("Noto_Serif-Black.otf"), "Noto Serif");

        assert_eq!(infer_font_weight("Inter-Thin.ttf"), "100");
        assert_eq!(infer_font_weight("Inter-Light.ttf"), "300");
        assert_eq!(infer_font_weight("Inter-Regular.ttf"), "400");
        assert_eq!(infer_font_weight("Inter-Medium.ttf"), "500");
        assert_eq!(infer_font_weight("Inter-SemiBold.ttf"), "600");
        assert_eq!(infer_font_weight("Inter-Bold.ttf"), "700");
        assert_eq!(infer_font_weight("Inter-Black.ttf"), "900");

        assert_eq!(infer_font_style("Inter-BoldItalic.ttf"), "italic");
        assert_eq!(infer_font_style("Inter-Bold.ttf"), "normal");

        // Concurrent download guard rejects duplicate in-flight family, then releases on drop.
        {
            let _guard = GoogleFontDownloadGuard::acquire("JetBrains Mono")
                .expect("first lock should succeed");
            let dup = GoogleFontDownloadGuard::acquire("jetbrains mono")
                .expect_err("duplicate in-flight download should conflict");
            assert_eq!(dup.code, "font_download_conflict");
        }
        let _reacquired = GoogleFontDownloadGuard::acquire("JetBrains Mono")
            .expect("lock should release after drop");
    }

    #[tokio::test]
    async fn fonts_call_handles_get_file_and_unknown_routes() {
        let state = test_state("routes");
        upload_font(&state, upload_payload("Cardo-Regular.woff2", b"wOF2cardo"))
            .expect("upload should succeed");

        let file_res = fonts_call(&state, "GET", &["file", "Cardo-Regular.woff2"], Value::Null)
            .await
            .expect("GET file should succeed");
        assert_eq!(file_res["contentType"], "font/woff2");
        assert_eq!(file_res["filename"], "Cardo-Regular.woff2");
        assert_eq!(
            file_res["base64"],
            general_purpose::STANDARD.encode(b"wOF2cardo")
        );

        let err = fonts_call(&state, "DELETE", &["unknown"], Value::Null)
            .await
            .expect_err("unknown route should fail");
        assert_eq!(err.code, "route_not_found");
        assert_eq!(err.message, "fonts route DELETE /unknown was not found");
    }
}
