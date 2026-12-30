import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

import { isRecord } from "../../../../engine/shared/value-readers";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { useCharacter, useCharacterLibrarySummaries } from "../hooks/use-characters";
import {
  getText,
  gridColumnCount,
  isSortOption,
  parseCharacterRow,
  readSessionSort,
  writeSessionSort,
  type CharacterRow,
  type ParsedCharacterRow,
  type SortOption,
} from "../lib/character-library-model";
import {
  characterHasAnyExcludedTag,
  characterMatchesScopedSearchTerms,
  parseCharacterSearchQuery,
} from "../lib/character-search";
import { CharacterLibraryCard } from "./CharacterLibraryCard";
import { CharacterLibraryDetailCard } from "./CharacterLibraryDetailCard";
import { CharacterLibraryEmptyState } from "./CharacterLibraryEmptyState";
import { CharacterLibraryToolbar } from "./CharacterLibraryToolbar";

const SEARCH_DEBOUNCE_MS = 180;

function useElementWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const update = () => {
      setWidth(element.getBoundingClientRect().width);
    };
    update();

    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  return width;
}

function sortLibraryCharacters(characters: readonly ParsedCharacterRow[], sort: SortOption): ParsedCharacterRow[] {
  const list = [...characters];
  return list.sort((left, right) => {
    const leftName = getText(left.parsed.name);
    const rightName = getText(right.parsed.name);

    switch (sort) {
      case "name-asc":
        return leftName.localeCompare(rightName);
      case "name-desc":
        return rightName.localeCompare(leftName);
      case "newest":
        return (right.createdAt ?? "").localeCompare(left.createdAt ?? "");
      case "oldest":
        return (left.createdAt ?? "").localeCompare(right.createdAt ?? "");
      case "favorites": {
        const leftFav = left.parsed.extensions?.fav ? 1 : 0;
        const rightFav = right.parsed.extensions?.fav ? 1 : 0;
        if (rightFav !== leftFav) return rightFav - leftFav;
        return leftName.localeCompare(rightName);
      }
      default:
        return 0;
    }
  });
}

export function CharacterLibraryView() {
  const closeCharacterLibrary = useUIStore((state) => state.closeCharacterLibrary);
  const openCharacterDetail = useUIStore((state) => state.openCharacterDetail);
  const openModal = useUIStore((state) => state.openModal);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [sort, setSort] = useState<SortOption>(() => readSessionSort());
  const [selectedCharacterId, setSelectedCharacterId] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const listWidth = useElementWidth(listContainerRef);

  useEffect(() => {
    if (!search.trim()) {
      setDebouncedSearch("");
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [search]);

  const searchQuery = useMemo(() => parseCharacterSearchQuery(debouncedSearch), [debouncedSearch]);

  const {
    data: rawCharacters,
    isLoading,
    isFetching,
    isError,
    refetch,
  } = useCharacterLibrarySummaries(true, searchQuery.text);

  const parsedCharacters = useMemo(
    () => (rawCharacters ? rawCharacters.map((row) => parseCharacterRow(row)) : []),
    [rawCharacters],
  );

  const filteredCharacters = useMemo(() => {
    return parsedCharacters.filter((character) => {
      if (favoritesOnly && !character.parsed.extensions?.fav) return false;
      if (
        searchQuery.excludedTags.length > 0 &&
        characterHasAnyExcludedTag(character.parsed, searchQuery.excludedTags)
      ) {
        return false;
      }
      if (
        searchQuery.scopedTerms.length > 0 &&
        !characterMatchesScopedSearchTerms({
          data: character.parsed,
          comment: character.comment,
          scopedTerms: searchQuery.scopedTerms,
        })
      ) {
        return false;
      }
      return true;
    });
  }, [favoritesOnly, parsedCharacters, searchQuery.excludedTags, searchQuery.scopedTerms]);

  const sortedCharacters = useMemo(() => sortLibraryCharacters(filteredCharacters, sort), [filteredCharacters, sort]);

  useEffect(() => {
    if (sortedCharacters.length === 0) {
      if (selectedCharacterId !== null) setSelectedCharacterId(null);
      return;
    }
    if (!selectedCharacterId || !sortedCharacters.some((character) => character.id === selectedCharacterId)) {
      setSelectedCharacterId(sortedCharacters[0]!.id);
    }
  }, [selectedCharacterId, sortedCharacters]);

  const selectedSummary = useMemo(
    () => sortedCharacters.find((character) => character.id === selectedCharacterId) ?? null,
    [selectedCharacterId, sortedCharacters],
  );

  const {
    data: fullCharacterData,
    isLoading: fullRecordLoading,
    isError: fullRecordError,
    refetch: refetchFullRecord,
  } = useCharacter(selectedCharacterId);

  const selectedCharacter = useMemo<ParsedCharacterRow | null>(() => {
    if (!selectedSummary) return null;
    if (isRecord(fullCharacterData) && fullCharacterData.id === selectedSummary.id) {
      return parseCharacterRow(fullCharacterData as unknown as CharacterRow);
    }
    return selectedSummary;
  }, [fullCharacterData, selectedSummary]);

  const columnCount = gridColumnCount(listWidth);

  const characterRows = useMemo(() => {
    const rows: ParsedCharacterRow[][] = [];
    for (let index = 0; index < sortedCharacters.length; index += columnCount) {
      rows.push(sortedCharacters.slice(index, index + columnCount));
    }
    return rows;
  }, [columnCount, sortedCharacters]);

  const rowVirtualizer = useVirtualizer({
    count: characterRows.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => (columnCount === 1 ? 116 : 310),
    getItemKey: (index) => characterRows[index]?.map((character) => character.id).join(":") ?? String(index),
    overscan: 4,
    useAnimationFrameWithResizeObserver: true,
  });

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      rowVirtualizer.measure();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [columnCount, rowVirtualizer, selectedCharacterId, fullRecordLoading, fullRecordError]);

  const handleSortChange = (value: string) => {
    if (!isSortOption(value)) return;
    setSort(value);
    writeSessionSort(value);
  };

  const hasActiveFilters = Boolean(search.trim() || favoritesOnly);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--background)] text-[var(--foreground)]">
      <CharacterLibraryToolbar
        filteredCount={sortedCharacters.length}
        totalCount={parsedCharacters.length}
        updating={isFetching && !isLoading}
        search={search}
        onSearchChange={setSearch}
        favoritesOnly={favoritesOnly}
        onToggleFavorites={() => setFavoritesOnly((current) => !current)}
        sort={sort}
        onSortChange={handleSortChange}
        onClose={closeCharacterLibrary}
        onCreate={() => openModal("create-character")}
        onImport={() => openModal("import-character")}
        onOpenMaker={() => openModal("character-maker")}
      />

      <div ref={scrollContainerRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
        <div className="mx-auto flex w-full max-w-[96rem] items-start gap-6">
          <div ref={listContainerRef} className="min-w-0 flex-1">
            {isLoading && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {[1, 2, 3, 4, 5, 6].map((item) => (
                  <div key={item} className="shimmer h-24 rounded-2xl sm:h-64" />
                ))}
              </div>
            )}

            {!isLoading && isError && (
              <CharacterLibraryEmptyState
                tone="error"
                title="Characters could not be loaded"
                description="Check your connection or storage state and try again."
                action={{ label: "Retry", onClick: () => void refetch() }}
              />
            )}

            {!isLoading && !isError && sortedCharacters.length === 0 && (
              <CharacterLibraryEmptyState
                title={hasActiveFilters ? "No matching characters" : "No characters yet"}
                description={
                  hasActiveFilters
                    ? "Try adjusting your search query or clearing your filters."
                    : "Create a new character, import an existing card, or try the AI Maker."
                }
                action={
                  hasActiveFilters
                    ? {
                        label: "Clear filters",
                        onClick: () => {
                          setSearch("");
                          setFavoritesOnly(false);
                        },
                      }
                    : {
                        label: "Create character",
                        onClick: () => openModal("create-character"),
                      }
                }
              />
            )}

            {!isLoading && !isError && sortedCharacters.length > 0 && (
              <div className="relative w-full" style={{ height: rowVirtualizer.getTotalSize() }}>
                {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                  const row = characterRows[virtualRow.index];
                  if (!row) return null;
                  const rowHasSelected = Boolean(
                    selectedCharacter && row.some((character) => character.id === selectedCharacter.id),
                  );

                  return (
                    <div
                      key={virtualRow.key}
                      ref={rowVirtualizer.measureElement}
                      data-index={virtualRow.index}
                      style={{
                        position: "absolute",
                        left: 0,
                        top: virtualRow.start,
                        width: "100%",
                      }}
                      className="pb-3"
                    >
                      <div
                        className="grid gap-3"
                        style={{
                          gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
                        }}
                      >
                        {row.map((character) => (
                          <CharacterLibraryCard
                            key={character.id}
                            character={character}
                            active={character.id === selectedCharacterId}
                            onSelect={setSelectedCharacterId}
                          />
                        ))}

                        {rowHasSelected && selectedCharacter && (
                          <div className="col-span-full lg:hidden">
                            <CharacterLibraryDetailCard
                              character={selectedCharacter}
                              onEdit={openCharacterDetail}
                              fullRecordLoading={fullRecordLoading}
                              fullRecordError={fullRecordError}
                              onRetryFullRecord={() => void refetchFullRecord()}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <aside className="sticky top-4 hidden max-h-[calc(100vh-11rem)] w-80 shrink-0 overflow-y-auto xl:w-96 lg:block">
            {selectedCharacter ? (
              <CharacterLibraryDetailCard
                character={selectedCharacter}
                onEdit={openCharacterDetail}
                fullRecordLoading={fullRecordLoading}
                fullRecordError={fullRecordError}
                onRetryFullRecord={() => void refetchFullRecord()}
              />
            ) : (
              <CharacterLibraryEmptyState
                title="Select a card"
                description="Choose a character from the library to inspect details or start a chat."
              />
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
