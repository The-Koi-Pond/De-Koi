import type { APIProvider } from "../types/connection.js";

export interface KnownModel {
  id: string;
  name: string;
  context: number;
  maxOutput: number;
}

export interface ImageGenSource {
  id: string;
  name: string;
  description: string;
  defaultBaseUrl: string;
  requiresApiKey: boolean;
}

export function normalizeOpenAIChatGPTModel(model: string): string {
  const trimmed = model.trim();
  const lower = trimmed.toLowerCase();
  if (lower === "chat-latest" || lower.endsWith("-chat-latest")) {
    return "gpt-5.4-mini";
  }
  return trimmed;
}

export const IMAGE_GENERATION_SOURCES: ImageGenSource[] = [
  {
    id: "openai",
    name: "OpenAI (DALL-E)",
    description: "OpenAI image generation using GPT Image and DALL-E models.",
    defaultBaseUrl: "https://api.openai.com/v1",
    requiresApiKey: true,
  },
  {
    id: "codex_subscription",
    name: "Codex Subscription",
    description: "Generate images through your signed-in ChatGPT / Codex subscription.",
    defaultBaseUrl: "",
    requiresApiKey: false,
  },
  {
    id: "stability",
    name: "Stability AI",
    description: "Stability AI REST image generation (Stable Image Core, Ultra, and SD3/SD3.5).",
    defaultBaseUrl: "https://api.stability.ai/v2beta",
    requiresApiKey: true,
  },
  {
    id: "togetherai",
    name: "Together AI",
    description: "Hosted FLUX and Stable Diffusion image models via Together AI.",
    defaultBaseUrl: "https://api.together.xyz/v1",
    requiresApiKey: true,
  },
  {
    id: "novelai",
    name: "NovelAI",
    description: "NovelAI Diffusion image generation with anime and illustration styles.",
    defaultBaseUrl: "https://image.novelai.net",
    requiresApiKey: true,
  },
  {
    id: "openrouter",
    name: "OpenRouter Images",
    description: "Image-capable models routed through the OpenRouter API.",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    requiresApiKey: true,
  },
  {
    id: "google_image",
    name: "Google Gemini (Nano Banana)",
    description: "Google Gemini native image generation and Imagen models.",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    requiresApiKey: true,
  },
  {
    id: "xai",
    name: "xAI / Grok Imagine",
    description: "xAI Grok Imagine image generation API.",
    defaultBaseUrl: "https://api.x.ai/v1",
    requiresApiKey: true,
  },
  {
    id: "pollinations",
    name: "Pollinations",
    description: "Free remote image generation via Pollinations.ai.",
    defaultBaseUrl: "https://image.pollinations.ai",
    requiresApiKey: false,
  },
  {
    id: "horde",
    name: "Stable Horde",
    description: "Crowdsourced open image generation cluster via Stable Horde.",
    defaultBaseUrl: "https://stablehorde.net/api/v2",
    requiresApiKey: false,
  },
  {
    id: "automatic1111",
    name: "SD Web UI (AUTOMATIC1111 / Forge)",
    description: "Local Stable Diffusion Web UI (AUTOMATIC1111 or Forge) HTTP API.",
    defaultBaseUrl: "http://localhost:7860",
    requiresApiKey: false,
  },
  {
    id: "comfyui",
    name: "ComfyUI",
    description: "Local node-based ComfyUI workflow server.",
    defaultBaseUrl: "http://127.0.0.1:8188",
    requiresApiKey: false,
  },
  {
    id: "runpod_comfyui",
    name: "RunPod Serverless (ComfyUI)",
    description: "RunPod Serverless GPU endpoints running ComfyUI workflows.",
    defaultBaseUrl: "https://api.runpod.ai/v2",
    requiresApiKey: true,
  },
  {
    id: "drawthings",
    name: "Draw Things",
    description: "Local Draw Things HTTP API (AUTOMATIC1111-compatible).",
    defaultBaseUrl: "http://localhost:7860",
    requiresApiKey: false,
  },
  {
    id: "nanogpt",
    name: "NanoGPT",
    description: "Pay-per-image generation through the NanoGPT API.",
    defaultBaseUrl: "https://nano-gpt.com/api/v1",
    requiresApiKey: true,
  },
  {
    id: "blockentropy",
    name: "Block Entropy",
    description: "Hosted image generation via Block Entropy.",
    defaultBaseUrl: "https://api.blockentropy.ai",
    requiresApiKey: true,
  },
];

const EXACT_IMAGE_SOURCES = new Set<string>([
  "openai",
  "stability",
  "togetherai",
  "novelai",
  "pollinations",
  "horde",
  "blockentropy",
  "openrouter",
  "xai",
  "comfyui",
  "automatic1111",
  "runpod_comfyui",
  "gemini_image",
  "google_image",
  "codex_subscription",
]);

export function inferImageSource(model: string, baseUrl: string): string {
  const m = model.trim().toLowerCase();
  const u = baseUrl.trim().toLowerCase();

  if (EXACT_IMAGE_SOURCES.has(m)) {
    return m;
  }
  if (m === "drawthings") {
    return "automatic1111";
  }
  if (u.includes("generativelanguage.googleapis.com")) {
    return "google_image";
  }
  if (u.includes("nano-gpt.com")) {
    return "nanogpt";
  }
  if (u.includes("openrouter.ai")) {
    return "openrouter";
  }
  if (u.includes("api.x.ai") || u.includes("x.ai")) {
    return "xai";
  }
  if ((m.startsWith("grok-") && m.includes("image")) || (m.includes("grok") && m.includes("imagine"))) {
    return "xai";
  }
  if (m.startsWith("dall-e") || m.startsWith("gpt-image") || u.includes("openai.com")) {
    return "openai";
  }
  if (m.startsWith("sd3") || u.includes("stability.ai")) {
    return "stability";
  }
  if (m.includes("nai-diffusion") || u.includes("novelai.net")) {
    return "novelai";
  }
  if (m === "pollinations" || u.includes("pollinations.ai")) {
    return "pollinations";
  }
  if (m.includes("black-forest") || m.includes("flux") || u.includes("together.xyz")) {
    return "togetherai";
  }
  if (u.includes("stablehorde.net")) {
    return "horde";
  }
  if (u.includes("blockentropy")) {
    return "blockentropy";
  }
  if (u.includes(":8188") || u.includes("comfyui")) {
    return "comfyui";
  }
  if (u.includes("runpod.ai")) {
    return "runpod_comfyui";
  }
  if (u.includes(":7860") && !u.includes("drawthings")) {
    return "automatic1111";
  }
  if ((m.includes("gemini") && m.includes("image")) || m.includes("imagen")) {
    return "gemini_image";
  }
  return "openai";
}

const OPENAI_MODELS: KnownModel[] = [
  // GPT-5.5
  { id: "gpt-5.5", name: "GPT-5.5", context: 1050000, maxOutput: 128000 },
  { id: "gpt-5.5-2026-04-23", name: "GPT-5.5 (2026-04-23)", context: 1050000, maxOutput: 128000 },
  { id: "gpt-5.5-pro", name: "GPT-5.5 Pro", context: 1050000, maxOutput: 128000 },
  { id: "gpt-5.5-pro-2026-04-23", name: "GPT-5.5 Pro (2026-04-23)", context: 1050000, maxOutput: 128000 },
  // GPT-5.4
  { id: "gpt-5.4", name: "GPT-5.4", context: 1050000, maxOutput: 128000 },
  { id: "gpt-5.4-2026-03-05", name: "GPT-5.4 (2026-03-05)", context: 1050000, maxOutput: 128000 },
  { id: "gpt-5.4-pro", name: "GPT-5.4 Pro", context: 1050000, maxOutput: 128000 },
  { id: "gpt-5.4-pro-2026-03-05", name: "GPT-5.4 Pro (2026-03-05)", context: 1050000, maxOutput: 128000 },
  { id: "gpt-5.4-mini", name: "GPT-5.4 Mini", context: 400000, maxOutput: 128000 },
  { id: "gpt-5.4-mini-2026-03-17", name: "GPT-5.4 Mini (2026-03-17)", context: 400000, maxOutput: 128000 },
  { id: "gpt-5.4-nano", name: "GPT-5.4 Nano", context: 400000, maxOutput: 128000 },
  { id: "gpt-5.4-nano-2026-03-17", name: "GPT-5.4 Nano (2026-03-17)", context: 400000, maxOutput: 128000 },
  // GPT-5.2
  { id: "gpt-5.2", name: "GPT-5.2", context: 1000000, maxOutput: 32768 },
  { id: "gpt-5.2-2025-12-11", name: "GPT-5.2 (2025-12-11)", context: 1000000, maxOutput: 32768 },
  { id: "gpt-5.2-chat-latest", name: "GPT-5.2 Chat Latest", context: 1000000, maxOutput: 32768 },
  { id: "gpt-5.2-pro", name: "GPT-5.2 Pro", context: 400000, maxOutput: 128000 },
  { id: "gpt-5.2-pro-2025-12-11", name: "GPT-5.2 Pro (2025-12-11)", context: 400000, maxOutput: 128000 },
  // GPT-5.1
  { id: "gpt-5.1", name: "GPT-5.1", context: 1000000, maxOutput: 32768 },
  { id: "gpt-5.1-2025-11-13", name: "GPT-5.1 (2025-11-13)", context: 1000000, maxOutput: 32768 },
  { id: "gpt-5.1-chat-latest", name: "GPT-5.1 Chat Latest", context: 1000000, maxOutput: 32768 },
  // GPT-5
  { id: "gpt-5", name: "GPT-5", context: 400000, maxOutput: 128000 },
  { id: "gpt-5-2025-08-07", name: "GPT-5 (2025-08-07)", context: 400000, maxOutput: 128000 },
  { id: "gpt-5-mini", name: "GPT-5 Mini", context: 400000, maxOutput: 128000 },
  { id: "gpt-5-mini-2025-08-07", name: "GPT-5 Mini (2025-08-07)", context: 400000, maxOutput: 128000 },
  { id: "gpt-5-nano", name: "GPT-5 Nano", context: 400000, maxOutput: 128000 },
  { id: "gpt-5-nano-2025-08-07", name: "GPT-5 Nano (2025-08-07)", context: 400000, maxOutput: 128000 },
  { id: "chat-latest", name: "Chat Latest", context: 400000, maxOutput: 128000 },
  { id: "gpt-5-chat-latest", name: "GPT-5 Chat Latest", context: 128000, maxOutput: 16384 },
  // GPT-4o
  { id: "gpt-4o", name: "GPT-4o", context: 128000, maxOutput: 16384 },
  { id: "gpt-4o-2024-11-20", name: "GPT-4o (2024-11-20)", context: 128000, maxOutput: 16384 },
  { id: "gpt-4o-2024-08-06", name: "GPT-4o (2024-08-06)", context: 128000, maxOutput: 16384 },
  { id: "chatgpt-4o-latest", name: "ChatGPT-4o Latest", context: 128000, maxOutput: 16384 },
  { id: "gpt-4o-mini", name: "GPT-4o Mini", context: 128000, maxOutput: 16384 },
  { id: "gpt-4o-mini-2024-07-18", name: "GPT-4o Mini (2024-07-18)", context: 128000, maxOutput: 16384 },
  { id: "gpt-4o-2024-05-13", name: "GPT-4o (2024-05-13)", context: 128000, maxOutput: 4096 },
  // GPT-4.1
  { id: "gpt-4.1", name: "GPT-4.1", context: 1047576, maxOutput: 32768 },
  { id: "gpt-4.1-2025-04-14", name: "GPT-4.1 (2025-04-14)", context: 1047576, maxOutput: 32768 },
  { id: "gpt-4.1-mini", name: "GPT-4.1 Mini", context: 1047576, maxOutput: 32768 },
  { id: "gpt-4.1-mini-2025-04-14", name: "GPT-4.1 Mini (2025-04-14)", context: 1047576, maxOutput: 32768 },
  { id: "gpt-4.1-nano", name: "GPT-4.1 Nano", context: 1047576, maxOutput: 32768 },
  { id: "gpt-4.1-nano-2025-04-14", name: "GPT-4.1 Nano (2025-04-14)", context: 1047576, maxOutput: 32768 },
  // o-series
  { id: "o1", name: "o1", context: 200000, maxOutput: 100000 },
  { id: "o1-2024-12-17", name: "o1 (2024-12-17)", context: 200000, maxOutput: 100000 },
  { id: "o1-pro", name: "o1 Pro", context: 200000, maxOutput: 100000 },
  { id: "o1-pro-2025-03-19", name: "o1 Pro (2025-03-19)", context: 200000, maxOutput: 100000 },
  { id: "o3", name: "o3", context: 200000, maxOutput: 100000 },
  { id: "o3-2025-04-16", name: "o3 (2025-04-16)", context: 200000, maxOutput: 100000 },
  { id: "o3-mini", name: "o3 Mini", context: 200000, maxOutput: 100000 },
  { id: "o3-mini-2025-01-31", name: "o3 Mini (2025-01-31)", context: 200000, maxOutput: 100000 },
  { id: "o4-mini", name: "o4 Mini", context: 200000, maxOutput: 100000 },
  { id: "o4-mini-2025-04-16", name: "o4 Mini (2025-04-16)", context: 200000, maxOutput: 100000 },
  { id: "o1-mini", name: "o1 Mini", context: 128000, maxOutput: 65536 },
  { id: "o1-mini-2024-09-12", name: "o1 Mini (2024-09-12)", context: 128000, maxOutput: 65536 },
  // Codex
  { id: "gpt-5.3-codex", name: "GPT-5.3 Codex", context: 400000, maxOutput: 128000 },
  { id: "gpt-5.2-codex", name: "GPT-5.2 Codex", context: 400000, maxOutput: 128000 },
  { id: "gpt-5.1-codex", name: "GPT-5.1 Codex", context: 400000, maxOutput: 128000 },
  { id: "gpt-5.1-codex-max", name: "GPT-5.1 Codex Max", context: 400000, maxOutput: 128000 },
  { id: "gpt-5.1-codex-mini", name: "GPT-5.1 Codex Mini", context: 400000, maxOutput: 128000 },
  { id: "gpt-5-codex", name: "GPT-5 Codex", context: 400000, maxOutput: 128000 },
  { id: "codex-mini-latest", name: "Codex Mini Latest", context: 200000, maxOutput: 100000 },
  // GPT-4.5 / GPT-4 / GPT-3.5 / legacy
  { id: "gpt-4.5-preview", name: "GPT-4.5 Preview", context: 128000, maxOutput: 16384 },
  { id: "gpt-4.5-preview-2025-02-27", name: "GPT-4.5 Preview (2025-02-27)", context: 128000, maxOutput: 16384 },
  { id: "gpt-4-turbo", name: "GPT-4 Turbo", context: 128000, maxOutput: 4096 },
  { id: "gpt-4-turbo-2024-04-09", name: "GPT-4 Turbo (2024-04-09)", context: 128000, maxOutput: 4096 },
  { id: "gpt-4-turbo-preview", name: "GPT-4 Turbo Preview", context: 128000, maxOutput: 4096 },
  { id: "gpt-4-0125-preview", name: "GPT-4 (0125 Preview)", context: 128000, maxOutput: 4096 },
  { id: "gpt-4-1106-preview", name: "GPT-4 (1106 Preview)", context: 128000, maxOutput: 4096 },
  { id: "gpt-4", name: "GPT-4", context: 8192, maxOutput: 4096 },
  { id: "gpt-4-0613", name: "GPT-4 (0613)", context: 8192, maxOutput: 4096 },
  { id: "gpt-4-0314", name: "GPT-4 (0314)", context: 8192, maxOutput: 4096 },
  { id: "gpt-3.5-turbo", name: "GPT-3.5 Turbo", context: 16385, maxOutput: 4096 },
  { id: "gpt-3.5-turbo-0125", name: "GPT-3.5 Turbo (0125)", context: 16385, maxOutput: 4096 },
  { id: "gpt-3.5-turbo-1106", name: "GPT-3.5 Turbo (1106)", context: 16385, maxOutput: 4096 },
  { id: "gpt-3.5-turbo-instruct", name: "GPT-3.5 Turbo Instruct", context: 4096, maxOutput: 4096 },
  { id: "babbage-002", name: "Babbage 002", context: 16384, maxOutput: 4096 },
  { id: "davinci-002", name: "Davinci 002", context: 16384, maxOutput: 4096 },
];

const GOOGLE_MODELS: KnownModel[] = [
  // Gemini 3.5
  { id: "gemini-3.5-flash", name: "Gemini 3.5 Flash", context: 1000000, maxOutput: 65536 },
  // Gemini 3.1
  { id: "gemini-3.1-pro-preview", name: "Gemini 3.1 Pro Preview", context: 1000000, maxOutput: 65536 },
  {
    id: "gemini-3.1-pro-preview-customtools",
    name: "Gemini 3.1 Pro Preview (Custom Tools)",
    context: 1000000,
    maxOutput: 65536,
  },
  { id: "gemini-3.1-flash-lite", name: "Gemini 3.1 Flash Lite", context: 1000000, maxOutput: 65536 },
  { id: "gemini-3.1-flash-image-preview", name: "Gemini 3.1 Flash Image Preview", context: 128000, maxOutput: 32768 },
  // Gemini 3.0
  { id: "gemini-3-pro-preview", name: "Gemini 3 Pro Preview", context: 1000000, maxOutput: 65536 },
  { id: "gemini-3-flash-preview", name: "Gemini 3 Flash Preview", context: 1000000, maxOutput: 65536 },
  { id: "gemini-3-pro-image-preview", name: "Gemini 3 Pro Image Preview", context: 65536, maxOutput: 32768 },
  // Gemini 2.5
  { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro", context: 1000000, maxOutput: 65536 },
  { id: "gemini-2.5-pro-preview-06-05", name: "Gemini 2.5 Pro Preview (06-05)", context: 1000000, maxOutput: 65536 },
  { id: "gemini-2.5-pro-preview-05-06", name: "Gemini 2.5 Pro Preview (05-06)", context: 1000000, maxOutput: 65536 },
  { id: "gemini-2.5-pro-preview-03-25", name: "Gemini 2.5 Pro Preview (03-25)", context: 1000000, maxOutput: 65536 },
  { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash", context: 1000000, maxOutput: 65536 },
  {
    id: "gemini-2.5-flash-preview-09-2025",
    name: "Gemini 2.5 Flash Preview (09-2025)",
    context: 1000000,
    maxOutput: 65536,
  },
  {
    id: "gemini-2.5-flash-preview-05-20",
    name: "Gemini 2.5 Flash Preview (05-20)",
    context: 1000000,
    maxOutput: 65536,
  },
  { id: "gemini-2.5-flash-lite", name: "Gemini 2.5 Flash Lite", context: 1000000, maxOutput: 65536 },
  {
    id: "gemini-2.5-flash-lite-preview-09-2025",
    name: "Gemini 2.5 Flash Lite Preview (09-2025)",
    context: 1000000,
    maxOutput: 65536,
  },
  {
    id: "gemini-2.5-flash-lite-preview-06-17",
    name: "Gemini 2.5 Flash Lite Preview (06-17)",
    context: 1000000,
    maxOutput: 65536,
  },
  { id: "gemini-2.5-flash-image", name: "Gemini 2.5 Flash Image", context: 32767, maxOutput: 8192 },
  { id: "gemini-2.5-flash-image-preview", name: "Gemini 2.5 Flash Image Preview", context: 32767, maxOutput: 8192 },
  // Gemini 2.0
  { id: "gemini-2.0-pro-exp-02-05", name: "Gemini 2.0 Pro Exp (02-05)", context: 1000000, maxOutput: 8192 },
  { id: "gemini-2.0-pro-exp", name: "Gemini 2.0 Pro Exp", context: 1000000, maxOutput: 8192 },
  { id: "gemini-exp-1206", name: "Gemini Exp 1206", context: 1000000, maxOutput: 8192 },
  { id: "gemini-2.0-flash-001", name: "Gemini 2.0 Flash 001", context: 1000000, maxOutput: 8192 },
  {
    id: "gemini-2.0-flash-exp-image-generation",
    name: "Gemini 2.0 Flash Exp Image Generation",
    context: 1000000,
    maxOutput: 8192,
  },
  {
    id: "gemini-2.0-flash-preview-image-generation",
    name: "Gemini 2.0 Flash Preview Image Generation",
    context: 1000000,
    maxOutput: 8192,
  },
  { id: "gemini-2.0-flash-exp", name: "Gemini 2.0 Flash Exp", context: 1000000, maxOutput: 8192 },
  { id: "gemini-2.0-flash", name: "Gemini 2.0 Flash", context: 1000000, maxOutput: 8192 },
  { id: "gemini-2.0-flash-lite-001", name: "Gemini 2.0 Flash Lite 001", context: 1000000, maxOutput: 8192 },
  {
    id: "gemini-2.0-flash-lite-preview-02-05",
    name: "Gemini 2.0 Flash Lite Preview (02-05)",
    context: 1000000,
    maxOutput: 8192,
  },
  { id: "gemini-2.0-flash-lite-preview", name: "Gemini 2.0 Flash Lite Preview", context: 1000000, maxOutput: 8192 },
  { id: "gemini-2.0-flash-lite", name: "Gemini 2.0 Flash Lite", context: 1000000, maxOutput: 8192 },
  {
    id: "gemini-2.0-flash-thinking-exp-01-21",
    name: "Gemini 2.0 Flash Thinking Exp (01-21)",
    context: 1000000,
    maxOutput: 65536,
  },
  {
    id: "gemini-2.0-flash-thinking-exp-1219",
    name: "Gemini 2.0 Flash Thinking Exp (1219)",
    context: 1000000,
    maxOutput: 65536,
  },
  { id: "gemini-2.0-flash-thinking-exp", name: "Gemini 2.0 Flash Thinking Exp", context: 1000000, maxOutput: 65536 },
  // Gemma
  { id: "gemma-3n-e4b-it", name: "Gemma 3n E4B IT", context: 32768, maxOutput: 8192 },
  { id: "gemma-3n-e2b-it", name: "Gemma 3n E2B IT", context: 32768, maxOutput: 8192 },
  { id: "gemma-3-27b-it", name: "Gemma 3 27B IT", context: 32768, maxOutput: 8192 },
  { id: "gemma-3-12b-it", name: "Gemma 3 12B IT", context: 32768, maxOutput: 8192 },
  { id: "gemma-3-4b-it", name: "Gemma 3 4B IT", context: 32768, maxOutput: 8192 },
  { id: "gemma-3-1b-it", name: "Gemma 3 1B IT", context: 32768, maxOutput: 8192 },
  // LearnLM & Robotics
  { id: "learnlm-2.0-flash-experimental", name: "LearnLM 2.0 Flash Experimental", context: 1000000, maxOutput: 8192 },
  { id: "gemini-robotics-er-1.5-preview", name: "Gemini Robotics ER 1.5 Preview", context: 1000000, maxOutput: 8192 },
];

export const MODEL_LISTS: Record<APIProvider, KnownModel[]> = {
  openai: OPENAI_MODELS,
  openai_chatgpt: [
    { id: "gpt-5.5", name: "GPT-5.5", context: 1050000, maxOutput: 128000 },
    { id: "gpt-5.4", name: "GPT-5.4", context: 1050000, maxOutput: 128000 },
    { id: "gpt-5.4-mini", name: "GPT-5.4 Mini", context: 400000, maxOutput: 128000 },
    { id: "gpt-5.3-codex-spark", name: "GPT-5.3 Codex Spark", context: 400000, maxOutput: 128000 },
    { id: "codex-auto-review", name: "Codex Auto Review", context: 400000, maxOutput: 128000 },
  ],
  anthropic: [
    { id: "claude-opus-5-5", name: "Claude Opus 5.5", context: 1000000, maxOutput: 128000 },
    { id: "claude-opus-4-8", name: "Claude Opus 4.8", context: 1000000, maxOutput: 128000 },
    { id: "claude-fable-5", name: "Claude Fable 5", context: 1000000, maxOutput: 128000 },
    { id: "claude-mythos-5", name: "Claude Mythos 5", context: 1000000, maxOutput: 128000 },
    { id: "claude-opus-4-7", name: "Claude Opus 4.7", context: 1000000, maxOutput: 128000 },
    { id: "claude-opus-4-6", name: "Claude Opus 4.6", context: 1000000, maxOutput: 128000 },
    { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", context: 1000000, maxOutput: 64000 },
    { id: "claude-opus-4-5", name: "Claude Opus 4.5", context: 1000000, maxOutput: 32000 },
    { id: "claude-opus-4-5-20251101", name: "Claude Opus 4.5 (2025-11-01)", context: 1000000, maxOutput: 32000 },
    { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5", context: 1000000, maxOutput: 16000 },
    { id: "claude-sonnet-4-5-20250929", name: "Claude Sonnet 4.5 (2025-09-29)", context: 1000000, maxOutput: 16000 },
    { id: "claude-haiku-4-5", name: "Claude Haiku 4.5", context: 200000, maxOutput: 64000 },
    { id: "claude-haiku-4-5-20251001", name: "Claude Haiku 4.5 (2025-10-01)", context: 200000, maxOutput: 64000 },
    { id: "claude-opus-4-1", name: "Claude Opus 4.1", context: 200000, maxOutput: 32000 },
    { id: "claude-opus-4-1-20250805", name: "Claude Opus 4.1 (2025-08-05)", context: 200000, maxOutput: 32000 },
    { id: "claude-opus-4-0", name: "Claude Opus 4.0", context: 200000, maxOutput: 32000 },
    { id: "claude-opus-4-20250514", name: "Claude Opus 4 (2025-05-14)", context: 200000, maxOutput: 32000 },
    { id: "claude-sonnet-4-0", name: "Claude Sonnet 4.0", context: 200000, maxOutput: 16000 },
    { id: "claude-sonnet-4-20250514", name: "Claude Sonnet 4 (2025-05-14)", context: 200000, maxOutput: 16000 },
    { id: "claude-3-7-sonnet-latest", name: "Claude 3.7 Sonnet Latest", context: 200000, maxOutput: 128000 },
    { id: "claude-3-7-sonnet-20250219", name: "Claude 3.7 Sonnet (2025-02-19)", context: 200000, maxOutput: 128000 },
    { id: "claude-3-5-sonnet-latest", name: "Claude 3.5 Sonnet Latest", context: 200000, maxOutput: 8192 },
    { id: "claude-3-5-sonnet-20241022", name: "Claude 3.5 Sonnet (2024-10-22)", context: 200000, maxOutput: 8192 },
    { id: "claude-3-5-sonnet-20240620", name: "Claude 3.5 Sonnet (2024-06-20)", context: 200000, maxOutput: 8192 },
    { id: "claude-3-5-haiku-latest", name: "Claude 3.5 Haiku Latest", context: 200000, maxOutput: 8192 },
    { id: "claude-3-5-haiku-20241022", name: "Claude 3.5 Haiku (2024-10-22)", context: 200000, maxOutput: 8192 },
    { id: "claude-3-opus-20240229", name: "Claude 3 Opus (2024-02-29)", context: 200000, maxOutput: 4096 },
    { id: "claude-3-haiku-20240307", name: "Claude 3 Haiku (2024-03-07)", context: 200000, maxOutput: 4096 },
  ],
  claude_subscription: [
    { id: "claude-opus-5-5", name: "Claude Opus 5.5", context: 1000000, maxOutput: 128000 },
    { id: "claude-opus-4-8", name: "Claude Opus 4.8", context: 1000000, maxOutput: 128000 },
    { id: "claude-opus-4-8[1m]", name: "Claude Opus 4.8 (1M)", context: 1000000, maxOutput: 128000 },
    { id: "claude-fable-5", name: "Claude Fable 5", context: 1000000, maxOutput: 128000 },
    { id: "claude-opus-4-7", name: "Claude Opus 4.7", context: 1000000, maxOutput: 128000 },
    { id: "claude-opus-4-7[1m]", name: "Claude Opus 4.7 (1M)", context: 1000000, maxOutput: 128000 },
    { id: "claude-opus-4-6", name: "Claude Opus 4.6", context: 1000000, maxOutput: 128000 },
    { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", context: 1000000, maxOutput: 64000 },
    { id: "claude-haiku-4-5", name: "Claude Haiku 4.5", context: 200000, maxOutput: 64000 },
  ],
  google: GOOGLE_MODELS,
  google_ai_plan: [
    { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", context: 1048576, maxOutput: 65536 },
    { id: "gemini-4-neon", name: "Gemini 4 Neon", context: 983040, maxOutput: 65536 },
    { id: "gemini-4-carbon", name: "Gemini 4 Carbon", context: 1048576, maxOutput: 65536 },
    { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite", context: 1048576, maxOutput: 65536 },
    { id: "gemini-flash-lite-latest", name: "Gemini Flash Lite Latest", context: 1048576, maxOutput: 65536 },
  ],
  google_vertex: GOOGLE_MODELS,
  mistral: [
    { id: "mistral-medium-3-5", name: "Mistral Medium 3.5", context: 256000, maxOutput: 8192 },
    { id: "mistral-medium-latest", name: "Mistral Medium Latest", context: 256000, maxOutput: 8192 },
    { id: "mistral-small-latest", name: "Mistral Small Latest", context: 256000, maxOutput: 8192 },
    { id: "mistral-small-2603", name: "Mistral Small (2603)", context: 256000, maxOutput: 8192 },
    { id: "mistral-large-latest", name: "Mistral Large Latest", context: 256000, maxOutput: 8192 },
    { id: "mistral-large-2512", name: "Mistral Large (2512)", context: 256000, maxOutput: 8192 },
    { id: "mistral-medium-2508", name: "Mistral Medium (2508)", context: 256000, maxOutput: 8192 },
    { id: "ministral-14b-2512", name: "Ministral 14B (2512)", context: 256000, maxOutput: 8192 },
    { id: "ministral-8b-2512", name: "Ministral 8B (2512)", context: 256000, maxOutput: 8192 },
    { id: "ministral-3b-2512", name: "Ministral 3B (2512)", context: 256000, maxOutput: 8192 },
    { id: "devstral-2512", name: "Devstral (2512)", context: 256000, maxOutput: 8192 },
    { id: "magistral-medium-latest", name: "Magistral Medium Latest", context: 128000, maxOutput: 8192 },
    { id: "magistral-medium-2509", name: "Magistral Medium (2509)", context: 128000, maxOutput: 8192 },
    { id: "magistral-small-latest", name: "Magistral Small Latest", context: 128000, maxOutput: 8192 },
    { id: "magistral-small-2509", name: "Magistral Small (2509)", context: 128000, maxOutput: 8192 },
    { id: "codestral-latest", name: "Codestral Latest", context: 128000, maxOutput: 8192 },
    { id: "codestral-2508", name: "Codestral (2508)", context: 128000, maxOutput: 8192 },
  ],
  cohere: [
    { id: "command-a-plus-05-2026", name: "Command A Plus (05-2026)", context: 128000, maxOutput: 64000 },
    { id: "command-a-03-2025", name: "Command A (03-2025)", context: 256000, maxOutput: 8192 },
    { id: "command-a-reasoning-08-2025", name: "Command A Reasoning (08-2025)", context: 256000, maxOutput: 32000 },
    { id: "command-a-vision-07-2025", name: "Command A Vision (07-2025)", context: 128000, maxOutput: 8192 },
    { id: "command-a-translate-08-2025", name: "Command A Translate (08-2025)", context: 8192, maxOutput: 8192 },
    { id: "command-r7b-12-2024", name: "Command R7B (12-2024)", context: 128000, maxOutput: 4096 },
    { id: "command-r-08-2024", name: "Command R (08-2024)", context: 128000, maxOutput: 4096 },
    { id: "command-r-plus-08-2024", name: "Command R+ (08-2024)", context: 128000, maxOutput: 4096 },
    { id: "c4ai-aya-expanse-32b", name: "C4AI Aya Expanse 32B", context: 128000, maxOutput: 4096 },
    { id: "tiny-aya-global", name: "Tiny Aya Global", context: 8192, maxOutput: 8192 },
    { id: "tiny-aya-earth", name: "Tiny Aya Earth", context: 8192, maxOutput: 8192 },
    { id: "tiny-aya-fire", name: "Tiny Aya Fire", context: 8192, maxOutput: 8192 },
    { id: "tiny-aya-water", name: "Tiny Aya Water", context: 8192, maxOutput: 8192 },
    { id: "c4ai-aya-vision-32b", name: "C4AI Aya Vision 32B", context: 16000, maxOutput: 4096 },
  ],
  openrouter: [],
  nanogpt: [],
  xai: [
    { id: "grok-4.3", name: "Grok 4.3", context: 1000000, maxOutput: 0 },
    { id: "grok-build-0.1", name: "Grok Build 0.1", context: 256000, maxOutput: 0 },
    { id: "grok-4-1-fast", name: "Grok 4.1 Fast", context: 2000000, maxOutput: 0 },
    { id: "grok-4.20-multi-agent", name: "Grok 4.20 Multi-Agent", context: 2000000, maxOutput: 0 },
  ],
  custom: OPENAI_MODELS,
  image_generation: [
    { id: "codex_subscription", name: "Codex Subscription", context: 0, maxOutput: 0 },
    { id: "gpt-image-2", name: "GPT Image 2", context: 0, maxOutput: 0 },
    { id: "gpt-image-1.5", name: "GPT Image 1.5", context: 0, maxOutput: 0 },
    { id: "dall-e-3", name: "DALL-E 3", context: 0, maxOutput: 0 },
    { id: "dall-e-2", name: "DALL-E 2", context: 0, maxOutput: 0 },
    { id: "gpt-image-1", name: "GPT Image 1", context: 0, maxOutput: 0 },
    { id: "stable-image-core", name: "Stable Image Core", context: 0, maxOutput: 0 },
    { id: "stable-image-ultra", name: "Stable Image Ultra", context: 0, maxOutput: 0 },
    { id: "sd3-large", name: "SD3 Large", context: 0, maxOutput: 0 },
    { id: "sd3-large-turbo", name: "SD3 Large Turbo", context: 0, maxOutput: 0 },
    { id: "sd3-medium", name: "SD3 Medium", context: 0, maxOutput: 0 },
    { id: "sd3.5-large", name: "SD3.5 Large", context: 0, maxOutput: 0 },
    { id: "sd3.5-large-turbo", name: "SD3.5 Large Turbo", context: 0, maxOutput: 0 },
    { id: "sd3.5-medium", name: "SD3.5 Medium", context: 0, maxOutput: 0 },
    { id: "sd3.5-flash", name: "SD3.5 Flash", context: 0, maxOutput: 0 },
    {
      id: "black-forest-labs/FLUX.1-schnell-Free",
      name: "FLUX.1 Schnell (Free)",
      context: 0,
      maxOutput: 0,
    },
    { id: "black-forest-labs/FLUX.1-schnell", name: "FLUX.1 Schnell", context: 0, maxOutput: 0 },
    { id: "black-forest-labs/FLUX.1.1-pro", name: "FLUX.1.1 Pro", context: 0, maxOutput: 0 },
    {
      id: "stabilityai/stable-diffusion-xl-base-1.0",
      name: "Stable Diffusion XL Base 1.0",
      context: 0,
      maxOutput: 0,
    },
    { id: "gemini-3-pro-image", name: "Gemini 3 Pro Image", context: 0, maxOutput: 0 },
    { id: "gemini-3.1-flash-image", name: "Gemini 3.1 Flash Image", context: 0, maxOutput: 0 },
    { id: "gemini-2.5-flash-image", name: "Gemini 2.5 Flash Image", context: 0, maxOutput: 0 },
    { id: "imagen-4.0-generate-001", name: "Imagen 4.0", context: 0, maxOutput: 0 },
    { id: "imagen-4.0-ultra-generate-001", name: "Imagen 4.0 Ultra", context: 0, maxOutput: 0 },
    { id: "imagen-4.0-fast-generate-001", name: "Imagen 4.0 Fast", context: 0, maxOutput: 0 },
    { id: "google/gemini-2.5-flash-image", name: "Gemini 2.5 Flash Image (OpenRouter)", context: 0, maxOutput: 0 },
    {
      id: "google/gemini-3.1-flash-image-preview",
      name: "Gemini 3.1 Flash Image Preview (OpenRouter)",
      context: 0,
      maxOutput: 0,
    },
    { id: "black-forest-labs/flux.2-pro", name: "FLUX.2 Pro", context: 0, maxOutput: 0 },
    { id: "black-forest-labs/flux.2-flex", name: "FLUX.2 Flex", context: 0, maxOutput: 0 },
    { id: "sourceful/riverflow-v2-standard-preview", name: "Riverflow V2 Standard Preview", context: 0, maxOutput: 0 },
    { id: "grok-imagine-image", name: "Grok Imagine Image", context: 0, maxOutput: 0 },
    { id: "grok-2-image", name: "Grok 2 Image", context: 0, maxOutput: 0 },
    { id: "nai-diffusion-4-curated-preview", name: "NovelAI Diffusion 4 Curated Preview", context: 0, maxOutput: 0 },
    { id: "nai-diffusion-4-5-full", name: "NovelAI Diffusion 4.5 Full", context: 0, maxOutput: 0 },
    { id: "nai-diffusion-3", name: "NovelAI Diffusion 3", context: 0, maxOutput: 0 },
    { id: "pollinations", name: "Pollinations", context: 0, maxOutput: 0 },
  ],
};
