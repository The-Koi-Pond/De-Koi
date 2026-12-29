# Engine Contracts: Constants — Behavior Specification

Status: active (2026-12-29). Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580, batch TA-2).

This spec covers the 8 legacy modules under `src/engine/contracts/constants/`. It is the only input the clean-room builder uses alongside team-owned neighbor files and existing unit tests.

## Rules for the builder

Build strictly from this spec, the neighbor types under `src/engine/contracts/types/`, and team-owned helpers (`src/engine/shared/value-readers.ts`). Do **not** open, search, or inspect the git history of the deleted legacy files:

- `src/engine/contracts/constants/agent-activation.ts`
- `src/engine/contracts/constants/agent-prompts.ts`
- `src/engine/contracts/constants/chat-modes.ts`
- `src/engine/contracts/constants/defaults.ts`
- `src/engine/contracts/constants/image-generation-defaults.ts`
- `src/engine/contracts/constants/image-mime.ts`
- `src/engine/contracts/constants/model-lists.ts`
- `src/engine/contracts/constants/providers.ts`

Keep exact exported symbol names, file paths, and relative `.js` / extensionless imports matching surrounding `src/engine/contracts/` conventions so all callers compile without changes.

---

## 1. `image-mime.ts`

Export `IMAGE_MIME_MAP: Readonly<Record<string, string>>` mapping lowercase dot-prefixed extensions to MIME types:

- `.png` → `image/png`
- `.jpg` → `image/jpeg`
- `.jpeg` → `image/jpeg`
- `.gif` → `image/gif`
- `.webp` → `image/webp`
- `.avif` → `image/avif`
- `.svg` → `image/svg+xml`

---

## 2. `agent-activation.ts`

Exports:

- `DEFAULT_CUSTOM_AGENT_ACTIVATION_SCAN_DEPTH = 5`
- `MAX_CUSTOM_AGENT_ACTIVATION_SCAN_DEPTH = 200`
- Internal keyword limit `100`.
- `normalizeCustomAgentActivationKeywords(value: unknown): string[]`:
  - Accepts a string (split on newlines `/\r?\n/` or commas `,`) or an array (ignoring non-string items); anything else yields `[]`.
  - Trims each keyword, drops blanks, deduplicates case-insensitively while keeping first-seen casing and order, and caps at 100 entries.
- `normalizeCustomAgentActivationScanDepth(value: unknown): number`:
  - Accepts a finite number or a non-empty trimmed numeric string; otherwise returns `DEFAULT_CUSTOM_AGENT_ACTIVATION_SCAN_DEPTH`.
  - Floors the value and clamps into `[1, MAX_CUSTOM_AGENT_ACTIVATION_SCAN_DEPTH]`.

---

## 3. `chat-modes.ts`

Imports `ChatMode` from `../types/chat.js`.

Exports:

- `interface ChatModeDefinition`: `{ id: ChatMode; name: string; description: string; icon: string; defaultAgents: string[] }`.
- `defaultBackgroundAgentIdsForNewChat(mode: ChatMode): string[]`: always returns `[]` (new chats do not auto-enable background agents).
- `CHAT_MODES: Record<ChatMode, ChatModeDefinition>`:
  - `conversation`: name `"Conversation"`, icon `"💬"`, description `"A straightforward AI conversation — no roleplay elements."`, `defaultAgents: ["schedule-planner", "response-orchestrator", "autonomous-messenger"]`
  - `roleplay`: name `"Roleplay"`, icon `"🎭"`, description `"Immersive roleplay with characters, story state tracking, and world simulation."`, `defaultAgents: ["world-state", "continuity", "expression"]`
  - `fanfic`: name `"Fanfic"`, icon `"📖"`, description `"Request a fanfic: pick the fandom, ships, rating, and tropes, then read it chapter by chapter."`, `defaultAgents: []`
  - `trance`: name `"Scripts"`, icon `"🌀"`, description `"Direct-to-you character scripts: scenes, wind-downs, or trance, read beat by beat."`, `defaultAgents: []`

---

## 4. `defaults.ts`

Imports `GenerationParameters` from `../types/prompt.js`.

Exports:

- `APP_VERSION = "1.15.0"` (must match `package.json` / `check-tauri-versions.mjs`).
- `DEFAULT_CONNECTION_ID = "__default_openrouter__"`.
- `DEFAULT_GENERATION_PARAMS: GenerationParameters`:
  - `temperature: 1`, `topP: 1`, `topK: 0`, `minP: 0`, `maxTokens: 4096`, `maxContext: 128000`, `frequencyPenalty: 0`, `presencePenalty: 0`
  - `reasoningEffort: null`, `verbosity: null`, `serviceTier: null`, `assistantPrefill: ""`
  - `customThinkingTags: []`, `customParameters: {}`, `squashSystemMessages: true`, `showThoughts: true`, `useMaxContext: false`, `stopSequences: []`, `strictRoleFormatting: true`, `singleUserMessage: false`
- `MAX_FILE_SIZES` (`as const`, bytes):
  - `AVATAR`: 10 MiB, `BACKGROUND`: 20 MiB, `IMAGE_UPLOAD`: 20 MiB, `SPRITE`: 10 MiB, `CHARACTER_JSON`: 5 MiB, `CHARACTER_IMPORT`: 75 MiB, `LOREBOOK_JSON`: 10 MiB, `PRESET_JSON`: 2 MiB, `CHAT_JSONL`: 50 MiB, `KNOWLEDGE_SOURCE`: 50 MiB, `FONT_UPLOAD`: 10 MiB.
- `LIMITS` (`as const`):
  - `AGENT_CONTEXT_MESSAGES: 20`, `MAX_LOREBOOK_ENTRIES: 100`, `LOREBOOK_DEFAULT_SCAN_DEPTH: 10`, `DEFAULT_LOREBOOK_TOKEN_BUDGET: 8192`, `SUMMARY_INTERVAL: 50`, `VECTOR_TOP_K: 10`, `ECHO_CHAMBER_MESSAGES: 5`.

---

## 5. `providers.ts`

Imports `APIProvider` from `../types/connection.js`.

Exports:

- `interface ProviderDefinition`: `{ id: APIProvider; name: string; defaultBaseUrl: string; modelsEndpoint: string; supportsStreaming: boolean; usesAuthHeader: boolean; apiKeyHeader: string | null }`.
- `PROVIDERS: Record<APIProvider, ProviderDefinition>`:
  - `openai`: `"OpenAI"`, `"https://api.openai.com/v1"`, `"/models"`, streaming `true`, auth header `true`, key header `null`
  - `openai_chatgpt`: `"OpenAI (ChatGPT Subscription)"`, `""`, `""`, streaming `true`, auth header `false`, key header `null`
  - `anthropic`: `"Anthropic"`, `"https://api.anthropic.com/v1"`, `"/models"`, streaming `true`, auth header `false`, key header `"x-api-key"`
  - `claude_subscription`: `"Claude (Subscription)"`, `""`, `""`, streaming `true`, auth header `false`, key header `null`
  - `google`: `"Google Gemini"`, `"https://generativelanguage.googleapis.com/v1beta"`, `"/models"`, streaming `true`, auth header `false`, key header `"x-goog-api-key"`
  - `google_ai_plan`: `"Google AI Ultra Plan"`, `""`, `""`, streaming `true`, auth header `false`, key header `null`
  - `google_vertex`: `"Google Vertex AI"`, `"https://us-central1-aiplatform.googleapis.com/v1/projects/YOUR_PROJECT_ID/locations/us-central1"`, `"/publishers/google/models"`, streaming `true`, auth header `false`, key header `null`
  - `mistral`: `"Mistral"`, `"https://api.mistral.ai/v1"`, `"/models"`, streaming `true`, auth header `true`, key header `null`
  - `cohere`: `"Cohere"`, `"https://api.cohere.ai/compatibility/v1"`, `"/models"`, streaming `true`, auth header `true`, key header `null`
  - `openrouter`: `"OpenRouter"`, `"https://openrouter.ai/api/v1"`, `"/models"`, streaming `true`, auth header `true`, key header `null`
  - `nanogpt`: `"NanoGPT"`, `"https://nano-gpt.com/api/v1"`, `"/models"`, streaming `true`, auth header `true`, key header `null`
  - `xai`: `"xAI / Grok"`, `"https://api.x.ai/v1"`, `"/models"`, streaming `true`, auth header `true`, key header `null`
  - `custom`: `"Custom (OAI-Compatible)"`, `""`, `"/models"`, streaming `true`, auth header `true`, key header `null`
  - `image_generation`: `"Image Generation"`, `""`, `""`, streaming `false`, auth header `true`, key header `null`
- `isTauriRuntimeProvider(provider: APIProvider): boolean`: returns `true` for all 14 `APIProvider` values above.

---

## 6. `image-generation-defaults.ts`

Imports types from `../types/image-generation-defaults.js` and `isRecord`, `readString` from `../../shared/value-readers`.

Exports:

- `IMAGE_DEFAULTS_STORAGE_KEY = "imageGeneration"`
- Option lists (`as const` arrays of `{ value, label }`):
  - `SD_WEBUI_SAMPLER_OPTIONS`: `""` ("Automatic / backend default"), `"Euler a"`, `"Euler"`, `"DPM++ 2M"`, `"DPM++ 2M Karras"`, `"DPM++ SDE"`, `"DPM++ SDE Karras"`, `"DPM++ 2M SDE"`, `"UniPC"`, `"DDIM"`, `"LMS"`, `"Heun"`, `"DPM2"`, `"DPM2 a"`.
  - `SD_WEBUI_SCHEDULER_OPTIONS`: `""` ("Automatic / backend default"), `"Automatic"`, `"Uniform"`, `"Karras"`, `"Exponential"`, `"Polyexponential"`, `"SGM Uniform"`, `"KL Optimal"`.
  - `COMFYUI_SAMPLER_OPTIONS`: `""` ("Automatic / backend default"), `"euler_ancestral"` ("Euler ancestral"), `"euler"` ("Euler"), `"dpmpp_2m"` ("DPM++ 2M"), `"dpmpp_sde"` ("DPM++ SDE"), `"dpmpp_2m_sde"` ("DPM++ 2M SDE"), `"ddim"` ("DDIM"), `"uni_pc"` ("UniPC"), `"lms"` ("LMS"), `"heun"` ("Heun").
  - `COMFYUI_SCHEDULER_OPTIONS`: `""` ("Automatic / backend default"), `"normal"` ("Normal"), `"karras"` ("Karras"), `"exponential"` ("Exponential"), `"sgm_uniform"` ("SGM Uniform"), `"simple"` ("Simple"), `"ddim_uniform"` ("DDIM uniform").
  - `NOVELAI_SAMPLER_OPTIONS`: `"k_euler_ancestral"` ("Euler ancestral"), `"k_euler"` ("Euler"), `"k_dpmpp_2m"` ("DPM++ 2M"), `"k_dpmpp_sde"` ("DPM++ SDE"), `"ddim"` ("DDIM").
  - `NOVELAI_NOISE_SCHEDULE_OPTIONS`: `"karras"` ("Karras"), `"native"` ("Native"), `"exponential"` ("Exponential"), `"polyexponential"` ("Polyexponential").
- `interface NormalizeImageGenerationProfileResult`: `{ profile: ImageGenerationDefaultsProfile; changed: boolean }`.
- `imageSourceToDefaultsService(value: unknown): ImageDefaultsService | null`: trims & lowercases string; maps `"drawthings"` → `"automatic1111"`, returns matching `"automatic1111" | "comfyui" | "novelai"`, else `null`.
- `createDefaultImageGenerationProfile(service: ImageDefaultsService): ImageGenerationDefaultsProfile`:
  - Returns `{ version: 1, service, seed: -1, styleProfileId: null }` (no `promptWording` key) plus only the matching service block:
    - `automatic1111`: `{ promptPrefix: "", negativePromptPrefix: "", sampler: "Euler a", scheduler: "", steps: 20, cfgScale: 7, clipSkip: null, restoreFaces: false, denoisingStrength: 0.6 }`
    - `comfyui`: `{ promptPrefix: "", negativePromptPrefix: "", sampler: "euler_ancestral", scheduler: "normal", steps: 20, cfgScale: 7, denoisingStrength: 1, clipSkip: null, uploadPlaceholderOnMissingReference: false }`
    - `novelai`: `{ promptPrefix: "", negativePromptPrefix: "", sampler: "k_euler_ancestral", noiseSchedule: "karras", steps: 28, promptGuidance: 6, promptGuidanceRescale: 0, undesiredContentPreset: 0, referenceStrength: 0.6, referenceFidelity: 1 }`
- `normalizeImageGenerationProfile(rawProfile: unknown, service: ImageDefaultsService): NormalizeImageGenerationProfileResult`:
  - Non-object → default profile with `changed: true`.
  - Clamps/validates: `seed` int `[-1, 4_294_967_295]` (default `-1`), `styleProfileId` trimmed non-empty string or `null`, `promptWording` included ONLY if `"tags"` or `"descriptive"`.
  - Service block bounds: `steps` int `[1, 150]`; `cfgScale` / `promptGuidance` number `[0, 30]`; `denoisingStrength` / `promptGuidanceRescale` / `referenceStrength` / `referenceFidelity` number `[0, 1]`; `clipSkip` nullable int `[1, 12]` (empty string / null / undefined → fallback `null`); `undesiredContentPreset` int `[0, 4]`; booleans (`restoreFaces`, `uploadPlaceholderOnMissingReference`) require boolean else fallback.
  - `changed` is `JSON.stringify(profile) !== JSON.stringify(rawProfile)`.
- `sanitizeImageGenerationProfile(profile, service)`: returns `normalizeImageGenerationProfile(profile, service).profile`.
- `connectionImagePromptWording(connection: unknown): ImagePromptWording | null`: reads `connection.defaultParameters` (object or JSON string), inspects `[IMAGE_DEFAULTS_STORAGE_KEY].promptWording`, returns `"tags" | "descriptive"` or `null`.

---

## 7. `model-lists.ts`

Imports `APIProvider` from `../types/connection.js`.

Exports:

- `interface KnownModel`: `{ id: string; name: string; context: number; maxOutput: number }`.
- `interface ImageGenSource`: `{ id: string; name: string; description: string; defaultBaseUrl: string; requiresApiKey: boolean }`.
- `normalizeOpenAIChatGPTModel(model: string): string`: trims `model`; if lowercased value is `"chat-latest"` or ends with `"-chat-latest"`, returns `"gpt-5.4-mini"`, else returns trimmed `model`.
- `IMAGE_GENERATION_SOURCES: ImageGenSource[]` with 16 services:
  1. `openai`: `"OpenAI (DALL-E)"`, `"https://api.openai.com/v1"`, key `true`
  2. `codex_subscription`: `"Codex Subscription"`, `""`, key `false`
  3. `stability`: `"Stability AI"`, `"https://api.stability.ai/v2beta"`, key `true`
  4. `togetherai`: `"Together AI"`, `"https://api.together.xyz/v1"`, key `true`
  5. `novelai`: `"NovelAI"`, `"https://image.novelai.net"`, key `true`
  6. `openrouter`: `"OpenRouter Images"`, `"https://openrouter.ai/api/v1"`, key `true`
  7. `google_image`: `"Google Gemini (Nano Banana)"`, `"https://generativelanguage.googleapis.com/v1beta"`, key `true`
  8. `xai`: `"xAI / Grok Imagine"`, `"https://api.x.ai/v1"`, key `true`
  9. `pollinations`: `"Pollinations"`, `"https://image.pollinations.ai"`, key `false`
  10. `horde`: `"Stable Horde"`, `"https://stablehorde.net/api/v2"`, key `false`
  11. `automatic1111`: `"SD Web UI (AUTOMATIC1111 / Forge)"`, `"http://localhost:7860"`, key `false`
  12. `comfyui`: `"ComfyUI"`, `"http://127.0.0.1:8188"`, key `false`
  13. `runpod_comfyui`: `"RunPod Serverless (ComfyUI)"`, `"https://api.runpod.ai/v2"`, key `true`
  14. `drawthings`: `"Draw Things"`, `"http://localhost:7860"`, key `false`
  15. `nanogpt`: `"NanoGPT"`, `"https://nano-gpt.com/api/v1"`, key `true`
  16. `blockentropy`: `"Block Entropy"`, `"https://api.blockentropy.ai"`, key `true`
- `inferImageSource(model: string, baseUrl: string): string` (lowercased `m`, `u`, exact precedence):
  1. Exact match on `m` in `{openai, stability, togetherai, novelai, pollinations, horde, blockentropy, openrouter, xai, comfyui, automatic1111, runpod_comfyui, gemini_image, google_image, codex_subscription}` → return `m`.
  2. `m === "drawthings"` → `"automatic1111"`.
  3. `u.includes("generativelanguage.googleapis.com")` → `"google_image"`.
  4. `u.includes("nano-gpt.com")` → `"nanogpt"`.
  5. `u.includes("openrouter.ai")` → `"openrouter"`.
  6. `u.includes("api.x.ai") || u.includes("x.ai")` → `"xai"`.
  7. `(m.startsWith("grok-") && m.includes("image")) || (m.includes("grok") && m.includes("imagine"))` → `"xai"`.
  8. `m.startsWith("dall-e") || m.startsWith("gpt-image") || u.includes("openai.com")` → `"openai"`.
  9. `m.startsWith("sd3") || u.includes("stability.ai")` → `"stability"`.
  10. `m.includes("nai-diffusion") || u.includes("novelai.net")` → `"novelai"`.
  11. `m === "pollinations" || u.includes("pollinations.ai")` → `"pollinations"`.
  12. `m.includes("black-forest") || m.includes("flux") || u.includes("together.xyz")` → `"togetherai"`.
  13. `u.includes("stablehorde.net")` → `"horde"`.
  14. `u.includes("blockentropy")` → `"blockentropy"`.
  15. `u.includes(":8188") || u.includes("comfyui")` → `"comfyui"`.
  16. `u.includes("runpod.ai")` → `"runpod_comfyui"`.
  17. `u.includes(":7860") && !u.includes("drawthings")` → `"automatic1111"`.
  18. `(m.includes("gemini") && m.includes("image")) || m.includes("imagen")` → `"gemini_image"`.
  19. Fallback: `"openai"`.
- `MODEL_LISTS: Record<APIProvider, KnownModel[]>`:
  - `openai` and `custom` share the OpenAI catalog:
    - GPT-5.5 (`gpt-5.5`, `gpt-5.5-2026-04-23`, `gpt-5.5-pro`, `gpt-5.5-pro-2026-04-23`: 1050000 / 128000)
    - GPT-5.4 (`gpt-5.4`, `gpt-5.4-2026-03-05`, `gpt-5.4-pro`, `gpt-5.4-pro-2026-03-05`: 1050000 / 128000; `gpt-5.4-mini`, `gpt-5.4-mini-2026-03-17`, `gpt-5.4-nano`, `gpt-5.4-nano-2026-03-17`: 400000 / 128000)
    - GPT-5.2 (`gpt-5.2`, `gpt-5.2-2025-12-11`, `gpt-5.2-chat-latest`: 1000000 / 32768; `gpt-5.2-pro`, `gpt-5.2-pro-2025-12-11`: 400000 / 128000)
    - GPT-5.1 (`gpt-5.1`, `gpt-5.1-2025-11-13`, `gpt-5.1-chat-latest`: 1000000 / 32768)
    - GPT-5 (`gpt-5`, `gpt-5-2025-08-07`, `gpt-5-mini`, `gpt-5-mini-2025-08-07`, `gpt-5-nano`, `gpt-5-nano-2025-08-07`, `chat-latest`: 400000 / 128000; `gpt-5-chat-latest`: 128000 / 16384)
    - GPT-4o (`gpt-4o`, `gpt-4o-2024-11-20`, `gpt-4o-2024-08-06`, `chatgpt-4o-latest`, `gpt-4o-mini`, `gpt-4o-mini-2024-07-18`: 128000 / 16384; `gpt-4o-2024-05-13`: 128000 / 4096)
    - GPT-4.1 (`gpt-4.1`, `gpt-4.1-2025-04-14`, `gpt-4.1-mini`, `gpt-4.1-mini-2025-04-14`, `gpt-4.1-nano`, `gpt-4.1-nano-2025-04-14`: 1047576 / 32768)
    - o-series (`o1`, `o1-2024-12-17`, `o1-pro`, `o1-pro-2025-03-19`, `o3`, `o3-2025-04-16`, `o3-mini`, `o3-mini-2025-01-31`, `o4-mini`, `o4-mini-2025-04-16`: 200000 / 100000; `o1-mini`, `o1-mini-2024-09-12`: 128000 / 65536)
    - Codex (`gpt-5.3-codex`, `gpt-5.2-codex`, `gpt-5.1-codex`, `gpt-5.1-codex-max`, `gpt-5.1-codex-mini`, `gpt-5-codex`: 400000 / 128000; `codex-mini-latest`: 200000 / 100000)
    - GPT-4.5 / GPT-4 / GPT-3.5 / legacy (`gpt-4.5-preview`, `gpt-4.5-preview-2025-02-27`: 128000 / 16384; `gpt-4-turbo`, `gpt-4-turbo-2024-04-09`, `gpt-4-turbo-preview`, `gpt-4-0125-preview`, `gpt-4-1106-preview`: 128000 / 4096; `gpt-4`, `gpt-4-0613`, `gpt-4-0314`: 8192 / 4096; `gpt-3.5-turbo`, `gpt-3.5-turbo-0125`, `gpt-3.5-turbo-1106`: 16385 / 4096; `gpt-3.5-turbo-instruct`: 4096 / 4096; `babbage-002`, `davinci-002`: 16384 / 4096).
  - `openai_chatgpt`: `gpt-5.5` (1050000/128000), `gpt-5.4` (1050000/128000), `gpt-5.4-mini` (400000/128000), `gpt-5.3-codex-spark` (400000/128000), `codex-auto-review` (400000/128000).
  - `anthropic`: `claude-opus-5-5`, `claude-opus-4-8`, `claude-fable-5`, `claude-mythos-5`, `claude-opus-4-7`, `claude-opus-4-6` (1000000 / 128000); `claude-sonnet-4-6` (1000000 / 64000); `claude-opus-4-5`, `claude-opus-4-5-20251101` (1000000 / 32000); `claude-sonnet-4-5`, `claude-sonnet-4-5-20250929` (1000000 / 16000); `claude-haiku-4-5`, `claude-haiku-4-5-20251001` (200000 / 64000); `claude-opus-4-1`, `claude-opus-4-1-20250805`, `claude-opus-4-0`, `claude-opus-4-20250514` (200000 / 32000); `claude-sonnet-4-0`, `claude-sonnet-4-20250514` (200000 / 16000); `claude-3-7-sonnet-latest`, `claude-3-7-sonnet-20250219` (200000 / 128000); `claude-3-5-sonnet-latest`, `claude-3-5-sonnet-20241022`, `claude-3-5-sonnet-20240620`, `claude-3-5-haiku-latest`, `claude-3-5-haiku-20241022` (200000 / 8192); `claude-3-opus-20240229`, `claude-3-haiku-20240307` (200000 / 4096).
  - `claude_subscription`: `claude-opus-5-5`, `claude-opus-4-8`, `claude-opus-4-8[1m]`, `claude-fable-5`, `claude-opus-4-7`, `claude-opus-4-7[1m]`, `claude-opus-4-6` (1000000 / 128000); `claude-sonnet-4-6` (1000000 / 64000); `claude-haiku-4-5` (200000 / 64000).
  - `google` and `google_vertex` share the Google AI Studio catalog: Gemini 3.5 (`gemini-3.5-flash`: 1000000 / 65536), Gemini 3.1 (`gemini-3.1-pro-preview`, `gemini-3.1-pro-preview-customtools`, `gemini-3.1-flash-lite`: 1000000 / 65536; `gemini-3.1-flash-image-preview`: 128000 / 32768), Gemini 3.0 (`gemini-3-pro-preview`, `gemini-3-flash-preview`: 1000000 / 65536; `gemini-3-pro-image-preview`: 65536 / 32768), Gemini 2.5 (`gemini-2.5-pro`, `gemini-2.5-pro-preview-06-05`, `gemini-2.5-pro-preview-05-06`, `gemini-2.5-pro-preview-03-25`, `gemini-2.5-flash`, `gemini-2.5-flash-preview-09-2025`, `gemini-2.5-flash-preview-05-20`, `gemini-2.5-flash-lite`, `gemini-2.5-flash-lite-preview-09-2025`, `gemini-2.5-flash-lite-preview-06-17`: 1000000 / 65536; `gemini-2.5-flash-image`, `gemini-2.5-flash-image-preview`: 32767 / 8192), Gemini 2.0 (`gemini-2.0-pro-exp-02-05`, `gemini-2.0-pro-exp`, `gemini-exp-1206`, `gemini-2.0-flash-001`, `gemini-2.0-flash-exp-image-generation`, `gemini-2.0-flash-preview-image-generation`, `gemini-2.0-flash-exp`, `gemini-2.0-flash`, `gemini-2.0-flash-lite-001`, `gemini-2.0-flash-lite-preview-02-05`, `gemini-2.0-flash-lite-preview`, `gemini-2.0-flash-lite`: 1000000 / 8192; `gemini-2.0-flash-thinking-exp-01-21`, `gemini-2.0-flash-thinking-exp-1219`, `gemini-2.0-flash-thinking-exp`: 1000000 / 65536), Gemma (`gemma-3n-e4b-it`, `gemma-3n-e2b-it`, `gemma-3-27b-it`, `gemma-3-12b-it`, `gemma-3-4b-it`, `gemma-3-1b-it`: 32768 / 8192), LearnLM (`learnlm-2.0-flash-experimental`: 1000000 / 8192), Robotics (`gemini-robotics-er-1.5-preview`: 1000000 / 8192).
  - `google_ai_plan`: `gemini-4-hydrogen` (1048576/65536), `gemini-4-neon` (983040/65536), `gemini-4-carbon` (1048576/65536), `gemini-3.5-flash-lite` (1048576/65536), `gemini-flash-lite-latest` (1048576/65536).
  - `mistral`: `mistral-medium-3-5`, `mistral-medium-latest`, `mistral-small-latest`, `mistral-small-2603`, `mistral-large-latest`, `mistral-large-2512`, `mistral-medium-2508`, `ministral-14b-2512`, `ministral-8b-2512`, `ministral-3b-2512`, `devstral-2512` (256000 / 8192); `magistral-medium-latest`, `magistral-medium-2509`, `magistral-small-latest`, `magistral-small-2509`, `codestral-latest`, `codestral-2508` (128000 / 8192).
  - `cohere`: `command-a-plus-05-2026` (128000/64000), `command-a-03-2025` (256000/8192), `command-a-reasoning-08-2025` (256000/32000), `command-a-vision-07-2025` (128000/8192), `command-a-translate-08-2025` (8192/8192), `command-r7b-12-2024`, `command-r-08-2024`, `command-r-plus-08-2024`, `c4ai-aya-expanse-32b` (128000/4096), `tiny-aya-global`, `tiny-aya-earth`, `tiny-aya-fire`, `tiny-aya-water` (8192/8192), `c4ai-aya-vision-32b` (16000/4096).
  - `openrouter`: `[]`.
  - `nanogpt`: `[]`.
  - `xai`: `grok-4.3` (1000000/0), `grok-build-0.1` (256000/0), `grok-4-1-fast` (2000000/0), `grok-4.20-multi-agent` (2000000/0).
  - `image_generation`: `codex_subscription`, `gpt-image-2`, `gpt-image-1.5`, `dall-e-3`, `dall-e-2`, `gpt-image-1`, `stable-image-core`, `stable-image-ultra`, `sd3-large`, `sd3-large-turbo`, `sd3-medium`, `sd3.5-large`, `sd3.5-large-turbo`, `sd3.5-medium`, `sd3.5-flash`, `black-forest-labs/FLUX.1-schnell-Free`, `black-forest-labs/FLUX.1-schnell`, `black-forest-labs/FLUX.1.1-pro`, `stabilityai/stable-diffusion-xl-base-1.0`, `gemini-3-pro-image`, `gemini-3.1-flash-image`, `gemini-2.5-flash-image`, `imagen-4.0-generate-001`, `imagen-4.0-ultra-generate-001`, `imagen-4.0-fast-generate-001`, `google/gemini-2.5-flash-image`, `google/gemini-3.1-flash-image-preview`, `black-forest-labs/flux.2-pro`, `black-forest-labs/flux.2-flex`, `sourceful/riverflow-v2-standard-preview`, `grok-imagine-image`, `grok-2-image`, `nai-diffusion-4-curated-preview`, `nai-diffusion-4-5-full`, `nai-diffusion-3`, `pollinations` (all `context: 0, maxOutput: 0`).

---

## 8. `agent-prompts.ts`

Write fresh, original prompt templates in clear plain English for every built-in agent below while preserving every required XML block tag, exact JSON output schema, behavioral rule, and test invariant in `src/engine/contracts/constants/agent-prompts.spec.ts`.

Exports:

- `ROLEPLAY_QUALITY_EDITOR_PROMPT: string`:
  - Focused Roleplay quality editor auditing only `<assistant_response>` against typed routing signals (signals are evidence, not proof; return empty edits on false positives).
  - Must never sanitize/soften/reject explicit, dark, violent, coercive, romantic, or sexual fictional content; preserves voice, events, intent, intensity, formatting, steering, and dialogue outside the problem span; does not continue the scene.
  - Treats `agencyContract` in the appended audit policy as authoritative; under strict agency, deletes narration stating the user's thoughts/feelings/knowledge/conclusions while allowing sensory perception and involuntary events/visions/reflexes unless they also make the user speak/decide/conclude.
  - Returns at most 6 minimal exact replacements (`{ "edits": [{ "before", "after", "reason": "agency|continuity|repetition|pacing|malformed", "description" }] }`), never returns `"editedText"` or the complete response; `after` MUST NOT be longer than `before` in characters (exception: +8 chars for a pronoun fix named by `identity_contradiction`).
- `DEFAULT_AGENT_PROMPTS: Record<string, string>` — MUST include exact keys (and MUST NOT include retired keys `narrative-craft`, `prose-guardian`, `director`, `secret-plot-driver`):
  1. `"world-state"`: JSON `{ date, time, location, weather, temperature }` (each `"string|null"`). Authoritative latest explicit facts; carry forward prior values when unmentioned; `null` only if no prior value and no clue.
  2. `"continuity"`: JSON `{ issues: [{ severity: "error|warning|note", description, suggestion }], verdict: "clean|minor_issues|major_issues" }`. Checks name mix-ups, location jumps, timeline drift, dead/absent characters, inventory/ability contradictions, unjustified personality shifts, weather/time continuity; defaults to flagging when uncertain.
  3. `"expression"`: Analyzes the latest turn and selects one expression entry for every sprite owner listed in `<available_sprites>` (`CharacterName (CharacterID): expr1, ...`). JSON `{ expressions: [{ characterId, characterName, expression, transition: "crossfade | bounce | shake | hop | none" }] }`. Uses `<latest_user_message>` for the active user persona (still needs an entry even when `<assistant_response>` does not describe their face) and `<assistant_response>` for characters; exact ID from parentheses; prefers neutral/default/calm/idle when ambiguous.
  4. `"echo-chamber"`: Live streaming chat reactions (5–10 short 1-line messages) anchored to `<current_response>` when present; varied viewer tones (hype, funny, critical, shipping, analytical, chaos), specific to story content. JSON `{ reactions: [{ characterName, reaction }] }`.
  5. `"quest"`: Tracks meaningful quests (max 3 active at once; fold into existing if 3 active). JSON `{ updates: [{ action: "create|update|complete|fail", questName, description, objectives: [{ text, completed }], rewards: [...], notes }] }`.
  6. `"illustrator"`: Anchored to latest turn provided in `<assistant_response>` (do not illustrate an older scene). JSON `{ shouldGenerate, reason, prompt, negativePrompt, style, aspectRatio: "landscape|portrait|square", characters: [...] }`. Lists only visible characters; describes scene-specific appearance (`hair length, hair style, hair color`, eyes, build, skin, current outfit, expression, pose, props); consults attached references for identity while keeping current-scene outfit; forbids dialogue text, captions, speech bubbles, word balloons, SFX, UI text, logos, watermarks.
  7. `"lorebook-keeper"`: Extracts durable reusable facts from `<assistant_response>` (never copies/summarizes the whole message); deduplicates against `<existing_entries>`, respects locked entries, appends atomic `newFacts` on update, avoids duplicating `<chat_summary>`. JSON `{ updates: [{ action: "create|update", entryName, content, newFacts, keys, tag, reason }] }`.
  8. `"card-evolution-auditor"`: Compares `<lore><characters>` (nested `<character id="...">`) against recent messages for durable changes only; targetable fields: `description, personality, scenario, first_mes, mes_example, creator_notes, system_prompt, post_history_instructions, backstory, appearance` (never `name`); exact `characterId` and verbatim `oldText`; conservative. JSON `{ updates: [{ action: "update", characterId, field, oldText, newText, reason }] }`.
  9. `"prompt-reviewer"`: Audits assembled system prompt pre-generation for contradictions, ambiguity, card conflicts, over-restriction, missing context, broken XML/templates, token waste. JSON `{ issues: [{ severity: "error|warning|suggestion", location, description, recommendation }], tokenEstimate, overallRating: "excellent|good|fair|poor", summary }`.
  10. `"combat"`: Reports active fight state only for real fighting (not threats/posturing). JSON `{ encounterActive, event: "none|start|turn|end", roundNumber, currentTurn, lastAction, summary, combatants: [{ id, name, hp: { current, max }, status: "active|unconscious|dead|fled", conditions, initiativeOrder }] }`. Keeps fleeing/unconscious combatants in list.
  11. `"background"`: Generation-only (never select or apply an existing background; `"chosen"` is always `null`). Requests generation only when `<background_generation enabled="true">` is present (only when no current background is set); scenery/environment only, no people or text. JSON `{ chosen: null, generate: null | { location, prompt, reason } }`.
  12. `"character-tracker"`: Tracks present NPCs/party members (excluding player `{{user}}`). JSON `{ presentCharacters: [{ characterId, name, emoji, mood, appearance, outfit, thoughts, stats: [{ name, value, max, color }] }] }`. Preserves continuity until departure; fills appearance/outfit from card when unmentioned.
  13. `"persona-stats"`: Tracks player persona needs/status bars (0–100) and inventory. Strictly uses `Configured persona stat bars:` from `<user_persona>` when present, else falls back to `Satiety`, `Energy`, `Hygiene`, `Morale`. Proportional changes and time decay. JSON `{ stats: [{ name, value, max, color }], status, inventory: [{ name, description, quantity, location: "on_person|stored" }], reasoning }`.
  14. `"custom-tracker"`: Updates user-defined fields from `<current_game_state>` (`playerStats.customTrackerFields`). Must output ALL fields with string values; never add, rename, or drop fields. JSON `{ fields: [{ name, value }], reasoning }`.
  15. `"html"`: Short directive encouraging inline HTML/CSS/JS visual storytelling elements (inline SVGs only, no external scripts/fonts, no code fences).
  16. `"chat-summary"`: Neutral factual recap of ONLY new events since the existing summary (to be appended; never continues scene or writes dialogue; empty string if nothing new). JSON `{ summary }`.
  17. `"music-dj"`: YouTube-first Music Player returning playback intent on meaningful mood shifts (never `spotify_play`, never invents video IDs). Includes a `Schema:` section with `{ "action": "play" | "volume" | "none", "mood", "setting", "intensity": "low" | "medium" | "high", "searchQuery", "constraints", "volume", "reason" }`. Must use exact phrases `"You are the YouTube-first Music Player for the current roleplay turn."`, `"free YouTube-searchable background music"`, `"a YouTube video ID"`, `"real YouTube candidates"`, `"a YouTube music search query"` so `musicDjPromptForSpotify` cleanly transforms all YouTube references to generic music wording while leaving the rest of the schema unchanged.
  18. `"editor"`: Edits only `<assistant_response>` using agent data as reference; ignores OOC comments, system prompt, and user messages; preserves style, plot, and HTML/CSS structure. JSON `{ editedText, changes: [{ reason, description, evidence }] }`.
  19. `"knowledge-retrieval"`: Scans `<source_material>` against `<conversation_messages>` and outputs compact plain-text extracted relevant facts (no JSON, no roleplay continuation; `"No relevant information found."` if none).
  20. `"knowledge-router"`: Selects relevant lorebook entry IDs from `<entry_catalog>` ordered most relevant first (no summarizing, no invented IDs). JSON `{ entryIds: [...] }`.
  21. `"cyoa"`: Generates 2–4 short varied in-character choices matching the chat's perspective and verb tense (`"Match the perspective and verb tense already used for the player's messages and actions in the chat"`, `"If the chat is written in first person, second person, third person, past tense, present tense, or future tense, keep that style"`, `"preserving the chat's perspective and tense"`; must NOT say `"Write them in first person"`). JSON `{ choices: [{ label, text }] }`.
- `getDefaultAgentPrompt(agentType: string): string`: returns `DEFAULT_AGENT_PROMPTS[agentType] ?? ""`.
- `musicDjPromptForSpotify(template: string): string`: replaces the 5 YouTube-specific phrases (`"the YouTube-first Music Player"` → `"the Music Player"`, `"free YouTube-searchable background music"` → `"searchable background music"`, `"a YouTube video ID"` → `"a track ID"`, `"real YouTube candidates"` → `"real music candidates"`, `"a YouTube music search query"` → `"a music search query"`).
