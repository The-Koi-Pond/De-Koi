import { useMemo } from "react";

import type { CharacterGroupMemberPreview } from "../components/CharacterGroupsSection";
import { characterAvatarUrl } from "../lib/character-avatar-url";
import { getText } from "../lib/character-library-model";
import type { CharacterScopedSearchTerm } from "../lib/character-search";
import {
  filterCharacterRows,
  parseCharacterGroups,
  sortCharacterRows,
  type CharacterGroupInputRow,
  type FavoriteFilter,
  type ParsedCharacterRow,
  type SortOption,
} from "../lib/characters-panel-model";

interface UseCharactersPanelDataParams {
  assigningToGroup: string | null;
  excludedTags: ReadonlySet<string>;
  favoriteFilter: FavoriteFilter;
  groups: readonly CharacterGroupInputRow[] | null | undefined;
  includedTags: ReadonlySet<string>;
  parsedCharacters: readonly ParsedCharacterRow[];
  scopedSearchTerms: readonly CharacterScopedSearchTerm[];
  searchExcludedTags: readonly string[];
  sort: SortOption;
}

export function useCharactersPanelData({
  assigningToGroup,
  excludedTags,
  favoriteFilter,
  groups,
  includedTags,
  parsedCharacters,
  scopedSearchTerms,
  searchExcludedTags,
  sort,
}: UseCharactersPanelDataParams) {
  const charMap = useMemo(() => {
    const map = new Map<string, CharacterGroupMemberPreview>();
    for (const character of parsedCharacters) {
      const extensions =
        character.parsed.extensions &&
        typeof character.parsed.extensions === "object" &&
        !Array.isArray(character.parsed.extensions)
          ? character.parsed.extensions
          : {};
      map.set(character.id, {
        name: getText(character.parsed.name) || "Unnamed",
        comment: character.comment,
        avatarPath: characterAvatarUrl(character),
        avatarFilePath: character.avatarFilePath,
        avatarFilename: character.avatarFilename,
        avatarCrop: extensions.avatarCrop,
        isFavorite: Boolean(extensions.fav),
      });
    }
    return map;
  }, [parsedCharacters]);

  const filteredCharacters = useMemo(
    () =>
      filterCharacterRows({
        characters: parsedCharacters,
        favoriteFilter,
        includedTags,
        excludedTags,
        searchExcludedTags,
        scopedSearchTerms,
      }),
    [excludedTags, favoriteFilter, includedTags, parsedCharacters, scopedSearchTerms, searchExcludedTags],
  );

  const sortedCharacters = useMemo(
    () => sortCharacterRows(filteredCharacters, sort, includedTags),
    [filteredCharacters, includedTags, sort],
  );

  const parsedGroups = useMemo(() => parseCharacterGroups(groups, parsedCharacters), [groups, parsedCharacters]);

  const assigningGroup = useMemo(
    () => (assigningToGroup ? (parsedGroups.find((group) => group.id === assigningToGroup) ?? null) : null),
    [assigningToGroup, parsedGroups],
  );

  return {
    assigningGroup,
    charMap,
    filteredCharacters,
    parsedGroups,
    sortedCharacters,
  };
}
