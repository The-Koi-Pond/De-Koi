import type { Message } from "../../../../engine/contracts/types/chat";
import { isRecord } from "../../../../engine/shared/value-readers";

export type ChatSummarySourceMode = "all" | "last" | "range";

export interface ChatSummarySourceSelectionInput {
  limit: number;
  sourceMode?: ChatSummarySourceMode;
  rangeStartIndex?: number;
  rangeEndIndex?: number;
}

export interface ChatSummarySourceSelection {
  sourceMode: ChatSummarySourceMode;
  messages: Message[];
  rangeStartIndex?: number;
  rangeEndIndex?: number;
}

const MAX_SUMMARY_RANGE_MESSAGES = 200;

function readExtra(extra: unknown): Record<string, unknown> {
  if (isRecord(extra)) return extra;
  if (typeof extra !== "string") return {};
  try {
    const parsed = JSON.parse(extra) as unknown;
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function selectChatSummarySourceMessages(
  messages: readonly Message[],
  input: ChatSummarySourceSelectionInput,
): ChatSummarySourceSelection {
  const orderedMessages = messages
    .map((message, index) => ({ message, index }))
    .sort((left, right) => {
      const createdDiff = (left.message.createdAt ?? "").localeCompare(right.message.createdAt ?? "");
      if (createdDiff !== 0) return createdDiff;
      const idDiff = (left.message.id ?? "").localeCompare(right.message.id ?? "");
      if (idDiff !== 0) return idDiff;
      return left.index - right.index;
    })
    .map(({ message }) => message);

  const sourceMode: ChatSummarySourceMode =
    input.sourceMode ??
    (Number.isInteger(input.rangeStartIndex) && Number.isInteger(input.rangeEndIndex) ? "range" : "last");

  let windowMessages: Message[];
  let rangeStartIndex: number | undefined;
  let rangeEndIndex: number | undefined;

  if (sourceMode === "all") {
    windowMessages = orderedMessages;
  } else if (sourceMode === "range") {
    if (
      typeof input.rangeStartIndex !== "number" ||
      !Number.isInteger(input.rangeStartIndex) ||
      typeof input.rangeEndIndex !== "number" ||
      !Number.isInteger(input.rangeEndIndex)
    ) {
      throw new Error("Summary range is outside this chat's message history.");
    }
    const low = Math.max(1, Math.min(input.rangeStartIndex, input.rangeEndIndex));
    const high = Math.max(input.rangeStartIndex, input.rangeEndIndex);
    if (high < 1 || low > orderedMessages.length || high > orderedMessages.length) {
      throw new Error("Summary range is outside this chat's message history.");
    }
    if (high - low + 1 > MAX_SUMMARY_RANGE_MESSAGES) {
      throw new Error("Summary ranges cannot include more than 200 messages.");
    }
    rangeStartIndex = low;
    rangeEndIndex = high;
    windowMessages = orderedMessages.slice(low - 1, high);
  } else {
    const count = Number.isFinite(input.limit) ? Math.max(1, Math.floor(input.limit)) : 50;
    windowMessages = orderedMessages.slice(-count);
  }

  const filteredMessages = windowMessages.filter((message) => {
    const extra = readExtra(message.extra);
    if (extra.hiddenFromAI === true || extra.hiddenFromAi === true) return false;
    return typeof message.content === "string" && message.content.trim().length > 0;
  });

  return {
    sourceMode,
    messages: filteredMessages,
    ...(sourceMode === "range" ? { rangeStartIndex, rangeEndIndex } : {}),
  };
}
