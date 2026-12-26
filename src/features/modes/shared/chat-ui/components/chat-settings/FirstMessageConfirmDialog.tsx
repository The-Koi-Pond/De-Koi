import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { storageApi } from "../../../../../../shared/api/storage-api";
import { chatKeys, useCreateMessage } from "../../../../../catalog/chats/index";
import type { FirstMessagePrompt } from "./chat-settings-helpers";

export function FirstMessageConfirmDialog({
  chatId,
  prompt,
  onClose,
}: {
  chatId: string;
  prompt: FirstMessagePrompt | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const createMessage = useCreateMessage(chatId);
  const [submitting, setSubmitting] = useState(false);

  if (!prompt) return null;

  const preview = prompt.firstMes.length > 300 ? `${prompt.firstMes.slice(0, 300)}…` : prompt.firstMes;

  const handleAddMessage = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const created = (await createMessage.mutateAsync({
        role: "assistant",
        content: prompt.firstMes,
      })) as { id?: string } | undefined;

      const messageId = created?.id;
      if (messageId) {
        for (const greeting of prompt.alternateGreetings) {
          const trimmed = greeting.trim();
          if (!trimmed) continue;
          await storageApi.addChatMessageSwipe(chatId, messageId, greeting, { activate: false });
        }
      }

      await queryClient.invalidateQueries({ queryKey: chatKeys.messages(chatId) });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4"
      role="presentation"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="First Message"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-sm rounded-xl bg-[var(--card)] p-5 shadow-2xl ring-1 ring-[var(--border)]"
      >
        <h3 className="text-sm font-semibold text-[var(--foreground)]">First Message</h3>
        <p className="mt-1.5 text-xs text-[var(--muted-foreground)]">
          Add {prompt.charName}&apos;s first message to the chat?
        </p>
        <div className="mt-3 max-h-40 overflow-y-auto rounded-lg bg-[var(--secondary)] p-3 text-xs leading-relaxed text-[var(--foreground)] whitespace-pre-wrap">
          {preview}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-40"
          >
            Skip
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleAddMessage()}
            className="rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary)]/90 disabled:opacity-40"
          >
            Add Message
          </button>
        </div>
      </div>
    </div>
  );
}
