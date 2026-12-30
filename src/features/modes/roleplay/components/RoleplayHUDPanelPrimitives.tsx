import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Pencil, RefreshCw, Sparkles } from "lucide-react";
import { cn } from "../../../../shared/lib/utils";
import { InlineEdit } from "./RoleplayHUDInlineEdit";

export const EMPTY_STATE = "text-[0.625rem] text-[var(--muted-foreground)]/60 text-center py-1";

interface TrackerSectionRefreshProps {
  agentType: string;
  onRerunSingleTracker?: (agentType: string) => void;
  busy?: boolean;
  title?: string;
}

export function TrackerSectionRefresh({
  agentType,
  onRerunSingleTracker,
  busy = false,
  title,
}: TrackerSectionRefreshProps) {
  if (!onRerunSingleTracker) {
    return null;
  }

  const label = title ?? `Re-run ${agentType} only`;

  return (
    <button
      type="button"
      disabled={busy}
      onClick={(event) => {
        event.preventDefault();
        onRerunSingleTracker(agentType);
      }}
      title={label}
      aria-label={label}
      className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:pointer-events-none disabled:opacity-45"
    >
      <RefreshCw size="0.6875rem" aria-hidden="true" className={cn(busy && "animate-spin")} />
    </button>
  );
}

interface PersonaStatusFieldProps {
  value: string;
  onSave?: (value: string) => void;
}

export function PersonaStatusField({ value, onSave }: PersonaStatusFieldProps) {
  return (
    <div className="rounded-lg border border-violet-500/25 bg-violet-500/10 px-2 py-1.5">
      <div className="mb-0.5 flex items-center gap-1 text-[0.625rem] font-medium uppercase tracking-wider text-violet-300">
        <Sparkles size="0.625rem" aria-hidden="true" className="shrink-0" />
        <span>Current Status</span>
      </div>
      <InlineEdit
        value={value}
        onSave={onSave ?? (() => {})}
        placeholder="Status not tracked"
        scrollOnHover
        className="w-full text-[0.6875rem] text-[var(--foreground)]"
      />
    </div>
  );
}

interface LabeledEditProps {
  label: string;
  value: string;
  onSave: (value: string) => void;
}

export function LabeledEdit({ label, value, onSave }: LabeledEditProps) {
  return (
    <div className="flex min-w-0 items-center gap-1 text-[0.625rem]">
      <span className="w-10 shrink-0 text-[var(--muted-foreground)]">{label}</span>
      <InlineEdit
        value={value}
        onSave={onSave}
        placeholder="—"
        scrollOnHover
        className="min-w-0 flex-1 text-[0.625rem]"
      />
    </div>
  );
}

interface WorldFieldRowProps {
  icon: ReactNode;
  label: string;
  value: string;
  onSave: (value: string) => void;
  accent?: string;
}

export function WorldFieldRow({ icon, label, value, onSave, accent }: WorldFieldRowProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) {
      setDraft(value);
    }
  }, [editing, value]);

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  const startEdit = useCallback(() => {
    setDraft(value);
    setEditing(true);
  }, [value]);

  const commit = useCallback(() => {
    const trimmed = draft.trim();
    if (trimmed && trimmed !== value) {
      onSave(trimmed);
    }
    setEditing(false);
  }, [draft, onSave, value]);

  const cancel = useCallback(() => {
    setDraft(value);
    setEditing(false);
  }, [value]);

  const lowerLabel = label.toLowerCase();

  return (
    <div className="group flex items-start gap-2 px-3 py-2">
      <div className={cn("mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center", accent)}>{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="text-[0.625rem] font-medium uppercase tracking-wider text-[var(--muted-foreground)]">
          {label}
        </div>
        {editing ? (
          <input
            ref={inputRef}
            type="text"
            value={draft}
            placeholder={label}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commit();
              } else if (event.key === "Escape") {
                event.preventDefault();
                cancel();
              }
            }}
            className="mt-0.5 w-full rounded border border-[var(--primary)]/50 bg-[var(--background)] px-1.5 py-0.5 text-xs text-[var(--foreground)] outline-none focus:ring-1 focus:ring-[var(--primary)]"
          />
        ) : (
          <div className="mt-0.5 flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={startEdit}
              className={cn(
                "min-w-0 flex-1 truncate text-left text-xs transition-colors hover:text-[var(--primary)]",
                value ? "text-[var(--foreground)]" : "italic text-[var(--muted-foreground)]/60",
              )}
            >
              {value || `Set ${lowerLabel}…`}
            </button>
            <button
              type="button"
              onClick={startEdit}
              title={`Edit ${lowerLabel}`}
              aria-label={`Edit ${lowerLabel}`}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] opacity-100 transition-opacity hover:bg-[var(--accent)] hover:text-[var(--foreground)] md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
            >
              <Pencil size="0.625rem" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
