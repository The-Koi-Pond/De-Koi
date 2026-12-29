type ConversationStatusKind = "online" | "idle" | "dnd" | "offline";

import type { LlmGateway, LlmMessage } from "../../../capabilities/llm";
import type { StorageGateway } from "../../../capabilities/storage";
import { CONVERSATION_STATUS_STYLE_REFERENCE } from "../../../contracts/constants/conversation-prompt";
import { parseJsonArray, parseJsonObject } from "../../../core/json";
import { loadConnectionRow } from "../../../generation/helper-connection";
import { chatConnectionRule, noteHelperRun, resolveHelperRoute } from "../../../generation/helper-runs";
import {
  getAvailabilityDecision,
  getEnabledConversationRoutines,
  getEnabledConversationSchedules,
} from "../schedules/schedule.service";
import { resolveStoredConversationStatusMessagesEnabled } from "./conversation-status-settings";
import {
  appendAcceptedStatusMessage,
  isRepeatedStatusMessage,
  nextStatusAngle,
  readStatusMessageVarietyState,
  type ConversationStatusAngle,
} from "./status-message-variety";
import { characterExtensionsPatch } from "../../../entities/character-extensions-patch";

export interface ConversationStatusMessageMeta {
  generatedAt: string;
  nextRefreshAt: string;
  sourceStatus: ConversationStatusKind;
  sourceActivity: string;
}

export interface ShouldRefreshStatusMessageArgs {
  enabled: boolean;
  extensions: Record<string, unknown>;
  currentStatus: ConversationStatusKind;
  currentActivity: string;
  now?: Date;
}

interface JsonRecord {
  [key: string]: unknown;
}

interface StatusMessageCapabilities {
  storage: StorageGateway;
  llm: LlmGateway;
}

interface MaybeRefreshConversationStatusMessagesInput {
  chatId: string;
  characterIds?: string[];
  now?: Date;
}

interface PendingStatusMessageRefresh {
  characterId: string;
  data: JsonRecord;
  extensions: JsonRecord;
  currentStatus: ConversationStatusKind;
  currentActivity: string;
  recentMessages: string[];
  angle: ConversationStatusAngle;
}

export interface ConversationStatusMessageRefreshResult {
  refreshed: string[];
  skipped: string[];
}

const VALID_STATUSES = new Set<ConversationStatusKind>(["online", "idle", "dnd", "offline"]);
const STATUS_MESSAGE_REFRESH_MIN_MS = 45 * 60 * 1000;
const STATUS_MESSAGE_REFRESH_JITTER_MS = 90 * 60 * 1000;
const STATUS_MESSAGE_MAX_TOKENS = 1024;
const STATUS_MESSAGE_RETRY_MAX_TOKENS = 2048;

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function isStatus(value: string): value is ConversationStatusKind {
  return VALID_STATUSES.has(value as ConversationStatusKind);
}

export function readStatusMessageMeta(extensions: Record<string, unknown>): ConversationStatusMessageMeta | null {
  const meta = readRecord(extensions.conversationStatusMessageMeta);
  const sourceStatus = readString(meta.sourceStatus);
  const generatedAt = readString(meta.generatedAt);
  const nextRefreshAt = readString(meta.nextRefreshAt);
  const sourceActivity = readString(meta.sourceActivity);
  if (!generatedAt || !nextRefreshAt || !sourceActivity || !isStatus(sourceStatus)) return null;
  return { generatedAt, nextRefreshAt, sourceStatus, sourceActivity };
}

export function shouldRefreshStatusMessage(args: ShouldRefreshStatusMessageArgs): boolean {
  if (!args.enabled) return false;
  const message = readString(args.extensions.conversationStatusMessage);
  if (!message) return true;
  const meta = readStatusMessageMeta(args.extensions);
  if (!meta) return true;
  if (meta.sourceStatus !== args.currentStatus) return true;
  if (meta.sourceActivity !== args.currentActivity.trim()) return true;
  const nowMs = (args.now ?? new Date()).getTime();
  const nextMs = Date.parse(meta.nextRefreshAt);
  if (!Number.isFinite(nextMs)) return true;
  return nowMs >= nextMs;
}

function nextRefreshIso(now: Date, characterId: string): string {
  let hash = 0;
  for (const char of characterId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const jitter = hash % STATUS_MESSAGE_REFRESH_JITTER_MS;
  return new Date(now.getTime() + STATUS_MESSAGE_REFRESH_MIN_MS + jitter).toISOString();
}

function sanitizeStatusMessage(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/^["'`]+|["'`]+$/g, "")
    .trim()
    .slice(0, 96);
}

function statusMessageJsonCandidate(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced?.[1]) return fenced[1].trim();

  const languagePrefixed = trimmed.match(/^json\s*(\{[\s\S]*\})$/i);
  return languagePrefixed?.[1]?.trim() ?? trimmed;
}

const STATUS_MESSAGE_RAW_MAX_LENGTH = 4096;

function looksLikeStructuredStatusOutput(value: string): boolean {
  return /^```/i.test(value) || /^json\b/i.test(value) || /[{}[\]]/.test(value) || /["']?message["']?\s*:/i.test(value);
}

export function parseGeneratedStatusMessage(raw: string): string {
  if (raw.length > STATUS_MESSAGE_RAW_MAX_LENGTH) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const candidate = statusMessageJsonCandidate(trimmed);
  try {
    const parsed = readRecord(JSON.parse(candidate));
    const message = readString(parsed.message);
    return sanitizeStatusMessage(message);
  } catch {
    return looksLikeStructuredStatusOutput(trimmed) ? "" : sanitizeStatusMessage(trimmed);
  }
}

function statusMessageParameters(maxTokens: number): Record<string, unknown> {
  return {
    temperature: 0.9,
    maxTokens,
    reasoningEffort: "none",
    reasoning_effort: "none",
    customParameters: {
      reasoning_effort: "none",
      reasoning: { exclude: true },
    },
  };
}

function collectErrorText(value: unknown, seen = new Set<unknown>()): string[] {
  if (value == null) return [];
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return [String(value)];
  if (typeof value !== "object") return [];
  if (seen.has(value)) return [];
  seen.add(value);

  const parts: string[] = [];
  if (value instanceof Error) {
    parts.push(value.name, value.message);
    parts.push(...collectErrorText(value.cause, seen));
  }

  const record = value as Record<string, unknown>;
  for (const key of [
    "code",
    "status",
    "statusCode",
    "error",
    "message",
    "details",
    "data",
    "payload",
    "providerMetadata",
    "provider_metadata",
    "finishReason",
    "finish_reason",
    "type",
  ]) {
    if (record[key] !== undefined) parts.push(key);
    parts.push(...collectErrorText(record[key], seen));
  }
  return parts.filter(Boolean);
}

function retryableEmptyStatusResponse(error: unknown): boolean {
  const text = collectErrorText(error).join(" ").toLowerCase();
  const emptyAssistant =
    text.includes("provider response did not contain assistant text") ||
    text.includes("did not contain assistant text or tool calls") ||
    text.includes("empty assistant") ||
    text.includes("no final assistant text");
  const outputLimited =
    /\bfinish[_ ]?reason\b[^.]*\b(length|max[_ ]?tokens|max[_ ]?output[_ ]?tokens)\b/.test(text) ||
    /\b(length|max[_ ]?tokens|max[_ ]?output[_ ]?tokens)\b[^.]*\bfinish[_ ]?reason\b/.test(text) ||
    text.includes("increase max output tokens") ||
    text.includes("reasoning but no final assistant text");
  return emptyAssistant && outputLimited;
}

async function completeStatusMessage(
  llm: LlmGateway,
  args: Parameters<typeof buildStatusMessagePrompt>[0],
): Promise<string> {
  const messages = buildStatusMessagePrompt(args);
  try {
    return await llm.complete({
      connectionId: args.connectionId,
      model: args.model,
      messages,
      parameters: statusMessageParameters(STATUS_MESSAGE_MAX_TOKENS),
    });
  } catch (error) {
    if (!retryableEmptyStatusResponse(error)) throw error;
    return llm.complete({
      connectionId: args.connectionId,
      model: args.model,
      messages,
      parameters: statusMessageParameters(STATUS_MESSAGE_RETRY_MAX_TOKENS),
    });
  }
}

function statusFromExtensions(extensions: JsonRecord): ConversationStatusKind {
  const raw = readString(extensions.conversationStatus);
  return isStatus(raw) ? raw : "online";
}

function buildStatusMessagePrompt(args: {
  connectionId: string;
  model: string;
  name: string;
  description: string;
  personality: string;
  currentStatus: ConversationStatusKind;
  currentActivity: string;
  recentContext: string;
  typingStyleContext: string;
  recentMessages: string[];
  angle: ConversationStatusAngle;
}): LlmMessage[] {
  const recentStatuses =
    args.recentMessages.length > 0
      ? `<recent_statuses>\n${args.recentMessages.map((message) => `- ${message}`).join("\n")}\n</recent_statuses>`
      : "";
  const system = [
    "Generate one short first-person custom status for a fictional chat character.",
    "Write it as if the character typed it themselves as a Discord-style custom status under their own name.",
    "The assigned status angle controls what to foreground. Treat the other supplied context as evidence, not a checklist.",
    "Follow the default Conversation mode style reference: casual DM text, specific, reactive, and natural to the character.",
    "Write with the same typing quirks, spelling, casing, punctuation habits, and perspective the character uses in Conversation mode replies.",
    "Typing style evidence controls voice and formatting only. Do not copy its topics or events into the status.",
    "If typing style evidence conflicts with generic status grammar, the character's actual Conversation typing style wins.",
    args.recentMessages.length > 0
      ? "Do not repeat their wording, opening, topic, or central idea from any recent status below."
      : "",
    "Do not write a schedule label or third-person activity summary. Do not narrate what the character is doing from outside.",
    "Do not invent a major life event. Do not mention being an AI or mention this instruction.",
    'Return JSON only: {"message":"short status blurb"}.',
    "The message must be 2-10 words, lowercase or sentence case, with no emoji unless character-appropriate.",
    "",
    `<conversation_status_style_reference>\n${CONVERSATION_STATUS_STYLE_REFERENCE}\n</conversation_status_style_reference>`,
    "",
    `Character: ${args.name}`,
    `Description: ${args.description}`,
    `Personality: ${args.personality}`,
    `Availability: ${args.currentStatus}`,
    `Current activity: ${args.currentActivity}`,
    `Assigned status angle: ${args.angle.id}`,
    `Angle direction: ${args.angle.instruction}`,
    recentStatuses,
    args.recentContext ? `Recent continuity: ${args.recentContext}` : "",
    args.typingStyleContext ? `<typing_style_evidence>\n${args.typingStyleContext}\n</typing_style_evidence>` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: "Generate the status blurb now." },
  ];
}

function recentContinuityFromChat(meta: JsonRecord, characterData: JsonRecord): string {
  const parts: string[] = [];
  const summary = readString(meta.summary);
  if (summary) parts.push(`Summary: ${summary.slice(0, 500)}`);
  const memories = parseJsonArray<JsonRecord>(parseJsonObject(characterData.extensions).characterMemories)
    .map((memory) => readString(memory.summary))
    .filter(Boolean)
    .slice(-5);
  if (memories.length > 0) parts.push(`Memories: ${memories.join("; ").slice(0, 700)}`);
  return parts.join("\n").slice(0, 1200);
}

function compactStyleText(value: string, maxLength: number): string {
  return value.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function messageCreatedAtMs(message: JsonRecord): number {
  const value = Date.parse(readString(message.createdAt));
  return Number.isFinite(value) ? value : 0;
}

async function recentCharacterReplies(storage: StorageGateway, chatId: string, characterId: string): Promise<string[]> {
  const rows = await storage.listChatMessages<JsonRecord>(chatId, {
    role: "assistant",
    characterId,
    fields: ["content", "createdAt"],
    orderBy: "createdAt",
    descending: true,
    limit: 6,
  });
  return rows
    .sort((a, b) => messageCreatedAtMs(b) - messageCreatedAtMs(a))
    .slice(0, 6)
    .reverse()
    .map((message) => compactStyleText(readString(message.content), 140))
    .filter(Boolean);
}

function characterExampleTurnFromBlock(block: string): string {
  const lines = block.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) return "";

  const charTurns: string[] = [];
  let expectedSpeaker: "user" | "char" = "user";
  for (const line of lines) {
    const match = line.trim().match(/^\{\{(user|char)\}\}\s*:\s*(.*)$/i);
    if (!match) return "";
    const speaker = match[1]?.toLowerCase();
    if (speaker !== expectedSpeaker) return "";
    if (speaker === "char") {
      const content = compactStyleText(match[2] ?? "", 180);
      if (!content) return "";
      charTurns.push(content);
      expectedSpeaker = "user";
    } else {
      expectedSpeaker = "char";
    }
  }
  if (charTurns.length === 0 || expectedSpeaker !== "user") return "";
  return compactStyleText(charTurns.join(" / "), 220);
}

function characterExampleTurns(value: string): string[] {
  return readString(value)
    .split(/\*\*\*|<START>/)
    .map(characterExampleTurnFromBlock)
    .filter(Boolean)
    .slice(-4);
}

function typingStyleFromCharacter(characterData: JsonRecord, recentReplies: string[]): string {
  const parts: string[] = [];
  const systemPrompt = compactStyleText(readString(characterData.system_prompt ?? characterData.systemPrompt), 600);
  const postHistoryInstructions = compactStyleText(
    readString(characterData.post_history_instructions ?? characterData.postHistoryInstructions),
    600,
  );
  const examples = characterExampleTurns(readString(characterData.mes_example ?? characterData.exampleDialogue));

  if (systemPrompt) parts.push(`Character system prompt: ${systemPrompt}`);
  if (postHistoryInstructions) parts.push(`Post-history instructions: ${postHistoryInstructions}`);
  if (examples.length > 0) parts.push(`Card message examples:\n- ${examples.join("\n- ")}`);
  if (recentReplies.length > 0) parts.push(`Recent Conversation replies:\n- ${recentReplies.join("\n- ")}`);
  return parts.join("\n").slice(0, 1800);
}

async function resolveConnection(storage: StorageGateway, chat: JsonRecord): Promise<JsonRecord | null> {
  const chatConnectionId = readString(chat.connectionId);
  if (chatConnectionId && chatConnectionId !== "random") {
    return (await loadConnectionRow(storage, chatConnectionId)) ?? null;
  }
  const connections = await storage.list<JsonRecord>("connections");
  if (chatConnectionId === "random") {
    return connections.find((connection) => connection.useForRandom === true) ?? connections[0] ?? null;
  }
  return (
    connections.find((connection) => connection.isDefault === true || connection.default === true) ??
    connections[0] ??
    null
  );
}

function describeConnectionTarget(chat: JsonRecord): string {
  const chatConnectionId = readString(chat.connectionId);
  if (chatConnectionId === "random") return "random/default connection";
  if (chatConnectionId) return `configured connection "${chatConnectionId}"`;
  return "default connection";
}

export async function maybeRefreshConversationStatusMessages(
  capabilities: StatusMessageCapabilities,
  input: MaybeRefreshConversationStatusMessagesInput,
): Promise<ConversationStatusMessageRefreshResult> {
  const chat = await capabilities.storage.get<JsonRecord>("chats", input.chatId);
  if (!chat || chat.mode !== "conversation") return { refreshed: [], skipped: [] };

  const meta = parseJsonObject(chat.metadata);
  const enabled = await resolveStoredConversationStatusMessagesEnabled(capabilities.storage, meta);
  const ids = input.characterIds?.length
    ? input.characterIds
    : parseJsonArray<string>(chat.characterIds).filter(Boolean);
  const routines = getEnabledConversationRoutines(meta);
  const schedules = getEnabledConversationSchedules(meta);
  if (!enabled || ids.length === 0) return { refreshed: [], skipped: ids };

  const now = input.now ?? new Date();
  const pending: PendingStatusMessageRefresh[] = [];
  const skipped: string[] = [];

  for (const characterId of ids) {
    const character = await capabilities.storage.get<JsonRecord>("characters", characterId);
    if (!character) {
      skipped.push(characterId);
      continue;
    }

    const data = parseJsonObject(character.data);
    const extensions = parseJsonObject(data.extensions);
    const profile = routines[characterId] ?? schedules[characterId];
    const scheduled = profile ? getAvailabilityDecision(profile, now) : null;
    const currentStatus = scheduled?.status ?? statusFromExtensions(extensions);
    const currentActivity = (scheduled?.activity ?? readString(extensions.conversationActivity)) || "free time";
    const variety = readStatusMessageVarietyState(extensions);
    const angle = nextStatusAngle(characterId, variety.previousAngle);

    if (!shouldRefreshStatusMessage({ enabled, extensions, currentStatus, currentActivity, now })) {
      skipped.push(characterId);
      continue;
    }

    pending.push({
      characterId,
      data,
      extensions,
      currentStatus,
      currentActivity,
      recentMessages: variety.recentMessages,
      angle,
    });
  }

  if (pending.length === 0) return { refreshed: [], skipped };

  // A status blurbs route wins over the chat's connection; a broken one stops here.
  const chatId = readString(chat.id).trim();
  const routed = await resolveHelperRoute(capabilities.storage, "status", { chatId });
  const connection = routed ?? (await resolveConnection(capabilities.storage, chat));
  if (connection) {
    await noteHelperRun(capabilities.storage, {
      task: "status",
      rule: routed ? "route" : chatConnectionRule(connection, chat.connectionId),
      connectionId: readString(connection.id).trim(),
      connection,
      chatId,
    });
  }
  if (!connection) {
    throw new Error(
      `Conversation status blurbs enabled but no usable connection could be resolved for ${describeConnectionTarget(chat)}.`,
    );
  }
  const connectionId = readString(connection.id);
  const model = readString(connection.model);
  if (!connectionId || !model) {
    throw new Error(
      `Conversation status blurbs enabled but connection data for ${describeConnectionTarget(chat)} is incomplete.`,
    );
  }

  const refreshed: string[] = [];

  for (const { characterId, data, extensions, currentStatus, currentActivity, recentMessages, angle } of pending) {
    const typingStyleContext = typingStyleFromCharacter(
      data,
      await recentCharacterReplies(capabilities.storage, input.chatId, characterId),
    );
    const generateForAngle = async (
      selectedAngle: ConversationStatusAngle,
      promptRecentMessages: string[],
    ): Promise<string> =>
      parseGeneratedStatusMessage(
        await completeStatusMessage(capabilities.llm, {
          connectionId,
          model,
          name: readString(data.name) || "Character",
          description: readString(data.description),
          personality: readString(data.personality),
          currentStatus,
          currentActivity,
          recentContext: selectedAngle.includeContinuity ? recentContinuityFromChat(meta, data) : "",
          typingStyleContext,
          recentMessages: promptRecentMessages,
          angle: selectedAngle,
        }),
      );

    let acceptedAngle = angle;
    let message = await generateForAngle(acceptedAngle, recentMessages);
    if (!message) {
      skipped.push(characterId);
      continue;
    }
    if (isRepeatedStatusMessage(message, recentMessages)) {
      const rejectedMessage = message;
      acceptedAngle = nextStatusAngle(characterId, acceptedAngle.id);
      const retryRecentMessages = appendAcceptedStatusMessage(recentMessages, rejectedMessage);
      message = await generateForAngle(acceptedAngle, retryRecentMessages);
      if (!message || isRepeatedStatusMessage(message, retryRecentMessages)) {
        const previousMeta = readRecord(extensions.conversationStatusMessageMeta);
        await capabilities.storage.update(
          "characters",
          characterId,
          characterExtensionsPatch({
            conversationStatusMessageMeta: {
              ...previousMeta,
              generatedAt: readString(previousMeta.generatedAt) || now.toISOString(),
              nextRefreshAt: nextRefreshIso(now, characterId),
              sourceStatus: currentStatus,
              sourceActivity: currentActivity,
              recentMessages,
              angle: acceptedAngle.id,
            },
          }),
        );
        skipped.push(characterId);
        continue;
      }
    }

    await capabilities.storage.update(
      "characters",
      characterId,
      characterExtensionsPatch({
        conversationStatusMessage: message,
        conversationStatusMessageMeta: {
          generatedAt: now.toISOString(),
          nextRefreshAt: nextRefreshIso(now, characterId),
          sourceStatus: currentStatus,
          sourceActivity: currentActivity,
          recentMessages: appendAcceptedStatusMessage(recentMessages, message),
          angle: acceptedAngle.id,
        },
      }),
    );
    refreshed.push(characterId);
  }

  return { refreshed, skipped };
}
