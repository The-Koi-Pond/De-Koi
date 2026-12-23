# Image Generation Providers Rust Backend: Behavior Spec

Status: draft 2026-12-23. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the Rust backend behind `src-tauri/src/commands/storage/images/providers/` (replacing `src-tauri/src/commands/storage/images/providers.rs`). It is the only input the builder uses. It describes behavior, contracts, and edge cases — never copy code from the old file.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src-tauri/src/commands/storage/images/providers.rs`

## Neighbors (team-owned; import and reuse, do not reimplement)

From `super::*` (re-exported by `src-tauri/src/commands/storage/images.rs` via `super::shared::*` and `super::*`):

- `crate::error::{AppError, AppResult}`
- `super::codex_subscription::generate_codex_subscription_image`
- `super::{now_millis, percent_encode_component, provider_local_urls_enabled, validate_provider_url_for_request}`
- `super::PROCESS_ENV_TEST_LOCK` (in `#[cfg(test)]`)
- Crates already in `src-tauri/Cargo.toml`: `reqwest`, `serde_json::{json, Map, Value}`, `base64::{engine::general_purpose, Engine}`, `sha2::{Digest, Sha256}`, `zip`, `image`, `tokio`, `marinara_security::redact_sensitive_text`, `std::time::Duration`

## Public Interface (`pub(crate)`, re-exported from `providers/mod.rs`)

`images.rs` imports and re-exports exactly these 9 items:

1. `pub(crate) struct ImageGenerationOptions` (`Clone, Debug`):
   - `pub(crate) negative_prompt: Option<String>` (default `None`)
   - `pub(crate) reference_images: Vec<String>` (default empty)
   - `pub(crate) transparent_background: bool` (default `false`)
   - `pub(crate) apply_prompt_defaults: bool` (default `true`)
   - Implements `Default` with the above defaults.
2. `pub(crate) async fn generate_image_with_connection(connection: &Value, prompt: &str, width: u64, height: u64) -> AppResult<(String, String)>`
   - Delegates to `generate_image_with_options(connection, prompt, width, height, ImageGenerationOptions::default())`.
   - Return tuple is `(standard_base64_image, normalized_mime_type)`.
3. `pub(crate) async fn generate_image_with_options(connection: &Value, prompt: &str, width: u64, height: u64, options: ImageGenerationOptions) -> AppResult<(String, String)>`
4. `pub(crate) fn image_source(connection: &Value) -> String`
5. `pub(crate) fn image_model(connection: &Value, source: &str) -> Option<String>`
6. `pub(crate) fn connection_base_url(connection: &Value, source: &str) -> String`
7. `pub(crate) fn automatic1111_sdapi_url(base: &str, endpoint: &str) -> String`
8. `pub(crate) fn image_extension_from_mime_type(mime_type: &str) -> &'static str`
9. `pub(crate) fn is_openai_gpt_image_model(model: &str) -> bool`

---

## Part 1: Core Routing, Source Inference, Defaults, Limits, Security & Transport (`core.rs`)

### Limits & Constants

- Error body cap: `256 * 1024` bytes (`IMAGE_PROVIDER_ERROR_MAX_BYTES`).
- JSON envelope cap: `48 * 1024 * 1024` bytes (`IMAGE_PROVIDER_JSON_ENVELOPE_MAX_BYTES`).
- Raw/decoded image cap: `32 * 1024 * 1024` bytes (`IMAGE_PROVIDER_RAW_IMAGE_MAX_BYTES`).
- Local URL override env flag: `"IMAGE_PROVIDER_LOCAL_URLS_ENABLED"`.
- Default generation HTTP timeout: `300` seconds.
- RunPod/ComfyUI max reference images: `4`.
- 1x1 transparent PNG placeholder base64 for ComfyUI missing references: `"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII="`.

### Default Base URLs (`connection_base_url(connection, source)`)

If `connection["baseUrl"]` is a non-empty string (after trim check), use it with trailing `/` stripped. Otherwise use the default for `source` (also no trailing `/`):

| `source`                            | Default base URL                                   |
| ----------------------------------- | -------------------------------------------------- |
| `"stability"`                       | `https://api.stability.ai/v2beta`                  |
| `"togetherai"`                      | `https://api.together.xyz/v1`                      |
| `"novelai"`                         | `https://image.novelai.net`                        |
| `"openrouter"` \| `"gemini_image"`  | `https://openrouter.ai/api/v1`                     |
| `"google_image"`                    | `https://generativelanguage.googleapis.com/v1beta` |
| `"xai"`                             | `https://api.x.ai/v1`                              |
| `"pollinations"`                    | `https://image.pollinations.ai`                    |
| `"horde"`                           | `https://stablehorde.net/api/v2`                   |
| `"automatic1111"` \| `"drawthings"` | `http://localhost:7860`                            |
| `"comfyui"`                         | `http://127.0.0.1:8188`                            |
| `"runpod_comfyui"`                  | `https://api.runpod.ai/v2`                         |
| `"nanogpt"`                         | `https://nano-gpt.com/api/v1`                      |
| `"blockentropy"`                    | `https://api.blockentropy.ai`                      |
| anything else                       | `https://api.openai.com/v1`                        |

### Source Inference (`image_source` & `infer_image_source`)

`image_source(connection)`:

- Reads explicit source from `imageGenerationSource`, falling back to `imageService`, then `service` (trimmed).
- Reads `model` (trimmed) and `baseUrl` (trimmed).
- Passes `(if explicit.is_empty() { model } else { explicit }, base_url)` to `infer_image_source`.

`infer_image_source(model_or_source, base_url)` (case-insensitive matching):

1. Exact match on `model_or_source`:
   - `"openai"`, `"stability"`, `"togetherai"`, `"novelai"`, `"pollinations"`, `"horde"`, `"blockentropy"`, `"openrouter"`, `"xai"`, `"comfyui"`, `"automatic1111"`, `"runpod_comfyui"`, `"gemini_image"`, `"google_image"`, `"nanogpt"`, `"codex_subscription"` → return as-is.
   - `"drawthings"` → return `"automatic1111"`.
2. URL/model heuristics in exact priority order:
   - `url` contains `"generativelanguage.googleapis.com"` → `"google_image"` (must win over generic gemini/imagen fallback).
   - `url` contains `"nano-gpt.com"` → `"nanogpt"`.
   - `url` contains `"openrouter.ai"` → `"openrouter"`.
   - `url` contains `"api.x.ai"` or `"x.ai"` → `"xai"`.
   - `(model starts with "grok-" && contains "image")` or `(model contains "grok" && contains "imagine")` → `"xai"`.
   - `model` starts with `"dall-e"` or `"gpt-image"`, or `url` contains `"openai.com"` → `"openai"`.
   - `model` starts with `"sd3"`, or `url` contains `"stability.ai"` → `"stability"`.
   - `model` contains `"nai-diffusion"`, or `url` contains `"novelai.net"` → `"novelai"`.
   - `model == "pollinations"` or `url` contains `"pollinations.ai"` → `"pollinations"`.
   - `model` contains `"black-forest"` or `"flux"`, or `url` contains `"together.xyz"` → `"togetherai"`.
   - `url` contains `"stablehorde.net"` → `"horde"`.
   - `url` contains `"blockentropy"` → `"blockentropy"`.
   - `url` contains `":8188"` or `"comfyui"` → `"comfyui"`.
   - `url` contains `"runpod.ai"` → `"runpod_comfyui"`.
   - Parsed URL host is `"arliai.com"` or ends with `".arliai.com"` (strict host check so `notarliai.com` / `evilarliai.com` do NOT match), OR URL path contains `"/sdapi/v1"` → `"automatic1111"`.
   - `url` contains `":7860"` and does NOT contain `"drawthings"` → `"automatic1111"`.
   - `(model contains "gemini" && contains "image")` or `model contains "imagen"` → `"gemini_image"`.
   - Fallback → `"openai"`.

### Model Resolution (`image_model(connection, source)`)

If `source` is empty, treat as `"openai"`. Filter out whitespace-only strings (`None`).

- `"pollinations"` → `None`.
- `"stability"` → if `is_stability_v1_base(&base)` then `Some(normalize_stability_v1_engine(raw_model))`, else `Some(connection_model(connection, "stable-image-core"))`.
- `"automatic1111" | "drawthings" | "horde" | "comfyui" | "runpod_comfyui"` → configured trimmed non-empty `connection["model"]` or `None`.
- `"novelai"` → if `base` (lowercased) contains `"novelai.net"` then default `"nai-diffusion-4-5-full"`, else default `"google/gemini-2.5-flash-image"`.
- `"openrouter" | "gemini_image"` → default `"google/gemini-2.5-flash-image"`.
- `"xai"` → default `"grok-2-image"`.
- `"togetherai"` → default `"black-forest-labs/FLUX.1-schnell-Free"`.
- `"nanogpt" | "openai" | "blockentropy"` → default `"gpt-image-1"`.
- anything else → configured trimmed non-empty `connection["model"]` or `None`.

### Entrypoint Dispatch (`generate_image_with_options`)

1. Require `connection["provider"] == Some("image_generation")`, else `AppError::invalid_input("Selected connection is not an image-generation connection")`.
2. Resolve `source = image_source(connection)`.
3. Unless `source == "codex_subscription"`, validate `connection_base_url(connection, &source)` via `validate_provider_url_for_request(&base, local_urls_allowed, "IMAGE_PROVIDER_LOCAL_URLS_ENABLED")`, where `local_urls_allowed` is `provider_local_urls_enabled("IMAGE_PROVIDER_LOCAL_URLS_ENABLED") || matches!(source, "automatic1111" | "drawthings" | "comfyui")`.
4. Dispatch:
   - `"pollinations"` → Pollinations
   - `"stability"` → Stability
   - `"automatic1111" | "drawthings"` → AUTOMATIC1111
   - `"comfyui"` → ComfyUI
   - `"runpod_comfyui"` → RunPod ComfyUI
   - `"horde"` → Stable Horde
   - `"novelai"` → NovelAI
   - `"openrouter" | "gemini_image"` → Chat-completions image generation
   - `"google_image"` → Native Google AI Studio (Gemini / Imagen)
   - `"codex_subscription"` → `super::codex_subscription::generate_codex_subscription_image(prompt, width, height, options.negative_prompt.as_deref(), options.transparent_background, &options.reference_images)`
   - `"xai"` → xAI
   - `"openai" | "togetherai" | "nanogpt" | "blockentropy" | ""` → OpenAI-compatible family (routing `nanogpt` and `togetherai` to their dedicated handlers)
   - anything else → `AppError::invalid_input(format!("Unsupported image generation service: {other}"))`.

### Shared Defaults, Prompt Merging, Transport, Sanitization & Image Validation

- `defaultParameters` may be a JSON string (parsed with `serde_json::from_str`) or a JSON object. `imageGeneration` profile is read from it when `profile["service"] == service`.
- `resolve_seed(connection)`: reads `defaultParameters.imageGeneration.seed` as `i64`; if `>= 0`, uses it as `u64`; otherwise `now_millis() as u64 % 4_294_967_295`.
- `merge_prompt(prefix, prompt)`: trims both; if either is empty returns the other; otherwise `"{prefix}, {prompt}"`.
- `sanitize_error(text)`: runs `marinara_security::redact_sensitive_text(text)`, replaces `\n`/`\r`/`\t` with space, collapses whitespace to single spaces, truncates to 300 Unicode chars.
- `http_client(timeout_secs)`: builds `reqwest::Client` with `.timeout(Duration::from_secs(timeout_secs))`; build errors return `AppError::new("image_client_error", sanitize_error(&err.to_string()))`.
- `bearer(req, api_key)`: adds `.bearer_auth(api_key)` only if `api_key.trim()` is non-empty.
- Bounded response reading:
  - `read_capped_error_body`: streams chunks up to `256 KiB`; if truncated, appends `" [truncated]"`. Non-2xx responses MUST return `AppError::new("image_provider_error", format!("{provider} returned HTTP {status}: {}", sanitize_error(&text)))` — never an "exceeds" error even on huge/chunked error bodies.
  - `read_limited_response_bytes(response, max_bytes)`: checks `content_length() > max_bytes` upfront and also enforces `body.len() + chunk.len() > max_bytes` while streaming chunks. Overflow returns `AppError::new("image_response_error", format!("Image provider response exceeds {max_bytes} bytes"))`.
  - `response_json(response, provider)`: enforces `48 MiB` cap, parses JSON (`"image_response_error"` on invalid JSON).
  - `response_bytes(response, provider)` & `image_response_base64(response, provider)`: enforce `32 MiB` cap; `image_response_base64` normalizes MIME and base64-encodes.
- Base64 & MIME normalization:
  - Magic-byte detection: PNG (`\x89PNG`), JPEG (`\xFF\xD8\xFF`), WEBP (`len >= 12`, `RIFF`..`WEBP`), GIF (`GIF87a` / `GIF89a`).
  - Supported declared MIME types (stripped of `;...` params, lowercased): `image/png`, `image/jpeg`/`image/jpg` → `"image/jpeg"`, `image/webp`, `image/gif`.
  - Normalized MIME prefers detected magic bytes, then supported declared MIME, else `"image/png"`.
  - `image_extension_from_mime_type`: `"jpg"` (contains `jpeg`/`jpg`), `"webp"`, `"gif"`, else `"png"`.
  - `validated_base64_image(base64, mime)`: checks estimated decoded size against `32 MiB` BEFORE decoding; strips whitespace; rejects empty data (`"image_response_error"`); decodes standard base64; verifies decoded bytes non-empty and `<= 32 MiB`; returns `(re-encoded standard base64, normalized mime)`.
  - `decode_reference_image(reference)`: rejects `http://`/`https://` URLs with `AppError::invalid_input("Reference images for this provider must be base64 image data")`; strips optional `data:<mime>;base64,` prefix; strips whitespace; rejects empty or invalid base64 (`invalid_input`); uses declared `image/...` MIME if `data:` prefix was present, else magic-byte detection (`image/png` fallback).
  - `image_data_url(value)`: if trimmed starts with `data:`, `http://`, or `https://`, returns as-is; else detects MIME from first 128 non-whitespace base64 chars (fallback `image/png`) and returns `data:{mime};base64,{trimmed}`.
- `fetch_image_url(client, url, allow_private_or_reserved)`: validates download URL via `validate_provider_url_for_request(url, allow_private_or_reserved || provider_local_urls_enabled("IMAGE_PROVIDER_LOCAL_URLS_ENABLED"), "IMAGE_PROVIDER_LOCAL_URLS_ENABLED")`, then GETs and runs `image_response_base64(response, "image URL")`.
- `parse_image_json(client, json, allow_private_or_reserved_downloads)`:
  1. Checks `/data/0/b64_json` (non-empty string) → `validated_base64_image(b64, "image/png")`.
  2. Checks `/data/0/url` (non-empty string): if `data:image/...` → `strip_data_url` + `validated_base64_image`; else `fetch_image_url`.
  3. Recursively walks `json` (`find_image_string`) looking for `data:image/...` strings or embedded `data:image/...` / `http(s)://...` URLs containing `.png`/`.jpg`/`.jpeg`/`.webp`/`.gif` (delimited by whitespace, `)`, `"`, `'`, or `<` for http URLs). Handles `data:image/` or fetches HTTP image URL.
  4. Otherwise `Ok(None)`.

---

## Part 2: OpenAI-Compatible Family, xAI, NanoGPT, Together, OpenRouter/Chat (`openai_compat.rs`)

### OpenAI / BlockEntropy (`openai`, `blockentropy`, `""`)

- `is_openai_gpt_image_model(model)`: lowercased trimmed equals or starts with `"gpt-image-1"`, `"gpt-image-1-"`, `"gpt-image-1.5"`, `"gpt-image-1.5-"`, `"gpt-image-2"`, `"gpt-image-2-"`.
- `is_openai_gpt_image_2_model(model)`: `"gpt-image-2"` or starts with `"gpt-image-2-"`.
- `supports_openai_transparent_background(model)`: `"gpt-image-1"`, `"gpt-image-1-"`, `"gpt-image-1.5"`, `"gpt-image-1.5-"` (NOT `gpt-image-2`).
- `openai_text_prompt(prompt, negative_prompt)`: trims both; if negative is non-empty, returns `"{prompt}\n\nDo not include: {negative}."`.
- `openai_image_size(model, width, height)`:
  - `dall-e-2`: `{width}x{height}` if square and `256 | 512 | 1024`, else `"1024x1024"`.
  - `dall-e-3`: ratio (`width / height.max(1)`) `> 1.12` → `"1792x1024"`, `< 0.88` → `"1024x1792"`, else `"1024x1024"`.
  - `gpt-image-2`: clamp aspect ratio to `[1/3, 3.0]` (min 1px each), scale up if pixels `< 1024*1024`, scale down if pixels `> 3840*2160`, round both up to multiple of `16`, re-clamp aspect ratio to `<= 3:1` by rounding the oversized axis down to multiple of `16` (min 16), and if `w*h > 3840*2160` scale both down rounding down to multiple of `16` (min 16).
  - `gpt-image-1` / `1.5`: ratio `> 1.12` → `"1536x1024"`, `< 0.88` → `"1024x1536"`, else `"1024x1024"`.
  - Other models: `"{width}x{height}"`.
- `openai_images_url(base, endpoint)` (`"generations"` or `"edits"`):
  - Parses URL; if path ends with `/images/generations`, `/images/edits`, or `/images/variations`, replaces from `/images/` onward with `/images/{endpoint}`.
  - Else if path is empty or `/` → `/v1/images/{endpoint}`.
  - Else if path ends with `/api/v1` → strip `/api/v1` and append `/v1/images/{endpoint}`.
  - Else if path ends with `/api` → strip `/api` and append `/v1/images/{endpoint}`.
  - Else append `/images/{endpoint}`. Strips query & fragment.
- Request:
  - Default model: `"gpt-image-1"`. Timeout: 300s. Bearer auth.
  - If `is_openai_gpt_image_model(&model)` AND `!options.reference_images.is_empty()`:
    - Multipart POST to `openai_images_url(&base, "edits")` with text fields `prompt`, `n="1"`, `size`, `output_format="png"`, optional `background="transparent"` (if `transparent_background && supports_openai_transparent_background`), optional `model` (if non-empty), and up to 16 `image[]` parts (`reference-{i+1}.{ext}` with decoded bytes & MIME).
  - Otherwise:
    - JSON POST to `openai_images_url(&base, "generations")` with `model`, `prompt`, `n: 1`, `size`.
    - If `uses_gpt_image_api`: adds `output_format: "png"` and optional `background: "transparent"`.
    - Else: adds `response_format: "b64_json"`.
  - Parse via `parse_image_json(&client, &json, false)`; if `None`, `AppError::new("image_response_error", format!("{source} returned no image data"))`.

### xAI (`xai`)

- Default model: `"grok-2-image"`. Timeout: 300s. Bearer auth.
- URL (`xai_images_url`): if ends with `/images/generations`, keep; else if ends with `/v1`, append `/images/generations`; else append `/v1/images/generations`.
- Payload: `{ model, prompt, n: 1, aspect_ratio, response_format: "b64_json" }`.
- `closest_xai_aspect_ratio`: nearest by `|candidate - width/height.max(1)|` among `1:1`, `16:9`, `9:16`, `4:3`, `3:4`, `3:2`, `2:3`, `2:1`, `1:2`, `19.5:9`, `9:19.5`, `20:9`, `9:20`.
- Parse via `parse_image_json`; if `None`, `"xAI returned no image data"`.

### NanoGPT (`nanogpt`)

- Default model: `"gpt-image-1"`. Timeout: 300s. Bearer auth.
- URL (`nanogpt_images_url`): ends with `/images/generations` → keep; ends with `/api/v1` → strip `/api/v1` + `/v1/images/generations`; ends with `/v1` → + `/images/generations`; ends with `/api` → strip `/api` + `/v1/images/generations`; else + `/images/generations`.
- Size: `openai_image_size` if `is_openai_gpt_image_model(&model)`, else `"{width}x{height}"`.
- Payload: `prompt`, `model`, `n: 1`, `size`, `response_format: "b64_json"`, optional trimmed non-empty `negative_prompt`, `kontext_max_mode: true` if lowercased model contains `"flux-kontext"`.
- References: 1 reference → `imageDataUrl: image_data_url(ref)`; 2+ references → `imageDataUrls: [...]`.
- Parse via `parse_image_json`; if `None`, `"NanoGPT returned no image data"`.

### Together AI (`togetherai`)

- Default model: `"black-forest-labs/FLUX.1-schnell-Free"`. Timeout: 300s. Bearer auth.
- POST `{base}/images/generations` with `prompt`, `model`, `n: 1`, `width`, `height`, `response_format: "b64_json"`, optional trimmed non-empty `negative_prompt`.
- Parse via `parse_image_json`; if `None`, `"Together AI returned no image data"`.

### OpenRouter / Chat Completions (`openrouter`, `gemini_image`, and non-`novelai.net` NovelAI fallback)

- Default model: `"google/gemini-2.5-flash-image"`. Timeout: 300s. Bearer auth.
- URL (`chat_completions_url`): parses URL; appends `/chat/completions` if path doesn't end with `/chat/completions`; clears query/fragment.
- Negative prompt: if non-empty trimmed, appends `"\n\nAvoid in the image: {negative}"` to `prompt`.
- Message `content`: plain string if no `reference_images`; otherwise array of `{ "type": "image_url", "image_url": { "url": image_data_url(img) } }` followed by `{ "type": "text", "text": prompt }`.
- `modalities`: `["image"]` if lowercased model starts with `black-forest-labs/`, `sourceful/`, or `recraft/`; otherwise `["image", "text"]`.
- `image_config.aspect_ratio`: nearest among `21:9`, `16:9`, `3:2`, `5:4`, `4:3`, `1:1`, `3:4`, `4:5`, `2:3`, `9:16`.
- Payload: `{ model, messages: [{ role: "user", content }], modalities, stream: false, image_config: { aspect_ratio } }`.
- Parse via `parse_image_json`; if `None`, `"{source} returned no image data"`.

---

## Part 3: Native Google AI Studio (`google.rs`)

- Provider name: `"google_image"`. Auth header: `x-goog-api-key` (NOT Bearer). Timeout: 300s.
- Model normalization: default `"gemini-2.5-flash-image"`, trim, strip leading `"models/"`, then strip leading `"google/"`.
- Negative prompt: if non-empty trimmed, appends `"\n\nAvoid in the image: {negative}"`.
- **Imagen path** (lowercased model contains `"imagen"`):
  - Logs to `eprintln!` if reference images were passed (ignored).
  - POST `{base}/models/{model}:predict` with `{ instances: [{ prompt }], parameters: { sampleCount: 1, aspectRatio } }` where `aspectRatio` is nearest among `1:1`, `16:9`, `9:16`, `4:3`, `3:4`.
  - Response parser (`parse_google_predict_image`): reads `/predictions/0/bytesBase64Encoded` and optional `mimeType` (default `"image/png"`), validates via `validated_base64_image`. If `None` → `"Google Imagen returned no image data"`.
- **Gemini `generateContent` path** (all other models):
  - `parts`: each decoded reference image as `{ inlineData: { mimeType, data } }`, followed by `{ text: prompt }`.
  - `generationConfig`: `{ responseModalities: ["TEXT", "IMAGE"] }`. If lowercased model contains `"gemini-3"`, also adds `imageConfig: { aspectRatio, imageSize: "1K" }` where `aspectRatio` is nearest among `21:9`, `16:9`, `3:2`, `4:3`, `5:4`, `1:1`, `4:5`, `3:4`, `2:3`, `9:16`.
  - POST `{base}/models/{model}:generateContent` with `{ contents: [{ role: "user", parts }], generationConfig }`.
  - Response parser (`parse_google_generate_content_image`): scans `/candidates/0/content/parts` for `inlineData` or `inline_data` with non-empty `data` and optional `mimeType`/`mime_type` (default `"image/png"`), validates via `validated_base64_image`.
  - If `None`: inspects `/candidates/0/finishReason` (fallback `/promptFeedback/blockReason`, fallback `"none"`) and optional `/candidates/0/content/parts/0/text` (sanitized), returning `AppError::new("image_response_error", format!("Gemini returned no image (finishReason: {reason}). The model may have refused the prompt or replied with text only.{text}"))`.

---

## Part 4: Stability AI (`stability.rs`)

- `is_stability_v1_base(base)`: URL path segments contain `"v1"` and NOT `"v2beta"` (fallback string check `contains("/v1") && !contains("/v2beta")`).
- `stability_url(base, target_path)`: strips from `"v1"` or `"v2beta"` onward in URL path (preserving any earlier prefix), appends `target_path`, clears query/fragment.
- `normalize_stability_sd3_model(model)`: default `"sd3.5-large"`; maps `"sd3-large"` → `"sd3.5-large"`, `"sd3-large-turbo"` → `"sd3.5-large-turbo"`, `"sd3-medium"` → `"sd3.5-medium"`, else trimmed raw.
- `normalize_stability_v1_engine(model)`: if empty, starts with `sd3` or `stable-image`, or contains `/`, returns `"stable-diffusion-xl-1024-v1-0"`, else trimmed raw.
- `closest_stability_aspect_ratio`: nearest among `21:9`, `16:9`, `3:2`, `5:4`, `1:1`, `4:5`, `2:3`, `9:16`, `9:21`.
- **v1 path**:
  - POST `{stability_url(base, "v1/generation/{engine}/text-to-image")}` with Bearer auth, `Accept: application/json`, JSON `{ text_prompts: [{ text: prompt, weight: 1 }, optional { text: negative, weight: -1 }], cfg_scale: 7, height, width, samples: 1, steps: 30 }`.
  - Extracts first `artifacts[*].base64` → `validated_base64_image(b64, "image/png")`; if missing → `"Stability returned no image data"`.
- **v2beta path**:
  - Default model `"stable-image-core"`.
  - If no reference images and lowercased model is `"stable-image-ultra"` or `"ultra"` → endpoint `v2beta/stable-image/generate/ultra`, no `model`/`mode` field.
  - Else if no reference images and `"stable-image-core"` or `"core"` → endpoint `v2beta/stable-image/generate/core`, no `model`/`mode` field.
  - Else → endpoint `v2beta/stable-image/generate/sd3`, `model = normalize_stability_sd3_model(&model)`, `mode = "text-to-image"`.
  - Multipart form: `prompt`, `output_format="png"`, optional trimmed `negative_prompt`, optional `model`/`mode`, `aspect_ratio`.
  - If first reference image exists: decode it and add `image` part (`reference.{ext}`), `strength="0.5"`, `mode="image-to-image"`.
  - POST with Bearer auth and `Accept: image/*`, parse via `image_response_base64(response, "stability")`.

---

## Part 5: NovelAI (`novelai.rs`)

- If lowercased `base` does NOT contain `"novelai.net"`, delegate to `generate_chat_image`.
- Default model: `"nai-diffusion-4-5-full"`. Timeout: 300s. Bearer auth.
- `is_novelai_v4_model`: lowercased trimmed starts with `"nai-diffusion-4"`.
- `is_novelai_v45_model`: lowercased trimmed starts with `"nai-diffusion-4-5"`.
- Defaults from `defaultParameters.imageGeneration.novelai` (when `service == "novelai"`):
  - `promptPrefix` (`""`), `negativePromptPrefix` (`""`) — applied only when `options.apply_prompt_defaults` is true.
  - `sampler` (`"k_euler_ancestral"`), `noiseSchedule` (`"karras"`), `steps` (`28`, `1..=150`), `promptGuidance` (`6.0`, `0.0..=30.0`), `promptGuidanceRescale` (`0.0`, `0.0..=1.0`), `undesiredContentPreset` (`0`, `0..=4`), `referenceStrength` (`0.6`, `0.0..=1.0`), `referenceFidelity` (`1.0`, `0.0..=1.0`).
- V4/V4.5 prompt sanitization (`prepare_novelai_prompt`):
  - Non-V4 models: return unchanged.
  - V4/V4.5: map curly single quotes `\u{2018}..\u{201B}` → `'`, curly double quotes `\u{201C}..\u{201F}` → `"`, dashes `\u{2010}..\u{2015}` & `\u{2212}` → `-`, `\u{00A0}` → `' '`, `\u{2026}` → `'.'`, preserve `\t`/`\n`/`\r` and printable ASCII `0x20..=0x7E`, replace all other chars with `' '`. Collapse whitespace within each `\n`-separated line, trim overall.
  - If original trimmed was non-empty and sanitized is empty → `AppError::invalid_input` mentioning `"NovelAI {field_name} contains only unsupported V4/V4.5 prompt characters."` plus the V4 512 T5 token hint.
  - Truncate to `1800` chars; if truncated, trim trailing `,`, space, `\n`, `\r`, `\t`.
- Request JSON posted to `{base}/ai/generate-image`:
  - `{ input: prompt, model, action: "generate", parameters }`.
  - Base `parameters`: `width`, `height`, `n_samples: 1`, `ucPreset`, `negative_prompt`, `seed`, `scale`, `steps`, `sampler`, optional non-empty `noise_schedule`.
  - When `is_v4`: also adds `cfg_rescale`, `params_version: 3`, `v4_prompt` & `v4_negative_prompt` (`{ caption: { base_caption, char_captions: [] }, use_coords: false, use_order: true }`), and applies reference images:
    - **V4.5 (`is_novelai_v45_model`)**: if `reference_images` is empty, omit all reference keys. Otherwise pad each reference onto the closest of `[(1024, 1536), (1536, 1024), (1472, 1472)]` by `|ln(cw/ch) - ln(w/h)|` (Lanczos3 fit-inside, centered on opaque black `Rgba([0,0,0,255])`, encoded as PNG base64). Set `director_reference_images`, `director_reference_descriptions` (`{ caption: { base_caption: "character&style", char_captions: [] }, legacy_uc: false }`), `director_reference_information_extracted` (`[1.0; n]`), `director_reference_strength_values` (`[strength; n]`), `director_reference_secondary_strength_values` (`[((1.0 - fidelity) * 100.0).round() / 100.0; n]`).
    - **V4 (non-4.5)**: decode each reference to raw base64 and set `reference_image_multiple`, `reference_information_extracted_multiple` (`[1; n]`), `reference_strength_multiple` (`[strength; n]`).
- Response parsing (`parse_novelai_image_response_with_metadata`):
  - If bytes start with `"PK"` or `content_type` contains `"zip"`: open ZIP archive, take first non-directory entry, enforce `32 MiB` limit on both `file.size()` and actual read bytes (`take(limit + 1)`), inject PNG `iTXt` chunk if PNG and `metadata_request` is `Some`, return `normalized_image_bytes(image, None)`.
  - Else if bytes have PNG/JPEG/WEBP/GIF magic bytes: inject PNG `iTXt` chunk if PNG and `metadata_request` is `Some`, return `normalized_image_bytes(bytes, Some(content_type))`.
  - Else if bytes parse as JSON: try `parse_image_json`; if `None`, check `image_provider_json_error` (`/error/message`, `/error`, `/message`, `/detail`, or `errors[*].message` / `errors[*]`) and return `AppError::new("image_provider_error", format!("NovelAI returned no image data: {}", sanitize_error(&err)))`.
  - Else `AppError::new("image_response_error", "Could not parse NovelAI image response")`.
- PNG `iTXt` metadata injection:
  - Keyword: `"marinara_novelai_request"`.
  - Payload JSON: `{ "source": "marinara-engine", "provider": "novelai", "request": request }`.
  - Uncompressed UTF-8 `iTXt` chunk (`keyword + [0, 0, 0, 0, 0] + text_bytes`) with standard IEEE CRC-32, inserted right before the first `IDAT` or `IEND` chunk. On non-PNG or malformed PNG, return original bytes unchanged.

---

## Part 6: ComfyUI & RunPod ComfyUI (`comfyui.rs`)

- Comfy defaults from `defaultParameters.imageGeneration.comfyui` (when `service == "comfyui"`):
  - `promptPrefix` (`""`), `negativePromptPrefix` (`""`), `sampler` (`"euler_ancestral"`), `scheduler` (`"normal"`), `steps` (`20`, `1..=150`), `cfgScale` (`7.0`, `0.0..=30.0`), `denoisingStrength` (`1.0`, `0.0..=1.0`), `clipSkip` (`Option<u64>`, only kept if in `1..=12`), `uploadPlaceholderOnMissingReference` (`false`).
- Default workflow (when `comfyuiWorkflow` is absent/empty in local ComfyUI): standard 7-node workflow (`3` KSampler, `4` CheckpointLoaderSimple `%model%`, `5` EmptyLatentImage `%width%`/`%height%`, `6` CLIPTextEncode `%prompt%`, `7` CLIPTextEncode `%negative_prompt%`, `8` VAEDecode, `9` SaveImage `filename_prefix: "marinara"`).
- Placeholder replacement (`comfy_replacements` + `replace_workflow_placeholders`):
  - Exact string match replaces the JSON `Value` with its typed value (preserving numbers); substring match stringifies and replaces inside the string.
  - Tokens: `%prompt%`, `%negative_prompt%`, `%width%`, `%height%`, `%seed%`, `%steps%`, `%cfg%`, `%cfg_scale%`, `%scale%`, `%sampler%`, `%scheduler%`, `%denoise%`, `%denoising_strength%`, `%clip_skip%` (`0` if `None`), optional `%model%` (only if non-empty `connection["model"]`).
  - Reference image base64 tokens: if `reference_images` is empty and `upload_placeholder_on_missing_reference` is true, use `[COMFYUI_PLACEHOLDER_REFERENCE_BASE64]`. For up to 4 references, set `%reference_image_01%`..`%reference_image_04%` (and `%reference_image%` for index 0) using `reference_base64(r).unwrap_or_else(|_| image_data_url(r))`.
- Reference upload tokens (`comfy_reference_name_tokens`):
  - Recursively scans workflow strings for `%reference_image_name%` (slot 0) and `%reference_image_name_<digits>%` where parsed `index > 0` (slot `index - 1`, ignoring `00` or non-digits). Sorted by `(slot_index, token)`.
  - For each unique slot, uploads once to POST `{base}/upload/image` (multipart `image` named `marinara-ref-{first 16 chars of URL_SAFE_NO_PAD sha256}.{ext}`, `overwrite="true"`), reads `json["name"]`, and inserts token → filename into `replacements`. Missing slot uses placeholder only if `upload_placeholder_on_missing_reference` is true.
- **Local ComfyUI (`comfyui`)**:
  - POST `{base}/prompt` with `{ prompt: prompt_json }` (240s client). Requires `prompt_id`.
  - Polls GET `{base}/history/{prompt_id}` up to 120 times with 1s sleep. Looks for first image in `history[prompt_id].outputs[*].images[0]`.
  - Downloads `{base}/view?filename=...&subfolder=...&type=...` (default `type="output"`) via `fetch_image_url(&client, &url, true)`.
  - Timeout → `AppError::new("image_timeout", "ComfyUI did not finish image generation before the timeout")`.
- **RunPod ComfyUI (`runpod_comfyui`)**:
  - Requires `imageEndpointId` (or `image_endpoint_id`), validated to contain only ASCII alphanumeric, `_`, `-` (`invalid_input` otherwise).
  - Requires non-empty `comfyuiWorkflow` JSON (`invalid_input` otherwise).
  - POST `{base}/{endpoint_id}/run` (30s client, Bearer auth) with `{ input: { workflow } }`. Requires `id`.
  - Polls GET `{base}/{endpoint_id}/status/{job_id}` (210s client, Bearer auth) up to 90 times with 2s sleep:
    - `"COMPLETED"` → `extract_runpod_image`: scans `/output/images[*]` for first non-empty `data`, `base64`, or `image` string (`data:` prefix stripped or MIME detected) → `validated_base64_image`.
    - `"FAILED"` → `image_provider_error` with `error` field (fallback `"Unknown error"`).
    - `"CANCELLED"` → `image_provider_error` (`"RunPod generation was cancelled"`).
  - Timeout → `AppError::new("image_timeout", "RunPod generation timed out after 3 minutes")`.

---

## Part 7: AUTOMATIC1111, Stable Horde & Pollinations (`local_and_community.rs`)

### AUTOMATIC1111 / DrawThings (`automatic1111`, `drawthings`)

- `automatic1111_sdapi_url(base, endpoint)`: parses URL, strips from `sdapi/v1` onward if present (preserving earlier prefix), appends `sdapi/v1/{trimmed_endpoint}`, clears query/fragment. Fallback string split on `/sdapi/v1`.
- Defaults from `defaultParameters.imageGeneration.automatic1111` (when `service == "automatic1111"`): `promptPrefix` (`""`), `negativePromptPrefix` (`""`) (applied only when `apply_prompt_defaults` is true), `steps` (`20`, `1..=150`), `cfgScale` (`7.0`, `0.0..=30.0`), `sampler` (`"Euler a"`), `scheduler` (`""`), `restoreFaces` (`false`), `denoisingStrength` (`0.55`, `0.0..=1.0`, only for img2img), `clipSkip` (optional `u64`).
- Payload: `prompt`, `negative_prompt`, `width`, `height`, `steps`, `cfg_scale`, `sampler_name`, `restore_faces`, `seed`, `batch_size: 1`, `n_iter: 1`.
  - If `reference_images` non-empty (`img2img` endpoint): adds `init_images: [reference_base64(&refs[0])?]` and `denoising_strength`.
  - Optional non-empty `scheduler`.
  - Optional `clipSkip` → `override_settings.CLIP_stop_at_last_layers`.
  - Optional non-empty `connection["model"]` → `sd_model_checkpoint` AND `override_settings.sd_model_checkpoint`.
- POST `automatic1111_sdapi_url(&base, if use_img2img { "img2img" } else { "txt2img" })` (300s client, Bearer auth).
- Extracts `images[0]`, strips data URL, validates via `validated_base64_image`. Missing → `"AUTOMATIC1111 returned no image"`.

### Stable Horde (`horde`)

- Prompt: if non-empty trimmed negative prompt, `"{prompt} ### {negative}"`, else `prompt`.
- Body: `{ prompt, params: { width, height, n: 1 }, nsfw: true, trusted_workers: false, slow_workers: true }`, plus optional `models: [model]` if non-empty `connection["model"]`.
- Header `apikey`: `api_key` if non-empty trimmed, else `"0000000000"`. Timeout: 240s.
- POST `{base}/generate/async` → requires `id`.
- Polls GET `{base}/generate/status/{id}` up to 120 times with 2s sleep:
  - If `generations[0].img` exists: if `http://`/`https://` → `fetch_image_url(&client, img, false)`; else `strip_data_url` + `validated_base64_image`.
  - If `done == true` with no image, break and return `image_timeout`.
- Timeout → `AppError::new("image_timeout", "Stable Horde did not finish image generation before the timeout")`.

### Pollinations (`pollinations`)

- Base URL: non-empty `connection["baseUrl"]` (trailing `/` stripped), fallback `"https://image.pollinations.ai"`.
- URL: `{base}/prompt/{percent_encode_component(prompt)}?width={width}&height={height}&nologo=true&seed={now_millis() % 1_000_000_000}` plus optional `&negative={percent_encode_component(negative)}` if non-empty trimmed.
- Fetches via `fetch_image_url(&http_client(120)?, &url, false)`.

---

## Verification Plan

- All existing behavioral unit tests (ComfyUI reference slots/placeholder, NovelAI PNG iTXt metadata, V4 prompt sanitization, V4.5 director canvas padding & fidelity/strength, V4 legacy vibe fields, error sanitization & secret redaction, metadata SSRF URL blocking, OpenAI negative prompt & `gpt-image-2` canvas scaling & payload, capped/chunked error bodies, >5 MiB & >32 MiB size caps, Google Gemini/Imagen caps, AUTOMATIC1111 ArliAI auth/checkpoint & URL normalization) plus additional tests for Stability, xAI, NanoGPT, Together, OpenRouter, RunPod, Horde, and Pollinations.
- `node scripts/code-provenance.mjs --fast src-tauri/src/commands/storage/images/providers` reports **0 not-yet-team-owned lines**.
- `cargo test --manifest-path src-tauri/Cargo.toml --lib commands::storage::images`, `cargo check`, `cargo clippy`, and `pnpm check:architecture` pass.
