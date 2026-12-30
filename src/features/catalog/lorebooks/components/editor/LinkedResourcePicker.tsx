import { useMemo, type ComponentType } from "react";
import { Plus, Search, X } from "lucide-react";
import { HelpTooltip } from "../../../../../shared/components/ui/HelpTooltip";
import { cn } from "../../../../../shared/lib/utils";

export type LinkedResourceItem = {
  id: string;
  name: string;
  description?: string | null;
  searchText?: string[];
  deleted?: boolean;
};

interface LinkedResourcePickerProps {
  label: string;
  help: string;
  emptyText: string;
  addLabel: string;
  searchPlaceholder: string;
  icon: ComponentType<{ size?: string | number; className?: string }>;
  items: LinkedResourceItem[];
  selectedIds: string[];
  search: string;
  onSearchChange: (value: string) => void;
  isLoading?: boolean;
  isError?: boolean;
  isOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
}

export function LinkedResourcePicker({
  label,
  help,
  emptyText,
  addLabel,
  searchPlaceholder,
  icon: Icon,
  items,
  selectedIds,
  search,
  onSearchChange,
  isLoading = false,
  isError = false,
  isOpen,
  onOpen,
  onClose,
  onAdd,
  onRemove,
}: LinkedResourcePickerProps) {
  const itemsById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const selectedItems = useMemo<LinkedResourceItem[]>(
    () =>
      selectedIds.map(
        (id) =>
          itemsById.get(id) ?? {
            id,
            name: "(deleted)",
            description: id,
            deleted: true,
          },
      ),
    [itemsById, selectedIds],
  );

  const unselectedItems = useMemo(() => items.filter((item) => !selectedIdSet.has(item.id)), [items, selectedIdSet]);

  const filteredUnselectedItems = useMemo(() => {
    const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return unselectedItems;
    return unselectedItems.filter((item) => {
      const haystack = (item.searchText ?? [item.name, item.description ?? ""]).join(" ").toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }, [search, unselectedItems]);

  const lowerLabel = label.toLowerCase();

  return (
    <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/45 p-3">
      <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--foreground)]">
        <Icon size="0.8125rem" className="text-amber-400" />
        <span>{label}</span>
        <HelpTooltip text={help} />
      </div>

      {selectedItems.length > 0 ? (
        <div className="space-y-1.5">
          {selectedItems.map((item) => (
            <div
              key={item.id}
              className={cn(
                "flex items-center justify-between gap-2 rounded-lg bg-[var(--secondary)] px-2.5 py-1.5 ring-1 ring-[var(--border)]",
                item.deleted && "opacity-75",
              )}
            >
              <div className="min-w-0">
                <p
                  className={cn(
                    "truncate text-xs font-medium",
                    item.deleted ? "italic text-[var(--muted-foreground)]" : "text-[var(--foreground)]",
                  )}
                >
                  {item.name}
                </p>
                {item.description && (
                  <p className="truncate text-[0.6875rem] text-[var(--muted-foreground)]">{item.description}</p>
                )}
              </div>
              <button
                type="button"
                aria-label={`Remove ${item.name}`}
                title={`Remove ${item.name}`}
                onClick={() => onRemove(item.id)}
                className="shrink-0 rounded-md p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
              >
                <X size="0.75rem" />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[0.6875rem] text-[var(--muted-foreground)]">{emptyText}</p>
      )}

      {!isOpen ? (
        <button
          type="button"
          aria-label={addLabel}
          onClick={onOpen}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:border-amber-400/50 hover:bg-[var(--accent)]/40 hover:text-[var(--foreground)]"
        >
          <Plus size="0.8125rem" />
          <span>{addLabel}</span>
        </button>
      ) : (
        <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--card)]/70 p-2">
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search
                size="0.75rem"
                className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]"
              />
              <input
                autoFocus
                value={search}
                onChange={(event) => onSearchChange(event.target.value)}
                placeholder={searchPlaceholder}
                aria-label={`Search ${lowerLabel}`}
                className="w-full rounded-md bg-[var(--secondary)] py-1 pl-7 pr-2 text-xs text-[var(--foreground)] ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)]/65 focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
              />
            </div>
            <button
              type="button"
              aria-label={`Close ${lowerLabel} picker`}
              title={`Close ${lowerLabel} picker`}
              onClick={onClose}
              className="rounded-md p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            >
              <X size="0.8125rem" />
            </button>
          </div>

          <div className="max-h-40 space-y-1 overflow-y-auto pr-0.5">
            {isLoading ? (
              <p className="px-2 py-2 text-center text-[0.6875rem] text-[var(--muted-foreground)]">Loading...</p>
            ) : isError ? (
              <p className="px-2 py-2 text-center text-[0.6875rem] text-[var(--destructive)]">
                {label} could not be loaded.
              </p>
            ) : unselectedItems.length === 0 ? (
              <p className="px-2 py-2 text-center text-[0.6875rem] text-[var(--muted-foreground)]">
                All {lowerLabel} already added.
              </p>
            ) : filteredUnselectedItems.length === 0 ? (
              <p className="px-2 py-2 text-center text-[0.6875rem] text-[var(--muted-foreground)]">No matches.</p>
            ) : (
              filteredUnselectedItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onAdd(item.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-[var(--accent)]"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-[var(--foreground)]">{item.name}</p>
                    {item.description && (
                      <p className="truncate text-[0.6875rem] text-[var(--muted-foreground)]">{item.description}</p>
                    )}
                  </div>
                  <Plus size="0.75rem" className="shrink-0 text-amber-400" />
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
