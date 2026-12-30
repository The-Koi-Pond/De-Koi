import { ChevronDown, Star, Tag } from "lucide-react";

import { HelpTooltip } from "../../../../../shared/components/ui/HelpTooltip";
import { cn } from "../../../../../shared/lib/utils";
import {
  CatalogFilterPill,
  CatalogFilterRow,
  CatalogSearchStrip,
  TagFilterChip,
  TagFilterClear,
  tagFilterSummary,
} from "../../../components/CatalogPanelControls";
import { hasTagFilters, type TagFilters } from "../../../lib/tag-filters";
import type { PersonaActiveFilter, SortOption } from "../../lib/personas-panel-model";

const PERSONA_SORT_OPTIONS: ReadonlyArray<{ value: SortOption; label: string }> = [
  { value: "name-asc", label: "A-Z" },
  { value: "name-desc", label: "Z-A" },
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "tokens", label: "Tokens" },
];

interface PersonasFilterBarProps {
  search: string;
  sort: SortOption;
  activeFilter: PersonaActiveFilter;
  allTags: readonly string[];
  tagFilters: TagFilters;
  tagsExpanded: boolean;
  onSearchChange: (value: string) => void;
  onSortChange: (value: SortOption) => void;
  onActiveFilterChange: (value: PersonaActiveFilter) => void;
  onCycleTag: (tag: string) => void;
  onClearTagFilters: () => void;
  onTagsExpandedChange: (expanded: boolean) => void;
  onDeleteTag: (tag: string) => void;
}

export function PersonasFilterBar({
  search,
  sort,
  activeFilter,
  allTags,
  tagFilters,
  tagsExpanded,
  onSearchChange,
  onSortChange,
  onActiveFilterChange,
  onCycleTag,
  onClearTagFilters,
  onTagsExpandedChange,
  onDeleteTag,
}: PersonasFilterBarProps) {
  const activeTagSummary = tagFilterSummary(tagFilters);
  const filtersApplied = hasTagFilters(tagFilters);

  return (
    <div className="shrink-0">
      <CatalogSearchStrip
        search={search}
        onSearchChange={onSearchChange}
        placeholder="Search personas"
        sort={sort}
        sortOptions={PERSONA_SORT_OPTIONS}
        onSortChange={onSortChange}
      />

      <CatalogFilterRow label="Filter personas">
        <CatalogFilterPill
          tone="jade"
          active={activeFilter === "all"}
          pressed={activeFilter === "all"}
          onClick={() => onActiveFilterChange("all")}
        >
          All
        </CatalogFilterPill>
        <CatalogFilterPill
          tone="jade"
          active={activeFilter === "active"}
          pressed={activeFilter === "active"}
          onClick={() => onActiveFilterChange("active")}
        >
          <Star size="0.625rem" className={cn(activeFilter === "active" && "fill-current")} aria-hidden="true" />
          Active
        </CatalogFilterPill>
        <CatalogFilterPill
          tone="jade"
          active={activeFilter === "inactive"}
          pressed={activeFilter === "inactive"}
          onClick={() => onActiveFilterChange("inactive")}
        >
          Inactive
        </CatalogFilterPill>

        {allTags.length > 0 && (
          <CatalogFilterPill
            tone="jade"
            active={tagsExpanded || filtersApplied}
            expanded={tagsExpanded}
            onClick={() => onTagsExpandedChange(!tagsExpanded)}
          >
            <Tag size="0.625rem" aria-hidden="true" />
            <span>Tags ({allTags.length})</span>
            {activeTagSummary && <span className="font-semibold">{activeTagSummary}</span>}
            <ChevronDown
              size="0.625rem"
              aria-hidden="true"
              className={cn("transition-transform", tagsExpanded && "rotate-180")}
            />
          </CatalogFilterPill>
        )}

        <HelpTooltip
          className="ml-auto"
          side="left"
          text="Filter personas by active status or tags. Click a tag once to include it, twice to exclude it, and a third time to clear."
        />
      </CatalogFilterRow>

      {tagsExpanded && allTags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 px-3 pb-2">
          {filtersApplied && <TagFilterClear onClear={onClearTagFilters} />}
          {allTags.map((tag) => (
            <TagFilterChip
              key={tag}
              tag={tag}
              mode={tagFilters[tag]}
              tone="jade"
              onCycle={() => onCycleTag(tag)}
              onDelete={() => onDeleteTag(tag)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
