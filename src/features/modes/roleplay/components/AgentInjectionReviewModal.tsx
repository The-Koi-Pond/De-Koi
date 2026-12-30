import { Modal } from "../../../../shared/components/ui/Modal";
import type { AgentInjectionReviewRequest } from "../hooks/use-agent-injection-review";

interface AgentInjectionReviewModalProps {
  request: AgentInjectionReviewRequest;
  drafts: Record<string, string>;
  onDraftChange: (agentType: string, text: string) => void;
  onContinue: () => void;
  onClose: () => void;
}

export function AgentInjectionReviewModal({
  request,
  drafts,
  onDraftChange,
  onContinue,
  onClose,
}: AgentInjectionReviewModalProps) {
  return (
    <Modal open onClose={onClose} title="Writer Agent Review" width="max-w-3xl">
      <div className="flex flex-col gap-4">
        <p className="text-xs text-[var(--muted-foreground)]">Edit the writer guidance before the main reply starts.</p>

        <div className="max-h-[55dvh] space-y-3 overflow-y-auto pr-1">
          {request.injections.map((injection) => (
            <div
              key={injection.agentType}
              className="rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30 p-3"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--foreground)]">{injection.agentName}</span>
                <span className="rounded bg-[var(--secondary)] px-1.5 py-0.5 font-mono text-[0.625rem] text-[var(--muted-foreground)]">
                  {injection.agentType}
                </span>
              </div>
              <textarea
                rows={6}
                spellCheck={false}
                value={drafts[injection.agentType] ?? injection.text}
                onChange={(event) => onDraftChange(injection.agentType, event.target.value)}
                aria-label={`${injection.agentName} guidance`}
                className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 font-mono text-xs leading-relaxed text-[var(--foreground)] outline-none focus:border-[var(--primary)]/60 focus:ring-1 focus:ring-[var(--primary)]/40"
              />
            </div>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border)]/40 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            Close
          </button>
          <button
            type="button"
            onClick={onContinue}
            className="rounded-lg bg-[var(--primary)] px-3.5 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
          >
            Continue
          </button>
        </div>
      </div>
    </Modal>
  );
}
