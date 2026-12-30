import type { StorageGateway } from "../capabilities/storage";
import { regexScriptSurfaces } from "../shared/regex/regex-apply-mode";
import { applyRegexScriptReplacement } from "../shared/regex/regex-script-application";
import { boolish, bySortOrder, isRecord, readString, stringArray, type JsonRecord } from "./runtime-records";

type RuntimeRegexPlacement = "user_input" | "ai_output";

interface RuntimeRegexOptions {
  targetCharacterId?: string | null;
  chatCharacterIds?: readonly string[] | null;
}

const VALID_REGEX_FLAGS = new Set(["d", "g", "i", "m", "s", "u", "v", "y"]);

function sanitizeRegexFlags(rawFlags: unknown): string {
  const flags = readString(rawFlags);
  if (!flags) return "";
  const seen = new Set<string>();
  let sanitized = "";
  for (const ch of flags) {
    if (VALID_REGEX_FLAGS.has(ch) && !seen.has(ch)) {
      seen.add(ch);
      sanitized += ch;
    }
  }
  return sanitized;
}

export async function loadRuntimeRegexScripts(storage: StorageGateway): Promise<JsonRecord[]> {
  const rows = await storage.list<JsonRecord>("regex-scripts");
  return rows.filter(isRecord).sort(bySortOrder);
}

export function applyRuntimeRegexScriptSnapshot(
  scripts: readonly JsonRecord[],
  placement: RuntimeRegexPlacement,
  input: string,
  options?: RuntimeRegexOptions,
): string {
  if (!input) return input;
  const targetCharacterId = readString(options?.targetCharacterId).trim();
  const chatCharacterIds = Array.isArray(options?.chatCharacterIds)
    ? options.chatCharacterIds.map((id) => readString(id).trim()).filter((id) => id.length > 0)
    : [];
  let output = input;

  for (const script of scripts) {
    if (!isRecord(script)) continue;
    if (!boolish(script.enabled, false)) continue;

    const targetIds = [...stringArray(script.targetCharacterIds), ...stringArray(script.characterId)];
    if (!regexScriptSurfaces(script, targetIds.length > 0).savedMessage) continue;
    if (targetIds.length > 0) {
      const matchesTarget = targetCharacterId
        ? targetIds.includes(targetCharacterId)
        : chatCharacterIds.some((id) => targetIds.includes(id));
      if (!matchesTarget) continue;
    }
    if (!stringArray(script.placement).includes(placement)) continue;

    const findRegex = readString(script.findRegex);
    if (!findRegex) continue;

    try {
      const re = new RegExp(findRegex, sanitizeRegexFlags(script.flags));
      const replaceString = readString(script.replaceString);
      output = applyRegexScriptReplacement(output, re, replaceString, stringArray(script.trimStrings));
    } catch {
      // Skip invalid regular expressions.
    }
  }

  return output;
}

/** @public */
export async function applyRuntimeRegexScripts(
  storage: StorageGateway,
  placement: RuntimeRegexPlacement,
  input: string,
  options?: RuntimeRegexOptions,
): Promise<string> {
  if (!input) return input;
  const scripts = await loadRuntimeRegexScripts(storage);
  return applyRuntimeRegexScriptSnapshot(scripts, placement, input, options);
}
