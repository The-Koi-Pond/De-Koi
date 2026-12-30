import { matchesTagFilters, type TagFilters } from "../../lib/tag-filters";
import { normalizePersonaTags } from "./persona-tags";

export interface PersonaPanelRow {
  id: string;
  name: string;
  comment?: string;
  description?: string;
  personality?: string;
  scenario?: string;
  backstory?: string;
  appearance?: string;
  avatarPath: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  avatarCrop?: unknown;
  isActive?: boolean | string;
  createdAt?: string;
  tags?: unknown;
}

export interface PersonaGroupRow {
  id: string;
  name: string;
  description?: string;
  personaIds?: string[];
}

export interface PersonaPanelGroup extends PersonaGroupRow {
  personaIds: string[];
  memberIds: string[];
  isSynthetic?: boolean;
}

export type SortOption = "name-asc" | "name-desc" | "newest" | "oldest" | "tokens";
export type PersonaActiveFilter = "all" | "active" | "inactive";

const UNGROUPED_PERSONAS_GROUP_ID = "__ungrouped-personas__";

export function isPersonaActive(persona: Pick<PersonaPanelRow, "isActive">): boolean {
  return persona.isActive === true || persona.isActive === "true";
}

export function parsePersonaTags(persona: Pick<PersonaPanelRow, "tags">): string[] {
  return normalizePersonaTags(persona.tags);
}

export function getPersonaTags(personas: readonly PersonaPanelRow[]): string[] {
  const unique = new Set<string>();
  for (const persona of personas) {
    for (const tag of parsePersonaTags(persona)) {
      unique.add(tag);
    }
  }
  return [...unique].sort((left, right) => left.localeCompare(right));
}

export function buildPersonaMap(personas: readonly PersonaPanelRow[]): Map<string, PersonaPanelRow> {
  return new Map(personas.map((persona) => [persona.id, persona]));
}

export function parsePersonaGroups(
  personaGroupsRaw: readonly PersonaGroupRow[] | undefined,
  personas?: readonly PersonaPanelRow[],
): PersonaPanelGroup[] {
  const groups: PersonaPanelGroup[] = (personaGroupsRaw ?? []).map((group) => {
    const personaIds = Array.isArray(group.personaIds) ? [...group.personaIds] : [];
    return {
      ...group,
      personaIds,
      memberIds: [...personaIds],
    };
  });

  if (!personas || groups.length === 0) {
    return groups;
  }

  const assignedIds = new Set<string>();
  for (const group of groups) {
    for (const memberId of group.memberIds) {
      assignedIds.add(memberId);
    }
  }

  const ungroupedIds = personas
    .filter((persona) => !assignedIds.has(persona.id))
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((persona) => persona.id);

  if (ungroupedIds.length === 0) {
    return groups;
  }

  return [
    ...groups,
    {
      id: UNGROUPED_PERSONAS_GROUP_ID,
      name: "Ungrouped",
      description: "Personas not assigned to any group",
      personaIds: ungroupedIds,
      memberIds: [...ungroupedIds],
      isSynthetic: true,
    },
  ];
}

export function filterPersonas({
  personas,
  activeFilter,
  search,
  tagFilters,
}: {
  personas: readonly PersonaPanelRow[];
  activeFilter: PersonaActiveFilter;
  search: string;
  tagFilters: TagFilters;
}): PersonaPanelRow[] {
  const query = search.trim().toLowerCase();

  return personas.filter((persona) => {
    if (activeFilter === "active" && !isPersonaActive(persona)) return false;
    if (activeFilter === "inactive" && isPersonaActive(persona)) return false;

    const tags = parsePersonaTags(persona);
    if (!matchesTagFilters(tags, tagFilters)) return false;

    if (!query) return true;

    const haystack = [persona.name, persona.description ?? "", persona.comment ?? ""];
    if (haystack.some((field) => field.toLowerCase().includes(query))) {
      return true;
    }
    return tags.some((tag) => tag.toLowerCase().includes(query));
  });
}

function estimateRowTokens(persona: PersonaPanelRow): number {
  const combined =
    (persona.description ?? "") +
    (persona.personality ?? "") +
    (persona.scenario ?? "") +
    (persona.backstory ?? "") +
    (persona.appearance ?? "");
  return Math.ceil(combined.length / 4);
}

export function sortPersonas(personas: readonly PersonaPanelRow[], sort: SortOption): PersonaPanelRow[] {
  const sorted = [...personas];
  sorted.sort((left, right) => {
    switch (sort) {
      case "name-asc":
        return left.name.localeCompare(right.name);
      case "name-desc":
        return right.name.localeCompare(left.name);
      case "newest":
        return (right.createdAt ?? "").localeCompare(left.createdAt ?? "");
      case "oldest":
        return (left.createdAt ?? "").localeCompare(right.createdAt ?? "");
      case "tokens":
        return estimateRowTokens(right) - estimateRowTokens(left);
    }
  });
  return sorted;
}
