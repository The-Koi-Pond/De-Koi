import { patchSchema } from "../contracts/schemas/patch-schema";
import { generationParametersSchema } from "../contracts/schemas/prompt.schema";
import type { GenerationParameters } from "../contracts/types/prompt";
import { normalizeCustomThinkingTags } from "../generation-core/llm/inline-thinking";
import { getAttachmentFilename, type PromptAttachment } from "../shared/attachments/image-attachments";
import {
  inheritedGenerationParameterLayers,
  resolveRecommendedGenerationProfile,
  type RecommendedGenerationProfile,
} from "./recommended-generation-profile";
import {
  boolish,
  isRecord,
  parseRecord,
  readNonNegativeInteger,
  readNumber,
  readString,
  type JsonRecord,
} from "./runtime-records";

export { getAttachmentFilename, type PromptAttachment };

export type StoredGenerationParameters = Partial<GenerationParameters>;

export type SimplePromptMessage = {
  role: "system" | "user" | "assistant";
  content: string;
  images?: string[];
};

export const RAW_PARAMETER_ALIASES = {
  temperature: ["temperature"],
  topP: ["topP", "top_p"],
  topK: ["topK", "top_k"],
  frequencyPenalty: ["frequencyPenalty", "frequency_penalty"],
  presencePenalty: ["presencePenalty", "presence_penalty"],
  reasoningEffort: [
    "reasoningEffort",
    "reasoning_effort",
    "reasoning",
    "thinking",
    "thinkingConfig",
    "thinking_config",
  ],
  verbosity: ["verbosity"],
  serviceTier: ["serviceTier", "service_tier"],
} as const satisfies Partial<Record<keyof GenerationParameters, readonly string[]>>;

const IMAGE_ATTACHMENT_MAX_BYTES = 6 * 1024 * 1024;
const READABLE_ATTACHMENT_MAX_CHARS = 60_000;
const READABLE_ATTACHMENT_EXTENSIONS = new Set([
  "csv",
  "json",
  "jsonl",
  "log",
  "markdown",
  "md",
  "txt",
  "xml",
  "yaml",
  "yml",
]);
const READABLE_ATTACHMENT_MIME_TYPES = new Set([
  "application/json",
  "application/ld+json",
  "application/x-ndjson",
  "application/xml",
  "application/yaml",
  "application/x-yaml",
]);
const INLINE_IMAGE_DATA_URL_RE = /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/gi;

const storedGenerationParametersSchema = patchSchema(generationParametersSchema);

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIndex = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:") || commaIndex < 0) return utf8ByteLength(dataUrl);

  const meta = dataUrl.slice(0, commaIndex).toLowerCase();
  const payload = dataUrl.slice(commaIndex + 1);
  if (!meta.includes(";base64")) {
    try {
      return utf8ByteLength(decodeURIComponent(payload));
    } catch {
      return utf8ByteLength(payload);
    }
  }

  const compact = payload.replace(/\s+/g, "");
  const padding = compact.endsWith("==") ? 2 : compact.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((compact.length * 3) / 4) - padding);
}

function decodeBase64Utf8(payload: string): string | null {
  try {
    const compact = payload.replace(/\s+/g, "");
    const binary = atob(compact);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

function decodeDataUrlText(dataUrl: string): string | null {
  const trimmed = dataUrl.trim();
  if (!trimmed.toLowerCase().startsWith("data:")) return null;
  const commaIndex = trimmed.indexOf(",");
  if (commaIndex < 0) return null;

  const meta = trimmed.slice(0, commaIndex).toLowerCase();
  const payload = trimmed.slice(commaIndex + 1);
  if (meta.includes(";base64")) return decodeBase64Utf8(payload);

  try {
    return decodeURIComponent(payload);
  } catch {
    return payload;
  }
}

function attachmentExtension(filename: string): string {
  const lastDot = filename.lastIndexOf(".");
  if (lastDot < 0 || lastDot === filename.length - 1) return "";
  return filename.slice(lastDot + 1).toLowerCase();
}

function isReadableAttachment(attachment: PromptAttachment): boolean {
  const rawType = readString(attachment.type).split(";")[0]?.trim().toLowerCase() ?? "";
  if (rawType.startsWith("text/")) return true;
  if (
    READABLE_ATTACHMENT_MIME_TYPES.has(rawType) ||
    rawType.endsWith("+json") ||
    rawType.endsWith("+xml") ||
    rawType.endsWith("+yaml")
  ) {
    return true;
  }
  const ext = attachmentExtension(getAttachmentFilename(attachment));
  return ext.length > 0 && READABLE_ATTACHMENT_EXTENSIONS.has(ext);
}

function escapeXmlAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function redactInlineImageDataUrls(text: string): string {
  return text.replace(INLINE_IMAGE_DATA_URL_RE, (match) => {
    const bytes = estimateDataUrlBytes(match);
    return `[redacted inline image data URL; ${bytes} bytes]`;
  });
}

export function shouldPreferLatestVisibleTrackerState(input: {
  attachments?: PromptAttachment[] | null;
  impersonate?: boolean | null;
  regenerateMessageId?: string | null;
  userMessage?: string | null;
}): boolean {
  if (input.impersonate === true) return true;
  if (readString(input.regenerateMessageId).trim()) return true;
  const hasMessage = readString(input.userMessage).trim().length > 0;
  const hasAttachments = Array.isArray(input.attachments) && input.attachments.length > 0;
  return !hasMessage && !hasAttachments;
}

export function resolveVisibleTrackerStateAnchor(
  messages: ReadonlyArray<Record<string, unknown>>,
): { messageId: string; swipeIndex: number } | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || readString(message.role).trim() !== "assistant") continue;
    const messageId = readString(message.id).trim();
    if (!messageId) continue;
    const swipeIndex = readNonNegativeInteger(message.activeSwipeIndex, 0);
    return { messageId, swipeIndex };
  }
  return null;
}

function messagesBeforeRegenerateTarget(
  messages: ReadonlyArray<Record<string, unknown>>,
  regenerateMessageId?: string | null,
): ReadonlyArray<Record<string, unknown>> {
  const targetId = readString(regenerateMessageId).trim();
  if (!targetId) return messages;
  const targetIndex = messages.findIndex((message) => readString(message.id).trim() === targetId);
  return targetIndex >= 0 ? messages.slice(0, targetIndex) : messages;
}

export function resolveRegenerationTrackerStateAnchor(
  messages: ReadonlyArray<Record<string, unknown>>,
  regenerateMessageId?: string | null,
): { messageId: string; swipeIndex: number } | null {
  return resolveVisibleTrackerStateAnchor(messagesBeforeRegenerateTarget(messages, regenerateMessageId));
}

export function resolveRegenerationTrackerStateFallbackMessageIds(
  messages: ReadonlyArray<Record<string, unknown>>,
  regenerateMessageId?: string | null,
): Array<{ messageId: string; swipeIndex: number }> | null {
  const targetId = readString(regenerateMessageId).trim();
  if (!targetId) return null;

  const slice = messagesBeforeRegenerateTarget(messages, targetId);
  const targets: Array<{ messageId: string; swipeIndex: number }> = [{ messageId: "", swipeIndex: 0 }];
  const seen = new Set<string>(["\u00000"]);

  for (const message of slice) {
    if (readString(message.role).trim() !== "assistant") continue;
    const messageId = readString(message.id).trim();
    if (!messageId) continue;
    const swipeIndex = readNonNegativeInteger(message.activeSwipeIndex ?? message.swipeIndex, 0);
    const key = `${messageId}\u0000${swipeIndex}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({ messageId, swipeIndex });
  }

  return targets;
}

export function promptAttachmentsFromExtra(extra: unknown): PromptAttachment[] | undefined {
  const raw = parseRecord(extra).attachments;
  if (!Array.isArray(raw)) return undefined;
  const entries = raw.filter(isRecord) as PromptAttachment[];
  return entries.length > 0 ? entries : undefined;
}

export function extractImageAttachmentDataUrls(attachments?: PromptAttachment[] | null): string[] {
  if (!Array.isArray(attachments) || attachments.length === 0) return [];
  const images: string[] = [];
  for (const attachment of attachments) {
    if (!readString(attachment.type).trim().toLowerCase().startsWith("image/")) continue;
    const data = readString(attachment.data).trim();
    if (!data) continue;
    if (estimateDataUrlBytes(data) <= IMAGE_ATTACHMENT_MAX_BYTES) {
      images.push(data);
    }
  }
  return images;
}

export function appendReadableAttachmentsToContent(content: string, attachments?: PromptAttachment[] | null): string {
  if (!Array.isArray(attachments) || attachments.length === 0) return content;

  const blocks: string[] = [];
  for (const attachment of attachments) {
    if (!isReadableAttachment(attachment)) continue;
    const rawData = readString(attachment.data).trim();
    if (!rawData) continue;
    const decoded = decodeDataUrlText(rawData);
    if (decoded === null) continue;

    let body = redactInlineImageDataUrls(decoded);
    if (body.length > READABLE_ATTACHMENT_MAX_CHARS) {
      body = `${body.slice(0, READABLE_ATTACHMENT_MAX_CHARS)}\n\n[Attachment truncated after ${READABLE_ATTACHMENT_MAX_CHARS} characters.]`;
    }

    const name = escapeXmlAttr(getAttachmentFilename(attachment));
    const type = escapeXmlAttr(readString(attachment.type).trim() || "text/plain");
    blocks.push(`<attached_file name="${name}" type="${type}">\n${body}\n</attached_file>`);
  }

  if (blocks.length === 0) return content;
  const joined = blocks.join("\n\n");
  return content.trim().length > 0 ? `${content}\n\n${joined}` : joined;
}

export function buildUserMessageRegenerationSourceMessage(
  message: { content?: unknown; extra?: unknown; images?: unknown },
  images?: string[],
): SimplePromptMessage {
  const attachments = promptAttachmentsFromExtra(message.extra);
  const content = appendReadableAttachmentsToContent(readString(message.content), attachments);
  const resolvedImages = (
    images !== undefined
      ? images
      : Array.isArray(message.images)
        ? message.images
        : extractImageAttachmentDataUrls(attachments)
  ).filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);

  return {
    role: "user",
    content,
    ...(resolvedImages.length > 0 ? { images: resolvedImages } : {}),
  };
}

export function buildUserMessageRegenerationPromptFromSource(source: SimplePromptMessage): SimplePromptMessage {
  const hasImages = Array.isArray(source.images) && source.images.length > 0;
  const originalContent = source.content;
  const instruction = originalContent.trim()
    ? `Rewrite the user's message below from the user's perspective, preserving its intent and tone as an alternative phrasing. Output only the rewritten user message.\n\nOriginal user message:\n${originalContent}`
    : "Write an alternative user message that matches the attached image(s) and fits the conversation. Output only the rewritten user message.";

  return {
    role: "user",
    content: instruction,
    ...(hasImages ? { images: source.images } : {}),
  };
}

export function buildUserMessageRegenerationInstruction(
  message: { content?: unknown; extra?: unknown; images?: unknown },
  images?: string[],
): SimplePromptMessage {
  return buildUserMessageRegenerationPromptFromSource(buildUserMessageRegenerationSourceMessage(message, images));
}

function deepMergePlainRecords(target: JsonRecord, patch: JsonRecord): JsonRecord {
  const next: JsonRecord = { ...target };
  for (const [key, value] of Object.entries(patch)) {
    const existing = next[key];
    if (isRecord(existing) && isRecord(value)) {
      next[key] = deepMergePlainRecords(existing, value);
    } else {
      next[key] = value;
    }
  }
  return next;
}

function parseSingleGenerationParametersSource(source: unknown): StoredGenerationParameters | null {
  let raw: JsonRecord | null = null;
  if (isRecord(source)) {
    raw = source;
  } else if (typeof source === "string" && source.trim()) {
    try {
      const parsed = JSON.parse(source) as unknown;
      if (isRecord(parsed)) raw = parsed;
    } catch {
      return null;
    }
  }
  if (!raw) return null;

  const full = storedGenerationParametersSchema.safeParse(raw);
  if (full.success) {
    const parsed: StoredGenerationParameters = {};
    for (const [key, value] of Object.entries(full.data)) {
      if (value !== undefined) {
        (parsed as Record<string, unknown>)[key] = value;
      }
    }
    return Object.keys(parsed).length > 0 ? parsed : null;
  }

  const salvaged: Record<string, unknown> = {};
  const shape = storedGenerationParametersSchema.shape;
  for (const [key, fieldSchema] of Object.entries(shape)) {
    if (!Object.prototype.hasOwnProperty.call(raw, key) || raw[key] === undefined) continue;
    if (key === "customThinkingTags") {
      if (Array.isArray(raw[key])) {
        salvaged[key] = normalizeCustomThinkingTags(raw[key]);
      }
      continue;
    }
    const result = fieldSchema.safeParse(raw[key]);
    if (result.success && result.data !== undefined) {
      salvaged[key] = result.data;
    }
  }

  return Object.keys(salvaged).length > 0 ? (salvaged as StoredGenerationParameters) : null;
}

export function mergeStoredGenerationParameters(...sources: unknown[]): StoredGenerationParameters | null {
  const merged: Record<string, unknown> = {};
  for (const source of sources) {
    const parsed = parseSingleGenerationParametersSource(source);
    if (!parsed) continue;
    for (const [key, value] of Object.entries(parsed)) {
      if (value === undefined) continue;
      if ((key === "customParameters" || key === "custom_params") && isRecord(value)) {
        const existing = merged[key];
        merged[key] = isRecord(existing) ? deepMergePlainRecords(existing, value) : deepMergePlainRecords({}, value);
      } else {
        merged[key] = value;
      }
    }
  }
  return Object.keys(merged).length > 0 ? (merged as StoredGenerationParameters) : null;
}

type GenerationProfileRequestInput =
  { generationProfileMode?: unknown; parameters?: unknown } | Record<string, unknown> | null | undefined;

export function recommendedGenerationProfileForRequest(
  connection: Record<string, unknown> | null | undefined,
  input: GenerationProfileRequestInput,
  chat?: Record<string, unknown> | null,
): RecommendedGenerationProfile {
  const inputRecord = parseRecord(input);
  const explicitMode = readString(inputRecord.generationProfileMode).trim().toLowerCase();
  const rawChatMode = readString(chat?.mode ?? chat?.chatMode)
    .trim()
    .toLowerCase();
  const isExplicitProfileMode = explicitMode === "structured" || explicitMode === "agent";
  const resolvedMode = isExplicitProfileMode
    ? explicitMode
    : rawChatMode === "conversation" || rawChatMode === "roleplay" || rawChatMode === "visual_novel"
      ? rawChatMode
      : "conversation";

  const capabilities = parseRecord(connection?.capabilities);
  const maxContext = readNumber(connection?.maxContext, 0);

  return resolveRecommendedGenerationProfile({
    mode: resolvedMode,
    ...(!isExplicitProfileMode && rawChatMode ? { chatMode: rawChatMode } : {}),
    provider: readString(connection?.provider).trim() || null,
    model: readString(connection?.model).trim() || null,
    capabilities: Object.keys(capabilities).length > 0 ? capabilities : null,
    maxContext: maxContext > 0 ? maxContext : null,
    baseUrl: readString(connection?.baseUrl).trim() || null,
    metadataStale: boolish(connection?.metadataStale, false),
  });
}

function stripSuppressedAliases(container: unknown, aliases: readonly string[]): void {
  if (!isRecord(container)) return;
  for (const alias of aliases) {
    delete container[alias];
  }
}

export function inheritedGenerationParameters(
  connection: Record<string, unknown> | null | undefined,
  input: GenerationProfileRequestInput,
  chat?: Record<string, unknown> | null,
  promptPresetParameters?: unknown,
): StoredGenerationParameters | null {
  const profile = recommendedGenerationProfileForRequest(connection, input, chat);
  const merged = mergeStoredGenerationParameters(
    ...inheritedGenerationParameterLayers(connection, promptPresetParameters, profile.parameters),
  );
  if (!merged) return null;

  if (profile.suppressedParameters && profile.suppressedParameters.length > 0) {
    const rawAliases = RAW_PARAMETER_ALIASES as Partial<Record<keyof GenerationParameters, readonly string[]>>;
    for (const suppressed of profile.suppressedParameters) {
      delete merged[suppressed];
      const aliases = rawAliases[suppressed] ?? [suppressed];
      stripSuppressedAliases(merged.customParameters, aliases);
      stripSuppressedAliases(merged.custom_params, aliases);
    }
  }

  return Object.keys(merged).length > 0 ? merged : null;
}

export function generationParameterSources(
  connection: Record<string, unknown> | null | undefined,
  input: GenerationProfileRequestInput,
  chat?: Record<string, unknown> | null,
  promptPresetParameters?: unknown,
): unknown[] {
  return [
    inheritedGenerationParameters(connection, input, chat, promptPresetParameters),
    parseRecord(chat?.metadata).chatParameters,
    parseRecord(input).parameters,
  ];
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function preserveTrackerCharacterUiFields(
  nextCharacters: Array<Record<string, unknown>>,
  previousCharacters: ReadonlyArray<Record<string, unknown>>,
): void {
  if (!Array.isArray(nextCharacters) || !Array.isArray(previousCharacters)) return;
  if (nextCharacters.length === 0 || previousCharacters.length === 0) return;

  const byId = new Map<string, Record<string, unknown>>();
  const byUniqueName = new Map<string, Record<string, unknown> | null>();

  for (const prev of previousCharacters) {
    if (!isRecord(prev)) continue;
    const prevId = readString(prev.characterId).trim().toLowerCase();
    if (prevId && !byId.has(prevId)) {
      byId.set(prevId, prev);
    }
    const prevName = readString(prev.name).trim().toLowerCase();
    if (prevName) {
      byUniqueName.set(prevName, byUniqueName.has(prevName) ? null : prev);
    }
  }

  for (const next of nextCharacters) {
    if (!isRecord(next)) continue;
    const nextId = readString(next.characterId).trim().toLowerCase();
    const nextName = readString(next.name).trim().toLowerCase();

    let prev = nextId ? byId.get(nextId) : undefined;
    if (!prev && nextName && (!nextId || nextId.startsWith("manual-") || nextId === nextName)) {
      prev = byUniqueName.get(nextName) ?? undefined;
    }
    if (!prev) continue;

    const prevAvatar = readString(prev.avatarPath).trim();
    if (!readString(next.avatarPath).trim() && prevAvatar) {
      next.avatarPath = prevAvatar;
    }
    if (!isFiniteNumber(next.portraitFocusX) && isFiniteNumber(prev.portraitFocusX)) {
      next.portraitFocusX = prev.portraitFocusX;
    }
    if (!isFiniteNumber(next.portraitFocusY) && isFiniteNumber(prev.portraitFocusY)) {
      next.portraitFocusY = prev.portraitFocusY;
    }
    if (!isFiniteNumber(next.portraitZoom) && isFiniteNumber(prev.portraitZoom)) {
      next.portraitZoom = prev.portraitZoom;
    }
  }
}
