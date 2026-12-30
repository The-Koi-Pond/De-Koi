import type { GenerationPromptSnapshotInfo } from "../contracts/types/chat";
import { boolish, isRecord, readString, type JsonRecord } from "./runtime-records";

const FREE_MODEL_THINKING_HEADROOM_TOKENS = 4096;

const RESERVED_CUSTOM_PARAMETER_KEYS = new Set([
  "model",
  "messages",
  "input",
  "contents",
  "systemInstruction",
  "stream",
  "tools",
]);

const SAMPLING_PARAMETER_KEYS = new Set([
  "temperature",
  "top_p",
  "topP",
  "top_k",
  "topK",
  "frequency_penalty",
  "frequencyPenalty",
  "presence_penalty",
  "presencePenalty",
]);

const STOP_PARAMETER_KEYS = new Set(["stop", "stopSequences", "stop_sequences"]);

const OPENAI_RESPONSES_UNSUPPORTED_CUSTOM_PARAMETER_KEYS = new Set([
  "top_k",
  "topK",
  "frequency_penalty",
  "frequencyPenalty",
  "presence_penalty",
  "presencePenalty",
  "stop",
  "stopSequences",
  "stop_sequences",
]);

const OPENAI_RESPONSES_REASONING_UNSUPPORTED_CUSTOM_PARAMETER_KEYS = new Set([
  ...OPENAI_RESPONSES_UNSUPPORTED_CUSTOM_PARAMETER_KEYS,
  "top_logprobs",
  "topLogprobs",
]);

const MISTRAL_UNSUPPORTED_CUSTOM_PARAMETER_KEYS = new Set([
  "seed",
  "top_k",
  "topK",
  "safePrompt",
  "randomSeed",
  "promptCacheKey",
  "promptMode",
  "parallelToolCalls",
  "reasoningEffort",
  "responseFormat",
  "service_tier",
  "serviceTier",
]);

const COHERE_UNSUPPORTED_BODY_PARAMETER_KEYS = new Set([
  "maxTokens",
  "maxOutputTokens",
  "max_output_tokens",
  "topP",
  "top_p",
  "topK",
  "top_k",
  "stop",
  "stopSequences",
  "frequencyPenalty",
  "presencePenalty",
  "responseFormat",
  "safetyMode",
  "toolChoice",
  "strictTools",
  "reasoningEffort",
  "reasoning_effort",
  "showThoughts",
  "show_thoughts",
  "thinkingBudget",
  "thinking_budget",
  "random_seed",
  "randomSeed",
  "safe_prompt",
  "safePrompt",
  "prompt_cache_key",
  "promptCacheKey",
  "prompt_mode",
  "promptMode",
  "parallel_tool_calls",
  "parallelToolCalls",
  "service_tier",
  "serviceTier",
  "prediction",
]);

const GOOGLE_GEMINI_3_UNSUPPORTED_GENERATION_CONFIG_KEYS = new Set([
  "temperature",
  "topP",
  "top_p",
  "topK",
  "top_k",
  "candidateCount",
  "candidate_count",
]);

const GOOGLE_GENERATION_CONFIG_CUSTOM_PARAMETER_KEYS = new Set([
  "stopSequences",
  "stop_sequences",
  "responseMimeType",
  "response_mime_type",
  "responseModalities",
  "response_modalities",
  "thinkingConfig",
  "thinking_config",
  "modelConfig",
  "model_config",
  "temperature",
  "topP",
  "top_p",
  "topK",
  "top_k",
  "candidateCount",
  "candidate_count",
  "maxOutputTokens",
  "max_output_tokens",
  "responseLogprobs",
  "response_logprobs",
  "logprobs",
  "presencePenalty",
  "presence_penalty",
  "frequencyPenalty",
  "frequency_penalty",
  "seed",
  "responseSchema",
  "response_schema",
  "responseJsonSchema",
  "response_json_schema",
  "routingConfig",
  "routing_config",
  "audioTimestamp",
  "audio_timestamp",
  "mediaResolution",
  "media_resolution",
  "speechConfig",
  "speech_config",
  "enableAffectiveDialog",
  "enable_affective_dialog",
  "enableEnhancedCivicAnswers",
  "enable_enhanced_civic_answers",
  "imageConfig",
  "image_config",
  "responseFormat",
  "response_format",
]);

function paramNumber(parameters: JsonRecord, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = parameters[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

function paramInteger(parameters: JsonRecord, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = parameters[key];
    if (typeof value === "number" && Number.isInteger(value)) return value;
  }
  return null;
}

function paramString(parameters: JsonRecord, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = parameters[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function paramBoolish(parameters: JsonRecord, keys: readonly string[], fallback: boolean): boolean | null {
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(parameters, key)) continue;
    const value = parameters[key];
    if (value === undefined || value === null) continue;
    if (typeof value === "boolean") return value;
    if (typeof value === "number" && Number.isInteger(value)) return value !== 0;
    if (typeof value === "string") {
      const normalized = value.trim().toLowerCase();
      if (!normalized) return fallback;
      if (normalized === "false" || normalized === "0" || normalized === "no" || normalized === "off") return false;
      if (normalized === "true" || normalized === "1" || normalized === "yes" || normalized === "on") return true;
      return fallback;
    }
    return fallback;
  }
  return null;
}

function paramIntegerArray(parameters: JsonRecord, keys: readonly string[]): number[] | null {
  for (const key of keys) {
    const value = parameters[key];
    if (!Array.isArray(value)) continue;
    if (value.every((entry) => typeof entry === "number" && Number.isInteger(entry))) {
      return value as number[];
    }
  }
  return null;
}

function stopSequences(parameters: JsonRecord): string[] | null {
  const value = parameters.stop ?? parameters.stopSequences ?? parameters.stop_sequences;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : null;
  }
  if (!Array.isArray(value)) return null;
  const stops = value
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return stops.length > 0 ? stops : null;
}

function customParametersObject(parameters: JsonRecord): JsonRecord | null {
  const raw = parameters.customParameters ?? parameters.custom_params;
  return isRecord(raw) ? raw : null;
}

function requestMaxTokens(connection: JsonRecord, parameters: JsonRecord, fallback = 1024): number {
  const rawMax = paramInteger(parameters, ["maxTokens", "max_tokens"]);
  let value = rawMax !== null && rawMax >= 0 ? rawMax : fallback;

  const provider = readString(connection.provider).trim().toLowerCase();
  const model = readString(connection.model).trim();
  if (provider === "openrouter" && (model === "openrouter/free" || model.endsWith(":free"))) {
    value += FREE_MODEL_THINKING_HEADROOM_TOKENS;
  }

  const override = paramInteger(connection, ["maxTokensOverride", "max_tokens_override"]);
  if (override !== null && override > 0) {
    value = Math.min(value, override);
  }
  return value;
}

function shouldApplyCustomParameter(
  key: string,
  stripSampling: boolean,
  stripStop: boolean,
  skipKeys: ReadonlySet<string>,
): boolean {
  if (skipKeys.has(key)) return false;
  if (RESERVED_CUSTOM_PARAMETER_KEYS.has(key)) return false;
  if (stripSampling && SAMPLING_PARAMETER_KEYS.has(key)) return false;
  if (stripStop && STOP_PARAMETER_KEYS.has(key)) return false;
  return true;
}

function applyCustomParametersToObject(
  body: JsonRecord,
  parameters: JsonRecord,
  stripSampling: boolean,
  stripStop: boolean,
  skipKeys: ReadonlySet<string> = new Set(),
): void {
  const entries = customParametersObject(parameters);
  if (!entries) return;
  for (const [key, value] of Object.entries(entries)) {
    if (!shouldApplyCustomParameter(key, stripSampling, stripStop, skipKeys)) continue;
    if (!Object.prototype.hasOwnProperty.call(body, key)) {
      body[key] = value;
    }
  }
}

// ── Claude / Anthropic helpers ──

function claudeVersionParts(model: string, family: string): [number, number] | null {
  const normalized = model.toLowerCase();
  const marker = `claude-${family}-`;
  const idx = normalized.indexOf(marker);
  if (idx < 0) return null;
  const tail = normalized.slice(idx + marker.length);
  const parts = tail
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map((part) => Number.parseInt(part, 10))
    .filter((num) => Number.isFinite(num));
  if (parts.length === 0) return null;
  const major = parts[0]!;
  const minor = parts[1] !== undefined && parts[1] <= 99 ? parts[1] : 0;
  return [major, minor];
}

function claudeVersionAtLeast(model: string, family: string, major: number, minor: number): boolean {
  const parts = claudeVersionParts(model, family);
  if (!parts) return false;
  return parts[0] > major || (parts[0] === major && parts[1] >= minor);
}

function isClaudeOpusAdaptiveOnlyModel(model: string): boolean {
  return claudeVersionAtLeast(model, "opus", 4, 7);
}

function isClaudeFable5Model(model: string): boolean {
  return model.toLowerCase().includes("claude-fable-5");
}

function isClaudeMythos5Model(model: string): boolean {
  return model.toLowerCase().includes("claude-mythos-5");
}

function isClaudeAdaptiveOnlyModel(model: string): boolean {
  return isClaudeOpusAdaptiveOnlyModel(model) || isClaudeFable5Model(model) || isClaudeMythos5Model(model);
}

function isAnthropicSamplingRestrictedModel(model: string): boolean {
  return (
    isClaudeAdaptiveOnlyModel(model) ||
    claudeVersionAtLeast(model, "sonnet", 4, 6) ||
    claudeVersionAtLeast(model, "haiku", 4, 5)
  );
}

function supportsAnthropicAdaptiveThinking(model: string): boolean {
  return (
    isClaudeFable5Model(model) ||
    isClaudeMythos5Model(model) ||
    claudeVersionAtLeast(model, "opus", 4, 6) ||
    claudeVersionAtLeast(model, "sonnet", 4, 6)
  );
}

function anthropicThinkingEffort(model: string, parameters: JsonRecord): string | null {
  const effort = paramString(parameters, ["reasoningEffort", "reasoning_effort"]);
  if (!effort) return null;
  switch (effort) {
    case "low":
      return "low";
    case "medium":
      return "medium";
    case "high":
      return "high";
    case "xhigh":
      return isClaudeAdaptiveOnlyModel(model) ? "xhigh" : "high";
    case "maximum":
    case "max":
      return "max";
    default:
      return null;
  }
}

function anthropicThinkingBudgetTokens(effort: string): number {
  if (effort === "low") return 1024;
  if (effort === "medium") return 8192;
  return 24576;
}

function shouldUseAnthropicAdaptiveThinking(model: string, parameters: JsonRecord, effort: string | null): boolean {
  if (!supportsAnthropicAdaptiveThinking(model)) return false;
  if (isClaudeAdaptiveOnlyModel(model)) return true;
  if (effort !== null) return true;
  return paramBoolish(parameters, ["showThoughts", "show_thoughts"], false) === true;
}

function claudeSubscriptionEffort(model: string, parameters: JsonRecord): string | null {
  const effort = paramString(parameters, ["reasoningEffort", "reasoning_effort"])?.toLowerCase();
  if (!effort) return null;
  switch (effort) {
    case "none":
    case "minimal":
    case "low":
      return "low";
    case "medium":
      return "medium";
    case "high":
      return "high";
    case "xhigh":
      return isClaudeAdaptiveOnlyModel(model) ? "xhigh" : "high";
    case "maximum":
    case "max":
      return "max";
    default:
      return null;
  }
}

// ── Google / Gemini helpers ──

function isGeminiModel(model: string): boolean {
  const normalized = model.toLowerCase();
  return normalized.startsWith("gemini-") || normalized.startsWith("google/gemini-") || normalized.includes("/gemini-");
}

function isGemini3Model(model: string): boolean {
  const normalized = model.toLowerCase();
  return (
    normalized.startsWith("gemini-3") ||
    normalized.startsWith("google/gemini-3") ||
    normalized.includes("/gemini-3") ||
    normalized.startsWith("gemini-4") ||
    normalized.startsWith("google/gemini-4") ||
    normalized.includes("/gemini-4")
  );
}

function isGemini3ProModel(model: string): boolean {
  return isGemini3Model(model) && model.toLowerCase().includes("-pro");
}

function isGemini25Model(model: string): boolean {
  const normalized = model.toLowerCase();
  return (
    normalized.startsWith("gemini-2.5") ||
    normalized.startsWith("google/gemini-2.5") ||
    normalized.includes("/gemini-2.5")
  );
}

function isGemini25ProModel(model: string): boolean {
  return isGemini25Model(model) && model.toLowerCase().includes("-pro");
}

function geminiMajorVersion(model: string): number | null {
  if (!isGeminiModel(model)) return null;
  const normalized = model.toLowerCase();
  const idx = normalized.indexOf("gemini-");
  if (idx < 0) return null;
  const match = normalized.slice(idx + "gemini-".length).match(/^(\d+)/);
  return match ? Number.parseInt(match[1]!, 10) : null;
}

function googleThinkingLevel(model: string, parameters: JsonRecord): string | null {
  const effort = paramString(parameters, ["reasoningEffort", "reasoning_effort"])?.toLowerCase();
  if (!effort) return null;
  switch (effort) {
    case "none":
    case "minimal":
      return isGemini3ProModel(model) ? "low" : "minimal";
    case "low":
      return "low";
    case "medium":
      return "medium";
    case "high":
    case "maximum":
    case "xhigh":
      return "high";
    default:
      return null;
  }
}

function capGoogleThinkingBudget(requestedBudget: number, maxOutputTokens: number): number {
  if (maxOutputTokens === 0) return requestedBudget;
  if (requestedBudget <= 0) return 0;
  if (maxOutputTokens <= 1024) {
    const maxThinkingBudget = Math.max(1, Math.floor(maxOutputTokens / 2));
    return Math.max(1, Math.min(requestedBudget, maxThinkingBudget));
  }
  const visibleReserve = Math.max(1024, Math.min(4096, Math.floor(maxOutputTokens / 2)));
  const maxThinkingBudget = Math.max(0, maxOutputTokens - visibleReserve);
  return Math.max(0, Math.min(requestedBudget, maxThinkingBudget));
}

function googleThinkingBudget(model: string, parameters: JsonRecord, maxOutputTokens: number): number | null {
  const effort = paramString(parameters, ["reasoningEffort", "reasoning_effort"])?.toLowerCase();
  if (!effort) return null;
  const pro = isGemini25ProModel(model);
  let requested: number | null = null;
  switch (effort) {
    case "none":
    case "minimal":
      requested = pro ? 128 : 0;
      break;
    case "low":
      requested = 1024;
      break;
    case "medium":
      requested = 8192;
      break;
    case "high":
    case "maximum":
    case "xhigh":
      requested = pro ? 32768 : 24576;
      break;
    default:
      requested = null;
  }
  if (requested === null) return null;
  return capGoogleThinkingBudget(requested, maxOutputTokens);
}

function googleThinkingConfig(model: string, parameters: JsonRecord, maxOutputTokens: number): JsonRecord | null {
  if (isGemini3Model(model)) {
    const level = googleThinkingLevel(model, parameters);
    return level ? { thinkingLevel: level, includeThoughts: true } : null;
  }
  if (isGemini25Model(model)) {
    const budget = googleThinkingBudget(model, parameters, maxOutputTokens);
    return budget !== null ? { thinkingBudget: budget, includeThoughts: true } : null;
  }
  return null;
}

// ── OpenAI / Responses helpers ──

function shouldUseOpenAiResponses(provider: string, model: string): boolean {
  if (provider === "openai_chatgpt") return true;
  if (provider !== "openai") return false;
  const lower = model.toLowerCase();
  return (
    lower.startsWith("gpt-5") ||
    lower.startsWith("o1") ||
    lower.startsWith("o3") ||
    lower.startsWith("o4") ||
    lower.includes("computer-use") ||
    lower.includes("codex")
  );
}

function openaiModelId(model: string): string {
  const lower = model.toLowerCase();
  const slash = lower.lastIndexOf("/");
  return slash >= 0 ? lower.slice(slash + 1) : lower;
}

function gpt5MinorVersion(model: string): number | null {
  const id = openaiModelId(model);
  if (!id.startsWith("gpt-5.")) return null;
  const match = id.slice("gpt-5.".length).match(/^(\d+)/);
  return match ? Number.parseInt(match[1]!, 10) : null;
}

function isOpenAiLegacyGpt5ProModel(model: string): boolean {
  const id = openaiModelId(model);
  return id === "gpt-5-pro" || id.startsWith("gpt-5-pro-");
}

function isOpenAiVersionedGpt5ProModel(model: string): boolean {
  const id = openaiModelId(model);
  if (!id.startsWith("gpt-5.")) return false;
  const match = id.slice("gpt-5.".length).match(/^(\d+)(.*)$/);
  if (!match) return false;
  const rest = match[2] ?? "";
  return rest === "-pro" || rest.startsWith("-pro-");
}

function supportsOpenAiNoneReasoningModel(model: string): boolean {
  const id = openaiModelId(model);
  if (id.includes("codex") || isOpenAiLegacyGpt5ProModel(id) || isOpenAiVersionedGpt5ProModel(id)) {
    return false;
  }
  const minor = gpt5MinorVersion(model);
  return minor !== null && minor >= 1;
}

function supportsOpenAiMinimalReasoningModel(model: string): boolean {
  const id = openaiModelId(model);
  return (
    !id.includes("codex") &&
    !isOpenAiLegacyGpt5ProModel(id) &&
    !isOpenAiVersionedGpt5ProModel(id) &&
    (id === "gpt-5" || id.startsWith("gpt-5-"))
  );
}

function supportsOpenAiXhighReasoningModel(model: string): boolean {
  const id = openaiModelId(model);
  if (id === "gpt-5-pro" || id.startsWith("gpt-5-pro-")) return false;
  if (id === "gpt-5.1-codex-max" || id.startsWith("gpt-5.1-codex-max-")) return true;
  const minor = gpt5MinorVersion(id);
  return minor !== null && minor >= 2;
}

function openaiReasoningEffort(model: string, parameters: JsonRecord): string | null {
  const effort = paramString(parameters, ["reasoningEffort", "reasoning_effort"])?.toLowerCase();
  if (!effort) return null;
  if (isOpenAiLegacyGpt5ProModel(model)) return "high";
  if (isOpenAiVersionedGpt5ProModel(model)) {
    if (effort === "maximum" || effort === "xhigh") return "xhigh";
    if (effort === "high") return "high";
    return "medium";
  }
  switch (effort) {
    case "none":
      return supportsOpenAiNoneReasoningModel(model) ? "none" : null;
    case "minimal":
      return supportsOpenAiMinimalReasoningModel(model) ? "minimal" : null;
    case "low":
    case "medium":
    case "high":
      return effort;
    case "maximum":
    case "xhigh":
      return supportsOpenAiXhighReasoningModel(model) ? "xhigh" : "high";
    default:
      return null;
  }
}

function openaiModelReasonsByDefault(model: string): boolean {
  if (supportsOpenAiNoneReasoningModel(model)) return false;
  const id = openaiModelId(model);
  return (
    id.startsWith("gpt-5") || id.startsWith("o1") || id.startsWith("o3") || id.startsWith("o4") || id.includes("codex")
  );
}

function openaiResponsesReasoningActive(model: string, parameters: JsonRecord): boolean {
  const effort = openaiReasoningEffort(model, parameters);
  if (effort === "none") return false;
  if (effort !== null) return true;
  return openaiModelReasonsByDefault(model);
}

// ── Cohere / Mistral / xAI / OpenRouter / NanoGPT helpers ──

function supportsCohereThinking(model: string): boolean {
  const lower = model.toLowerCase();
  return lower.includes("command-a-reasoning") || lower.includes("command-a-plus");
}

function cohereThinkingConfig(model: string, parameters: JsonRecord): JsonRecord | null {
  if (isRecord(parameters.thinking) && Object.keys(parameters.thinking).length > 0) {
    return { ...parameters.thinking };
  }
  if (!supportsCohereThinking(model)) return null;

  const effort = paramString(parameters, ["reasoningEffort", "reasoning_effort"])?.toLowerCase();
  if (effort === "none" || effort === "minimal" || effort === "low") {
    return { type: "disabled" };
  }

  const budget = paramInteger(parameters, ["thinkingBudget", "thinking_budget"]);
  const showThoughts = paramBoolish(parameters, ["showThoughts", "show_thoughts"], true);
  if (budget !== null && budget > 0) {
    const thinking: JsonRecord = { token_budget: budget };
    if (
      (showThoughts ?? true) ||
      effort === "medium" ||
      effort === "high" ||
      effort === "maximum" ||
      effort === "xhigh"
    ) {
      thinking.type = "enabled";
    }
    return thinking;
  }
  if (showThoughts !== null) {
    return { type: showThoughts ? "enabled" : "disabled" };
  }
  if (effort === "medium" || effort === "high" || effort === "maximum" || effort === "xhigh") {
    return { type: "enabled" };
  }
  return null;
}

function supportsMistralAdjustableReasoning(model: string): boolean {
  const lower = model.toLowerCase();
  return lower === "mistral-small-latest" || lower === "mistral-small-2603" || lower === "mistral-medium-3-5";
}

function mistralReasoningEffort(model: string, parameters: JsonRecord): string | null {
  if (!supportsMistralAdjustableReasoning(model)) return null;
  const effort = paramString(parameters, ["reasoningEffort", "reasoning_effort"])?.toLowerCase();
  if (effort) {
    if (effort === "none" || effort === "minimal" || effort === "low") return "none";
    if (effort === "high" || effort === "maximum" || effort === "xhigh") return "high";
    return null;
  }
  const show = paramBoolish(parameters, ["showThoughts", "show_thoughts"], false);
  return show !== null ? (show ? "high" : "none") : null;
}

function xaiModelId(model: string): string {
  return model
    .trim()
    .replace(/^xai\//i, "")
    .toLowerCase();
}

function isXaiGrok43Model(model: string): boolean {
  const id = xaiModelId(model);
  return id === "latest" || id === "grok-4.3" || id.startsWith("grok-4.3-");
}

function isXaiMultiAgentModel(model: string): boolean {
  return xaiModelId(model).startsWith("grok-4.20-multi-agent");
}

function isXaiAutomaticReasoningModel(model: string): boolean {
  const id = xaiModelId(model);
  if (isXaiGrok43Model(model) || isXaiMultiAgentModel(model)) return true;
  if (id.startsWith("grok-build")) return false;
  return id.startsWith("grok-4") && !id.includes("image");
}

function xaiReasoningEffort(model: string, parameters: JsonRecord): string | null {
  if (!isXaiGrok43Model(model)) return null;
  const effort = paramString(parameters, ["reasoningEffort", "reasoning_effort"])?.toLowerCase();
  if (!effort) return null;
  switch (effort) {
    case "none":
      return "none";
    case "minimal":
    case "low":
      return "low";
    case "medium":
      return "medium";
    case "high":
    case "maximum":
    case "xhigh":
      return "high";
    default:
      return null;
  }
}

function xaiReasoningConfig(model: string, parameters: JsonRecord): JsonRecord | null {
  if (!isXaiMultiAgentModel(model)) return null;
  if (isRecord(parameters.reasoning)) return { ...parameters.reasoning };
  const effort = paramString(parameters, ["reasoningEffort", "reasoning_effort"])?.toLowerCase();
  if (!effort) return null;
  switch (effort) {
    case "low":
    case "minimal":
      return { effort: "low" };
    case "medium":
      return { effort: "medium" };
    case "high":
      return { effort: "high" };
    case "xhigh":
    case "maximum":
      return { effort: "xhigh" };
    default:
      return null;
  }
}

function isXaiReasoningActive(model: string, parameters: JsonRecord): boolean {
  const effort = xaiReasoningEffort(model, parameters);
  if (effort === "none") return false;
  if (effort !== null) return true;
  return isXaiAutomaticReasoningModel(model);
}

function isXaiGrok420OrNewerModel(model: string): boolean {
  const id = xaiModelId(model);
  return id.startsWith("grok-4.20") || id.startsWith("grok-4.3");
}

function isXaiUnsupportedCustomParameterKey(key: string, model: string, reasoningActive: boolean): boolean {
  if (
    key === "top_k" ||
    key === "topK" ||
    key === "reasoningEffort" ||
    key === "reasoning_effort" ||
    key === "serviceTier" ||
    key === "service_tier" ||
    key === "parallelToolCalls" ||
    key === "parallel_tool_calls"
  ) {
    return true;
  }
  if (
    reasoningActive &&
    (key === "frequencyPenalty" ||
      key === "frequency_penalty" ||
      key === "presencePenalty" ||
      key === "presence_penalty" ||
      key === "stop" ||
      key === "stopSequences" ||
      key === "stop_sequences")
  ) {
    return true;
  }
  return isXaiGrok420OrNewerModel(model) && (key === "logprobs" || key === "topLogprobs" || key === "top_logprobs");
}

function isNanogptGlmModel(model: string): boolean {
  return model
    .toLowerCase()
    .split(/[/: \t]+/)
    .map((segment) => segment.replace(/^~+/, ""))
    .some(
      (segment) =>
        segment === "glm" ||
        (segment.startsWith("glm-") && /^\d/.test(segment.slice(4))) ||
        (segment.startsWith("glm_") && /^\d/.test(segment.slice(4))),
    );
}

function isOpenRouterOpenAiModel(model: string): boolean {
  const normalized = model.trim().replace(/^~+/, "").toLowerCase();
  if (normalized.startsWith("openai/")) return true;
  if (normalized.includes("/")) return false;
  return (
    normalized.startsWith("gpt-") ||
    normalized.startsWith("o1") ||
    normalized.startsWith("o3") ||
    normalized.startsWith("o4") ||
    normalized.startsWith("codex")
  );
}

function shouldSendTopK(provider: string, model: string): boolean {
  if (provider === "openrouter") return !isOpenRouterOpenAiModel(model);
  if (provider === "nanogpt" && isNanogptGlmModel(model)) return false;
  return provider !== "openai" && provider !== "xai" && provider !== "mistral" && provider !== "cohere";
}

function openrouterReasoningEffort(parameters: JsonRecord): string | null {
  const effort = paramString(parameters, ["reasoningEffort", "reasoning_effort"])?.toLowerCase();
  if (!effort) return null;
  switch (effort) {
    case "none":
    case "minimal":
    case "low":
    case "medium":
    case "high":
      return effort;
    case "xhigh":
    case "maximum":
      return "xhigh";
    default:
      return null;
  }
}

function openrouterReasoningConfig(parameters: JsonRecord): JsonRecord | null {
  if (isRecord(parameters.reasoning)) return { ...parameters.reasoning };
  const custom = customParametersObject(parameters);
  if (custom && isRecord(custom.reasoning)) return null;
  const budget = paramInteger(parameters, [
    "thinkingBudget",
    "thinking_budget",
    "reasoningMaxTokens",
    "reasoning_max_tokens",
  ]);
  if (budget !== null && budget > 0) return { max_tokens: budget };
  const effort = openrouterReasoningEffort(parameters);
  return effort ? { effort } : null;
}

function nanogptReasoningEffort(parameters: JsonRecord): string | null {
  return openrouterReasoningEffort(parameters);
}

function nanogptPromptCachingConfig(parameters: JsonRecord): JsonRecord | null {
  const raw = parameters.promptCaching ?? parameters.prompt_caching;
  if (raw === undefined || raw === null) return null;
  if (isRecord(raw)) return { ...raw };
  const enabled = paramBoolish(parameters, ["promptCaching", "prompt_caching"], false);
  return enabled !== null ? { enabled } : null;
}

function nanogptReasoningConfig(parameters: JsonRecord): JsonRecord | null {
  if (isRecord(parameters.reasoning)) return { ...parameters.reasoning };
  const custom = customParametersObject(parameters);
  if (custom && isRecord(custom.reasoning)) return null;
  const showThoughts = paramBoolish(parameters, ["showThoughts", "show_thoughts"], false);
  return showThoughts !== null ? { exclude: !showThoughts } : null;
}

function normalizeNanogptGlm52ReasoningEffort(body: JsonRecord, model: string): void {
  const isGlm52 = model
    .toLowerCase()
    .split(/[/: \t]+/)
    .map((segment) => segment.replace(/^~+/, ""))
    .some((segment) => segment === "glm-5.2" || segment === "glm_5.2");
  if (!isGlm52) return;

  const requested = paramString(body, ["reasoning_effort", "reasoningEffort"])?.toLowerCase();
  delete body.reasoning_effort;
  delete body.reasoningEffort;
  if (requested === "high") {
    body.reasoning_effort = "high";
  } else if (requested === "xhigh" || requested === "maximum" || requested === "max") {
    body.reasoning_effort = "max";
  }
}

function nanogptClaudeAsksToThink(body: JsonRecord, parameters: JsonRecord): boolean {
  const budget = paramInteger(parameters, [
    "thinkingBudget",
    "thinking_budget",
    "reasoningMaxTokens",
    "reasoning_max_tokens",
  ]);
  if (budget !== null && budget > 0) return true;
  if (typeof body.reasoning_effort === "string" || typeof body.reasoningEffort === "string") return true;
  if (isRecord(body.reasoning)) {
    const r = body.reasoning;
    if (typeof r.effort === "string" && r.effort.toLowerCase() !== "none") return true;
    if (typeof r.max_tokens === "number" && r.max_tokens > 0) return true;
    if (r.enabled === true) return true;
    if (r.exclude === false) return true;
  }
  return false;
}

function normalizeNanogptNoReasoningEffort(body: JsonRecord, model: string, parameters: JsonRecord): void {
  const asksForNone = ["reasoning_effort", "reasoningEffort"].some(
    (key) => typeof body[key] === "string" && (body[key] as string).toLowerCase() === "none",
  );
  if (model.toLowerCase().includes("claude")) {
    if (asksForNone) {
      delete body.reasoning_effort;
      delete body.reasoningEffort;
    }
    if (!nanogptClaudeAsksToThink(body, parameters)) {
      if (isRecord(body.reasoning)) {
        const next = { ...body.reasoning };
        delete next.effort;
        next.enabled = false;
        body.reasoning = next;
      } else {
        body.reasoning = { enabled: false };
      }
    }
    return;
  }
  const major = geminiMajorVersion(model);
  if (asksForNone && major !== null && major >= 3) {
    delete body.reasoningEffort;
    body.reasoning_effort = "low";
  }
}

function capGeminiReasoningEffort(body: JsonRecord, model: string): void {
  if (!isGeminiModel(model)) return;
  for (const key of ["reasoning_effort", "reasoningEffort"]) {
    const value = body[key];
    if (typeof value === "string") {
      const lower = value.toLowerCase();
      if (lower === "xhigh" || lower === "maximum" || lower === "max") {
        body[key] = "high";
      }
    }
  }
}

function applyRequestedToolChoice(body: JsonRecord, parameters: JsonRecord): void {
  const toolChoice = parameters.toolChoice ?? parameters.tool_choice;
  if (toolChoice !== undefined && toolChoice !== null) {
    body.tool_choice = toolChoice;
  }
}

// ── Per-provider visible payload builders ──

function buildClaudeSubscriptionVisible(model: string, parameters: JsonRecord): JsonRecord {
  const visible: JsonRecord = {};
  const effort = claudeSubscriptionEffort(model, parameters);
  if (effort !== null) visible.reasoningEffort = effort;
  const showThoughts = paramBoolish(parameters, ["showThoughts", "show_thoughts"], true);
  if (showThoughts !== null) visible.showThoughts = showThoughts;
  const maxContext = paramNumber(parameters, ["maxContext"]);
  if (maxContext !== null && maxContext > 0) visible.maxContext = maxContext;
  if (typeof parameters.useMaxContext === "boolean") {
    visible.useMaxContext = parameters.useMaxContext;
  }
  return visible;
}

function buildAnthropicVisible(
  connection: JsonRecord,
  model: string,
  parameters: JsonRecord,
  stream: boolean,
): JsonRecord {
  const baseMaxTokens = requestMaxTokens(connection, parameters, 1024);
  const body: JsonRecord = { max_tokens: baseMaxTokens };
  if (stream) body.stream = true;

  const samplingRestricted = isAnthropicSamplingRestrictedModel(model);
  const thinkingEffort = anthropicThinkingEffort(model, parameters);
  const adaptiveThinking = shouldUseAnthropicAdaptiveThinking(model, parameters, thinkingEffort);
  const thinking = adaptiveThinking || thinkingEffort !== null;
  const sendTempAndTopK = !samplingRestricted && !thinking;

  if (sendTempAndTopK) {
    const temp = paramNumber(parameters, ["temperature"]);
    if (temp !== null) body.temperature = temp;
  }
  if (!samplingRestricted) {
    const topP = paramNumber(parameters, ["topP", "top_p"]);
    if (topP !== null && (!thinking || (topP >= 0.95 && topP <= 1.0))) {
      body.top_p = topP;
    }
  }
  if (sendTempAndTopK) {
    const topK = paramInteger(parameters, ["topK", "top_k"]);
    if (topK !== null) body.top_k = topK;
  }

  if (adaptiveThinking) {
    body.thinking = { type: "adaptive", display: "summarized" };
    if (thinkingEffort !== null) {
      body.output_config = { effort: thinkingEffort };
    }
  } else if (thinkingEffort !== null) {
    const budgetTokens = anthropicThinkingBudgetTokens(thinkingEffort);
    body.thinking = { type: "enabled", budget_tokens: budgetTokens };
    body.max_tokens = baseMaxTokens + budgetTokens;
  }

  const serviceTier = paramString(parameters, ["serviceTier", "service_tier"]);
  if (serviceTier === "auto" || serviceTier === "standard_only") {
    body.service_tier = serviceTier;
  }
  const stop = stopSequences(parameters);
  if (stop) body.stop_sequences = stop;

  applyCustomParametersToObject(body, parameters, samplingRestricted || thinking, false);
  return body;
}

function buildGoogleVisible(connection: JsonRecord, model: string, parameters: JsonRecord): JsonRecord {
  const isGemini3 = isGemini3Model(model);
  const maxOutputTokens = requestMaxTokens(connection, parameters, 1024);
  const generationConfig: JsonRecord = { maxOutputTokens };

  if (!isGemini3) {
    generationConfig.temperature = paramNumber(parameters, ["temperature"]) ?? 0.7;
    const topP = paramNumber(parameters, ["topP", "top_p"]);
    if (topP !== null) generationConfig.topP = topP;
    const topK = paramInteger(parameters, ["topK", "top_k"]);
    if (topK !== null && topK > 0) generationConfig.topK = topK;
  }

  const frequencyPenalty = paramNumber(parameters, ["frequencyPenalty", "frequency_penalty"]);
  if (frequencyPenalty !== null) generationConfig.frequencyPenalty = frequencyPenalty;
  const presencePenalty = paramNumber(parameters, ["presencePenalty", "presence_penalty"]);
  if (presencePenalty !== null) generationConfig.presencePenalty = presencePenalty;

  const thinkingConfig = googleThinkingConfig(model, parameters, maxOutputTokens);
  if (thinkingConfig) generationConfig.thinkingConfig = thinkingConfig;

  const stop = stopSequences(parameters);
  if (stop) generationConfig.stopSequences = stop;

  const body: JsonRecord = { generationConfig };
  const entries = customParametersObject(parameters);
  if (entries) {
    if (isRecord(entries.generationConfig)) {
      for (const [key, value] of Object.entries(entries.generationConfig)) {
        if (
          shouldApplyCustomParameter(key, false, false, new Set()) &&
          !(isGemini3 && GOOGLE_GEMINI_3_UNSUPPORTED_GENERATION_CONFIG_KEYS.has(key)) &&
          !Object.prototype.hasOwnProperty.call(generationConfig, key)
        ) {
          generationConfig[key] = value;
        }
      }
    }
    for (const [key, value] of Object.entries(entries)) {
      if (key === "generationConfig" || !shouldApplyCustomParameter(key, false, false, new Set())) continue;
      if (GOOGLE_GENERATION_CONFIG_CUSTOM_PARAMETER_KEYS.has(key)) {
        if (
          !(isGemini3 && GOOGLE_GEMINI_3_UNSUPPORTED_GENERATION_CONFIG_KEYS.has(key)) &&
          !Object.prototype.hasOwnProperty.call(generationConfig, key)
        ) {
          generationConfig[key] = value;
        }
      } else if (!Object.prototype.hasOwnProperty.call(body, key)) {
        body[key] = value;
      }
    }
  }

  if (isGemini3) {
    for (const key of GOOGLE_GEMINI_3_UNSUPPORTED_GENERATION_CONFIG_KEYS) {
      delete generationConfig[key];
    }
  }

  return body;
}

function buildCohereVisible(
  connection: JsonRecord,
  model: string,
  parameters: JsonRecord,
  stream: boolean,
  hasTools: boolean,
): JsonRecord {
  const body: JsonRecord = {
    stream,
    max_tokens: requestMaxTokens(connection, parameters, 1024),
  };

  const temp = paramNumber(parameters, ["temperature"]);
  if (temp !== null) body.temperature = temp;
  const topP = paramNumber(parameters, ["topP", "top_p", "p"]);
  if (topP !== null) body.p = topP;
  const topK = paramInteger(parameters, ["topK", "top_k", "k"]);
  if (topK !== null && topK >= 0) body.k = topK;
  const freq = paramNumber(parameters, ["frequencyPenalty", "frequency_penalty"]);
  if (freq !== null) body.frequency_penalty = freq;
  const pres = paramNumber(parameters, ["presencePenalty", "presence_penalty"]);
  if (pres !== null) body.presence_penalty = pres;
  const seed = paramInteger(parameters, ["seed"]);
  if (seed !== null) body.seed = seed;
  const stop = stopSequences(parameters);
  if (stop) body.stop_sequences = stop;

  if (!hasTools) {
    const rawFormat = parameters.response_format ?? parameters.responseFormat;
    if (typeof rawFormat === "string" && rawFormat.trim()) {
      body.response_format = { type: rawFormat.trim() };
    } else if (isRecord(rawFormat)) {
      body.response_format = rawFormat;
    }

    const safety = paramString(parameters, ["safetyMode", "safety_mode"])?.toUpperCase();
    if (safety === "CONTEXTUAL" || safety === "STRICT" || safety === "OFF") {
      body.safety_mode = safety;
    }
  }

  const logprobs = paramBoolish(parameters, ["logprobs", "logProbs"], false);
  if (logprobs !== null) body.logprobs = logprobs;

  if (hasTools) {
    const rawToolChoice = paramString(parameters, ["toolChoice", "tool_choice"])?.toLowerCase();
    if (rawToolChoice === "required" || rawToolChoice === "any") {
      body.tool_choice = "REQUIRED";
    } else if (rawToolChoice === "none") {
      body.tool_choice = "NONE";
    }
  }

  const priority = paramInteger(parameters, ["priority"]);
  if (priority !== null && priority >= 0 && priority <= 999) {
    body.priority = priority;
  }

  if (hasTools) {
    const strictTools = paramBoolish(parameters, ["strictTools", "strict_tools"], false);
    if (strictTools !== null) body.strict_tools = strictTools;
  }

  const thinking = cohereThinkingConfig(model, parameters);
  if (thinking) body.thinking = thinking;

  applyCustomParametersToObject(body, parameters, false, false);

  for (const key of Object.keys(body)) {
    if (COHERE_UNSUPPORTED_BODY_PARAMETER_KEYS.has(key)) {
      delete body[key];
    }
  }
  if (hasTools) {
    delete body.response_format;
    delete body.safety_mode;
  } else {
    delete body.tool_choice;
    delete body.strict_tools;
  }

  return body;
}

function buildOpenAiResponsesVisible(
  connection: JsonRecord,
  provider: string,
  model: string,
  parameters: JsonRecord,
  stream: boolean,
  hasTools: boolean,
): JsonRecord {
  if (provider === "openai_chatgpt") {
    const effort = openaiReasoningEffort(model, parameters) ?? "low";
    const body: JsonRecord = {
      stream,
      store: false,
      include: [],
      reasoning: { effort },
    };
    if (hasTools) {
      body.tool_choice = "auto";
    } else {
      body.tool_choice = "none";
      body.parallel_tool_calls = false;
    }
    applyRequestedToolChoice(body, parameters);
    return body;
  }

  const reasoningActive = openaiResponsesReasoningActive(model, parameters);
  const sendSampling = !isAnthropicSamplingRestrictedModel(model) && !reasoningActive;
  const body: JsonRecord = {
    stream,
    max_output_tokens: requestMaxTokens(connection, parameters, 1024),
  };

  const effort = openaiReasoningEffort(model, parameters);
  if (effort !== null) {
    body.reasoning = { effort, summary: "auto" };
  }
  if (sendSampling) {
    const temp = paramNumber(parameters, ["temperature"]);
    if (temp !== null) body.temperature = temp;
    const topP = paramNumber(parameters, ["topP", "top_p"]);
    if (topP !== null) body.top_p = topP;
  }

  const serviceTier = paramString(parameters, ["serviceTier", "service_tier"]);
  if (
    serviceTier === "auto" ||
    serviceTier === "default" ||
    serviceTier === "flex" ||
    serviceTier === "scale" ||
    serviceTier === "priority"
  ) {
    body.service_tier = serviceTier;
  }

  const responseFormat = paramString(parameters, ["responseFormat", "response_format"]);
  if (responseFormat === "json_object") {
    body.text = { format: { type: "json_object" } };
  }
  const verbosity = paramString(parameters, ["verbosity"]);
  if (verbosity) {
    const existingText = isRecord(body.text) ? { ...body.text } : {};
    existingText.verbosity = verbosity;
    body.text = existingText;
  }
  if (hasTools) {
    body.tool_choice = "auto";
  }

  const skipKeys = reasoningActive
    ? OPENAI_RESPONSES_REASONING_UNSUPPORTED_CUSTOM_PARAMETER_KEYS
    : OPENAI_RESPONSES_UNSUPPORTED_CUSTOM_PARAMETER_KEYS;
  applyCustomParametersToObject(body, parameters, !sendSampling, false, skipKeys);

  const include = Array.isArray(body.include) ? [...body.include] : [];
  if (!include.includes("reasoning.encrypted_content")) {
    include.push("reasoning.encrypted_content");
  }
  body.include = include;

  return body;
}

function buildOpenAiCompatibleVisible(
  connection: JsonRecord,
  provider: string,
  model: string,
  parameters: JsonRecord,
  stream: boolean,
  hasTools: boolean,
): JsonRecord {
  const body: JsonRecord = {
    stream,
    max_tokens: requestMaxTokens(connection, parameters, 1024),
  };
  if (hasTools) {
    body.tool_choice = "auto";
  }

  const sendSampling = !isAnthropicSamplingRestrictedModel(model);
  const xaiReasoningActive = provider === "xai" && isXaiReasoningActive(model, parameters);

  if (sendSampling) {
    const temp = paramNumber(parameters, ["temperature"]);
    if (temp !== null) body.temperature = temp;
    const topP = paramNumber(parameters, ["topP", "top_p"]);
    if (topP !== null) body.top_p = topP;
    if (shouldSendTopK(provider, model)) {
      const topK = paramInteger(parameters, ["topK", "top_k"]);
      if (topK !== null && topK > 0) body.top_k = topK;
    }
    if (!xaiReasoningActive) {
      const freq = paramNumber(parameters, ["frequencyPenalty", "frequency_penalty"]);
      if (freq !== null) body.frequency_penalty = freq;
      const pres = paramNumber(parameters, ["presencePenalty", "presence_penalty"]);
      if (pres !== null) body.presence_penalty = pres;
    }
    if (provider === "openrouter" || provider === "nanogpt") {
      const minP = paramNumber(parameters, ["minP", "min_p"]);
      if (minP !== null && minP >= 0 && minP <= 1) body.min_p = minP;
      const topA = paramNumber(parameters, ["topA", "top_a"]);
      if (topA !== null && topA >= 0 && topA <= 1) body.top_a = topA;
      const rep = paramNumber(parameters, ["repetitionPenalty", "repetition_penalty"]);
      if (rep !== null && rep >= 0 && rep <= 2) body.repetition_penalty = rep;

      if (provider === "nanogpt") {
        const tfs = paramNumber(parameters, ["tfs"]);
        if (tfs !== null && tfs >= 0 && tfs <= 1) body.tfs = tfs;
        const etaCutoff = paramNumber(parameters, ["etaCutoff", "eta_cutoff"]);
        if (etaCutoff !== null) body.eta_cutoff = etaCutoff;
        const epsilonCutoff = paramNumber(parameters, ["epsilonCutoff", "epsilon_cutoff"]);
        if (epsilonCutoff !== null) body.epsilon_cutoff = epsilonCutoff;
        const typicalP = paramNumber(parameters, ["typicalP", "typical_p"]);
        if (typicalP !== null && typicalP >= 0 && typicalP <= 1) body.typical_p = typicalP;
        const mirostatMode = paramInteger(parameters, ["mirostatMode", "mirostat_mode"]);
        if (mirostatMode !== null && mirostatMode >= 0 && mirostatMode <= 2) body.mirostat_mode = mirostatMode;
        const mirostatTau = paramNumber(parameters, ["mirostatTau", "mirostat_tau"]);
        if (mirostatTau !== null) body.mirostat_tau = mirostatTau;
        const mirostatEta = paramNumber(parameters, ["mirostatEta", "mirostat_eta"]);
        if (mirostatEta !== null) body.mirostat_eta = mirostatEta;
      }
    }
  }

  const seed = paramInteger(parameters, ["seed"]);
  if (seed !== null) {
    if (provider === "mistral") {
      body.random_seed = seed;
    } else {
      body.seed = seed;
    }
  }

  if (sendSampling && !xaiReasoningActive) {
    const stop = stopSequences(parameters);
    if (stop) body.stop = stop;
  }

  const responseFormat = paramString(parameters, ["responseFormat", "response_format"]);
  if (responseFormat) {
    body.response_format = { type: responseFormat };
  }

  if (provider === "custom" && isGeminiModel(model)) {
    const supportsNoReasoningEffort = !isGemini25Model(model);
    let effort = openrouterReasoningEffort(parameters);
    if (effort === "none" && !supportsNoReasoningEffort) effort = null;
    if (effort === null && supportsNoReasoningEffort && responseFormat === "json_object") {
      effort = "none";
    }
    if (effort !== null) {
      body.reasoning_effort = effort;
    }
  }

  const enableCaching = boolish(connection.enableCaching ?? connection.enable_caching, false);

  if (provider === "openrouter") {
    const reasoning = openrouterReasoningConfig(parameters);
    if (reasoning) body.reasoning = reasoning;
    const openrouterProvider = readString(connection.openrouterProvider ?? connection.openrouter_provider).trim();
    if (openrouterProvider) {
      body.provider = { order: [openrouterProvider] };
    }
    if (enableCaching && model.toLowerCase().includes("claude")) {
      body.cache_control = { type: "ephemeral" };
    }
    const serviceTier = paramString(parameters, ["serviceTier", "service_tier"]);
    if (serviceTier === "flex" || serviceTier === "priority") {
      body.service_tier = serviceTier;
    }
    const verbosity = paramString(parameters, ["verbosity"]);
    if (
      verbosity === "low" ||
      verbosity === "medium" ||
      verbosity === "high" ||
      verbosity === "xhigh" ||
      verbosity === "max"
    ) {
      body.verbosity = verbosity;
    }
    if (hasTools) {
      const parallelToolCalls = paramBoolish(parameters, ["parallelToolCalls", "parallel_tool_calls"], true);
      if (parallelToolCalls !== null) body.parallel_tool_calls = parallelToolCalls;
    }
  } else if (provider === "xai") {
    const effort = xaiReasoningEffort(model, parameters);
    if (effort !== null) body.reasoning_effort = effort;
    const reasoning = xaiReasoningConfig(model, parameters);
    if (reasoning) body.reasoning = reasoning;
    const serviceTier = paramString(parameters, ["serviceTier", "service_tier"]);
    if (serviceTier === "default" || serviceTier === "priority") {
      body.service_tier = serviceTier;
    }
    if (hasTools) {
      const parallelToolCalls = paramBoolish(parameters, ["parallelToolCalls", "parallel_tool_calls"], true);
      if (parallelToolCalls !== null) body.parallel_tool_calls = parallelToolCalls;
    }
  } else if (provider === "nanogpt") {
    const effort = nanogptReasoningEffort(parameters);
    if (effort !== null && (effort !== "none" || !isGemini25Model(model))) {
      body.reasoning_effort = effort;
    }
    const reasoning = nanogptReasoningConfig(parameters);
    if (reasoning) body.reasoning = reasoning;
    const promptCaching = nanogptPromptCachingConfig(parameters);
    if (promptCaching) body.prompt_caching = promptCaching;
    const caching = paramBoolish(parameters, ["caching"], false) ?? (enableCaching ? true : null);
    if (caching !== null) body.caching = caching;
    const stickyProvider = paramBoolish(parameters, ["stickyProvider", "stickyprovider"], true);
    if (stickyProvider !== null) body.stickyProvider = stickyProvider;
    const nanoProvider = parameters.nanoGptProvider ?? parameters.nano_gpt_provider ?? parameters.provider;
    if (nanoProvider !== undefined && nanoProvider !== null) body.provider = nanoProvider;
    const billingMode = paramString(parameters, ["billingMode", "billing_mode"]);
    if (billingMode) body.billing_mode = billingMode;
    const minTokens = paramInteger(parameters, ["minTokens", "min_tokens"]);
    if (minTokens !== null && minTokens >= 0) body.min_tokens = minTokens;
    const includeStop = paramBoolish(parameters, ["includeStopStrInOutput", "include_stop_str_in_output"], false);
    if (includeStop !== null) body.include_stop_str_in_output = includeStop;
    const ignoreEos = paramBoolish(parameters, ["ignoreEos", "ignore_eos"], false);
    if (ignoreEos !== null) body.ignore_eos = ignoreEos;
    const noRepeatNgramSize = paramInteger(parameters, ["noRepeatNgramSize", "no_repeat_ngram_size"]);
    if (noRepeatNgramSize !== null && noRepeatNgramSize >= 0) body.no_repeat_ngram_size = noRepeatNgramSize;
    const stopTokenIds = paramIntegerArray(parameters, ["stopTokenIds", "stop_token_ids"]);
    if (stopTokenIds) body.stop_token_ids = stopTokenIds;
    const customTokenBans = paramIntegerArray(parameters, ["customTokenBans", "custom_token_bans"]);
    if (customTokenBans) body.custom_token_bans = customTokenBans;
    const logitBias = parameters.logitBias ?? parameters.logit_bias;
    if (isRecord(logitBias)) body.logit_bias = logitBias;
    if (parameters.logprobs !== undefined && parameters.logprobs !== null) body.logprobs = parameters.logprobs;
    const promptLogprobs = paramBoolish(parameters, ["promptLogprobs", "prompt_logprobs"], false);
    if (promptLogprobs !== null) body.prompt_logprobs = promptLogprobs;
    const reasoningDeltaField = paramString(parameters, ["reasoningDeltaField", "reasoning_delta_field"]);
    if (reasoningDeltaField === "reasoning_content") body.reasoning_delta_field = reasoningDeltaField;
    const reasoningContentCompat = paramBoolish(
      parameters,
      ["reasoningContentCompat", "reasoning_content_compat"],
      false,
    );
    if (reasoningContentCompat !== null) body.reasoning_content_compat = reasoningContentCompat;
  } else if (provider === "openai") {
    const serviceTier = paramString(parameters, ["serviceTier", "service_tier"]);
    if (
      serviceTier === "auto" ||
      serviceTier === "default" ||
      serviceTier === "flex" ||
      serviceTier === "scale" ||
      serviceTier === "priority"
    ) {
      body.service_tier = serviceTier;
    }
  } else if (provider === "mistral") {
    const effort = mistralReasoningEffort(model, parameters);
    if (effort !== null) body.reasoning_effort = effort;
    const safePrompt = paramBoolish(parameters, ["safePrompt", "safe_prompt"], false);
    if (safePrompt !== null) body.safe_prompt = safePrompt;
    const promptCacheKey = paramString(parameters, ["promptCacheKey", "prompt_cache_key"]);
    if (promptCacheKey) body.prompt_cache_key = promptCacheKey;
    const promptMode = paramString(parameters, ["promptMode", "prompt_mode"]);
    if (promptMode === "reasoning") body.prompt_mode = promptMode;
    const parallelToolCalls = paramBoolish(parameters, ["parallelToolCalls", "parallel_tool_calls"], true);
    if (parallelToolCalls !== null) body.parallel_tool_calls = parallelToolCalls;
    if (parameters.prediction !== undefined && parameters.prediction !== null) {
      body.prediction = parameters.prediction;
    }
  }

  if (provider === "xai") {
    const entries = customParametersObject(parameters);
    if (entries) {
      for (const [key, value] of Object.entries(entries)) {
        if (
          !shouldApplyCustomParameter(key, !sendSampling, !sendSampling, new Set()) ||
          isXaiUnsupportedCustomParameterKey(key, model, xaiReasoningActive)
        ) {
          continue;
        }
        if (!Object.prototype.hasOwnProperty.call(body, key)) {
          body[key] = value;
        }
      }
    }
  } else {
    const skipKeys =
      provider === "nanogpt" && isGemini25Model(model)
        ? new Set(["reasoningEffort", "reasoning_effort"])
        : provider === "nanogpt" && isNanogptGlmModel(model)
          ? new Set(["top_k", "topK"])
          : new Set<string>();
    applyCustomParametersToObject(body, parameters, !sendSampling, !sendSampling, skipKeys);
  }

  if (provider === "nanogpt") {
    normalizeNanogptGlm52ReasoningEffort(body, model);
    normalizeNanogptNoReasoningEffort(body, model, parameters);
  }
  if (provider === "nanogpt" || provider === "custom") {
    capGeminiReasoningEffort(body, model);
  }
  if (provider === "mistral") {
    for (const key of Object.keys(body)) {
      if (MISTRAL_UNSUPPORTED_CUSTOM_PARAMETER_KEYS.has(key)) {
        delete body[key];
      }
    }
  }

  const openrouterOverride = parameters.openrouter ?? parameters.openRouter;
  if (openrouterOverride !== undefined && openrouterOverride !== null) {
    body.provider = openrouterOverride;
  }
  applyRequestedToolChoice(body, parameters);

  return body;
}

export function providerVisibleLlmParameters(
  connection: Record<string, unknown>,
  parameters: Record<string, unknown>,
  options: { stream?: boolean; hasTools?: boolean } = {},
): Record<string, unknown> {
  const provider = readString(connection.provider).trim().toLowerCase();
  const model = readString(connection.model).trim();
  const stream = options.stream === true;
  const hasTools = options.hasTools === true;

  if (provider === "claude_subscription") {
    return buildClaudeSubscriptionVisible(model, parameters);
  }
  if (provider === "anthropic") {
    return buildAnthropicVisible(connection, model, parameters, stream);
  }
  if (provider === "google" || provider === "google_vertex" || provider === "google_ai_plan") {
    return buildGoogleVisible(connection, model, parameters);
  }
  if (provider === "cohere") {
    return buildCohereVisible(connection, model, parameters, stream, hasTools);
  }
  if (shouldUseOpenAiResponses(provider, model)) {
    return buildOpenAiResponsesVisible(connection, provider, model, parameters, stream, hasTools);
  }
  return buildOpenAiCompatibleVisible(connection, provider, model, parameters, stream, hasTools);
}

function effortFromBudget(budget: number): string {
  if (budget <= 0) return "none";
  if (budget <= 128) return "minimal";
  if (budget <= 1024) return "low";
  if (budget <= 8192) return "medium";
  return "high";
}

function extractReasoningInfo(parameters: JsonRecord): {
  reasoningEffort: string | null;
  showThoughts: boolean | null;
} {
  const generationConfig = isRecord(parameters.generationConfig) ? parameters.generationConfig : null;
  const thinking = isRecord(parameters.thinking) ? parameters.thinking : null;
  const outputConfig = isRecord(parameters.output_config) ? parameters.output_config : null;
  const reasoning = isRecord(parameters.reasoning) ? parameters.reasoning : null;
  const thinkingConfig = isRecord(generationConfig?.thinkingConfig)
    ? generationConfig.thinkingConfig
    : isRecord(parameters.thinkingConfig)
      ? parameters.thinkingConfig
      : null;

  let reasoningEffort: string | null =
    paramString(parameters, ["reasoningEffort", "reasoning_effort"]) ??
    (outputConfig ? paramString(outputConfig, ["effort"]) : null) ??
    (reasoning ? paramString(reasoning, ["effort"]) : null) ??
    (thinkingConfig ? paramString(thinkingConfig, ["thinkingLevel"]) : null);

  if (!reasoningEffort && thinking) {
    const thinkingType = readString(thinking.type).trim().toLowerCase();
    if (thinkingType === "disabled") {
      reasoningEffort = "none";
    } else if (thinkingType === "enabled") {
      const budget = paramNumber(thinking, ["budget_tokens", "token_budget"]);
      if (budget !== null) reasoningEffort = effortFromBudget(budget);
    }
  }

  if (!reasoningEffort && thinkingConfig) {
    const budget = paramNumber(thinkingConfig, ["thinkingBudget"]);
    if (budget !== null) reasoningEffort = effortFromBudget(budget);
  }

  if (!reasoningEffort && reasoning && reasoning.enabled === false) {
    reasoningEffort = "none";
  }

  let showThoughts: boolean | null = paramBoolish(parameters, ["showThoughts", "show_thoughts"], true);
  if (showThoughts === null && thinkingConfig && typeof thinkingConfig.includeThoughts === "boolean") {
    showThoughts = thinkingConfig.includeThoughts;
  }
  if (showThoughts === null && reasoning) {
    if (typeof reasoning.exclude === "boolean") {
      showThoughts = !reasoning.exclude;
    } else if (typeof reasoning.enabled === "boolean") {
      showThoughts = reasoning.enabled;
    }
  }
  if (showThoughts === null && thinking) {
    const thinkingType = readString(thinking.type).trim().toLowerCase();
    if (thinkingType === "enabled" || thinkingType === "adaptive") showThoughts = true;
    else if (thinkingType === "disabled") showThoughts = false;
  }

  return { reasoningEffort, showThoughts };
}

export function reasoningEffortSentAs(connection: Record<string, unknown>, effort: string): string | null {
  const normalized = effort.trim().toLowerCase();
  if (!normalized) return null;

  const visible = providerVisibleLlmParameters(connection, { reasoningEffort: normalized });
  const { reasoningEffort } = extractReasoningInfo(visible);
  if (!reasoningEffort) return null;
  return reasoningEffort === "max" ? "maximum" : reasoningEffort;
}

export function generationInfoFromVisibleParameters(
  connection: Record<string, unknown>,
  parameters: Record<string, unknown>,
): GenerationPromptSnapshotInfo {
  const generationConfig = isRecord(parameters.generationConfig) ? parameters.generationConfig : null;
  const textConfig = isRecord(parameters.text) ? parameters.text : null;

  const temperature =
    paramNumber(parameters, ["temperature"]) ??
    (generationConfig ? paramNumber(generationConfig, ["temperature"]) : null);
  const maxTokens =
    paramNumber(parameters, ["max_tokens", "maxTokens", "max_output_tokens", "maxOutputTokens"]) ??
    (generationConfig ? paramNumber(generationConfig, ["maxOutputTokens", "max_output_tokens"]) : null);
  const topP =
    paramNumber(parameters, ["top_p", "topP", "p"]) ??
    (generationConfig ? paramNumber(generationConfig, ["topP", "top_p"]) : null);
  const topK =
    paramNumber(parameters, ["top_k", "topK", "k"]) ??
    (generationConfig ? paramNumber(generationConfig, ["topK", "top_k"]) : null);
  const frequencyPenalty =
    paramNumber(parameters, ["frequency_penalty", "frequencyPenalty"]) ??
    (generationConfig ? paramNumber(generationConfig, ["frequencyPenalty", "frequency_penalty"]) : null);
  const presencePenalty =
    paramNumber(parameters, ["presence_penalty", "presencePenalty"]) ??
    (generationConfig ? paramNumber(generationConfig, ["presencePenalty", "presence_penalty"]) : null);
  const verbosity =
    paramString(parameters, ["verbosity"]) ?? (textConfig ? paramString(textConfig, ["verbosity"]) : null);
  const serviceTier = paramString(parameters, ["service_tier", "serviceTier"]);
  const assistantPrefill = paramString(parameters, ["assistantPrefill", "assistant_prefill"]);
  const { reasoningEffort, showThoughts } = extractReasoningInfo(parameters);

  const model = readString(connection.model).trim();
  const provider = readString(connection.provider).trim();

  return {
    ...(model ? { model } : {}),
    ...(provider ? { provider } : {}),
    temperature,
    maxTokens,
    topP,
    topK,
    frequencyPenalty,
    presencePenalty,
    showThoughts,
    reasoningEffort,
    verbosity,
    serviceTier,
    assistantPrefill,
  };
}
