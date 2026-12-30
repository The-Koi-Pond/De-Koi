import { Package, Plus, X } from "lucide-react";
import type { InventoryItem } from "../../../../engine/contracts/types/tracker-state";
import { getFiniteNumberInputValue } from "../../../../shared/lib/number-input";
import {
  appendTrackerListItem,
  createManualInventoryItem,
  removeTrackerListItem,
  replaceTrackerListItem,
} from "../../../runtime/world-state/index";
import { InlineEdit } from "./RoleplayHUDInlineEdit";
import {
  bodyClass,
  emptyClass,
  headerClass,
  sectionPadding,
  type TrackerSectionLayout,
} from "./RoleplayHUDTrackerSectionLayout";

interface InventoryTrackerSectionProps {
  items: InventoryItem[];
  onUpdate: (items: InventoryItem[]) => void;
  layout?: TrackerSectionLayout;
}

export function InventoryTrackerSection({ items, onUpdate, layout = "panel" }: InventoryTrackerSectionProps) {
  return (
    <div className={sectionPadding(layout)}>
      <div className={headerClass(layout)}>
        <span className="text-[0.6875rem] font-semibold text-[var(--foreground)]">Inventory ({items.length})</span>
        <button
          type="button"
          onClick={() => onUpdate(appendTrackerListItem(items, createManualInventoryItem()))}
          className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary)]/15"
        >
          <Plus size="0.625rem" aria-hidden="true" />
          <span>Add</span>
        </button>
      </div>

      <div className={bodyClass(layout, "space-y-1")}>
        {items.length === 0 ? (
          <p className={emptyClass(layout)}>Inventory empty</p>
        ) : (
          items.map((item, idx) => (
            <div
              key={item.inventoryItemId || idx}
              className="group/item flex items-center gap-1.5 rounded-md px-1 py-0.5 hover:bg-[var(--accent)]/40"
            >
              <Package size="0.6875rem" aria-hidden="true" className="shrink-0 text-amber-400/80" />

              <InlineEdit
                value={item.name}
                onSave={(name) => onUpdate(replaceTrackerListItem(items, idx, { ...item, name }))}
                placeholder="Item name"
                className="min-w-0 flex-1 text-[0.6875rem] text-[var(--foreground)]"
              />

              <input
                type="number"
                min={0}
                value={Number.isFinite(item.quantity) ? item.quantity : 0}
                title="Quantity"
                aria-label={`${item.name || "Item"} quantity`}
                onChange={(event) => {
                  const quantity = getFiniteNumberInputValue(event.currentTarget.valueAsNumber, item.quantity, {
                    min: 0,
                  });
                  onUpdate(replaceTrackerListItem(items, idx, { ...item, quantity }));
                }}
                className="w-10 shrink-0 rounded bg-transparent px-1 py-0.5 text-right text-[0.625rem] tabular-nums text-[var(--muted-foreground)] outline-none transition-colors hover:bg-[var(--accent)]/60 focus:bg-[var(--background)] focus:text-[var(--foreground)] focus:ring-1 focus:ring-[var(--primary)] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />

              <button
                type="button"
                onClick={() => onUpdate(removeTrackerListItem(items, idx))}
                title="Remove item"
                aria-label={`Remove ${item.name || "item"}`}
                className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] opacity-100 transition-opacity hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)] md:opacity-0 md:group-hover/item:opacity-100 md:focus-visible:opacity-100"
              >
                <X size="0.625rem" aria-hidden="true" />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
