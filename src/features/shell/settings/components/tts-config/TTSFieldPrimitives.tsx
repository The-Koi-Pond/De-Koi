import type { ReactNode } from "react";
import { cn } from "../../../../../shared/lib/utils";

export const TTS_INPUT_CLASS =
  "w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/60 focus:border-[var(--primary)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50";

interface FieldRowProps {
  label: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}

export function FieldRow({ label, htmlFor, children, className }: FieldRowProps) {
  return (
    <div className={cn("space-y-1.5", className)}>
      {htmlFor ? (
        <label htmlFor={htmlFor} className="block text-xs font-medium text-[var(--foreground)]">
          {label}
        </label>
      ) : (
        <div className="text-xs font-medium text-[var(--foreground)]">{label}</div>
      )}
      {children}
    </div>
  );
}

interface ToggleRowProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}

export function ToggleRow({ label, checked, onChange, disabled = false, className }: ToggleRowProps) {
  return (
    <label
      className={cn(
        "flex items-center gap-2 text-xs text-[var(--foreground)]",
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
        className,
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="h-3.5 w-3.5 rounded border-[var(--border)] accent-[var(--primary)]"
      />
      <span>{label}</span>
    </label>
  );
}
