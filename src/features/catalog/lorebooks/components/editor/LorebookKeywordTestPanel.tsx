import { ChevronDown, FlaskConical, X } from "lucide-react";
import type { LorebookActivationTraceEntry } from "../../../../../engine/contracts/types/lorebook";
import { cn } from "../../../../../shared/lib/utils";

export interface KeywordTraceSummary {
  displayedMatchCount: number;
  enabledEntryCount: number;
  firstSkipped: LorebookActivationTraceEntry | undefined;
  includedCount: number;
  matchedCount: number;
  skippedCount: number;
  traceScopeLabel: "Trace" | "Visible trace";
}

export function getKeywordTraceSummary(
  traceEntries: LorebookActivationTraceEntry[],
  visibleTraceEntryIds: string[],
  visibleEnabledEntryCount: number,
): KeywordTraceSummary {
  const visibleIds = new Set(visibleTraceEntryIds);
  const scoped = traceEntries.filter((entry) => visibleIds.has(entry.entryId));
  let includedCount = 0;
  let matchedCount = 0;
  let skippedCount = 0;
  for (const entry of scoped) {
    if (entry.status === "included") includedCount += 1;
    else if (entry.status === "matched") matchedCount += 1;
    else if (entry.status === "skipped") skippedCount += 1;
  }

  return {
    displayedMatchCount: includedCount,
    enabledEntryCount: visibleEnabledEntryCount,
    firstSkipped: scoped.find((entry) => entry.status === "skipped"),
    includedCount,
    matchedCount,
    skippedCount,
    traceScopeLabel: scoped.length === traceEntries.length ? "Trace" : "Visible trace",
  };
}

interface LorebookKeywordTestPanelProps {
  open: boolean;
  text: string;
  previewActive: boolean;
  traceEntries: LorebookActivationTraceEntry[];
  visibleTraceEntryIds: string[];
  visibleEnabledEntryCount: number;
  onOpenChange: (open: boolean) => void;
  onTextChange: (text: string) => void;
}

export function LorebookKeywordTestPanel({
  open,
  text,
  previewActive,
  traceEntries,
  visibleTraceEntryIds,
  visibleEnabledEntryCount,
  onOpenChange,
  onTextChange,
}: LorebookKeywordTestPanelProps) {
  const summary = getKeywordTraceSummary(traceEntries, visibleTraceEntryIds, visibleEnabledEntryCount);

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--secondary)]/50">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]/40"
      >
        <span className="flex items-center gap-2">
          <FlaskConical size="0.875rem" className="text-amber-400" />
          <span>Keyword test</span>
          {previewActive && (
            <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[0.625rem] font-semibold text-emerald-300 ring-1 ring-emerald-400/30">
              {summary.displayedMatchCount} {summary.displayedMatchCount === 1 ? "match" : "matches"}
            </span>
          )}
        </span>
        <ChevronDown
          size="0.875rem"
          className={cn("text-[var(--muted-foreground)] transition-transform", open ? "rotate-180" : "rotate-0")}
        />
      </button>

      {open && (
        <div className="space-y-2 border-t border-[var(--border)] px-3 py-2.5">
          <p className="text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
            Paste sample text to preview which enabled entries would trigger on it. Timing rules are ignored during
            testing.
          </p>
          <div className="relative">
            <textarea
              value={text}
              onChange={(event) => onTextChange(event.target.value)}
              placeholder="Paste a paragraph or sample messages here…"
              rows={4}
              className="w-full resize-y rounded-lg bg-[var(--secondary)] p-2.5 pr-8 text-xs text-[var(--foreground)] ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)]/65 focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
            />
            {text.length > 0 && (
              <button
                type="button"
                aria-label="Clear keyword test"
                title="Clear keyword test"
                onClick={() => onTextChange("")}
                className="absolute right-2 top-2 rounded-md p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
              >
                <X size="0.8125rem" />
              </button>
            )}
          </div>

          {previewActive && (
            <div className="space-y-1 rounded-lg bg-[var(--card)]/60 px-2.5 py-2 text-[0.6875rem] text-[var(--muted-foreground)] ring-1 ring-[var(--border)]">
              <p className="font-medium text-[var(--foreground)]">
                {summary.displayedMatchCount === 0
                  ? "No visible entries would activate on this text."
                  : `${summary.displayedMatchCount} of ${summary.enabledEntryCount} visible enabled ${
                      summary.enabledEntryCount === 1 ? "entry" : "entries"
                    } would activate.`}
              </p>
              <p>
                {summary.traceScopeLabel}: {summary.includedCount} included, {summary.matchedCount} matched,{" "}
                {summary.skippedCount} skipped
              </p>
              {summary.firstSkipped && (
                <p className="truncate text-[0.625rem]">
                  First skipped: {summary.firstSkipped.name} - {summary.firstSkipped.hint}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
