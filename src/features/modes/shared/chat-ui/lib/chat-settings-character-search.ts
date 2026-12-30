import { characterAvatarUrl } from "../../../../catalog/characters/index";

export type DrawerCharacter = {
  id: string;
  data?: unknown;
  comment?: string | null;
  avatarPath?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  avatarCrop?: unknown;
};

function parseCharacterDataRecord(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

export function mergeDrawerCharacters(
  ...sources: Array<readonly (DrawerCharacter | null | undefined)[] | null | undefined>
): DrawerCharacter[] {
  const byId = new Map<string, DrawerCharacter>();

  for (const source of sources) {
    if (!source) continue;
    for (const character of source) {
      if (!character || typeof character.id !== "string" || !character.id.trim()) continue;
      const existing = byId.get(character.id);
      const merged: DrawerCharacter = existing ? { ...existing, ...character } : { ...character };
      merged.avatarPath = characterAvatarUrl(merged);
      byId.set(character.id, merged);
    }
  }

  return Array.from(byId.values());
}

function pushNonEmpty(target: string[], value: unknown): void {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed) target.push(trimmed);
  } else if (typeof value === "number" && Number.isFinite(value)) {
    target.push(String(value));
  }
}

export function characterSearchValues(character: Pick<DrawerCharacter, "id" | "data" | "comment">): string[] {
  const data = parseCharacterDataRecord(character.data);
  const values: string[] = [];

  pushNonEmpty(values, character.id);
  pushNonEmpty(values, data.name);
  pushNonEmpty(values, character.comment);
  pushNonEmpty(values, data.creator);
  pushNonEmpty(values, data.creator_notes);
  pushNonEmpty(values, data.character_version);

  if (Array.isArray(data.tags)) {
    for (const tag of data.tags) {
      pushNonEmpty(values, tag);
    }
  }

  return values;
}

export function splitSearchTerms(value: string): string[] {
  return value.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

export function searchValuesMatchTerms(values: readonly string[], terms: readonly string[]): boolean {
  if (terms.length === 0) return true;
  return terms.every((term) => {
    const normalizedTerm = term.toLowerCase();
    return values.some((value) => value.toLowerCase().includes(normalizedTerm));
  });
}
