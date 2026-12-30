import { characterDataSchema, characterExtensionsSchema } from "../../../../engine/contracts/schemas/character.schema";
import type {
  CharacterBook,
  CharacterCardVersion,
  CharacterData,
  CharacterExtensions,
  RPGStatsConfig,
} from "../../../../engine/contracts/types/character";
import { isRecord, readString } from "../../../../engine/shared/value-readers";
import { formatTextQuotes, type QuoteFormat } from "../../../../shared/lib/dialogue-quotes";

export type VersionCompareFieldKey =
  | "name"
  | "description"
  | "personality"
  | "backstory"
  | "appearance"
  | "scenario"
  | "first_mes"
  | "alternate_greetings"
  | "mes_example"
  | "system_prompt"
  | "post_history_instructions"
  | "creator_notes"
  | "tags";

export const VERSION_COMPARE_FIELDS: ReadonlyArray<{ key: VersionCompareFieldKey; label: string }> = [
  { key: "name", label: "Name" },
  { key: "description", label: "Description" },
  { key: "personality", label: "Personality" },
  { key: "backstory", label: "Backstory" },
  { key: "appearance", label: "Appearance" },
  { key: "scenario", label: "Scenario" },
  { key: "first_mes", label: "First Message" },
  { key: "alternate_greetings", label: "Alternate Greetings" },
  { key: "mes_example", label: "Example Dialogue" },
  { key: "system_prompt", label: "System Prompt" },
  { key: "post_history_instructions", label: "Post-History Instructions" },
  { key: "creator_notes", label: "Creator Notes" },
  { key: "tags", label: "Tags" },
];

export const DEFAULT_RPG_STATS: RPGStatsConfig = {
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

const QUOTE_FORMATTED_TEXT_FIELDS = new Set<keyof CharacterData>([
  "description",
  "personality",
  "scenario",
  "first_mes",
  "mes_example",
  "system_prompt",
  "post_history_instructions",
]);

const STYLE_BLOCK_RE = /<style\b[^>]*>[\s\S]*?<\/style>/gi;

function formatQuotesPreservingStyleBlocks(value: string, quoteFormat: QuoteFormat): string {
  STYLE_BLOCK_RE.lastIndex = 0;
  let result = "";
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = STYLE_BLOCK_RE.exec(value)) !== null) {
    result += formatTextQuotes(value.slice(lastIndex, match.index), quoteFormat);
    result += match[0];
    lastIndex = match.index + match[0].length;
  }

  result += formatTextQuotes(value.slice(lastIndex), quoteFormat);
  return result;
}

export function formatCharacterEditorField<K extends keyof CharacterData>(
  key: K,
  value: CharacterData[K],
  quoteFormat: QuoteFormat,
): CharacterData[K] {
  if (key === "creator_notes" && typeof value === "string") {
    return formatQuotesPreservingStyleBlocks(value, quoteFormat) as CharacterData[K];
  }

  if (QUOTE_FORMATTED_TEXT_FIELDS.has(key) && typeof value === "string") {
    return formatTextQuotes(value, quoteFormat) as CharacterData[K];
  }

  if (key === "alternate_greetings" && Array.isArray(value)) {
    return value.map((greeting) =>
      typeof greeting === "string" ? formatTextQuotes(greeting, quoteFormat) : greeting,
    ) as CharacterData[K];
  }

  return value;
}

export function formatCharacterEditorExtension(key: string, value: unknown, quoteFormat: QuoteFormat): unknown {
  if ((key === "backstory" || key === "appearance") && typeof value === "string") {
    return formatTextQuotes(value, quoteFormat);
  }

  if (key === "depth_prompt" && isRecord(value) && typeof value.prompt === "string") {
    return {
      ...value,
      prompt: formatTextQuotes(value.prompt, quoteFormat),
    };
  }

  return value;
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function defaultCharacterExtensions(): CharacterExtensions {
  return {
    talkativeness: 0.5,
    fav: false,
    world: "",
    depth_prompt: { prompt: "", depth: 4, role: "system" },
    backstory: "",
    appearance: "",
  };
}

function normalizeCharacterExtensions(rawExtensions: unknown): CharacterExtensions {
  const source = isRecord(rawExtensions) ? rawExtensions : {};
  const parsed = characterExtensionsSchema.safeParse(source);
  if (parsed.success) {
    return parsed.data as CharacterExtensions;
  }

  const defaults = defaultCharacterExtensions();
  const depthPrompt = isRecord(source.depth_prompt) ? source.depth_prompt : {};
  const role =
    depthPrompt.role === "user" || depthPrompt.role === "assistant" || depthPrompt.role === "system"
      ? depthPrompt.role
      : defaults.depth_prompt.role;

  return {
    ...source,
    talkativeness:
      typeof source.talkativeness === "number" && Number.isFinite(source.talkativeness)
        ? Math.min(1, Math.max(0, source.talkativeness))
        : defaults.talkativeness,
    fav: typeof source.fav === "boolean" ? source.fav : defaults.fav,
    world: readString(source.world, defaults.world),
    depth_prompt: {
      prompt: readString(depthPrompt.prompt, defaults.depth_prompt.prompt),
      depth:
        typeof depthPrompt.depth === "number" && Number.isFinite(depthPrompt.depth) && depthPrompt.depth >= 0
          ? Math.trunc(depthPrompt.depth)
          : defaults.depth_prompt.depth,
      role,
    },
    backstory: readString(source.backstory, defaults.backstory),
    appearance: readString(source.appearance, defaults.appearance),
  };
}

export function normalizeCharacterEditorData(raw: unknown): CharacterData {
  let candidate: unknown = raw;
  if (typeof raw === "string") {
    try {
      candidate = JSON.parse(raw);
    } catch {
      candidate = {};
    }
  }

  const parsed = characterDataSchema.safeParse(candidate);
  if (parsed.success) {
    return parsed.data as CharacterData;
  }

  const record = isRecord(candidate) ? candidate : {};
  const characterBook = isRecord(record.character_book) ? (record.character_book as unknown as CharacterBook) : null;

  return {
    ...record,
    name: readString(record.name),
    description: readString(record.description),
    personality: readString(record.personality),
    scenario: readString(record.scenario),
    first_mes: readString(record.first_mes),
    mes_example: readString(record.mes_example),
    creator_notes: readString(record.creator_notes),
    system_prompt: readString(record.system_prompt),
    post_history_instructions: readString(record.post_history_instructions),
    tags: readStringArray(record.tags),
    creator: readString(record.creator),
    character_version: readString(record.character_version),
    alternate_greetings: readStringArray(record.alternate_greetings),
    extensions: normalizeCharacterExtensions(record.extensions),
    character_book: characterBook,
  };
}

export function getVersionFieldValue(
  data: CharacterData | Record<string, unknown> | null | undefined,
  key: VersionCompareFieldKey | string,
): string {
  if (!isRecord(data)) return "";

  if (key === "backstory" || key === "appearance") {
    const extensions = isRecord(data.extensions) ? data.extensions : null;
    return readString(extensions?.[key]);
  }

  if (key === "tags") {
    return readStringArray(data.tags).join(", ");
  }

  if (key === "alternate_greetings") {
    return readStringArray(data.alternate_greetings).join("\n\n---\n\n");
  }

  return readString(data[key]);
}

export function formatVersionTimestamp(timestamp: string | null | undefined): string {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  return date.toLocaleString();
}

export function getVersionTitle(version: Pick<CharacterCardVersion, "version" | "reason" | "source">): string {
  const versionText = readString(version.version).trim();
  if (versionText) {
    return /^[vV]/.test(versionText) ? versionText : `v${versionText}`;
  }
  const reasonText = readString(version.reason).trim();
  if (reasonText) return reasonText;
  return "Saved version";
}

export function initialCharacterEditorTab(
  data: Partial<Pick<CharacterData, "description" | "personality" | "scenario" | "first_mes">> | null | undefined,
): "description" | "metadata" {
  if (!data) return "metadata";
  const hasCoreText =
    readString(data.description).trim().length > 0 ||
    readString(data.personality).trim().length > 0 ||
    readString(data.scenario).trim().length > 0 ||
    readString(data.first_mes).trim().length > 0;
  return hasCoreText ? "metadata" : "description";
}
