use reqwest::{header::ACCEPT, multipart, Url};
use serde_json::{json, Value};

use marinara_core::{AppError, AppResult};

use super::core::{
    bearer, closest_aspect_ratio, connection_api_key, connection_base_url, connection_model,
    decode_reference_image, image_extension_from_mime_type, image_response_base64,
    pinned_http_client, response_json, sanitize_error, validated_base64_image,
    ImageGenerationOptions, DEFAULT_IMAGE_TIMEOUT_SECS,
};

const STABILITY_ASPECT_RATIOS: &[(&str, f64)] = &[
    ("21:9", 21.0 / 9.0),
    ("16:9", 16.0 / 9.0),
    ("3:2", 3.0 / 2.0),
    ("5:4", 5.0 / 4.0),
    ("1:1", 1.0),
    ("4:5", 4.0 / 5.0),
    ("2:3", 2.0 / 3.0),
    ("9:16", 9.0 / 16.0),
    ("9:21", 9.0 / 21.0),
];

pub(super) fn is_stability_v1_base(base: &str) -> bool {
    if let Ok(url) = Url::parse(base.trim()) {
        let segments: Vec<&str> = url
            .path_segments()
            .map(|segs| segs.filter(|s| !s.is_empty()).collect())
            .unwrap_or_default();
        let has_v1 = segments.iter().any(|s| s.eq_ignore_ascii_case("v1"));
        let has_v2beta = segments.iter().any(|s| s.eq_ignore_ascii_case("v2beta"));
        return has_v1 && !has_v2beta;
    }
    let lower = base.to_ascii_lowercase();
    lower.contains("/v1") && !lower.contains("/v2beta")
}

pub(super) fn stability_url(base: &str, target_path: &str) -> String {
    let target = target_path.trim_start_matches('/');
    if let Ok(mut url) = Url::parse(base.trim()) {
        let segments: Vec<String> = url
            .path_segments()
            .map(|segs| segs.filter(|s| !s.is_empty()).map(str::to_string).collect())
            .unwrap_or_default();
        let cut_idx = segments
            .iter()
            .position(|s| s.eq_ignore_ascii_case("v1") || s.eq_ignore_ascii_case("v2beta"))
            .unwrap_or(segments.len());
        let prefix = &segments[..cut_idx];
        let new_path = if prefix.is_empty() {
            format!("/{target}")
        } else {
            format!("/{}/{target}", prefix.join("/"))
        };
        url.set_path(&new_path);
        url.set_query(None);
        url.set_fragment(None);
        return url.to_string();
    }
    let trimmed = base.trim_end_matches('/');
    format!("{trimmed}/{target}")
}

pub(super) fn normalize_stability_sd3_model(model: &str) -> String {
    let trimmed = model.trim();
    if trimmed.is_empty() {
        return "sd3.5-large".to_string();
    }
    match trimmed.to_ascii_lowercase().as_str() {
        "sd3-large" | "stable-image-core" | "core" | "stable-image-ultra" | "ultra" => {
            "sd3.5-large".to_string()
        }
        "sd3-large-turbo" => "sd3.5-large-turbo".to_string(),
        "sd3-medium" => "sd3.5-medium".to_string(),
        _ => trimmed.to_string(),
    }
}

pub(super) fn normalize_stability_v1_engine(model: &str) -> String {
    let trimmed = model.trim();
    let lower = trimmed.to_ascii_lowercase();
    let invalid_segment = trimmed == "."
        || trimmed == ".."
        || trimmed.contains("..")
        || trimmed.bytes().any(|b| {
            matches!(b, b'/' | b'\\' | b'?' | b'#' | b'%')
                || b.is_ascii_whitespace()
                || b.is_ascii_control()
        });
    if trimmed.is_empty()
        || lower.starts_with("sd3")
        || lower.starts_with("stable-image")
        || invalid_segment
    {
        "stable-diffusion-xl-1024-v1-0".to_string()
    } else {
        trimmed.to_string()
    }
}

pub(super) fn closest_stability_aspect_ratio(width: u64, height: u64) -> &'static str {
    closest_aspect_ratio(width, height, STABILITY_ASPECT_RATIOS)
}

pub(super) async fn generate_stability_image(
    connection: &Value,
    prompt: &str,
    width: u64,
    height: u64,
    options: &ImageGenerationOptions,
) -> AppResult<(String, String)> {
    let base = connection_base_url(connection, "stability");
    let api_key = connection_api_key(connection);
    let client = pinned_http_client(&base, false, DEFAULT_IMAGE_TIMEOUT_SECS).await?;

    if is_stability_v1_base(&base) {
        let raw_model = connection
            .get("model")
            .and_then(Value::as_str)
            .unwrap_or("");
        let engine = normalize_stability_v1_engine(raw_model);
        let url = stability_url(&base, &format!("v1/generation/{engine}/text-to-image"));

        let mut text_prompts = vec![json!({ "text": prompt, "weight": 1 })];
        if let Some(neg) = options
            .negative_prompt
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            text_prompts.push(json!({ "text": neg, "weight": -1 }));
        }

        let body = json!({
            "text_prompts": text_prompts,
            "cfg_scale": 7,
            "height": height,
            "width": width,
            "samples": 1,
            "steps": 30,
        });

        let response = bearer(client.post(url), api_key)
            .header(ACCEPT, "application/json")
            .json(&body)
            .send()
            .await
            .map_err(|err| {
                AppError::new("image_network_error", sanitize_error(&err.to_string()))
            })?;

        let json = response_json(response, "stability").await?;
        let base64 = json
            .get("artifacts")
            .and_then(Value::as_array)
            .and_then(|artifacts| {
                artifacts.iter().find_map(|artifact| {
                    artifact
                        .get("base64")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                })
            })
            .ok_or_else(|| {
                AppError::new("image_response_error", "Stability returned no image data")
            })?;

        return validated_base64_image(base64, "image/png");
    }

    let model = connection_model(connection, "stable-image-core");
    let lower_model = model.to_ascii_lowercase();
    let has_ref = !options.reference_images.is_empty();

    let (target_path, sd3_model, is_sd3) =
        if !has_ref && matches!(lower_model.as_str(), "stable-image-ultra" | "ultra") {
            ("v2beta/stable-image/generate/ultra", None, false)
        } else if !has_ref && matches!(lower_model.as_str(), "stable-image-core" | "core") {
            ("v2beta/stable-image/generate/core", None, false)
        } else {
            (
                "v2beta/stable-image/generate/sd3",
                Some(normalize_stability_sd3_model(&model)),
                true,
            )
        };

    let url = stability_url(&base, target_path);
    let mut form = multipart::Form::new()
        .text("prompt", prompt.to_string())
        .text("output_format", "png");
    if !has_ref {
        form = form.text(
            "aspect_ratio",
            closest_stability_aspect_ratio(width, height).to_string(),
        );
    }

    if let Some(neg) = options
        .negative_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        form = form.text("negative_prompt", neg.to_string());
    }

    if let Some(sd3) = sd3_model {
        form = form.text("model", sd3);
    }

    if let Some(first_ref) = options.reference_images.first() {
        let (bytes, mime) = decode_reference_image(first_ref)?;
        let ext = image_extension_from_mime_type(&mime);
        let part = multipart::Part::bytes(bytes)
            .file_name(format!("reference.{ext}"))
            .mime_str(&mime)
            .map_err(|err| AppError::invalid_input(sanitize_error(&err.to_string())))?;
        form = form
            .part("image", part)
            .text("strength", "0.5")
            .text("mode", "image-to-image");
    } else if is_sd3 {
        form = form.text("mode", "text-to-image");
    }

    let response = bearer(client.post(url), api_key)
        .header(ACCEPT, "image/*")
        .multipart(form)
        .send()
        .await
        .map_err(|err| AppError::new("image_network_error", sanitize_error(&err.to_string())))?;

    image_response_base64(response, "stability").await
}
