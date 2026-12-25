use base64::{engine::general_purpose, Engine as _};
use serde_json::{json, Value};

use marinara_core::{AppError, AppResult};

use super::core::{
    closest_aspect_ratio, connection_api_key, connection_base_url, connection_model,
    decode_reference_image, pinned_http_client, response_json, sanitize_error,
    validate_url_path_segment, validated_base64_image, ImageGenerationOptions,
    DEFAULT_IMAGE_TIMEOUT_SECS,
};

const GOOGLE_MAX_REFERENCE_IMAGES: usize = 16;

const IMAGEN_ASPECT_RATIOS: &[(&str, f64)] = &[
    ("1:1", 1.0),
    ("16:9", 16.0 / 9.0),
    ("9:16", 9.0 / 16.0),
    ("4:3", 4.0 / 3.0),
    ("3:4", 3.0 / 4.0),
];

const GEMINI_3_ASPECT_RATIOS: &[(&str, f64)] = &[
    ("21:9", 21.0 / 9.0),
    ("16:9", 16.0 / 9.0),
    ("3:2", 3.0 / 2.0),
    ("4:3", 4.0 / 3.0),
    ("5:4", 5.0 / 4.0),
    ("1:1", 1.0),
    ("4:5", 4.0 / 5.0),
    ("3:4", 3.0 / 4.0),
    ("2:3", 2.0 / 3.0),
    ("9:16", 9.0 / 16.0),
];

pub(super) fn normalize_google_model(raw: &str) -> String {
    let trimmed = raw.trim();
    let without_models = trimmed.strip_prefix("models/").unwrap_or(trimmed);
    let without_google = without_models
        .strip_prefix("google/")
        .unwrap_or(without_models);
    if without_google.is_empty() {
        "gemini-2.5-flash-image".to_string()
    } else {
        without_google.to_string()
    }
}

pub(super) async fn generate_google_image(
    connection: &Value,
    prompt: &str,
    width: u64,
    height: u64,
    options: &ImageGenerationOptions,
) -> AppResult<(String, String)> {
    let base = connection_base_url(connection, "google_image");
    let raw_model = connection_model(connection, "gemini-2.5-flash-image");
    let model = normalize_google_model(&raw_model);
    let model = validate_url_path_segment(&model, "Google model")?.to_string();
    let api_key = connection_api_key(connection).trim();
    let client = pinned_http_client(&base, false, DEFAULT_IMAGE_TIMEOUT_SECS).await?;

    let full_prompt = match options
        .negative_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(neg) => format!("{prompt}\n\nAvoid in the image: {neg}"),
        None => prompt.to_string(),
    };

    if model.to_ascii_lowercase().contains("imagen") {
        if !options.reference_images.is_empty() {
            eprintln!(
                "Google Imagen ignores {} reference image(s).",
                options.reference_images.len()
            );
        }
        let aspect_ratio = closest_aspect_ratio(width, height, IMAGEN_ASPECT_RATIOS);
        let body = json!({
            "instances": [{ "prompt": full_prompt }],
            "parameters": {
                "sampleCount": 1,
                "aspectRatio": aspect_ratio,
            }
        });

        let mut req = client.post(format!("{base}/models/{model}:predict"));
        if !api_key.is_empty() {
            req = req.header("x-goog-api-key", api_key);
        }
        let response = req.json(&body).send().await.map_err(|err| {
            AppError::new("image_network_error", sanitize_error(&err.to_string()))
        })?;
        let json = response_json(response, "google_image").await?;
        return parse_google_predict_image(&json)?.ok_or_else(|| {
            AppError::new(
                "image_response_error",
                "Google Imagen returned no image data",
            )
        });
    }

    let capped_refs = &options.reference_images[..options
        .reference_images
        .len()
        .min(GOOGLE_MAX_REFERENCE_IMAGES)];
    let mut parts = Vec::with_capacity(capped_refs.len() + 1);
    for reference in capped_refs {
        let (bytes, mime) = decode_reference_image(reference)?;
        parts.push(json!({
            "inlineData": {
                "mimeType": mime,
                "data": general_purpose::STANDARD.encode(bytes),
            }
        }));
    }
    parts.push(json!({ "text": full_prompt }));

    let mut generation_config = json!({
        "responseModalities": ["TEXT", "IMAGE"],
    });
    if model.to_ascii_lowercase().contains("gemini-3") {
        let aspect_ratio = closest_aspect_ratio(width, height, GEMINI_3_ASPECT_RATIOS);
        generation_config["imageConfig"] = json!({
            "aspectRatio": aspect_ratio,
            "imageSize": "1K",
        });
    }

    let body = json!({
        "contents": [{ "role": "user", "parts": parts }],
        "generationConfig": generation_config,
    });

    let mut req = client.post(format!("{base}/models/{model}:generateContent"));
    if !api_key.is_empty() {
        req = req.header("x-goog-api-key", api_key);
    }
    let response =
        req.json(&body).send().await.map_err(|err| {
            AppError::new("image_network_error", sanitize_error(&err.to_string()))
        })?;
    let json = response_json(response, "google_image").await?;

    if let Some(image) = parse_google_generate_content_image(&json)? {
        return Ok(image);
    }

    let reason = json
        .pointer("/candidates/0/finishReason")
        .and_then(Value::as_str)
        .or_else(|| {
            json.pointer("/promptFeedback/blockReason")
                .and_then(Value::as_str)
        })
        .unwrap_or("none");
    let text = json
        .pointer("/candidates/0/content/parts/0/text")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!(" {}", sanitize_error(s)))
        .unwrap_or_default();

    Err(AppError::new(
        "image_response_error",
        format!(
            "Gemini returned no image (finishReason: {reason}). The model may have refused the prompt or replied with text only.{text}"
        ),
    ))
}

pub(super) fn parse_google_predict_image(json: &Value) -> AppResult<Option<(String, String)>> {
    let Some(data) = json
        .pointer("/predictions/0/bytesBase64Encoded")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Ok(None);
    };
    let mime = json
        .pointer("/predictions/0/mimeType")
        .and_then(Value::as_str)
        .unwrap_or("image/png");
    Ok(Some(validated_base64_image(data, mime)?))
}

pub(super) fn parse_google_generate_content_image(
    json: &Value,
) -> AppResult<Option<(String, String)>> {
    let Some(parts) = json
        .pointer("/candidates/0/content/parts")
        .and_then(Value::as_array)
    else {
        return Ok(None);
    };

    for part in parts {
        let Some(inline) = ["inlineData", "inline_data"]
            .into_iter()
            .find_map(|key| part.get(key).and_then(Value::as_object))
        else {
            continue;
        };
        let Some(data) = inline
            .get("data")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let mime = ["mimeType", "mime_type"]
            .into_iter()
            .find_map(|key| {
                inline
                    .get(key)
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
            })
            .unwrap_or("image/png");
        return Ok(Some(validated_base64_image(data, mime)?));
    }

    Ok(None)
}
