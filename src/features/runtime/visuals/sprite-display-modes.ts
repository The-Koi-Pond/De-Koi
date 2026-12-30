export type SpriteDisplayMode = "expressions" | "full-body";

export const DEFAULT_SPRITE_DISPLAY_MODES: SpriteDisplayMode[] = ["expressions", "full-body"];

export function normalizeSpriteDisplayModes(value: unknown): SpriteDisplayMode[] {
  const rawItems = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const normalized: SpriteDisplayMode[] = [];

  for (const item of rawItems) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    let mode: SpriteDisplayMode | null = null;
    if (trimmed === "expressions") {
      mode = "expressions";
    } else if (trimmed === "full-body" || trimmed === "fullBody" || trimmed === "full_body") {
      mode = "full-body";
    }
    if (mode && !normalized.includes(mode)) {
      normalized.push(mode);
    }
  }

  return normalized.length > 0 ? normalized : [...DEFAULT_SPRITE_DISPLAY_MODES];
}

export function hasSpriteDisplayMode(modes: readonly SpriteDisplayMode[], mode: SpriteDisplayMode): boolean {
  return modes.includes(mode);
}

export function isFullBodySpriteExpression(expression: string): boolean {
  return expression.toLowerCase().startsWith("full_");
}
