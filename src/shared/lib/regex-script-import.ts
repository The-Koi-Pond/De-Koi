import { createRegexScriptSchema } from "../../engine/contracts/schemas/regex.schema";
import { regexApplyModeFromSillyTavern } from "../../engine/shared/regex/regex-apply-mode";
import { isPatternSafe } from "../../engine/shared/regex/regex-safety";
import { isRecord } from "../../engine/shared/value-readers";
import { storageApi } from "../api/storage-api";

type RegexPlacement = "ai_output" | "user_input";

const SILLYTAVERN_PLACEMENT_MAP: Record<number, RegexPlacement> = {
  1: "user_input",
  2: "ai_output",
};

function parseCharacterDataRecord(character: unknown): Record<string, unknown> | null {
  if (!isRecord(character)) return null;
  const rawData = character.data;
  if (typeof rawData === "string") {
    try {
      const parsed: unknown = JSON.parse(rawData);
      return isRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return isRecord(rawData) ? rawData : null;
}

function parseRegexLiteral(raw: string, fallbackFlags: string): { pattern: string; flags: string } {
  const match = raw.match(/^\/(.+)\/([gimsuy]*)$/s);
  if (match) {
    return {
      pattern: match[1] ?? "",
      flags: match[2] || "g",
    };
  }
  return {
    pattern: raw,
    flags: fallbackFlags,
  };
}

function mapSillyTavernPlacement(rawPlacement: unknown): RegexPlacement[] {
  const placements: RegexPlacement[] = [];
  if (Array.isArray(rawPlacement)) {
    for (const item of rawPlacement) {
      const mapped =
        typeof item === "number"
          ? SILLYTAVERN_PLACEMENT_MAP[item]
          : item === "user_input" || item === "ai_output"
            ? item
            : undefined;
      if (mapped && !placements.includes(mapped)) {
        placements.push(mapped);
      }
    }
  }
  return placements.length > 0 ? placements : ["user_input", "ai_output"];
}

function readOptionalInt(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : null;
}

function readEnabled(entry: Record<string, unknown>): boolean {
  if (typeof entry.disabled === "boolean") return !entry.disabled;
  if (typeof entry.enabled === "boolean") return entry.enabled;
  return true;
}

export async function importRegexScriptsForCharacter(importResult: {
  characterId?: string;
  character?: { data?: Record<string, unknown> } | unknown;
}): Promise<number> {
  const rawCharacterId =
    typeof importResult.characterId === "string" && importResult.characterId.trim()
      ? importResult.characterId.trim()
      : isRecord(importResult.character) &&
          typeof importResult.character.id === "string" &&
          importResult.character.id.trim()
        ? importResult.character.id.trim()
        : null;

  if (!rawCharacterId) return 0;

  const data = parseCharacterDataRecord(importResult.character);
  const extensions = data && isRecord(data.extensions) ? data.extensions : null;
  const rawScripts = extensions?.regex_scripts;
  if (!Array.isArray(rawScripts) || rawScripts.length === 0) return 0;

  const tasks: Promise<unknown>[] = [];

  for (let index = 0; index < rawScripts.length; index += 1) {
    const entry = rawScripts[index];
    if (!isRecord(entry)) continue;

    const rawFindRegex = typeof entry.findRegex === "string" ? entry.findRegex.trim() : "";
    if (!rawFindRegex) continue;

    const fallbackFlags = typeof entry.flags === "string" && entry.flags.trim() ? entry.flags.trim() : "gi";
    const { pattern, flags } = parseRegexLiteral(rawFindRegex, fallbackFlags);
    if (!pattern || !isPatternSafe(pattern)) continue;

    const rawName =
      typeof entry.scriptName === "string" && entry.scriptName.trim()
        ? entry.scriptName.trim()
        : typeof entry.name === "string" && entry.name.trim()
          ? entry.name.trim()
          : `Regex Script ${index + 1}`;
    const name = rawName.slice(0, 200);
    const applyMode = regexApplyModeFromSillyTavern(entry);
    const placement = mapSillyTavernPlacement(entry.placement);
    const trimStrings = Array.isArray(entry.trimStrings)
      ? entry.trimStrings.filter((value): value is string => typeof value === "string")
      : [];

    try {
      const payload = createRegexScriptSchema.parse({
        characterId: rawCharacterId,
        targetCharacterIds: [rawCharacterId],
        name,
        enabled: readEnabled(entry),
        findRegex: pattern,
        replaceString: typeof entry.replaceString === "string" ? entry.replaceString : "",
        trimStrings,
        placement,
        flags,
        promptOnly: applyMode === "prompt",
        applyMode,
        order: readOptionalInt(entry.order) ?? index,
        minDepth: readOptionalInt(entry.minDepth),
        maxDepth: readOptionalInt(entry.maxDepth),
      });
      tasks.push(storageApi.create("regex-scripts", payload));
    } catch {
      continue;
    }
  }

  if (tasks.length === 0) return 0;

  const settled = await Promise.allSettled(tasks);
  return settled.filter((result) => result.status === "fulfilled").length;
}
