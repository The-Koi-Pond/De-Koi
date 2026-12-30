export type ChoiceSelections = Record<string, string | string[]>;

export type TranslationProvider = "google" | "deepl" | "deeplx" | "ai";

export type ScopedRegexModeValue = "disabled" | "exclusive" | "chat";

export interface ScheduleBlock {
  time: string;
  activity: string;
  status: "online" | "idle" | "dnd" | "offline";
}

export interface ConversationRoutine {
  weekStart: string;
  generatedAt: string;
  sleep: string;
  busy: Array<{
    when: string;
    summary: string;
    availability: "available" | "delayed" | "busy" | "unavailable";
  }>;
  freeish: string[];
  replyStyle: string;
  checkInStyle: string;
  socialEnergy: {
    level: "low" | "medium" | "high";
    reason: string;
  };
  inactivityThresholdMinutes: number;
  idleResponseDelayMinutes?: number;
  dndResponseDelayMinutes?: number;
  talkativeness: number;
}

export type CharacterRoutineMap = Record<string, ConversationRoutine>;

const STANDARD_SCHEDULE_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

const VALID_SCHEDULE_STATUSES = new Set<ScheduleBlock["status"]>(["online", "idle", "dnd", "offline"]);
const VALID_ROUTINE_AVAILABILITIES = new Set<ConversationRoutine["busy"][number]["availability"]>([
  "available",
  "delayed",
  "busy",
  "unavailable",
]);
const VALID_SOCIAL_ENERGY_LEVELS = new Set<ConversationRoutine["socialEnergy"]["level"]>(["low", "medium", "high"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function parseFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function parseClampedRequired(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = parseFiniteNumber(value);
  return clampNumber(parsed ?? fallback, min, max);
}

function parseClampedOptional(value: unknown, min: number, max: number): number | undefined {
  const parsed = parseFiniteNumber(value);
  if (parsed === undefined) return undefined;
  return clampNumber(parsed, min, max);
}

export function metadataString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function metadataStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

export function metadataNumber(value: unknown, fallback: number): number {
  return parseFiniteNumber(value) ?? fallback;
}

export function normalizeScheduleBlocks(value: unknown): ScheduleBlock[] {
  if (!Array.isArray(value)) return [];
  const blocks: ScheduleBlock[] = [];
  for (const item of value) {
    if (!isPlainRecord(item)) continue;
    const time = typeof item.time === "string" ? item.time.trim() : "";
    const activity = typeof item.activity === "string" ? item.activity.trim() : "";
    if (!time || !activity) continue;
    const status: ScheduleBlock["status"] =
      typeof item.status === "string" && VALID_SCHEDULE_STATUSES.has(item.status as ScheduleBlock["status"])
        ? (item.status as ScheduleBlock["status"])
        : "online";
    blocks.push({ time, activity, status });
  }
  return blocks;
}

export function metadataCharacterSchedules(value: unknown): Record<
  string,
  {
    weekStart: string;
    days: Record<string, ScheduleBlock[]>;
    inactivityThresholdMinutes: number;
    idleResponseDelayMinutes?: number;
    dndResponseDelayMinutes?: number;
    talkativeness: number;
  }
> {
  if (!isPlainRecord(value)) return {};
  const result: Record<
    string,
    {
      weekStart: string;
      days: Record<string, ScheduleBlock[]>;
      inactivityThresholdMinutes: number;
      idleResponseDelayMinutes?: number;
      dndResponseDelayMinutes?: number;
      talkativeness: number;
    }
  > = {};

  for (const [rawId, rawSchedule] of Object.entries(value)) {
    const characterId = rawId.trim();
    if (!characterId || !isPlainRecord(rawSchedule) || !isPlainRecord(rawSchedule.days)) continue;

    const days: Record<string, ScheduleBlock[]> = {};
    for (const standardDay of STANDARD_SCHEDULE_DAYS) {
      days[standardDay] = [];
    }
    for (const [dayKey, dayBlocks] of Object.entries(rawSchedule.days)) {
      days[dayKey] = normalizeScheduleBlocks(dayBlocks);
    }

    const idleResponseDelayMinutes = parseClampedOptional(rawSchedule.idleResponseDelayMinutes, 0, 120);
    const dndResponseDelayMinutes = parseClampedOptional(rawSchedule.dndResponseDelayMinutes, 0, 120);

    result[characterId] = {
      weekStart: typeof rawSchedule.weekStart === "string" ? rawSchedule.weekStart : "",
      days,
      inactivityThresholdMinutes: parseClampedRequired(rawSchedule.inactivityThresholdMinutes, 120, 15, 360),
      ...(idleResponseDelayMinutes !== undefined ? { idleResponseDelayMinutes } : {}),
      ...(dndResponseDelayMinutes !== undefined ? { dndResponseDelayMinutes } : {}),
      talkativeness: parseClampedRequired(rawSchedule.talkativeness, 50, 0, 100),
    };
  }

  return result;
}

export function metadataCharacterRoutines(value: unknown): CharacterRoutineMap {
  if (!isPlainRecord(value)) return {};
  const result: CharacterRoutineMap = {};

  for (const [rawId, rawRoutine] of Object.entries(value)) {
    const characterId = rawId.trim();
    if (!characterId || !isPlainRecord(rawRoutine)) continue;

    const sleep = typeof rawRoutine.sleep === "string" ? rawRoutine.sleep.trim() : "";
    const replyStyle = typeof rawRoutine.replyStyle === "string" ? rawRoutine.replyStyle.trim() : "";
    const checkInStyle = typeof rawRoutine.checkInStyle === "string" ? rawRoutine.checkInStyle.trim() : "";

    const busy: ConversationRoutine["busy"] = [];
    if (Array.isArray(rawRoutine.busy)) {
      for (const item of rawRoutine.busy) {
        if (!isPlainRecord(item)) continue;
        const when = typeof item.when === "string" ? item.when.trim() : "";
        const summary = typeof item.summary === "string" ? item.summary.trim() : "";
        if (!when || !summary) continue;
        const availability: ConversationRoutine["busy"][number]["availability"] =
          typeof item.availability === "string" &&
          VALID_ROUTINE_AVAILABILITIES.has(item.availability as ConversationRoutine["busy"][number]["availability"])
            ? (item.availability as ConversationRoutine["busy"][number]["availability"])
            : "busy";
        busy.push({ when, summary, availability });
      }
    }

    const freeish = Array.isArray(rawRoutine.freeish)
      ? rawRoutine.freeish
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter(Boolean)
      : [];

    const rawSocialEnergy = isPlainRecord(rawRoutine.socialEnergy) ? rawRoutine.socialEnergy : null;
    const rawLevel = rawSocialEnergy?.level;
    const hasValidEnergyLevel =
      typeof rawLevel === "string" &&
      VALID_SOCIAL_ENERGY_LEVELS.has(rawLevel as ConversationRoutine["socialEnergy"]["level"]);
    const socialEnergyReason = typeof rawSocialEnergy?.reason === "string" ? rawSocialEnergy.reason.trim() : "";

    const hasHabitContent = Boolean(
      sleep || busy.length > 0 || freeish.length > 0 || replyStyle || checkInStyle || socialEnergyReason,
    );
    if (!hasHabitContent && !hasValidEnergyLevel) continue;
    if (!hasHabitContent) continue;

    const idleResponseDelayMinutes = parseClampedOptional(rawRoutine.idleResponseDelayMinutes, 0, 120);
    const dndResponseDelayMinutes = parseClampedOptional(rawRoutine.dndResponseDelayMinutes, 0, 120);

    result[characterId] = {
      weekStart: typeof rawRoutine.weekStart === "string" ? rawRoutine.weekStart : "",
      generatedAt: typeof rawRoutine.generatedAt === "string" ? rawRoutine.generatedAt : "",
      sleep,
      busy,
      freeish,
      replyStyle,
      checkInStyle,
      socialEnergy: {
        level: hasValidEnergyLevel ? (rawLevel as ConversationRoutine["socialEnergy"]["level"]) : "medium",
        reason: socialEnergyReason,
      },
      inactivityThresholdMinutes: parseClampedRequired(rawRoutine.inactivityThresholdMinutes, 120, 15, 360),
      ...(idleResponseDelayMinutes !== undefined ? { idleResponseDelayMinutes } : {}),
      ...(dndResponseDelayMinutes !== undefined ? { dndResponseDelayMinutes } : {}),
      talkativeness: parseClampedRequired(rawRoutine.talkativeness, 50, 0, 100),
    };
  }

  return result;
}

export function metadataChoiceSelections(value: unknown): ChoiceSelections {
  if (!isPlainRecord(value)) return {};
  const result: ChoiceSelections = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") {
      result[key] = entry;
    } else if (Array.isArray(entry) && entry.every((item): item is string => typeof item === "string")) {
      result[key] = [...entry];
    }
  }
  return result;
}

export function metadataTranslationProvider(value: unknown): TranslationProvider {
  if (value === "google" || value === "deepl" || value === "deeplx" || value === "ai") {
    return value;
  }
  return "google";
}

export function metadataScopedRegexMode(value: unknown): ScopedRegexModeValue {
  if (value === "disabled" || value === "exclusive" || value === "chat") {
    return value;
  }
  return "chat";
}
