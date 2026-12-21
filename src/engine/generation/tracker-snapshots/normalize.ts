import type { CharacterStat, PresentCharacter, TrackerState } from "../../contracts/types/tracker-state";
import { clonePlayerStats, parseStat } from "../../shared/tracker-state/player-stats";
import {
  filterPlayerPersonaPresentCharacters,
  type TrackerPersonaIdentity,
} from "../../shared/tracker-state/present-character-filter";
import { normalizeTrackerStateTrackerRows } from "../../shared/tracker-state/tracker-row-ids";
import { boolish, isRecord, nowIso, parseRecord, readNonNegativeInteger, readString } from "../runtime-records";

export const WORLD_STATE_FIELDS = ["date", "time", "location", "weather", "temperature"] as const;
export type WorldStateField = (typeof WORLD_STATE_FIELDS)[number];

const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isUnsafeObjectKey(key: string): boolean {
  return FORBIDDEN_OBJECT_KEYS.has(key) || key in Object.prototype;
}

export function normalizeOptionalText(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

export function normalizeManualOverrides(value: unknown): Record<string, string> | null {
  const record = parseRecord(value);
  const overrides: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(record)) {
    const key = rawKey.trim();
    if (!key || isUnsafeObjectKey(key)) continue;
    const text = normalizeOptionalText(rawValue);
    if (text) {
      overrides[key] = text;
    }
  }
  return Object.keys(overrides).length > 0 ? overrides : null;
}

function parseCustomFields(value: unknown): Record<string, string> {
  const record = parseRecord(value);
  const result: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(record)) {
    const key = rawKey.trim();
    if (!key || isUnsafeObjectKey(key)) continue;
    const text = normalizeOptionalText(rawValue);
    if (text !== null) {
      result[key] = text;
    }
  }
  return result;
}

function finiteNumberOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function parsePresentCharacter(value: unknown): PresentCharacter | null {
  const record = parseRecord(value);
  const name = readString(record.name).trim();
  if (!name) return null;

  const avatarPath = normalizeOptionalText(record.avatarPath);
  const portraitFocusX = finiteNumberOrUndefined(record.portraitFocusX);
  const portraitFocusY = finiteNumberOrUndefined(record.portraitFocusY);
  const portraitZoom = finiteNumberOrUndefined(record.portraitZoom);
  const stats = Array.isArray(record.stats)
    ? record.stats.map(parseStat).filter((stat): stat is CharacterStat => stat !== null)
    : [];

  return {
    characterId: readString(record.characterId).trim() || name,
    name,
    emoji: readString(record.emoji).trim() || "*",
    mood: readString(record.mood).trim() || "neutral",
    appearance: normalizeOptionalText(record.appearance),
    outfit: normalizeOptionalText(record.outfit),
    ...(avatarPath !== null ? { avatarPath } : {}),
    ...(portraitFocusX !== undefined ? { portraitFocusX } : {}),
    ...(portraitFocusY !== undefined ? { portraitFocusY } : {}),
    ...(portraitZoom !== undefined ? { portraitZoom } : {}),
    customFields: parseCustomFields(record.customFields),
    stats,
    thoughts: normalizeOptionalText(record.thoughts),
  };
}

export function parsePresentCharacters(value: unknown, persona?: TrackerPersonaIdentity | null): PresentCharacter[] {
  if (!Array.isArray(value)) return [];
  const rows = value.filter(isRecord);
  const filtered = filterPlayerPersonaPresentCharacters(rows, persona);
  return filtered.map(parsePresentCharacter).filter((character): character is PresentCharacter => character !== null);
}

export function normalizeTrackerSnapshot(
  raw: unknown,
  chatId: string,
  target?: { messageId: string; swipeIndex: number } | null,
): TrackerState {
  const record = parseRecord(raw);
  const manualOverrides = normalizeManualOverrides(record.manualOverrides);
  const rawPlayerStats = record.playerStats;
  const playerStats =
    rawPlayerStats !== null && rawPlayerStats !== undefined && Object.keys(parseRecord(rawPlayerStats)).length > 0
      ? clonePlayerStats(rawPlayerStats)
      : null;
  const personaStats = Array.isArray(record.personaStats)
    ? record.personaStats.map(parseStat).filter((stat): stat is CharacterStat => stat !== null)
    : null;
  const recentEvents = Array.isArray(record.recentEvents)
    ? record.recentEvents.map((entry) => readString(entry).trim()).filter(Boolean)
    : [];

  const state: TrackerState = {
    id: readString(record.id).trim(),
    chatId: readString(record.chatId).trim() || chatId,
    messageId: target ? readString(target.messageId).trim() : readString(record.messageId).trim(),
    swipeIndex: target ? readNonNegativeInteger(target.swipeIndex, 0) : readNonNegativeInteger(record.swipeIndex, 0),
    date: manualOverrides?.date ?? normalizeOptionalText(record.date),
    time: manualOverrides?.time ?? normalizeOptionalText(record.time),
    location: manualOverrides?.location ?? normalizeOptionalText(record.location),
    weather: manualOverrides?.weather ?? normalizeOptionalText(record.weather),
    temperature: manualOverrides?.temperature ?? normalizeOptionalText(record.temperature),
    presentCharacters: parsePresentCharacters(record.presentCharacters),
    recentEvents,
    playerStats,
    personaStats,
    committed: boolish(record.committed, false),
    manualOverrides,
    createdAt: readString(record.createdAt).trim() || nowIso(),
  };

  return normalizeTrackerStateTrackerRows(state);
}
