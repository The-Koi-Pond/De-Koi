import type { ChatSummaryEntry, ChatSummaryPromptTemplate } from "../../../../../../engine/contracts/types/chat";
import type { SummaryPopoverSourceMode } from "../../../../../../shared/stores/ui.store";

export const MIN_SUMMARY_MESSAGES = 5;
export const MAX_SUMMARY_MESSAGES = 200;
export const SUMMARY_TOKEN_WARNING_THRESHOLD = 1800;

export const EMPTY_CHAT_METADATA: Record<string, unknown> = {};

export function clampSummaryContextSize(value: number): number {
  if (!Number.isFinite(value)) return MIN_SUMMARY_MESSAGES;
  return Math.max(MIN_SUMMARY_MESSAGES, Math.min(MAX_SUMMARY_MESSAGES, Math.round(value)));
}

export function clampRangeBoundary(value: number, totalMessageCount: number): number {
  const max = Math.max(1, totalMessageCount);
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.min(max, Math.round(value)));
}

export function normalizeRangeBounds(
  start: number,
  end: number,
  totalMessageCount: number,
): { start: number; end: number; count: number } {
  const clampedStart = clampRangeBoundary(start, totalMessageCount);
  const clampedEnd = clampRangeBoundary(end, totalMessageCount);
  const low = Math.min(clampedStart, clampedEnd);
  const high = Math.max(clampedStart, clampedEnd);
  return {
    start: low,
    end: high,
    count: totalMessageCount > 0 ? high - low + 1 : 0,
  };
}

export function formatTokenCount(tokens: number): string {
  const safeTokens = Number.isFinite(tokens) && tokens > 0 ? Math.round(tokens) : 0;
  if (safeTokens >= 1000) {
    const formatted = (safeTokens / 1000).toFixed(1).replace(/\.0$/, "");
    return `${formatted}k`;
  }
  return String(safeTokens);
}

export function summaryEntryMetaLine(entry: ChatSummaryEntry): string {
  let sourceLabel = "";
  if (entry.sourceMode === "all") {
    sourceLabel = entry.messageCount
      ? `Full chat (${entry.messageCount} ${entry.messageCount === 1 ? "message" : "messages"})`
      : "Full chat";
  } else if (entry.sourceMode === "range" && entry.rangeStartIndex && entry.rangeEndIndex) {
    sourceLabel = `Messages ${entry.rangeStartIndex}-${entry.rangeEndIndex}`;
  } else if (entry.sourceMode === "agent") {
    sourceLabel = "Agent";
  } else if (entry.messageCount) {
    sourceLabel = `${entry.messageCount} ${entry.messageCount === 1 ? "message" : "messages"}`;
  }

  const tokenLabel = `~${formatTokenCount(entry.tokenEstimate)} tokens`;
  return sourceLabel ? `${sourceLabel} | ${tokenLabel}` : tokenLabel;
}

export function readSummaryPromptTemplates(raw: unknown): ChatSummaryPromptTemplate[] {
  if (!Array.isArray(raw)) return [];
  const valid: ChatSummaryPromptTemplate[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    const name = typeof record.name === "string" ? record.name.trim() : "";
    const prompt = typeof record.prompt === "string" ? record.prompt.trim() : "";
    if (!id || !name || !prompt) continue;
    valid.push({ id, name, prompt });
  }
  return valid;
}

export function formatSourceSummaryLine(params: {
  sourceMode: SummaryPopoverSourceMode;
  totalMessageCount: number;
  contextSize: number;
  rangeStart: number;
  rangeEnd: number;
}): string {
  const { sourceMode, totalMessageCount, contextSize, rangeStart, rangeEnd } = params;
  if (totalMessageCount <= 0) return "No messages yet";

  if (sourceMode === "all") {
    return `Full chat: ${totalMessageCount} ${totalMessageCount === 1 ? "message" : "messages"}`;
  }

  if (sourceMode === "range") {
    const range = normalizeRangeBounds(rangeStart, rangeEnd, totalMessageCount);
    return `Messages ${range.start}-${range.end} of ${totalMessageCount}`;
  }

  const count = Math.min(clampSummaryContextSize(contextSize), totalMessageCount);
  return `Last ${count} of ${totalMessageCount} messages`;
}
