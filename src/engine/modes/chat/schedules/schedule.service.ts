import type { LlmGateway, LlmMessage } from "../../../capabilities/llm";
import type { StorageGateway } from "../../../capabilities/storage";
import { parseJsonArray, parseJsonObject } from "../../../core/json";
import { characterExtensionsPatch } from "../../../entities/character-extensions-patch";
import { extractLeadingThinkingBlocks } from "../../../generation-core/llm/inline-thinking";
import { resolveActiveLorebookScopeReason } from "../../../generation-core/lorebooks/active-lorebook-scope";
import { lorebookEntryPassesContextFilters } from "../../../generation-core/lorebooks/keyword-scanner";
import { loadLorebookEntriesForActivationBatch } from "../../../generation/active-lorebook-scanner";
import { loadConnectionRow } from "../../../generation/helper-connection";
import {
  chatConnectionRule,
  noteHelperRun,
  resolveHelperRoute,
  type HelperRunRule,
} from "../../../generation/helper-runs";
import { isRecord, readString, type JsonRecord } from "../../../generation/runtime-records";

type ScheduleStatus = "online" | "idle" | "dnd" | "offline";
type AvailabilityKind = "available" | "delayed" | "busy" | "unavailable";
type SocialEnergyLevel = "low" | "medium" | "high";

interface ScheduleBlock {
  time: string;
  activity: string;
  status: ScheduleStatus;
}

export interface WeekSchedule {
  weekStart: string;
  days: Record<string, Array<{ time: string; activity: string; status: "online" | "idle" | "dnd" | "offline" }>>;
  inactivityThresholdMinutes: number;
  idleResponseDelayMinutes?: number;
  dndResponseDelayMinutes?: number;
  talkativeness: number;
}

export interface ConversationRoutine {
  weekStart: string;
  generatedAt: string;
  sleep: string;
  busy: Array<{ when: string; summary: string; availability: "available" | "delayed" | "busy" | "unavailable" }>;
  freeish: string[];
  replyStyle: string;
  checkInStyle: string;
  socialEnergy: { level: "low" | "medium" | "high"; reason: string };
  inactivityThresholdMinutes: number;
  idleResponseDelayMinutes?: number;
  dndResponseDelayMinutes?: number;
  talkativeness: number;
}

export interface GenerateConversationSchedulesInput {
  chatId: string;
  forceRefresh?: boolean;
  characterIds?: string[];
  scheduleGenerationPreferences?: string;
}

export interface GenerateConversationSchedulesResult {
  results: Record<string, { status: string; schedule?: WeekSchedule; routine?: ConversationRoutine }>;
  schedules: Record<string, WeekSchedule>;
  routines: Record<string, ConversationRoutine>;
}

export interface ConversationAvailabilityDecision {
  source: "schedule" | "routine" | "fallback";
  status: "online" | "idle" | "dnd" | "offline";
  activity: string;
  availability: "available" | "delayed" | "busy" | "unavailable";
  canReplyNow: boolean;
  canMessageFirst: boolean;
  delayKind: "none" | "short" | "long" | "blocked";
  reason: string;
}

export interface ConversationAvailabilityExplanation {
  label: "Available" | "Delayed" | "Busy" | "Unavailable";
  detail: string;
  message: string;
}

export interface ConversationAvailabilityAutonomousPolicy {
  canMessageFirst: boolean;
  canJoinCharacterExchange: boolean;
  inactivityThresholdMultiplier: number;
}

interface ScheduleCapabilities {
  storage: StorageGateway;
  llm: LlmGateway;
}

const STANDARD_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
const JS_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

const VALID_STATUSES = new Set<ScheduleStatus>(["online", "idle", "dnd", "offline"]);
const VALID_AVAILABILITIES = new Set<AvailabilityKind>(["available", "delayed", "busy", "unavailable"]);
const VALID_ENERGY_LEVELS = new Set<SocialEnergyLevel>(["low", "medium", "high"]);

const AVAILABILITY_TO_STATUS: Record<AvailabilityKind, ScheduleStatus> = {
  available: "online",
  delayed: "idle",
  busy: "dnd",
  unavailable: "offline",
};

const STATUS_TO_AVAILABILITY: Record<ScheduleStatus, AvailabilityKind> = {
  online: "available",
  idle: "delayed",
  dnd: "busy",
  offline: "unavailable",
};

const STATUS_TO_DELAY_KIND: Record<ScheduleStatus, ConversationAvailabilityDecision["delayKind"]> = {
  online: "none",
  idle: "short",
  dnd: "long",
  offline: "blocked",
};

const STATUS_TO_LABEL: Record<ScheduleStatus, ConversationAvailabilityExplanation["label"]> = {
  online: "Available",
  idle: "Delayed",
  dnd: "Busy",
  offline: "Unavailable",
};

const DAY_PATTERNS: ReadonlyArray<{ dayIndex: number; pattern: RegExp }> = [
  { dayIndex: 0, pattern: /\b(?:sundays?|sun)\b/i },
  { dayIndex: 1, pattern: /\b(?:mondays?|mon)\b/i },
  { dayIndex: 2, pattern: /\b(?:tuesdays?|tues?)\b/i },
  { dayIndex: 3, pattern: /\b(?:wednesdays?|wed)\b/i },
  { dayIndex: 4, pattern: /\b(?:thursdays?|thurs?|thu)\b/i },
  { dayIndex: 5, pattern: /\b(?:fridays?|fri)\b/i },
  { dayIndex: 6, pattern: /\b(?:saturdays?|sat)\b/i },
];

const CONTINUITY_MAX_CHARS = 6000;
const ROLLING_SUMMARY_MAX_CHARS = 1200;
const LOREBOOK_ENTRY_MAX_CHARS = 1200;
const LOREBOOK_TOTAL_MAX_CHARS = 6000;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function parseFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function clampRequiredNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = parseFiniteNumber(value);
  return clamp(parsed ?? fallback, min, max);
}

function clampOptionalNumber(value: unknown, min: number, max: number): number | undefined {
  const parsed = parseFiniteNumber(value);
  if (parsed === undefined) return undefined;
  return clamp(parsed, min, max);
}

function isConversationSchedulesEnabled(meta: Record<string, unknown>): boolean {
  if (typeof meta.conversationSchedulesEnabled === "boolean") {
    return meta.conversationSchedulesEnabled;
  }
  const hasRoutines = isRecord(meta.characterRoutines) && Object.keys(meta.characterRoutines).length > 0;
  const hasSchedules = isRecord(meta.characterSchedules) && Object.keys(meta.characterSchedules).length > 0;
  return hasRoutines || hasSchedules;
}

function normalizeAvailability(value: unknown): AvailabilityKind | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (VALID_AVAILABILITIES.has(normalized as AvailabilityKind)) {
    return normalized as AvailabilityKind;
  }
  return null;
}

function normalizeStatus(value: unknown): ScheduleStatus | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (VALID_STATUSES.has(normalized as ScheduleStatus)) {
    return normalized as ScheduleStatus;
  }
  return null;
}

function normalizeRoutineEntry(
  raw: unknown,
  overrides?: { weekStart?: string; generatedAt?: string },
): ConversationRoutine | null {
  if (!isRecord(raw)) return null;

  const weekStart = overrides?.weekStart ?? readString(raw.weekStart).trim();
  const generatedAt = overrides?.generatedAt ?? readString(raw.generatedAt).trim();
  if (!weekStart || !generatedAt) return null;

  const sleep = readString(raw.sleep).trim();
  const replyStyle = readString(raw.replyStyle).trim();
  const checkInStyle = readString(raw.checkInStyle).trim();

  const busy: ConversationRoutine["busy"] = [];
  if (Array.isArray(raw.busy)) {
    for (const entry of raw.busy) {
      if (!isRecord(entry)) continue;
      const when = readString(entry.when).trim();
      const summary = readString(entry.summary).trim();
      if (!when && !summary) continue;
      const rawAvail = normalizeAvailability(entry.availability);
      const rawStatus = normalizeStatus(entry.status);
      const availability: AvailabilityKind = rawAvail ?? (rawStatus ? STATUS_TO_AVAILABILITY[rawStatus] : "busy");
      busy.push({ when: when || summary, summary: summary || when, availability });
    }
  }

  const freeish = Array.isArray(raw.freeish)
    ? raw.freeish
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
    : [];

  const rawEnergy = isRecord(raw.socialEnergy) ? raw.socialEnergy : null;
  const rawLevel = readString(rawEnergy?.level).trim().toLowerCase();
  const level: SocialEnergyLevel = VALID_ENERGY_LEVELS.has(rawLevel as SocialEnergyLevel)
    ? (rawLevel as SocialEnergyLevel)
    : "medium";
  const reason = readString(rawEnergy?.reason).trim();

  const hasReadableField = Boolean(
    sleep || busy.length > 0 || freeish.length > 0 || replyStyle || checkInStyle || reason,
  );
  if (!hasReadableField) return null;

  const idleResponseDelayMinutes = clampOptionalNumber(raw.idleResponseDelayMinutes, 0, 120);
  const dndResponseDelayMinutes = clampOptionalNumber(raw.dndResponseDelayMinutes, 0, 120);

  return {
    weekStart,
    generatedAt,
    sleep,
    busy,
    freeish,
    replyStyle,
    checkInStyle,
    socialEnergy: { level, reason },
    inactivityThresholdMinutes: clampRequiredNumber(raw.inactivityThresholdMinutes, 120, 15, 360),
    ...(idleResponseDelayMinutes !== undefined ? { idleResponseDelayMinutes } : {}),
    ...(dndResponseDelayMinutes !== undefined ? { dndResponseDelayMinutes } : {}),
    talkativeness: clampRequiredNumber(raw.talkativeness, 50, 0, 100),
  };
}

function isRoutineProfile(
  profile: WeekSchedule | ConversationRoutine | null | undefined,
): profile is ConversationRoutine {
  return Boolean(profile && typeof profile === "object" && !Array.isArray(profile) && !("days" in profile));
}

function parseTimeRange(time: string): { start: number; end: number } | null {
  const match = time.trim().match(/^(\d{1,2}):(\d{2})\s*[-–—]\s*(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const startH = Number(match[1]);
  const startM = Number(match[2]);
  const endH = Number(match[3]);
  const endM = Number(match[4]);
  if (startH > 24 || startM > 59 || endH > 24 || endM > 59) return null;
  return { start: startH * 60 + startM, end: endH * 60 + endM };
}

function matchesSleepText(sleepText: string, hour: number): boolean {
  const text = sleepText.trim();
  if (!text) return false;
  if (/\b(?:late nights?|nights?|asleep|sleeps?)\b/i.test(text) && (hour >= 23 || hour <= 4)) return true;
  if (/\b(?:mid-?morning|sleeps? in|late morning)\b/i.test(text) && hour <= 9) return true;
  if (/\bearly morning\b/i.test(text) && hour <= 6) return true;
  return false;
}

function matchesDayText(text: string, now: Date): boolean {
  const dayIndex = now.getDay();
  const isWeekend = dayIndex === 0 || dayIndex === 6;
  const isWeekday = !isWeekend;

  let mentionsDay = false;
  let matched = false;

  if (/\b(?:weekdays?|school days?|class days?)\b/i.test(text)) {
    mentionsDay = true;
    if (isWeekday) matched = true;
  }
  if (/\bweekends?\b/i.test(text)) {
    mentionsDay = true;
    if (isWeekend) matched = true;
  }
  for (const { dayIndex: candidateDay, pattern } of DAY_PATTERNS) {
    if (pattern.test(text)) {
      mentionsDay = true;
      if (dayIndex === candidateDay) matched = true;
    }
  }

  return mentionsDay ? matched : true;
}

function matchesPeriodText(text: string, hour: number): boolean {
  if (/\ball day\b/i.test(text)) return true;
  if (/\b(?:late nights?|after midnight)\b/i.test(text) && (hour >= 23 || hour <= 4)) return true;
  const withoutLateNight = text.replace(/\blate nights?\b/gi, " ");
  if (/\b(?:at night|nights?)\b/i.test(withoutLateNight) && (hour >= 20 || hour <= 4)) return true;
  if (/\bmornings?\b/i.test(text) && hour >= 5 && hour <= 11) return true;
  if (/\b(?:lunch(?:time)?|midday|noon)\b/i.test(text) && hour >= 11 && hour <= 13) return true;
  if (/\bafternoons?\b/i.test(text) && hour >= 12 && hour <= 17) return true;
  if (/\b(?:after dinner|dinner(?:time)?|evenings?)\b/i.test(text) && hour >= 17 && hour <= 22) return true;
  if (/\b(?:after class(?:es)?|after work|gets? home)\b/i.test(text) && hour >= 16 && hour <= 22) return true;
  return false;
}

function matchesRoutineTiming(text: string, now: Date): boolean {
  if (!text.trim()) return false;
  return matchesDayText(text, now) && matchesPeriodText(text, now.getHours());
}

function deriveRoutineStatus(routine: ConversationRoutine, now: Date): { status: ScheduleStatus; activity: string } {
  const hour = now.getHours();

  if (matchesSleepText(routine.sleep, hour)) {
    return { status: "offline", activity: routine.sleep };
  }

  for (const entry of routine.busy) {
    if (matchesRoutineTiming(entry.when, now)) {
      return {
        status: AVAILABILITY_TO_STATUS[entry.availability],
        activity: entry.summary || entry.when,
      };
    }
  }

  for (const entry of routine.freeish) {
    if (matchesRoutineTiming(entry, now)) {
      return { status: "online", activity: entry };
    }
  }

  if (routine.checkInStyle && matchesRoutineTiming(routine.checkInStyle, now)) {
    return { status: "online", activity: routine.checkInStyle };
  }

  return { status: "online", activity: "free time" };
}

function buildDecision(
  source: ConversationAvailabilityDecision["source"],
  status: ScheduleStatus,
  activity: string,
): ConversationAvailabilityDecision {
  return {
    source,
    status,
    activity,
    availability: STATUS_TO_AVAILABILITY[status],
    canReplyNow: status === "online",
    canMessageFirst: status !== "offline",
    delayKind: STATUS_TO_DELAY_KIND[status],
    reason: activity,
  };
}

export function getMonday(date: Date = new Date()): Date {
  const monday = new Date(date);
  const day = monday.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  monday.setDate(monday.getDate() + diff);
  monday.setHours(0, 0, 0, 0);
  return monday;
}

export function scheduleNeedsRefresh(
  schedule: Pick<WeekSchedule | ConversationRoutine, "weekStart">,
  now: Date = new Date(),
): boolean {
  return getMonday(now).getTime() > new Date(schedule.weekStart).getTime();
}

export function getEnabledConversationRoutines(meta: Record<string, unknown>): Record<string, ConversationRoutine> {
  if (!isConversationSchedulesEnabled(meta)) return {};
  const rawRoutines = isRecord(meta.characterRoutines) ? meta.characterRoutines : null;
  if (!rawRoutines) return {};

  const routines: Record<string, ConversationRoutine> = {};
  for (const [rawId, rawEntry] of Object.entries(rawRoutines)) {
    const id = rawId.trim();
    if (!id) continue;
    const normalized = normalizeRoutineEntry(rawEntry);
    if (normalized) routines[id] = normalized;
  }
  return routines;
}

export function getEnabledConversationSchedules(meta: Record<string, unknown>): Record<string, WeekSchedule> {
  if (!isConversationSchedulesEnabled(meta)) return {};
  const rawSchedules = isRecord(meta.characterSchedules) ? meta.characterSchedules : null;
  if (!rawSchedules || Object.keys(rawSchedules).length === 0) return {};
  return rawSchedules as Record<string, WeekSchedule>;
}

export function getCurrentStatus(
  schedule: WeekSchedule,
  now: Date = new Date(),
): { status: "online" | "idle" | "dnd" | "offline"; activity: string } {
  const dayIdx = now.getDay();
  const todayName = JS_DAYS[dayIdx]!;
  const prevDayName = JS_DAYS[(dayIdx + 6) % 7]!;
  const minute = now.getHours() * 60 + now.getMinutes();

  const todayBlocks = Array.isArray(schedule.days?.[todayName]) ? schedule.days[todayName]! : [];
  for (const block of todayBlocks) {
    const range = parseTimeRange(block.time);
    if (!range) continue;
    if (range.start < range.end) {
      const effectiveEnd = range.end === 23 * 60 + 59 ? 24 * 60 : range.end;
      if (minute >= range.start && minute < effectiveEnd) {
        return { status: block.status, activity: block.activity };
      }
    } else if (range.start > range.end && minute >= range.start) {
      return { status: block.status, activity: block.activity };
    }
  }

  const prevBlocks = Array.isArray(schedule.days?.[prevDayName]) ? schedule.days[prevDayName]! : [];
  for (const block of prevBlocks) {
    const range = parseTimeRange(block.time);
    if (!range) continue;
    if (range.start > range.end && minute < range.end) {
      return { status: block.status, activity: block.activity };
    }
  }

  return { status: "online", activity: "free time" };
}

export function getAvailabilityDecision(
  profile: WeekSchedule | ConversationRoutine | null | undefined,
  now: Date = new Date(),
  fallbackActivity = "free time",
): ConversationAvailabilityDecision {
  if (!profile) {
    return buildDecision("fallback", "online", fallbackActivity);
  }
  if (isRoutineProfile(profile)) {
    const { status, activity } = deriveRoutineStatus(profile, now);
    return buildDecision("routine", status, activity);
  }
  const { status, activity } = getCurrentStatus(profile, now);
  return buildDecision("schedule", status, activity);
}

export function getAvailabilityExplanation(
  decision: ConversationAvailabilityDecision,
): ConversationAvailabilityExplanation {
  const label = STATUS_TO_LABEL[decision.status];
  const raw = (decision.reason || decision.activity || "free time")
    .trim()
    .replace(/[.!?]+$/, "")
    .trim();
  const detail = raw || "free time";
  return {
    label,
    detail,
    message: `${label}: ${detail}.`,
  };
}

export function getAvailabilityResponseDelay(
  decision: ConversationAvailabilityDecision,
  schedule?: Pick<WeekSchedule | ConversationRoutine, "idleResponseDelayMinutes" | "dndResponseDelayMinutes"> | null,
  urgent = false,
): number {
  if (decision.status === "online" || decision.status === "offline") return 0;

  if (urgent) {
    if (decision.status === "idle") return Math.round((5 + Math.random() * 10) * 1000);
    return Math.round((30 + Math.random() * 60) * 1000);
  }

  if (decision.status === "idle") {
    const configured = schedule?.idleResponseDelayMinutes;
    if (typeof configured === "number" && Number.isFinite(configured)) {
      return clamp(configured, 0, 120) * 60_000;
    }
    return Math.round((60 + Math.random() * 120) * 1000);
  }

  const configured = schedule?.dndResponseDelayMinutes;
  if (typeof configured === "number" && Number.isFinite(configured)) {
    return clamp(configured, 0, 120) * 60_000;
  }
  return Math.round((120 + Math.random() * 180) * 1000);
}

export function getAvailabilityAutonomousPolicy(
  decision: ConversationAvailabilityDecision,
): ConversationAvailabilityAutonomousPolicy {
  if (!decision.canMessageFirst) {
    return {
      canMessageFirst: false,
      canJoinCharacterExchange: false,
      inactivityThresholdMultiplier: Infinity,
    };
  }
  return {
    canMessageFirst: true,
    canJoinCharacterExchange: decision.status !== "dnd",
    inactivityThresholdMultiplier: decision.status === "dnd" ? 3 : 1,
  };
}

function inferStatusFromActivity(activity: string): ScheduleStatus {
  const lower = activity.toLowerCase();
  if (/\b(?:sleep(?:ing)?|asleep|nap(?:ping)?|bed(?:time)?|offline|dream(?:ing)?)\b/.test(lower)) {
    return "offline";
  }
  if (
    /\b(?:class(?:es)?|work(?:ing)?|meeting|shift|study(?:ing)?|lecture|exam|focus(?:ed)?|rehearsal|training|therapy|appointment|busy|dnd)\b/.test(
      lower,
    )
  ) {
    return "dnd";
  }
  if (
    /\b(?:commut(?:e|ing)|breakfast|lunch|dinner|eat(?:ing)?|cook(?:ing)?|shower(?:ing)?|errands?|walk(?:ing)?|driv(?:e|ing)|transit|idle|getting ready)\b/.test(
      lower,
    )
  ) {
    return "idle";
  }
  return "online";
}

function stripJsonCommentsAndRepairLines(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    const next = text[i + 1];

    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        continue;
      }
      if (ch === "\n") {
        out += "\\n";
        continue;
      }
      if (ch === "\r") {
        continue;
      }
      if (ch === "\t") {
        out += "\\t";
        continue;
      }
      out += ch;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === "/" && next === "/") {
      i += 2;
      while (i < text.length && text[i] !== "\n") i += 1;
      if (i < text.length) out += "\n";
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 1;
      continue;
    }

    out += ch;
  }

  return out;
}

function repairJsonText(candidate: string): string {
  const withoutComments = stripJsonCommentsAndRepairLines(candidate);
  const withoutEllipsis = withoutComments
    .replace(/^\s*(?:\.{3}|…)\s*,?\s*$/gm, "")
    .replace(/,\s*(?:\.{3}|…)\s*(?=[}\]])/g, "")
    .replace(/([{[])\s*(?:\.{3}|…)\s*,?/g, "$1");
  return withoutEllipsis.replace(/,\s*([}\]])/g, "$1");
}

function parseLlmJsonObject(raw: string): JsonRecord {
  const stripped = extractLeadingThinkingBlocks(raw).cleanText.trim();
  const fenced = stripped.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const base = (fenced?.[1] ?? stripped).trim();
  const startIdx = base.indexOf("{");
  const endIdx = base.lastIndexOf("}");
  const candidate = startIdx >= 0 && endIdx > startIdx ? base.slice(startIdx, endIdx + 1) : base;

  for (const attempt of [candidate, repairJsonText(candidate)]) {
    try {
      const parsed = JSON.parse(attempt) as unknown;
      if (isRecord(parsed)) return parsed;
    } catch {
      // Try repaired JSON next.
    }
  }
  throw new Error("Could not parse schedule JSON from model response");
}

function parseGeneratedLegacySchedule(
  parsed: JsonRecord,
  mondayStr: string,
  previous?: WeekSchedule | ConversationRoutine,
): WeekSchedule {
  const rawDays = isRecord(parsed.days) ? parsed.days : {};
  const days: Record<string, ScheduleBlock[]> = {};
  for (const dayName of STANDARD_DAYS) {
    days[dayName] = [];
  }

  for (const [dayKey, rawBlocks] of Object.entries(rawDays)) {
    if (!Array.isArray(rawBlocks)) continue;
    const blocks: ScheduleBlock[] = [];
    for (const rawBlock of rawBlocks) {
      if (!isRecord(rawBlock)) continue;
      const time = readString(rawBlock.time).trim();
      const activity = readString(rawBlock.activity).trim();
      if (!time || !activity) continue;

      const hasAvailability =
        rawBlock.availability !== undefined &&
        rawBlock.availability !== null &&
        String(rawBlock.availability).trim().length > 0;
      const hasStatus =
        rawBlock.status !== undefined && rawBlock.status !== null && String(rawBlock.status).trim().length > 0;

      let status: ScheduleStatus;
      if (hasAvailability) {
        const avail = normalizeAvailability(String(rawBlock.availability));
        if (!avail) {
          throw new Error(`Schedule block has unsupported availability: ${String(rawBlock.availability)}`);
        }
        const mappedStatus = AVAILABILITY_TO_STATUS[avail];
        if (hasStatus) {
          const explicitStatus = normalizeStatus(String(rawBlock.status));
          if (!explicitStatus || explicitStatus !== mappedStatus) {
            throw new Error(
              `Schedule block availability/status mismatch: "${String(rawBlock.availability)}" conflicts with "${String(rawBlock.status)}"`,
            );
          }
        }
        status = mappedStatus;
      } else if (hasStatus) {
        const explicitStatus = normalizeStatus(String(rawBlock.status));
        status = explicitStatus ?? inferStatusFromActivity(activity);
      } else {
        status = inferStatusFromActivity(activity);
      }

      blocks.push({ time, activity, status });
    }
    days[dayKey] = blocks;
  }

  const idleResponseDelayMinutes =
    clampOptionalNumber(parsed.idleResponseDelayMinutes, 0, 120) ?? previous?.idleResponseDelayMinutes;
  const dndResponseDelayMinutes =
    clampOptionalNumber(parsed.dndResponseDelayMinutes, 0, 120) ?? previous?.dndResponseDelayMinutes;

  return {
    weekStart: mondayStr,
    days,
    inactivityThresholdMinutes: clampRequiredNumber(parsed.inactivityThresholdMinutes, 120, 15, 360),
    ...(idleResponseDelayMinutes !== undefined ? { idleResponseDelayMinutes } : {}),
    ...(dndResponseDelayMinutes !== undefined ? { dndResponseDelayMinutes } : {}),
    talkativeness: clampRequiredNumber(parsed.talkativeness, 50, 0, 100),
  };
}

function parseDateKeyMs(key: string): number {
  const dmy = key.trim().match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (dmy) {
    return Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
  }
  const parsed = Date.parse(key);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatSummaryMapEntry(key: string, entry: unknown): string {
  if (typeof entry === "string") return `${key}: ${entry.trim()}`;
  if (!isRecord(entry)) return "";
  const summary = readString(entry.summary).trim();
  const details = Array.isArray(entry.keyDetails)
    ? entry.keyDetails.filter((d): d is string => typeof d === "string" && d.trim().length > 0).map((d) => d.trim())
    : [];
  const label = readString(entry.range).trim() || key;
  if (!summary && details.length === 0) return "";
  return details.length > 0 ? `${label}: ${summary} (${details.join("; ")})` : `${label}: ${summary}`;
}

function buildContinuityContext(
  meta: JsonRecord,
  charExtensions: JsonRecord,
  previousRoutine?: ConversationRoutine,
  previousSchedule?: WeekSchedule,
): string {
  const sections: string[] = [];
  const previousWeekStart = previousRoutine?.weekStart ?? previousSchedule?.weekStart ?? "";

  if (previousRoutine) {
    const busySummary = previousRoutine.busy.map((b) => `${b.when}: ${b.summary} (${b.availability})`).join("; ");
    sections.push(
      [
        "Previous routine:",
        previousRoutine.sleep ? `- Sleep: ${previousRoutine.sleep}` : "",
        busySummary ? `- Busy: ${busySummary}` : "",
        previousRoutine.freeish.length > 0 ? `- Freeish: ${previousRoutine.freeish.join("; ")}` : "",
        previousRoutine.replyStyle ? `- Reply style: ${previousRoutine.replyStyle}` : "",
        previousRoutine.checkInStyle ? `- Check-in style: ${previousRoutine.checkInStyle}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  } else if (previousSchedule) {
    const dayLines = STANDARD_DAYS.map((day) => {
      const blocks = previousSchedule.days[day] ?? [];
      if (blocks.length === 0) return "";
      return `- ${day}: ${blocks.map((b) => `${b.time} ${b.activity} (${b.status})`).join(", ")}`;
    }).filter(Boolean);
    if (dayLines.length > 0) {
      sections.push(`Previous weekly schedule:\n${dayLines.join("\n")}`);
    }
  }

  const weekSummaries = isRecord(meta.weekSummaries) ? meta.weekSummaries : null;
  if (weekSummaries) {
    const recentWeeks = Object.entries(weekSummaries)
      .sort(([a], [b]) => parseDateKeyMs(a) - parseDateKeyMs(b))
      .slice(-2)
      .map(([k, v]) => formatSummaryMapEntry(k, v))
      .filter(Boolean);
    if (recentWeeks.length > 0) {
      sections.push(`Recent weekly summaries:\n${recentWeeks.join("\n")}`);
    }
  }

  const daySummaries = isRecord(meta.daySummaries) ? meta.daySummaries : null;
  if (daySummaries) {
    const recentDays = Object.entries(daySummaries)
      .sort(([a], [b]) => parseDateKeyMs(a) - parseDateKeyMs(b))
      .slice(-7)
      .map(([k, v]) => formatSummaryMapEntry(k, v))
      .filter(Boolean);
    if (recentDays.length > 0) {
      sections.push(`Recent daily summaries:\n${recentDays.join("\n")}`);
    }
  }

  const rollingSummary = readString(meta.summary).trim();
  if (rollingSummary) {
    sections.push(`Rolling conversation summary:\n${rollingSummary.slice(0, ROLLING_SUMMARY_MAX_CHARS)}`);
  }

  const rawMemories = parseJsonArray<JsonRecord>(charExtensions.characterMemories);
  if (rawMemories.length > 0) {
    const sinceMs = previousWeekStart ? Date.parse(previousWeekStart) : NaN;
    const filteredMemories = Number.isFinite(sinceMs)
      ? rawMemories.filter((mem) => {
          const ts = Date.parse(readString(mem.createdAt || mem.updatedAt));
          return !Number.isFinite(ts) || ts >= sinceMs;
        })
      : rawMemories;
    const recentMemories = filteredMemories
      .slice(-8)
      .map((mem) => readString(mem.summary || mem.content).trim())
      .filter(Boolean);
    if (recentMemories.length > 0) {
      sections.push(`Recent character memories:\n- ${recentMemories.join("\n- ")}`);
    }
  }

  return sections.join("\n\n").slice(0, CONTINUITY_MAX_CHARS);
}

async function buildLorebookContext(
  storage: StorageGateway,
  lorebooks: JsonRecord[],
  chat: JsonRecord,
  persona: JsonRecord | null,
  charId: string,
  charData: JsonRecord,
): Promise<string> {
  if (lorebooks.length === 0) return "";
  const activeBooks = lorebooks.filter(
    (book) =>
      resolveActiveLorebookScopeReason(book, {
        chat,
        characters: [{ id: charId }],
        persona,
      }) !== null,
  );
  if (activeBooks.length === 0) return "";

  const entriesByBook = await loadLorebookEntriesForActivationBatch(storage, activeBooks);
  const charTags = parseJsonArray<string>(charData.tags).filter((tag) => typeof tag === "string" && tag.trim());

  const snippets: string[] = [];
  let totalChars = 0;

  for (const book of activeBooks) {
    const bookId = readString(book.id).trim();
    const entries = entriesByBook.get(bookId) ?? [];
    for (const entry of entries) {
      if (
        !lorebookEntryPassesContextFilters(entry, {
          activeCharacterIds: [charId],
          activeCharacterTags: charTags,
          generationTriggers: ["chat", "conversation", "schedule"],
        })
      ) {
        continue;
      }
      const content = entry.content.trim().slice(0, LOREBOOK_ENTRY_MAX_CHARS);
      if (!content) continue;
      const title = entry.name?.trim() || "";
      const formatted = title ? `${title}: ${content}` : content;
      if (totalChars + formatted.length > LOREBOOK_TOTAL_MAX_CHARS) {
        const remaining = LOREBOOK_TOTAL_MAX_CHARS - totalChars;
        if (remaining > 40) snippets.push(formatted.slice(0, remaining));
        return snippets.join("\n\n");
      }
      snippets.push(formatted);
      totalChars += formatted.length + 2;
    }
  }

  return snippets.join("\n\n");
}

function buildRoutinePrompt(args: {
  charData: JsonRecord;
  mondayStr: string;
  continuity: string;
  lorebookContext: string;
  preferences?: string;
}): LlmMessage[] {
  const name = readString(args.charData.name).trim() || "Character";
  const description = readString(args.charData.description).trim();
  const personality = readString(args.charData.personality).trim();
  const scenario = readString(args.charData.scenario).trim();
  const prefs = readString(args.preferences).trim();

  const systemLines = [
    "Generate a fuzzy conversation routine for a fictional chat character.",
    "Describe their general sleep habits, recurring busy windows, relaxed windows when they can text easily, reply pacing, check-in tendencies, and social energy.",
    "Do not create a calendar or hourly timetable. Keep descriptions natural, concise, and grounded in the character's life.",
    "Return valid JSON only (no markdown fences, no commentary) matching this schema:",
    JSON.stringify({
      sleep: "short natural description of typical sleep pattern",
      busy: [{ when: "e.g. Weekday afternoons", summary: "short activity", availability: "busy" }],
      freeish: ["e.g. Evenings after dinner are usually relaxed."],
      replyStyle: "how quickly and casually they reply",
      checkInStyle: "when and how they tend to message first",
      socialEnergy: { level: "low | medium | high", reason: "short character-grounded reason" },
      inactivityThresholdMinutes: 120,
      talkativeness: 50,
    }),
    'Allowed busy availability values: "available", "delayed", "busy", "unavailable".',
    "inactivityThresholdMinutes must be between 15 and 360. talkativeness must be between 0 and 100.",
  ];

  const userParts = [
    `Week starting: ${args.mondayStr}`,
    `Character: ${name}`,
    description ? `Description: ${description}` : "",
    personality ? `Personality: ${personality}` : "",
    scenario ? `Scenario: ${scenario}` : "",
    args.continuity ? `Continuity context:\n${args.continuity}` : "",
    args.lorebookContext ? `World / lore context:\n${args.lorebookContext}` : "",
    prefs ? `User routine preferences:\n${prefs}` : "",
    "Generate the fuzzy conversation routine JSON now.",
  ].filter(Boolean);

  return [
    { role: "system", content: systemLines.join("\n") },
    { role: "user", content: userParts.join("\n\n") },
  ];
}

function preserveTimingSettings<T extends WeekSchedule | ConversationRoutine>(
  incoming: T,
  existing?: WeekSchedule | ConversationRoutine,
): T {
  if (!existing) return { ...incoming };
  return {
    ...incoming,
    inactivityThresholdMinutes: existing.inactivityThresholdMinutes,
    ...(existing.idleResponseDelayMinutes !== undefined
      ? { idleResponseDelayMinutes: existing.idleResponseDelayMinutes }
      : {}),
    ...(existing.dndResponseDelayMinutes !== undefined
      ? { dndResponseDelayMinutes: existing.dndResponseDelayMinutes }
      : {}),
  };
}

async function resolveScheduleConnection(
  storage: StorageGateway,
  chat: JsonRecord,
  chatId: string,
): Promise<{ connectionId: string; connection: JsonRecord | null; rule: HelperRunRule }> {
  const routed = await resolveHelperRoute(storage, "schedules", { chatId });
  if (routed) {
    return {
      connectionId: readString(routed.id).trim(),
      connection: routed,
      rule: "route",
    };
  }

  const chatConnId = readString(chat.connectionId).trim();
  if (chatConnId === "random") {
    const connections = await storage.list<JsonRecord>("connections");
    const pool = connections.filter((conn) => conn.useForRandom === true);
    const chosen = pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)]! : (connections[0] ?? null);
    return {
      connectionId: readString(chosen?.id).trim(),
      connection: chosen,
      rule: chosen ? chatConnectionRule(chosen, chatConnId) : "chat",
    };
  }

  if (chatConnId) {
    const connection = await loadConnectionRow(storage, chatConnId);
    return {
      connectionId: readString(connection?.id).trim() || chatConnId,
      connection,
      rule: connection ? chatConnectionRule(connection, chatConnId) : "chat",
    };
  }

  const connections = await storage.list<JsonRecord>("connections");
  const fallback =
    connections.find((conn) => conn.isDefault === true || conn.default === true) ?? connections[0] ?? null;
  return {
    connectionId: readString(fallback?.id).trim(),
    connection: fallback,
    rule: fallback ? chatConnectionRule(fallback, chatConnId) : "first",
  };
}

export async function generateConversationSchedules(
  { storage, llm }: ScheduleCapabilities,
  input: GenerateConversationSchedulesInput,
): Promise<GenerateConversationSchedulesResult> {
  const chat = await storage.get<JsonRecord>("chats", input.chatId);
  if (!chat) throw new Error("Chat not found");
  if (chat.mode !== "conversation") throw new Error("Not a conversation chat");

  const resolved = await resolveScheduleConnection(storage, chat, input.chatId);
  if (!resolved.connectionId) throw new Error("No connection configured");

  await noteHelperRun(storage, {
    task: "schedules",
    rule: resolved.rule,
    connectionId: resolved.connectionId,
    connection: resolved.connection,
    chatId: input.chatId,
  });

  const targetIds = input.characterIds?.length
    ? [...new Set(input.characterIds.filter(Boolean))]
    : [...new Set(parseJsonArray<string>(chat.characterIds).filter(Boolean))];
  if (targetIds.length === 0) throw new Error("No conversation characters are selected");

  const model = readString(resolved.connection?.model).trim() || undefined;
  const rawMaxTokens = resolved.connection?.maxTokensOverride;
  const maxTokensOverride =
    typeof rawMaxTokens === "number" && Number.isFinite(rawMaxTokens) && rawMaxTokens > 0
      ? Math.floor(rawMaxTokens)
      : undefined;

  const meta = parseJsonObject(chat.metadata);
  const hadLegacySchedules = isRecord(meta.characterSchedules) && Object.keys(meta.characterSchedules).length > 0;
  const routines: Record<string, ConversationRoutine> = {
    ...getEnabledConversationRoutines({ ...meta, conversationSchedulesEnabled: true }),
  };
  const schedules: Record<string, WeekSchedule> = {
    ...getEnabledConversationSchedules({ ...meta, conversationSchedulesEnabled: true }),
  };

  const now = new Date();
  const mondayStr = getMonday(now).toISOString();
  const results: GenerateConversationSchedulesResult["results"] = {};
  const generatedCharIds = new Set<string>();

  let otherChatsCache: JsonRecord[] | null = null;
  const getOtherConversationChats = async (): Promise<JsonRecord[]> => {
    if (!otherChatsCache) {
      const allChats = await storage.list<JsonRecord>("chats");
      otherChatsCache = allChats.filter((row) => row.id !== input.chatId && row.mode === "conversation");
    }
    return otherChatsCache;
  };

  let lorebooksCache: JsonRecord[] | null = null;
  let personaLoaded = false;
  let personaCache: JsonRecord | null = null;

  for (const charId of targetIds) {
    const existingRoutine = routines[charId];
    const existingSchedule = schedules[charId];

    if (!input.forceRefresh && existingRoutine && !scheduleNeedsRefresh(existingRoutine, now)) {
      results[charId] = { status: "fresh", routine: existingRoutine };
      continue;
    }

    if (!input.forceRefresh && !existingRoutine && existingSchedule && !scheduleNeedsRefresh(existingSchedule, now)) {
      results[charId] = { status: "fresh_legacy", schedule: existingSchedule };
      continue;
    }

    if (!input.forceRefresh) {
      const otherChats = await getOtherConversationChats();
      let sharedRoutine: ConversationRoutine | null = null;
      let sharedSchedule: WeekSchedule | null = null;

      for (const otherChat of otherChats) {
        const otherMeta = parseJsonObject(otherChat.metadata);
        const otherRoutines = getEnabledConversationRoutines(otherMeta);
        const candidateRoutine = otherRoutines[charId];
        if (candidateRoutine && !scheduleNeedsRefresh(candidateRoutine, now)) {
          sharedRoutine = preserveTimingSettings(candidateRoutine, existingRoutine ?? existingSchedule);
          break;
        }
        if (!sharedSchedule) {
          const otherSchedules = getEnabledConversationSchedules(otherMeta);
          const candidateSchedule = otherSchedules[charId];
          if (candidateSchedule && !scheduleNeedsRefresh(candidateSchedule, now)) {
            sharedSchedule = preserveTimingSettings(candidateSchedule, existingRoutine ?? existingSchedule);
          }
        }
      }

      if (sharedRoutine) {
        routines[charId] = sharedRoutine;
        delete schedules[charId];
        const decision = getAvailabilityDecision(sharedRoutine, now);
        await storage.update(
          "characters",
          charId,
          characterExtensionsPatch({
            conversationStatus: decision.status,
            conversationActivity: decision.activity,
            conversationStatusSource: "routine",
          }),
        );
        results[charId] = { status: "shared", routine: sharedRoutine };
        continue;
      }

      if (sharedSchedule) {
        schedules[charId] = sharedSchedule;
        const decision = getAvailabilityDecision(sharedSchedule, now);
        await storage.update(
          "characters",
          charId,
          characterExtensionsPatch({
            conversationStatus: decision.status,
            conversationActivity: decision.activity,
            conversationStatusSource: "schedule",
          }),
        );
        results[charId] = { status: "shared_legacy", schedule: sharedSchedule };
        continue;
      }
    }

    const character = await storage.get<JsonRecord>("characters", charId);
    if (!character) {
      results[charId] = { status: "not_found" };
      continue;
    }

    const charData = parseJsonObject(character.data);
    const charExtensions = parseJsonObject(charData.extensions);
    if (charExtensions.isBuiltInAssistant === true) {
      results[charId] = { status: "skipped_assistant" };
      continue;
    }

    try {
      if (!lorebooksCache) {
        lorebooksCache = await storage.list<JsonRecord>("lorebooks");
      }
      if (!personaLoaded) {
        personaLoaded = true;
        const personaId = readString(chat.personaId).trim();
        personaCache = personaId ? await storage.get<JsonRecord>("personas", personaId) : null;
      }

      const continuity = buildContinuityContext(meta, charExtensions, existingRoutine, existingSchedule);
      const lorebookContext = await buildLorebookContext(storage, lorebooksCache, chat, personaCache, charId, charData);

      const messages = buildRoutinePrompt({
        charData,
        mondayStr,
        continuity,
        lorebookContext,
        preferences: input.scheduleGenerationPreferences,
      });

      const raw = await llm.complete({
        connectionId: resolved.connectionId,
        model,
        messages,
        parameters: {
          temperature: 0.85,
          maxTokens: maxTokensOverride ?? 4096,
        },
      });

      const parsed = parseLlmJsonObject(raw);
      if (isRecord(parsed.days)) {
        const schedule = parseGeneratedLegacySchedule(parsed, mondayStr, existingSchedule ?? existingRoutine);
        schedules[charId] = schedule;
        delete routines[charId];
        generatedCharIds.add(charId);

        const decision = getAvailabilityDecision(schedule, now);
        await storage.update(
          "characters",
          charId,
          characterExtensionsPatch({
            conversationStatus: decision.status,
            conversationActivity: decision.activity,
            conversationStatusSource: "schedule",
          }),
        );
        results[charId] = { status: "generated_legacy", schedule };
      } else {
        const normalized = normalizeRoutineEntry(parsed, {
          weekStart: mondayStr,
          generatedAt: now.toISOString(),
        });
        if (!normalized) {
          throw new Error("Generated routine did not include usable schedule details");
        }
        const prevProfile = existingRoutine ?? existingSchedule;
        const routine: ConversationRoutine = {
          ...normalized,
          ...(normalized.idleResponseDelayMinutes === undefined && prevProfile?.idleResponseDelayMinutes !== undefined
            ? { idleResponseDelayMinutes: prevProfile.idleResponseDelayMinutes }
            : {}),
          ...(normalized.dndResponseDelayMinutes === undefined && prevProfile?.dndResponseDelayMinutes !== undefined
            ? { dndResponseDelayMinutes: prevProfile.dndResponseDelayMinutes }
            : {}),
        };
        routines[charId] = routine;
        delete schedules[charId];
        generatedCharIds.add(charId);

        const decision = getAvailabilityDecision(routine, now);
        await storage.update(
          "characters",
          charId,
          characterExtensionsPatch({
            conversationStatus: decision.status,
            conversationActivity: decision.activity,
            conversationStatusSource: "routine",
          }),
        );
        results[charId] = { status: "generated", routine };
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      results[charId] = { status: `error: ${message}` };
    }
  }

  const hasAnyUsable = targetIds.some((id) => Boolean(routines[id] || schedules[id]));
  if (!hasAnyUsable) {
    const firstError = Object.values(results)
      .map((entry) => entry.status)
      .find((status) => status.startsWith("error: "));
    throw new Error(
      firstError ? firstError.slice("error: ".length) : "No usable routines were generated for this conversation",
    );
  }

  const freshChat = await storage.get<JsonRecord>("chats", input.chatId);
  const freshMeta = parseJsonObject(freshChat?.metadata ?? chat.metadata);
  const freshHadLegacy =
    hadLegacySchedules ||
    (isRecord(freshMeta.characterSchedules) && Object.keys(freshMeta.characterSchedules).length > 0);

  const nextMeta: Record<string, unknown> = {
    ...freshMeta,
    conversationSchedulesEnabled: true,
    scheduleWeekStart: mondayStr,
  };
  if (Object.keys(routines).length > 0) {
    nextMeta.characterRoutines = routines;
  }
  if (Object.keys(schedules).length > 0) {
    nextMeta.characterSchedules = schedules;
  } else if (freshHadLegacy) {
    nextMeta.characterSchedules = null;
  } else {
    delete nextMeta.characterSchedules;
  }

  await storage.patchChatMetadata(input.chatId, nextMeta);

  if (generatedCharIds.size > 0) {
    const otherChats = await getOtherConversationChats();
    for (const otherChat of otherChats) {
      const otherChatId = readString(otherChat.id).trim();
      if (!otherChatId) continue;
      const otherMeta = parseJsonObject(otherChat.metadata);
      if (!isConversationSchedulesEnabled(otherMeta)) continue;

      const otherCharIds = new Set(parseJsonArray<string>(otherChat.characterIds).filter(Boolean));
      const matchingIds = [...generatedCharIds].filter((id) => otherCharIds.has(id));
      if (matchingIds.length === 0) continue;

      const otherHadLegacy =
        isRecord(otherMeta.characterSchedules) && Object.keys(otherMeta.characterSchedules).length > 0;
      const otherRoutines: Record<string, ConversationRoutine> = { ...getEnabledConversationRoutines(otherMeta) };
      const otherSchedules: Record<string, WeekSchedule> = { ...getEnabledConversationSchedules(otherMeta) };

      for (const charId of matchingIds) {
        const existingOther = otherRoutines[charId] ?? otherSchedules[charId];
        if (routines[charId]) {
          otherRoutines[charId] = preserveTimingSettings(routines[charId]!, existingOther);
          delete otherSchedules[charId];
        } else if (schedules[charId]) {
          otherSchedules[charId] = preserveTimingSettings(schedules[charId]!, existingOther);
        }
      }

      const otherNextMeta: Record<string, unknown> = {
        ...otherMeta,
        conversationSchedulesEnabled: true,
        scheduleWeekStart: mondayStr,
      };
      if (Object.keys(otherRoutines).length > 0) {
        otherNextMeta.characterRoutines = otherRoutines;
      }
      if (Object.keys(otherSchedules).length > 0) {
        otherNextMeta.characterSchedules = otherSchedules;
      } else if (otherHadLegacy) {
        otherNextMeta.characterSchedules = null;
      } else {
        delete otherNextMeta.characterSchedules;
      }

      await storage.patchChatMetadata(otherChatId, otherNextMeta);
    }
  }

  return { results, schedules, routines };
}
