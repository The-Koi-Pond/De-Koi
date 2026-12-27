import { useState } from "react";
import { AlertTriangle, BookMarked, MessageCircle, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { storyContinuityApi } from "../../../../../shared/api/story-continuity-api";
import {
  formatAgentFailureDetail,
  formatAgentFailureTitle,
  type AgentFailure,
} from "../../../../../shared/lib/agent-failures";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { cn } from "../../../../../shared/lib/utils";

interface ActionsMenuFooterProps {
  chatId: string;
  isGenerationBusy: boolean;
  showEcho: boolean;
  echoChamberOpen: boolean;
  toggleEchoChamber: (chatId?: string | null) => void;
  echoMessageCount: number;
  showTrackerActions: boolean;
  clearTrackerState: () => void;
  onRetriggerTrackers?: () => void;
  showRetryFailedAction: boolean;
  displayedFailures: AgentFailure[];
  failedAgentCount: number;
  onRetryFailedAgents?: () => void;
  onRetryAgent?: (agentType: string) => void;
  onClose: () => void;
}

export function ActionsMenuFooter({
  chatId,
  isGenerationBusy,
  showEcho,
  echoChamberOpen,
  toggleEchoChamber,
  echoMessageCount,
  showTrackerActions,
  clearTrackerState,
  onRetriggerTrackers,
  showRetryFailedAction,
  displayedFailures,
  failedAgentCount,
  onRetryFailedAgents,
  onRetryAgent,
  onClose,
}: ActionsMenuFooterProps) {
  const [closingEpisode, setClosingEpisode] = useState(false);

  const handleCloseEpisode = async () => {
    if (closingEpisode || isGenerationBusy) return;
    setClosingEpisode(true);
    try {
      await storyContinuityApi.closeEpisode(chatId);
      toast.success("Episode queued for consolidation.");
      onClose();
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't close this episode. Try again." }));
    } finally {
      setClosingEpisode(false);
    }
  };

  return (
    <div className="space-y-1.5 border-t border-[var(--border)] p-2">
      {showRetryFailedAction && displayedFailures.length > 0 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2">
          <div className="mb-1 flex items-center gap-1 text-[0.625rem] font-semibold text-amber-400">
            <AlertTriangle size="0.6875rem" className="shrink-0" />
            <span>Failed agents</span>
          </div>
          <div className="space-y-1">
            {displayedFailures.map((failure) => (
              <div
                key={failure.agentType}
                className="flex items-start justify-between gap-1.5 rounded bg-black/15 px-1.5 py-1"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[0.625rem] font-semibold text-amber-200">
                    {formatAgentFailureTitle(failure)}
                  </p>
                  <p className="line-clamp-2 text-[0.5625rem] text-amber-200/75" title={failure.error ?? undefined}>
                    {formatAgentFailureDetail(failure)}
                  </p>
                </div>
                {onRetryAgent && (
                  <button
                    type="button"
                    disabled={isGenerationBusy}
                    onClick={() => {
                      onRetryAgent(failure.agentType);
                      onClose();
                    }}
                    aria-label={`Retry ${failure.agentName}`}
                    title={isGenerationBusy ? "Agents are busy" : `Retry ${failure.agentName}`}
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-amber-300 transition-colors hover:bg-amber-500/20 disabled:opacity-40"
                  >
                    <RefreshCw size="0.625rem" className={cn(isGenerationBusy && "animate-spin")} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {showEcho && (
        <button
          type="button"
          onClick={() => toggleEchoChamber(chatId)}
          className="flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--card)]/55 px-2.5 py-1.5 text-[0.6875rem] font-medium text-[var(--popover-foreground)] transition-colors hover:bg-[var(--accent)]/60"
        >
          <span className="flex items-center gap-1.5">
            <MessageCircle size="0.75rem" className="shrink-0 text-[var(--primary)]" />
            <span>{echoChamberOpen ? "Echo Chamber On" : "Echo Chamber Off"}</span>
          </span>
          {echoMessageCount > 0 && (
            <span className="rounded-full bg-[var(--primary)]/15 px-1.5 py-px text-[0.5625rem] font-semibold text-[var(--primary)]">
              {echoMessageCount}
            </span>
          )}
        </button>
      )}

      {showTrackerActions && (
        <>
          <button
            type="button"
            disabled={closingEpisode || isGenerationBusy}
            onClick={() => {
              void handleCloseEpisode();
            }}
            className="flex w-full items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)]/55 px-2.5 py-1.5 text-[0.6875rem] font-medium text-[var(--popover-foreground)] transition-colors hover:bg-[var(--accent)]/60 disabled:opacity-45"
          >
            <BookMarked size="0.75rem" className="shrink-0 text-[var(--muted-foreground)]" />
            <span>{closingEpisode ? "Closing episode…" : "Close Story Episode"}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              clearTrackerState();
              onClose();
            }}
            className="flex w-full items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)]/55 px-2.5 py-1.5 text-[0.6875rem] font-medium text-[var(--popover-foreground)] transition-colors hover:bg-[var(--accent)]/60"
          >
            <Trash2 size="0.75rem" className="shrink-0 text-[var(--muted-foreground)]" />
            <span>Clear Trackers</span>
          </button>

          {onRetriggerTrackers && (
            <button
              type="button"
              disabled={isGenerationBusy}
              onClick={() => {
                onRetriggerTrackers();
                onClose();
              }}
              className="flex w-full items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)]/55 px-2.5 py-1.5 text-[0.6875rem] font-medium text-[var(--popover-foreground)] transition-colors hover:bg-[var(--accent)]/60 disabled:opacity-45"
            >
              <RefreshCw
                size="0.75rem"
                className={cn("shrink-0 text-[var(--muted-foreground)]", isGenerationBusy && "animate-spin")}
              />
              <span>{isGenerationBusy ? "Running..." : "Re-run Trackers"}</span>
            </button>
          )}
        </>
      )}

      {showRetryFailedAction && onRetryFailedAgents && (
        <button
          type="button"
          disabled={isGenerationBusy}
          onClick={() => {
            onRetryFailedAgents();
            onClose();
          }}
          className="flex w-full items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-[0.6875rem] font-semibold text-amber-300 transition-colors hover:bg-amber-500/25 disabled:opacity-45"
        >
          <RefreshCw size="0.75rem" className={cn("shrink-0", isGenerationBusy && "animate-spin")} />
          <span>{isGenerationBusy ? "Busy..." : `Retry Failed Agents (${failedAgentCount})`}</span>
        </button>
      )}
    </div>
  );
}
