import {
  createRegexScriptSchema,
  type CreateRegexScriptInput,
} from "../../../../engine/contracts/schemas/regex.schema";
import type { RegexPlacement } from "../../../../engine/contracts/types/regex";
import { isRecord } from "../../../../engine/generation/runtime-records";
import {
  isRegexApplyMode,
  regexApplyModeFromSillyTavern,
  regexScriptApplyMode,
} from "../../../../engine/shared/regex/regex-apply-mode";
import { regexScriptTargetCharacterIds } from "./regex-script-filter";

const NUMERIC_PLACEMENT_MAP: Record<number, RegexPlacement> = {
  1: "user_input",
  2: "ai_output",
};

export interface RegexScriptImportWriteResult {
  total: number;
  created: number;
  skipped: number;
  failed: number;
  pending: number;
}

class RegexScriptImportWriteError extends Error {
  readonly result: RegexScriptImportWriteResult;

  constructor(message: string, result: RegexScriptImportWriteResult, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "RegexScriptImportWriteError";
    this.result = result;
  }
}

type RegexScriptSignatureSource = {
  name?: unknown;
  findRegex?: unknown;
  replaceString?: unknown;
  flags?: unknown;
  placement?: unknown;
  trimStrings?: unknown;
  applyMode?: unknown;
  promptOnly?: unknown;
  characterId?: string | null;
  targetCharacterIds?: unknown;
  minDepth?: unknown;
  maxDepth?: unknown;
};

function parseDelimitedRegex(value: unknown): { findRegex: unknown; flags?: string } {
  if (typeof value !== "string") return { findRegex: value };
  const match = value.match(/^\/(.+)\/([gimsuy]*)$/s);
  if (match) {
    return { findRegex: match[1]!, flags: match[2]! };
  }
  return { findRegex: value };
}

function normalizePlacement(raw: unknown): unknown {
  if (raw === undefined || raw === null) return ["ai_output"];
  if (!Array.isArray(raw)) return raw;
  const mapped: RegexPlacement[] = [];
  for (const entry of raw) {
    if (entry === "ai_output" || entry === "user_input") {
      if (!mapped.includes(entry)) mapped.push(entry);
    } else if (typeof entry === "number" && entry in NUMERIC_PLACEMENT_MAP) {
      const value = NUMERIC_PLACEMENT_MAP[entry]!;
      if (!mapped.includes(value)) mapped.push(value);
    }
  }
  return mapped.length > 0 ? mapped : ["ai_output"];
}

function normalizeSingleEntry(raw: unknown, index: number): CreateRegexScriptInput {
  if (!isRecord(raw)) {
    throw new Error(`Invalid regex script entry at index ${index}`);
  }

  const name =
    typeof raw.name === "string"
      ? raw.name
      : typeof raw.scriptName === "string"
        ? raw.scriptName
        : `Imported Regex ${index + 1}`;

  const { findRegex, flags: parsedFlags } = parseDelimitedRegex(raw.findRegex);
  const explicitFlags = typeof raw.flags === "string" && raw.flags.length > 0 ? raw.flags : undefined;
  const flags = explicitFlags ?? parsedFlags ?? "gi";

  const enabled =
    typeof raw.enabled === "boolean" ? raw.enabled : typeof raw.disabled === "boolean" ? !raw.disabled : true;

  const applyMode = isRegexApplyMode(raw.applyMode) ? raw.applyMode : regexApplyModeFromSillyTavern(raw);
  const targetCharacterIds = regexScriptTargetCharacterIds({
    characterId: typeof raw.characterId === "string" ? raw.characterId : null,
    targetCharacterIds: raw.targetCharacterIds,
  });

  return createRegexScriptSchema.parse({
    name,
    enabled,
    findRegex,
    replaceString: raw.replaceString === undefined ? "" : raw.replaceString,
    trimStrings: raw.trimStrings === undefined ? [] : raw.trimStrings,
    placement: normalizePlacement(raw.placement),
    flags,
    promptOnly: applyMode === "prompt",
    applyMode,
    order: raw.order === undefined ? 0 : raw.order,
    minDepth: raw.minDepth === undefined ? null : raw.minDepth,
    maxDepth: raw.maxDepth === undefined ? null : raw.maxDepth,
    characterId: targetCharacterIds[0] ?? null,
    targetCharacterIds,
  });
}

export function parseRegexScriptImportPayloads(parsed: unknown): CreateRegexScriptInput[] {
  const entries = Array.isArray(parsed) ? parsed : isRecord(parsed) ? [parsed] : [];
  if (entries.length === 0) {
    throw new Error("No regex scripts found in file");
  }
  return entries.map((entry, index) => normalizeSingleEntry(entry, index));
}

function regexScriptSignature(script: RegexScriptSignatureSource): string {
  const placement = Array.isArray(script.placement)
    ? [...script.placement].filter((p): p is string => typeof p === "string").sort()
    : [];
  const trimStrings = Array.isArray(script.trimStrings)
    ? script.trimStrings.filter((t): t is string => typeof t === "string")
    : [];
  const targetCharacterIds = regexScriptTargetCharacterIds(script).sort();

  return JSON.stringify({
    name: typeof script.name === "string" ? script.name.trim() : "",
    findRegex: typeof script.findRegex === "string" ? script.findRegex : "",
    replaceString: typeof script.replaceString === "string" ? script.replaceString : "",
    flags: typeof script.flags === "string" ? script.flags : "gi",
    placement,
    trimStrings,
    applyMode: regexScriptApplyMode(script),
    targetCharacterIds,
    minDepth: typeof script.minDepth === "number" ? script.minDepth : null,
    maxDepth: typeof script.maxDepth === "number" ? script.maxDepth : null,
  });
}

export function formatRegexScriptImportResult(result: RegexScriptImportWriteResult): string {
  const parts: string[] = [];
  if (result.created > 0) {
    parts.push(`Imported ${result.created} regex ${result.created === 1 ? "script" : "scripts"}`);
  }
  if (result.skipped > 0) {
    parts.push(`skipped ${result.skipped} duplicate${result.skipped === 1 ? "" : "s"}`);
  }
  if (result.failed > 0) {
    parts.push(`${result.failed} failed`);
  }
  if (result.pending > 0) {
    parts.push(`${result.pending} not attempted`);
  }
  if (parts.length === 0) return "No regex scripts imported.";
  return `${parts.join(", ")}.`;
}

export function reconcileRegexScriptImportPendingSignatures(
  pendingSignatures: Set<string>,
  observedScripts: readonly RegexScriptSignatureSource[],
): void {
  if (pendingSignatures.size === 0 || observedScripts.length === 0) return;
  for (const script of observedScripts) {
    pendingSignatures.delete(regexScriptSignature(script));
  }
}

export async function writeRegexScriptImportPayloads({
  payloads,
  existingScripts = [],
  pendingSignatures,
  create,
}: {
  payloads: readonly CreateRegexScriptInput[];
  existingScripts?: readonly RegexScriptSignatureSource[];
  pendingSignatures?: Set<string>;
  create: (payload: CreateRegexScriptInput) => Promise<unknown>;
}): Promise<RegexScriptImportWriteResult> {
  const knownSignatures = new Set<string>();
  for (const script of existingScripts) {
    knownSignatures.add(regexScriptSignature(script));
  }
  if (pendingSignatures) {
    for (const signature of pendingSignatures) {
      knownSignatures.add(signature);
    }
  }

  const total = payloads.length;
  let created = 0;
  let skipped = 0;

  for (let index = 0; index < payloads.length; index += 1) {
    const payload = payloads[index]!;
    const signature = regexScriptSignature(payload);
    if (knownSignatures.has(signature)) {
      skipped += 1;
      continue;
    }

    try {
      await create(payload);
      created += 1;
      knownSignatures.add(signature);
      pendingSignatures?.add(signature);
    } catch (error) {
      const result: RegexScriptImportWriteResult = {
        total,
        created,
        skipped,
        failed: 1,
        pending: total - (index + 1),
      };
      const reason = error instanceof Error && error.message ? error.message : "Failed to import regex script";
      throw new RegexScriptImportWriteError(`${formatRegexScriptImportResult(result)} (${reason})`, result, error);
    }
  }

  return { total, created, skipped, failed: 0, pending: 0 };
}
