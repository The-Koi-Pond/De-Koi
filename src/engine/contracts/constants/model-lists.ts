import type { APIProvider } from "../types/connection";

interface KnownModel {
  id: string;
  name: string;
  context: number;
  maxOutput?: number;
}

interface ImageGenSource {
  id: string;
  name: string;
  description: string;
  defaultBaseUrl: string;
}

export function normalizeOpenAIChatGPTModel(model: string): string {
  const trimmed = model.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower === "chat-latest" || lower.endsWith("-chat-latest")) {
    return "gpt-5.4-mini";
  }
  return trimmed;
}

export const IMAGE_GENERATION_SOURCES: readonly ImageGenSource[] = [
  {
    id: "openai",
    name: "OpenAI",
    description: "GPT Image and DALL-E models via OpenAI API.",
    defaultBaseUrl: "https://api.openai.com/v1",
  },
  {
    id: "codex_subscription",
    name: "ChatGPT (Codex)",
    description: "Generate images through your local Codex CLI login.",
    defaultBaseUrl: "",
  },
  {
    id: "stability",
    name: "Stability AI",
    description: "Stable Image Ultra, Core, and SD 3.5 models.",
    defaultBaseUrl: "https://api.stability.ai/v2beta",
  },
  {
    id: "togetherai",
    name: "Together AI",
    description: "FLUX and Stable Diffusion models hosted on Together.",
    defaultBaseUrl: "https://api.together.xyz/v1",
  },
  {
    id: "novelai",
    name: "NovelAI",
    description: "NovelAI Diffusion v4.5, v4, and v3 anime image generation.",
    defaultBaseUrl: "https://image.novelai.net",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    description: "Multi-provider image generation through OpenRouter.",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
  },
  {
    id: "google_image",
    name: "Google AI Studio",
    description: "Gemini Image and Imagen models via Google AI Studio.",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
  },
  {
    id: "xai",
    name: "xAI (Grok)",
    description: "Grok Imagine image generation models.",
    defaultBaseUrl: "https://api.x.ai/v1",
  },
  {
    id: "pollinations",
    name: "Pollinations",
    description: "Free community image generation endpoint.",
    defaultBaseUrl: "https://image.pollinations.ai",
  },
  {
    id: "horde",
    name: "AI Horde",
    description: "Crowdsourced Stable Diffusion image generation.",
    defaultBaseUrl: "https://stablehorde.net/api/v2",
  },
  {
    id: "automatic1111",
    name: "AUTOMATIC1111 / Forge",
    description: "Local Stable Diffusion WebUI or Forge sdapi endpoint.",
    defaultBaseUrl: "http://localhost:7860",
  },
  {
    id: "comfyui",
    name: "ComfyUI",
    description: "Local ComfyUI workflow server.",
    defaultBaseUrl: "http://127.0.0.1:8188",
  },
  {
    id: "runpod_comfyui",
    name: "RunPod ComfyUI",
    description: "Serverless ComfyUI workflows running on RunPod.",
    defaultBaseUrl: "https://api.runpod.ai/v2",
  },
  {
    id: "drawthings",
    name: "Draw Things",
    description: "Local Draw Things HTTP API server.",
    defaultBaseUrl: "http://localhost:7860",
  },
  {
    id: "nanogpt",
    name: "NanoGPT",
    description: "Pay-per-image generation via NanoGPT.",
    defaultBaseUrl: "https://nano-gpt.com/api/v1",
  },
  {
    id: "blockentropy",
    name: "BlockEntropy",
    description: "OpenAI-compatible image generation on BlockEntropy.",
    defaultBaseUrl: "https://api.blockentropy.ai",
  },
];

const DIRECT_IMAGE_SOURCES = new Set([
  "openai",
  "codex_subscription",
  "stability",
  "togetherai",
  "novelai",
  "openrouter",
  "google_image",
  "gemini_image",
  "xai",
  "pollinations",
  "horde",
  "automatic1111",
  "comfyui",
  "runpod_comfyui",
  "drawthings",
  "nanogpt",
  "blockentropy",
]);

export function inferImageSource(model: string, baseUrl: string): string {
  const normalizedModel = model.trim().toLowerCase();
  const normalizedUrl = baseUrl.trim().toLowerCase();

  if (DIRECT_IMAGE_SOURCES.has(normalizedModel)) {
    return normalizedModel;
  }

  if (normalizedUrl.includes("generativelanguage.googleapis.com")) return "google_image";
  if (normalizedUrl.includes("nano-gpt.com")) return "nanogpt";
  if (normalizedUrl.includes("openrouter.ai")) return "openrouter";
  if (normalizedUrl.includes("api.x.ai") || normalizedUrl.includes("x.ai")) return "xai";
  if (
    (normalizedModel.startsWith("grok-") && normalizedModel.includes("image")) ||
    (normalizedModel.includes("grok") && normalizedModel.includes("imagine"))
  ) {
    return "xai";
  }
  if (
    normalizedModel.startsWith("dall-e") ||
    normalizedModel.startsWith("gpt-image") ||
    normalizedUrl.includes("openai.com")
  ) {
    return "openai";
  }
  if (
    normalizedModel.startsWith("sd3") ||
    normalizedModel.startsWith("stable-image") ||
    normalizedUrl.includes("stability.ai")
  ) {
    return "stability";
  }
  if (normalizedModel.includes("nai-diffusion") || normalizedUrl.includes("novelai.net")) return "novelai";
  if (normalizedModel === "pollinations" || normalizedUrl.includes("pollinations.ai")) return "pollinations";
  if (
    normalizedModel.includes("black-forest") ||
    normalizedModel.includes("flux") ||
    normalizedUrl.includes("together.xyz")
  ) {
    return "togetherai";
  }
  if (normalizedUrl.includes("stablehorde.net")) return "horde";
  if (normalizedUrl.includes("blockentropy")) return "blockentropy";
  if (normalizedUrl.includes(":8188") || normalizedUrl.includes("comfyui")) return "comfyui";
  if (normalizedUrl.includes("runpod.ai")) return "runpod_comfyui";
  if (normalizedUrl.includes("drawthings")) return "drawthings";
  if (normalizedUrl.includes("/sdapi/v1") || normalizedUrl.includes("arliai.com") || normalizedUrl.includes(":7860")) {
    return "automatic1111";
  }
  if ((normalizedModel.includes("gemini") && normalizedModel.includes("image")) || normalizedModel.includes("imagen")) {
    return "google_image";
  }

  return "openai";
}

const OPENAI_MODELS: KnownModel[] = [
  { id: "gpt-5.4", name: "GPT-5.4", context: 1_050_000, maxOutput: 128_000 },
  { id: "gpt-5.4-mini", name: "GPT-5.4 Mini", context: 400_000, maxOutput: 128_000 },
  { id: "gpt-5.4-nano", name: "GPT-5.4 Nano", context: 400_000, maxOutput: 128_000 },
  { id: "gpt-5", name: "GPT-5", context: 400_000, maxOutput: 128_000 },
  { id: "gpt-5-mini", name: "GPT-5 Mini", context: 400_000, maxOutput: 128_000 },
  { id: "gpt-4.1", name: "GPT-4.1", context: 1_047_576, maxOutput: 32_768 },
  { id: "gpt-4.1-mini", name: "GPT-4.1 Mini", context: 1_047_576, maxOutput: 32_768 },
  { id: "gpt-4o", name: "GPT-4o", context: 128_000, maxOutput: 16_384 },
  { id: "gpt-4o-mini", name: "GPT-4o Mini", context: 128_000, maxOutput: 16_384 },
  { id: "o4-mini", name: "o4-mini", context: 200_000, maxOutput: 100_000 },
  { id: "o3", name: "o3", context: 200_000, maxOutput: 100_000 },
];

const OPENAI_CHATGPT_MODELS: KnownModel[] = [
  { id: "gpt-5.5", name: "GPT-5.5", context: 1_050_000, maxOutput: 128_000 },
  { id: "gpt-5.4", name: "GPT-5.4", context: 1_050_000, maxOutput: 128_000 },
  { id: "gpt-5.4-mini", name: "GPT-5.4 Mini", context: 400_000, maxOutput: 128_000 },
  { id: "gpt-5.3-codex-spark", name: "GPT-5.3 Codex Spark", context: 272_000, maxOutput: 128_000 },
  { id: "codex-auto-review", name: "Codex Auto Review", context: 272_000, maxOutput: 128_000 },
];

const ANTHROPIC_MODELS: KnownModel[] = [
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", context: 1_000_000, maxOutput: 128_000 },
  { id: "claude-opus-4-8", name: "Claude Opus 4.8", context: 1_000_000, maxOutput: 128_000 },
  { id: "claude-fable-5", name: "Claude Fable 5", context: 1_000_000, maxOutput: 128_000 },
  { id: "claude-mythos-5", name: "Claude Mythos 5", context: 1_000_000, maxOutput: 128_000 },
  { id: "claude-opus-4-7", name: "Claude Opus 4.7", context: 1_000_000, maxOutput: 128_000 },
  { id: "claude-opus-4-6", name: "Claude Opus 4.6", context: 1_000_000, maxOutput: 128_000 },
  { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", context: 1_000_000, maxOutput: 64_000 },
  { id: "claude-haiku-4-5", name: "Claude Haiku 4.5", context: 200_000, maxOutput: 64_000 },
  { id: "claude-opus-4-5", name: "Claude Opus 4.5", context: 200_000, maxOutput: 64_000 },
  { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5", context: 200_000, maxOutput: 64_000 },
  { id: "claude-3-5-sonnet-latest", name: "Claude 3.5 Sonnet", context: 200_000, maxOutput: 8_192 },
  { id: "claude-3-5-haiku-latest", name: "Claude 3.5 Haiku", context: 200_000, maxOutput: 8_192 },
  { id: "claude-3-opus-latest", name: "Claude 3 Opus", context: 200_000, maxOutput: 4_096 },
];

const CLAUDE_SUBSCRIPTION_MODELS: KnownModel[] = [
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", context: 1_000_000, maxOutput: 128_000 },
  { id: "claude-opus-4-8", name: "Claude Opus 4.8", context: 200_000, maxOutput: 128_000 },
  { id: "claude-opus-4-8[1m]", name: "Claude Opus 4.8 (1M)", context: 1_000_000, maxOutput: 128_000 },
  { id: "claude-fable-5", name: "Claude Fable 5", context: 1_000_000, maxOutput: 128_000 },
  { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", context: 200_000, maxOutput: 64_000 },
  { id: "claude-haiku-4-5", name: "Claude Haiku 4.5", context: 200_000, maxOutput: 64_000 },
  { id: "claude-opus-4-7", name: "Claude Opus 4.7", context: 200_000, maxOutput: 128_000 },
  { id: "claude-opus-4-7[1m]", name: "Claude Opus 4.7 (1M)", context: 1_000_000, maxOutput: 128_000 },
  { id: "claude-opus-4-6", name: "Claude Opus 4.6", context: 200_000, maxOutput: 128_000 },
];

const GOOGLE_MODELS: KnownModel[] = [
  { id: "gemini-3.5-flash", name: "Gemini 3.5 Flash", context: 1_048_576, maxOutput: 65_536 },
  { id: "gemini-3.1-pro-preview", name: "Gemini 3.1 Pro Preview", context: 1_048_576, maxOutput: 65_536 },
  {
    id: "gemini-3.1-pro-preview-customtools",
    name: "Gemini 3.1 Pro Preview (Custom Tools)",
    context: 1_048_576,
    maxOutput: 65_536,
  },
  { id: "gemini-3.1-flash-lite", name: "Gemini 3.1 Flash Lite", context: 1_048_576, maxOutput: 65_536 },
  { id: "gemini-3-flash-preview", name: "Gemini 3 Flash Preview", context: 1_048_576, maxOutput: 65_536 },
  { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro", context: 1_048_576, maxOutput: 65_536 },
  { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash", context: 1_048_576, maxOutput: 65_536 },
  { id: "gemini-2.5-flash-lite", name: "Gemini 2.5 Flash Lite", context: 1_048_576, maxOutput: 65_536 },
];

const GOOGLE_AI_PLAN_MODELS: KnownModel[] = [
  { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", context: 1_048_576, maxOutput: 65_536 },
  { id: "gemini-4-neon", name: "Gemini 4 Neon", context: 1_048_576, maxOutput: 65_536 },
  { id: "gemini-4-carbon", name: "Gemini 4 Carbon", context: 1_048_576, maxOutput: 65_536 },
  { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite", context: 1_048_576, maxOutput: 65_536 },
  { id: "gemini-flash-lite-latest", name: "Gemini Flash Lite Latest", context: 1_048_576, maxOutput: 65_536 },
  ...GOOGLE_MODELS,
];

const MISTRAL_MODELS: KnownModel[] = [
  { id: "mistral-medium-3-5", name: "Mistral Medium 3.5", context: 128_000, maxOutput: 32_768 },
  { id: "mistral-medium-latest", name: "Mistral Medium Latest", context: 128_000, maxOutput: 32_768 },
  { id: "mistral-small-latest", name: "Mistral Small Latest", context: 128_000, maxOutput: 32_768 },
  { id: "mistral-small-2603", name: "Mistral Small 2603", context: 128_000, maxOutput: 32_768 },
  { id: "mistral-large-latest", name: "Mistral Large Latest", context: 128_000, maxOutput: 32_768 },
  { id: "mistral-large-2512", name: "Mistral Large 2512", context: 128_000, maxOutput: 32_768 },
  { id: "mistral-medium-2508", name: "Mistral Medium 2508", context: 128_000, maxOutput: 32_768 },
  { id: "ministral-14b-2512", name: "Ministral 14B 2512", context: 128_000, maxOutput: 32_768 },
  { id: "ministral-8b-2512", name: "Ministral 8B 2512", context: 128_000, maxOutput: 32_768 },
  { id: "ministral-3b-2512", name: "Ministral 3B 2512", context: 128_000, maxOutput: 32_768 },
  { id: "magistral-medium-latest", name: "Magistral Medium Latest", context: 128_000, maxOutput: 32_768 },
  { id: "magistral-medium-2509", name: "Magistral Medium 2509", context: 128_000, maxOutput: 32_768 },
  { id: "magistral-small-latest", name: "Magistral Small Latest", context: 128_000, maxOutput: 32_768 },
  { id: "magistral-small-2509", name: "Magistral Small 2509", context: 128_000, maxOutput: 32_768 },
  { id: "codestral-latest", name: "Codestral Latest", context: 256_000, maxOutput: 32_768 },
  { id: "codestral-2508", name: "Codestral 2508", context: 256_000, maxOutput: 32_768 },
  { id: "devstral-2512", name: "Devstral 2512", context: 256_000, maxOutput: 32_768 },
];

const COHERE_MODELS: KnownModel[] = [
  { id: "command-a-plus-05-2026", name: "Command A Plus (05-2026)", context: 256_000, maxOutput: 8_192 },
  { id: "command-a-03-2025", name: "Command A (03-2025)", context: 256_000, maxOutput: 8_192 },
  { id: "command-a-reasoning-08-2025", name: "Command A Reasoning (08-2025)", context: 256_000, maxOutput: 32_768 },
  { id: "command-a-vision-07-2025", name: "Command A Vision (07-2025)", context: 128_000, maxOutput: 8_192 },
  { id: "command-a-translate-08-2025", name: "Command A Translate (08-2025)", context: 16_000, maxOutput: 8_192 },
  { id: "command-r7b-12-2024", name: "Command R7B (12-2024)", context: 128_000, maxOutput: 4_096 },
  { id: "command-r-08-2024", name: "Command R (08-2024)", context: 128_000, maxOutput: 4_096 },
  { id: "command-r-plus-08-2024", name: "Command R+ (08-2024)", context: 128_000, maxOutput: 4_096 },
  { id: "tiny-aya-global", name: "Tiny Aya Global", context: 8_192, maxOutput: 4_096 },
  { id: "tiny-aya-earth", name: "Tiny Aya Earth", context: 8_192, maxOutput: 4_096 },
  { id: "tiny-aya-fire", name: "Tiny Aya Fire", context: 8_192, maxOutput: 4_096 },
  { id: "tiny-aya-water", name: "Tiny Aya Water", context: 8_192, maxOutput: 4_096 },
  { id: "c4ai-aya-expanse-32b", name: "Aya Expanse 32B", context: 128_000, maxOutput: 4_096 },
  { id: "c4ai-aya-vision-32b", name: "Aya Vision 32B", context: 16_000, maxOutput: 4_096 },
];

const XAI_MODELS: KnownModel[] = [
  { id: "grok-4.3", name: "Grok 4.3", context: 256_000, maxOutput: 32_768 },
  { id: "grok-build-0.1", name: "Grok Build 0.1", context: 256_000, maxOutput: 32_768 },
  { id: "grok-4-1-fast", name: "Grok 4.1 Fast", context: 2_000_000, maxOutput: 32_768 },
  { id: "grok-4.20-multi-agent", name: "Grok 4.20 Multi-Agent", context: 256_000, maxOutput: 32_768 },
];

const IMAGE_GENERATION_MODELS: KnownModel[] = [
  { id: "gpt-image-2", name: "GPT Image 2", context: 0 },
  { id: "gpt-image-1.5", name: "GPT Image 1.5", context: 0 },
  { id: "gpt-image-1", name: "GPT Image 1", context: 0 },
  { id: "dall-e-3", name: "DALL-E 3", context: 0 },
  { id: "dall-e-2", name: "DALL-E 2", context: 0 },
  { id: "codex_subscription", name: "ChatGPT (Codex)", context: 0 },
  { id: "stable-image-ultra", name: "Stable Image Ultra", context: 0 },
  { id: "stable-image-core", name: "Stable Image Core", context: 0 },
  { id: "sd3.5-large", name: "SD 3.5 Large", context: 0 },
  { id: "sd3.5-large-turbo", name: "SD 3.5 Large Turbo", context: 0 },
  { id: "sd3.5-medium", name: "SD 3.5 Medium", context: 0 },
  { id: "sd3.5-flash", name: "SD 3.5 Flash", context: 0 },
  { id: "sd3-large", name: "SD 3 Large", context: 0 },
  { id: "sd3-large-turbo", name: "SD 3 Large Turbo", context: 0 },
  { id: "sd3-medium", name: "SD 3 Medium", context: 0 },
  { id: "black-forest-labs/FLUX.1-schnell-Free", name: "FLUX.1 Schnell (Free)", context: 0 },
  { id: "black-forest-labs/FLUX.1-schnell", name: "FLUX.1 Schnell", context: 0 },
  { id: "black-forest-labs/FLUX.1.1-pro", name: "FLUX 1.1 Pro", context: 0 },
  { id: "stabilityai/stable-diffusion-xl-base-1.0", name: "SDXL 1.0", context: 0 },
  { id: "gemini-3-pro-image", name: "Gemini 3 Pro Image", context: 0 },
  { id: "gemini-3.1-flash-image", name: "Gemini 3.1 Flash Image", context: 0 },
  { id: "gemini-2.5-flash-image", name: "Gemini 2.5 Flash Image", context: 0 },
  { id: "imagen-4.0-generate-001", name: "Imagen 4.0", context: 0 },
  { id: "imagen-4.0-ultra-generate-001", name: "Imagen 4.0 Ultra", context: 0 },
  { id: "imagen-4.0-fast-generate-001", name: "Imagen 4.0 Fast", context: 0 },
  { id: "google/gemini-2.5-flash-image", name: "Gemini 2.5 Flash Image (OpenRouter)", context: 0 },
  { id: "google/gemini-3.1-flash-image-preview", name: "Gemini 3.1 Flash Image Preview (OpenRouter)", context: 0 },
  { id: "black-forest-labs/flux.2-pro", name: "FLUX.2 Pro (OpenRouter)", context: 0 },
  { id: "black-forest-labs/flux.2-flex", name: "FLUX.2 Flex (OpenRouter)", context: 0 },
  { id: "sourceful/riverflow-v2-standard-preview", name: "Riverflow v2 Standard Preview", context: 0 },
  { id: "grok-imagine-image", name: "Grok Imagine Image", context: 0 },
  { id: "grok-2-image", name: "Grok 2 Image", context: 0 },
  { id: "nai-diffusion-4-5-full", name: "NovelAI Diffusion v4.5 Full", context: 0 },
  { id: "nai-diffusion-4-curated-preview", name: "NovelAI Diffusion v4 Curated Preview", context: 0 },
  { id: "nai-diffusion-3", name: "NovelAI Diffusion v3", context: 0 },
  { id: "pollinations", name: "Pollinations", context: 0 },
];

export const MODEL_LISTS: Record<APIProvider, KnownModel[]> = {
  openai: OPENAI_MODELS,
  openai_chatgpt: OPENAI_CHATGPT_MODELS,
  anthropic: ANTHROPIC_MODELS,
  claude_subscription: CLAUDE_SUBSCRIPTION_MODELS,
  google: GOOGLE_MODELS,
  google_ai_plan: GOOGLE_AI_PLAN_MODELS,
  google_vertex: GOOGLE_MODELS,
  mistral: MISTRAL_MODELS,
  cohere: COHERE_MODELS,
  openrouter: [],
  nanogpt: [],
  xai: XAI_MODELS,
  custom: OPENAI_MODELS,
  image_generation: IMAGE_GENERATION_MODELS,
};
