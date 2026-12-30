import { useEffect, useId, useRef, useState } from "react";
import { cn } from "../../../../../shared/lib/utils";

type SelectOption = {
  value: string;
  label: string;
};

function clampInteger(raw: string, fallback: number, min?: number, max?: number): number {
  const parsed = parseInt(raw.trim(), 10);
  if (Number.isNaN(parsed)) return fallback;
  let next = parsed;
  if (min !== undefined && next < min) next = min;
  if (max !== undefined && next > max) next = max;
  return next;
}

export function CompactSelect({
  value,
  onChange,
  options,
  title,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<SelectOption>;
  title?: string;
  className?: string;
}) {
  return (
    <select
      value={value}
      title={title}
      aria-label={title}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => onChange(event.target.value)}
      className={cn(
        "h-6 min-w-0 rounded-md bg-[var(--background)]/80 px-1.5 text-[0.6875rem] text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)]/40 focus:outline-none focus:ring-1 focus:ring-amber-400/70",
        className,
      )}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

export function CompactNumber({
  value,
  onCommit,
  title,
  ariaLabel,
  prefix,
  suffix,
  min,
  max,
}: {
  value: number;
  onCommit: (value: number) => void;
  title?: string;
  ariaLabel: string;
  prefix?: string;
  suffix?: string;
  min?: number;
  max?: number;
}) {
  const [draft, setDraft] = useState(() => String(value));
  const cancelNextBlurRef = useRef(false);

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = () => {
    if (cancelNextBlurRef.current) {
      cancelNextBlurRef.current = false;
      setDraft(String(value));
      return;
    }
    const next = clampInteger(draft, value, min, max);
    setDraft(String(next));
    if (next !== value) {
      onCommit(next);
    }
  };

  return (
    <label
      title={title}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      className="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-md bg-[var(--background)]/80 px-1.5 text-[0.6875rem] text-[var(--muted-foreground)] ring-1 ring-[var(--border)] focus-within:ring-amber-400/70"
    >
      {prefix && <span className="select-none">{prefix}</span>}
      <input
        type="text"
        inputMode="numeric"
        aria-label={ariaLabel}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            cancelNextBlurRef.current = true;
            setDraft(String(value));
            event.currentTarget.blur();
          }
        }}
        className="w-8 bg-transparent text-right text-[0.6875rem] tabular-nums text-[var(--foreground)] focus:outline-none"
      />
      {suffix && <span className="select-none">{suffix}</span>}
    </label>
  );
}

export function MobileSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<SelectOption>;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 w-full min-w-0 rounded-lg bg-[var(--background)] px-2.5 text-xs text-[var(--foreground)] ring-1 ring-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function MobileNumber({
  label,
  value,
  onCommit,
  min,
  max,
  suffix,
}: {
  label: string;
  value: number;
  onCommit: (value: number) => void;
  min?: number;
  max?: number;
  suffix?: string;
}) {
  const id = useId();
  const [draft, setDraft] = useState(() => String(value));
  const cancelNextBlurRef = useRef(false);

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = () => {
    if (cancelNextBlurRef.current) {
      cancelNextBlurRef.current = false;
      setDraft(String(value));
      return;
    }
    const next = clampInteger(draft, value, min, max);
    setDraft(String(next));
    if (next !== value) {
      onCommit(next);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
        {label}
      </label>
      <div className="flex h-9 min-w-0 items-center rounded-lg bg-[var(--background)] px-2.5 ring-1 ring-[var(--border)] focus-within:ring-2 focus-within:ring-[var(--ring)]">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              event.preventDefault();
              cancelNextBlurRef.current = true;
              setDraft(String(value));
              event.currentTarget.blur();
            }
          }}
          className="w-full min-w-0 bg-transparent text-xs tabular-nums text-[var(--foreground)] focus:outline-none"
        />
        {suffix && <span className="ml-1 shrink-0 select-none text-xs text-[var(--muted-foreground)]">{suffix}</span>}
      </div>
    </div>
  );
}
