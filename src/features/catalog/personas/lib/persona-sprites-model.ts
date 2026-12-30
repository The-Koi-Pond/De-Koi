export type PersonaSpriteCategory = "expressions" | "full-body";

const FULL_BODY_PREFIX_RE = /^full_/i;

const DEFAULT_PERSONA_SPRITE_EXPRESSIONS = [
  "neutral",
  "happy",
  "sad",
  "angry",
  "surprised",
  "scared",
  "disgusted",
  "thinking",
  "laughing",
  "crying",
  "blushing",
  "smirk",
] as const;

type SpriteWithExpression = {
  expression: string;
};

export function normalizeSpriteExpression(raw: string, category: PersonaSpriteCategory): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "_");
  const base = cleaned.replace(FULL_BODY_PREFIX_RE, "");
  if (!base) return "";
  return category === "full-body" ? `full_${base}` : base;
}

export function displaySpriteExpression(stored: string, category: PersonaSpriteCategory): string {
  return category === "full-body" ? stored.replace(FULL_BODY_PREFIX_RE, "") : stored;
}

export function getPortraitExpressionNames(sprites: readonly SpriteWithExpression[]): string[] {
  return sprites.filter((sprite) => !FULL_BODY_PREFIX_RE.test(sprite.expression)).map((sprite) => sprite.expression);
}

export function getVisibleSprites<T extends SpriteWithExpression>(
  sprites: readonly T[],
  category: PersonaSpriteCategory,
): T[] {
  return sprites.filter((sprite) =>
    category === "full-body"
      ? FULL_BODY_PREFIX_RE.test(sprite.expression)
      : !FULL_BODY_PREFIX_RE.test(sprite.expression),
  );
}

export function getExistingSpriteExpressions(
  visibleSprites: readonly SpriteWithExpression[],
  category: PersonaSpriteCategory,
): Set<string> {
  return new Set(visibleSprites.map((sprite) => displaySpriteExpression(sprite.expression, category).toLowerCase()));
}

export function getSuggestedSpriteExpressions(existingExpressions: ReadonlySet<string>): string[] {
  return DEFAULT_PERSONA_SPRITE_EXPRESSIONS.filter((expression) => !existingExpressions.has(expression));
}
