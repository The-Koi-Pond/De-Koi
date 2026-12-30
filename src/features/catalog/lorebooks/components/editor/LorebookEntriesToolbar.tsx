import { CheckSquare2, FolderPlus, Plus, Search, X } from "lucide-react";
import type { Lorebook } from "../../../../../engine/contracts/types/lorebook";
import { cn } from "../../../../../shared/lib/utils";

export type EntrySortKey = "order" | "name-asc" | "name-desc" | "tokens" | "keys" | "newest" | "oldest";

interface LorebookEntriesToolbarProps {
  search: string;
  sort: EntrySortKey;
  selectionMode: boolean;
  onSearchChange: (value: string) => void;
  onSortChange: (sort: EntrySortKey) => void;
  onToggleSelectionMode: () => void;
  onAddFolder: () => void;
  onAddEntry: () => void;
}

export function LorebookEntriesToolbar({
  search,
  sort,
  selectionMode,
  onSearchChange,
  onSortChange,
  onToggleSelectionMode,
  onAddFolder,
  onAddEntry,
}: LorebookEntriesToolbarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-[11rem] flex-1">
        <Search
          size="0.8125rem"
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]"
        />
        <input
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="Search entries…"
          aria-label="Search entries"
          className="w-full rounded-lg bg-[var(--secondary)] py-1.5 pl-8 pr-7 text-xs text-[var(--foreground)] ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)]/65 focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
        />
        {search.length > 0 && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => onSearchChange("")}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <X size="0.75rem" />
          </button>
        )}
      </div>

      <select
        value={sort}
        onChange={(event) => onSortChange(event.target.value as EntrySortKey)}
        aria-label="Sort entries"
        className="rounded-lg bg-[var(--secondary)] px-2.5 py-1.5 text-xs text-[var(--foreground)] ring-1 ring-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
      >
        <option value="order">Order</option>
        <option value="name-asc">Name A→Z</option>
        <option value="name-desc">Name Z→A</option>
        <option value="tokens">Tokens ↓</option>
        <option value="keys">Keys ↓</option>
        <option value="newest">Newest</option>
        <option value="oldest">Oldest</option>
      </select>

      <button
        type="button"
        onClick={onToggleSelectionMode}
        aria-pressed={selectionMode}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium ring-1 transition-colors",
          selectionMode
            ? "bg-amber-400/15 text-amber-300 ring-amber-400/35"
            : "bg-[var(--secondary)] text-[var(--foreground)] ring-[var(--border)] hover:bg-[var(--accent)]",
        )}
      >
        <CheckSquare2 size="0.8125rem" />
        <span>Select</span>
      </button>

      <button
        type="button"
        onClick={onAddFolder}
        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--secondary)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)]"
      >
        <FolderPlus size="0.8125rem" />
        <span>Add Folder</span>
      </button>

      <button
        type="button"
        onClick={onAddEntry}
        className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-400 to-orange-500 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition-opacity hover:opacity-95"
      >
        <Plus size="0.8125rem" />
        <span>Add Entry</span>
      </button>
    </div>
  );
}

interface LorebookEntrySelectionToolbarProps {
  selectedCount: number;
  visibleEntryCount: number;
  transferTargetLorebooks: Lorebook[];
  transferTargetId: string;
  transferPending: boolean;
  unvectorizePending: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  onTransferTargetChange: (id: string) => void;
  onCopy: () => void;
  onMove: () => void;
  onUnvectorize: () => void;
  onDone: () => void;
}

export function LorebookEntrySelectionToolbar({
  selectedCount,
  visibleEntryCount,
  transferTargetLorebooks,
  transferTargetId,
  transferPending,
  unvectorizePending,
  onSelectAll,
  onClear,
  onTransferTargetChange,
  onCopy,
  onMove,
  onUnvectorize,
  onDone,
}: LorebookEntrySelectionToolbarProps) {
  const hasTargets = transferTargetLorebooks.length > 0;
  const transferDisabled = selectedCount === 0 || !hasTargets || !transferTargetId || transferPending;

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs">
      <span className="font-semibold text-amber-300">{selectedCount} selected</span>

      <button
        type="button"
        onClick={onSelectAll}
        disabled={visibleEntryCount === 0}
        className="rounded-lg bg-[var(--secondary)] px-2 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:opacity-45"
      >
        Select all
      </button>

      <button
        type="button"
        onClick={onClear}
        disabled={selectedCount === 0}
        className="rounded-lg bg-[var(--secondary)] px-2 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:opacity-45"
      >
        Clear
      </button>

      <select
        value={hasTargets ? transferTargetId : ""}
        onChange={(event) => onTransferTargetChange(event.target.value)}
        disabled={!hasTargets || transferPending}
        aria-label="Target lorebook"
        className="min-w-[10rem] max-w-[15rem] rounded-lg bg-[var(--secondary)] px-2 py-1 text-[0.6875rem] text-[var(--foreground)] ring-1 ring-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)] disabled:opacity-55"
      >
        {hasTargets ? (
          transferTargetLorebooks.map((lorebook) => (
            <option key={lorebook.id} value={lorebook.id}>
              {lorebook.name}
            </option>
          ))
        ) : (
          <option value="">Create another lorebook first</option>
        )}
      </select>

      <button
        type="button"
        onClick={onCopy}
        disabled={transferDisabled}
        className="rounded-lg bg-[var(--secondary)] px-2.5 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
      >
        Copy
      </button>

      <button
        type="button"
        onClick={onMove}
        disabled={transferDisabled}
        className="rounded-lg bg-[var(--secondary)] px-2.5 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
      >
        Move
      </button>

      <button
        type="button"
        onClick={onUnvectorize}
        disabled={selectedCount === 0 || unvectorizePending}
        className="rounded-lg bg-[var(--secondary)] px-2.5 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
      >
        Unvectorize
      </button>

      <button
        type="button"
        onClick={onDone}
        className="ml-auto rounded-lg bg-amber-400/20 px-2.5 py-1 text-[0.6875rem] font-semibold text-amber-200 transition-colors hover:bg-amber-400/30"
      >
        Done
      </button>
    </div>
  );
}
