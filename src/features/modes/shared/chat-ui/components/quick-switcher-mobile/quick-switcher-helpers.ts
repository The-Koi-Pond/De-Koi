import { isRecord } from "../../../../../../engine/generation/runtime-records";
import { filterLanguageGenerationConnections } from "../../../../../../shared/lib/connection-filters";
import { isSyntheticConnection, type ConnectionSummary } from "../../../../../catalog/connections/index";
import type { PersonaSummary } from "../../../../../catalog/personas/index";

const MAX_PERSONA_COMMENT_LENGTH = 60;

export interface ResolvedPersonaGroup {
  id: string;
  name: string;
  members: PersonaSummary[];
}

interface OrganizedPersonas {
  sortedPersonas: PersonaSummary[];
  groups: ResolvedPersonaGroup[];
  ungrouped: PersonaSummary[];
}

/**
 * Filter to language-generation connections, sort alphabetically by name, and
 * exclude synthetic runtime-only connections when configuring the random pool.
 */
export function getVisibleConnections(
  connections: readonly ConnectionSummary[],
  isRandom: boolean,
): ConnectionSummary[] {
  const languageConnections = filterLanguageGenerationConnections(connections);
  const eligible = isRandom ? languageConnections.filter((conn) => !isSyntheticConnection(conn)) : languageConnections;

  return [...eligible].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
}

/**
 * Sort personas alphabetically, resolve non-empty persona groups sorted by
 * group name, and collect all remaining personas as ungrouped.
 */
export function organizePersonasAndGroups(
  personas: readonly PersonaSummary[],
  rawGroups: readonly unknown[],
): OrganizedPersonas {
  const sortedPersonas = [...personas].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
  const personaById = new Map<string, PersonaSummary>();
  for (const persona of sortedPersonas) {
    personaById.set(persona.id, persona);
  }

  const groups: ResolvedPersonaGroup[] = [];
  const groupedPersonaIds = new Set<string>();

  for (const rawGroup of rawGroups) {
    if (!isRecord(rawGroup)) continue;
    const id = typeof rawGroup.id === "string" ? rawGroup.id : "";
    if (!id) continue;
    const name = typeof rawGroup.name === "string" ? rawGroup.name : "";
    const personaIds = Array.isArray(rawGroup.personaIds) ? rawGroup.personaIds : [];

    const members: PersonaSummary[] = [];
    const seenInGroup = new Set<string>();
    for (const rawId of personaIds) {
      if (typeof rawId !== "string" || seenInGroup.has(rawId)) continue;
      const member = personaById.get(rawId);
      if (!member) continue;
      seenInGroup.add(rawId);
      members.push(member);
    }

    if (members.length === 0) continue;

    for (const member of members) {
      groupedPersonaIds.add(member.id);
    }
    groups.push({ id, name, members });
  }

  groups.sort((a, b) => a.name.localeCompare(b.name));

  const ungrouped = sortedPersonas.filter((persona) => !groupedPersonaIds.has(persona.id));

  return { sortedPersonas, groups, ungrouped };
}

/** Truncate an optional persona comment to at most 60 characters plus an ellipsis. */
export function truncatePersonaComment(comment: string | null | undefined): string | null {
  if (!comment) return null;
  if (comment.length <= MAX_PERSONA_COMMENT_LENGTH) return comment;
  return `${comment.slice(0, MAX_PERSONA_COMMENT_LENGTH)}…`;
}

/** Derive an uppercase fallback monogram for a persona without an avatar image. */
export function getPersonaInitial(persona: Pick<PersonaSummary, "id" | "name">): string {
  const label = (persona.name || persona.id || "?").trim();
  return (label.charAt(0) || "?").toUpperCase();
}
