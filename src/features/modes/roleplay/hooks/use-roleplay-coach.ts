import { useCallback, useEffect, useRef, useState } from "react";

import type { CoachAdvice } from "../../../../engine/modes/roleplay/coach/coach-prompt";
import { RoleplayCoachError } from "../../../../engine/modes/roleplay/coach/coach-service";
import { roleplayCoachApi } from "../../../../shared/api/roleplay-coach-api";
import { toUserMessage } from "../../../../shared/lib/error-message";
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
 * The scene coach for one roleplay chat. The card belongs to the chat it was asked in: switching
 * chats cancels a pending request and hides the old chat's card.
 */
export function useRoleplayCoach(chatId: string | null) {
  const [stored, setStored] = useState<{ chatId: string; state: RoleplayCoachCardState } | null>(null);
  const request = useRef<AbortController | null>(null);
  const lastAsk = useRef<{ draft: string; previous: CoachAdvice | null }>({ draft: "", previous: null });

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
    (draft: string, previous: CoachAdvice | null) => {
      if (!chatId) return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      lastAsk.current = { draft, previous };
      setStored({ chatId, state: { status: "loading" } });
      roleplayCoachApi.ask(chatId, { draft, previous }, controller.signal).then(
        (advice) => {
          if (request.current !== controller) return;
          request.current = null;
          setStored({ chatId, state: { status: "ready", advice } });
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

  const ask = useCallback((draft: string) => run(draft, null), [run]);
  const shownAdvice = state.status === "ready" ? state.advice : null;
  const another = useCallback(() => run(lastAsk.current.draft, shownAdvice), [run, shownAdvice]);
  const retry = useCallback(() => run(lastAsk.current.draft, lastAsk.current.previous), [run]);
  const close = useCallback(() => {
    request.current?.abort();
    request.current = null;
    setStored(null);
  }, []);

  return { state, ask, another, retry, close };
}
