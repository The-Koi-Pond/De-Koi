import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { showConfirmDialog } from "../../../../shared/lib/app-dialogs";
import {
  collectCharacterTags,
  getCharacterTags,
  type FavoriteFilter,
  type ParsedCharacterRow,
} from "../lib/characters-panel-model";
import { useUpdateCharacter } from "./use-characters";

function pruneTagSet(current: Set<string>, validTags: ReadonlySet<string>): Set<string> {
  if (current.size === 0) return current;
  let changed = false;
  const next = new Set<string>();
  for (const tag of current) {
    if (validTags.has(tag)) next.add(tag);
    else changed = true;
  }
  return changed ? next : current;
}

export function useCharactersPanelFilters(parsedCharacters: ParsedCharacterRow[], wholeLibrary: boolean) {
  const updateCharacter = useUpdateCharacter();
  const [includedTags, setIncludedTags] = useState<Set<string>>(() => new Set());
  const [excludedTags, setExcludedTags] = useState<Set<string>>(() => new Set());
  const [tagsExpanded, setTagsExpanded] = useState(false);
  const [favFilter, setFavFilter] = useState<FavoriteFilter>("all");

  const allTags = useMemo(() => collectCharacterTags(parsedCharacters), [parsedCharacters]);

  useEffect(() => {
    if (!wholeLibrary) return;
    const valid = new Set(allTags);
    setIncludedTags((current) => pruneTagSet(current, valid));
    setExcludedTags((current) => pruneTagSet(current, valid));
  }, [allTags, wholeLibrary]);

  const toggleIncludedTag = useCallback((tag: string) => {
    setIncludedTags((current) => {
      const next = new Set(current);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
    setExcludedTags((current) => {
      if (!current.has(tag)) return current;
      const next = new Set(current);
      next.delete(tag);
      return next;
    });
  }, []);

  const toggleExcludedTag = useCallback((tag: string) => {
    setExcludedTags((current) => {
      const next = new Set(current);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
    setIncludedTags((current) => {
      if (!current.has(tag)) return current;
      const next = new Set(current);
      next.delete(tag);
      return next;
    });
  }, []);

  const cycleTag = useCallback(
    (tag: string) => {
      if (includedTags.has(tag)) {
        setIncludedTags((current) => {
          const next = new Set(current);
          next.delete(tag);
          return next;
        });
        setExcludedTags((current) => {
          const next = new Set(current);
          next.add(tag);
          return next;
        });
      } else if (excludedTags.has(tag)) {
        setExcludedTags((current) => {
          const next = new Set(current);
          next.delete(tag);
          return next;
        });
      } else {
        setIncludedTags((current) => {
          const next = new Set(current);
          next.add(tag);
          return next;
        });
      }
    },
    [excludedTags, includedTags],
  );

  const clearTagFilters = useCallback(() => {
    setIncludedTags(new Set());
    setExcludedTags(new Set());
  }, []);

  const handleDeleteTag = useCallback(
    async (tag: string) => {
      const confirmed = await showConfirmDialog({
        title: "Remove Tag",
        message: `Remove tag "${tag}" from all characters?`,
        confirmLabel: "Remove",
        tone: "destructive",
      });
      if (!confirmed) return;

      const affected = parsedCharacters.filter((character) => getCharacterTags(character).includes(tag));
      if (affected.length === 0) {
        setIncludedTags((current) => {
          if (!current.has(tag)) return current;
          const next = new Set(current);
          next.delete(tag);
          return next;
        });
        setExcludedTags((current) => {
          if (!current.has(tag)) return current;
          const next = new Set(current);
          next.delete(tag);
          return next;
        });
        return;
      }

      const settled = await Promise.allSettled(
        affected.map((character) => {
          const nextTags = getCharacterTags(character).filter((candidate) => candidate !== tag);
          return updateCharacter.mutateAsync({
            id: character.id,
            data: { tags: nextTags },
          });
        }),
      );

      let updatedCount = 0;
      let failedCount = 0;
      for (const result of settled) {
        if (result.status === "fulfilled") updatedCount += 1;
        else failedCount += 1;
      }

      setIncludedTags((current) => {
        if (!current.has(tag)) return current;
        const next = new Set(current);
        next.delete(tag);
        return next;
      });
      setExcludedTags((current) => {
        if (!current.has(tag)) return current;
        const next = new Set(current);
        next.delete(tag);
        return next;
      });

      if (failedCount === 0) {
        toast.success(`Removed tag "${tag}" from ${updatedCount} character${updatedCount === 1 ? "" : "s"}.`);
      } else if (updatedCount > 0) {
        toast.warning(
          `Removed tag "${tag}" from ${updatedCount} character${updatedCount === 1 ? "" : "s"}; ${failedCount} couldn't be updated.`,
        );
      } else {
        toast.error(`Couldn't remove tag "${tag}". Try again.`);
      }
    },
    [parsedCharacters, updateCharacter],
  );

  return {
    allTags,
    clearTagFilters,
    cycleTag,
    excludedTags,
    favFilter,
    handleDeleteTag,
    includedTags,
    setFavFilter,
    setTagsExpanded,
    tagsExpanded,
    toggleExcludedTag,
    toggleIncludedTag,
  };
}
