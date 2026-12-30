import {
  getCharacterLookupAliasCandidates,
  type CharacterDisplayInfo,
  type CharacterLookupAliasKind,
} from "./character-display";

export interface CharacterLookupDisplayRow {
  character: { id: string };
  display: CharacterDisplayInfo;
}

const ALIAS_TIER_ORDER: readonly CharacterLookupAliasKind[] = [
  "fullTitle",
  "explicitAlias",
  "parenthetical",
  "titleLead",
];

export function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

export function normalizeMaybeJsonStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return normalizeStringArray(value);
  }
  if (typeof value !== "string") {
    return [];
  }

  const trimmed = value.trim();
  if (!trimmed) return [];

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return normalizeStringArray(parsed);
    }
    if (typeof parsed === "string") {
      const normalized = parsed.trim();
      return normalized ? [normalized] : [];
    }
    return [];
  } catch {
    return [trimmed];
  }
}

export function normalizeLookupText(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function registerUnambiguousEntries(candidatesByKey: Map<string, Set<string>>, target: Map<string, string>): void {
  for (const [key, characterIds] of candidatesByKey) {
    if (!key || target.has(key) || characterIds.size !== 1) continue;
    const onlyId = characterIds.values().next().value;
    if (onlyId) {
      target.set(key, onlyId);
    }
  }
}

export function addExactNameLookups(rows: readonly CharacterLookupDisplayRow[], target: Map<string, string>): void {
  const byKey = new Map<string, Set<string>>();
  for (const row of rows) {
    const key = normalizeLookupText(row.display.name);
    if (!key || target.has(key)) continue;
    let ids = byKey.get(key);
    if (!ids) {
      ids = new Set<string>();
      byKey.set(key, ids);
    }
    ids.add(row.character.id);
  }
  registerUnambiguousEntries(byKey, target);
}

export function addAliasLookups(rows: readonly CharacterLookupDisplayRow[], target: Map<string, string>): void {
  const byTier = new Map<CharacterLookupAliasKind, Map<string, Set<string>>>();
  for (const tier of ALIAS_TIER_ORDER) {
    byTier.set(tier, new Map<string, Set<string>>());
  }

  for (const row of rows) {
    const candidates = getCharacterLookupAliasCandidates(row.display);
    for (const candidate of candidates) {
      const key = normalizeLookupText(candidate.text);
      if (!key) continue;
      const tierMap = byTier.get(candidate.kind);
      if (!tierMap) continue;
      let ids = tierMap.get(key);
      if (!ids) {
        ids = new Set<string>();
        tierMap.set(key, ids);
      }
      ids.add(row.character.id);
    }
  }

  for (const tier of ALIAS_TIER_ORDER) {
    const tierMap = byTier.get(tier);
    if (tierMap) {
      registerUnambiguousEntries(tierMap, target);
    }
  }
}
