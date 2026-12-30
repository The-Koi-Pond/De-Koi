import type { LlmGateway } from "../capabilities/llm";
import { extractLeadingThinkingBlocks } from "../generation-core/llm/inline-thinking";
import type { DekiMessage } from "./deki-entry";

export const DEKI_CHAT_ID = "deki";

export type DekiCompactionState = {
  compactedSummary: string | null;
  compactedAt: string | null;
  compactedThroughMessageId: string | null;
};

export const EMPTY_DEKI_COMPACTION: DekiCompactionState = {
  compactedSummary: null,
  compactedAt: null,
  compactedThroughMessageId: null,
};

export type DekiCompactionConnection = {
  id?: string | null;
  provider?: string | null;
  model?: string | null;
  maxContext?: number | null;
};

export type DekiSession = {
  id: string;
  title: string;
  messages: DekiMessage[];
  compaction: DekiCompactionState;
  createdAt: string;
  updatedAt: string;
  messageCount?: number | null;
};

export type DekiSessionsState = {
  activeSessionId: string;
  sessions: DekiSession[];
};

const DEFAULT_MAX_CONTEXT = 128_000;
const COMPACTION_TAIL_MIN_MESSAGES = 16;
const COMPACTION_TAIL_MAX_MESSAGES = 48;
const COMPACTION_OVERHEAD_TOKENS = 512;
const COMPACTION_MESSAGE_OVERHEAD_TOKENS = 8;
const COMPACTION_MIN_INPUT_CHARS = 12_000;
const COMPACTION_MAX_INPUT_CHARS = 96_000;
const COMPACTION_OMISSION_MARKER = "\n\n[Transcript middle omitted during compaction input trimming.]\n\n";

export function dekiSessionMessageCount(session: Pick<DekiSession, "messages" | "messageCount">): number | null {
  if (session.messages.length > 0 || session.messageCount === undefined) {
    return session.messages.length;
  }
  return session.messageCount;
}

export function isDekiResetCommand(value: string): boolean {
  return value.trim().toLowerCase() === "/reset";
}

export function createDekiSession(options: {
  id: string;
  title?: string | null;
  messages?: DekiMessage[];
  compaction?: DekiCompactionState;
  now?: string;
}): DekiSession {
  const messages = options.messages ?? [];
  const now = options.now ?? new Date().toISOString();
  const trimmedTitle = typeof options.title === "string" ? options.title.trim() : "";
  return {
    id: options.id,
    title: trimmedTitle || "New Deki Chat",
    messages,
    compaction: options.compaction ?? { ...EMPTY_DEKI_COMPACTION },
    createdAt: now,
    updatedAt: messages.at(-1)?.createdAt ?? now,
  };
}

export function getActiveDekiSession(state: DekiSessionsState): DekiSession {
  return state.sessions.find((session) => session.id === state.activeSessionId) ?? state.sessions[0]!;
}

export function dekiContextMessages(messages: DekiMessage[], compaction: DekiCompactionState): DekiMessage[] {
  const throughId = compaction.compactedThroughMessageId;
  if (!throughId) return messages;
  const index = messages.findIndex((message) => message.id === throughId);
  if (index < 0) return messages;
  return messages.slice(index + 1);
}

function estimateTextTokens(text: string | null | undefined): number {
  const trimmed = text?.trim() ?? "";
  return trimmed ? Math.ceil(trimmed.length / 4) : 0;
}

function estimateMessageTokens(message: DekiMessage): number {
  return estimateTextTokens(message.content) + COMPACTION_MESSAGE_OVERHEAD_TOKENS;
}

function resolveMaxContext(connection: DekiCompactionConnection): number {
  const raw = connection.maxContext;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return Math.floor(raw);
  }
  return DEFAULT_MAX_CONTEXT;
}

function trimCompactionTranscript(transcript: string, maxChars: number): string {
  if (transcript.length <= maxChars) return transcript;
  const headChars = Math.floor(maxChars * 0.35);
  const tailChars = Math.floor(maxChars * 0.6);
  return `${transcript.slice(0, headChars).trimEnd()}${COMPACTION_OMISSION_MARKER}${transcript.slice(transcript.length - tailChars).trimStart()}`;
}

function stripOuterMarkdownFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```[^\n]*\n([\s\S]*?)\n```$/);
  return match ? match[1]!.trim() : trimmed;
}

export async function compactDekiHistory({
  messages,
  compaction,
  connection,
  llm,
}: {
  messages: DekiMessage[];
  compaction: DekiCompactionState;
  connection: DekiCompactionConnection;
  llm: LlmGateway;
}): Promise<{ compacted: boolean; compaction: DekiCompactionState }> {
  const maxContext = resolveMaxContext(connection);
  const throughId = compaction.compactedThroughMessageId;
  const foundIndex = throughId ? messages.findIndex((message) => message.id === throughId) : -1;
  const compactedCount = foundIndex >= 0 ? foundIndex + 1 : 0;
  const uncompacted = messages.slice(compactedCount);

  if (uncompacted.length <= COMPACTION_TAIL_MIN_MESSAGES + 2) {
    return { compacted: false, compaction };
  }

  let estimatedTokens = COMPACTION_OVERHEAD_TOKENS + estimateTextTokens(compaction.compactedSummary);
  for (const message of uncompacted) {
    estimatedTokens += estimateMessageTokens(message);
  }

  if (estimatedTokens < Math.floor(maxContext * 0.8)) {
    return { compacted: false, compaction };
  }

  const tailTokenBudget = Math.max(1024, Math.floor(maxContext * 0.25));
  let tailCount = 0;
  let tailTokens = 0;
  for (let index = uncompacted.length - 1; index >= 0; index -= 1) {
    const tokens = estimateMessageTokens(uncompacted[index]!);
    if (tailCount >= COMPACTION_TAIL_MIN_MESSAGES) {
      if (tailCount >= COMPACTION_TAIL_MAX_MESSAGES) break;
      if (tailTokens + tokens > tailTokenBudget) break;
    }
    tailCount += 1;
    tailTokens += tokens;
  }

  const splitIndex = uncompacted.length - tailCount;
  if (splitIndex <= 0) {
    return { compacted: false, compaction };
  }

  const toCompact = uncompacted.slice(0, splitIndex);
  const rawTranscript = toCompact
    .map((message) => `${message.role === "assistant" ? "Deki-senpai" : "User"}: ${message.content.trim()}`)
    .join("\n\n");

  const maxInputChars = Math.max(
    COMPACTION_MIN_INPUT_CHARS,
    Math.min(COMPACTION_MAX_INPUT_CHARS, Math.floor(maxContext * 2.4)),
  );
  const transcript = trimCompactionTranscript(rawTranscript, maxInputChars);

  const userParts: string[] = [];
  if (compaction.compactedSummary?.trim()) {
    userParts.push(`Prior compacted summary:\n${compaction.compactedSummary.trim()}`);
  }
  userParts.push(`Conversation turns to compact:\n${transcript}`);

  const rawSummary = await llm.complete({
    connectionId: connection.id ?? null,
    provider: connection.provider ?? null,
    model: connection.model ?? null,
    messages: [
      {
        role: "system",
        content:
          "Compact the earlier Deki-senpai conversation into concise, accurate notes. Preserve key facts, user preferences, decisions, library items discussed, and open tasks. Return plain markdown notes only.",
      },
      {
        role: "user",
        content: userParts.join("\n\n"),
      },
    ],
    parameters: {
      temperature: 0.2,
      maxTokens: 2048,
    },
  });

  const { cleanText } = extractLeadingThinkingBlocks(rawSummary);
  const compactedSummary = stripOuterMarkdownFence(cleanText);
  if (!compactedSummary) {
    return { compacted: false, compaction };
  }

  const lastCompacted = toCompact.at(-1)!;
  return {
    compacted: true,
    compaction: {
      compactedSummary,
      compactedAt: new Date().toISOString(),
      compactedThroughMessageId: lastCompacted.id,
    },
  };
}
