import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { generationRunnerApi, generationRunnerAvailable } from "../../../../shared/api/generation-runner-api";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { followRunnerReply, runGenerationWithUi, streamNewReply, type GenerateArgs } from "./use-generate";
import { readString } from "../../../../engine/shared/value-readers";
import type { StreamEvent } from "../../../../engine/contracts/types/chat";

/**
 * Follows the job only while it is still the chat's running reply: one that ended while this tab got ready would
 * replay a reply that is already saved.
 */
async function* followIfStillRunning(chatId: string, jobId: string, signal: AbortSignal): AsyncGenerator<StreamEvent> {
  const running = (await generationRunnerApi.list(chatId)).find((entry) => entry.status === "running");
  if (running?.id !== jobId) return;
  yield* followRunnerReply(jobId, signal);
}

/**
 * When the open chat has a reply still running on the hosted runner (started in a tab that was closed, on another
 * device, or before the phone went to sleep), show it streaming here. Checks on chat open and whenever the tab
 * becomes visible again.
 */
export function useRunnerReattach(chatId: string | null): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!chatId) return;
    let disposed = false;
    let checking = false;

    const check = async () => {
      if (disposed || checking) return;
      checking = true;
      try {
        if (useChatStore.getState().abortControllers.has(chatId)) return;
        if (!(await generationRunnerAvailable())) return;
        const job = (await generationRunnerApi.list(chatId)).find((entry) => entry.status === "running");
        if (!job || disposed || useChatStore.getState().abortControllers.has(chatId)) return;
        // Fanfic chapter writes are followed by the fanfic reader, which knows which chapter they write.
        if (typeof job.input.fanficKind === "string") return;
        // No userMessage: the replay already carries the saved user message.
        const args: GenerateArgs = {
          chatId,
          connectionId: null,
          ...(readString(job.input.regenerateMessageId)
            ? { regenerateMessageId: readString(job.input.regenerateMessageId) }
            : {}),
          ...(readString(job.input.forCharacterId) ? { forCharacterId: readString(job.input.forCharacterId) } : {}),
          ...(job.input.impersonate === true ? { impersonate: true } : {}),
        };
        // Turns this one starts (an answer to messages sent meanwhile) write new replies, not this job again.
        await runGenerationWithUi(queryClient, args, (_args, signal) => followIfStillRunning(chatId, job.id, signal), {
          nextTurnStreamFactory: streamNewReply,
        });
      } catch (error) {
        console.warn("[generation] could not reattach to the reply running on the server", error);
      } finally {
        checking = false;
      }
    };

    void check();
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [chatId, queryClient]);
}
