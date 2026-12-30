import type { ImageGenerationConnectionOption } from "../../../../shared/types/image-generation";

export type SpriteCategory = "expressions" | "full-body";

export type CharacterSpriteImageConnection = ImageGenerationConnectionOption;

export const DEFAULT_EXPRESSIONS: readonly string[] = [
  "neutral",
  "happy",
  "sad",
  "angry",
  "surprised",
  "embarrassed",
  "thinking",
  "laughing",
  "worried",
  "scared",
  "disgusted",
  "love",
  "smirk",
  "crying",
  "determined",
  "hurt",
];

const FULL_BODY_PREFIX_RE = /^full_/i;

export function normalizeSpriteExpressionForCategory(raw: string, category: SpriteCategory): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "_");
  if (!cleaned) return "";

  if (category === "full-body") {
    return FULL_BODY_PREFIX_RE.test(cleaned) ? cleaned : `full_${cleaned}`;
  }

  return cleaned.replace(FULL_BODY_PREFIX_RE, "");
}

export function displaySpriteExpressionForCategory(stored: string, category: SpriteCategory): string {
  return category === "full-body" ? stored.replace(FULL_BODY_PREFIX_RE, "") : stored;
}
