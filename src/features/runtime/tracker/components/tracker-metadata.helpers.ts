import type { Message } from "../../../../engine/contracts/types/chat";

export function parseMetadataRecord(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

export function normalizeLookupText(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

export function normalizeSpriteExpressionMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, string> = {};
  for (const [key, expression] of Object.entries(value as Record<string, unknown>)) {
    if (typeof expression !== "string") continue;
    const trimmedKey = key.trim();
    const trimmedExpression = expression.trim();
    if (trimmedKey && trimmedExpression) {
      result[trimmedKey] = trimmedExpression;
    }
  }
  return result;
}

export function getLatestSpriteExpressionsFromMessages(
  messages: readonly Pick<Message, "role" | "extra">[] | null | undefined,
): Record<string, string> | null {
  if (!Array.isArray(messages) || messages.length === 0) return null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.role !== "assistant") continue;
    const extra = parseMetadataRecord(message.extra);
    const normalized = normalizeSpriteExpressionMap(extra.spriteExpressions);
    if (Object.keys(normalized).length > 0) {
      return normalized;
    }
  }
  return null;
}
