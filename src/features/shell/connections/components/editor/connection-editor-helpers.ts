import {
  IMAGE_DEFAULTS_STORAGE_KEY,
  createDefaultImageGenerationProfile,
  imageSourceToDefaultsService,
  normalizeImageGenerationProfile,
} from "../../../../../engine/contracts/constants/image-generation-defaults";
import { inferImageSource, normalizeOpenAIChatGPTModel } from "../../../../../engine/contracts/constants/model-lists";
import type { APIProvider } from "../../../../../engine/contracts/types/connection";
import type {
  ImageDefaultsService,
  ImageGenerationDefaultsProfile,
} from "../../../../../engine/contracts/types/image-generation-defaults";
import { connectionUsesOwnSamplingSettings } from "../../../../../engine/generation/recommended-generation-profile";
import { boolish, isRecord, parseRecord } from "../../../../../engine/generation/runtime-records";
import { hasEmbeddedTauriRuntime } from "../../../../../shared/api/remote-runtime";
import {
  ROLEPLAY_PARAMETER_DEFAULTS,
  getEditableGenerationParameters,
  parseEditableGenerationParameters,
  type EditableGenerationParameters,
} from "../../../../../shared/components/ui/generation-parameters";

export const API_KEY_EXTERNAL_LINKS: Partial<Record<APIProvider, { label: string; url: string }>> = {
  openai: { label: "Get an OpenAI API key", url: "https://platform.openai.com/api-keys" },
  anthropic: { label: "Get an Anthropic API key", url: "https://console.anthropic.com/settings/keys" },
  google: { label: "Get a Google AI Studio key", url: "https://aistudio.google.com/apikey" },
  mistral: { label: "Get a Mistral API key", url: "https://console.mistral.ai/api-keys" },
  cohere: { label: "Get a Cohere API key", url: "https://dashboard.cohere.com/api-keys" },
  openrouter: { label: "Get an OpenRouter API key", url: "https://openrouter.ai/keys" },
  nanogpt: { label: "Get a NanoGPT API key", url: "https://nano-gpt.com/api" },
  xai: { label: "Get an xAI API key", url: "https://console.x.ai" },
};

export const COMFY_OPTIONAL_PLACEHOLDERS = [
  "%negative_prompt%",
  "%width%",
  "%height%",
  "%seed%",
  "%model%",
  "%reference_image%",
  "%reference_image_name%",
  "%reference_image_name_01%",
] as const;

export interface ConnectionDraft {
  name: string;
  provider: APIProvider;
  baseUrl: string;
  apiKey: string;
  model: string;
  maxContext: number;
  maxParallelJobs: number;
  enableCaching: boolean;
  cachingAtDepth: number;
  claudeFastMode: boolean;
  isDefault: boolean;
  defaultForAgents: boolean;
  embeddingModel: string;
  embeddingBaseUrl: string;
  embeddingConnectionId: string;
  promptPresetId: string;
  openrouterProvider: string;
  imageGenerationSource: string;
  imageService: string;
  comfyuiWorkflow: string;
  imageEndpointId: string;
  maxTokensOverride: number | null;
  defaultParametersEnabled: boolean;
  useOwnSamplingSettings: boolean;
  defaultParameters: EditableGenerationParameters;
  imageDefaultsProfile: ImageGenerationDefaultsProfile | null;
  imageDefaultsExpanded: boolean;
}

export function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(numeric)));
}

export function formatTokenCount(tokens: number | null | undefined): string {
  if (tokens == null || !Number.isFinite(tokens) || tokens <= 0) return "Unknown";
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return `${Number.isInteger(millions) ? millions.toFixed(0) : millions.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    const thousands = tokens / 1_000;
    return `${Number.isInteger(thousands) ? thousands.toFixed(0) : thousands.toFixed(1)}K`;
  }
  return String(Math.trunc(tokens));
}

export function getLocalAuthFlags(provider: APIProvider, selectedImageService: string) {
  const isClaudeSubscriptionProvider = provider === "claude_subscription";
  const isGoogleAiPlanProvider = provider === "google_ai_plan";
  const usesLocalChatGptAuth = provider === "openai_chatgpt";
  const usesCodexSubscriptionImagegen =
    provider === "image_generation" && selectedImageService === "codex_subscription";
  const usesLocalAuthProvider =
    isClaudeSubscriptionProvider || isGoogleAiPlanProvider || usesLocalChatGptAuth || usesCodexSubscriptionImagegen;
  const showsConnectionTest = !usesCodexSubscriptionImagegen;

  const localAuthHint: "claude" | "chatgpt" | "codex-image" | null = isClaudeSubscriptionProvider
    ? "claude"
    : usesLocalChatGptAuth
      ? "chatgpt"
      : usesCodexSubscriptionImagegen
        ? "codex-image"
        : null;

  return {
    isClaudeSubscriptionProvider,
    isGoogleAiPlanProvider,
    usesLocalChatGptAuth,
    usesCodexSubscriptionImagegen,
    usesLocalAuthProvider,
    showsConnectionTest,
    localAuthHint,
  };
}

export function isWindowsEmbeddedRuntime(): boolean {
  return hasEmbeddedTauriRuntime() && typeof navigator !== "undefined" && /windows/i.test(navigator.userAgent);
}

export function isLocalAuthProviderRecord(provider: string, imageService?: string | null): boolean {
  return (
    provider === "claude_subscription" ||
    provider === "google_ai_plan" ||
    provider === "openai_chatgpt" ||
    (provider === "image_generation" && imageService === "codex_subscription")
  );
}

export interface ComfyWorkflowValidation {
  valid: boolean;
  errorMessage?: string;
  line?: number;
  charPos?: number;
  hasPromptPlaceholder: boolean;
  presentOptionalPlaceholders: string[];
}

export function validateComfyWorkflowJson(raw: string): ComfyWorkflowValidation | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    JSON.parse(trimmed);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid JSON";
    const posMatch = /position\s+(\d+)/i.exec(message);
    const lineMatch = /line\s+(\d+)/i.exec(message);
    const charPos = posMatch ? Number(posMatch[1]) : undefined;
    let line = lineMatch ? Number(lineMatch[1]) : undefined;
    if (line === undefined && charPos !== undefined && Number.isFinite(charPos)) {
      line = raw.slice(0, charPos).split("\n").length;
    }
    return {
      valid: false,
      errorMessage: message,
      line,
      charPos,
      hasPromptPlaceholder: false,
      presentOptionalPlaceholders: [],
    };
  }

  return {
    valid: true,
    hasPromptPlaceholder: trimmed.includes("%prompt%"),
    presentOptionalPlaceholders: COMFY_OPTIONAL_PLACEHOLDERS.filter((placeholder) => trimmed.includes(placeholder)),
  };
}

function readOptionalString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function readOptionalNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? Math.trunc(numeric) : null;
}

export function hydrateConnectionDraft(conn: Record<string, unknown>): ConnectionDraft {
  const provider = (readOptionalString(conn.provider) || "openai") as APIProvider;
  const baseUrl = readOptionalString(conn.baseUrl);
  const rawModel = readOptionalString(conn.model);
  const model = provider === "openai_chatgpt" ? normalizeOpenAIChatGPTModel(rawModel) : rawModel;

  const imageServiceRaw = readOptionalString(conn.imageService);
  const imageSourceRaw = readOptionalString(conn.imageGenerationSource);
  const resolvedImageSource =
    provider === "image_generation"
      ? imageSourceRaw || imageServiceRaw || inferImageSource(model, baseUrl)
      : imageSourceRaw;
  const resolvedImageService = imageServiceRaw || (provider === "image_generation" ? resolvedImageSource : "");

  const rawDefaultParams = parseRecord(conn.defaultParameters);
  const parsedEditable = parseEditableGenerationParameters(conn.defaultParameters);
  const editableParams = getEditableGenerationParameters(ROLEPLAY_PARAMETER_DEFAULTS, conn.defaultParameters);

  const defaultsService: ImageDefaultsService | null =
    provider === "image_generation" ? imageSourceToDefaultsService(resolvedImageService || resolvedImageSource) : null;
  const storedImageDefaults = isRecord(rawDefaultParams[IMAGE_DEFAULTS_STORAGE_KEY])
    ? rawDefaultParams[IMAGE_DEFAULTS_STORAGE_KEY]
    : null;
  const imageDefaultsProfile = defaultsService
    ? storedImageDefaults
      ? normalizeImageGenerationProfile(storedImageDefaults, defaultsService).profile
      : createDefaultImageGenerationProfile(defaultsService)
    : null;

  return {
    name: readOptionalString(conn.name),
    provider,
    baseUrl,
    apiKey: "",
    model,
    maxContext: clampInt(conn.maxContext, 128000, 0, 10_000_000),
    maxParallelJobs: clampInt(conn.maxParallelJobs, 1, 1, 16),
    enableCaching: boolish(conn.enableCaching, false),
    cachingAtDepth: clampInt(conn.cachingAtDepth, 5, 0, 100),
    claudeFastMode: boolish(conn.claudeFastMode, false),
    isDefault: boolish(conn.isDefault, false) || boolish(conn.default, false),
    defaultForAgents: boolish(conn.defaultForAgents, false),
    embeddingModel: readOptionalString(conn.embeddingModel),
    embeddingBaseUrl: readOptionalString(conn.embeddingBaseUrl),
    embeddingConnectionId: readOptionalString(conn.embeddingConnectionId),
    promptPresetId: readOptionalString(conn.promptPresetId),
    openrouterProvider: readOptionalString(conn.openrouterProvider),
    imageGenerationSource: resolvedImageSource,
    imageService: resolvedImageService,
    comfyuiWorkflow: readOptionalString(conn.comfyuiWorkflow),
    imageEndpointId: readOptionalString(conn.imageEndpointId),
    maxTokensOverride: readOptionalNumber(conn.maxTokensOverride),
    defaultParametersEnabled: Boolean(parsedEditable),
    useOwnSamplingSettings: connectionUsesOwnSamplingSettings(conn),
    defaultParameters: editableParams,
    imageDefaultsProfile,
    imageDefaultsExpanded: Boolean(defaultsService && storedImageDefaults),
  };
}
