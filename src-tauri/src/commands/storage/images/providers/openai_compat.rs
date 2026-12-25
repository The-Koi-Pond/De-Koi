use reqwest::{multipart, Url};
use serde_json::{json, Map, Value};

use marinara_core::{AppError, AppResult};

use super::core::{
    bearer, closest_aspect_ratio, connection_api_key, connection_base_url, connection_model,
    decode_reference_image, image_data_url, image_extension_from_mime_type, parse_image_json,
    pinned_http_client, response_json, sanitize_error, ImageGenerationOptions,
    DEFAULT_IMAGE_TIMEOUT_SECS,
};

const XAI_ASPECT_RATIOS: &[(&str, f64)] = &[
    ("1:1", 1.0),
    ("16:9", 16.0 / 9.0),
    ("9:16", 9.0 / 16.0),
    ("4:3", 4.0 / 3.0),
    ("3:4", 3.0 / 4.0),
    ("3:2", 3.0 / 2.0),
    ("2:3", 2.0 / 3.0),
    ("2:1", 2.0),
    ("1:2", 0.5),
    ("19.5:9", 19.5 / 9.0),
    ("9:19.5", 9.0 / 19.5),
    ("20:9", 20.0 / 9.0),
    ("9:20", 9.0 / 20.0),
];

const CHAT_ASPECT_RATIOS: &[(&str, f64)] = &[
    ("21:9", 21.0 / 9.0),
    ("16:9", 16.0 / 9.0),
    ("3:2", 3.0 / 2.0),
    ("5:4", 5.0 / 4.0),
    ("4:3", 4.0 / 3.0),
    ("1:1", 1.0),
    ("3:4", 3.0 / 4.0),
    ("4:5", 4.0 / 5.0),
    ("2:3", 2.0 / 3.0),
    ("9:16", 9.0 / 16.0),
];

pub(crate) fn is_openai_gpt_image_model(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "gpt-image-1" | "gpt-image-1.5" | "gpt-image-2"
    ) || lower.starts_with("gpt-image-1-")
        || lower.starts_with("gpt-image-1.5-")
        || lower.starts_with("gpt-image-2-")
}

pub(super) fn is_openai_gpt_image_2_model(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    lower == "gpt-image-2" || lower.starts_with("gpt-image-2-")
}

pub(super) fn supports_openai_transparent_background(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    matches!(lower.as_str(), "gpt-image-1" | "gpt-image-1.5")
        || lower.starts_with("gpt-image-1-")
        || lower.starts_with("gpt-image-1.5-")
}

pub(super) fn openai_text_prompt(prompt: &str, negative_prompt: Option<&str>) -> String {
    let p = prompt.trim();
    match negative_prompt.map(str::trim).filter(|s| !s.is_empty()) {
        Some(neg) => format!("{p}\n\nDo not include: {neg}."),
        None => p.to_string(),
    }
}

pub(super) fn openai_image_size(model: &str, width: u64, height: u64) -> String {
    let lower = model.trim().to_ascii_lowercase();
    if lower.starts_with("dall-e-2") {
        if width == height && matches!(width, 256 | 512 | 1024) {
            return format!("{width}x{height}");
        }
        return "1024x1024".to_string();
    }
    if lower.starts_with("dall-e-3") {
        let ratio = width as f64 / height.max(1) as f64;
        return if ratio > 1.12 {
            "1792x1024"
        } else if ratio < 0.88 {
            "1024x1792"
        } else {
            "1024x1024"
        }
        .to_string();
    }
    if is_openai_gpt_image_2_model(&lower) {
        return gpt_image_2_canvas_size(width, height);
    }
    if is_openai_gpt_image_model(&lower) {
        let ratio = width as f64 / height.max(1) as f64;
        return if ratio > 1.12 {
            "1536x1024"
        } else if ratio < 0.88 {
            "1024x1536"
        } else {
            "1024x1024"
        }
        .to_string();
    }
    format!("{width}x{height}")
}

fn gpt_image_2_canvas_size(width: u64, height: u64) -> String {
    const MIN_PIXELS: f64 = (1024 * 1024) as f64;
    const MAX_PIXELS_U64: u64 = 3840 * 2160;
    const MAX_PIXELS: f64 = MAX_PIXELS_U64 as f64;

    let mut wf = width.max(1) as f64;
    let mut hf = height.max(1) as f64;
    let ratio = wf / hf;
    if ratio > 3.0 {
        wf = hf * 3.0;
    } else if ratio < 1.0 / 3.0 {
        hf = wf * 3.0;
    }

    let pixels = wf * hf;
    if pixels < MIN_PIXELS {
        let scale = (MIN_PIXELS / pixels).sqrt();
        wf *= scale;
        hf *= scale;
    } else if pixels > MAX_PIXELS {
        let scale = (MAX_PIXELS / pixels).sqrt();
        wf *= scale;
        hf *= scale;
    }

    let round_up_16 = |v: f64| -> u64 { ((v.ceil() as u64).max(1)).div_ceil(16) * 16 };
    let round_down_16 = |v: f64| -> u64 { ((v.floor() as u64) / 16 * 16).max(16) };

    let mut w = round_up_16(wf);
    let mut h = round_up_16(hf);

    if w > h.saturating_mul(3) {
        w = round_down_16((h.saturating_mul(3)) as f64);
    } else if h > w.saturating_mul(3) {
        h = round_down_16((w.saturating_mul(3)) as f64);
    }

    if w.saturating_mul(h) > MAX_PIXELS_U64 {
        let scale = (MAX_PIXELS / (w as f64 * h as f64)).sqrt();
        w = round_down_16(w as f64 * scale);
        h = round_down_16(h as f64 * scale);
        if w > h.saturating_mul(3) {
            w = round_down_16((h.saturating_mul(3)) as f64);
        } else if h > w.saturating_mul(3) {
            h = round_down_16((w.saturating_mul(3)) as f64);
        }
    }

    format!("{w}x{h}")
}

pub(super) fn openai_images_url(base: &str, endpoint: &str) -> String {
    if let Ok(mut url) = Url::parse(base.trim()) {
        let path = url.path().trim_end_matches('/').to_string();
        let new_path = if path.ends_with("/images/generations")
            || path.ends_with("/images/edits")
            || path.ends_with("/images/variations")
        {
            let prefix = path.rfind("/images/").map(|idx| &path[..idx]).unwrap_or("");
            format!("{prefix}/images/{endpoint}")
        } else if path.is_empty() || path == "/" {
            format!("/v1/images/{endpoint}")
        } else if let Some(prefix) = path.strip_suffix("/api/v1") {
            format!("{prefix}/v1/images/{endpoint}")
        } else if let Some(prefix) = path.strip_suffix("/api") {
            format!("{prefix}/v1/images/{endpoint}")
        } else {
            format!("{path}/images/{endpoint}")
        };
        url.set_path(&new_path);
        url.set_query(None);
        url.set_fragment(None);
        return url.to_string();
    }
    format!("{}/images/{endpoint}", base.trim_end_matches('/'))
}

pub(super) async fn generate_openai_image(
    connection: &Value,
    source: &str,
    prompt: &str,
    width: u64,
    height: u64,
    options: &ImageGenerationOptions,
) -> AppResult<(String, String)> {
    let base = connection_base_url(connection, source);
    let model = connection_model(connection, "gpt-image-1");
    let api_key = connection_api_key(connection);
    let full_prompt = openai_text_prompt(prompt, options.negative_prompt.as_deref());
    let size = openai_image_size(&model, width, height);
    let uses_gpt_image_api = is_openai_gpt_image_model(&model);
    let client = pinned_http_client(&base, false, DEFAULT_IMAGE_TIMEOUT_SECS).await?;

    let response = if uses_gpt_image_api && !options.reference_images.is_empty() {
        let mut form = multipart::Form::new()
            .text("prompt", full_prompt)
            .text("n", "1")
            .text("size", size)
            .text("output_format", "png");
        if options.transparent_background && supports_openai_transparent_background(&model) {
            form = form.text("background", "transparent");
        }
        if !model.trim().is_empty() {
            form = form.text("model", model.clone());
        }
        for (idx, reference) in options.reference_images.iter().take(16).enumerate() {
            let (bytes, mime) = decode_reference_image(reference)?;
            let ext = image_extension_from_mime_type(&mime);
            let part = multipart::Part::bytes(bytes)
                .file_name(format!("reference-{}.{ext}", idx + 1))
                .mime_str(&mime)
                .map_err(|err| AppError::invalid_input(sanitize_error(&err.to_string())))?;
            form = form.part("image[]", part);
        }
        bearer(client.post(openai_images_url(&base, "edits")), api_key)
            .multipart(form)
            .send()
            .await
            .map_err(|err| AppError::new("image_network_error", sanitize_error(&err.to_string())))?
    } else {
        let mut body = Map::new();
        body.insert("model".to_string(), Value::String(model.clone()));
        body.insert("prompt".to_string(), Value::String(full_prompt));
        body.insert("n".to_string(), json!(1));
        body.insert("size".to_string(), Value::String(size));
        if uses_gpt_image_api {
            body.insert(
                "output_format".to_string(),
                Value::String("png".to_string()),
            );
            if options.transparent_background && supports_openai_transparent_background(&model) {
                body.insert(
                    "background".to_string(),
                    Value::String("transparent".to_string()),
                );
            }
        } else {
            body.insert(
                "response_format".to_string(),
                Value::String("b64_json".to_string()),
            );
        }
        bearer(
            client.post(openai_images_url(&base, "generations")),
            api_key,
        )
        .json(&Value::Object(body))
        .send()
        .await
        .map_err(|err| AppError::new("image_network_error", sanitize_error(&err.to_string())))?
    };

    let json = response_json(response, source).await?;
    parse_image_json(&client, &json, false)
        .await?
        .ok_or_else(|| {
            AppError::new(
                "image_response_error",
                format!("{source} returned no image data"),
            )
        })
}

pub(super) fn xai_images_url(base: &str) -> String {
    let trimmed = base.trim_end_matches('/');
    if trimmed.ends_with("/images/generations") {
        trimmed.to_string()
    } else if trimmed.ends_with("/v1") {
        format!("{trimmed}/images/generations")
    } else {
        format!("{trimmed}/v1/images/generations")
    }
}

pub(super) fn closest_xai_aspect_ratio(width: u64, height: u64) -> &'static str {
    closest_aspect_ratio(width, height, XAI_ASPECT_RATIOS)
}

pub(super) async fn generate_xai_image(
    connection: &Value,
    prompt: &str,
    width: u64,
    height: u64,
    _options: &ImageGenerationOptions,
) -> AppResult<(String, String)> {
    let base = connection_base_url(connection, "xai");
    let model = connection_model(connection, "grok-2-image");
    let api_key = connection_api_key(connection);
    let client = pinned_http_client(&base, false, DEFAULT_IMAGE_TIMEOUT_SECS).await?;

    let body = json!({
        "model": model,
        "prompt": prompt,
        "n": 1,
        "aspect_ratio": closest_xai_aspect_ratio(width, height),
        "response_format": "b64_json",
    });

    let response = bearer(client.post(xai_images_url(&base)), api_key)
        .json(&body)
        .send()
        .await
        .map_err(|err| AppError::new("image_network_error", sanitize_error(&err.to_string())))?;

    let json = response_json(response, "xAI").await?;
    parse_image_json(&client, &json, false)
        .await?
        .ok_or_else(|| AppError::new("image_response_error", "xAI returned no image data"))
}

pub(super) fn nanogpt_images_url(base: &str) -> String {
    let trimmed = base.trim_end_matches('/');
    if trimmed.ends_with("/images/generations") {
        trimmed.to_string()
    } else if let Some(prefix) = trimmed.strip_suffix("/api/v1") {
        format!("{prefix}/v1/images/generations")
    } else if trimmed.ends_with("/v1") {
        format!("{trimmed}/images/generations")
    } else if let Some(prefix) = trimmed.strip_suffix("/api") {
        format!("{prefix}/v1/images/generations")
    } else {
        format!("{trimmed}/images/generations")
    }
}

pub(super) async fn generate_nanogpt_image(
    connection: &Value,
    prompt: &str,
    width: u64,
    height: u64,
    options: &ImageGenerationOptions,
) -> AppResult<(String, String)> {
    let base = connection_base_url(connection, "nanogpt");
    let model = connection_model(connection, "gpt-image-1");
    let api_key = connection_api_key(connection);
    let client = pinned_http_client(&base, false, DEFAULT_IMAGE_TIMEOUT_SECS).await?;

    let size = if is_openai_gpt_image_model(&model) {
        openai_image_size(&model, width, height)
    } else {
        format!("{width}x{height}")
    };

    let mut body = Map::new();
    body.insert("prompt".to_string(), Value::String(prompt.to_string()));
    body.insert("model".to_string(), Value::String(model.clone()));
    body.insert("n".to_string(), json!(1));
    body.insert("size".to_string(), Value::String(size));
    body.insert(
        "response_format".to_string(),
        Value::String("b64_json".to_string()),
    );
    if let Some(neg) = options
        .negative_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        body.insert(
            "negative_prompt".to_string(),
            Value::String(neg.to_string()),
        );
    }
    if model.to_ascii_lowercase().contains("flux-kontext") {
        body.insert("kontext_max_mode".to_string(), Value::Bool(true));
    }
    if options.reference_images.len() == 1 {
        body.insert(
            "imageDataUrl".to_string(),
            Value::String(image_data_url(&options.reference_images[0])),
        );
    } else if options.reference_images.len() >= 2 {
        let urls: Vec<Value> = options
            .reference_images
            .iter()
            .map(|r| Value::String(image_data_url(r)))
            .collect();
        body.insert("imageDataUrls".to_string(), Value::Array(urls));
    }

    let response = bearer(client.post(nanogpt_images_url(&base)), api_key)
        .json(&Value::Object(body))
        .send()
        .await
        .map_err(|err| AppError::new("image_network_error", sanitize_error(&err.to_string())))?;

    let json = response_json(response, "NanoGPT").await?;
    parse_image_json(&client, &json, false)
        .await?
        .ok_or_else(|| AppError::new("image_response_error", "NanoGPT returned no image data"))
}

pub(super) async fn generate_together_image(
    connection: &Value,
    prompt: &str,
    width: u64,
    height: u64,
    options: &ImageGenerationOptions,
) -> AppResult<(String, String)> {
    let base = connection_base_url(connection, "togetherai");
    let model = connection_model(connection, "black-forest-labs/FLUX.1-schnell-Free");
    let api_key = connection_api_key(connection);
    let client = pinned_http_client(&base, false, DEFAULT_IMAGE_TIMEOUT_SECS).await?;

    let mut body = Map::new();
    body.insert("prompt".to_string(), Value::String(prompt.to_string()));
    body.insert("model".to_string(), Value::String(model));
    body.insert("n".to_string(), json!(1));
    body.insert("width".to_string(), json!(width));
    body.insert("height".to_string(), json!(height));
    body.insert(
        "response_format".to_string(),
        Value::String("b64_json".to_string()),
    );
    if let Some(neg) = options
        .negative_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        body.insert(
            "negative_prompt".to_string(),
            Value::String(neg.to_string()),
        );
    }

    let response = bearer(client.post(format!("{base}/images/generations")), api_key)
        .json(&Value::Object(body))
        .send()
        .await
        .map_err(|err| AppError::new("image_network_error", sanitize_error(&err.to_string())))?;

    let json = response_json(response, "Together AI").await?;
    parse_image_json(&client, &json, false)
        .await?
        .ok_or_else(|| AppError::new("image_response_error", "Together AI returned no image data"))
}

pub(super) fn chat_completions_url(base: &str) -> String {
    if let Ok(mut url) = Url::parse(base.trim()) {
        let path = url.path().trim_end_matches('/').to_string();
        if !path.ends_with("/chat/completions") {
            url.set_path(&format!("{path}/chat/completions"));
        }
        url.set_query(None);
        url.set_fragment(None);
        return url.to_string();
    }
    let trimmed = base.trim_end_matches('/');
    if trimmed.ends_with("/chat/completions") {
        trimmed.to_string()
    } else {
        format!("{trimmed}/chat/completions")
    }
}

pub(super) async fn generate_chat_image(
    connection: &Value,
    source: &str,
    prompt: &str,
    width: u64,
    height: u64,
    options: &ImageGenerationOptions,
) -> AppResult<(String, String)> {
    let base = connection_base_url(connection, source);
    let model = connection_model(connection, "google/gemini-2.5-flash-image");
    let api_key = connection_api_key(connection);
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

    let content = if options.reference_images.is_empty() {
        Value::String(full_prompt)
    } else {
        let mut parts: Vec<Value> = options
            .reference_images
            .iter()
            .map(|img| {
                json!({
                    "type": "image_url",
                    "image_url": { "url": image_data_url(img) }
                })
            })
            .collect();
        parts.push(json!({ "type": "text", "text": full_prompt }));
        Value::Array(parts)
    };

    let lower_model = model.to_ascii_lowercase();
    let modalities = if lower_model.starts_with("black-forest-labs/")
        || lower_model.starts_with("sourceful/")
        || lower_model.starts_with("recraft/")
    {
        json!(["image"])
    } else {
        json!(["image", "text"])
    };

    let aspect_ratio = closest_aspect_ratio(width, height, CHAT_ASPECT_RATIOS);
    let body = json!({
        "model": model,
        "messages": [{ "role": "user", "content": content }],
        "modalities": modalities,
        "stream": false,
        "image_config": { "aspect_ratio": aspect_ratio },
    });

    let response = bearer(client.post(chat_completions_url(&base)), api_key)
        .json(&body)
        .send()
        .await
        .map_err(|err| AppError::new("image_network_error", sanitize_error(&err.to_string())))?;

    let json = response_json(response, source).await?;
    parse_image_json(&client, &json, false)
        .await?
        .ok_or_else(|| {
            AppError::new(
                "image_response_error",
                format!("{source} returned no image data"),
            )
        })
}
