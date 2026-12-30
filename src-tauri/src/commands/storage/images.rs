use super::shared::*;
use super::*;
use std::time::Instant;

#[path = "images/codex_subscription.rs"]
mod codex_subscription;
#[path = "images/providers/mod.rs"]
mod providers;

pub(crate) use providers::{
    automatic1111_sdapi_url as image_sdapi_url, connection_base_url as image_connection_base_url,
    generate_image_with_connection, generate_image_with_options, image_extension_from_mime_type,
    image_model as image_generation_model, image_source as image_generation_source,
    is_openai_gpt_image_model, ImageGenerationOptions,
};

#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct ImagePromptOverride {
    pub(crate) prompt: String,
    pub(crate) negative_prompt: Option<String>,
    pub(crate) has_negative_prompt: bool,
}

#[derive(Default)]
struct ConnectionImageDefaults {
    prompt_prefix: String,
    negative_prompt_prefix: String,
    style_profile_id: Option<String>,
}

struct StyleProfileTags {
    positive_tags: String,
    avatar_subject_tags: String,
    negative_tags: String,
}

struct CompiledAvatarPrompt {
    prompt: String,
    negative_prompt: Option<String>,
}

pub(crate) fn avatar_generation_prompt_id(name: &str) -> String {
    let normalized: String = name
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|ch| if ch.is_ascii_alphanumeric() { ch } else { '-' })
        .collect();
    format!("avatar-{}", normalized.trim_matches('-'))
}

pub(crate) fn avatar_generation_prompt(body: &Value) -> String {
    let name = body
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("Character");
    let appearance = body
        .get("appearance")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("distinctive character portrait");
    format!(
        "Portrait avatar of {name}. {appearance}. Centered bust portrait, expressive face, clean background, high detail, polished character art."
    )
}

pub(crate) fn image_dimension(body: &Value, key: &str, fallback: u64) -> u64 {
    body.get(key)
        .and_then(Value::as_u64)
        .filter(|value| (128..=4096).contains(value))
        .unwrap_or(fallback)
}

fn slug_style_profile_id(value: &str) -> String {
    let mut slug = String::with_capacity(value.len());
    let mut prev_dash = false;
    for ch in value.trim().to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-') {
            slug.push(ch);
            prev_dash = false;
        } else if !prev_dash {
            slug.push('-');
            prev_dash = true;
        }
    }
    slug.trim_matches('-').chars().take(80).collect()
}

fn connection_image_defaults(connection: &Value) -> ConnectionImageDefaults {
    let mut defaults = ConnectionImageDefaults::default();
    let Some(params) = connection
        .get("defaultParameters")
        .and_then(|value| match value {
            Value::Object(_) => Some(value.clone()),
            Value::String(raw) => serde_json::from_str::<Value>(raw)
                .ok()
                .filter(Value::is_object),
            _ => None,
        })
    else {
        return defaults;
    };
    let Some(image_gen) = params.get("imageGeneration") else {
        return defaults;
    };

    defaults.style_profile_id = image_gen
        .get("styleProfileId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);

    let source = image_generation_source(connection);
    let profile_key = match source.as_str() {
        "automatic1111" | "drawthings" => Some("automatic1111"),
        "comfyui" | "runpod_comfyui" => Some("comfyui"),
        "novelai" => Some("novelai"),
        _ => None,
    };

    if let Some(key) = profile_key {
        let service_matches = image_gen
            .get("service")
            .and_then(Value::as_str)
            .is_none_or(|service| service == key);
        if service_matches {
            if let Some(cfg) = image_gen.get(key) {
                if let Some(prefix) = cfg.get("promptPrefix").and_then(Value::as_str) {
                    defaults.prompt_prefix = prefix.trim().to_string();
                }
                if let Some(neg) = cfg.get("negativePromptPrefix").and_then(Value::as_str) {
                    defaults.negative_prompt_prefix = neg.trim().to_string();
                }
            }
        }
    }

    defaults
}

fn builtin_style_profile_tags(slug: &str) -> StyleProfileTags {
    match slug {
        "anime" => StyleProfileTags {
            positive_tags: "anime style, illustration, best quality, detailed eyes, clean lineart"
                .to_string(),
            avatar_subject_tags: "solo, portrait, upper body, centered composition".to_string(),
            negative_tags:
                "photorealistic, 3d render, lowres, bad anatomy, bad hands, text, watermark, logo, signature"
                    .to_string(),
        },
        "danbooru" => StyleProfileTags {
            positive_tags: "masterpiece, best quality, absurdres, anime screencap, detailed eyes"
                .to_string(),
            avatar_subject_tags: "solo, portrait, upper body, centered composition".to_string(),
            negative_tags:
                "worst quality, low quality, lowres, bad anatomy, bad hands, extra digits, fewer digits, text, watermark, logo, signature"
                    .to_string(),
        },
        "realistic" => StyleProfileTags {
            positive_tags: "high quality, realistic, detailed, natural lighting".to_string(),
            avatar_subject_tags: "single subject, centered portrait, readable face".to_string(),
            negative_tags:
                "anime, cartoon, illustration, low quality, blurry, plastic skin, text, watermark, logo, signature"
                    .to_string(),
        },
        "photorealistic" => StyleProfileTags {
            positive_tags:
                "photorealistic, high quality, sharp focus, natural lighting, detailed textures"
                    .to_string(),
            avatar_subject_tags: "single subject, centered face-and-shoulders portrait".to_string(),
            negative_tags:
                "anime, cartoon, illustration, painting, plastic skin, uncanny face, low quality, blurry, text, watermark, logo, signature"
                    .to_string(),
        },
        "cinematic" => StyleProfileTags {
            positive_tags: "cinematic lighting, dramatic composition, atmospheric, high detail"
                .to_string(),
            avatar_subject_tags: "single subject, centered portrait".to_string(),
            negative_tags:
                "flat lighting, cluttered composition, text, watermark, logo, signature, low quality"
                    .to_string(),
        },
        "digital-painting" | "digital_painting" => StyleProfileTags {
            positive_tags:
                "digital painting, concept art, refined brushwork, high detail, designed lighting"
                    .to_string(),
            avatar_subject_tags: "single subject, centered character portrait".to_string(),
            negative_tags:
                "photograph, raw photo, muddy details, flat lighting, text, watermark, logo, signature, low quality"
                    .to_string(),
        },
        "painterly" => StyleProfileTags {
            positive_tags:
                "painterly, fantasy illustration, soft brushwork, rich atmosphere, high detail"
                    .to_string(),
            avatar_subject_tags: "single subject, centered portrait, painterly avatar".to_string(),
            negative_tags:
                "photorealistic, flat colors, muddy details, text, watermark, logo, signature, low quality"
                    .to_string(),
        },
        "z-image-turbo" | "z_image_turbo" => StyleProfileTags {
            positive_tags: String::new(),
            avatar_subject_tags:
                "A clean avatar portrait with a clear silhouette and readable face.".to_string(),
            negative_tags:
                "text, watermark, logo, signature, low quality, blurry, malformed hands, distorted face"
                    .to_string(),
        },
        _ => StyleProfileTags {
            positive_tags: String::new(),
            avatar_subject_tags: String::new(),
            negative_tags: "text, watermark, logo, signature, low quality, blurry".to_string(),
        },
    }
}

fn resolve_style_profile_tags(
    body: &Value,
    connection_defaults: &ConnectionImageDefaults,
) -> StyleProfileTags {
    let raw_id = body
        .get("styleProfileId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .or(connection_defaults.style_profile_id.as_deref())
        .or_else(|| {
            body.pointer("/styleProfiles/defaultProfileId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
        })
        .unwrap_or("auto");

    let target_slug = slug_style_profile_id(raw_id);
    let target_slug = if target_slug.is_empty() {
        "auto".to_string()
    } else {
        target_slug
    };

    if let Some(profiles) = body
        .pointer("/styleProfiles/profiles")
        .and_then(Value::as_array)
    {
        if let Some(found) = profiles.iter().find(|profile| {
            profile
                .get("id")
                .and_then(Value::as_str)
                .map(slug_style_profile_id)
                .is_some_and(|slug| slug == target_slug)
        }) {
            return StyleProfileTags {
                positive_tags: found
                    .get("positiveTags")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim()
                    .to_string(),
                avatar_subject_tags: found
                    .pointer("/subjectTags/avatar")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim()
                    .to_string(),
                negative_tags: found
                    .get("negativeTags")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim()
                    .to_string(),
            };
        }
    }

    builtin_style_profile_tags(&target_slug)
}

fn join_non_empty_parts(parts: &[&str]) -> String {
    parts
        .iter()
        .map(|part| part.trim())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(", ")
}

fn compile_avatar_prompt(connection: &Value, body: &Value) -> CompiledAvatarPrompt {
    let defaults = connection_image_defaults(connection);
    let profile = resolve_style_profile_tags(body, &defaults);
    let base_prompt = avatar_generation_prompt(body);
    let body_negative = body
        .get("negativePrompt")
        .or_else(|| body.get("negative_prompt"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();

    let prompt = join_non_empty_parts(&[
        &profile.positive_tags,
        &profile.avatar_subject_tags,
        &defaults.prompt_prefix,
        &base_prompt,
    ]);
    let negative = join_non_empty_parts(&[
        &profile.negative_tags,
        &defaults.negative_prompt_prefix,
        body_negative,
    ]);
    let negative_prompt = (!negative.is_empty()).then_some(negative);

    CompiledAvatarPrompt {
        prompt,
        negative_prompt,
    }
}

pub(crate) fn avatar_generation_preview(state: &AppState, body: Value) -> AppResult<Value> {
    let connection_id = required_string(&body, "connectionId")?;
    let connection = get_required(state, "connections", connection_id)?;
    if connection.get("provider").and_then(Value::as_str) != Some("image_generation") {
        return Err(AppError::invalid_input(
            "Selected connection is not an image-generation connection",
        ));
    }

    let name = body
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("Character");
    let prompt_id = avatar_generation_prompt_id(name);
    let compiled = compile_avatar_prompt(&connection, &body);
    let prompt = prompt_override(&body, &prompt_id).unwrap_or(compiled.prompt);
    let negative_prompt = match negative_prompt_override(&body, &prompt_id) {
        Some(value) => (!value.is_empty()).then_some(value),
        None => compiled.negative_prompt,
    };
    let width = image_dimension(&body, "width", 768);
    let height = image_dimension(&body, "height", 1024);

    Ok(json!({
        "items": [{
            "id": prompt_id,
            "kind": "avatar",
            "title": format!("Avatar: {name}"),
            "prompt": prompt,
            "negativePrompt": negative_prompt,
            "width": width,
            "height": height,
        }]
    }))
}

pub(crate) fn image_prompt_override(body: &Value, id: &str) -> Option<ImagePromptOverride> {
    let overrides = body.get("promptOverrides").and_then(Value::as_array)?;
    for item in overrides {
        if item.get("id").and_then(Value::as_str) != Some(id) {
            continue;
        }
        let prompt = item
            .get("prompt")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())?;
        let raw_negative = item
            .get("negativePrompt")
            .or_else(|| item.get("negative_prompt"))
            .and_then(Value::as_str);
        let (has_negative_prompt, negative_prompt) = match raw_negative {
            Some(raw) => {
                let trimmed = raw.trim();
                (true, (!trimmed.is_empty()).then(|| trimmed.to_string()))
            }
            None => (false, None),
        };
        return Some(ImagePromptOverride {
            prompt: prompt.to_string(),
            negative_prompt,
            has_negative_prompt,
        });
    }
    None
}

pub(crate) fn prompt_override(body: &Value, id: &str) -> Option<String> {
    image_prompt_override(body, id).map(|item| item.prompt)
}

pub(crate) fn negative_prompt_override(body: &Value, id: &str) -> Option<String> {
    let item = image_prompt_override(body, id)?;
    if item.has_negative_prompt {
        Some(item.negative_prompt.unwrap_or_default())
    } else {
        None
    }
}

pub(crate) fn image_generation_options(body: &Value) -> ImageGenerationOptions {
    let negative_prompt = body
        .get("negativePrompt")
        .or_else(|| body.get("negative_prompt"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);

    let mut reference_images = Vec::new();
    if let Some(single) = body
        .get("referenceImage")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        reference_images.push(single.to_string());
    }
    if let Some(many) = body.get("referenceImages").and_then(Value::as_array) {
        for item in many {
            if let Some(value) = item
                .as_str()
                .map(str::trim)
                .filter(|value| !value.is_empty())
            {
                if !reference_images.iter().any(|existing| existing == value) {
                    reference_images.push(value.to_string());
                }
            }
        }
    }

    let transparent_background = body
        .get("transparentBackground")
        .or_else(|| body.get("transparent_background"))
        .or_else(|| body.get("nativeTransparentPng"))
        .and_then(Value::as_bool)
        .unwrap_or(false);

    ImageGenerationOptions {
        negative_prompt,
        reference_images,
        transparent_background,
        apply_prompt_defaults: true,
    }
}

pub(crate) fn percent_encode_component(value: &str) -> String {
    let mut encoded = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

pub(crate) async fn avatar_generation(state: &AppState, body: Value) -> AppResult<Value> {
    let connection_id = required_string(&body, "connectionId")?;
    let connection = connection_secrets::connection_for_runtime(state, connection_id)?;
    if connection.get("provider").and_then(Value::as_str) != Some("image_generation") {
        return Err(AppError::invalid_input(
            "Selected connection is not an image-generation connection",
        ));
    }

    let name = body
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("Character");
    let prompt_id = avatar_generation_prompt_id(name);
    let compiled = compile_avatar_prompt(&connection, &body);
    let prompt = prompt_override(&body, &prompt_id).unwrap_or(compiled.prompt);
    let negative_prompt = match negative_prompt_override(&body, &prompt_id) {
        Some(value) => (!value.is_empty()).then_some(value),
        None => compiled.negative_prompt,
    };

    let mut options = image_generation_options(&body);
    options.negative_prompt = negative_prompt;
    options.apply_prompt_defaults = false;

    let width = image_dimension(&body, "width", 768);
    let height = image_dimension(&body, "height", 1024);

    let (base64, mime_type) =
        generate_image_with_options(&connection, &prompt, width, height, options).await?;
    let ext = image_extension_from_mime_type(&mime_type);
    Ok(json!({
        "image": format!("data:{mime_type};base64,{base64}"),
        "base64": base64,
        "mimeType": mime_type,
        "ext": ext,
        "prompt": prompt,
    }))
}

pub(crate) async fn generate_image(state: &AppState, body: Value) -> AppResult<Value> {
    let connection_id = required_string(&body, "connectionId")?;
    let prompt = required_string(&body, "prompt")?;
    let connection = connection_secrets::connection_for_runtime(state, connection_id)?;
    let width = image_dimension(&body, "width", 1024);
    let height = image_dimension(&body, "height", 1024);
    let options = image_generation_options(&body);

    let (base64, mime_type) =
        generate_image_with_options(&connection, prompt, width, height, options).await?;
    let ext = image_extension_from_mime_type(&mime_type);
    let provider = image_generation_source(&connection);
    let model = image_generation_model(&connection, &provider);

    Ok(json!({
        "base64": base64,
        "mimeType": mime_type,
        "ext": ext,
        "image": format!("data:{mime_type};base64,{base64}"),
        "provider": provider,
        "model": model,
    }))
}

pub(crate) async fn test_image_generation(state: &AppState, id: &str) -> AppResult<Value> {
    let connection = connection_secrets::connection_for_runtime(state, id)?;
    if connection.get("provider").and_then(Value::as_str) != Some("image_generation") {
        return Err(AppError::invalid_input(
            "Not an image-generation connection",
        ));
    }

    let prompt = "koi pond with colorful koi fish, water lilies, and gentle ripples";
    let started = Instant::now();
    match generate_image_with_connection(&connection, prompt, 512, 512).await {
        Ok((base64, mime_type)) => {
            let ext = image_extension_from_mime_type(&mime_type);
            Ok(json!({
                "success": true,
                "base64": base64,
                "mimeType": mime_type,
                "ext": ext,
                "latencyMs": started.elapsed().as_millis() as u64,
                "prompt": prompt,
            }))
        }
        Err(error) => Ok(json!({
            "success": false,
            "base64": Value::Null,
            "mimeType": Value::Null,
            "latencyMs": started.elapsed().as_millis() as u64,
            "prompt": prompt,
            "error": error.message,
        })),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_state(label: &str) -> AppState {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock should be after epoch")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("de-koi-images-{label}-{nonce}"));
        if dir.exists() {
            let _ = fs::remove_dir_all(&dir);
        }
        AppState::from_data_dir(dir, Vec::new()).expect("test app state should initialize")
    }

    #[test]
    fn avatar_prompt_compilation_merges_style_profile_and_connection_defaults() {
        let state = test_state("avatar-preview");
        state
            .storage
            .create(
                "connections",
                json!({
                    "id": "img-1",
                    "name": "Local A1111",
                    "provider": "image_generation",
                    "imageGenerationSource": "automatic1111",
                    "baseUrl": "http://127.0.0.1:7860",
                    "defaultParameters": {
                        "imageGeneration": {
                            "service": "automatic1111",
                            "styleProfileId": "anime",
                            "automatic1111": {
                                "promptPrefix": "score_9",
                                "negativePromptPrefix": "extra limbs"
                            }
                        }
                    }
                }),
            )
            .expect("connection should create");

        let preview = avatar_generation_preview(
            &state,
            json!({
                "connectionId": "img-1",
                "name": "Lyra Vale",
                "appearance": "silver hair, amber eyes",
                "negativePrompt": "hat",
                "width": 512,
                "height": 768
            }),
        )
        .expect("preview should succeed");

        let item = preview["items"]
            .as_array()
            .and_then(|items| items.first())
            .expect("one preview item");
        assert_eq!(item["id"], "avatar-lyra-vale");
        assert_eq!(item["kind"], "avatar");
        assert_eq!(item["title"], "Avatar: Lyra Vale");
        assert_eq!(item["width"], 512);
        assert_eq!(item["height"], 768);

        let prompt = item["prompt"].as_str().expect("prompt string");
        assert!(prompt.starts_with("anime style, illustration"));
        assert!(prompt.contains("solo, portrait, upper body, centered composition"));
        assert!(prompt.contains("score_9"));
        assert!(prompt.contains("Portrait avatar of Lyra Vale. silver hair, amber eyes."));

        let neg = item["negativePrompt"].as_str().expect("negative string");
        assert!(neg.contains("photorealistic"));
        assert!(neg.contains("extra limbs"));
        assert!(neg.ends_with("hat"));

        // Custom profile passed in styleProfiles overrides built-in lookup
        let custom_preview = avatar_generation_preview(
            &state,
            json!({
                "connectionId": "img-1",
                "name": "Lyra",
                "styleProfileId": "ink-wash",
                "styleProfiles": {
                    "defaultProfileId": "auto",
                    "profiles": [{
                        "id": "Ink Wash",
                        "positiveTags": "sumi-e ink",
                        "negativeTags": "neon",
                        "subjectTags": { "avatar": "ink portrait" }
                    }]
                }
            }),
        )
        .expect("custom preview should succeed");
        let custom_item = &custom_preview["items"][0];
        assert!(custom_item["prompt"]
            .as_str()
            .unwrap()
            .starts_with("sumi-e ink, ink portrait, score_9"));
        assert!(custom_item["negativePrompt"]
            .as_str()
            .unwrap()
            .starts_with("neon, extra limbs"));

        let _ = fs::remove_dir_all(&state.data_dir);
    }

    #[test]
    fn avatar_generation_preview_rejects_non_image_connection() {
        let state = test_state("non-image-conn");
        state
            .storage
            .create(
                "connections",
                json!({
                    "id": "llm-1",
                    "name": "Text LLM",
                    "provider": "openai"
                }),
            )
            .expect("connection should create");

        let err = avatar_generation_preview(&state, json!({ "connectionId": "llm-1" }))
            .expect_err("non-image connection should fail");
        assert_eq!(err.code, "invalid_input");
        assert_eq!(
            err.message,
            "Selected connection is not an image-generation connection"
        );

        let _ = fs::remove_dir_all(&state.data_dir);
    }

    #[test]
    fn prompt_overrides_distinguish_absent_and_empty_negative_prompt() {
        let body = json!({
            "promptOverrides": [
                {
                    "id": "avatar-cleared",
                    "prompt": "custom prompt",
                    "negativePrompt": ""
                },
                {
                    "id": "avatar-edited",
                    "prompt": "custom prompt 2",
                    "negative_prompt": "  bad hands  "
                },
                {
                    "id": "avatar-positive-only",
                    "prompt": "custom prompt 3"
                }
            ]
        });

        let cleared = image_prompt_override(&body, "avatar-cleared").expect("cleared override");
        assert_eq!(cleared.prompt, "custom prompt");
        assert!(cleared.has_negative_prompt);
        assert_eq!(cleared.negative_prompt, None);
        assert_eq!(
            negative_prompt_override(&body, "avatar-cleared"),
            Some(String::new())
        );

        let edited = image_prompt_override(&body, "avatar-edited").expect("edited override");
        assert!(edited.has_negative_prompt);
        assert_eq!(edited.negative_prompt, Some("bad hands".to_string()));
        assert_eq!(
            negative_prompt_override(&body, "avatar-edited"),
            Some("bad hands".to_string())
        );

        let pos_only =
            image_prompt_override(&body, "avatar-positive-only").expect("positive-only override");
        assert!(!pos_only.has_negative_prompt);
        assert_eq!(
            negative_prompt_override(&body, "avatar-positive-only"),
            None
        );
        assert_eq!(
            prompt_override(&body, "avatar-positive-only"),
            Some("custom prompt 3".to_string())
        );
    }

    #[test]
    fn percent_encode_component_preserves_unreserved_and_encodes_others() {
        assert_eq!(percent_encode_component("AZaz09-_.~"), "AZaz09-_.~");
        assert_eq!(
            percent_encode_component("hello world/a+b%c?d=1"),
            "hello%20world%2Fa%2Bb%25c%3Fd%3D1"
        );
    }

    #[test]
    fn image_dimension_clamps_to_valid_range_or_returns_fallback() {
        assert_eq!(image_dimension(&json!({ "width": 512 }), "width", 768), 512);
        assert_eq!(image_dimension(&json!({ "width": 128 }), "width", 768), 128);
        assert_eq!(
            image_dimension(&json!({ "width": 4096 }), "width", 768),
            4096
        );
        assert_eq!(image_dimension(&json!({ "width": 127 }), "width", 768), 768);
        assert_eq!(
            image_dimension(&json!({ "width": 4097 }), "width", 768),
            768
        );
        assert_eq!(image_dimension(&json!({}), "width", 768), 768);
    }
}
