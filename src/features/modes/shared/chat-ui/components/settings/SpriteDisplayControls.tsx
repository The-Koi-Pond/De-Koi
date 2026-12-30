import { cn } from "../../../../../../shared/lib/utils";
import { hasSpriteDisplayMode, type SpriteDisplayMode } from "../../../../../runtime/visuals/sprite-display-modes";

const DISPLAY_MODE_OPTIONS: ReadonlyArray<{ mode: SpriteDisplayMode; label: string }> = [
  { mode: "expressions", label: "Expressions" },
  { mode: "full-body", label: "Full-body" },
];

export function SpriteDisplayModeToggle({
  modes,
  onToggle,
}: {
  modes: SpriteDisplayMode[];
  onToggle: (mode: SpriteDisplayMode) => void;
}) {
  return (
    <div className="space-y-1">
      <span className="block text-[0.625rem] text-[var(--muted-foreground)]">Sprite Types</span>
      <div
        role="group"
        aria-label="Sprite display modes"
        className="grid grid-cols-2 overflow-hidden rounded-md ring-1 ring-[var(--border)]"
      >
        {DISPLAY_MODE_OPTIONS.map((option, index) => {
          const active = hasSpriteDisplayMode(modes, option.mode);
          const lockedLastActive = active && modes.length <= 1;
          return (
            <button
              key={option.mode}
              type="button"
              aria-pressed={active}
              disabled={lockedLastActive}
              onClick={() => {
                if (!lockedLastActive) onToggle(option.mode);
              }}
              className={cn(
                "px-2.5 py-1.5 text-[0.625rem] font-medium transition-colors disabled:cursor-not-allowed",
                index > 0 && "border-l border-[var(--border)]",
                active
                  ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                  : "bg-[var(--background)] text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function SpriteToggleButton({
  active,
  disabled = false,
  onToggle,
}: {
  active: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        "shrink-0 rounded-md px-2 py-1 text-[0.625rem] font-medium ring-1 transition-colors disabled:cursor-not-allowed disabled:opacity-40",
        active
          ? "bg-[var(--primary)] text-[var(--primary-foreground)] ring-[var(--primary)]"
          : "bg-[var(--secondary)] text-[var(--foreground)] ring-[var(--border)] hover:bg-[var(--accent)]",
      )}
    >
      {active ? "Enabled" : "Enable"}
    </button>
  );
}
