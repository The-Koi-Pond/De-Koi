use std::io::{Cursor, Read};

use base64::{engine::general_purpose, Engine as _};
use image::{
    imageops::FilterType, DynamicImage, ImageFormat, ImageReader, Limits, Rgba, RgbaImage,
};
use reqwest::Client;
use serde_json::{json, Map, Value};
use zip::ZipArchive;

use marinara_core::{AppError, AppResult};

use super::core::{
    bearer, connection_api_key, connection_base_url, connection_model, decode_reference_image,
    detect_image_mime_type, image_generation_profile, image_provider_json_error, merge_prompt,
    normalized_image_bytes, parse_image_json, pinned_http_client, reference_base64, resolve_seed,
    response_bytes, sanitize_error, ImageGenerationOptions, DEFAULT_IMAGE_TIMEOUT_SECS,
    IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES,
};
use super::openai_compat::generate_chat_image;

const NOVELAI_V4_PROMPT_MAX_CHARS: usize = 1800;
const NOVELAI_MAX_REFERENCE_IMAGES: usize = 16;
const NOVELAI_REFERENCE_MAX_DIMENSION: u32 = 8192;
const NOVELAI_REFERENCE_MAX_ALLOC_BYTES: u64 = 128 * 1024 * 1024;
const NOVELAI_DIRECTOR_CANVASES: &[(u32, u32)] = &[(1024, 1536), (1536, 1024), (1472, 1472)];
const PNG_SIGNATURE: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
const NOVELAI_PNG_ITXT_KEYWORD: &[u8] = b"marinara_novelai_request";

#[derive(Clone, Debug)]
pub(super) struct NovelAiDefaults {
    pub(super) prompt_prefix: String,
    pub(super) negative_prompt_prefix: String,
    pub(super) sampler: String,
    pub(super) noise_schedule: String,
    pub(super) steps: u64,
    pub(super) prompt_guidance: f64,
    pub(super) prompt_guidance_rescale: f64,
    pub(super) undesired_content_preset: u64,
    pub(super) reference_strength: f64,
    pub(super) reference_fidelity: f64,
}

impl Default for NovelAiDefaults {
    fn default() -> Self {
        Self {
            prompt_prefix: String::new(),
            negative_prompt_prefix: String::new(),
            sampler: "k_euler_ancestral".to_string(),
            noise_schedule: "karras".to_string(),
            steps: 28,
            prompt_guidance: 6.0,
            prompt_guidance_rescale: 0.0,
            undesired_content_preset: 0,
            reference_strength: 0.6,
            reference_fidelity: 1.0,
        }
    }
}

pub(super) fn novelai_defaults(connection: &Value) -> NovelAiDefaults {
    let mut defaults = NovelAiDefaults::default();
    let Some(cfg) = image_generation_profile(connection, "novelai")
        .and_then(|profile| profile.get("novelai").cloned())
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
    if let Some(s) = cfg.get("noiseSchedule").and_then(Value::as_str) {
        defaults.noise_schedule = s.trim().to_string();
    }
    if let Some(v) = cfg.get("steps").and_then(Value::as_u64) {
        if (1..=150).contains(&v) {
            defaults.steps = v;
        }
    }
    if let Some(v) = cfg.get("promptGuidance").and_then(Value::as_f64) {
        if (0.0..=30.0).contains(&v) {
            defaults.prompt_guidance = v;
        }
    }
    if let Some(v) = cfg.get("promptGuidanceRescale").and_then(Value::as_f64) {
        if (0.0..=1.0).contains(&v) {
            defaults.prompt_guidance_rescale = v;
        }
    }
    if let Some(v) = cfg.get("undesiredContentPreset").and_then(Value::as_u64) {
        if v <= 4 {
            defaults.undesired_content_preset = v;
        }
    }
    if let Some(v) = cfg.get("referenceStrength").and_then(Value::as_f64) {
        if (0.0..=1.0).contains(&v) {
            defaults.reference_strength = v;
        }
    }
    if let Some(v) = cfg.get("referenceFidelity").and_then(Value::as_f64) {
        if (0.0..=1.0).contains(&v) {
            defaults.reference_fidelity = v;
        }
    }

    defaults
}

pub(super) fn is_novelai_v4_model(model: &str) -> bool {
    model
        .trim()
        .to_ascii_lowercase()
        .starts_with("nai-diffusion-4")
}

pub(super) fn is_novelai_v45_model(model: &str) -> bool {
    model
        .trim()
        .to_ascii_lowercase()
        .starts_with("nai-diffusion-4-5")
}

pub(super) fn prepare_novelai_prompt(
    text: &str,
    model: &str,
    field_name: &str,
) -> AppResult<String> {
    if !is_novelai_v4_model(model) {
        return Ok(text.to_string());
    }

    let mapped: String = text
        .chars()
        .map(|ch| match ch {
            '\u{2018}'..='\u{201B}' => '\'',
            '\u{201C}'..='\u{201F}' => '"',
            '\u{2010}'..='\u{2015}' | '\u{2212}' => '-',
            '\u{00A0}' => ' ',
            '\u{2026}' => '.',
            '\t' | '\n' | '\r' | ' '..='~' => ch,
            _ => ' ',
        })
        .collect();

    let sanitized = mapped
        .split('\n')
        .map(|line| line.split_whitespace().collect::<Vec<_>>().join(" "))
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string();

    if !text.trim().is_empty() && sanitized.is_empty() {
        return Err(AppError::invalid_input(format!(
            "NovelAI {field_name} contains only unsupported V4/V4.5 prompt characters. Use printable ASCII characters (V4/V4.5 enforces a 512 T5 token limit)."
        )));
    }

    if sanitized.chars().count() > NOVELAI_V4_PROMPT_MAX_CHARS {
        let truncated: String = sanitized
            .chars()
            .take(NOVELAI_V4_PROMPT_MAX_CHARS)
            .collect();
        Ok(truncated
            .trim_end_matches([',', ' ', '\n', '\r', '\t'])
            .to_string())
    } else {
        Ok(sanitized)
    }
}

pub(super) fn pad_novelai_director_reference(reference: &str) -> AppResult<String> {
    let (bytes, _) = decode_reference_image(reference)?;
    let mut reader = ImageReader::new(Cursor::new(&bytes))
        .with_guessed_format()
        .map_err(|err| AppError::invalid_input(format!("Invalid reference image: {err}")))?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(NOVELAI_REFERENCE_MAX_DIMENSION);
    limits.max_image_height = Some(NOVELAI_REFERENCE_MAX_DIMENSION);
    limits.max_alloc = Some(NOVELAI_REFERENCE_MAX_ALLOC_BYTES);
    reader.limits(limits);
    let img = reader
        .decode()
        .map_err(|err| AppError::invalid_input(format!("Invalid reference image: {err}")))?;

    let w = img.width().max(1);
    let h = img.height().max(1);
    let src_log_ratio = (w as f64 / h as f64).ln();
    let (cw, ch) = NOVELAI_DIRECTOR_CANVASES
        .iter()
        .copied()
        .min_by(|&(aw, ah), &(bw, bh)| {
            let da = ((aw as f64 / ah as f64).ln() - src_log_ratio).abs();
            let db = ((bw as f64 / bh as f64).ln() - src_log_ratio).abs();
            da.partial_cmp(&db).unwrap_or(std::cmp::Ordering::Equal)
        })
        .unwrap_or((1472, 1472));

    let resized = img.resize(cw, ch, FilterType::Lanczos3);
    let mut canvas = RgbaImage::from_pixel(cw, ch, Rgba([0, 0, 0, 255]));
    let x = ((cw.saturating_sub(resized.width())) / 2) as i64;
    let y = ((ch.saturating_sub(resized.height())) / 2) as i64;
    image::imageops::overlay(&mut canvas, &resized.to_rgba8(), x, y);

    let mut out = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(canvas)
        .write_to(&mut out, ImageFormat::Png)
        .map_err(|err| AppError::new("image_response_error", sanitize_error(&err.to_string())))?;

    Ok(general_purpose::STANDARD.encode(out.into_inner()))
}

pub(super) fn build_novelai_request_body(
    connection: &Value,
    model: &str,
    prompt: &str,
    width: u64,
    height: u64,
    options: &ImageGenerationOptions,
) -> AppResult<Value> {
    let defaults = novelai_defaults(connection);
    let merged_prompt = if options.apply_prompt_defaults {
        merge_prompt(&defaults.prompt_prefix, prompt)
    } else {
        prompt.trim().to_string()
    };
    let raw_negative = options.negative_prompt.as_deref().unwrap_or("");
    let merged_negative = if options.apply_prompt_defaults {
        merge_prompt(&defaults.negative_prompt_prefix, raw_negative)
    } else {
        raw_negative.trim().to_string()
    };

    let final_prompt = prepare_novelai_prompt(&merged_prompt, model, "prompt")?;
    let final_negative = prepare_novelai_prompt(&merged_negative, model, "negative prompt")?;
    let seed = resolve_seed(connection);

    let mut parameters = Map::new();
    parameters.insert("width".to_string(), json!(width));
    parameters.insert("height".to_string(), json!(height));
    parameters.insert("n_samples".to_string(), json!(1));
    parameters.insert(
        "ucPreset".to_string(),
        json!(defaults.undesired_content_preset),
    );
    parameters.insert(
        "negative_prompt".to_string(),
        Value::String(final_negative.clone()),
    );
    parameters.insert("seed".to_string(), json!(seed));
    parameters.insert("scale".to_string(), json!(defaults.prompt_guidance));
    parameters.insert("steps".to_string(), json!(defaults.steps));
    parameters.insert("sampler".to_string(), Value::String(defaults.sampler));
    if !defaults.noise_schedule.is_empty() {
        parameters.insert(
            "noise_schedule".to_string(),
            Value::String(defaults.noise_schedule),
        );
    }

    if is_novelai_v4_model(model) {
        parameters.insert(
            "cfg_rescale".to_string(),
            json!(defaults.prompt_guidance_rescale),
        );
        parameters.insert("params_version".to_string(), json!(3));
        parameters.insert(
            "v4_prompt".to_string(),
            json!({
                "caption": {
                    "base_caption": final_prompt,
                    "char_captions": [],
                },
                "use_coords": false,
                "use_order": true,
            }),
        );
        parameters.insert(
            "v4_negative_prompt".to_string(),
            json!({
                "caption": {
                    "base_caption": final_negative,
                    "char_captions": [],
                },
                "use_coords": false,
                "use_order": true,
            }),
        );

        if !options.reference_images.is_empty() {
            let capped_refs = &options.reference_images[..options
                .reference_images
                .len()
                .min(NOVELAI_MAX_REFERENCE_IMAGES)];
            if is_novelai_v45_model(model) {
                let mut padded_images = Vec::with_capacity(capped_refs.len());
                for reference in capped_refs {
                    padded_images.push(Value::String(pad_novelai_director_reference(reference)?));
                }
                let n = padded_images.len();
                let descriptions = vec![
                    json!({
                        "caption": {
                            "base_caption": "character&style",
                            "char_captions": [],
                        },
                        "legacy_uc": false,
                    });
                    n
                ];
                let secondary_strength =
                    ((1.0 - defaults.reference_fidelity) * 100.0).round() / 100.0;
                parameters.insert(
                    "director_reference_images".to_string(),
                    Value::Array(padded_images),
                );
                parameters.insert(
                    "director_reference_descriptions".to_string(),
                    Value::Array(descriptions),
                );
                parameters.insert(
                    "director_reference_information_extracted".to_string(),
                    json!(vec![1.0_f64; n]),
                );
                parameters.insert(
                    "director_reference_strength_values".to_string(),
                    json!(vec![defaults.reference_strength; n]),
                );
                parameters.insert(
                    "director_reference_secondary_strength_values".to_string(),
                    json!(vec![secondary_strength; n]),
                );
            } else {
                let mut encoded_refs = Vec::with_capacity(capped_refs.len());
                for reference in capped_refs {
                    encoded_refs.push(Value::String(reference_base64(reference)?));
                }
                let n = encoded_refs.len();
                parameters.insert(
                    "reference_image_multiple".to_string(),
                    Value::Array(encoded_refs),
                );
                parameters.insert(
                    "reference_information_extracted_multiple".to_string(),
                    json!(vec![1_u64; n]),
                );
                parameters.insert(
                    "reference_strength_multiple".to_string(),
                    json!(vec![defaults.reference_strength; n]),
                );
            }
        }
    }

    Ok(json!({
        "input": final_prompt,
        "model": model,
        "action": "generate",
        "parameters": Value::Object(parameters),
    }))
}

fn redact_novelai_request_metadata(request: &Value) -> Value {
    let mut sanitized = request.clone();
    if let Some(params) = sanitized
        .get_mut("parameters")
        .and_then(Value::as_object_mut)
    {
        for (field, count_field) in [
            (
                "director_reference_images",
                "director_reference_image_count",
            ),
            ("reference_image_multiple", "reference_image_count"),
        ] {
            if let Some(removed) = params.remove(field) {
                let count = removed.as_array().map_or(0, Vec::len);
                params.insert(count_field.to_string(), json!(count));
            }
        }
    }
    sanitized
}

pub(super) async fn generate_novelai_image(
    connection: &Value,
    prompt: &str,
    width: u64,
    height: u64,
    options: &ImageGenerationOptions,
) -> AppResult<(String, String)> {
    let base = connection_base_url(connection, "novelai");
    if !base.to_ascii_lowercase().contains("novelai.net") {
        return generate_chat_image(connection, "novelai", prompt, width, height, options).await;
    }

    let model = connection_model(connection, "nai-diffusion-4-5-full");
    let api_key = connection_api_key(connection);
    let client = pinned_http_client(&base, false, DEFAULT_IMAGE_TIMEOUT_SECS).await?;
    let connection_owned = connection.clone();
    let model_owned = model.clone();
    let prompt_owned = prompt.to_string();
    let options_owned = options.clone();
    let request_body = tokio::task::spawn_blocking(move || {
        build_novelai_request_body(
            &connection_owned,
            &model_owned,
            &prompt_owned,
            width,
            height,
            &options_owned,
        )
    })
    .await
    .map_err(|err| AppError::new("image_processing_error", err.to_string()))??;

    let response = bearer(client.post(format!("{base}/ai/generate-image")), api_key)
        .json(&request_body)
        .send()
        .await
        .map_err(|err| AppError::new("image_network_error", sanitize_error(&err.to_string())))?;

    let (bytes, content_type) = response_bytes(response, "NovelAI").await?;
    let metadata_request = redact_novelai_request_metadata(&request_body);
    parse_novelai_image_response_with_metadata(
        &client,
        &bytes,
        content_type.as_deref(),
        Some(&metadata_request),
    )
    .await
}

pub(super) async fn parse_novelai_image_response_with_metadata(
    client: &Client,
    bytes: &[u8],
    content_type: Option<&str>,
    metadata_request: Option<&Value>,
) -> AppResult<(String, String)> {
    let is_zip = bytes.starts_with(b"PK")
        || content_type.is_some_and(|ct| ct.to_ascii_lowercase().contains("zip"));

    if is_zip {
        let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|err| {
            AppError::new(
                "image_response_error",
                format!(
                    "Could not open NovelAI ZIP archive: {}",
                    sanitize_error(&err.to_string())
                ),
            )
        })?;

        for idx in 0..archive.len() {
            let file = archive.by_index(idx).map_err(|err| {
                AppError::new(
                    "image_response_error",
                    format!(
                        "Could not read NovelAI ZIP entry: {}",
                        sanitize_error(&err.to_string())
                    ),
                )
            })?;
            if file.is_dir() {
                continue;
            }
            if file.size() > IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES as u64 {
                return Err(AppError::new(
                    "image_response_error",
                    format!(
                        "Image provider response exceeds {IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES} bytes"
                    ),
                ));
            }
            let mut extracted = Vec::new();
            file.take((IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES + 1) as u64)
                .read_to_end(&mut extracted)
                .map_err(|err| {
                    AppError::new(
                        "image_response_error",
                        format!(
                            "Could not read NovelAI ZIP entry: {}",
                            sanitize_error(&err.to_string())
                        ),
                    )
                })?;
            if extracted.len() > IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES {
                return Err(AppError::new(
                    "image_response_error",
                    format!(
                        "Image provider response exceeds {IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES} bytes"
                    ),
                ));
            }
            let final_bytes = match metadata_request {
                Some(req) if detect_image_mime_type(&extracted) == Some("image/png") => {
                    inject_png_itxt_metadata(&extracted, req)
                }
                _ => extracted,
            };
            return normalized_image_bytes(&final_bytes, None);
        }

        return Err(AppError::new(
            "image_response_error",
            "NovelAI ZIP archive contained no image file",
        ));
    }

    if let Some(detected) = detect_image_mime_type(bytes) {
        let final_bytes = match metadata_request {
            Some(req) if detected == "image/png" => inject_png_itxt_metadata(bytes, req),
            _ => bytes.to_vec(),
        };
        return normalized_image_bytes(&final_bytes, content_type);
    }

    if let Ok(json) = serde_json::from_slice::<Value>(bytes) {
        if let Some(image) = parse_image_json(client, &json, false).await? {
            return Ok(image);
        }
        if let Some(err) = image_provider_json_error(&json) {
            return Err(AppError::new(
                "image_provider_error",
                format!("NovelAI returned no image data: {}", sanitize_error(&err)),
            ));
        }
        return Err(AppError::new(
            "image_provider_error",
            "NovelAI returned no image data",
        ));
    }

    Err(AppError::new(
        "image_response_error",
        "Could not parse NovelAI image response",
    ))
}

pub(super) fn inject_png_itxt_metadata(bytes: &[u8], request: &Value) -> Vec<u8> {
    if bytes.len() < PNG_SIGNATURE.len() || &bytes[..PNG_SIGNATURE.len()] != PNG_SIGNATURE {
        return bytes.to_vec();
    }

    let mut offset = PNG_SIGNATURE.len();
    let mut insert_at = None;
    while offset + 12 <= bytes.len() {
        let len = u32::from_be_bytes([
            bytes[offset],
            bytes[offset + 1],
            bytes[offset + 2],
            bytes[offset + 3],
        ]) as usize;
        let chunk_type = &bytes[offset + 4..offset + 8];
        let next_offset = match offset.checked_add(12).and_then(|v| v.checked_add(len)) {
            Some(next) if next <= bytes.len() => next,
            _ => return bytes.to_vec(),
        };
        if insert_at.is_none() && (chunk_type == b"IDAT" || chunk_type == b"IEND") {
            insert_at = Some(offset);
            break;
        }
        offset = next_offset;
    }

    let Some(insert_pos) = insert_at else {
        return bytes.to_vec();
    };

    let payload = json!({
        "source": "marinara-engine",
        "provider": "novelai",
        "request": redact_novelai_request_metadata(request),
    });
    let Ok(text_bytes) = serde_json::to_vec(&payload) else {
        return bytes.to_vec();
    };

    let mut chunk_data = Vec::with_capacity(NOVELAI_PNG_ITXT_KEYWORD.len() + 5 + text_bytes.len());
    chunk_data.extend_from_slice(NOVELAI_PNG_ITXT_KEYWORD);
    chunk_data.extend_from_slice(&[0, 0, 0, 0, 0]);
    chunk_data.extend_from_slice(&text_bytes);

    let Ok(chunk_len) = u32::try_from(chunk_data.len()) else {
        return bytes.to_vec();
    };
    let crc = ieee_crc32(&[b"iTXt", chunk_data.as_slice()]);

    let mut out = Vec::with_capacity(bytes.len() + 12 + chunk_data.len());
    out.extend_from_slice(&bytes[..insert_pos]);
    out.extend_from_slice(&chunk_len.to_be_bytes());
    out.extend_from_slice(b"iTXt");
    out.extend_from_slice(&chunk_data);
    out.extend_from_slice(&crc.to_be_bytes());
    out.extend_from_slice(&bytes[insert_pos..]);
    out
}

fn ieee_crc32(slices: &[&[u8]]) -> u32 {
    let mut crc = 0xFFFF_FFFF_u32;
    for slice in slices {
        for &byte in *slice {
            crc ^= u32::from(byte);
            for _ in 0..8 {
                if (crc & 1) != 0 {
                    crc = (crc >> 1) ^ 0xEDB8_8320;
                } else {
                    crc >>= 1;
                }
            }
        }
    }
    !crc
}
