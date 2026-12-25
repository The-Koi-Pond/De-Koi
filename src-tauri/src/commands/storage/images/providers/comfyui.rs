use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;

use base64::{engine::general_purpose, Engine as _};
use reqwest::multipart;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use marinara_core::{AppError, AppResult};

use super::super::percent_encode_component;
use super::core::{
    bearer, configured_model, connection_api_key, connection_base_url, decode_reference_image,
    fetch_image_url, image_data_url, image_extension_from_mime_type, image_generation_profile,
    merge_prompt, pinned_http_client, reference_base64, resolve_seed, response_json,
    sanitize_error, strip_data_url, validate_url_path_segment, validated_base64_image,
    ImageGenerationOptions, COMFYUI_MAX_REFERENCE_IMAGES, COMFYUI_PLACEHOLDER_REFERENCE_BASE64,
};

#[derive(Clone, Debug)]
pub(super) struct ComfyUiDefaults {
    pub(super) prompt_prefix: String,
    pub(super) negative_prompt_prefix: String,
    pub(super) sampler: String,
    pub(super) scheduler: String,
    pub(super) steps: u64,
    pub(super) cfg_scale: f64,
    pub(super) denoising_strength: f64,
    pub(super) clip_skip: Option<u64>,
    pub(super) upload_placeholder_on_missing_reference: bool,
}

impl Default for ComfyUiDefaults {
    fn default() -> Self {
        Self {
            prompt_prefix: String::new(),
            negative_prompt_prefix: String::new(),
            sampler: "euler_ancestral".to_string(),
            scheduler: "normal".to_string(),
            steps: 20,
            cfg_scale: 7.0,
            denoising_strength: 1.0,
            clip_skip: None,
            upload_placeholder_on_missing_reference: false,
        }
    }
}

pub(super) fn comfyui_defaults(connection: &Value) -> ComfyUiDefaults {
    let mut defaults = ComfyUiDefaults::default();
    let Some(cfg) = image_generation_profile(connection, "comfyui")
        .and_then(|profile| profile.get("comfyui").cloned())
    else {
        return defaults;
    };

    if let Some(s) = cfg.get("promptPrefix").and_then(Value::as_str) {
        defaults.prompt_prefix = s.trim().to_string();
    }
    if let Some(s) = cfg.get("negativePromptPrefix").and_then(Value::as_str) {
        defaults.negative_prompt_prefix = s.trim().to_string();
    }
    if let Some(s) = cfg
        .get("sampler")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        defaults.sampler = s.to_string();
    }
    if let Some(s) = cfg
        .get("scheduler")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        defaults.scheduler = s.to_string();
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
    if let Some(v) = cfg.get("denoisingStrength").and_then(Value::as_f64) {
        if (0.0..=1.0).contains(&v) {
            defaults.denoising_strength = v;
        }
    }
    if let Some(v) = cfg.get("clipSkip").and_then(Value::as_u64) {
        if (1..=12).contains(&v) {
            defaults.clip_skip = Some(v);
        }
    }
    if let Some(b) = cfg
        .get("uploadPlaceholderOnMissingReference")
        .and_then(Value::as_bool)
    {
        defaults.upload_placeholder_on_missing_reference = b;
    }

    defaults
}

pub(super) fn default_comfyui_workflow() -> Value {
    json!({
        "3": {
            "class_type": "KSampler",
            "inputs": {
                "seed": "%seed%",
                "steps": "%steps%",
                "cfg": "%cfg%",
                "sampler_name": "%sampler%",
                "scheduler": "%scheduler%",
                "denoise": "%denoise%",
                "model": ["4", 0],
                "positive": ["6", 0],
                "negative": ["7", 0],
                "latent_image": ["5", 0],
            }
        },
        "4": {
            "class_type": "CheckpointLoaderSimple",
            "inputs": {
                "ckpt_name": "%model%",
            }
        },
        "5": {
            "class_type": "EmptyLatentImage",
            "inputs": {
                "width": "%width%",
                "height": "%height%",
                "batch_size": 1,
            }
        },
        "6": {
            "class_type": "CLIPTextEncode",
            "inputs": {
                "text": "%prompt%",
                "clip": ["4", 1],
            }
        },
        "7": {
            "class_type": "CLIPTextEncode",
            "inputs": {
                "text": "%negative_prompt%",
                "clip": ["4", 1],
            }
        },
        "8": {
            "class_type": "VAEDecode",
            "inputs": {
                "samples": ["3", 0],
                "vae": ["4", 2],
            }
        },
        "9": {
            "class_type": "SaveImage",
            "inputs": {
                "filename_prefix": "marinara",
                "images": ["8", 0],
            }
        }
    })
}

fn parse_workflow_from_connection(connection: &Value) -> AppResult<Option<Value>> {
    let Some(raw) = connection.get("comfyuiWorkflow") else {
        return Ok(None);
    };
    match raw {
        Value::Null => Ok(None),
        Value::Object(map) if map.is_empty() => Ok(None),
        Value::Object(_) => Ok(Some(raw.clone())),
        Value::String(text) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                return Ok(None);
            }
            let parsed: Value = serde_json::from_str(trimmed).map_err(|err| {
                AppError::invalid_input(format!(
                    "Invalid ComfyUI workflow JSON: {}",
                    sanitize_error(&err.to_string())
                ))
            })?;
            if parsed.as_object().is_some_and(|map| !map.is_empty()) {
                Ok(Some(parsed))
            } else {
                Ok(None)
            }
        }
        _ => Err(AppError::invalid_input(
            "ComfyUI workflow must be a JSON object or JSON string",
        )),
    }
}

pub(super) fn comfy_reference_name_tokens(workflow: &Value) -> Vec<(usize, String)> {
    let mut found = BTreeSet::new();
    collect_reference_name_tokens(workflow, &mut found);
    found.into_iter().collect()
}

fn collect_reference_name_tokens(value: &Value, found: &mut BTreeSet<(usize, String)>) {
    match value {
        Value::String(s) => scan_reference_name_tokens(s, found),
        Value::Array(items) => {
            for item in items {
                collect_reference_name_tokens(item, found);
            }
        }
        Value::Object(map) => {
            for v in map.values() {
                collect_reference_name_tokens(v, found);
            }
        }
        _ => {}
    }
}

fn scan_reference_name_tokens(text: &str, found: &mut BTreeSet<(usize, String)>) {
    const PREFIX: &str = "%reference_image_name";
    let mut offset = 0;
    while let Some(rel) = text[offset..].find(PREFIX) {
        let start = offset + rel;
        let after = &text[start + PREFIX.len()..];
        if after.starts_with('%') {
            found.insert((0, "%reference_image_name%".to_string()));
            offset = start + PREFIX.len() + 1;
            continue;
        }
        if let Some(rest) = after.strip_prefix('_') {
            if let Some(end_pct) = rest.find('%') {
                let digits = &rest[..end_pct];
                if !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) {
                    if let Ok(index) = digits.parse::<usize>() {
                        if index > 0 {
                            found.insert((index - 1, format!("%reference_image_name_{digits}%")));
                        }
                    }
                }
                offset = start + PREFIX.len() + 1 + end_pct + 1;
                continue;
            }
        }
        offset = start + PREFIX.len();
    }
}

pub(super) fn comfy_replacements(
    connection: &Value,
    prompt: &str,
    width: u64,
    height: u64,
    options: &ImageGenerationOptions,
) -> BTreeMap<String, Value> {
    let defaults = comfyui_defaults(connection);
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

    let mut map = BTreeMap::new();
    map.insert("%prompt%".to_string(), Value::String(final_prompt));
    map.insert(
        "%negative_prompt%".to_string(),
        Value::String(final_negative),
    );
    map.insert("%width%".to_string(), json!(width));
    map.insert("%height%".to_string(), json!(height));
    map.insert("%seed%".to_string(), json!(seed));
    map.insert("%steps%".to_string(), json!(defaults.steps));
    map.insert("%cfg%".to_string(), json!(defaults.cfg_scale));
    map.insert("%cfg_scale%".to_string(), json!(defaults.cfg_scale));
    map.insert("%scale%".to_string(), json!(defaults.cfg_scale));
    map.insert("%sampler%".to_string(), Value::String(defaults.sampler));
    map.insert("%scheduler%".to_string(), Value::String(defaults.scheduler));
    map.insert("%denoise%".to_string(), json!(defaults.denoising_strength));
    map.insert(
        "%denoising_strength%".to_string(),
        json!(defaults.denoising_strength),
    );
    map.insert(
        "%clip_skip%".to_string(),
        json!(defaults.clip_skip.unwrap_or(0)),
    );
    if let Some(model) = configured_model(connection) {
        map.insert("%model%".to_string(), Value::String(model));
    }

    let effective_refs: Vec<String> = if options.reference_images.is_empty()
        && defaults.upload_placeholder_on_missing_reference
    {
        vec![COMFYUI_PLACEHOLDER_REFERENCE_BASE64.to_string()]
    } else {
        options
            .reference_images
            .iter()
            .take(COMFYUI_MAX_REFERENCE_IMAGES)
            .cloned()
            .collect()
    };

    for (idx, reference) in effective_refs.iter().enumerate() {
        let value = reference_base64(reference).unwrap_or_else(|_| image_data_url(reference));
        map.insert(
            format!("%reference_image_{:02}%", idx + 1),
            Value::String(value.clone()),
        );
        if idx == 0 {
            map.insert("%reference_image%".to_string(), Value::String(value));
        }
    }

    map
}

fn replace_placeholders_single_pass(input: &str, replacements: &BTreeMap<String, Value>) -> String {
    let mut output = String::with_capacity(input.len());
    let mut cursor = 0;
    while cursor < input.len() {
        let rest = &input[cursor..];
        if rest.starts_with('%') {
            let mut matched = None;
            // Match longest token first so `%reference_image_01%` wins over shorter prefixes.
            for (token, replacement) in replacements.iter().rev() {
                if rest.starts_with(token.as_str()) {
                    matched = Some((token.len(), replacement));
                    break;
                }
            }
            if let Some((token_len, replacement)) = matched {
                match replacement {
                    Value::String(r) => output.push_str(r),
                    other => output.push_str(&other.to_string()),
                }
                cursor += token_len;
                continue;
            }
        }
        let next_char = rest.chars().next().expect("cursor is within input");
        output.push(next_char);
        cursor += next_char.len_utf8();
    }
    output
}

pub(super) fn replace_workflow_placeholders(
    value: Value,
    replacements: &BTreeMap<String, Value>,
) -> Value {
    match value {
        Value::String(s) => {
            if let Some(exact) = replacements.get(&s) {
                return exact.clone();
            }
            if !s.contains('%') {
                return Value::String(s);
            }
            Value::String(replace_placeholders_single_pass(&s, replacements))
        }
        Value::Array(items) => Value::Array(
            items
                .into_iter()
                .map(|item| replace_workflow_placeholders(item, replacements))
                .collect(),
        ),
        Value::Object(map) => {
            let mut next = Map::with_capacity(map.len());
            for (k, v) in map {
                next.insert(k, replace_workflow_placeholders(v, replacements));
            }
            Value::Object(next)
        }
        other => other,
    }
}

pub(super) async fn generate_comfyui_image(
    connection: &Value,
    prompt: &str,
    width: u64,
    height: u64,
    options: &ImageGenerationOptions,
) -> AppResult<(String, String)> {
    let base = connection_base_url(connection, "comfyui");
    let defaults = comfyui_defaults(connection);
    let workflow =
        parse_workflow_from_connection(connection)?.unwrap_or_else(default_comfyui_workflow);
    let client = pinned_http_client(&base, true, 240).await?;

    let mut replacements = comfy_replacements(connection, prompt, width, height, options);
    let name_tokens = comfy_reference_name_tokens(&workflow);
    if !name_tokens.is_empty() {
        let mut uploaded_slots: BTreeMap<usize, String> = BTreeMap::new();
        for (slot_index, token) in name_tokens {
            let uploaded_name = if let Some(existing) = uploaded_slots.get(&slot_index) {
                Some(existing.clone())
            } else {
                let maybe_ref = options.reference_images.get(slot_index).map(String::as_str);
                let ref_source = match maybe_ref {
                    Some(r) => Some(r),
                    None if defaults.upload_placeholder_on_missing_reference => {
                        Some(COMFYUI_PLACEHOLDER_REFERENCE_BASE64)
                    }
                    None => None,
                };
                if let Some(ref_data) = ref_source {
                    let name = upload_comfyui_reference(&client, &base, ref_data).await?;
                    uploaded_slots.insert(slot_index, name.clone());
                    Some(name)
                } else {
                    None
                }
            };
            if let Some(name) = uploaded_name {
                replacements.insert(token, Value::String(name));
            }
        }
    }

    let prompt_json = replace_workflow_placeholders(workflow, &replacements);
    let submit_res = client
        .post(format!("{base}/prompt"))
        .json(&json!({ "prompt": prompt_json }))
        .send()
        .await
        .map_err(|err| AppError::new("image_network_error", sanitize_error(&err.to_string())))?;
    let submit_json = response_json(submit_res, "ComfyUI").await?;
    let prompt_id = submit_json
        .get("prompt_id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::new("image_response_error", "ComfyUI did not return a prompt_id"))
        .and_then(|id| validate_url_path_segment(id, "ComfyUI prompt_id"))?
        .to_string();

    for _ in 0..120 {
        tokio::time::sleep(Duration::from_secs(1)).await;
        let history_res = client
            .get(format!("{base}/history/{prompt_id}"))
            .send()
            .await
            .map_err(|err| {
                AppError::new("image_network_error", sanitize_error(&err.to_string()))
            })?;
        let history_json = response_json(history_res, "ComfyUI").await?;
        let Some(outputs) = history_json
            .get(&prompt_id)
            .and_then(|entry| entry.get("outputs"))
            .and_then(Value::as_object)
        else {
            continue;
        };

        for output in outputs.values() {
            if let Some(image_info) = output
                .get("images")
                .and_then(Value::as_array)
                .and_then(|arr| arr.first())
            {
                let Some(filename) = image_info
                    .get("filename")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                else {
                    continue;
                };
                let subfolder = image_info
                    .get("subfolder")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let image_type = image_info
                    .get("type")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("output");
                let view_url = format!(
                    "{base}/view?filename={}&subfolder={}&type={}",
                    percent_encode_component(filename),
                    percent_encode_component(subfolder),
                    percent_encode_component(image_type),
                );
                return fetch_image_url(&client, &view_url, true).await;
            }
        }
    }

    Err(AppError::new(
        "image_timeout",
        "ComfyUI did not finish image generation before the timeout",
    ))
}

async fn upload_comfyui_reference(
    client: &reqwest::Client,
    base: &str,
    reference: &str,
) -> AppResult<String> {
    let (bytes, mime) = decode_reference_image(reference)?;
    let digest = Sha256::digest(&bytes);
    let hash_b64 = general_purpose::URL_SAFE_NO_PAD.encode(digest);
    let hash_prefix: String = hash_b64.chars().take(16).collect();
    let ext = image_extension_from_mime_type(&mime);
    let file_name = format!("marinara-ref-{hash_prefix}.{ext}");

    let part = multipart::Part::bytes(bytes)
        .file_name(file_name)
        .mime_str(&mime)
        .map_err(|err| AppError::invalid_input(sanitize_error(&err.to_string())))?;
    let form = multipart::Form::new()
        .part("image", part)
        .text("overwrite", "true");

    let response = client
        .post(format!("{base}/upload/image"))
        .multipart(form)
        .send()
        .await
        .map_err(|err| AppError::new("image_network_error", sanitize_error(&err.to_string())))?;
    let json = response_json(response, "ComfyUI upload").await?;
    json.get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .ok_or_else(|| {
            AppError::new(
                "image_response_error",
                "ComfyUI upload did not return a filename",
            )
        })
}

pub(super) fn validate_runpod_endpoint_id(connection: &Value) -> AppResult<String> {
    let raw = ["imageEndpointId", "image_endpoint_id"]
        .into_iter()
        .find_map(|key| {
            connection
                .get(key)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .ok_or_else(|| AppError::invalid_input("RunPod ComfyUI requires an imageEndpointId"))?;

    if !raw
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(AppError::invalid_input(
            "RunPod endpoint ID may only contain ASCII letters, digits, '_' and '-'",
        ));
    }

    Ok(raw.to_string())
}

pub(super) fn extract_runpod_image(json: &Value) -> AppResult<Option<(String, String)>> {
    let Some(images) = json.pointer("/output/images").and_then(Value::as_array) else {
        return Ok(None);
    };
    for item in images {
        let candidate = ["data", "base64", "image"].into_iter().find_map(|key| {
            item.get(key)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
        });
        if let Some(raw) = candidate {
            let (declared_mime, payload) = strip_data_url(raw);
            return Ok(Some(validated_base64_image(
                payload,
                declared_mime.unwrap_or("image/png"),
            )?));
        }
    }
    Ok(None)
}

pub(super) async fn generate_runpod_comfyui_image(
    connection: &Value,
    prompt: &str,
    width: u64,
    height: u64,
    options: &ImageGenerationOptions,
) -> AppResult<(String, String)> {
    let endpoint_id = validate_runpod_endpoint_id(connection)?;
    let workflow = parse_workflow_from_connection(connection)?.ok_or_else(|| {
        AppError::invalid_input("RunPod ComfyUI requires a non-empty comfyuiWorkflow JSON")
    })?;

    let base = connection_base_url(connection, "runpod_comfyui");
    let api_key = connection_api_key(connection);
    let replacements = comfy_replacements(connection, prompt, width, height, options);
    let prepared_workflow = replace_workflow_placeholders(workflow, &replacements);

    let submit_client = pinned_http_client(&base, false, 30).await?;
    let submit_res = bearer(
        submit_client.post(format!("{base}/{endpoint_id}/run")),
        api_key,
    )
    .json(&json!({ "input": { "workflow": prepared_workflow } }))
    .send()
    .await
    .map_err(|err| AppError::new("image_network_error", sanitize_error(&err.to_string())))?;
    let submit_json = response_json(submit_res, "RunPod").await?;
    let job_id = submit_json
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::new("image_response_error", "RunPod did not return a job id"))
        .and_then(|id| validate_url_path_segment(id, "RunPod job id"))?
        .to_string();

    let poll_client = pinned_http_client(&base, false, 210).await?;
    for _ in 0..90 {
        tokio::time::sleep(Duration::from_secs(2)).await;
        let status_res = bearer(
            poll_client.get(format!("{base}/{endpoint_id}/status/{job_id}")),
            api_key,
        )
        .send()
        .await
        .map_err(|err| AppError::new("image_network_error", sanitize_error(&err.to_string())))?;
        let status_json = response_json(status_res, "RunPod").await?;
        let status = status_json
            .get("status")
            .and_then(Value::as_str)
            .unwrap_or("");
        match status {
            "COMPLETED" => {
                return extract_runpod_image(&status_json)?.ok_or_else(|| {
                    AppError::new(
                        "image_response_error",
                        "RunPod completed without returning image data",
                    )
                });
            }
            "FAILED" => {
                let err_text = status_json
                    .get("error")
                    .and_then(Value::as_str)
                    .unwrap_or("Unknown error");
                return Err(AppError::new(
                    "image_provider_error",
                    format!("RunPod generation failed: {}", sanitize_error(err_text)),
                ));
            }
            "CANCELLED" => {
                return Err(AppError::new(
                    "image_provider_error",
                    "RunPod generation was cancelled",
                ));
            }
            _ => {}
        }
    }

    Err(AppError::new(
        "image_timeout",
        "RunPod generation timed out after 3 minutes",
    ))
}
