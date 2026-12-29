import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { COACH_BRIEF_KEY } from "../../../../engine/modes/roleplay/coach/coach-prompt";
import { RoleplayCoachError } from "../../../../engine/modes/roleplay/coach/coach-service";
import { roleplayCoachApi } from "../../../../shared/api/roleplay-coach-api";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { useUpdateChatMetadata } from "../../../catalog/chats/index";
import type { RoleplayCoachCardState } from "../components/RoleplayCoachCard";

function coachErrorMessage(error: unknown): string {
  if (error instanceof RoleplayCoachError) {
    // A failed model call carries the provider's error as its cause: show it only when it is user copy.
    return error.code === "model_failed"
      ? toUserMessage(error.cause, { fallback: "The coach couldn't reach the model. Try again." })
      : error.message;
  }
  return toUserMessage(error, { fallback: "The coach couldn't read the scene. Try again." });
}

/**
 * The scene coach for one roleplay chat. The note belongs to the chat it was asked in: switching
 * chats cancels a pending request and hides the old chat's note.
 */
export function useRoleplayCoach(chatId: string | null) {
  const [stored, setStored] = useState<{ chatId: string; state: RoleplayCoachCardState } | null>(null);
  const request = useRef<AbortController | null>(null);
  const lastPrevious = useRef<string | null>(null);
  const activeChatIdRef = useRef<string | null>(chatId);
  activeChatIdRef.current = chatId;
  const updateMetadata = useUpdateChatMetadata();

  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
      setStored(null);
    },
    [chatId],
  );

  const state: RoleplayCoachCardState = stored && stored.chatId === chatId ? stored.state : { status: "idle" };

  const run = useCallback(
    (draft: string, previous: string | null) => {
      if (!chatId) return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      lastPrevious.current = previous;
      setStored({ chatId, state: { status: "loading" } });
      roleplayCoachApi.ask(chatId, { draft, previous }, controller.signal).then(
        ({ verdict, text }) => {
          if (request.current !== controller) return;
          request.current = null;
          setStored({ chatId, state: { status: "ready", note: text, verdict } });
        },
        (error: unknown) => {
          if (request.current !== controller) return;
          request.current = null;
          setStored({ chatId, state: { status: "error", message: coachErrorMessage(error) } });
        },
      );
    },
    [chatId],
  );

  // Every call takes the message box's text as it is now: the user may have edited or sent the draft since.
  const ask = useCallback((draft: string) => run(draft, null), [run]);
  const shownNote = state.status === "ready" ? state.note : null;
  const another = useCallback((draft: string) => run(draft, shownNote), [run, shownNote]);
  const retry = useCallback((draft: string) => run(draft, lastPrevious.current), [run]);
  const close = useCallback(() => {
    request.current?.abort();
    request.current = null;
    setStored(null);
  }, []);

  /** Saves this chat's brief, then asks again so the next note follows it (the engine reads the saved brief). */
  const { mutate: saveMetadata } = updateMetadata;
  const saveBrief = useCallback(
    (brief: string, getDraft: () => string) => {
      if (!chatId) return;
      const targetChatId = chatId;
      saveMetadata(
        { id: targetChatId, [COACH_BRIEF_KEY]: brief.trim() },
        {
          onSuccess: () => {
            if (activeChatIdRef.current !== targetChatId) return;
            run(getDraft(), null);
          },
          onError: (error) =>
            toast.error(toUserMessage(error, { fallback: "Couldn't save your coach brief. Try again." })),
        },
      );
    },
    [chatId, run, saveMetadata],
  );

  return { state, ask, another, retry, close, saveBrief, savingBrief: updateMetadata.isPending };
}
