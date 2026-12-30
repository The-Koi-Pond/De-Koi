import { ChevronDown, Star, Tag } from "lucide-react";

import { cn } from "../../../../shared/lib/utils";
import {
  CatalogFilterPill,
  CatalogFilterRow,
  CatalogSearchStrip,
  TagFilterChip,
  TagFilterClear,
} from "../../components/CatalogPanelControls";
import type { FavoriteFilter, SortOption } from "../lib/characters-panel-model";

const CHARACTER_SORT_OPTIONS: ReadonlyArray<{ value: SortOption; label: string; short?: string }> = [
  { value: "name-asc", label: "A-Z" },
  { value: "name-desc", label: "Z-A" },
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "favorites", label: "Favorites first", short: "Favs" },
];

const FAVORITE_FILTER_ITEMS: ReadonlyArray<{
  value: FavoriteFilter;
  label: string;
  title: string;
  withStar?: boolean;
}> = [
  { value: "all", label: "All", title: "All characters" },
  { value: "favorites", label: "Favs", title: "Favorites only", withStar: true },
  { value: "non-favorites", label: "Non-favs", title: "Not favorites" },
];

interface CharactersFilterBarProps {
  search: string;
  onSearchChange: (value: string) => void;
  sort: SortOption;
  onSortChange: (value: SortOption) => void;
  favoriteFilter: FavoriteFilter;
  onFavoriteFilterChange: (value: FavoriteFilter) => void;
  allTags: string[];
  tagsExpanded: boolean;
  onToggleTagsExpanded: () => void;
  includedTags: ReadonlySet<string>;
  excludedTags: ReadonlySet<string>;
  onClearTagFilters: () => void;
  onCycleTag: (tag: string) => void;
  onDeleteTag: (tag: string) => void;
}

export function CharactersFilterBar({
  search,
  onSearchChange,
  sort,
  onSortChange,
  favoriteFilter,
  onFavoriteFilterChange,
  allTags,
  tagsExpanded,
  onToggleTagsExpanded,
  includedTags,
  excludedTags,
  onClearTagFilters,
  onCycleTag,
  onDeleteTag,
}: CharactersFilterBarProps) {
  const hasTagFilters = includedTags.size > 0 || excludedTags.size > 0;
  const tagSummaryParts = [
    includedTags.size > 0 ? `+${includedTags.size}` : null,
    excludedTags.size > 0 ? `\u2212${excludedTags.size}` : null,
  ].filter(Boolean);

  return (
    <div className="shrink-0">
      <CatalogSearchStrip
        search={search}
        onSearchChange={onSearchChange}
        placeholder="Search characters"
        hint="Search names, or narrow it down with name:, tag:, description: or personality:"
        sort={sort}
        sortOptions={CHARACTER_SORT_OPTIONS}
        onSortChange={onSortChange}
      />

      <CatalogFilterRow label="Filter characters">
        {FAVORITE_FILTER_ITEMS.map((item) => {
          const active = favoriteFilter === item.value;
          return (
            <CatalogFilterPill
              key={item.value}
              tone="koi"
              active={active}
              pressed={active}
              title={item.title}
              onClick={() => onFavoriteFilterChange(item.value)}
            >
              {item.withStar && <Star size="0.625rem" className={cn(active && "fill-current")} aria-hidden="true" />}
              {item.label}
            </CatalogFilterPill>
          );
        })}

        {allTags.length > 0 && (
          <CatalogFilterPill
            tone="koi"
            active={hasTagFilters || tagsExpanded}
            expanded={tagsExpanded}
            onClick={onToggleTagsExpanded}
          >
            <Tag size="0.625rem" aria-hidden="true" />
            <span>Tags ({allTags.length})</span>
            {hasTagFilters && tagSummaryParts.length > 0 && (
              <span className="font-semibold">
                {"\u00b7"} {tagSummaryParts.join(" \u00b7 ")}
              </span>
            )}
            <ChevronDown
              size="0.625rem"
              aria-hidden="true"
              className={cn("transition-transform", tagsExpanded && "rotate-180")}
            />
          </CatalogFilterPill>
        )}
      </CatalogFilterRow>

      {allTags.length > 0 && tagsExpanded && (
        <div className="flex flex-wrap items-center gap-1 px-3 pb-2">
          {hasTagFilters && <TagFilterClear onClear={onClearTagFilters} />}
          {allTags.map((tag) => {
            const mode = includedTags.has(tag) ? "include" : excludedTags.has(tag) ? "exclude" : undefined;
            return (
              <TagFilterChip
                key={tag}
                tag={tag}
                mode={mode}
                tone="koi"
                onCycle={() => onCycleTag(tag)}
                onDelete={() => onDeleteTag(tag)}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
