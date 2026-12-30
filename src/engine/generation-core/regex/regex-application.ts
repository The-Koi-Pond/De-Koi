import { regexScriptSurfaces } from "../../shared/regex/regex-apply-mode";
import { applyRegexScriptReplacement } from "../../shared/regex/regex-script-application";

export interface RegexMessageLike {
  role: string;
  content: string;
  contextKind?: string;
  contextSegments?: Array<{
    role?: string;
    content: string;
    images?: string[];
    contextKind?: string;
    contextPriority?: number;
    displayName?: string;
  }>;
}

interface ApplyRegexScriptsOptions {
  resolveMacros?: (value: string) => string;
  targetCharacterId?: string | null;
}

function isTruthyFlag(value: unknown): boolean {
  return value === true || value === "true" || value === 1 || value === "1";
}

function parseStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        return parsed
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter(Boolean);
      }
    } catch {
      return [trimmed];
    }
  }
  return [];
}

function parseNullableDepth(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function targetCharacterIdsForScript(script: Record<string, unknown>): string[] {
  const ids = new Set<string>();
  if (typeof script.characterId === "string" && script.characterId.trim()) {
    ids.add(script.characterId.trim());
  }
  for (const id of parseStringArray(script.targetCharacterIds)) {
    ids.add(id);
  }
  return [...ids];
}

export function applyRegexScriptsToPromptMessages(
  messages: RegexMessageLike[],
  scripts: ReadonlyArray<Record<string, unknown>>,
  options?: ApplyRegexScriptsOptions,
): void {
  if (messages.length === 0 || scripts.length === 0) return;

  const activeTargetCharacterId =
    typeof options?.targetCharacterId === "string" && options.targetCharacterId.trim()
      ? options.targetCharacterId.trim()
      : null;

  interface PreparedScript {
    regex: RegExp;
    replaceString: string;
    trimStrings: string[];
    placement: Set<string>;
    minDepth: number | null;
    maxDepth: number | null;
  }

  const prepared: PreparedScript[] = [];

  for (const script of scripts) {
    if (!isTruthyFlag(script.enabled)) continue;

    const targetIds = targetCharacterIdsForScript(script);
    const characterScoped = targetIds.length > 0;
    if (!regexScriptSurfaces(script, characterScoped).prompt) continue;

    if (characterScoped && (!activeTargetCharacterId || !targetIds.includes(activeTargetCharacterId))) {
      continue;
    }

    const placement = new Set(parseStringArray(script.placement));
    if (placement.size === 0) continue;

    const rawPattern = typeof script.findRegex === "string" ? script.findRegex : "";
    if (!rawPattern) continue;

    const pattern = options?.resolveMacros ? options.resolveMacros(rawPattern) : rawPattern;
    if (!pattern) continue;

    const flags = typeof script.flags === "string" && script.flags.trim() ? script.flags.trim() : "gi";
    let regex: RegExp;
    try {
      regex = new RegExp(pattern, flags);
    } catch {
      continue;
    }

    prepared.push({
      regex,
      replaceString: typeof script.replaceString === "string" ? script.replaceString : "",
      trimStrings: parseStringArray(script.trimStrings),
      placement,
      minDepth: parseNullableDepth(script.minDepth),
      maxDepth: parseNullableDepth(script.maxDepth),
    });
  }

  if (prepared.length === 0) return;

  const totalMessages = messages.length;

  for (let index = 0; index < totalMessages; index += 1) {
    const message = messages[index]!;
    if (message.contextKind !== "history") continue;

    const placementKey = message.role === "user" ? "user_input" : message.role === "assistant" ? "ai_output" : null;
    if (!placementKey) continue;

    const depth = totalMessages - 1 - index;
    const original = message.content;
    let updated = original;

    for (const script of prepared) {
      if (!script.placement.has(placementKey)) continue;
      if (script.minDepth !== null && depth < script.minDepth) continue;
      if (script.maxDepth !== null && depth > script.maxDepth) continue;

      script.regex.lastIndex = 0;
      updated = applyRegexScriptReplacement(
        updated,
        script.regex,
        script.replaceString,
        script.trimStrings,
        options?.resolveMacros,
      );
    }

    if (updated !== original) {
      message.content = updated;
      if (message.contextSegments?.length) {
        if (message.contextSegments.length === 1) {
          message.contextSegments = [{ ...message.contextSegments[0]!, content: updated }];
        } else {
          delete message.contextSegments;
        }
      }
    }
  }
}
