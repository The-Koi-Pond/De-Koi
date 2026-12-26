import { cn } from "../../../../../../shared/lib/utils";

export function ToggleRow({
  label,
  description,
  checked,
  onToggle,
  disabled = false,
  className,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn("flex items-center justify-between gap-3 rounded-lg bg-[var(--secondary)] px-3 py-2.5", className)}
    >
      <div className="min-w-0 flex-1">
        <span className="block text-xs font-medium text-[var(--foreground)]">{label}</span>
        {description && (
          <p className="mt-0.5 text-[0.625rem] leading-relaxed text-[var(--muted-foreground)]">{description}</p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={onToggle}
        className={cn(
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]",
          checked ? "bg-[var(--primary)]" : "bg-[var(--muted-foreground)]/30",
          disabled && "cursor-not-allowed opacity-50",
        )}
      >
        <span
          className={cn(
            "inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform",
            checked ? "translate-x-[1.125rem]" : "translate-x-[0.1875rem]",
          )}
        />
      </button>
    </div>
  );
}
