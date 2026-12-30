import type { LlmGateway, LlmRequest } from "../../../../capabilities/llm";
import type { StorageGateway } from "../../../../capabilities/storage";
import type { DaySummaryEntry, WeekSummaryEntry } from "../../../../contracts/types/chat";
import { extractLeadingThinkingBlocks } from "../../../../generation-core/llm/inline-thinking";
import { resolveGenerationConnection } from "../../../../generation/context";
import {
  chatConnectionRule,
  noteHelperRun,
  resolveHelperRoute,
  type HelperRunRule,
} from "../../../../generation/helper-runs";
import {
  boolish,
  isRecord,
  parseRecord,
  readNumber,
  readString,
  stringArray,
  type JsonRecord,
} from "../../../../generation/runtime-records";
import { formatZonedDate, normalizeUserTimeZone } from "../../../../shared/time/timezone";
import { stripConversationPromptTimestamps } from "./transcript-sanitize.js";

export interface ConversationSummaryBackfillResult {
  generatedDays: string[];
  consolidatedWeeks: string[];
  generatedDaySummaries: Record<string, DaySummaryEntry>;
  consolidatedWeekSummaries: Record<string, WeekSummaryEntry>;
  failedDays: Array<{ date: string; error: string }>;
  failedWeeks: Array<{ weekKey: string; error: string }>;
  missingDayCount: number;
  processedDayCount: number;
  remainingMissingDayCount: number;
}

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;
const MAX_CHUNK_CHARS = 32_000;
const MAX_CHUNKS_PER_DAY = 12;
const SUMMARY_TIMEOUT_MS = 300_000;
const DATE_KEY_RE = /^(\d{2})\.(\d{2})\.(\d{4})$/;

const DAY_SUMMARY_SYSTEM_PROMPT = [
  "You summarize one day of a conversation chat for long-term continuity.",
  "Return strict JSON with the shape:",
  '{"summary": "Concise paragraph capturing what happened, tone, and emotional beats.", "keyDetails": ["Specific fact, plan, promise, or detail worth remembering."]}',
  "Do not include markdown fences or commentary outside the JSON object.",
].join("\n");

const PART_SUMMARY_SYSTEM_PROMPT = [
  "You summarize one portion of a long conversation day so multiple parts can be combined later.",
  "Return strict JSON with the shape:",
  '{"summary": "Concise summary of this portion.", "keyDetails": ["Specific fact, plan, promise, or detail worth remembering."]}',
  "Do not include markdown fences or commentary outside the JSON object.",
].join("\n");

const WEEK_SUMMARY_SYSTEM_PROMPT = [
  "You consolidate daily conversation summaries from one week into a single weekly summary.",
  "Preserve important arcs, relationship developments, plans, and concrete facts while removing redundancy.",
  "Return strict JSON with the shape:",
  '{"summary": "Cohesive overview of the week.", "keyDetails": ["Durable facts, promises, or milestones from the week."]}',
  "Do not include markdown fences or commentary outside the JSON object.",
].join("\n");

function createAbortError(): Error {
  return Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
}

function isAbortError(error: unknown): boolean {
  if (error instanceof Error) return error.name === "AbortError";
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw createAbortError();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "Unknown error");
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const num = readNumber(value, fallback);
  return Math.max(min, Math.min(max, Math.floor(num)));
}

function parseDateKeyUtc(dateKey: string): Date | null {
  const match = DATE_KEY_RE.exec(dateKey.trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return date;
}

function formatUtcDateKey(date: Date): string {
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const year = date.getUTCFullYear();
  return `${day}.${month}.${year}`;
}

function toLogicalDateKey(date: Date, rolloverHour: number, timeZone?: string): string {
  const shifted = new Date(date.getTime() - rolloverHour * MS_PER_HOUR);
  const isoDate = formatZonedDate(shifted, timeZone);
  const [year, month, day] = isoDate.split("-");
  return `${day}.${month}.${year}`;
}

function mondayTimestampForDateKey(dateKey: string): number | null {
  const parsed = parseDateKeyUtc(dateKey);
  if (!parsed) return null;
  const offsetToMonday = (parsed.getUTCDay() + 6) % 7;
  return parsed.getTime() - offsetToMonday * MS_PER_DAY;
}

function compareDateKeysAsc(a: string, b: string): number {
  const parsedA = parseDateKeyUtc(a);
  const parsedB = parseDateKeyUtc(b);
  if (parsedA && parsedB) return parsedA.getTime() - parsedB.getTime();
  if (parsedA) return -1;
  if (parsedB) return 1;
  return a.localeCompare(b);
}

function cloneSummaryMap<T extends DaySummaryEntry | WeekSummaryEntry>(raw: unknown): Record<string, T> {
  const record = parseRecord(raw);
  const cloned: Record<string, T> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!isRecord(value)) continue;
    const summary = typeof value.summary === "string" ? value.summary.trim() : "";
    const keyDetails = Array.isArray(value.keyDetails)
      ? value.keyDetails
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .map((item) => item.trim())
      : [];
    if (summary || keyDetails.length > 0) {
      cloned[key] = { summary, keyDetails } as T;
    }
  }
  return cloned;
}

function chunkTranscriptLines(lines: string[]): string[] {
  const chunks: string[] = [];
  let current = "";

  for (const line of lines) {
    const normalized = line.length > MAX_CHUNK_CHARS ? line.slice(0, MAX_CHUNK_CHARS) : line;
    if (!current) {
      current = normalized;
      continue;
    }
    if (current.length + 1 + normalized.length <= MAX_CHUNK_CHARS) {
      current = `${current}\n${normalized}`;
    } else {
      chunks.push(current);
      if (chunks.length >= MAX_CHUNKS_PER_DAY) return chunks;
      current = normalized;
    }
  }

  if (current && chunks.length < MAX_CHUNKS_PER_DAY) {
    chunks.push(current);
  }

  return chunks;
}

function tryParseSummaryJson(text: string): { summary: string; keyDetails: string[] } | null {
  const candidates: string[] = [text];
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(text.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (!isRecord(parsed)) continue;
      const summary = typeof parsed.summary === "string" ? parsed.summary.trim() : "";
      const keyDetails = Array.isArray(parsed.keyDetails)
        ? parsed.keyDetails
            .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
            .map((item) => item.trim())
        : [];
      if (summary || keyDetails.length > 0) {
        return { summary, keyDetails };
      }
    } catch {
      // Try next JSON extraction candidate.
    }
  }

  return null;
}

function parseSummaryEntry(raw: string): DaySummaryEntry {
  const clean = extractLeadingThinkingBlocks(raw).cleanText.trim();
  if (!clean) throw new Error("Empty summary response");
  const parsed = tryParseSummaryJson(clean);
  if (parsed) {
    return {
      summary: parsed.summary || clean,
      keyDetails: parsed.keyDetails,
    };
  }
  return { summary: clean, keyDetails: [] };
}

async function completeWithTimeout(
  llm: LlmGateway,
  request: LlmRequest,
  signal?: AbortSignal,
  timeoutMs = SUMMARY_TIMEOUT_MS,
): Promise<string> {
  throwIfAborted(signal);
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("Summary timeout"));
    }, timeoutMs);

    signal?.addEventListener("abort", onAbort, { once: true });

    llm.complete(request, signal).then(
      (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve(result);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

async function loadCharacterNames(storage: StorageGateway, chat: JsonRecord): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const characterIds = stringArray(chat.characterIds);
  for (const id of characterIds) {
    const row = await storage.get<JsonRecord>("characters", id).catch(() => null);
    if (!isRecord(row)) continue;
    const data = parseRecord(row.data);
    const name = readString(row.name).trim() || readString(data.name).trim();
    if (name) names.set(id, name);
  }
  return names;
}

function messageAuthor(message: JsonRecord, characterNames: Map<string, string>): string {
  const explicit =
    readString(message.characterName).trim() ||
    readString(message.displayName).trim() ||
    readString(message.name).trim();
  if (explicit) return explicit;
  const characterId = readString(message.characterId).trim();
  if (characterId && characterNames.has(characterId)) return characterNames.get(characterId)!;
  const role = readString(message.role).trim().toLowerCase();
  if (role === "user") return "User";
  if (role === "assistant") return "Assistant";
  return role || "Message";
}

function formatDaySummaryBlock(date: string, entry: DaySummaryEntry): string {
  const lines = [`[${date}]`];
  if (entry.summary) lines.push(entry.summary);
  if (entry.keyDetails.length > 0) {
    lines.push("Key details:");
    for (const detail of entry.keyDetails) {
      lines.push(`- ${detail}`);
    }
  }
  return lines.join("\n");
}

function emptyBackfillResult(): ConversationSummaryBackfillResult {
  return {
    generatedDays: [],
    consolidatedWeeks: [],
    generatedDaySummaries: {},
    consolidatedWeekSummaries: {},
    failedDays: [],
    failedWeeks: [],
    missingDayCount: 0,
    processedDayCount: 0,
    remainingMissingDayCount: 0,
  };
}

async function summarizeDayTranscript(
  llm: LlmGateway,
  connectionId: string,
  date: string,
  lines: string[],
  signal?: AbortSignal,
): Promise<DaySummaryEntry> {
  const chunks = chunkTranscriptLines(lines);
  if (chunks.length <= 1) {
    const raw = await completeWithTimeout(
      llm,
      {
        connectionId,
        messages: [
          { role: "system", content: DAY_SUMMARY_SYSTEM_PROMPT },
          { role: "user", content: `Summarize the conversation from ${date}:\n\n${chunks[0] ?? ""}` },
        ],
        parameters: { temperature: 0.3, maxTokens: 4096 },
      },
      signal,
    );
    return parseSummaryEntry(raw);
  }

  const partSummaries: DaySummaryEntry[] = [];
  for (let index = 0; index < chunks.length; index += 1) {
    throwIfAborted(signal);
    const partRaw = await completeWithTimeout(
      llm,
      {
        connectionId,
        messages: [
          { role: "system", content: PART_SUMMARY_SYSTEM_PROMPT },
          {
            role: "user",
            content: `Summarize part ${index + 1} of ${chunks.length} from ${date}:\n\n${chunks[index]}`,
          },
        ],
        parameters: { temperature: 0.3, maxTokens: 2048 },
      },
      signal,
    );
    partSummaries.push(parseSummaryEntry(partRaw));
  }

  throwIfAborted(signal);
  const combinedInput = partSummaries
    .map((part, index) => {
      const details =
        part.keyDetails.length > 0 ? `\nKey details:\n${part.keyDetails.map((d) => `- ${d}`).join("\n")}` : "";
      return `[Part ${index + 1}]\n${part.summary}${details}`;
    })
    .join("\n\n");

  const finalRaw = await completeWithTimeout(
    llm,
    {
      connectionId,
      messages: [
        { role: "system", content: DAY_SUMMARY_SYSTEM_PROMPT },
        {
          role: "user",
          content: `Combine these partial summaries into one cohesive summary for ${date}:\n\n${combinedInput}`,
        },
      ],
      parameters: { temperature: 0.3, maxTokens: 4096 },
    },
    signal,
  );
  return parseSummaryEntry(finalRaw);
}

export async function backfillConversationSummaries(
  capabilities: { storage: StorageGateway; llm: LlmGateway },
  input: {
    chatId: string;
    maxMissingDays?: number;
    connectionId?: string | null;
    timeZone?: string | null;
    signal?: AbortSignal;
  },
): Promise<ConversationSummaryBackfillResult> {
  const { storage, llm } = capabilities;
  const { chatId, signal } = input;
  throwIfAborted(signal);

  const chat = await storage.get<JsonRecord>("chats", chatId);
  if (!chat) throw new Error("Chat not found");
  throwIfAborted(signal);

  const chatMode = readString(chat.mode || chat.chatMode).trim();
  if (chatMode !== "conversation") {
    return emptyBackfillResult();
  }

  const metadata = parseRecord(chat.metadata);
  const maxMissingDays = clampInt(input.maxMissingDays, 14, 1, 60);
  const rolloverHour = clampInt(metadata.dayRolloverHour, 4, 0, 11);
  const timeZone = normalizeUserTimeZone(metadata.promptTimeZone) ?? normalizeUserTimeZone(input.timeZone);

  const rawMessages = await storage.listChatMessages<JsonRecord>(chatId);
  throwIfAborted(signal);
  const allMessages = Array.isArray(rawMessages) ? rawMessages.filter(isRecord) : [];

  let startIndex = 0;
  for (let i = allMessages.length - 1; i >= 0; i -= 1) {
    if (boolish(parseRecord(allMessages[i]?.extra).isConversationStart, false)) {
      startIndex = i;
      break;
    }
  }
  const scopedMessages = allMessages.slice(startIndex);

  const dayBuckets = new Map<string, Array<{ message: JsonRecord; sanitized: string }>>();
  for (const message of scopedMessages) {
    const createdAtRaw = readString(message.createdAt).trim();
    if (!createdAtRaw) continue;
    const timestamp = Date.parse(createdAtRaw);
    if (Number.isNaN(timestamp)) continue;
    const sanitized = stripConversationPromptTimestamps(readString(message.content));
    if (!sanitized) continue;
    const dateKey = toLogicalDateKey(new Date(timestamp), rolloverHour, timeZone);
    const existing = dayBuckets.get(dateKey);
    if (existing) existing.push({ message, sanitized });
    else dayBuckets.set(dateKey, [{ message, sanitized }]);
  }

  const todayDateKey = toLogicalDateKey(new Date(), rolloverHour, timeZone);
  const todayUtc = parseDateKeyUtc(todayDateKey);
  const todayTs = todayUtc ? todayUtc.getTime() : Date.now();

  const pastMessageDays = [...dayBuckets.keys()]
    .filter((dateKey) => {
      if (dateKey === todayDateKey) return false;
      const parsed = parseDateKeyUtc(dateKey);
      return parsed !== null && parsed.getTime() < todayTs;
    })
    .sort(compareDateKeysAsc);

  const daySummaries = cloneSummaryMap<DaySummaryEntry>(metadata.daySummaries);
  const weekSummaries = cloneSummaryMap<WeekSummaryEntry>(metadata.weekSummaries);

  const missingDays = pastMessageDays.filter((date) => !daySummaries[date]);
  const missingDayCount = missingDays.length;
  const daysToProcess = missingDays.slice(0, maxMissingDays);
  const processedDayCount = daysToProcess.length;
  const remainingMissingDayCount = Math.max(0, missingDayCount - processedDayCount);

  let resolvedConnectionId: string | null = null;
  const ensureConnectionId = async (): Promise<string> => {
    if (resolvedConnectionId) return resolvedConnectionId;
    const routed = await resolveHelperRoute(storage, "summaries", { job: "daily summary", chatId });
    throwIfAborted(signal);
    const connection =
      routed ?? (await resolveGenerationConnection(storage, chat, { connectionId: input.connectionId }));
    throwIfAborted(signal);
    const connectionId = readString(connection.id).trim();
    if (!connectionId) throw new Error("No connection configured");
    const rule: HelperRunRule = routed
      ? "route"
      : chatConnectionRule(connection, chat.connectionId, input.connectionId);
    await noteHelperRun(storage, {
      task: "summaries",
      rule,
      connectionId,
      connection,
      job: "daily summary",
      chatId,
    });
    resolvedConnectionId = connectionId;
    return connectionId;
  };

  let characterNames: Map<string, string> | null = null;
  const ensureCharacterNames = async (): Promise<Map<string, string>> => {
    if (characterNames) return characterNames;
    characterNames = await loadCharacterNames(storage, chat);
    throwIfAborted(signal);
    return characterNames;
  };

  const generatedDays: string[] = [];
  const generatedDaySummaries: Record<string, DaySummaryEntry> = {};
  const failedDays: Array<{ date: string; error: string }> = [];

  for (const date of daysToProcess) {
    throwIfAborted(signal);
    const entries = dayBuckets.get(date) ?? [];
    if (entries.length === 0) continue;

    const connectionId = await ensureConnectionId();
    const names = await ensureCharacterNames();
    const lines = entries.map(({ message, sanitized }) => `${messageAuthor(message, names)}: ${sanitized}`);
    try {
      const entry = await summarizeDayTranscript(llm, connectionId, date, lines, signal);
      throwIfAborted(signal);
      await storage.patchChatSummaries(chatId, { daySummaries: { [date]: entry } });
      daySummaries[date] = entry;
      generatedDays.push(date);
      generatedDaySummaries[date] = entry;
    } catch (error) {
      if (signal?.aborted || isAbortError(error)) {
        throw isAbortError(error) ? error : createAbortError();
      }
      failedDays.push({ date, error: errorMessage(error) });
    }
  }

  // Group past message days and available day summaries by Monday key (DD.MM.YYYY).
  const pastMessageDaysByWeek = new Map<string, string[]>();
  for (const date of pastMessageDays) {
    const mondayTs = mondayTimestampForDateKey(date);
    if (mondayTs === null) continue;
    const weekKey = formatUtcDateKey(new Date(mondayTs));
    const list = pastMessageDaysByWeek.get(weekKey);
    if (list) list.push(date);
    else pastMessageDaysByWeek.set(weekKey, [date]);
  }

  const daySummariesByWeek = new Map<string, { mondayTs: number; dates: string[] }>();
  for (const date of Object.keys(daySummaries)) {
    const mondayTs = mondayTimestampForDateKey(date);
    if (mondayTs === null) continue;
    const weekKey = formatUtcDateKey(new Date(mondayTs));
    const existing = daySummariesByWeek.get(weekKey);
    if (existing) existing.dates.push(date);
    else daySummariesByWeek.set(weekKey, { mondayTs, dates: [date] });
  }

  const eligibleWeeks = [...daySummariesByWeek.entries()]
    .filter(([weekKey, info]) => {
      if (weekSummaries[weekKey]) return false;
      const nextMondayTs = info.mondayTs + 7 * MS_PER_DAY;
      if (nextMondayTs > todayTs) return false;
      const requiredDays = pastMessageDaysByWeek.get(weekKey) ?? [];
      return requiredDays.every((date) => Boolean(daySummaries[date]));
    })
    .sort((a, b) => a[1].mondayTs - b[1].mondayTs);

  const consolidatedWeeks: string[] = [];
  const consolidatedWeekSummaries: Record<string, WeekSummaryEntry> = {};
  const failedWeeks: Array<{ weekKey: string; error: string }> = [];

  for (const [weekKey, info] of eligibleWeeks) {
    throwIfAborted(signal);
    const connectionId = await ensureConnectionId();
    const sortedDates = [...info.dates].sort(compareDateKeysAsc);
    const sundayKey = formatUtcDateKey(new Date(info.mondayTs + 6 * MS_PER_DAY));
    const rangeLabel = `${weekKey} – ${sundayKey}`;
    const blocks = sortedDates.map((date) => formatDaySummaryBlock(date, daySummaries[date]!)).join("\n\n");

    try {
      const raw = await completeWithTimeout(
        llm,
        {
          connectionId,
          messages: [
            { role: "system", content: WEEK_SUMMARY_SYSTEM_PROMPT },
            {
              role: "user",
              content: `Consolidate the daily summaries for week ${rangeLabel}:\n\n${blocks}`,
            },
          ],
          parameters: { temperature: 0.3, maxTokens: 4096 },
        },
        signal,
      );
      throwIfAborted(signal);
      const entry = parseSummaryEntry(raw);
      weekSummaries[weekKey] = entry;
      consolidatedWeeks.push(weekKey);
      consolidatedWeekSummaries[weekKey] = entry;
    } catch (error) {
      if (signal?.aborted || isAbortError(error)) {
        throw isAbortError(error) ? error : createAbortError();
      }
      failedWeeks.push({ weekKey, error: errorMessage(error) });
    }
  }

  if (consolidatedWeeks.length > 0) {
    throwIfAborted(signal);
    try {
      await storage.patchChatSummaries(chatId, { weekSummaries: consolidatedWeekSummaries });
    } catch (error) {
      if (signal?.aborted || isAbortError(error)) {
        throw isAbortError(error) ? error : createAbortError();
      }
      const message = errorMessage(error);
      for (const weekKey of consolidatedWeeks) {
        failedWeeks.push({ weekKey, error: message });
        delete consolidatedWeekSummaries[weekKey];
      }
      consolidatedWeeks.length = 0;
    }
  }

  return {
    generatedDays,
    consolidatedWeeks,
    generatedDaySummaries,
    consolidatedWeekSummaries,
    failedDays,
    failedWeeks,
    missingDayCount,
    processedDayCount,
    remainingMissingDayCount,
  };
}
