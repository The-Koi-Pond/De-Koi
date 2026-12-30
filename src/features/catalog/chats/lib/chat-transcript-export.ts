import type { Chat, Message } from "../../../../engine/contracts/types/chat";
import { isRecord } from "../../../../engine/shared/value-readers";
import { normalizeChatCharacterIds, parseChatMetadata } from "../../../../shared/lib/chat-display";
import type { StoredZipFile } from "../../../../shared/lib/zip";

export type ChatTranscriptExportFormat = "jsonl" | "text";
export type BulkChatExportFormat = "jsonl" | "text" | "native";

export interface ChatExportNames {
  characters?: Record<string, string>;
  user?: string;
}

interface ChatTranscriptZipInput {
  chat: Chat;
  messages: Message[];
  names?: ChatExportNames;
}

function readTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readExtraRecord(extra: unknown): Record<string, unknown> {
  if (isRecord(extra)) return extra;
  if (typeof extra !== "string") return {};
  try {
    const parsed = JSON.parse(extra) as unknown;
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function formatCreateDateUtc(iso: string | null | undefined): string {
  const parsed = iso ? new Date(iso) : new Date(0);
  const date = Number.isNaN(parsed.getTime()) ? new Date(0) : parsed;
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const min = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}@${hh}h${min}m${ss}s`;
}

function extractReasoning(extra: Record<string, unknown>): string {
  return (
    readTrimmedString(extra.thinking) ||
    readTrimmedString(extra.reasoning) ||
    readTrimmedString(extra.reasoning_content)
  );
}

function resolveDefaultCharacterName(chat: Chat, names: ChatExportNames): string {
  const characterIds = normalizeChatCharacterIds(chat.characterIds);
  for (const characterId of characterIds) {
    const name = readTrimmedString(names.characters?.[characterId]);
    if (name) return name;
  }
  if (names.characters) {
    for (const candidate of Object.values(names.characters)) {
      const name = readTrimmedString(candidate);
      if (name) return name;
    }
  }
  return readTrimmedString(chat.name) || "Assistant";
}

function resolveDefaultUserName(messages: readonly Message[], names: ChatExportNames): string {
  const explicit = readTrimmedString(names.user);
  if (explicit) return explicit;
  for (const message of messages) {
    if (message.role !== "user") continue;
    const extra = readExtraRecord(message.extra);
    const snapshot = isRecord(extra.personaSnapshot) ? extra.personaSnapshot : null;
    const name = readTrimmedString(snapshot?.name);
    if (name) return name;
  }
  return "You";
}

function resolveMessageSpeakerName(
  message: Message,
  extra: Record<string, unknown>,
  names: ChatExportNames,
  fallbackCharacterName: string,
): string {
  if (message.role === "user") {
    const snapshot = isRecord(extra.personaSnapshot) ? extra.personaSnapshot : null;
    return readTrimmedString(snapshot?.name) || readTrimmedString(names.user) || "You";
  }
  if (message.role === "system") return "System";
  if (message.role === "narrator") return "Narrator";
  const characterName = message.characterId ? readTrimmedString(names.characters?.[message.characterId]) : "";
  if (characterName) return characterName;
  return fallbackCharacterName || "Assistant";
}

export function chatExportFilename(
  chat: Pick<Chat, "id" | "name" | "metadata">,
  format: ChatTranscriptExportFormat,
): string {
  const metadata = parseChatMetadata(chat.metadata);
  const rawName = readTrimmedString(metadata.branchName) || readTrimmedString(chat.name) || readTrimmedString(chat.id);
  const sanitized = rawName.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  const base = sanitized || `chat-${chat.id}`;
  return `${base}.${format === "text" ? "txt" : "jsonl"}`;
}

export function formatChatText(chat: Chat, messages: Message[], names: ChatExportNames = {}): string {
  const metadata = parseChatMetadata(chat.metadata);
  const branchName = readTrimmedString(metadata.branchName);
  const fallbackCharacterName = resolveDefaultCharacterName(chat, names);

  const headerLines = [
    `Chat: ${chat.name}`,
    `Mode: ${chat.mode}`,
    `Created: ${chat.createdAt}`,
    `Updated: ${chat.updatedAt}`,
  ];
  if (chat.groupId) headerLines.push(`Group: ${chat.groupId}`);
  if (branchName) headerLines.push(`Branch: ${branchName}`);

  const messageBlocks = messages.map((message) => {
    const extra = readExtraRecord(message.extra);
    const speaker = resolveMessageSpeakerName(message, extra, names, fallbackCharacterName);
    return `${speaker} [${message.createdAt}]\n${message.content}`;
  });

  if (messageBlocks.length === 0) {
    return `${headerLines.join("\n")}\n`;
  }
  return `${headerLines.join("\n")}\n\n${messageBlocks.join("\n\n")}\n`;
}

export function formatChatJsonl(chat: Chat, messages: Message[], names: ChatExportNames = {}): string {
  const metadata = parseChatMetadata(chat.metadata);
  const userName = resolveDefaultUserName(messages, names);
  const characterName = resolveDefaultCharacterName(chat, names);
  const authorNotes = typeof metadata.authorNotes === "string" ? metadata.authorNotes : "";
  const authorNotesDepth =
    typeof metadata.authorNotesDepth === "number" && Number.isFinite(metadata.authorNotesDepth)
      ? metadata.authorNotesDepth
      : 4;

  const chatMetadata: Record<string, unknown> = {
    ...(authorNotes.trim() ? { note_prompt: authorNotes, note_depth: authorNotesDepth } : {}),
    deKoi: {
      format: "de-koi-chat-transcript-jsonl",
      version: 2,
      mode: chat.mode,
    },
  };

  const headerRow = {
    user_name: userName,
    character_name: characterName,
    create_date: formatCreateDateUtc(chat.createdAt),
    chat_metadata: chatMetadata,
  };

  const rows: Record<string, unknown>[] = [headerRow];

  for (const message of messages) {
    const extra = readExtraRecord(message.extra);
    const isUser = message.role === "user";
    const hiddenFromAI = extra.hiddenFromAI === true || extra.hiddenFromAi === true;
    const isSystem = message.role === "system" || hiddenFromAI;
    const speaker = resolveMessageSpeakerName(message, extra, names, characterName);

    const rowExtra: Record<string, unknown> = {};
    const reasoning = extractReasoning(extra);
    if (reasoning) rowExtra.reasoning = reasoning;
    if (message.role === "narrator") rowExtra.type = "narrator";
    else if (message.role === "system") rowExtra.type = "comment";
    if (hiddenFromAI) rowExtra.hiddenFromAI = true;
    else if (message.role === "system") rowExtra.hiddenFromAI = false;

    const row: Record<string, unknown> = {
      name: speaker,
      is_user: isUser,
      is_system: isSystem,
      send_date: message.createdAt,
      mes: message.content,
      role: message.role,
      characterId: message.characterId ?? null,
    };

    if (Object.keys(rowExtra).length > 0) {
      row.extra = rowExtra;
    }

    const rawSwipes = (message as Message & { swipes?: unknown }).swipes;
    if (Array.isArray(rawSwipes) && rawSwipes.length > 1) {
      row.swipe_id = typeof message.activeSwipeIndex === "number" ? message.activeSwipeIndex : 0;
      row.swipes = rawSwipes.map((swipe) =>
        typeof swipe === "string" ? swipe : isRecord(swipe) && typeof swipe.content === "string" ? swipe.content : "",
      );
      row.swipe_info = rawSwipes.map((swipe) => {
        const swipeRecord = isRecord(swipe) ? swipe : {};
        const swipeExtra = readExtraRecord(swipeRecord.extra);
        const swipeReasoning = extractReasoning(swipeExtra);
        const sendDate = readTrimmedString(swipeRecord.createdAt) || message.createdAt;
        return {
          send_date: sendDate,
          ...(swipeReasoning ? { extra: { reasoning: swipeReasoning } } : {}),
        };
      });
    }

    rows.push(row);
  }

  return `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
}

export function buildChatTranscriptZipFiles(
  chats: readonly ChatTranscriptZipInput[],
  format: ChatTranscriptExportFormat,
): StoredZipFile[] {
  const manifest = {
    format: "marinara-chat-transcripts",
    version: 1,
    exportedAt: new Date().toISOString(),
    transcriptFormat: format,
    count: chats.length,
    chats: chats.map(({ chat, messages }) => ({
      id: chat.id,
      name: chat.name,
      mode: chat.mode,
      groupId: chat.groupId ?? null,
      createdAt: chat.createdAt,
      updatedAt: chat.updatedAt,
      filename: chatExportFilename(chat, format),
      messageCount: messages.length,
    })),
  };

  const files: StoredZipFile[] = [
    {
      name: "manifest.json",
      data: JSON.stringify(manifest, null, 2),
    },
  ];

  for (const item of chats) {
    files.push({
      name: chatExportFilename(item.chat, format),
      data:
        format === "text"
          ? formatChatText(item.chat, item.messages, item.names)
          : formatChatJsonl(item.chat, item.messages, item.names),
    });
  }

  return files;
}
