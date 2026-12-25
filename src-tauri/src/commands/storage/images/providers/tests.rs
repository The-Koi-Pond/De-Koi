use std::collections::BTreeMap;
use std::io::{Cursor, Write};

use base64::{engine::general_purpose, Engine as _};
use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

use super::comfyui::{
    comfy_reference_name_tokens, comfy_replacements, default_comfyui_workflow,
    extract_runpod_image, replace_workflow_placeholders, validate_runpod_endpoint_id,
};
use super::core::{
    connection_base_url, decode_reference_image, fetch_image_url, generate_image_with_options,
    http_client, image_data_url, image_extension_from_mime_type, image_model, image_source,
    infer_image_source, merge_prompt, parse_image_json, sanitize_error, validated_base64_image,
    ImageGenerationOptions, COMFYUI_PLACEHOLDER_REFERENCE_BASE64, IMAGE_PROVIDER_ERROR_MAX_BYTES,
    IMAGE_PROVIDER_LOCAL_URLS_ENV, IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES,
};
use super::google::{
    normalize_google_model, parse_google_generate_content_image, parse_google_predict_image,
};
use super::local_and_community::{automatic1111_sdapi_url, pollinations_image_url};
use super::novelai::{
    build_novelai_request_body, inject_png_itxt_metadata, is_novelai_v45_model,
    is_novelai_v4_model, pad_novelai_director_reference,
    parse_novelai_image_response_with_metadata, prepare_novelai_prompt,
};
use super::openai_compat::{
    chat_completions_url, closest_xai_aspect_ratio, is_openai_gpt_image_2_model,
    is_openai_gpt_image_model, nanogpt_images_url, openai_image_size, openai_images_url,
    openai_text_prompt, supports_openai_transparent_background, xai_images_url,
};
use super::stability::{
    closest_stability_aspect_ratio, is_stability_v1_base, normalize_stability_sd3_model,
    normalize_stability_v1_engine, stability_url,
};

struct EnvVarGuard {
    key: &'static str,
    previous: Option<String>,
}

impl EnvVarGuard {
    fn set(key: &'static str, value: &str) -> Self {
        let previous = std::env::var(key).ok();
        std::env::set_var(key, value);
        Self { key, previous }
    }
}

impl Drop for EnvVarGuard {
    fn drop(&mut self) {
        if let Some(prev) = &self.previous {
            std::env::set_var(self.key, prev);
        } else {
            std::env::remove_var(self.key);
        }
    }
}

fn tiny_png_bytes(width: u32, height: u32) -> Vec<u8> {
    let img = RgbaImage::from_pixel(width, height, Rgba([120, 40, 200, 255]));
    let mut out = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(img)
        .write_to(&mut out, ImageFormat::Png)
        .expect("encode test png");
    out.into_inner()
}

fn tiny_png_base64(width: u32, height: u32) -> String {
    general_purpose::STANDARD.encode(tiny_png_bytes(width, height))
}

fn run_async<F: std::future::Future>(fut: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("build test runtime")
        .block_on(fut)
}

async fn read_http_request(stream: &mut tokio::net::TcpStream) -> (String, String, Vec<u8>) {
    let mut raw = Vec::new();
    let mut buf = [0u8; 4096];
    let header_end;
    loop {
        let n = stream.read(&mut buf).await.expect("read request");
        assert!(n > 0, "unexpected EOF reading headers");
        raw.extend_from_slice(&buf[..n]);
        if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            header_end = pos + 4;
            break;
        }
    }
    let header_str = String::from_utf8_lossy(&raw[..header_end]).into_owned();
    let first_line = header_str.lines().next().unwrap_or("").to_string();
    let content_len = header_str
        .lines()
        .find_map(|line| {
            let (name, val) = line.split_once(':')?;
            if name.trim().eq_ignore_ascii_case("content-length") {
                val.trim().parse::<usize>().ok()
            } else {
                None
            }
        })
        .unwrap_or(0);

    while raw.len() < header_end + content_len {
        let n = stream.read(&mut buf).await.expect("read request body");
        if n == 0 {
            break;
        }
        raw.extend_from_slice(&buf[..n]);
    }
    let body = raw[header_end..raw.len().min(header_end + content_len)].to_vec();
    (first_line, header_str, body)
}

#[test]
fn source_inference_and_defaults_follow_priority() {
    assert_eq!(
        infer_image_source(
            "gemini-2.5-flash-image",
            "https://generativelanguage.googleapis.com/v1beta"
        ),
        "google_image"
    );
    assert_eq!(infer_image_source("drawthings", ""), "automatic1111");
    assert_eq!(
        infer_image_source("", "https://api.arliai.com/v1"),
        "automatic1111"
    );
    assert_eq!(
        infer_image_source("", "https://arliai.com/sd"),
        "automatic1111"
    );
    assert_ne!(
        infer_image_source("", "https://notarliai.com/v1"),
        "automatic1111"
    );
    assert_ne!(
        infer_image_source("", "https://evilarliai.com/v1"),
        "automatic1111"
    );
    assert_eq!(
        infer_image_source("", "http://127.0.0.1:7860"),
        "automatic1111"
    );
    assert_ne!(
        infer_image_source("", "http://drawthings.local:7860"),
        "automatic1111"
    );
    assert_eq!(infer_image_source("grok-imagine-v2", ""), "xai");
    assert_eq!(
        infer_image_source("gemini-2.5-flash-image", ""),
        "gemini_image"
    );
    assert_eq!(infer_image_source("imagen-3.0", ""), "gemini_image");

    let conn = json!({
        "provider": "image_generation",
        "imageGenerationSource": "pollinations"
    });
    assert_eq!(image_source(&conn), "pollinations");
    assert_eq!(image_model(&conn, "pollinations"), None);
    assert_eq!(
        connection_base_url(&conn, "pollinations"),
        "https://image.pollinations.ai"
    );
    assert_eq!(image_extension_from_mime_type("image/jpeg"), "jpg");
    assert_eq!(image_extension_from_mime_type("image/webp"), "webp");
    assert_eq!(image_extension_from_mime_type("image/gif"), "gif");
    assert_eq!(image_extension_from_mime_type("image/png"), "png");
    assert_eq!(merge_prompt("masterpiece", "a cat"), "masterpiece, a cat");
    assert_eq!(merge_prompt("", "a cat"), "a cat");
}

#[test]
fn error_sanitization_redacts_secrets_and_truncates() {
    let raw = format!(
        "Authorization: Bearer sk-secret-1234567890abcdef\n\t{}",
        "x".repeat(400)
    );
    let sanitized = sanitize_error(&raw);
    assert!(!sanitized.contains("sk-secret-1234567890abcdef"));
    assert!(!sanitized.contains('\n'));
    assert!(!sanitized.contains('\t'));
    assert!(sanitized.chars().count() <= 300);
}

#[test]
fn metadata_ssrf_urls_are_blocked() {
    run_async(async {
        let conn = json!({
            "provider": "image_generation",
            "imageGenerationSource": "openai",
            "baseUrl": "http://169.254.169.254/latest/meta-data"
        });
        let err =
            generate_image_with_options(&conn, "test", 512, 512, ImageGenerationOptions::default())
                .await
                .expect_err("metadata URL must be rejected");
        assert!(!err.to_string().is_empty());

        let client = http_client(10).expect("client");
        let dl_err = fetch_image_url(&client, "http://169.254.169.254/latest/meta-data", false)
            .await
            .expect_err("metadata download URL must be rejected");
        assert!(!dl_err.to_string().is_empty());
    });
}

#[test]
fn openai_models_prompts_sizes_and_urls() {
    assert!(is_openai_gpt_image_model("gpt-image-1"));
    assert!(is_openai_gpt_image_model("gpt-image-1-mini"));
    assert!(is_openai_gpt_image_model("gpt-image-1.5"));
    assert!(is_openai_gpt_image_model("gpt-image-2"));
    assert!(is_openai_gpt_image_model("gpt-image-2-pro"));
    assert!(!is_openai_gpt_image_model("dall-e-3"));

    assert!(is_openai_gpt_image_2_model("gpt-image-2"));
    assert!(!supports_openai_transparent_background("gpt-image-2"));
    assert!(supports_openai_transparent_background("gpt-image-1"));
    assert!(supports_openai_transparent_background(
        "gpt-image-1.5-turbo"
    ));

    assert_eq!(
        openai_text_prompt("a castle", Some("blurry, text")),
        "a castle\n\nDo not include: blurry, text."
    );
    assert_eq!(openai_text_prompt("a castle", Some("   ")), "a castle");

    assert_eq!(openai_image_size("dall-e-2", 512, 512), "512x512");
    assert_eq!(openai_image_size("dall-e-2", 640, 512), "1024x1024");
    assert_eq!(openai_image_size("dall-e-3", 1600, 900), "1792x1024");
    assert_eq!(openai_image_size("dall-e-3", 900, 1600), "1024x1792");
    assert_eq!(openai_image_size("gpt-image-1", 1600, 900), "1536x1024");

    // gpt-image-2 scaling invariants
    for (w, h) in [
        (512, 512),
        (4000, 4000),
        (4000, 500),
        (500, 4000),
        (5000, 3000),
    ] {
        let size = openai_image_size("gpt-image-2", w, h);
        let (sw, sh) = size.split_once('x').expect("WxH format");
        let rw: u64 = sw.parse().expect("width");
        let rh: u64 = sh.parse().expect("height");
        assert_eq!(rw % 16, 0, "width {rw} not multiple of 16 for {w}x{h}");
        assert_eq!(rh % 16, 0, "height {rh} not multiple of 16 for {w}x{h}");
        assert!(
            rw * rh <= 3840 * 2160,
            "pixels exceeded max for {w}x{h}: {size}"
        );
        assert!(
            rw <= rh * 3 && rh <= rw * 3,
            "aspect exceeded 3:1 for {w}x{h}: {size}"
        );
    }

    assert_eq!(
        openai_images_url("https://api.openai.com/v1", "generations"),
        "https://api.openai.com/v1/images/generations"
    );
    assert_eq!(
        openai_images_url("https://proxy.example.com/api/v1?x=1", "edits"),
        "https://proxy.example.com/v1/images/edits"
    );
    assert_eq!(
        openai_images_url("https://api.openai.com/v1/images/generations", "edits"),
        "https://api.openai.com/v1/images/edits"
    );
}

#[test]
fn openai_gpt_image_2_http_payload_and_response() {
    let _lock = super::super::PROCESS_ENV_TEST_LOCK.blocking_lock();
    let _env = EnvVarGuard::set(IMAGE_PROVIDER_LOCAL_URLS_ENV, "1");

    run_async(async {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let png_b64 = tiny_png_base64(8, 8);
        let response_b64 = png_b64.clone();

        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.expect("accept");
            let (first_line, headers, body) = read_http_request(&mut stream).await;
            let body_json: Value = serde_json::from_slice(&body).expect("json body");
            let resp_body = json!({ "data": [{ "b64_json": response_b64 }] }).to_string();
            let reply = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                resp_body.len(),
                resp_body
            );
            stream.write_all(reply.as_bytes()).await.expect("write");
            (first_line, headers, body_json)
        });

        let conn = json!({
            "provider": "image_generation",
            "imageGenerationSource": "openai",
            "baseUrl": format!("http://{addr}/v1"),
            "apiKey": "test-openai-key",
            "model": "gpt-image-2"
        });
        let (out_b64, mime) = generate_image_with_options(
            &conn,
            "a red fox",
            512,
            512,
            ImageGenerationOptions {
                negative_prompt: Some("watermark".to_string()),
                transparent_background: true,
                ..Default::default()
            },
        )
        .await
        .expect("openai generation");

        let (first_line, headers, body_json) = server.await.expect("server join");
        assert!(first_line.starts_with("POST /v1/images/generations "));
        assert!(headers
            .to_ascii_lowercase()
            .contains("authorization: bearer test-openai-key"));
        assert_eq!(body_json["model"], "gpt-image-2");
        assert_eq!(body_json["size"], "1024x1024");
        assert_eq!(body_json["output_format"], "png");
        assert!(body_json.get("background").is_none());
        assert_eq!(
            body_json["prompt"],
            "a red fox\n\nDo not include: watermark."
        );
        assert_eq!(out_b64, png_b64);
        assert_eq!(mime, "image/png");
    });
}

#[test]
fn capped_chunked_error_body_returns_provider_error_not_exceeds() {
    let _lock = super::super::PROCESS_ENV_TEST_LOCK.blocking_lock();
    let _env = EnvVarGuard::set(IMAGE_PROVIDER_LOCAL_URLS_ENV, "1");

    run_async(async {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");

        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.expect("accept");
            let _ = read_http_request(&mut stream).await;
            let header = "HTTP/1.1 500 Internal Server Error\r\nTransfer-Encoding: chunked\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\n";
            let _ = stream.write_all(header.as_bytes()).await;
            let chunk = vec![b'E'; 64 * 1024];
            let chunk_header = format!("{:x}\r\n", chunk.len());
            // Send 6 chunks = 384 KiB (> 256 KiB cap)
            for _ in 0..6 {
                if stream.write_all(chunk_header.as_bytes()).await.is_err() {
                    break;
                }
                if stream.write_all(&chunk).await.is_err() {
                    break;
                }
                if stream.write_all(b"\r\n").await.is_err() {
                    break;
                }
            }
            let _ = stream.write_all(b"0\r\n\r\n").await;
        });

        let conn = json!({
            "provider": "image_generation",
            "imageGenerationSource": "openai",
            "baseUrl": format!("http://{addr}/v1"),
            "apiKey": "k",
            "model": "gpt-image-1"
        });
        let err = generate_image_with_options(
            &conn,
            "prompt",
            512,
            512,
            ImageGenerationOptions::default(),
        )
        .await
        .expect_err("expected HTTP 500 provider error");
        let _ = server.await;
        let msg = err.to_string();
        assert!(msg.contains("HTTP 500"), "unexpected error: {msg}");
        assert!(
            !msg.contains("exceeds"),
            "must not report exceeds on error body: {msg}"
        );
        assert_eq!(IMAGE_PROVIDER_ERROR_MAX_BYTES, 256 * 1024);
    });
}

#[test]
fn image_size_caps_allow_over_5_mib_and_reject_over_32_mib() {
    let _lock = super::super::PROCESS_ENV_TEST_LOCK.blocking_lock();
    let _env = EnvVarGuard::set(IMAGE_PROVIDER_LOCAL_URLS_ENV, "1");

    // >5 MiB valid base64 PNG header payload succeeds
    let mut six_mib = vec![0u8; 6 * 1024 * 1024];
    six_mib[..4].copy_from_slice(b"\x89PNG");
    let six_mib_b64 = general_purpose::STANDARD.encode(&six_mib);
    let (encoded, mime) = validated_base64_image(&six_mib_b64, "image/png").expect("6 MiB allowed");
    assert_eq!(mime, "image/png");
    assert_eq!(encoded.len(), six_mib_b64.len());

    // >32 MiB rejected before decoding
    let over_32_mib_b64 = "A".repeat(((IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES + 3) / 3) * 4 + 4);
    let err =
        validated_base64_image(&over_32_mib_b64, "image/png").expect_err("over 32 MiB must fail");
    assert!(err.to_string().contains("exceeds"));

    // HTTP Content-Length > 32 MiB rejected
    run_async(async {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.expect("accept");
            let _ = read_http_request(&mut stream).await;
            let oversized = IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES + 1024;
            let reply = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {oversized}\r\nConnection: close\r\n\r\n"
            );
            let _ = stream.write_all(reply.as_bytes()).await;
        });

        let client = http_client(10).expect("client");
        let err = fetch_image_url(&client, &format!("http://{addr}/huge.png"), true)
            .await
            .expect_err("over 32 MiB HTTP response must fail");
        let _ = server.await;
        assert!(err.to_string().contains("exceeds"));
    });
}

#[test]
fn novelai_prompt_sanitization_and_v4_vs_v45_request_fields() {
    assert!(is_novelai_v4_model("nai-diffusion-4-full"));
    assert!(!is_novelai_v45_model("nai-diffusion-4-full"));
    assert!(is_novelai_v4_model("nai-diffusion-4-5-full"));
    assert!(is_novelai_v45_model("nai-diffusion-4-5-full"));

    let sanitized = prepare_novelai_prompt(
        "“hello” — ‘world’…\u{00A0}日本語\n  line   two  ",
        "nai-diffusion-4-5-full",
        "prompt",
    )
    .expect("sanitize");
    assert_eq!(sanitized, "\"hello\" - 'world'.\nline two");

    // Non-V4 unchanged
    assert_eq!(
        prepare_novelai_prompt("日本語", "nai-diffusion-3", "prompt").expect("v3"),
        "日本語"
    );

    // Unsupported-only fails with 512 T5 hint
    let err = prepare_novelai_prompt("日本語✨", "nai-diffusion-4-5-full", "prompt")
        .expect_err("unsupported chars only");
    assert!(err.to_string().contains("512 T5"));

    // Truncation trims trailing comma/whitespace
    let long_prompt = format!("{}, {}", "a".repeat(1799), "b".repeat(50));
    let truncated =
        prepare_novelai_prompt(&long_prompt, "nai-diffusion-4-5-full", "prompt").expect("truncate");
    assert!(truncated.len() <= 1800);
    assert!(!truncated.ends_with(','));

    // Director canvas padding dimensions
    for (w, h, ew, eh) in [
        (200, 400, 1024, 1536),
        (400, 200, 1536, 1024),
        (300, 300, 1472, 1472),
    ] {
        let ref_b64 = tiny_png_base64(w, h);
        let padded_b64 = pad_novelai_director_reference(&ref_b64).expect("pad");
        let padded_bytes = general_purpose::STANDARD
            .decode(&padded_b64)
            .expect("decode");
        let decoded = image::load_from_memory(&padded_bytes).expect("load padded");
        assert_eq!((decoded.width(), decoded.height()), (ew, eh));
    }

    // V4.5 omits director keys when no references
    let conn = json!({
        "provider": "image_generation",
        "imageGenerationSource": "novelai",
        "defaultParameters": {
            "imageGeneration": {
                "service": "novelai",
                "seed": 42,
                "novelai": {
                    "referenceStrength": 0.75,
                    "referenceFidelity": 0.85
                }
            }
        }
    });
    let no_ref_body = build_novelai_request_body(
        &conn,
        "nai-diffusion-4-5-full",
        "portrait",
        832,
        1216,
        &ImageGenerationOptions::default(),
    )
    .expect("v4.5 no ref");
    assert!(no_ref_body["parameters"]
        .get("director_reference_images")
        .is_none());

    // V4.5 with reference sets fidelity secondary strength = round((1 - 0.85)*100)/100 = 0.15
    let ref_b64 = tiny_png_base64(100, 100);
    let v45_body = build_novelai_request_body(
        &conn,
        "nai-diffusion-4-5-full",
        "portrait",
        832,
        1216,
        &ImageGenerationOptions {
            reference_images: vec![ref_b64.clone()],
            ..Default::default()
        },
    )
    .expect("v4.5 ref");
    assert_eq!(
        v45_body["parameters"]["director_reference_strength_values"],
        json!([0.75])
    );
    assert_eq!(
        v45_body["parameters"]["director_reference_secondary_strength_values"],
        json!([0.15])
    );

    // V4 legacy vibe fields
    let v4_body = build_novelai_request_body(
        &conn,
        "nai-diffusion-4-full",
        "portrait",
        832,
        1216,
        &ImageGenerationOptions {
            reference_images: vec![ref_b64],
            ..Default::default()
        },
    )
    .expect("v4 ref");
    assert_eq!(
        v4_body["parameters"]["reference_information_extracted_multiple"],
        json!([1])
    );
    assert_eq!(
        v4_body["parameters"]["reference_strength_multiple"],
        json!([0.75])
    );
}

#[test]
fn novelai_png_itxt_metadata_and_zip_http_flow() {
    let _lock = super::super::PROCESS_ENV_TEST_LOCK.blocking_lock();
    let _env = EnvVarGuard::set(IMAGE_PROVIDER_LOCAL_URLS_ENV, "1");

    let png = tiny_png_bytes(4, 4);
    let meta_req = json!({ "input": "cat", "model": "nai-diffusion-4-5-full" });
    let injected = inject_png_itxt_metadata(&png, &meta_req);
    assert!(injected
        .windows(b"marinara_novelai_request".len())
        .any(|w| w == b"marinara_novelai_request"));
    assert!(image::load_from_memory(&injected).is_ok());
    // Non-PNG unchanged
    assert_eq!(
        inject_png_itxt_metadata(b"not-a-png", &meta_req),
        b"not-a-png"
    );

    // Build ZIP containing PNG
    let mut zip_buf = Cursor::new(Vec::new());
    {
        let mut writer = ZipWriter::new(&mut zip_buf);
        writer
            .start_file("image_0.png", SimpleFileOptions::default())
            .expect("start_file");
        writer.write_all(&png).expect("write png");
        writer.finish().expect("finish zip");
    }
    let zip_bytes = zip_buf.into_inner();

    run_async(async {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let reply_zip = zip_bytes.clone();

        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.expect("accept");
            let (first_line, headers, body) = read_http_request(&mut stream).await;
            let body_json: Value = serde_json::from_slice(&body).expect("json body");
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/x-zip-compressed\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                reply_zip.len()
            );
            stream
                .write_all(header.as_bytes())
                .await
                .expect("write hdr");
            stream.write_all(&reply_zip).await.expect("write zip");
            (first_line, headers, body_json)
        });

        // Path contains "novelai.net" so NovelAI native endpoint is used against local mock
        let conn = json!({
            "provider": "image_generation",
            "imageGenerationSource": "novelai",
            "baseUrl": format!("http://{addr}/novelai.net"),
            "apiKey": "nai-token",
            "model": "nai-diffusion-4-5-full"
        });
        let (out_b64, mime) = generate_image_with_options(
            &conn,
            "blue sky",
            832,
            1216,
            ImageGenerationOptions::default(),
        )
        .await
        .expect("novelai http");
        let (first_line, headers, body_json) = server.await.expect("server");
        assert!(first_line.starts_with("POST /novelai.net/ai/generate-image "));
        assert!(headers
            .to_ascii_lowercase()
            .contains("authorization: bearer nai-token"));
        assert_eq!(body_json["model"], "nai-diffusion-4-5-full");
        assert_eq!(mime, "image/png");

        let decoded = general_purpose::STANDARD.decode(out_b64).expect("decode");
        assert!(decoded
            .windows(b"marinara_novelai_request".len())
            .any(|w| w == b"marinara_novelai_request"));

        // JSON error body fallback
        let client = http_client(10).expect("client");
        let err = parse_novelai_image_response_with_metadata(
            &client,
            br#"{"message":"quota exceeded"}"#,
            Some("application/json"),
            None,
        )
        .await
        .expect_err("json error");
        assert!(err.to_string().contains("quota exceeded"));
    });
}

#[test]
fn comfyui_reference_slots_placeholder_and_runpod_helpers() {
    let wf = json!({
        "1": { "inputs": { "image": "%reference_image_name%" } },
        "2": { "inputs": { "image": "%reference_image_name_01%" } },
        "3": { "inputs": { "image": "%reference_image_name_2%" } },
        "4": { "inputs": { "image": "%reference_image_name_00% %reference_image_name_abc%" } }
    });
    let tokens = comfy_reference_name_tokens(&wf);
    assert_eq!(
        tokens,
        vec![
            (0, "%reference_image_name%".to_string()),
            (0, "%reference_image_name_01%".to_string()),
            (1, "%reference_image_name_2%".to_string()),
        ]
    );

    let conn = json!({
        "model": "sdxl.safetensors",
        "defaultParameters": {
            "imageGeneration": {
                "service": "comfyui",
                "seed": 123,
                "comfyui": {
                    "steps": 25,
                    "cfgScale": 6.5,
                    "uploadPlaceholderOnMissingReference": true
                }
            }
        }
    });
    let replacements = comfy_replacements(
        &conn,
        "forest",
        1024,
        768,
        &ImageGenerationOptions::default(),
    );
    assert_eq!(
        replacements.get("%reference_image%"),
        Some(&Value::String(
            COMFYUI_PLACEHOLDER_REFERENCE_BASE64.to_string()
        ))
    );
    let replaced = replace_workflow_placeholders(default_comfyui_workflow(), &replacements);
    assert_eq!(replaced["3"]["inputs"]["seed"], json!(123));
    assert_eq!(replaced["3"]["inputs"]["steps"], json!(25));
    assert_eq!(replaced["5"]["inputs"]["width"], json!(1024));
    assert_eq!(replaced["4"]["inputs"]["ckpt_name"], "sdxl.safetensors");

    let mut sub_map = BTreeMap::new();
    sub_map.insert("%prompt%".to_string(), json!("fox"));
    assert_eq!(
        replace_workflow_placeholders(json!("style: %prompt%"), &sub_map),
        json!("style: fox")
    );

    // RunPod validation & extraction
    assert!(validate_runpod_endpoint_id(&json!({"imageEndpointId": "abc_123-xyz"})).is_ok());
    assert!(validate_runpod_endpoint_id(&json!({"imageEndpointId": "../bad"})).is_err());

    let png_b64 = tiny_png_base64(2, 2);
    let extracted = extract_runpod_image(&json!({
        "output": { "images": [{ "data": format!("data:image/png;base64,{png_b64}") }] }
    }))
    .expect("extract")
    .expect("some");
    assert_eq!(extracted.0, png_b64);
    assert_eq!(extracted.1, "image/png");
}

#[test]
fn google_gemini_and_imagen_parsing_and_caps() {
    assert_eq!(
        normalize_google_model("models/google/gemini-2.5-flash-image"),
        "gemini-2.5-flash-image"
    );
    assert_eq!(normalize_google_model("models/imagen-3.0"), "imagen-3.0");

    let png_b64 = tiny_png_base64(2, 2);
    let predict = parse_google_predict_image(&json!({
        "predictions": [{ "bytesBase64Encoded": png_b64, "mimeType": "image/png" }]
    }))
    .expect("predict")
    .expect("some");
    assert_eq!(predict.1, "image/png");

    let gemini = parse_google_generate_content_image(&json!({
        "candidates": [{
            "content": {
                "parts": [
                    { "text": "here you go" },
                    { "inline_data": { "mime_type": "image/png", "data": png_b64 } }
                ]
            }
        }]
    }))
    .expect("gemini")
    .expect("some");
    assert_eq!(gemini.1, "image/png");

    // >32 MiB rejected
    let huge = "A".repeat(((IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES + 3) / 3) * 4 + 4);
    assert!(parse_google_predict_image(&json!({
        "predictions": [{ "bytesBase64Encoded": huge }]
    }))
    .is_err());
}

#[test]
fn automatic1111_url_normalization_and_http_auth_checkpoint() {
    assert_eq!(
        automatic1111_sdapi_url("http://localhost:7860", "txt2img"),
        "http://localhost:7860/sdapi/v1/txt2img"
    );
    assert_eq!(
        automatic1111_sdapi_url(
            "https://api.arliai.com/sdapi/v1/txt2img?foo=1#bar",
            "img2img"
        ),
        "https://api.arliai.com/sdapi/v1/img2img"
    );
    assert_eq!(
        automatic1111_sdapi_url("https://host.example/prefix/sdapi/v1/txt2img", "txt2img"),
        "https://host.example/prefix/sdapi/v1/txt2img"
    );

    run_async(async {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let png_b64 = tiny_png_base64(4, 4);
        let reply_b64 = png_b64.clone();

        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.expect("accept");
            let (first_line, headers, body) = read_http_request(&mut stream).await;
            let body_json: Value = serde_json::from_slice(&body).expect("json body");
            let resp = json!({ "images": [reply_b64] }).to_string();
            let reply = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                resp.len(),
                resp
            );
            stream.write_all(reply.as_bytes()).await.expect("write");
            (first_line, headers, body_json)
        });

        let conn = json!({
            "provider": "image_generation",
            "imageGenerationSource": "automatic1111",
            "baseUrl": format!("http://{addr}"),
            "apiKey": "arliai-secret",
            "model": "ponyDiffusionV6XL.safetensors",
            "defaultParameters": {
                "imageGeneration": {
                    "service": "automatic1111",
                    "seed": 99,
                    "automatic1111": {
                        "clipSkip": 2,
                        "scheduler": "Karras"
                    }
                }
            }
        });
        let (out_b64, mime) = generate_image_with_options(
            &conn,
            "knight",
            512,
            768,
            ImageGenerationOptions::default(),
        )
        .await
        .expect("a1111");

        let (first_line, headers, body_json) = server.await.expect("server");
        assert!(first_line.starts_with("POST /sdapi/v1/txt2img "));
        assert!(headers
            .to_ascii_lowercase()
            .contains("authorization: bearer arliai-secret"));
        assert_eq!(
            body_json["sd_model_checkpoint"],
            "ponyDiffusionV6XL.safetensors"
        );
        assert_eq!(
            body_json["override_settings"]["sd_model_checkpoint"],
            "ponyDiffusionV6XL.safetensors"
        );
        assert_eq!(
            body_json["override_settings"]["CLIP_stop_at_last_layers"],
            json!(2)
        );
        assert_eq!(body_json["scheduler"], "Karras");
        assert_eq!(out_b64, png_b64);
        assert_eq!(mime, "image/png");
    });
}

#[test]
fn stability_xai_nanogpt_openrouter_pollinations_and_reference_helpers() {
    assert!(is_stability_v1_base("https://api.stability.ai/v1"));
    assert!(!is_stability_v1_base("https://api.stability.ai/v2beta"));
    assert_eq!(
        stability_url(
            "https://api.stability.ai/v2beta?x=1",
            "v2beta/stable-image/generate/core"
        ),
        "https://api.stability.ai/v2beta/stable-image/generate/core"
    );
    assert_eq!(normalize_stability_sd3_model("sd3-large"), "sd3.5-large");
    assert_eq!(normalize_stability_sd3_model("sd3-medium"), "sd3.5-medium");
    assert_eq!(
        normalize_stability_v1_engine("sd3.5-large"),
        "stable-diffusion-xl-1024-v1-0"
    );
    assert_eq!(closest_stability_aspect_ratio(1600, 900), "16:9");

    assert_eq!(
        xai_images_url("https://api.x.ai"),
        "https://api.x.ai/v1/images/generations"
    );
    assert_eq!(closest_xai_aspect_ratio(2000, 900), "20:9");

    assert_eq!(
        nanogpt_images_url("https://nano-gpt.com/api/v1"),
        "https://nano-gpt.com/v1/images/generations"
    );
    assert_eq!(
        chat_completions_url("https://openrouter.ai/api/v1?a=1"),
        "https://openrouter.ai/api/v1/chat/completions"
    );

    let poll_url = pollinations_image_url(&json!({}), "red fox", 512, 512, Some("blurry"), 777);
    assert!(poll_url.starts_with("https://image.pollinations.ai/prompt/"));
    assert!(poll_url.contains("width=512&height=512&nologo=true&seed=777&negative=blurry"));

    // Reference image validation
    assert!(decode_reference_image("https://example.com/a.png").is_err());
    let png_b64 = tiny_png_base64(2, 2);
    let data_url = image_data_url(&png_b64);
    assert!(data_url.starts_with("data:image/png;base64,"));

    // parse_image_json finds embedded data URLs in chat-completions style responses
    run_async(async {
        let client = http_client(10).expect("client");
        let parsed = parse_image_json(
            &client,
            &json!({
                "choices": [{
                    "message": {
                        "content": format!("Here is your image: ![img](data:image/png;base64,{png_b64})")
                    }
                }]
            }),
            false,
        )
        .await
        .expect("parse")
        .expect("found");
        assert_eq!(parsed.0, png_b64);
        assert_eq!(parsed.1, "image/png");
    });
}

#[test]
fn comfyui_placeholder_replacement_is_single_pass_and_does_not_reexpand() {
    let mut replacements = BTreeMap::new();
    replacements.insert(
        "%prompt%".to_string(),
        Value::String("hello %negative_prompt%".to_string()),
    );
    replacements.insert(
        "%negative_prompt%".to_string(),
        Value::String("EXPANDED".to_string()),
    );

    let out = replace_workflow_placeholders(
        json!({ "text": "%prompt% / %negative_prompt%" }),
        &replacements,
    );
    assert_eq!(
        out["text"].as_str(),
        Some("hello %negative_prompt% / EXPANDED")
    );
}

#[test]
fn novelai_itxt_metadata_redacts_embedded_reference_images() {
    let png_bytes = general_purpose::STANDARD
        .decode(tiny_png_base64(2, 2))
        .expect("png bytes");
    let secret_ref = "SUPER_SECRET_REF_IMAGE_PAYLOAD_BASE64";
    let request = json!({
        "input": "a fox",
        "model": "nai-diffusion-4-5-full",
        "parameters": {
            "width": 512,
            "height": 512,
            "director_reference_images": [secret_ref, secret_ref],
            "reference_image_multiple": [secret_ref]
        }
    });
    let injected = inject_png_itxt_metadata(&png_bytes, &request);
    let as_text = String::from_utf8_lossy(&injected);
    assert!(
        !as_text.contains(secret_ref),
        "raw reference base64 must not be embedded in iTXt chunk"
    );
    assert!(as_text.contains("\"director_reference_image_count\":2"));
    assert!(as_text.contains("\"reference_image_count\":1"));
}

#[test]
fn image_provider_null_fallbacks_utf8_data_url_stability_sd3_and_gpt_image_2_aspect_invariants() {
    assert_eq!(
        image_source(&json!({
            "imageGenerationSource": null,
            "imageService": "novelai"
        })),
        "novelai"
    );
    assert_eq!(
        image_source(&json!({
            "imageGenerationSource": "",
            "imageService": null,
            "service": "stability"
        })),
        "stability"
    );
    assert_eq!(
        image_model(
            &json!({ "model": "google/gemini-2.5-flash-image" }),
            "google_image"
        )
        .as_deref(),
        Some("gemini-2.5-flash-image")
    );
    assert_eq!(
        validate_runpod_endpoint_id(&json!({
            "imageEndpointId": null,
            "image_endpoint_id": "ep_valid_1"
        }))
        .expect("snake_case fallback"),
        "ep_valid_1"
    );
    let png_b64 = tiny_png_base64(2, 2);
    assert_eq!(
        extract_runpod_image(&json!({
            "output": { "images": [{ "data": null, "base64": png_b64 }] }
        }))
        .expect("runpod parse")
        .expect("runpod image")
        .0,
        png_b64
    );
    assert_eq!(
        parse_google_generate_content_image(&json!({
            "candidates": [{
                "content": {
                    "parts": [{
                        "inlineData": null,
                        "inline_data": { "mimeType": null, "mime_type": "image/png", "data": png_b64 }
                    }]
                }
            }]
        }))
        .expect("google parse")
        .expect("google image")
        .0,
        png_b64
    );

    // Must not panic on non-ASCII UTF-8 bytes
    let data_url = image_data_url("aéé");
    assert!(data_url.starts_with("data:image/png;base64,"));

    assert_eq!(
        normalize_stability_sd3_model("stable-image-core"),
        "sd3.5-large"
    );
    assert_eq!(
        normalize_stability_sd3_model("stable-image-ultra"),
        "sd3.5-large"
    );

    for (w_in, h_in) in [(6144, 2048), (2048, 6144)] {
        let size = openai_image_size("gpt-image-2", w_in, h_in);
        let (ws, hs) = size.split_once('x').expect("WxH");
        let w: u64 = ws.parse().expect("w");
        let h: u64 = hs.parse().expect("h");
        assert_eq!(w % 16, 0);
        assert_eq!(h % 16, 0);
        assert!(w * h <= 3840 * 2160);
        assert!(w <= h * 3 && h <= w * 3, "size {size} violated 3:1 ratio");
    }
}
