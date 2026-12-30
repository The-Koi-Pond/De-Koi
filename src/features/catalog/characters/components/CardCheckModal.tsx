import { useQuery } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { Modal } from "../../../../shared/components/ui/Modal";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { runCardCheck } from "../lib/card-check";
import { CardLintReview } from "./CardLintReview";

export type CardCheckModalProps = {
  open: boolean;
  onClose: () => void;
  characterIds?: string[];
};

export function CardCheckModal({ open, onClose, characterIds }: CardCheckModalProps) {
  const {
    data: result,
    isPending,
    isError,
    error,
  } = useQuery({
    queryKey: ["card-check", characterIds ?? "all"],
    queryFn: () => runCardCheck(characterIds),
    enabled: open,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });

  return (
    <Modal open={open} onClose={onClose} title="Card check" width="max-w-lg">
      <div className="flex flex-col gap-4">
        {isPending && (
          <div role="status" className="flex items-center gap-2 rounded-lg bg-[var(--secondary)] p-3 text-xs">
            <Loader2 size="0.875rem" className="animate-spin text-[var(--primary)]" aria-hidden="true" />
            <span>Checking your cards…</span>
          </div>
        )}

        {isError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400"
          >
            <AlertCircle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>Couldn&apos;t check the cards: {toUserMessage(error, { fallback: "Try again." })}</span>
          </div>
        )}

        {result && result.flagged.length === 0 && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-400"
          >
            <CheckCircle2 size="0.875rem" className="shrink-0" aria-hidden="true" />
            <span>
              {result.checked === 0
                ? "No saved cards to check."
                : `Checked ${result.checked} ${result.checked === 1 ? "card" : "cards"}. Nothing to fix.`}
            </span>
          </div>
        )}

        {result && result.flagged.length > 0 && (
          <div className="flex flex-col gap-3">
            <p className="text-xs text-[var(--muted-foreground)]">
              Checked {result.checked} {result.checked === 1 ? "card" : "cards"}. {result.flagged.length}{" "}
              {result.flagged.length === 1 ? "card has" : "cards have"} issues you can fix below.
            </p>

            <div className="flex flex-col gap-3">
              {result.flagged.map((target) => (
                <CardLintReview key={target.characterId} {...target} />
              ))}
            </div>
          </div>
        )}

        <div className="flex justify-end border-t border-[var(--border)] pt-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}
