import { useCallback, useMemo } from "react";
import type { RegexPlacement } from "../../../engine/contracts/types/regex";
import { boolish } from "../../../engine/generation/runtime-records";
import { regexScriptSurfaces } from "../../../engine/shared/regex/regex-apply-mode";
import { applyRegexScriptReplacement } from "../../../engine/shared/regex/regex-script-application";
import { useRegexScripts, type RegexScriptRow } from "./hooks/use-regex-scripts";
import { regexScriptTargetCharacterIds } from "./lib/regex-script-filter";

export type ScopedRegexMode = "disabled" | "exclusive" | "chat";

interface ApplyRegexOptions {
  depth?: number;
  resolveMacros?: (text: string) => string;
  scopedMode?: ScopedRegexMode;
  characterId?: string | null;
}

export function readScopedRegexMode(value: unknown): ScopedRegexMode {
  if (typeof value !== "string") return "chat";
  const normalized = value.trim().toLowerCase();
  if (normalized === "disabled" || normalized === "exclusive" || normalized === "chat") {
    return normalized;
  }
  return "chat";
}

type RegexSurfaceTarget = "aiDisplay" | "userDisplay" | "userInput" | "prompt";

function matchesDepth(script: RegexScriptRow, depth: number | undefined): boolean {
  if (typeof depth !== "number" || !Number.isFinite(depth)) return true;
  if (script.minDepth !== null && script.minDepth !== undefined && depth < script.minDepth) return false;
  if (script.maxDepth !== null && script.maxDepth !== undefined && depth > script.maxDepth) return false;
  return true;
}

function matchesScope(targetIds: readonly string[], scopedMode: ScopedRegexMode, characterId: string | null): boolean {
  if (targetIds.length === 0) return true;
  if (scopedMode === "disabled") return false;
  if (scopedMode === "exclusive") {
    return Boolean(characterId && targetIds.includes(characterId));
  }
  return true;
}

function matchesSurface(script: RegexScriptRow, characterScoped: boolean, target: RegexSurfaceTarget): boolean {
  const surfaces = regexScriptSurfaces(script, characterScoped);
  switch (target) {
    case "aiDisplay":
      return surfaces.display;
    case "userDisplay":
      return surfaces.display && !surfaces.savedMessage;
    case "userInput":
      return surfaces.savedMessage;
    case "prompt":
      return surfaces.prompt;
  }
}

function applyScripts(
  scripts: readonly RegexScriptRow[],
  text: string,
  placement: RegexPlacement,
  target: RegexSurfaceTarget,
  options?: ApplyRegexOptions,
): string {
  if (!text || scripts.length === 0) return text;
  const scopedMode = options?.scopedMode ?? "chat";
  const characterId =
    typeof options?.characterId === "string" && options.characterId.trim() ? options.characterId.trim() : null;

  let result = text;
  for (const script of scripts) {
    if (!boolish(script.enabled, false)) continue;
    if (!Array.isArray(script.placement) || !script.placement.includes(placement)) continue;
    if (!matchesDepth(script, options?.depth)) continue;

    const targetIds = regexScriptTargetCharacterIds(script);
    const characterScoped = targetIds.length > 0;
    if (!matchesScope(targetIds, scopedMode, characterId)) continue;
    if (!matchesSurface(script, characterScoped, target)) continue;

    try {
      const pattern = options?.resolveMacros ? options.resolveMacros(script.findRegex) : script.findRegex;
      if (!pattern) continue;
      const regex = new RegExp(pattern, script.flags || "gi");
      result = applyRegexScriptReplacement(
        result,
        regex,
        script.replaceString ?? "",
        Array.isArray(script.trimStrings) ? script.trimStrings : [],
        options?.resolveMacros,
      );
    } catch {
      // Skip invalid regex patterns without interrupting rendering or submission.
    }
  }
  return result;
}

export function useApplyRegex(characterIds?: string[]) {
  const { data: scripts } = useRegexScripts(characterIds);

  const orderedScripts = useMemo(() => {
    if (!scripts?.length) return [] as RegexScriptRow[];
    return [...scripts].sort((a, b) => (a.order ?? a.sortOrder ?? 0) - (b.order ?? b.sortOrder ?? 0));
  }, [scripts]);

  const applyToAIOutput = useCallback(
    (text: string, options?: ApplyRegexOptions) =>
      applyScripts(orderedScripts, text, "ai_output", "aiDisplay", options),
    [orderedScripts],
  );

  const applyToUserDisplay = useCallback(
    (text: string, options?: ApplyRegexOptions) =>
      applyScripts(orderedScripts, text, "user_input", "userDisplay", options),
    [orderedScripts],
  );

  const applyToUserInput = useCallback(
    (text: string, options?: ApplyRegexOptions) =>
      applyScripts(orderedScripts, text, "user_input", "userInput", options),
    [orderedScripts],
  );

  const applyPromptOnly = useCallback(
    (text: string, placementOrOptions?: RegexPlacement | ApplyRegexOptions, maybeOptions?: ApplyRegexOptions) => {
      const placement: RegexPlacement =
        placementOrOptions === "ai_output" || placementOrOptions === "user_input" ? placementOrOptions : "ai_output";
      const options = placementOrOptions && typeof placementOrOptions === "object" ? placementOrOptions : maybeOptions;
      return applyScripts(orderedScripts, text, placement, "prompt", options);
    },
    [orderedScripts],
  );

  return {
    applyToAIOutput,
    applyToUserDisplay,
    applyToUserInput,
    applyPromptOnly,
  };
}
