import { useState, type ReactNode } from "react";
import { cn } from "../../../../../shared/lib/utils";
import type { STBulkScanItemBase } from "../../lib/st-bulk-import-model";

interface SelectableImportCategoryProps<T extends STBulkScanItemBase> {
  icon: ReactNode;
  label: string;
  items: T[];
  selectedIds: string[];
  onChangeSelected: (nextIds: string[]) => void;
  onToggleItem: (itemId: string, checked: boolean) => void;
  getItemLabel?: (item: T) => string;
  getItemDetails?: (item: T) => string | null;
  getItemBadge?: (item: T) => ReactNode;
}

export function SelectableImportCategory<T extends STBulkScanItemBase>({
  icon,
  label,
  items,
  selectedIds,
  onChangeSelected,
  onToggleItem,
  getItemLabel,
  getItemDetails,
  getItemBadge,
}: SelectableImportCategoryProps<T>) {
  const [expanded, setExpanded] = useState(() => items.length > 0 && items.length <= 8);
  const selectedSet = new Set(selectedIds);

  return (
    <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--background)]">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--secondary)]/40 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-[var(--foreground)]">
          <span className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true">
            {icon}
          </span>
          <span className="truncate">
            {label} ({selectedIds.length}/{items.length})
          </span>
        </div>

        {items.length > 0 && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onChangeSelected(items.map((item) => item.id))}
              className="rounded px-2 py-1 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            >
              All
            </button>
            <button
              type="button"
              onClick={() => onChangeSelected([])}
              className="rounded px-2 py-1 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            >
              None
            </button>
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
            >
              {expanded ? "Hide" : "Show"}
            </button>
          </div>
        )}
      </div>

      {expanded && items.length > 0 && (
        <div className="max-h-60 divide-y divide-[var(--border)]/40 overflow-y-auto">
          {items.map((item) => {
            const checked = selectedSet.has(item.id);
            const itemLabel = getItemLabel ? getItemLabel(item) : item.name;
            const details = getItemDetails ? getItemDetails(item) : null;
            const badge = getItemBadge ? getItemBadge(item) : null;

            return (
              <label
                key={item.id}
                className={cn(
                  "flex cursor-pointer items-start gap-2.5 px-3 py-2 text-xs transition-colors hover:bg-[var(--accent)]/40",
                  checked && "bg-[var(--primary)]/5",
                )}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(event) => onToggleItem(item.id, event.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-[var(--border)] accent-[var(--primary)]"
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate font-medium text-[var(--foreground)]">{itemLabel}</span>
                    {badge}
                    {checked && (
                      <span className="rounded-full bg-[var(--primary)]/15 px-2 py-0.5 text-xs font-medium text-[var(--primary)]">
                        Selected
                      </span>
                    )}
                  </div>
                  {details && <p className="truncate text-xs text-[var(--muted-foreground)]">{details}</p>}
                </div>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
