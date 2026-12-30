import { ChevronDown, ChevronRight, Globe, Loader2, X } from "lucide-react";
import { useMemo, useState, type CSSProperties } from "react";
import type {
  LorebookActivationTraceEntry,
  LorebookActivationTraceReason,
  LorebookActivationTraceStatus,
} from "../../../../engine/contracts/types/lorebook";
import { QueryErrorState } from "../../../../shared/components/ui/QueryErrorState";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { cn } from "../../../../shared/lib/utils";
import { useActiveLorebookEntries } from "../../../catalog/lorebooks/index";

type TraceFilter = "included" | "matched" | "skipped" | "all";

interface WorldInfoPanelProps {
  chatId: string;
  isMobile?: boolean;
  onClose?: () => void;
}

const REASON_LABELS: Record<LorebookActivationTraceReason, string> = {
  keyword_match: "Keyword match",
  constant: "Constant",
  sticky: "Sticky",
  semantic_match: "Semantic match",
  primary_key_miss: "Key miss",
  secondary_key_miss: "Secondary key miss",
  disabled: "Disabled",
  scope_filter: "Out of scope",
  condition_miss: "Condition miss",
  schedule_miss: "Schedule miss",
  timing_blocked: "Timing blocked",
  probability_failed: "Probability failed",
  group_loser: "Group loser",
  budget_lorebook: "Lorebook budget",
  budget_chat: "Chat budget",
  budget_both: "Token budget",
  folder_disabled: "Folder disabled",
  empty_content: "Empty content",
  position_disabled: "Position disabled",
  recursion_blocked: "Recursion blocked",
  recursion_excluded: "Recursion excluded",
  recursion_delayed: "Recursion delayed",
  unscanned: "Not scanned",
};

const EMPTY_MESSAGES: Record<TraceFilter, string> = {
  included: "No included entries for this scan",
  matched: "No matched entries were skipped",
  skipped: "No skipped entries for this scan",
  all: "No lorebook trace entries for this scan",
};

const STATUS_LABELS: Record<LorebookActivationTraceStatus, string> = {
  included: "Included",
  matched: "Matched",
  skipped: "Skipped",
};

function StatusDot({ status }: { status: LorebookActivationTraceStatus }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block h-2 w-2 shrink-0 rounded-full",
        status === "included" && "bg-emerald-500",
        status === "matched" && "bg-amber-500 cb-shape-ring",
        status === "skipped" && "bg-zinc-400 cb-shape-bar",
      )}
    />
  );
}

function formatInjectionPosition(injection: LorebookActivationTraceEntry["injection"]): string {
  if (injection.position <= 0) return "Before Char";
  if (injection.position === 1) return "After Char";
  return `At Depth ${injection.depth}`;
}

export function WorldInfoPanel({ chatId, isMobile = false, onClose }: WorldInfoPanelProps) {
  const { data, isLoading, isError, error, refetch } = useActiveLorebookEntries(chatId, true, {
    includeTestScanTrigger: true,
  });

  const [filter, setFilter] = useState<TraceFilter>("all");
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const traceEntries = useMemo(() => data?.activationTrace?.entries ?? [], [data?.activationTrace?.entries]);

  const activeContentById = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of data?.entries ?? []) {
      map.set(entry.id, entry.content);
    }
    return map;
  }, [data?.entries]);

  const counts = useMemo(() => {
    let included = 0;
    let matched = 0;
    let skipped = 0;
    for (const entry of traceEntries) {
      if (entry.status === "included") included += 1;
      else if (entry.status === "matched") matched += 1;
      else skipped += 1;
    }
    return { included, matched, skipped, all: traceEntries.length };
  }, [traceEntries]);

  const filteredEntries = useMemo(() => {
    if (filter === "all") return traceEntries;
    return traceEntries.filter((entry) => entry.status === filter);
  }, [filter, traceEntries]);

  const toggleRow = (rowKey: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowKey)) {
        next.delete(rowKey);
      } else {
        next.add(rowKey);
      }
      return next;
    });
  };

  const tabs: Array<{ id: TraceFilter; label: string; count: number }> = [
    { id: "included", label: "Included", count: counts.included },
    { id: "matched", label: "Matched", count: counts.matched },
    { id: "skipped", label: "Skipped", count: counts.skipped },
    { id: "all", label: "All", count: counts.all },
  ];

  return (
    <div
      className="flex flex-col text-[var(--foreground)]"
      style={{ "--cb-cutout": "var(--popover)" } as CSSProperties}
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-3 py-2.5">
        <div className="flex items-center gap-1.5">
          <Globe size="0.875rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
          <h3 className="m-0 text-xs font-semibold">Lorebook Inspector</h3>
        </div>
        {isMobile && onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Lorebook Inspector"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <X size="0.875rem" aria-hidden="true" />
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center gap-2 px-3 py-6 text-xs text-[var(--muted-foreground)]">
          <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
          <span>Scanning entries...</span>
        </div>
      ) : isError ? (
        <div className="p-3">
          <QueryErrorState
            compact
            title="Lorebook scan failed"
            message={toUserMessage(error, "lorebookScan")}
            onRetry={() => void refetch()}
          />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--card)]/50 px-3 py-2 text-[0.6875rem]">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5 text-[var(--foreground)]">
                <StatusDot status="included" />
                <span>{counts.included} included</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-[var(--muted-foreground)]">
                <StatusDot status="matched" />
                <span>{counts.matched} matched</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-[var(--muted-foreground)]">
                <StatusDot status="skipped" />
                <span>{counts.skipped} skipped</span>
              </span>
            </div>
            {typeof data?.totalTokens === "number" && data.totalTokens > 0 && (
              <span className="text-[0.625rem] text-[var(--muted-foreground)]">~{data.totalTokens} tokens</span>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Filter lorebook trace entries"
            className="grid grid-cols-4 gap-1 border-b border-[var(--border)] p-1.5"
          >
            {tabs.map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(tab.id)}
                  className={cn(
                    "inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[0.6875rem] font-medium transition-colors",
                    active
                      ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                      : "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
                  )}
                >
                  <span className="truncate">{tab.label}</span>
                  <span
                    className={cn(
                      "rounded-full px-1 text-[0.625rem]",
                      active
                        ? "bg-black/20 text-[var(--primary-foreground)]"
                        : "bg-[var(--muted)] text-[var(--muted-foreground)]",
                    )}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {filteredEntries.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-[var(--muted-foreground)]">{EMPTY_MESSAGES[filter]}</div>
          ) : (
            <div className="divide-y divide-[var(--border)]/60">
              {filteredEntries.map((entry) => {
                const rowKey = `${entry.lorebookId}:${entry.entryId}`;
                const expanded = expandedIds.has(rowKey);
                const visibleKeys = entry.matchedKeys.slice(0, 6);
                const extraKeysCount = Math.max(0, entry.matchedKeys.length - 6);
                const activeContent = entry.status === "included" ? activeContentById.get(entry.entryId) : undefined;
                const hasTiming =
                  !!entry.timing &&
                  (entry.timing.stickyCount > 0 ||
                    entry.timing.cooldownRemaining > 0 ||
                    entry.timing.delayRemaining > 0);

                return (
                  <div key={rowKey} className="text-xs">
                    <button
                      type="button"
                      onClick={() => toggleRow(rowKey)}
                      aria-expanded={expanded}
                      className="flex w-full items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-[var(--accent)]/60"
                    >
                      <span className="mt-1">
                        <StatusDot status={entry.status} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium text-[var(--foreground)]">
                            {entry.name || "Untitled entry"}
                          </span>
                          <span className="shrink-0 rounded bg-[var(--muted)] px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)]">
                            {REASON_LABELS[entry.reason]}
                          </span>
                        </div>
                        {entry.hint && (
                          <p className="m-0 mt-0.5 line-clamp-2 text-[0.6875rem] leading-snug text-[var(--muted-foreground)]">
                            {entry.hint}
                          </p>
                        )}
                      </div>
                      <span className="mt-0.5 shrink-0 text-[var(--muted-foreground)]" aria-hidden="true">
                        {expanded ? <ChevronDown size="0.8125rem" /> : <ChevronRight size="0.8125rem" />}
                      </span>
                    </button>

                    {expanded && (
                      <div className="space-y-2 border-t border-[var(--border)]/40 bg-[var(--card)]/40 px-3 py-2.5 text-[0.6875rem]">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--muted-foreground)]">
                          <span>
                            <strong className="font-medium text-[var(--foreground)]">Status:</strong>{" "}
                            {STATUS_LABELS[entry.status]}
                          </span>
                          <span>
                            <strong className="font-medium text-[var(--foreground)]">Position:</strong>{" "}
                            {formatInjectionPosition(entry.injection)} ({entry.injection.role}, order{" "}
                            {entry.injection.order})
                          </span>
                          <span>~{entry.tokenEstimate} tokens</span>
                        </div>

                        {visibleKeys.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[var(--muted-foreground)]">Keys:</span>
                            {visibleKeys.map((key) => (
                              <span
                                key={key}
                                className="rounded border border-[var(--border)] bg-[var(--background)] px-1.5 py-0.5 text-[0.625rem] text-[var(--foreground)]"
                              >
                                {key}
                              </span>
                            ))}
                            {extraKeysCount > 0 && (
                              <span className="text-[0.625rem] text-[var(--muted-foreground)]">
                                +{extraKeysCount} more
                              </span>
                            )}
                          </div>
                        )}

                        {entry.probability && (
                          <div className="text-[var(--muted-foreground)]">
                            <strong className="font-medium text-[var(--foreground)]">Probability:</strong>{" "}
                            {entry.probability.configured}%
                            {entry.probability.roll !== null && ` (roll ${Math.round(entry.probability.roll)})`} ·{" "}
                            {entry.probability.passed ? "passed" : "failed"}
                          </div>
                        )}

                        {typeof entry.semanticScore === "number" && (
                          <div className="text-[var(--muted-foreground)]">
                            <strong className="font-medium text-[var(--foreground)]">Semantic score:</strong>{" "}
                            {(entry.semanticScore * 100).toFixed(0)}%
                          </div>
                        )}

                        {hasTiming && entry.timing && (
                          <div className="flex flex-wrap items-center gap-2 text-[var(--muted-foreground)]">
                            <strong className="font-medium text-[var(--foreground)]">Timing:</strong>
                            {entry.timing.stickyCount > 0 && <span>sticky {entry.timing.stickyCount}</span>}
                            {entry.timing.cooldownRemaining > 0 && (
                              <span>cooldown {entry.timing.cooldownRemaining}</span>
                            )}
                            {entry.timing.delayRemaining > 0 && <span>delay {entry.timing.delayRemaining}</span>}
                          </div>
                        )}

                        {entry.recursive && (
                          <div className="text-[var(--muted-foreground)]">
                            <strong className="font-medium text-[var(--foreground)]">Recursion:</strong> pass{" "}
                            {entry.recursive.depth}
                            {entry.recursive.preventedByEntry ? " (prevented by entry)" : ""}
                          </div>
                        )}

                        {activeContent && (
                          <div className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-md border border-[var(--border)] bg-[var(--background)]/80 p-2 text-[0.6875rem] leading-relaxed text-[var(--foreground)]">
                            {activeContent}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
