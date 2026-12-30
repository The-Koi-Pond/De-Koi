import { formatTextQuotes, type QuoteFormat } from "../../../../shared/lib/dialogue-quotes";
import { normalizeAvatarCropValue, parseAvatarCropJson, type AvatarCropValue } from "../../../../shared/lib/utils";
import { normalizePersonaTags } from "./persona-tags";

export interface AltDescriptionEntry {
  id: string;
  label: string;
  content: string;
  active: boolean;
}

export interface PersonaRPGStats {
  enabled: boolean;
  attributes: Array<{ name: string; value: number }>;
  hp: { value: number; max: number };
}

export interface PersonaStatsData {
  enabled: boolean;
  bars: Array<{ name: string; value: number; max: number; color: string }>;
  rpgStats?: PersonaRPGStats;
}

export interface PersonaFormData {
  name: string;
  comment: string;
  description: string;
  personality: string;
  scenario: string;
  backstory: string;
  appearance: string;
  nameColor: string;
  dialogueColor: string;
  boxColor: string;
  avatarCrop: AvatarCropValue | null;
  personaStats: PersonaStatsData;
  altDescriptions: AltDescriptionEntry[];
  tags: string[];
}

export interface PersonaSavePayload {
  name: string;
  comment: string;
  description: string;
  personality: string;
  scenario: string;
  backstory: string;
  appearance: string;
  nameColor: string;
  dialogueColor: string;
  boxColor: string;
  avatarCrop: string | null;
  personaStats: PersonaStatsData;
  altDescriptions: AltDescriptionEntry[];
  tags: string[];
}

export interface PersonaRow {
  id: string;
  name?: string | null;
  comment?: string | null;
  description?: string | null;
  personality?: string | null;
  scenario?: string | null;
  backstory?: string | null;
  appearance?: string | null;
  avatarPath?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  avatarCrop?: unknown;
  isActive?: boolean | string | null;
  nameColor?: string | null;
  dialogueColor?: string | null;
  boxColor?: string | null;
  personaStats?: unknown;
  altDescriptions?: unknown;
  tags?: unknown;
}

export const DEFAULT_RPG_STATS: PersonaRPGStats = {
  enabled: false,
  attributes: [
    { name: "STR", value: 10 },
    { name: "DEX", value: 10 },
    { name: "CON", value: 10 },
    { name: "INT", value: 10 },
    { name: "WIS", value: 10 },
    { name: "CHA", value: 10 },
  ],
  hp: { value: 100, max: 100 },
};

export const DEFAULT_PERSONA_STATS: PersonaStatsData = {
  enabled: false,
  bars: [
    { name: "Satiety", value: 100, max: 100, color: "#f59e0b" },
    { name: "Energy", value: 100, max: 100, color: "#22c55e" },
    { name: "Hygiene", value: 100, max: 100, color: "#3b82f6" },
    { name: "Mood", value: 100, max: 100, color: "#ec4899" },
  ],
  rpgStats: DEFAULT_RPG_STATS,
};

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function cloneDefaultRpgStats(): PersonaRPGStats {
  return {
    enabled: DEFAULT_RPG_STATS.enabled,
    attributes: DEFAULT_RPG_STATS.attributes.map((attribute) => ({ ...attribute })),
    hp: { ...DEFAULT_RPG_STATS.hp },
  };
}

function cloneDefaultPersonaStats(): PersonaStatsData {
  return {
    enabled: DEFAULT_PERSONA_STATS.enabled,
    bars: DEFAULT_PERSONA_STATS.bars.map((bar) => ({ ...bar })),
    rpgStats: cloneDefaultRpgStats(),
  };
}

function parseJsonValue(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function parseRpgStats(raw: unknown): PersonaRPGStats {
  const defaults = cloneDefaultRpgStats();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return defaults;
  }
  const record = raw as Record<string, unknown>;
  const rawHp =
    record.hp && typeof record.hp === "object" && !Array.isArray(record.hp)
      ? (record.hp as Record<string, unknown>)
      : null;

  const attributes = Array.isArray(record.attributes)
    ? record.attributes
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
        .map((item) => ({
          name: asString(item.name),
          value: asFiniteNumber(item.value, 10),
        }))
    : defaults.attributes;

  return {
    enabled: record.enabled === true,
    attributes,
    hp: {
      value: asFiniteNumber(rawHp?.value, defaults.hp.value),
      max: Math.max(1, asFiniteNumber(rawHp?.max, defaults.hp.max)),
    },
  };
}

function parsePersonaStats(raw: unknown): PersonaStatsData {
  const defaults = cloneDefaultPersonaStats();
  const parsed = parseJsonValue(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return defaults;
  }
  const record = parsed as Record<string, unknown>;
  const bars = Array.isArray(record.bars)
    ? record.bars
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
        .map((item) => ({
          name: asString(item.name),
          value: asFiniteNumber(item.value, 100),
          max: Math.max(1, asFiniteNumber(item.max, 100)),
          color: asString(item.color) || "#8b5cf6",
        }))
    : defaults.bars;

  return {
    enabled: record.enabled === true,
    bars,
    rpgStats: parseRpgStats(record.rpgStats),
  };
}

function parseAltDescriptions(raw: unknown): AltDescriptionEntry[] {
  const parsed = parseJsonValue(raw);
  if (!Array.isArray(parsed)) return [];

  return parsed
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item, index) => ({
      id: asString(item.id) || `alt-${index}`,
      label: asString(item.label),
      content: asString(item.content),
      active: item.active !== false,
    }));
}

function parseAvatarCrop(raw: unknown): AvatarCropValue | null {
  if (typeof raw === "string") return parseAvatarCropJson(raw);
  return normalizeAvatarCropValue(raw);
}

export function buildPersonaFormData(persona: PersonaRow): PersonaFormData {
  return {
    name: asString(persona.name),
    comment: asString(persona.comment),
    description: asString(persona.description),
    personality: asString(persona.personality),
    scenario: asString(persona.scenario),
    backstory: asString(persona.backstory),
    appearance: asString(persona.appearance),
    nameColor: asString(persona.nameColor),
    dialogueColor: asString(persona.dialogueColor),
    boxColor: asString(persona.boxColor),
    avatarCrop: parseAvatarCrop(persona.avatarCrop),
    personaStats: parsePersonaStats(persona.personaStats),
    altDescriptions: parseAltDescriptions(persona.altDescriptions),
    tags: normalizePersonaTags(persona.tags),
  };
}

export function buildPersonaSavePayload(formData: PersonaFormData, quoteFormat: QuoteFormat): PersonaSavePayload {
  return {
    name: formData.name,
    comment: formData.comment,
    description: formatTextQuotes(formData.description, quoteFormat),
    personality: formatTextQuotes(formData.personality, quoteFormat),
    scenario: formatTextQuotes(formData.scenario, quoteFormat),
    backstory: formatTextQuotes(formData.backstory, quoteFormat),
    appearance: formatTextQuotes(formData.appearance, quoteFormat),
    nameColor: formData.nameColor,
    dialogueColor: formData.dialogueColor,
    boxColor: formData.boxColor,
    avatarCrop: formData.avatarCrop ? JSON.stringify(formData.avatarCrop) : null,
    personaStats: formData.personaStats,
    altDescriptions: formData.altDescriptions.map((entry) => ({
      ...entry,
      content: formatTextQuotes(entry.content, quoteFormat),
    })),
    tags: normalizePersonaTags(formData.tags),
  };
}
