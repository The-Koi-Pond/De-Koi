import { Check, X } from "lucide-react";
import type { ChatSummaryEntry } from "../../../../../../engine/contracts/types/chat";
import { cn } from "../../../../../../shared/lib/utils";
import { summaryEntryMetaLine } from "./summary-popover-helpers";

interface SummaryEntriesListProps {
  entries: ChatSummaryEntry[];
  draft: string;
  editing: boolean;
  onDraftChange: (value: string) => void;
  onToggleEntry: (entryId: string) => void;
  onDeleteEntry: (entryId: string) => void;
  onStartEditEntry: (entry: ChatSummaryEntry) => void;
  onStartManualEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
}

export function SummaryEntriesList({
  entries,
  draft,
  editing,
  onDraftChange,
  onToggleEntry,
  onDeleteEntry,
  onStartEditEntry,
  onStartManualEdit,
  onCancelEdit,
  onSaveEdit,
}: SummaryEntriesListProps) {
  if (editing) {
    return (
      <div className="space-y-2.5 p-3.5">
        <textarea
          autoFocus
          rows={6}
          aria-label="Summary text"
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          placeholder="Write a summary..."
          className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-xs leading-relaxed text-[var(--foreground)] focus:border-[var(--primary)] focus:outline-none"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancelEdit}
            className="rounded-md px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onSaveEdit}
            className="rounded-md bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[var(--primary)]/90"
          >
            Save
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2.5 p-3.5">
      {entries.length > 0 && (
        <ul className="space-y-1.5">
          {entries.map((entry) => (
            <li
              key={entry.id}
              className={cn(
                "flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--background)]/60 p-2 transition-opacity",
                !entry.enabled && "opacity-60",
              )}
            >
              <button
                type="button"
                aria-pressed={entry.enabled}
                aria-label={entry.enabled ? `Disable ${entry.title}` : `Enable ${entry.title}`}
                title={entry.enabled ? "Disable summary entry" : "Enable summary entry"}
                onClick={() => onToggleEntry(entry.id)}
                className={cn(
                  "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
                  entry.enabled
                    ? "border-[var(--primary)] bg-[var(--primary)] text-white"
                    : "border-[var(--border)] bg-[var(--card)] text-transparent",
                )}
              >
                <Check size="0.65rem" aria-hidden="true" />
              </button>

              <button type="button" onClick={() => onStartEditEntry(entry)} className="min-w-0 flex-1 text-left">
                <p className="truncate text-xs font-medium text-[var(--foreground)]">{entry.title}</p>
                <p className="truncate text-[11px] text-[var(--muted-foreground)]">{summaryEntryMetaLine(entry)}</p>
              </button>

              <button
                type="button"
                aria-label={`Delete ${entry.title}`}
                title={`Delete ${entry.title}`}
                onClick={() => onDeleteEntry(entry.id)}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
              >
                <X size="0.75rem" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <button
        type="button"
        onClick={onStartManualEdit}
        className="w-full rounded-lg border border-dashed border-[var(--border)] bg-[var(--background)]/40 p-2.5 text-left text-xs leading-relaxed transition-colors hover:border-[var(--primary)]/50 hover:bg-[var(--accent)]/40"
      >
        {draft.trim() ? (
          <p className="max-h-44 overflow-y-auto whitespace-pre-wrap text-[var(--foreground)]">{draft}</p>
        ) : (
          <p className="italic text-[var(--muted-foreground)]">
            No summary yet. Click to write one, or press Generate.
          </p>
        )}
      </button>
    </div>
  );
}
