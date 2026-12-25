use std::time::Duration;

use reqwest::Url;
use serde_json::{json, Map, Value};

use marinara_core::{AppError, AppResult};

use super::super::{now_millis, percent_encode_component};
use super::core::{
    bearer, configured_model, connection_api_key, connection_base_url, fetch_image_url,
    http_client, image_generation_profile, merge_prompt, pinned_http_client, reference_base64,
    resolve_seed, response_json, sanitize_error, strip_data_url, validate_url_path_segment,
    validated_base64_image, ImageGenerationOptions, DEFAULT_IMAGE_TIMEOUT_SECS,
};

#[derive(Clone, Debug)]
struct Automatic1111Defaults {
    prompt_prefix: String,
    negative_prompt_prefix: String,
    steps: u64,
    cfg_scale: f64,
    sampler: String,
    scheduler: String,
    restore_faces: bool,
    denoising_strength: f64,
    clip_skip: Option<u64>,
}

impl Default for Automatic1111Defaults {
    fn default() -> Self {
        Self {
            prompt_prefix: String::new(),
            negative_prompt_prefix: String::new(),
            steps: 20,
            cfg_scale: 7.0,
            sampler: "Euler a".to_string(),
            scheduler: String::new(),
            restore_faces: false,
            denoising_strength: 0.55,
            clip_skip: None,
        }
    }
}

fn automatic1111_defaults(connection: &Value) -> Automatic1111Defaults {
    let mut defaults = Automatic1111Defaults::default();
    let Some(cfg) = image_generation_profile(connection, "automatic1111")
        .and_then(|profile| profile.get("automatic1111").cloned())
    else {
        return defaults;
    };

    if let Some(s) = cfg.get("promptPrefix").and_then(Value::as_str) {
        defaults.prompt_prefix = s.trim().to_string();
    }
    if let Some(s) = cfg.get("negativePromptPrefix").and_then(Value::as_str) {
        defaults.negative_prompt_prefix = s.trim().to_string();
    }
    if let Some(v) = cfg.get("steps").and_then(Value::as_u64) {
        if (1..=150).contains(&v) {
            defaults.steps = v;
        }
    }
    if let Some(v) = cfg.get("cfgScale").and_then(Value::as_f64) {
        if (0.0..=30.0).contains(&v) {
            defaults.cfg_scale = v;
        }
    }
    if let Some(s) = cfg
        .get("sampler")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        defaults.sampler = s.to_string();
    }
    if let Some(s) = cfg.get("scheduler").and_then(Value::as_str) {
        defaults.scheduler = s.trim().to_string();
    }
    if let Some(b) = cfg.get("restoreFaces").and_then(Value::as_bool) {
        defaults.restore_faces = b;
    }
    if let Some(v) = cfg.get("denoisingStrength").and_then(Value::as_f64) {
        if (0.0..=1.0).contains(&v) {
            defaults.denoising_strength = v;
        }
    }
    if let Some(v) = cfg.get("clipSkip").and_then(Value::as_u64) {
        defaults.clip_skip = Some(v);
    }

    defaults
}

pub(crate) fn automatic1111_sdapi_url(base: &str, endpoint: &str) -> String {
    let ep = endpoint.trim().trim_start_matches('/');
    if let Ok(mut url) = Url::parse(base.trim()) {
        let segments: Vec<String> = url
            .path_segments()
            .map(|segs| segs.filter(|s| !s.is_empty()).map(str::to_string).collect())
            .unwrap_or_default();
        let cut_idx = (0..segments.len())
            .find(|&i| {
                segments[i].eq_ignore_ascii_case("sdapi")
                    && segments
                        .get(i + 1)
                        .is_some_and(|next| next.eq_ignore_ascii_case("v1"))
            })
            .unwrap_or(segments.len());
        let prefix = &segments[..cut_idx];
        let new_path = if prefix.is_empty() {
            format!("/sdapi/v1/{ep}")
        } else {
            format!("/{}/sdapi/v1/{ep}", prefix.join("/"))
        };
        url.set_path(&new_path);
        url.set_query(None);
        url.set_fragment(None);
        return url.to_string();
    }

    let trimmed = base.trim();
    let prefix = trimmed
        .split("/sdapi/v1")
        .next()
        .unwrap_or(trimmed)
        .trim_end_matches('/');
    format!("{prefix}/sdapi/v1/{ep}")
}

pub(super) async fn generate_automatic1111_image(
    connection: &Value,
    prompt: &str,
    width: u64,
    height: u64,
    options: &ImageGenerationOptions,
) -> AppResult<(String, String)> {
    let base = connection_base_url(connection, "automatic1111");
    let api_key = connection_api_key(connection);
    let defaults = automatic1111_defaults(connection);
    let client = pinned_http_client(&base, true, DEFAULT_IMAGE_TIMEOUT_SECS).await?;

    let final_prompt = if options.apply_prompt_defaults {
        merge_prompt(&defaults.prompt_prefix, prompt)
    } else {
        prompt.trim().to_string()
    };
    let raw_negative = options.negative_prompt.as_deref().unwrap_or("");
    let final_negative = if options.apply_prompt_defaults {
        merge_prompt(&defaults.negative_prompt_prefix, raw_negative)
    } else {
        raw_negative.trim().to_string()
    };
    let seed = resolve_seed(connection);
    let use_img2img = !options.reference_images.is_empty();

    let mut body = Map::new();
    body.insert("prompt".to_string(), Value::String(final_prompt));
    body.insert("negative_prompt".to_string(), Value::String(final_negative));
    body.insert("width".to_string(), json!(width));
    body.insert("height".to_string(), json!(height));
    body.insert("steps".to_string(), json!(defaults.steps));
    body.insert("cfg_scale".to_string(), json!(defaults.cfg_scale));
    body.insert("sampler_name".to_string(), Value::String(defaults.sampler));
    body.insert("restore_faces".to_string(), json!(defaults.restore_faces));
    body.insert("seed".to_string(), json!(seed));
    body.insert("batch_size".to_string(), json!(1));
    body.insert("n_iter".to_string(), json!(1));

    if use_img2img {
        let init_b64 = reference_base64(&options.reference_images[0])?;
        body.insert("init_images".to_string(), json!([init_b64]));
        body.insert(
            "denoising_strength".to_string(),
            json!(defaults.denoising_strength),
        );
    }

    if !defaults.scheduler.is_empty() {
        body.insert("scheduler".to_string(), Value::String(defaults.scheduler));
    }

    let mut override_settings = Map::new();
    if let Some(clip_skip) = defaults.clip_skip {
        override_settings.insert("CLIP_stop_at_last_layers".to_string(), json!(clip_skip));
    }
    if let Some(model) = configured_model(connection) {
        body.insert(
            "sd_model_checkpoint".to_string(),
            Value::String(model.clone()),
        );
        override_settings.insert("sd_model_checkpoint".to_string(), Value::String(model));
    }
    if !override_settings.is_empty() {
        body.insert(
            "override_settings".to_string(),
            Value::Object(override_settings),
        );
    }

    let endpoint = if use_img2img { "img2img" } else { "txt2img" };
    let url = automatic1111_sdapi_url(&base, endpoint);

    let response = bearer(client.post(url), api_key)
        .json(&Value::Object(body))
        .send()
        .await
        .map_err(|err| AppError::new("image_network_error", sanitize_error(&err.to_string())))?;

    let json = response_json(response, "AUTOMATIC1111").await?;
    let raw_image = json
        .get("images")
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::new("image_response_error", "AUTOMATIC1111 returned no image"))?;

    let (declared_mime, payload) = strip_data_url(raw_image);
    validated_base64_image(payload, declared_mime.unwrap_or("image/png"))
}

pub(super) async fn generate_horde_image(
    connection: &Value,
    prompt: &str,
    width: u64,
    height: u64,
    options: &ImageGenerationOptions,
) -> AppResult<(String, String)> {
    let base = connection_base_url(connection, "horde");
    let raw_key = connection_api_key(connection).trim();
    let api_key = if raw_key.is_empty() {
        "0000000000"
    } else {
        raw_key
    };
    let client = pinned_http_client(&base, false, 240).await?;

    let full_prompt = match options
        .negative_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(neg) => format!("{prompt} ### {neg}"),
        None => prompt.to_string(),
    };

    let mut body = Map::new();
    body.insert("prompt".to_string(), Value::String(full_prompt));
    body.insert(
        "params".to_string(),
        json!({
            "width": width,
            "height": height,
            "n": 1,
        }),
    );
    body.insert("nsfw".to_string(), Value::Bool(true));
    body.insert("trusted_workers".to_string(), Value::Bool(false));
    body.insert("slow_workers".to_string(), Value::Bool(true));
    if let Some(model) = configured_model(connection) {
        body.insert("models".to_string(), json!([model]));
    }

    let submit_res = client
        .post(format!("{base}/generate/async"))
        .header("apikey", api_key)
        .json(&Value::Object(body))
        .send()
        .await
        .map_err(|err| AppError::new("image_network_error", sanitize_error(&err.to_string())))?;
    let submit_json = response_json(submit_res, "Stable Horde").await?;
    let job_id = submit_json
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            AppError::new(
                "image_response_error",
                "Stable Horde did not return a job id",
            )
        })
        .and_then(|id| validate_url_path_segment(id, "Stable Horde job id"))?
        .to_string();

    for _ in 0..120 {
        tokio::time::sleep(Duration::from_secs(2)).await;
        let status_res = client
            .get(format!("{base}/generate/status/{job_id}"))
            .header("apikey", api_key)
            .send()
            .await
            .map_err(|err| {
                AppError::new("image_network_error", sanitize_error(&err.to_string()))
            })?;
        let status_json = response_json(status_res, "Stable Horde").await?;

        if let Some(img) = status_json
            .pointer("/generations/0/img")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let lower = img.to_ascii_lowercase();
            if lower.starts_with("http://") || lower.starts_with("https://") {
                return fetch_image_url(&client, img, false).await;
            }
            let (declared_mime, payload) = strip_data_url(img);
            return validated_base64_image(payload, declared_mime.unwrap_or("image/png"));
        }

        if status_json.get("done").and_then(Value::as_bool) == Some(true) {
            break;
        }
    }

    Err(AppError::new(
        "image_timeout",
        "Stable Horde did not finish image generation before the timeout",
    ))
}

pub(super) fn pollinations_image_url(
    connection: &Value,
    prompt: &str,
    width: u64,
    height: u64,
    negative_prompt: Option<&str>,
    seed: u64,
) -> String {
    let base = connection_base_url(connection, "pollinations");
    let mut url = format!(
        "{base}/prompt/{}?width={width}&height={height}&nologo=true&seed={seed}",
        percent_encode_component(prompt)
    );
    if let Some(neg) = negative_prompt.map(str::trim).filter(|s| !s.is_empty()) {
        url.push_str("&negative=");
        url.push_str(&percent_encode_component(neg));
    }
    url
}

pub(super) async fn generate_pollinations_image(
    connection: &Value,
    prompt: &str,
    width: u64,
    height: u64,
    options: &ImageGenerationOptions,
) -> AppResult<(String, String)> {
    let seed = (now_millis() as u64) % 1_000_000_000;
    let url = pollinations_image_url(
        connection,
        prompt,
        width,
        height,
        options.negative_prompt.as_deref(),
        seed,
    );
    let client = http_client(120)?;
    fetch_image_url(&client, &url, false).await
}
