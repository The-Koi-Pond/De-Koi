import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { FanficRequest } from "../../../../engine/contracts/types/fanfic";
import { fanficRequestIsBlank } from "../../../../engine/modes/fanfic/request";
import { storageApi } from "../../../../shared/api/storage-api";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { chatKeys } from "../../../catalog/chats/index";

const DRAFT_SAVE_DELAY_MS = 1000;

/**
 * Keeps what the requester types on a new fic's request form as `metadata.fanficDraftRequest`, about a second after
 * they stop typing and at once when the screen goes away, so leaving or reloading before submitting loses nothing.
 * `typed` says at once whether the form holds anything (null until it changes), so the untouched test doesn't wait
 * for a save. A blank form saves no draft (and clears one it saved). Saving the real request clears the draft; call `cancel`
 * first so a waiting save can't bring it back.
 */
export function useFanficRequestDraft(chatId: string) {
  const queryClient = useQueryClient();
  // Null until the form changes; then whether it holds anything (what the saved draft will be once saved).
  const [typed, setTyped] = useState<boolean | null>(null);
  const pending = useRef<{ request: FanficRequest | null } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    pending.current = null;
    if (!next) return;
    storageApi
      .patchChatMetadata(chatId, { fanficDraftRequest: next.request })
      .then(() => queryClient.invalidateQueries({ queryKey: chatKeys.detail(chatId) }))
      .catch((error: unknown) => {
        toast.error(toUserMessage(error, { fallback: "Couldn't save your request draft. It's still in the form." }), {
          id: `fanfic-request-draft-${chatId}`,
        });
      });
  }, [chatId, queryClient]);

  const change = useCallback(
    (request: FanficRequest) => {
      const blank = fanficRequestIsBlank(request);
      setTyped(!blank);
      pending.current = { request: blank ? null : request };
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, DRAFT_SAVE_DELAY_MS);
    },
    [flush],
  );

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
  }, []);

  // Leaving the fic (or closing the form) saves what is waiting right away.
  useEffect(() => flush, [flush]);

  return { typed, change, cancel };
}
