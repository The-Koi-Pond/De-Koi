import { ChevronDown, ChevronRight, Trash2 } from "lucide-react";
import { cn } from "../../../../../../shared/lib/utils";
import { AutoSizingTextarea } from "./AutoSizingTextarea";
import type { SummaryListEntry } from "./summaries-editor-helpers";

interface SummaryEntryAccordionProps {
  item: SummaryListEntry;
  isOpen: boolean;
  onToggle: () => void;
  onSummaryChange: (nextSummary: string) => void;
  onKeyDetailChange: (index: number, nextValue: string) => void;
  onKeyDetailDelete: (index: number) => void;
  onKeyDetailAdd: () => void;
}

export function SummaryEntryAccordion({
  item,
  isOpen,
  onToggle,
  onSummaryChange,
  onKeyDetailChange,
  onKeyDetailDelete,
  onKeyDetailAdd,
}: SummaryEntryAccordionProps) {
  const tokenLabel = `~${item.tokens.toLocaleString()} ${item.tokens === 1 ? "token" : "tokens"}`;

  return (
    <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--background)]/40">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--accent)]/60"
      >
        <div className="flex min-w-0 items-center gap-2">
          {isOpen ? (
            <ChevronDown size="0.875rem" className="shrink-0 text-[var(--muted-foreground)]" />
          ) : (
            <ChevronRight size="0.875rem" className="shrink-0 text-[var(--muted-foreground)]" />
          )}
          <span className="truncate text-xs font-medium text-[var(--foreground)]">{item.label}</span>
          <span
            className={cn(
              "max-md:hidden shrink-0 rounded-full px-2 py-0.5 text-[0.625rem] font-medium uppercase tracking-wide",
              item.kind === "week"
                ? "bg-[var(--primary)]/15 text-[var(--primary)]"
                : "bg-[var(--secondary)] text-[var(--muted-foreground)]",
            )}
          >
            {item.kind}
          </span>
        </div>
        <span className="shrink-0 text-[0.6875rem] text-[var(--muted-foreground)]">{tokenLabel}</span>
      </button>

      {isOpen && (
        <div className="space-y-3 border-t border-[var(--border)] px-3.5 py-3">
          <label className="block space-y-1">
            <span className="block text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Summary</span>
            <AutoSizingTextarea
              aria-label={`Summary for ${item.label}`}
              value={item.entry.summary}
              onChange={(event) => onSummaryChange(event.target.value)}
              placeholder="Narrative recap..."
              rows={2}
            />
          </label>

          <div className="space-y-2">
            <span className="block text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Key Details</span>
            {item.entry.keyDetails.length === 0 ? (
              <p className="text-xs italic text-[var(--muted-foreground)]">No key details.</p>
            ) : (
              <div className="space-y-2">
                {item.entry.keyDetails.map((detail, index) => (
                  <div key={index} className="flex items-start gap-2">
                    <AutoSizingTextarea
                      aria-label={`Key detail ${index + 1} for ${item.label}`}
                      value={detail}
                      onChange={(event) => onKeyDetailChange(index, event.target.value)}
                      placeholder="Important fact to remember..."
                      rows={1}
                      className="flex-1"
                    />
                    <button
                      type="button"
                      onClick={() => onKeyDetailDelete(index)}
                      title="Delete key detail"
                      aria-label="Delete key detail"
                      className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
                    >
                      <Trash2 size="0.8125rem" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={onKeyDetailAdd}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[var(--primary)] transition-colors hover:bg-[var(--accent)]"
            >
              + Add key detail
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
