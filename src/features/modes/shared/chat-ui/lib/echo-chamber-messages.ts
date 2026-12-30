export type EchoMessage = {
  characterName: string;
  reaction: string;
  timestamp: number;
};

export function readEchoRecord(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function readEchoText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readEchoTimestamp(record: Record<string, unknown>, fallback: number): number {
  const candidates = [record.timestamp, record.createdAt, record.created_at];
  for (const candidate of candidates) {
    if (typeof candidate === "number" && Number.isFinite(candidate)) {
      return candidate;
    }
    if (typeof candidate === "string" && candidate.trim()) {
      const parsed = Date.parse(candidate);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return fallback;
}

function extractDirectEchoMessage(record: Record<string, unknown>, fallbackTimestamp: number): EchoMessage | null {
  const characterName = readEchoText(record.characterName) || readEchoText(record.character_name);
  const reaction = readEchoText(record.reaction);
  if (!characterName || !reaction) return null;
  return {
    characterName,
    reaction,
    timestamp: readEchoTimestamp(record, fallbackTimestamp),
  };
}

export function normalizeEchoMessages(rows: readonly unknown[]): EchoMessage[] {
  const messages: EchoMessage[] = [];
  const defaultTimestamp = Date.now();

  for (const rawRow of rows) {
    const row = readEchoRecord(rawRow);
    const rowTimestamp = readEchoTimestamp(row, defaultTimestamp);

    const direct = extractDirectEchoMessage(row, rowTimestamp);
    if (direct) {
      messages.push(direct);
      continue;
    }

    const resultData = readEchoRecord(row.resultData ?? row.result_data);
    if (Array.isArray(resultData.reactions)) {
      for (const item of resultData.reactions) {
        const entry = extractDirectEchoMessage(readEchoRecord(item), rowTimestamp);
        if (entry) {
          messages.push(entry);
        }
      }
      continue;
    }

    const nestedDirect = extractDirectEchoMessage(resultData, rowTimestamp);
    if (nestedDirect) {
      messages.push(nestedDirect);
    }
  }

  return messages;
}
