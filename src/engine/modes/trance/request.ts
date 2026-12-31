// ──────────────────────────────────────────────
// Trance mode: the request and the stored session state
// ──────────────────────────────────────────────
import {
  TRANCE_CATEGORIES,
  TRANCE_ENDINGS,
  TRANCE_FEATURES,
  TRANCE_LENGTHS,
  TRANCE_MOODS,
  TRANCE_PHASES,
  TRANCE_SEXUAL_FEATURES,
  TRANCE_STYLES,
  TRANCE_TYPES,
  type TranceAfter,
  type TranceBeat,
  type TranceCategory,
  type TranceChapter,
  type TranceEnding,
  type TranceExits,
  type TranceFeature,
  type TranceFinish,
  type TranceLength,
  type TranceLine,
  type TranceMood,
  type TrancePitchChoice,
  type TranceRequest,
  type TranceScript,
  type TranceState,
  type TranceStyle,
  type TranceType,
} from "../../contracts/types/trance";
import { isRecord, readString } from "../../generation/runtime-records";

export const TRANCE_STYLE_LABELS: Record<TranceStyle, string> = {
  scene: "Scene",
  unwind: "Unwind",
  trance: "Trance",
};

export const TRANCE_LENGTH_LABELS: Record<TranceLength, string> = {
  5: "Short",
  10: "Medium",
  20: "Long",
  30: "Long",
};

export const TRANCE_TYPE_LABELS: Record<TranceType, string> = {
  gentle: "Gentle",
  erotic: "Erotic",
  kinky: "Kinky",
};

export const TRANCE_CATEGORY_LABELS: Record<TranceCategory, string> = {
  relax: "Relax",
  sleep: "Sleep",
  fantasy: "Fantasy",
  transformation: "Transformation",
  effect: "Effect",
};

export const TRANCE_FEATURE_LABELS: Record<TranceFeature, string> = {
  fractionation: "Fractionation",
  amnesia: "Amnesia",
  obedience: "Obedience",
  arousal: "Arousal",
  orgasm: "Orgasm",
};

export const TRANCE_MOOD_LABELS: Record<TranceMood, string> = {
  calm: "Calm",
  good: "Good",
  anxious: "Anxious",
  stressed: "Stressed",
  overwhelmed: "Overwhelmed",
  wired: "Wired",
  tired: "Tired",
  sad: "Sad",
  low: "Low",
  lonely: "Lonely",
  numb: "Numb",
  foggy: "Foggy",
  blank: "Just want to blank out",
};

export const TRANCE_ENDING_LABELS: Record<TranceEnding, string> = {
  wrap: "Wrap up",
  sleep: "Drift to sleep",
  wake: "Wake up",
};

/** Max characters in the free-text fields, so a pasted wall of text can't crowd out the instructions. */
export const TRANCE_NOTE_LIMIT = 600;
/** Max characters of what a session made from a chat draws on. */
export const TRANCE_BASIS_LIMIT = 1200;
/** Max characters for an optional chapter title. */
export const TRANCE_CHAPTER_TITLE_LIMIT = 120;
/** Max characters for optional direction notes on a new chapter. */
export const TRANCE_CHAPTER_NOTES_LIMIT = 1200;

/**
 * Lines per minute when lines move on by themselves or are spoken: one short line at a slow pace and a beat to let
 * it land. Someone pressing through silently reads faster; their pace comes from their own runs
 * (`tranceReadingPace`).
 */
const TRANCE_LINES_PER_MINUTE = 10;
/** The fastest pace a script is written for, so a quick reader's sessions don't turn into a wall of lines. */
const TRANCE_MAX_LINES_PER_MINUTE = 30;
/** Longest script one call writes; longer asks keep this many lines and show their real length. */
export const TRANCE_MAX_LINES = 300;

function paceOrDefault(linesPerMinute: number | undefined): number {
  return typeof linesPerMinute === "number" && Number.isFinite(linesPerMinute) && linesPerMinute > 0
    ? linesPerMinute
    : TRANCE_LINES_PER_MINUTE;
}

/** Target beat counts by session length (5m=Short, 10m=Medium, 20m=Long, legacy 30m). */
const BEAT_TARGETS: Record<TranceLength, number> = {
  5: 16,
  10: 32,
  20: 64,
  30: 76,
};

export function tranceTargetBeats(minutes: number): number {
  return BEAT_TARGETS[minutes as TranceLength] ?? BEAT_TARGETS[10];
}

export function tranceTargetLines(minutes: number, linesPerMinute?: number): number {
  return Math.min(TRANCE_MAX_LINES, Math.round(minutes * paceOrDefault(linesPerMinute)));
}

/** About how long a script reads at the pace it was written for, in whole minutes (at least 1). */
export function tranceEstimatedMinutes(lineCount: number, linesPerMinute?: number): number {
  return Math.max(1, Math.round(lineCount / paceOrDefault(linesPerMinute)));
}

/** A finished run's reading speed, for `tranceReadingPace`. */
export interface TranceReadingSample {
  lines: number;
  seconds: number;
}

/**
 * The pace to write a pressed-through session for: the median of the listener's finished runs (lines a minute),
 * between 10 and 30. A run far slower than reading (left open, fell asleep) or impossibly fast says nothing about
 * reading, so it is left out. No usable runs: 10.
 */
export function tranceReadingPace(samples: readonly TranceReadingSample[]): number {
  const rates = samples
    .filter((sample) => sample.lines > 0 && sample.seconds > 0)
    .map((sample) => sample.lines / (sample.seconds / 60))
    .filter((rate) => rate >= 6 && rate <= 60)
    .sort((a, b) => a - b);
  if (rates.length === 0) return TRANCE_LINES_PER_MINUTE;
  const middle = rates.length / 2;
  const median = rates.length % 2 ? rates[Math.floor(middle)]! : (rates[middle - 1]! + rates[middle]!) / 2;
  return Math.round(Math.min(TRANCE_MAX_LINES_PER_MINUTE, Math.max(TRANCE_LINES_PER_MINUTE, median)));
}

/** Night, for "Just put me under": from 9 pm to 5 am a session ends in sleep. */
function isNight(now: Date): boolean {
  const hour = now.getHours();
  return hour >= 21 || hour < 5;
}

/**
 * The session for someone who doesn't want to choose anything: gentle, about 10 minutes and waking up, or at night
 * 20 minutes drifting to sleep. Restless moods get fractionation (rising a little before dropping deeper helps a
 * busy mind settle). How they feel still shapes the script itself.
 */
export function quickTranceRequest(input: {
  moods: TranceMood[];
  moodNote: string;
  now: Date;
  /** What a session made from a chat draws on; a quick session keeps it. */
  basis?: string;
}): TranceRequest {
  // Tired in the evening wants sleep too: a 7:30pm "I'm tired" quick session used to end with "Wake up" (#1787).
  const night = isNight(input.now) || (input.moods.includes("tired") && input.now.getHours() >= 18);
  const restless = input.moods.some((mood) => mood === "wired" || mood === "anxious" || mood === "stressed");
  return normalizeTranceRequest({
    ...defaultTranceRequest(),
    style: "trance",
    category: night ? "sleep" : "relax",
    ending: night ? "sleep" : "wake",
    minutes: night ? 20 : 10,
    features: restless ? ["fractionation"] : [],
    moods: input.moods,
    moodNote: input.moodNote,
    basis: input.basis ?? "",
  });
}

/** A session's tags in one line, e.g. "Scene · Kinky" or "Trance · Gentle · Fractionation". */
export function tranceTagSummary(request: TranceRequest): string {
  return [
    TRANCE_STYLE_LABELS[request.style],
    TRANCE_TYPE_LABELS[request.type],
    ...(request.style === "trance" ? [TRANCE_CATEGORY_LABELS[request.category]] : []),
    ...request.features.map((feature) => TRANCE_FEATURE_LABELS[feature]),
  ].join(" · ");
}

export function defaultTranceRequest(): TranceRequest {
  return {
    style: "scene",
    type: "gentle",
    category: "relax",
    features: [],
    moods: [],
    moodNote: "",
    idea: "",
    minutes: 10,
    ending: "wrap",
    pitch: null,
    basis: "",
  };
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return typeof value === "string" && (options as readonly string[]).includes(value) ? (value as T) : fallback;
}

function clip(value: unknown, limit = TRANCE_NOTE_LIMIT): string {
  return readString(value).trim().slice(0, limit);
}

/** Features the session's type allows: arousal and orgasm only fit erotic or kinky sessions. */
export function tranceFeaturesForType(type: TranceType, features: readonly TranceFeature[]): TranceFeature[] {
  const allowed = new Set<TranceFeature>(
    type === "gentle"
      ? TRANCE_FEATURES.filter((feature) => !TRANCE_SEXUAL_FEATURES.includes(feature))
      : TRANCE_FEATURES,
  );
  return TRANCE_FEATURES.filter((feature) => allowed.has(feature) && features.includes(feature));
}

function isMood(value: unknown): value is TranceMood {
  return typeof value === "string" && (TRANCE_MOODS as readonly string[]).includes(value);
}

/** Picked moods in list order. Sessions saved before moods were a list stored one `mood`. */
function normalizeMoods(record: Record<string, unknown>): TranceMood[] {
  const picked = Array.isArray(record.moods) ? record.moods : [record.mood];
  return TRANCE_MOODS.filter((mood) => picked.some((value) => isMood(value) && value === mood));
}

export function normalizeTranceRequest(value: unknown): TranceRequest {
  const defaults = defaultTranceRequest();
  const record = isRecord(value) ? value : {};
  // Legacy persisted records before `style` existed were always Trance sessions.
  const style = oneOf(record.style, TRANCE_STYLES, "trance");
  const type = oneOf(record.type, TRANCE_TYPES, defaults.type);
  const features = Array.isArray(record.features)
    ? record.features.filter((feature): feature is TranceFeature =>
        (TRANCE_FEATURES as readonly string[]).includes(feature as string),
      )
    : [];
  const minutes = TRANCE_LENGTHS.find((length) => length === record.minutes) ?? defaults.minutes;
  const fallbackEnding: TranceEnding = style === "trance" ? "wake" : defaults.ending;
  return {
    style,
    type,
    category: oneOf(record.category, TRANCE_CATEGORIES, defaults.category),
    features: style === "trance" ? tranceFeaturesForType(type, features) : [],
    moods: normalizeMoods(record),
    moodNote: clip(record.moodNote),
    idea: clip(record.idea),
    minutes: minutes as TranceLength,
    ending: oneOf(record.ending, TRANCE_ENDINGS, fallbackEnding),
    pitch: normalizePitchChoice(record.pitch),
    basis: clip(record.basis, TRANCE_BASIS_LIMIT),
  };
}

/** Sample lines kept from a picked idea. */
export const TRANCE_PITCH_SAMPLE_LIMIT = 5;

function normalizePitchChoice(value: unknown): TrancePitchChoice | null {
  if (!isRecord(value)) return null;
  const title = readString(value.title).trim().slice(0, 120);
  const sample = stringList(value.sample)
    .map((line) => line.slice(0, 200))
    .slice(0, TRANCE_PITCH_SAMPLE_LIMIT);
  if (!title || sample.length === 0) return null;
  return { title, summary: clip(value.summary), sample };
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => readString(item).trim()).filter((item) => item.length > 0) : [];
}

function normalizeLines(value: unknown): TranceLine[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!isRecord(item)) return [];
    const text = readString(item.text).trim();
    const phase = oneOf(item.phase, TRANCE_PHASES, "induction");
    return text ? [{ phase, text }] : [];
  });
}

function normalizeBeats(value: unknown): TranceBeat[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): TranceBeat[] => {
    if (!isRecord(item)) return [];
    const text = readString(item.text).trim();
    if (!text) return [];
    const phase =
      typeof item.phase === "string" && (TRANCE_PHASES as readonly string[]).includes(item.phase)
        ? (item.phase as TranceBeat["phase"])
        : undefined;
    return [phase ? { text, phase } : { text }];
  });
}

function normalizeExits(value: unknown): TranceExits {
  const record = isRecord(value) ? value : {};
  return { gentle: stringList(record.gentle), calm: stringList(record.calm) };
}

export function normalizeTranceScript(value: unknown): TranceScript | null {
  if (!isRecord(value)) return null;
  const beats = normalizeBeats(value.beats);
  const lines = normalizeLines(value.lines);
  if (beats.length === 0 && lines.length === 0) return null;
  return {
    ...(beats.length > 0 ? { beats } : {}),
    lines,
    exits: normalizeExits(value.exits),
    connectionId: readString(value.connectionId).trim() || null,
    createdAt: readString(value.createdAt),
    ...(typeof value.linesPerMinute === "number" && Number.isFinite(value.linesPerMinute) && value.linesPerMinute > 0
      ? { linesPerMinute: Math.round(value.linesPerMinute) }
      : {}),
  };
}

const TRANCE_FINISHES: readonly TranceFinish[] = ["completed", "gentle", "calm", "stop"];

function normalizeRun(value: unknown): TranceAfter | null {
  if (!isRecord(value)) return null;
  const rating =
    typeof value.rating === "number" && Number.isInteger(value.rating) && value.rating >= 1 && value.rating <= 10
      ? value.rating
      : null;
  return {
    finishedBy: oneOf(value.finishedBy, TRANCE_FINISHES, "completed"),
    rating,
    fullyAwake: typeof value.fullyAwake === "boolean" ? value.fullyAwake : null,
    note: clip(value.note),
    seconds:
      typeof value.seconds === "number" && Number.isFinite(value.seconds) && value.seconds >= 0
        ? Math.round(value.seconds)
        : null,
    ...(value.pace === "press" || value.pace === "auto" ? { pace: value.pace } : {}),
    ...(typeof value.lines === "number" && Number.isInteger(value.lines) && value.lines > 0
      ? { lines: value.lines }
      : {}),
    at: readString(value.at),
  };
}

export function normalizeTranceChapter(
  value: unknown,
  fallbackNumber: number,
  fallbackRequest: TranceRequest,
): TranceChapter | null {
  if (!isRecord(value)) return null;
  const script = normalizeTranceScript(value.script);
  if (!script) return null;
  const number =
    typeof value.number === "number" && Number.isInteger(value.number) && value.number > 0
      ? value.number
      : fallbackNumber;
  const id = readString(value.id).trim() || `ch-${number}`;
  const request = isRecord(value.request) ? normalizeTranceRequest(value.request) : fallbackRequest;
  return {
    id,
    number,
    title: clip(value.title, TRANCE_CHAPTER_TITLE_LIMIT),
    notes: clip(value.notes, TRANCE_CHAPTER_NOTES_LIMIT),
    request,
    script,
  };
}

/** The session state stored on `metadata.trance`, or null when the request hasn't been filled in. */
export function readTranceState(metadata: unknown): TranceState | null {
  const record = isRecord(metadata) ? metadata.trance : null;
  if (!isRecord(record) || !isRecord(record.request)) return null;
  const request = normalizeTranceRequest(record.request);
  const rawChapters = Array.isArray(record.chapters)
    ? record.chapters
        .map((item, index) => normalizeTranceChapter(item, index + 1, request))
        .filter((chapter): chapter is TranceChapter => chapter !== null)
        .map((chapter, index) => ({ ...chapter, number: index + 1 }))
    : [];
  const script = normalizeTranceScript(record.script) ?? rawChapters[0]?.script ?? null;
  return {
    version: 1,
    request,
    script,
    ...(rawChapters.length > 0 ? { chapters: rawChapters } : {}),
    runs: Array.isArray(record.runs) ? record.runs.map(normalizeRun).filter((run) => run !== null) : [],
    ...(readString(record.guideName).trim() ? { guideName: readString(record.guideName).trim().slice(0, 120) } : {}),
  };
}

/**
 * Canonical ordered chapters for a Script: returns stored `chapters` when present, or synthesizes Chapter 1 from
 * `state.script` for single-chapter and legacy scripts.
 */
export function tranceChapters(state: TranceState | null | undefined): TranceChapter[] {
  if (!state) return [];
  if (state.chapters && state.chapters.length > 0) return state.chapters;
  if (!state.script) return [];
  return [
    {
      id: "ch-1",
      number: 1,
      title: state.request.pitch?.title ?? "",
      notes: "",
      request: state.request,
      script: state.script,
    },
  ];
}

export function createTranceState(request: TranceRequest): TranceState {
  return { version: 1, request: normalizeTranceRequest(request), script: null, runs: [] };
}

export type TranceStage = "request" | "script" | "ready";

/** Where a session stands: no request yet, request but no script, or ready to play. */
export function tranceStage(state: TranceState | null): TranceStage {
  if (!state) return "request";
  return tranceChapters(state).length > 0 ? "ready" : "script";
}

/** Keeps the last runs only; older ones say nothing new. */
export const TRANCE_RUN_LIMIT = 20;

export function withTranceRun(state: TranceState, run: TranceAfter): TranceState {
  const normalized = normalizeRun(run);
  if (!normalized) return state;
  return { ...state, runs: [normalized, ...state.runs].slice(0, TRANCE_RUN_LIMIT) };
}
