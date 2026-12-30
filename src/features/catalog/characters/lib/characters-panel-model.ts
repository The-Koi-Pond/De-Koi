import { normalizeCharacterGroupMemberIds } from "./character-groups";
import {
  getText,
  parseCharacterRow,
  type CharacterRow,
  type ParsedCharacterRow,
  type SortOption,
} from "./character-library-model";
import {
  characterHasAnyExcludedTag,
  characterMatchesScopedSearchTerms,
  countIncludedTagMatches,
  getCharacterTagsFromData,
  type CharacterScopedSearchTerm,
} from "./character-search";

export type { CharacterRow, ParsedCharacterRow, SortOption };

export type FavoriteFilter = "all" | "favorites" | "non-favorites";

export interface CharacterGroupInputRow {
  id: string;
  name: string;
  description?: string;
  avatarPath?: string | null;
  characterIds?: unknown;
  createdAt?: string;
  updatedAt?: string;
}

export interface ParsedGroupRow {
  id: string;
  name: string;
  description?: string;
  avatarPath?: string | null;
  characterIds: string[];
  memberIds: string[];
  createdAt?: string;
  updatedAt?: string;
  isSynthetic?: boolean;
}

export interface FilterCharacterRowsOptions {
  characters: readonly ParsedCharacterRow[];
  favoriteFilter: FavoriteFilter;
  includedTags: Iterable<string>;
  excludedTags: Iterable<string>;
  searchExcludedTags?: readonly string[];
  scopedSearchTerms?: readonly CharacterScopedSearchTerm[];
}

const UNGROUPED_CHARACTERS_GROUP_ID = "__ungrouped-characters__";

export function parseCharacterRows(rows: readonly CharacterRow[] | null | undefined): ParsedCharacterRow[] {
  if (!rows) return [];
  return rows.map((row) => parseCharacterRow(row));
}

export function getCharacterTags(character: ParsedCharacterRow): string[] {
  return getCharacterTagsFromData(character.parsed);
}

export function getCharacterPreviewMetadata(character: ParsedCharacterRow): string {
  const parts: string[] = [];
  const creator = getText(character.parsed.creator);
  const version = getText(character.parsed.character_version);

  if (creator) parts.push(`by ${creator}`);
  if (version) parts.push(/^[vV]/.test(version) ? version : `v${version}`);

  return parts.join(" · ");
}

export function filterCharacterRows({
  characters,
  favoriteFilter,
  includedTags,
  excludedTags,
  searchExcludedTags = [],
  scopedSearchTerms = [],
}: FilterCharacterRowsOptions): ParsedCharacterRow[] {
  const includedList = Array.from(includedTags);
  const excludedList = [...Array.from(excludedTags), ...searchExcludedTags];

  return characters.filter((character) => {
    const isFavorite = Boolean(character.parsed.extensions?.fav);
    if (favoriteFilter === "favorites" && !isFavorite) return false;
    if (favoriteFilter === "non-favorites" && isFavorite) return false;

    if (includedList.length > 0 && countIncludedTagMatches(character.parsed, includedList) === 0) {
      return false;
    }

    if (excludedList.length > 0 && characterHasAnyExcludedTag(character.parsed, excludedList)) {
      return false;
    }

    if (
      scopedSearchTerms.length > 0 &&
      !characterMatchesScopedSearchTerms({
        data: character.parsed,
        comment: character.comment,
        scopedTerms: scopedSearchTerms,
      })
    ) {
      return false;
    }

    return true;
  });
}

export function collectCharacterTags(characters: readonly ParsedCharacterRow[]): string[] {
  const tagMap = new Map<string, string>();
  for (const character of characters) {
    for (const tag of getCharacterTags(character)) {
      const key = tag.toLowerCase();
      if (!tagMap.has(key)) {
        tagMap.set(key, tag);
      }
    }
  }
  return Array.from(tagMap.values()).sort((left, right) => left.localeCompare(right));
}

export function sortCharacterRows(
  characters: readonly ParsedCharacterRow[],
  sort: SortOption,
  includedTags?: Iterable<string> | null,
): ParsedCharacterRow[] {
  const includedList = includedTags ? Array.from(includedTags) : [];
  const hasIncludedTags = includedList.length > 0;
  const list = [...characters];

  return list.sort((left, right) => {
    const leftName = getText(left.parsed.name);
    const rightName = getText(right.parsed.name);
    const leftMatches = hasIncludedTags ? countIncludedTagMatches(left.parsed, includedList) : 0;
    const rightMatches = hasIncludedTags ? countIncludedTagMatches(right.parsed, includedList) : 0;

    if (sort === "favorites") {
      const leftFav = left.parsed.extensions?.fav ? 1 : 0;
      const rightFav = right.parsed.extensions?.fav ? 1 : 0;
      if (rightFav !== leftFav) return rightFav - leftFav;
      if (rightMatches !== leftMatches) return rightMatches - leftMatches;
      return leftName.localeCompare(rightName);
    }

    if (rightMatches !== leftMatches) {
      return rightMatches - leftMatches;
    }

    switch (sort) {
      case "name-asc":
        return leftName.localeCompare(rightName);
      case "name-desc":
        return rightName.localeCompare(leftName);
      case "newest":
        return (right.createdAt ?? "").localeCompare(left.createdAt ?? "");
      case "oldest":
        return (left.createdAt ?? "").localeCompare(right.createdAt ?? "");
      default:
        return 0;
    }
  });
}

export function parseCharacterGroups(
  groupsRaw: readonly CharacterGroupInputRow[] | null | undefined,
  characters?: readonly ParsedCharacterRow[],
): ParsedGroupRow[] {
  if (!groupsRaw) return [];

  const assignedIds = new Set<string>();
  const groups: ParsedGroupRow[] = groupsRaw.map((group) => {
    const memberIds = normalizeCharacterGroupMemberIds(group.characterIds);
    for (const id of memberIds) {
      assignedIds.add(id);
    }
    return {
      ...group,
      characterIds: [...memberIds],
      memberIds,
    };
  });

  if (!characters || groups.length === 0) return groups;

  const ungroupedMemberIds = characters
    .filter((character) => !assignedIds.has(character.id))
    .sort((left, right) => getText(left.parsed.name).localeCompare(getText(right.parsed.name)))
    .map((character) => character.id);

  if (ungroupedMemberIds.length === 0) return groups;

  return [
    ...groups,
    {
      id: UNGROUPED_CHARACTERS_GROUP_ID,
      name: "Ungrouped",
      description: "Characters not assigned to any folder",
      characterIds: [...ungroupedMemberIds],
      memberIds: ungroupedMemberIds,
      isSynthetic: true,
    },
  ];
}
