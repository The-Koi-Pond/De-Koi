import type { Message } from "../../../../../../engine/contracts/types/chat";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function readFirstNonEmptyString(record: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

function readFirstFiniteNumber(record: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
  }
  return null;
}

function readTokenField(record: Record<string, unknown>, keys: readonly string[]): number | null {
  const direct = readFirstFiniteNumber(record, keys);
  if (direct !== null) return direct;
  const usage = asRecord(record.usage);
  if (!usage) return null;
  return readFirstFiniteNumber(usage, keys);
}

function resolveGenerationInfoRecords(message: Message): Record<string, unknown>[] {
  const records: Record<string, unknown>[] = [];
  const extra = asRecord(message.extra);
  const directExtra = asRecord(extra?.generationInfo);
  if (directExtra) records.push(directExtra);

  const snapshot = asRecord(extra?.generationPromptSnapshot);
  const snapshotInfo = asRecord(snapshot?.generationInfo);
  if (snapshotInfo) records.push(snapshotInfo);

  const messageLevel = asRecord((message as { generationInfo?: unknown }).generationInfo);
  if (messageLevel) records.push(messageLevel);

  return records;
}

export function formatGenerationLabel(
  message: Message,
  options: { showModelName: boolean; showTokenUsage: boolean },
): string | null {
  if (message.role === "user") return null;
  if (!options.showModelName && !options.showTokenUsage) return null;

  const records = resolveGenerationInfoRecords(message);
  if (records.length === 0) return null;

  const parts: string[] = [];

  if (options.showModelName) {
    for (const record of records) {
      const model = readFirstNonEmptyString(record, ["model", "modelName"]);
      if (model) {
        parts.push(model);
        break;
      }
    }
  }

  if (options.showTokenUsage) {
    let promptTokens: number | null = null;
    let completionTokens: number | null = null;
    let cachedPromptTokens: number | null = null;
    let cacheWriteTokens: number | null = null;
    let durationMs: number | null = null;

    for (const record of records) {
      promptTokens ??= readTokenField(record, [
        "tokensPrompt",
        "promptTokens",
        "prompt_tokens",
        "inputTokens",
        "input_tokens",
      ]);
      completionTokens ??= readTokenField(record, [
        "tokensCompletion",
        "completionTokens",
        "completion_tokens",
        "outputTokens",
        "output_tokens",
      ]);
      cachedPromptTokens ??= readTokenField(record, [
        "tokensCachedPrompt",
        "cachedPromptTokens",
        "cached_prompt_tokens",
        "cacheReadInputTokens",
        "cache_read_input_tokens",
      ]);
      cacheWriteTokens ??= readTokenField(record, [
        "tokensCacheWritePrompt",
        "cacheWritePromptTokens",
        "cache_write_prompt_tokens",
        "cacheCreationInputTokens",
        "cache_creation_input_tokens",
      ]);
      durationMs ??= readFirstFiniteNumber(record, ["durationMs", "duration_ms"]);
    }

    if (promptTokens !== null && completionTokens !== null) {
      parts.push(`${promptTokens} prompt + ${completionTokens} output tok`);
    } else if (promptTokens !== null) {
      parts.push(`${promptTokens} prompt tok`);
    } else if (completionTokens !== null) {
      parts.push(`${completionTokens} output tok`);
    }

    if (cachedPromptTokens !== null && cachedPromptTokens > 0) {
      parts.push(`cache hit ${cachedPromptTokens}`);
    }

    if (cacheWriteTokens !== null && cacheWriteTokens > 0) {
      parts.push(`cache write ${cacheWriteTokens}`);
    }

    if (durationMs !== null && durationMs > 0) {
      parts.push(`${(durationMs / 1000).toFixed(1)}s`);
    }
  }

  return parts.length > 0 ? parts.join(" · ") : null;
}

export function formatGenerationDuration(message: Message): string | null {
  if (message.role === "user") return null;

  const records = resolveGenerationInfoRecords(message);
  let durationMs: number | null = null;
  for (const record of records) {
    durationMs = readFirstFiniteNumber(record, ["durationMs", "duration_ms"]);
    if (durationMs !== null && durationMs > 0) break;
  }

  if (durationMs === null || durationMs <= 0) return null;

  const totalSeconds = durationMs / 1000;
  if (totalSeconds < 60) {
    return `${totalSeconds.toFixed(1)}s`;
  }

  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  if (seconds === 60) {
    return `${minutes + 1}m 00s`;
  }
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

export function formatMessageTime(isoDate: string): string {
  try {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}
