import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, BookOpen, Check, Loader2, Tag, X } from "lucide-react";
import { toast } from "sonner";

import { Modal } from "../../../../../shared/components/ui/Modal";
import { cn } from "../../../../../shared/lib/utils";
import { useAgentStore } from "../../../../../shared/stores/agent.store";
import { approveLorebookKeeperProposal, rejectLorebookKeeperProposal } from "../../lib/lorebook-keeper-updates";
import { lorebookKeys } from "../../query-keys";

interface LorebookKeeperReviewModalProps {
  open: boolean;
  onClose: () => void;
}

const ACTION_LABELS: Record<"create" | "update" | "delete", string> = {
  create: "New entry",
  update: "Update entry",
  delete: "Delete entry",
};

export function LorebookKeeperReviewModal({ open, onClose }: LorebookKeeperReviewModalProps) {
  const queryClient = useQueryClient();
  const pending = useAgentStore((state) => state.pendingLorebookUpdates);
  const dismissPendingLorebookUpdate = useAgentStore((state) => state.dismissPendingLorebookUpdate);

  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const entry = pending[0] ?? null;
  const entryId = entry?.id ?? null;

  useEffect(() => {
    setError(null);
  }, [entryId]);

  if (!entry) return null;

  const facts = entry.newFacts.length > 0 ? entry.newFacts : entry.content ? [entry.content] : [];

  const advanceQueue = () => {
    const remainingAfterDismiss = pending.length - 1;
    dismissPendingLorebookUpdate(entry.id);
    if (remainingAfterDismiss <= 0) {
      onClose();
    }
  };

  const handleApprove = async () => {
    if (applying) return;
    setApplying(true);
    setError(null);

    try {
      const outcome = await approveLorebookKeeperProposal(entry);
      if (outcome === "already-reviewed") {
        toast(`"${entry.entryName}" was already reviewed.`);
      } else {
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: lorebookKeys.entries(entry.lorebookId) }),
          queryClient.invalidateQueries({ queryKey: lorebookKeys.active() }),
        ]);
        toast.success(
          entry.action === "delete"
            ? `Removed "${entry.entryName}" from ${entry.lorebookName}.`
            : `Saved "${entry.entryName}" to ${entry.lorebookName}.`,
        );
      }
      advanceQueue();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply lorebook update.");
    } finally {
      setApplying(false);
    }
  };

  const closeAndAdvance = async () => {
    if (applying) return;
    setApplying(true);
    setError(null);

    try {
      const outcome = await rejectLorebookKeeperProposal(entry);
      if (outcome === "already-reviewed") {
        toast(`"${entry.entryName}" was already reviewed.`);
      }
      advanceQueue();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reject lorebook update.");
    } finally {
      setApplying(false);
    }
  };

  return (
    <Modal open={open} onClose={() => void closeAndAdvance()} title="Review Lorebook Keeper Update" width="max-w-2xl">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <BookOpen size="0.9375rem" className="shrink-0 text-amber-400" aria-hidden="true" />
              <h3 className="truncate text-sm font-semibold text-[var(--foreground)]">{entry.entryName}</h3>
            </div>
            <span
              className={cn(
                "shrink-0 rounded-full px-2 py-0.5 text-[0.625rem] font-medium uppercase tracking-wide",
                entry.action === "delete"
                  ? "bg-red-500/15 text-red-400"
                  : entry.action === "create"
                    ? "bg-emerald-500/15 text-emerald-400"
                    : "bg-amber-500/15 text-amber-300",
              )}
            >
              {ACTION_LABELS[entry.action]}
            </span>
          </div>

          <p className="text-xs text-[var(--muted-foreground)]">
            Proposed by <span className="font-medium text-[var(--foreground)]">{entry.agentName}</span> for{" "}
            <span className="font-medium text-[var(--foreground)]">{entry.lorebookName}</span>
            {pending.length > 1 ? ` · 1 of ${pending.length} pending` : ""}
          </p>

          {entry.reason && (
            <p className="mt-1 rounded-lg bg-[var(--card)] px-2.5 py-2 text-xs text-[var(--muted-foreground)]">
              {entry.reason}
            </p>
          )}
        </div>

        {facts.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <p className="text-xs font-medium text-[var(--foreground)]">
              {entry.action === "delete" ? "Entry details" : "Proposed content"}
            </p>
            <ul className="flex max-h-60 flex-col gap-1.5 overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30 p-3">
              {facts.map((fact, index) => (
                <li
                  key={`${entry.id}-fact-${index}`}
                  className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--foreground)]"
                >
                  {facts.length > 1 ? `• ${fact}` : fact}
                </li>
              ))}
            </ul>
          </div>
        )}

        {entry.keys.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground)]">
              <Tag size="0.75rem" aria-hidden="true" />
              <span>Trigger keys</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {entry.keys.map((key, index) => (
                <span
                  key={`${key}-${index}`}
                  className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[0.625rem] font-medium text-amber-300"
                >
                  {key}
                </span>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400"
          >
            <AlertCircle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={applying}
            onClick={() => void closeAndAdvance()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X size="0.8125rem" aria-hidden="true" />
            <span>Reject</span>
          </button>
          <button
            type="button"
            disabled={applying}
            onClick={() => void handleApprove()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3.5 py-2 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {applying ? (
              <Loader2 size="0.8125rem" className="animate-spin" aria-hidden="true" />
            ) : (
              <Check size="0.8125rem" aria-hidden="true" />
            )}
            <span>Approve</span>
          </button>
        </div>
      </div>
    </Modal>
  );
}
