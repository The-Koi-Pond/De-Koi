import type {
  Chat,
  ChatMetadata,
  DaySummaryEntry,
  WeekSummaryEntry,
} from "../../../../../../engine/contracts/types/chat";

export interface SummaryDrafts {
  daySummaries: Record<string, DaySummaryEntry>;
  weekSummaries: Record<string, WeekSummaryEntry>;
}

export interface SummaryListEntry {
  id: string;
  kind: "week" | "day";
  key: string;
  label: string;
  entry: DaySummaryEntry | WeekSummaryEntry;
  tokens: number;
}

export interface SummaryDelta {
  daySummaries?: Record<string, DaySummaryEntry>;
  weekSummaries?: Record<string, WeekSummaryEntry>;
}

export interface BackfillResultSummary {
  generatedDays: string[];
  consolidatedWeeks: string[];
  failedDays: unknown[];
  failedWeeks: unknown[];
  remainingMissingDayCount: number;
}

const DATE_KEY_PATTERN = /^(\d{2})\.(\d{2})\.(\d{4})$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function parseDateKey(dateKey: string): Date | null {
  const match = DATE_KEY_PATTERN.exec(dateKey.trim());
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

export function weekRangeLabel(mondayKey: string): string {
  const monday = parseDateKey(mondayKey);
  if (!monday) return `Week of ${mondayKey}`;
  const sunday = new Date(monday.getTime() + 6 * MS_PER_DAY);
  return `Week of ${mondayKey} – ${formatUtcDateKey(sunday)}`;
}

function compareDateKeysAsc(a: string, b: string): number {
  const parsedA = parseDateKey(a);
  const parsedB = parseDateKey(b);
  if (parsedA && parsedB) {
    return parsedA.getTime() - parsedB.getTime();
  }
  if (parsedA) return -1;
  if (parsedB) return 1;
  return a.localeCompare(b);
}

function parseMetadataRecord(raw: unknown): Partial<ChatMetadata> {
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Partial<ChatMetadata>) : {};
    } catch {
      return {};
    }
  }
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Partial<ChatMetadata>) : {};
}

function cloneSummaryMap<T extends DaySummaryEntry | WeekSummaryEntry>(raw: unknown): Record<string, T> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const cloned: Record<string, T> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const record = value as { summary?: unknown; keyDetails?: unknown };
    const summary = typeof record.summary === "string" ? record.summary : "";
    const keyDetails = Array.isArray(record.keyDetails)
      ? record.keyDetails.filter((item): item is string => typeof item === "string")
      : [];
    cloned[key] = { summary, keyDetails } as T;
  }
  return cloned;
}

export function extractSummaryDrafts(latestChat: Chat | undefined, fallbackChat: Chat): SummaryDrafts {
  const metadata = parseMetadataRecord(latestChat?.metadata ?? fallbackChat.metadata);
  return {
    daySummaries: cloneSummaryMap<DaySummaryEntry>(metadata.daySummaries),
    weekSummaries: cloneSummaryMap<WeekSummaryEntry>(metadata.weekSummaries),
  };
}

function estimateEntryTokens(entry: DaySummaryEntry | WeekSummaryEntry): number {
  const text = [entry.summary, ...entry.keyDetails].join("\n");
  return Math.ceil(text.length / 4);
}

function isDayCoveredByWeeks(dayKey: string, weekRanges: Array<{ start: number; end: number }>): boolean {
  const day = parseDateKey(dayKey);
  if (!day) return false;
  const time = day.getTime();
  return weekRanges.some((range) => time >= range.start && time <= range.end);
}

export function buildSummaryEntries(drafts: SummaryDrafts): SummaryListEntry[] {
  const sortedWeekKeys = Object.keys(drafts.weekSummaries).sort(compareDateKeysAsc);
  const weekRanges: Array<{ start: number; end: number }> = [];
  const entries: SummaryListEntry[] = [];

  for (const weekKey of sortedWeekKeys) {
    const monday = parseDateKey(weekKey);
    if (monday) {
      weekRanges.push({ start: monday.getTime(), end: monday.getTime() + 6 * MS_PER_DAY });
    }
    const entry = drafts.weekSummaries[weekKey];
    entries.push({
      id: `week:${weekKey}`,
      kind: "week",
      key: weekKey,
      label: weekRangeLabel(weekKey),
      entry,
      tokens: estimateEntryTokens(entry),
    });
  }

  const sortedDayKeys = Object.keys(drafts.daySummaries).sort(compareDateKeysAsc);
  for (const dayKey of sortedDayKeys) {
    if (isDayCoveredByWeeks(dayKey, weekRanges)) continue;
    const entry = drafts.daySummaries[dayKey];
    entries.push({
      id: `day:${dayKey}`,
      kind: "day",
      key: dayKey,
      label: dayKey,
      entry,
      tokens: estimateEntryTokens(entry),
    });
  }

  return entries;
}

export function computeSummaryDelta(current: SummaryDrafts, snapshot: SummaryDrafts): SummaryDelta {
  const changedDays: Record<string, DaySummaryEntry> = {};
  for (const [key, entry] of Object.entries(current.daySummaries)) {
    if (JSON.stringify(entry) !== JSON.stringify(snapshot.daySummaries[key])) {
      changedDays[key] = entry;
    }
  }

  const changedWeeks: Record<string, WeekSummaryEntry> = {};
  for (const [key, entry] of Object.entries(current.weekSummaries)) {
    if (JSON.stringify(entry) !== JSON.stringify(snapshot.weekSummaries[key])) {
      changedWeeks[key] = entry;
    }
  }

  const delta: SummaryDelta = {};
  if (Object.keys(changedDays).length > 0) {
    delta.daySummaries = changedDays;
  }
  if (Object.keys(changedWeeks).length > 0) {
    delta.weekSummaries = changedWeeks;
  }
  return delta;
}

export function hasSummaryDelta(delta: SummaryDelta): boolean {
  return Boolean(delta.daySummaries || delta.weekSummaries);
}

export function formatBackfillNotice(result: BackfillResultSummary): string {
  const added = result.generatedDays.length + result.consolidatedWeeks.length;
  const failed = result.failedDays.length + result.failedWeeks.length;
  const remaining = result.remainingMissingDayCount;

  if (added === 0 && failed === 0 && remaining === 0) {
    return "No missing summaries found.";
  }

  const parts: string[] = [
    added > 0 ? `Added ${added} ${added === 1 ? "summary" : "summaries"}` : "No summaries added",
  ];
  if (remaining > 0) {
    parts.push(`${remaining} older ${remaining === 1 ? "day remains" : "days remain"}`);
  }
  if (failed > 0) {
    parts.push(`${failed} failed`);
  }
  return parts.join(" · ");
}
