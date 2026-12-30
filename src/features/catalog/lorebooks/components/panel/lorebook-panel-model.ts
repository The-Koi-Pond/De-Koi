import type { Lorebook } from "../../../../../engine/contracts/types/lorebook";
import {
  resolveActiveLorebookScopeReasons,
  type ActiveLorebookScopeContext,
} from "../../../../../engine/generation-core/lorebooks/active-lorebook-scope";
import { matchesTagFilters, type TagFilters } from "../../../lib/tag-filters";

export type LorebookPanelSort = "name-asc" | "name-desc" | "newest" | "oldest" | "tokens";

export type LorebookPanelActiveFilter = "all" | "active";

interface FilterLorebooksForPanelInput {
  lorebooks: readonly Lorebook[];
  activeFilter: LorebookPanelActiveFilter;
  activeScopeContext: ActiveLorebookScopeContext;
  typeFilters: TagFilters;
  tagFilters: TagFilters;
  searchQuery: string;
  getCharacterNames: (lorebook: Lorebook) => string[];
  getPersonaNames: (lorebook: Lorebook) => string[];
}

export function formatLorebookTokenBudget(tokens: number): string {
  if (!Number.isFinite(tokens)) return "0";
  if (tokens < 1000) return String(tokens);
  return `${(tokens / 1000).toFixed(1).replace(/\.0$/, "")}k`;
}

export function parseLorebookTags(lorebook: Pick<Lorebook, "tags">): string[] {
  const raw: unknown = lorebook.tags;
  if (Array.isArray(raw)) {
    return raw.map((tag) => (typeof tag === "string" ? tag.trim() : "")).filter(Boolean);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((tag) => (typeof tag === "string" ? tag.trim() : "")).filter(Boolean);
      }
    } catch {
      return [];
    }
  }
  return [];
}

export function collectLorebookTags(lorebooks: readonly Lorebook[]): string[] {
  const unique = new Set<string>();
  for (const lorebook of lorebooks) {
    for (const tag of parseLorebookTags(lorebook)) {
      unique.add(tag);
    }
  }
  return Array.from(unique).sort((a, b) => a.localeCompare(b));
}

export function filterLorebooksForPanel({
  lorebooks,
  activeFilter,
  activeScopeContext,
  typeFilters,
  tagFilters,
  searchQuery,
  getCharacterNames,
  getPersonaNames,
}: FilterLorebooksForPanelInput): Lorebook[] {
  const normalizedQuery = searchQuery.trim().toLowerCase();

  return lorebooks.filter((lorebook) => {
    if (activeFilter === "active" && resolveActiveLorebookScopeReasons(lorebook, activeScopeContext).length === 0) {
      return false;
    }

    const categoryKey = lorebook.category || "uncategorized";
    if (!matchesTagFilters([categoryKey], typeFilters)) {
      return false;
    }

    const tags = parseLorebookTags(lorebook);
    if (!matchesTagFilters(tags, tagFilters)) {
      return false;
    }

    if (normalizedQuery) {
      const inName = (lorebook.name ?? "").toLowerCase().includes(normalizedQuery);
      const inDescription = (lorebook.description ?? "").toLowerCase().includes(normalizedQuery);
      const inCharacters = getCharacterNames(lorebook).some((name) => name.toLowerCase().includes(normalizedQuery));
      const inPersonas = getPersonaNames(lorebook).some((name) => name.toLowerCase().includes(normalizedQuery));
      const inTags = tags.some((tag) => tag.toLowerCase().includes(normalizedQuery));
      if (!inName && !inDescription && !inCharacters && !inPersonas && !inTags) {
        return false;
      }
    }

    return true;
  });
}

function parseTimestamp(value: string | undefined | null): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function sortLorebooksForPanel(lorebooks: readonly Lorebook[], sort: LorebookPanelSort): Lorebook[] {
  const sorted = [...lorebooks];
  sorted.sort((a, b) => {
    switch (sort) {
      case "name-asc":
        return (a.name ?? "").localeCompare(b.name ?? "");
      case "name-desc":
        return (b.name ?? "").localeCompare(a.name ?? "");
      case "newest":
        return parseTimestamp(b.createdAt) - parseTimestamp(a.createdAt) || (a.name ?? "").localeCompare(b.name ?? "");
      case "oldest":
        return parseTimestamp(a.createdAt) - parseTimestamp(b.createdAt) || (a.name ?? "").localeCompare(b.name ?? "");
      case "tokens":
        return (b.tokenBudget ?? 0) - (a.tokenBudget ?? 0) || (a.name ?? "").localeCompare(b.name ?? "");
    }
  });
  return sorted;
}

export function groupLorebooksByCategory(lorebooks: readonly Lorebook[]): Map<string, Lorebook[]> {
  const groups = new Map<string, Lorebook[]>();
  for (const lorebook of lorebooks) {
    const key = lorebook.category || "uncategorized";
    const bucket = groups.get(key);
    if (bucket) {
      bucket.push(lorebook);
    } else {
      groups.set(key, [lorebook]);
    }
  }
  return groups;
}
