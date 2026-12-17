import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { FleshOutError } from "../../../../engine/modes/roleplay/flesh-out/flesh-out-service";
import { roleplayFleshOutApi } from "../../../../shared/api/roleplay-flesh-out-api";
import { toUserMessage } from "../../../../shared/lib/error-message";

function fleshOutErrorMessage(error: unknown): string {
  if (error instanceof FleshOutError) {
    // A failed model call carries the provider's error as its cause: show it only when it is user copy.
    return error.code === "model_failed"
      ? toUserMessage(error.cause, { fallback: "Couldn't reach the model. Try again." })
      : error.message;
  }
  return toUserMessage(error, { fallback: "Couldn't flesh out your reply. Try again." });
}

/**
 * Flesh it out for one roleplay chat: the message box's sketch becomes a fuller reply, in the box, for the
 * player to edit and send. It never overwrites text the player typed while waiting, a chat switch drops a
 * pending reply, and Undo brings the sketch back while the box still holds the untouched reply.
 */
export function useRoleplayFleshOut(chatId: string | null) {
  const [pendingChatId, setPendingChatId] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
      setPendingChatId(null);
    },
    [chatId],
  );

  const fleshOut = useCallback(
    (getDraft: () => string, setDraft: (text: string) => void) => {
      if (!chatId || request.current) return;
      const sketch = getDraft();
      if (!sketch.trim()) {
        toast.info('Type a quick sketch first, like "kiss him, pull his hair".');
        return;
      }
      const controller = new AbortController();
      request.current = controller;
      setPendingChatId(chatId);
      const settle = () => {
        if (request.current !== controller) return false;
        request.current = null;
        setPendingChatId(null);
        return true;
      };
      roleplayFleshOutApi.fleshOut(chatId, sketch, controller.signal).then(
        (reply) => {
          if (!settle()) return;
          if (getDraft() !== sketch) {
            toast.info("You changed your message while it was writing, so I left it alone.");
            return;
          }
          setDraft(reply);
          // The setter may reformat quotes, so remember what actually landed in the box.
          const landed = getDraft();
          toast.success("Fleshed out. Edit it if you like, then send.", {
            action: {
              label: "Undo",
              onClick: () => {
                if (getDraft() === landed) setDraft(sketch);
              },
            },
          });
        },
        (error: unknown) => {
          if (!settle()) return;
          toast.error(fleshOutErrorMessage(error));
        },
      );
    },
    [chatId],
  );

  return { busy: pendingChatId !== null && pendingChatId === chatId, fleshOut };
}
