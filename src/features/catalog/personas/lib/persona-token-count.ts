import { estimateTextTokens } from "../../lib/card-token-recommendation";

export interface PersonaTokenData {
  name?: string | null;
  description?: string | null;
  personality?: string | null;
  backstory?: string | null;
  appearance?: string | null;
  scenario?: string | null;
  altDescriptions?: unknown;
}

function pushTrimmed(parts: string[], value: unknown): void {
  if (typeof value !== "string") return;
  const trimmed = value.trim();
  if (trimmed) parts.push(trimmed);
}

export function estimatePersonaCardTokens(data: PersonaTokenData | null | undefined): number {
  if (!data) return 0;

  const parts: string[] = [];
  pushTrimmed(parts, data.name);
  pushTrimmed(parts, data.description);
  pushTrimmed(parts, data.personality);
  pushTrimmed(parts, data.backstory);
  pushTrimmed(parts, data.appearance);
  pushTrimmed(parts, data.scenario);

  if (Array.isArray(data.altDescriptions)) {
    for (const entry of data.altDescriptions) {
      if (!entry || typeof entry !== "object") continue;
      const record = entry as { active?: unknown; content?: unknown };
      if (record.active !== true) continue;
      pushTrimmed(parts, record.content);
    }
  }

  return estimateTextTokens(parts.join("\n"));
}
