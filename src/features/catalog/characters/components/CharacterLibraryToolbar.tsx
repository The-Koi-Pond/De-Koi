import { ArrowLeft, Download, Plus, Search, Sparkles, Star } from "lucide-react";

import { cn } from "../../../../shared/lib/utils";
import type { SortOption } from "../lib/character-library-model";

interface CharacterLibraryToolbarProps {
  filteredCount: number;
  totalCount: number;
  updating: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  favoritesOnly: boolean;
  onToggleFavorites: () => void;
  sort: SortOption;
  onSortChange: (value: string) => void;
  onClose: () => void;
  onCreate: () => void;
  onImport: () => void;
  onOpenMaker: () => void;
}

export function CharacterLibraryToolbar({
  filteredCount,
  totalCount,
  updating,
  search,
  onSearchChange,
  favoritesOnly,
  onToggleFavorites,
  sort,
  onSortChange,
  onClose,
  onCreate,
  onImport,
  onOpenMaker,
}: CharacterLibraryToolbarProps) {
  return (
    <header className="sticky top-0 z-10 border-b border-[var(--border)] bg-[var(--background)]/95 px-4 py-3 backdrop-blur-md sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            title="Close library"
            aria-label="Close library"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--secondary)] text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          >
            <ArrowLeft size="0.9375rem" aria-hidden="true" />
          </button>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold text-[var(--foreground)] sm:text-base">
              Browse your characters
            </h1>
            <p className="text-[0.6875rem] text-[var(--muted-foreground)]">
              {filteredCount} out of {totalCount} card(s)
              {updating && <span> {"\u00b7"} updating</span>}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onCreate}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-all hover:brightness-110"
          >
            <Plus size="0.8125rem" aria-hidden="true" />
            New
          </button>
          <button
            type="button"
            onClick={onImport}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            <Download size="0.8125rem" aria-hidden="true" />
            Import
          </button>
          <button
            type="button"
            onClick={onOpenMaker}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            <Sparkles size="0.8125rem" aria-hidden="true" />
            AI Maker
          </button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="relative flex min-w-[12rem] flex-1 items-center">
          <Search
            size="0.875rem"
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]"
          />
          <input
            type="search"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search characters (name:, tag:, description:, personality:, -tag:...)"
            aria-label="Search characters"
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 py-1.5 pl-9 pr-3 text-xs text-[var(--foreground)] outline-none transition-colors placeholder:text-[var(--muted-foreground)]/60 focus:border-[var(--primary)]/50 focus:ring-2 focus:ring-[var(--ring)]/40"
          />
        </label>

        <button
          type="button"
          onClick={onToggleFavorites}
          aria-pressed={favoritesOnly}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors",
            favoritesOnly
              ? "border-[var(--primary)]/45 bg-[var(--primary)]/12 text-[var(--primary)]"
              : "border-[var(--border)] bg-[var(--secondary)]/60 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
          )}
        >
          <Star size="0.75rem" className={cn(favoritesOnly && "fill-current")} aria-hidden="true" />
          Favorites
        </button>

        <select
          value={sort}
          onChange={(event) => onSortChange(event.target.value)}
          aria-label="Sort characters"
          className="rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none transition-colors hover:bg-[var(--accent)] focus:border-[var(--primary)]/50 focus:ring-2 focus:ring-[var(--ring)]/40"
        >
          <option value="name-asc" className="bg-[var(--card)] text-[var(--foreground)]">
            Name (A-Z)
          </option>
          <option value="name-desc" className="bg-[var(--card)] text-[var(--foreground)]">
            Name (Z-A)
          </option>
          <option value="newest" className="bg-[var(--card)] text-[var(--foreground)]">
            Newest
          </option>
          <option value="oldest" className="bg-[var(--card)] text-[var(--foreground)]">
            Oldest
          </option>
          <option value="favorites" className="bg-[var(--card)] text-[var(--foreground)]">
            Favorites first
          </option>
        </select>
      </div>
    </header>
  );
}
