import type {
  ChatSummaryEntry,
  ChatSummaryEntryKind,
  ChatSummaryEntryOrigin,
  ChatSummaryEntrySource,
} from "../../contracts/types/chat";
import { createId as createCoreId } from "../../core/ids";
import { parseGameJsonish } from "../parsing-jsonish";
import { isRecord } from "../value-readers";

const MAX_COMPILED_SUMMARY_BYTES = 64 * 1024;
const VALID_ORIGINS = new Set<ChatSummaryEntryOrigin>(["manual", "automated", "legacy"]);
const VALID_SOURCES = new Set<ChatSummaryEntrySource>(["all", "last", "range", "agent"]);
const textEncoder = new TextEncoder();

export interface ChatSummaryEntryInput {
  id?: string;
  kind?: ChatSummaryEntryKind;
  origin?: ChatSummaryEntryOrigin;
  title?: string;
  content: string;
  enabled?: boolean;
  sourceMode?: ChatSummaryEntrySource;
  messageCount?: number;
  rangeStartIndex?: number;
  rangeEndIndex?: number;
  messageIds?: string[];
  promptTemplateId?: string | null;
  tokenEstimate?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface ChatSummaryEntryNormalizeOptions {
  now?: string;
  createId?: () => string;
}

function readTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readPositiveInteger(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }
  return undefined;
}

function readStringIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const ids = value.map((item) => readTrimmedString(item)).filter(Boolean);
  return ids.length > 0 ? ids : undefined;
}

function unwrapSummaryJsonContent(raw: string): string {
  let current = raw.trim();
  for (let depth = 0; depth < 3; depth += 1) {
    if (!current) return "";
    const looksJsonish =
      current.startsWith("{") || current.startsWith("```") || (current.startsWith('"') && current.endsWith('"'));
    if (!looksJsonish) break;
    try {
      const parsed = parseGameJsonish(current);
      if (isRecord(parsed) && typeof parsed.summary === "string") {
        const extracted = parsed.summary.trim();
        if (extracted && extracted !== current) {
          current = extracted;
          continue;
        }
      }
      if (typeof parsed === "string") {
        const extracted = parsed.trim();
        if (extracted && extracted !== current) {
          current = extracted;
          continue;
        }
      }
    } catch {
      break;
    }
    break;
  }
  return current;
}

function defaultSummaryTitle(entry: {
  origin: ChatSummaryEntryOrigin;
  sourceMode: ChatSummaryEntrySource;
  messageCount?: number;
  rangeStartIndex?: number;
  rangeEndIndex?: number;
}): string {
  if (entry.origin === "legacy") return "Legacy summary";
  if (entry.sourceMode === "range" && entry.rangeStartIndex !== undefined && entry.rangeEndIndex !== undefined) {
    return `Messages ${entry.rangeStartIndex}-${entry.rangeEndIndex}`;
  }
  if (entry.sourceMode === "all" && entry.messageCount !== undefined) {
    return `Summary of ${entry.messageCount} ${entry.messageCount === 1 ? "message" : "messages"}`;
  }
  if (entry.sourceMode === "last" && entry.messageCount !== undefined) {
    return `Last ${entry.messageCount} ${entry.messageCount === 1 ? "message" : "messages"}`;
  }
  if (entry.sourceMode === "agent" || entry.origin === "automated") {
    return "Automated summary";
  }
  return "Manual summary";
}

function trimFromStartToUtf8ByteLimit(text: string, maxBytes: number): string {
  if (textEncoder.encode(text).byteLength <= maxBytes) {
    return text;
  }

  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const slice = text.slice(mid);
    if (textEncoder.encode(slice).byteLength <= maxBytes) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }

  let start = low;
  if (start < text.length) {
    const code = text.charCodeAt(start);
    if (code >= 0xdc00 && code <= 0xdfff) {
      start += 1;
    }
  }

  return text.slice(start).trimStart();
}

export function estimateChatSummaryTokens(text: string): number {
  const trimmed = text.trim();
  return trimmed ? Math.ceil(trimmed.length / 4) : 0;
}

export function compileChatSummaryEntries(entries: readonly ChatSummaryEntry[]): string | null {
  const parts = entries
    .filter((entry) => entry.enabled && entry.content.trim().length > 0)
    .map((entry) => entry.content.trim());
  if (parts.length === 0) return null;
  const joined = parts.join("\n\n");
  const trimmed = trimFromStartToUtf8ByteLimit(joined, MAX_COMPILED_SUMMARY_BYTES);
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeEntryRecord(
  raw: unknown,
  defaultOrigin: ChatSummaryEntryOrigin,
  now: string,
  generateId: () => string,
): ChatSummaryEntry | null {
  if (!isRecord(raw)) return null;
  const content = unwrapSummaryJsonContent(readTrimmedString(raw.content));
  if (!content) return null;

  const rawOrigin = readTrimmedString(raw.origin) as ChatSummaryEntryOrigin;
  const origin: ChatSummaryEntryOrigin = VALID_ORIGINS.has(rawOrigin) ? rawOrigin : defaultOrigin;

  const rawSourceMode = readTrimmedString(raw.sourceMode) as ChatSummaryEntrySource;
  const sourceMode: ChatSummaryEntrySource = VALID_SOURCES.has(rawSourceMode)
    ? rawSourceMode
    : origin === "automated"
      ? "agent"
      : "last";

  const messageCount = readPositiveInteger(raw.messageCount);
  const rangeStartIndex = readPositiveInteger(raw.rangeStartIndex);
  const rangeEndIndex = readPositiveInteger(raw.rangeEndIndex);
  const messageIds = readStringIds(raw.messageIds);
  const promptTemplateId =
    raw.promptTemplateId === null
      ? null
      : typeof raw.promptTemplateId === "string" && raw.promptTemplateId.trim()
        ? raw.promptTemplateId.trim()
        : undefined;

  const title =
    readTrimmedString(raw.title) ||
    defaultSummaryTitle({ origin, sourceMode, messageCount, rangeStartIndex, rangeEndIndex });

  const createdAt = readTrimmedString(raw.createdAt) || now;
  const updatedAt = readTrimmedString(raw.updatedAt) || createdAt;
  const id = readTrimmedString(raw.id) || generateId();

  const tokenEstimate =
    typeof raw.tokenEstimate === "number" && Number.isFinite(raw.tokenEstimate) && raw.tokenEstimate >= 0
      ? Math.round(raw.tokenEstimate)
      : estimateChatSummaryTokens(content);

  return {
    id,
    kind: "rolling",
    origin,
    title,
    content,
    enabled: raw.enabled !== false,
    sourceMode,
    ...(messageCount !== undefined ? { messageCount } : {}),
    ...(rangeStartIndex !== undefined ? { rangeStartIndex } : {}),
    ...(rangeEndIndex !== undefined ? { rangeEndIndex } : {}),
    ...(messageIds !== undefined ? { messageIds } : {}),
    ...(promptTemplateId !== undefined ? { promptTemplateId } : {}),
    tokenEstimate,
    createdAt,
    updatedAt,
  };
}

function sortAndDeduplicateEntries(entries: ChatSummaryEntry[]): ChatSummaryEntry[] {
  const indexed = entries.map((entry, originalIndex) => ({ entry, originalIndex }));
  indexed.sort((a, b) => {
    const aLegacy = a.entry.origin === "legacy" ? 0 : 1;
    const bLegacy = b.entry.origin === "legacy" ? 0 : 1;
    if (aLegacy !== bLegacy) return aLegacy - bLegacy;

    const aRange = a.entry.rangeStartIndex;
    const bRange = b.entry.rangeStartIndex;
    if (aRange !== undefined && bRange !== undefined && aRange !== bRange) {
      return aRange - bRange;
    }

    if (a.entry.createdAt !== b.entry.createdAt) {
      return a.entry.createdAt.localeCompare(b.entry.createdAt);
    }

    return a.originalIndex - b.originalIndex;
  });

  const seenIds = new Set<string>();
  return indexed.map(({ entry }) => {
    let id = entry.id;
    if (seenIds.has(id)) {
      let suffix = 2;
      while (seenIds.has(`${id}-${suffix}`)) {
        suffix += 1;
      }
      id = `${id}-${suffix}`;
    }
    seenIds.add(id);
    return id === entry.id ? entry : { ...entry, id };
  });
}

export function normalizeChatSummaryMetadata(
  metadata: Record<string, unknown> | null | undefined,
  options?: ChatSummaryEntryNormalizeOptions,
): { entries: ChatSummaryEntry[]; summary: string | null } {
  const record = isRecord(metadata) ? metadata : {};
  const now = options?.now ?? new Date().toISOString();
  const generateId = options?.createId ?? (() => createCoreId("summary"));

  const rawEntries = Array.isArray(record.summaryEntries) ? record.summaryEntries : [];
  const entries: ChatSummaryEntry[] = [];
  for (const rawEntry of rawEntries) {
    const normalized = normalizeEntryRecord(rawEntry, "legacy", now, generateId);
    if (normalized) {
      entries.push(normalized);
    }
  }

  const legacyContent = unwrapSummaryJsonContent(readTrimmedString(record.summary));
  if (entries.length === 0 && legacyContent) {
    entries.push({
      id: "legacy-summary",
      kind: "rolling",
      origin: "legacy",
      title: "Legacy summary",
      content: legacyContent,
      enabled: true,
      sourceMode: "last",
      tokenEstimate: estimateChatSummaryTokens(legacyContent),
      createdAt: now,
      updatedAt: now,
    });
  }

  const sorted = sortAndDeduplicateEntries(entries);
  return {
    entries: sorted,
    summary: compileChatSummaryEntries(sorted),
  };
}

export function appendChatSummaryEntryToMetadata(
  metadata: Record<string, unknown> | null | undefined,
  input: ChatSummaryEntryInput,
  options?: ChatSummaryEntryNormalizeOptions,
): { entry: ChatSummaryEntry; entries: ChatSummaryEntry[]; summary: string | null } {
  const now = options?.now ?? new Date().toISOString();
  const generateId = options?.createId ?? (() => createCoreId("summary"));

  const existing = normalizeChatSummaryMetadata(metadata, { now, createId: generateId });
  const created = normalizeEntryRecord(input, "manual", now, generateId);
  if (!created) {
    const fallbackEntry: ChatSummaryEntry = {
      id: readTrimmedString(input.id) || generateId(),
      kind: "rolling",
      origin: input.origin && VALID_ORIGINS.has(input.origin) ? input.origin : "manual",
      title: readTrimmedString(input.title) || "Manual summary",
      content: "",
      enabled: input.enabled !== false,
      sourceMode: input.sourceMode && VALID_SOURCES.has(input.sourceMode) ? input.sourceMode : "last",
      tokenEstimate: 0,
      createdAt: readTrimmedString(input.createdAt) || now,
      updatedAt: readTrimmedString(input.updatedAt) || now,
    };
    return { entry: fallbackEntry, entries: existing.entries, summary: existing.summary };
  }

  const merged = sortAndDeduplicateEntries([...existing.entries, created]);
  const storedEntry = merged.find((candidate) => candidate.id === created.id) ?? merged[merged.length - 1] ?? created;

  return {
    entry: storedEntry,
    entries: merged,
    summary: compileChatSummaryEntries(merged),
  };
}
