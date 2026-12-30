import { X } from "lucide-react";
import type { CharacterStat } from "../../../../engine/contracts/types/tracker-state";
import { getFiniteNumberInputValue } from "../../../../shared/lib/number-input";
import { getTrackerStatPercent } from "../../../runtime/world-state/index";
import { InlineEdit } from "./RoleplayHUDInlineEdit";

interface StatBarEditableProps {
  stat: CharacterStat;
  onUpdateName?: (name: string) => void;
  onUpdateValue: (value: number) => void;
  onUpdateMax: (max: number) => void;
  onRemove?: () => void;
}

export function StatBarEditable({ stat, onUpdateName, onUpdateValue, onUpdateMax, onRemove }: StatBarEditableProps) {
  const pct = getTrackerStatPercent(stat);
  const statLabel = stat.name || "stat";

  return (
    <div className="group space-y-1">
      <div className="flex items-center justify-between gap-1.5">
        {onUpdateName ? (
          <InlineEdit
            value={stat.name}
            onSave={onUpdateName}
            placeholder="Stat name"
            className="min-w-0 flex-1 text-[0.6875rem] font-medium text-[var(--foreground)]"
          />
        ) : (
          <span className="min-w-0 flex-1 truncate text-[0.6875rem] font-medium text-[var(--foreground)]">
            {stat.name}
          </span>
        )}

        <div className="flex shrink-0 items-center gap-0.5 text-[0.625rem] tabular-nums text-[var(--muted-foreground)]">
          <input
            type="number"
            value={Number.isFinite(stat.value) ? stat.value : 0}
            aria-label={`${statLabel} value`}
            onChange={(event) => {
              onUpdateValue(getFiniteNumberInputValue(event.currentTarget.valueAsNumber, stat.value));
            }}
            className="w-10 rounded bg-transparent px-1 py-0.5 text-right text-[0.625rem] tabular-nums text-[var(--foreground)] outline-none transition-colors hover:bg-[var(--accent)]/60 focus:bg-[var(--background)] focus:ring-1 focus:ring-[var(--primary)] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          <span aria-hidden="true">/</span>
          <input
            type="number"
            value={Number.isFinite(stat.max) ? stat.max : 0}
            aria-label={`${statLabel} max`}
            onChange={(event) => {
              onUpdateMax(getFiniteNumberInputValue(event.currentTarget.valueAsNumber, stat.max));
            }}
            className="w-10 rounded bg-transparent px-1 py-0.5 text-left text-[0.625rem] tabular-nums text-[var(--muted-foreground)] outline-none transition-colors hover:bg-[var(--accent)]/60 focus:bg-[var(--background)] focus:ring-1 focus:ring-[var(--primary)] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          {onRemove && (
            <button
              type="button"
              onClick={onRemove}
              title="Remove stat"
              aria-label={`Remove ${statLabel}`}
              className="inline-flex h-4 w-4 items-center justify-center rounded text-[var(--muted-foreground)] opacity-100 transition-opacity hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)] md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
            >
              <X size="0.625rem" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--muted)]/70">
        <div
          className="h-full rounded-full transition-[width] duration-200"
          style={{
            width: `${pct}%`,
            backgroundColor: stat.color || "#8b5cf6",
          }}
        />
      </div>
    </div>
  );
}
