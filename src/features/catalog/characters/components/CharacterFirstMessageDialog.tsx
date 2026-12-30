import { MessageCircle } from "lucide-react";

import { useEscapeOverlay } from "../../../../shared/hooks/use-escape-overlay";

export type CharacterFirstMessageConfirmation = {
  chatId: string;
  charId: string;
  charName: string;
  message: string;
  alternateGreetings: string[];
};

interface CharacterFirstMessageDialogProps {
  confirmation: CharacterFirstMessageConfirmation;
  onClose: () => void;
  onAddMessage: (confirmation: CharacterFirstMessageConfirmation) => void | Promise<void>;
}

const PREVIEW_MAX_LENGTH = 300;

export function CharacterFirstMessageDialog({ confirmation, onClose, onAddMessage }: CharacterFirstMessageDialogProps) {
  useEscapeOverlay(() => {
    onClose();
    return true;
  });

  const previewText =
    confirmation.message.length > PREVIEW_MAX_LENGTH
      ? `${confirmation.message.slice(0, PREVIEW_MAX_LENGTH)}\u2026`
      : confirmation.message;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="character-first-message-title"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 max-md:pt-[env(safe-area-inset-top)]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 text-[var(--foreground)] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2 text-sm font-semibold">
          <MessageCircle size="1rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
          <h2 id="character-first-message-title">First Message</h2>
        </div>

        <p className="mt-2.5 text-xs leading-relaxed text-[var(--muted-foreground)]">
          Add <strong className="font-semibold text-[var(--foreground)]">{confirmation.charName}</strong>&apos;s first
          message to the chat?
        </p>

        <div className="mt-3 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 p-3 text-xs leading-relaxed text-[var(--foreground)]">
          {previewText}
        </div>

        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            Skip
          </button>
          <button
            type="button"
            onClick={() => void onAddMessage(confirmation)}
            className="rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-all hover:brightness-110"
          >
            Add Message
          </button>
        </div>
      </div>
    </div>
  );
}
