import type { TTSSource, TTSVoicesResponse } from "../../../../../engine/contracts/types/tts";
import { parseCharacterDisplayData } from "../../../../../shared/lib/character-display";

export type TTSVoiceOption = NonNullable<TTSVoicesResponse["voiceOptions"]>[number];

export interface TTSCharacterOption {
  id: string;
  name: string;
  label: string;
}

export interface TTSSourceDefaults {
  label: string;
  baseUrl: string;
  model: string;
  voice: string;
  idleText: string;
}

export type TTSSaveStatus = "idle" | "saving" | "saved" | "error";

export const TTS_SOURCE_DEFAULTS: Record<TTSSource, TTSSourceDefaults> = {
  openai: {
    label: "OpenAI-compatible",
    baseUrl: "https://api.openai.com/v1",
    model: "tts-1",
    voice: "alloy",
    idleText: "OpenAI-compatible TTS",
  },
  elevenlabs: {
    label: "ElevenLabs",
    baseUrl: "https://api.elevenlabs.io",
    model: "eleven_multilingual_v2",
    voice: "",
    idleText: "ElevenLabs TTS",
  },
  pockettts: {
    label: "PocketTTS",
    baseUrl: "http://localhost:8000",
    model: "pocket-tts",
    voice: "alba",
    idleText: "Local PocketTTS",
  },
};

export const TTS_SOURCE_OPTIONS: ReadonlyArray<{ value: TTSSource; label: string }> = [
  { value: "openai", label: TTS_SOURCE_DEFAULTS.openai.label },
  { value: "elevenlabs", label: TTS_SOURCE_DEFAULTS.elevenlabs.label },
  { value: "pockettts", label: TTS_SOURCE_DEFAULTS.pockettts.label },
];

export const ELEVENLABS_SUGGESTED_MODELS = [
  "eleven_v3",
  "eleven_multilingual_v2",
  "eleven_flash_v2_5",
  "eleven_turbo_v2_5",
  "eleven_flash_v2",
] as const;

export const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;
export const MIN_REQUEST_TIMEOUT_MS = 1_000;
export const MAX_REQUEST_TIMEOUT_MS = 1_800_000;

const DEFAULT_ELEVENLABS_MALE_NAMES = new Set<string>([
  "adam",
  "antoni",
  "arnold",
  "baxter",
  "bill",
  "brian",
  "callum",
  "caleb",
  "charlie",
  "chris",
  "clyde",
  "daniel",
  "darian",
  "dave",
  "drew",
  "eddie",
  "eldrin",
  "eric",
  "ethan",
  "fin",
  "finley",
  "george",
  "giovanni",
  "harry",
  "james",
  "jeremy",
  "joseph",
  "josh",
  "kaelen",
  "kellan",
  "lawrence",
  "liam",
  "michael",
  "patrick",
  "paul",
  "roger",
  "river",
  "ryan",
  "sam",
  "sawyer",
  "thomas",
  "warren",
  "will",
  "wyatt",
]);

const DEFAULT_ELEVENLABS_FEMALE_NAMES = new Set<string>([
  "alice",
  "alicia",
  "aria",
  "charlotte",
  "domi",
  "dorothy",
  "elli",
  "elara",
  "elowen",
  "emily",
  "florence",
  "freya",
  "gigi",
  "glinda",
  "grace",
  "jade",
  "jessica",
  "laura",
  "lily",
  "maisie",
  "matilda",
  "mimi",
  "nicole",
  "rachel",
  "river",
  "sarah",
  "serena",
  "talia",
]);

const FEMALE_GENDER_MARKER_PATTERN = /\b(?:female|feminine|woman|girl|lady)\b/i;
const MALE_GENDER_MARKER_PATTERN = /\b(?:male|masculine|man|boy|gentleman)\b/i;

export function normalizeRequestTimeoutMs(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_REQUEST_TIMEOUT_MS;
  return Math.min(MAX_REQUEST_TIMEOUT_MS, Math.max(MIN_REQUEST_TIMEOUT_MS, Math.round(value)));
}

/** Canonical scheme+host+port origin string for detecting TTS endpoint origin changes. */
export function urlOriginKey(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).origin.toLowerCase();
  } catch {
    return null;
  }
}

export function haveSameStringSet(left: readonly string[], right: readonly string[]): boolean {
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  if (leftSet.size !== rightSet.size) return false;
  for (const item of leftSet) {
    if (!rightSet.has(item)) return false;
  }
  return true;
}

export function formatVoiceOptionLabel(option: Pick<TTSVoiceOption, "id" | "name">): string {
  return option.name === option.id ? option.id : `${option.name} (${option.id})`;
}

function normalizeMetadataText(option: TTSVoiceOption): string {
  const parts: string[] = [option.name, option.id, option.description ?? "", option.category ?? ""];
  if (option.labels && typeof option.labels === "object") {
    for (const [key, value] of Object.entries(option.labels)) {
      if (value === null || value === undefined) continue;
      parts.push(key, String(value));
    }
  }
  return parts
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function inferElevenLabsVoiceGender(option: TTSVoiceOption): "male" | "female" | "unknown" {
  const metadataText = normalizeMetadataText(option);
  if (FEMALE_GENDER_MARKER_PATTERN.test(metadataText)) return "female";
  if (MALE_GENDER_MARKER_PATTERN.test(metadataText)) return "male";
  return "unknown";
}

export function matchesElevenLabsGender(option: TTSVoiceOption, gender: "male" | "female"): boolean {
  const metadataGender = inferElevenLabsVoiceGender(option);
  if (metadataGender !== "unknown") return metadataGender === gender;

  const nameTokens = option.name
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
  const defaultNames = gender === "male" ? DEFAULT_ELEVENLABS_MALE_NAMES : DEFAULT_ELEVENLABS_FEMALE_NAMES;
  return nameTokens.some((token) => defaultNames.has(token));
}

export function buildCharacterOptions(
  summaries: ReadonlyArray<{ id?: string | null; data?: unknown; comment?: string | null }> | undefined,
): TTSCharacterOption[] {
  if (!summaries?.length) return [];

  const options: TTSCharacterOption[] = [];
  for (const entry of summaries) {
    if (!entry.id) continue;
    const { name, comment } = parseCharacterDisplayData({ data: entry.data, comment: entry.comment });
    options.push({
      id: entry.id,
      name,
      label: comment ? `${name} — ${comment}` : name,
    });
  }

  return options.sort((left, right) => left.name.localeCompare(right.name));
}
