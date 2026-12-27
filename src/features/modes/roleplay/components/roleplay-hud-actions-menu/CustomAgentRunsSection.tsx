import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type { AgentRunRow } from "../../../../catalog/agents/index";
import { cn } from "../../../../../shared/lib/utils";
import { CustomAgentRunItem } from "./CustomAgentRunItem";

interface CustomAgentRunsSectionProps {
  title: string;
  runs: AgentRunRow[];
  loading: boolean;
  countMode: "all" | "latest";
  collapsible?: boolean;
  emptyText?: string;
  onRetryAgent?: (agentType: string) => void;
  retryBusy?: boolean;
  onClose?: () => void;
}

export function CustomAgentRunsSection({
  title,
  runs,
  loading,
  countMode,
  collapsible = false,
  emptyText = "No custom agent outputs yet.",
  onRetryAgent,
  retryBusy = false,
  onClose,
}: CustomAgentRunsSectionProps) {
  const [expanded, setExpanded] = useState(!collapsible);
  const isOpen = collapsible ? expanded : true;

  return (
    <div className="border-t border-[var(--border)] px-2.5 py-2">
      {collapsible ? (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={isOpen}
          className="flex w-full items-center justify-between gap-1.5 rounded-md py-0.5 text-left text-[0.625rem] font-semibold text-[var(--popover-foreground)]/75 transition-colors hover:text-[var(--popover-foreground)]"
        >
          <span className="flex min-w-0 items-center gap-1">
            <ChevronDown
              size="0.75rem"
              className={cn("shrink-0 text-[var(--primary)] transition-transform", isOpen && "rotate-180")}
            />
            <span className="truncate">{title}</span>
          </span>
          {runs.length > 0 && (
            <span className="rounded-full bg-[var(--primary)]/15 px-1.5 py-px text-[0.5625rem] font-semibold text-[var(--primary)]">
              {runs.length}
            </span>
          )}
        </button>
      ) : (
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[0.625rem] font-semibold text-[var(--popover-foreground)]/75">{title}</span>
          {runs.length > 0 && (
            <span className="rounded-full bg-[var(--secondary)] px-1.5 py-px text-[0.5625rem] font-semibold text-[var(--muted-foreground)]">
              {runs.length}
            </span>
          )}
        </div>
      )}

      {isOpen && (
        <div className="mt-1.5 space-y-1.5">
          {loading ? (
            <p className="py-1 text-center text-[0.625rem] text-[var(--muted-foreground)]">Loading custom outputs...</p>
          ) : runs.length === 0 ? (
            <p className="py-1 text-center text-[0.625rem] text-[var(--muted-foreground)]">{emptyText}</p>
          ) : (
            <>
              {countMode === "latest" && (
                <p className="text-[0.5625rem] leading-snug text-[var(--muted-foreground)]">
                  Showing the latest saved output per custom agent with Add as Prompt Section enabled.
                </p>
              )}
              {runs.map((run) => (
                <CustomAgentRunItem
                  key={run.id}
                  run={run}
                  onRetryAgent={onRetryAgent}
                  retryBusy={retryBusy}
                  onClose={onClose}
                />
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
