import type {
  ChatMessageListOptions,
  ChatMessageReadOptions,
  ChatTranscriptPort,
  StorageGateway,
} from "../capabilities/storage";
import { withFanficCommentReplyBudget } from "../modes/fanfic/comment-thread";
import { generationParameterSources, mergeStoredGenerationParameters } from "./generate-route-utils";
import { loadConnectionRow } from "./helper-connection";
import { boolish, isRecord, readString, type JsonRecord } from "./runtime-records";

const GENERATION_MESSAGE_FIELDS = [
  "id",
  "chatId",
  "role",
  "characterId",
  "content",
  "activeSwipeIndex",
  "swipeCount",
  "swipes",
  "rowid",
  "createdAt",
  "extra",
];

const GENERATION_MESSAGE_EXTRA_FIELDS = [
  "hiddenFromAI",
  "hiddenFromAi",
  "hiddenFromUser",
  "contextInjections",
  "isConversationStart",
  "attachments",
  "mentionedCharacterNames",
  "generationReplay",
  "generationInfo",
  "thinking",
  "reasoning",
  "reasoning_content",
  "providerMetadata",
  "provider_metadata",
  "personaSnapshot",
  "spriteExpressions",
  "cyoaChoices",
  "chatSummaryFingerprint",
  "reactions",
  "answersUserVersion",
  "fanficExtra",
  "fanficVersion",
  "fanficPolish",
  "sceneChatId",
  "postReplyAgents",
  "characterWebResearchRequest",
  "characterWebResearchSources",
  "generationInterrupted",
  "memoryCapture",
  "roleplayQualityCorrection",
];

function mergeMessageReadOptions(options?: ChatMessageReadOptions): ChatMessageReadOptions {
  const fields = options?.fields
    ? Array.from(new Set([...GENERATION_MESSAGE_FIELDS, ...options.fields]))
    : [...GENERATION_MESSAGE_FIELDS];
  const callerExtra = options?.fieldSelections?.extra;
  const extra = callerExtra
    ? Array.from(new Set([...GENERATION_MESSAGE_EXTRA_FIELDS, ...callerExtra]))
    : [...GENERATION_MESSAGE_EXTRA_FIELDS];
  return {
    ...options,
    fields,
    fieldSelections: {
      ...options?.fieldSelections,
      extra,
    },
  };
}

function mergeMessageListOptions(options?: ChatMessageListOptions): ChatMessageListOptions {
  return {
    ...options,
    ...mergeMessageReadOptions(options),
  };
}

async function resolveRandomPoolConnection(storage: StorageGateway, random: () => number): Promise<JsonRecord> {
  const connections = (await storage.list<JsonRecord>("connections")).filter(isRecord);
  const pool = connections.filter(
    (connection) => boolish(connection.enabled, true) && boolish(connection.useForRandom, false),
  );
  if (pool.length === 0) {
    throw new Error("No connections are marked for the random pool");
  }
  const index = Math.min(pool.length - 1, Math.max(0, Math.floor(random() * pool.length)));
  return pool[index]!;
}

export function requireRecord(value: unknown, label: string): JsonRecord {
  if (!isRecord(value)) {
    throw new Error(`${label} was not found`);
  }
  return value;
}

export async function resolveGenerationConnection(
  storage: StorageGateway,
  chat: JsonRecord,
  input: { connectionId?: string | null } | Record<string, unknown>,
  { random = Math.random }: { random?: () => number } = {},
): Promise<JsonRecord> {
  const requestedConnectionId = readString(input.connectionId).trim();
  if (requestedConnectionId === "random") {
    return resolveRandomPoolConnection(storage, random);
  }
  if (requestedConnectionId) {
    return requireRecord(await loadConnectionRow(storage, requestedConnectionId), "Connection");
  }

  const chatConnectionId = readString(chat.connectionId).trim();
  if (chatConnectionId === "random") {
    return resolveRandomPoolConnection(storage, random);
  }
  if (chatConnectionId) {
    return requireRecord(await loadConnectionRow(storage, chatConnectionId), "Chat connection");
  }

  const connections = (await storage.list<JsonRecord>("connections"))
    .filter(isRecord)
    .filter((connection) => boolish(connection.enabled, true));
  const preferred =
    connections.find((connection) => boolish(connection.isDefault, false) || boolish(connection.default, false)) ??
    connections[0] ??
    null;
  return requireRecord(preferred, "API connection");
}

export async function loadChatMessages(
  storage: ChatTranscriptPort,
  chatId: string,
  options?: ChatMessageListOptions,
): Promise<JsonRecord[]> {
  return storage.listChatMessages<JsonRecord>(chatId, mergeMessageListOptions(options));
}

export async function loadChatMessage(
  storage: ChatTranscriptPort,
  messageId: string,
  options?: ChatMessageReadOptions,
): Promise<JsonRecord | null> {
  return storage.getChatMessage<JsonRecord>(messageId, mergeMessageReadOptions(options));
}

export function llmParameters(
  connection: JsonRecord | null | undefined,
  input: Record<string, unknown> | null | undefined,
  chat?: JsonRecord | null,
  promptPresetParameters?: unknown,
): Record<string, unknown> {
  const merged: Record<string, unknown> = {
    ...(mergeStoredGenerationParameters(
      ...generationParameterSources(connection, input, chat, promptPresetParameters),
    ) ?? {}),
  };
  if (!readString(input?.generationProfileMode).trim()) {
    return withFanficCommentReplyBudget(merged, chat);
  }
  return merged;
}
