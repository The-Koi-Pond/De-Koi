import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { readStorageEvents, storageEventsAvailable } from "../../shared/api/storage-events-api";
import { useChatStore } from "../../shared/stores/chat.store";
import { useUIStore } from "../../shared/stores/ui.store";
import { isTranscriptCollection, queryPrefixesForCollections, reconnectDelayMs } from "./live-storage-sync";

function waitAbortable(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      window.clearTimeout(timerId);
      resolve();
    };
    const timerId = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function LiveStorageSync() {
  const queryClient = useQueryClient();
  const remoteRuntimeUrl = useUIStore((s) => s.remoteRuntimeUrl);

  useEffect(() => {
    let available = false;
    try {
      available = storageEventsAvailable();
    } catch {
      return;
    }
    if (!available) return;

    const controller = new AbortController();
    let disposed = false;
    let connectedBefore = false;
    let failures = 0;
    const deferredCollections = new Set<string>();

    const refreshCollections = (collections: Iterable<string>) => {
      const prefixes = queryPrefixesForCollections(collections);
      if (prefixes === null) {
        void queryClient.invalidateQueries();
        return;
      }
      for (const prefix of prefixes) {
        void queryClient.invalidateQueries({ queryKey: prefix });
      }
    };

    const flushDeferred = () => {
      if (deferredCollections.size === 0) return;
      const pending = [...deferredCollections];
      deferredCollections.clear();
      refreshCollections(pending);
    };

    const unsubscribeStreaming = useChatStore.subscribe((state, previous) => {
      if (previous.isStreaming && !state.isStreaming) {
        flushDeferred();
      }
    });

    const runLoop = async () => {
      while (!disposed && !controller.signal.aborted) {
        try {
          await readStorageEvents((message) => {
            if (disposed || controller.signal.aborted) return;

            if (message.type === "ready") {
              failures = 0;
              if (connectedBefore) {
                refreshCollections(["messages", "chats"]);
              }
              connectedBefore = true;
              return;
            }

            const streaming = useChatStore.getState().isStreaming;
            const immediate: string[] = [];
            for (const collection of message.collections) {
              if (streaming && isTranscriptCollection(collection)) {
                deferredCollections.add(collection);
              } else {
                immediate.push(collection);
              }
            }
            if (immediate.length > 0) {
              refreshCollections(immediate);
            }
          }, controller.signal);
        } catch {
          if (disposed || controller.signal.aborted) break;
        }

        if (disposed || controller.signal.aborted) break;
        failures += 1;
        await waitAbortable(reconnectDelayMs(failures), controller.signal);
      }
    };

    void runLoop();

    return () => {
      disposed = true;
      controller.abort();
      unsubscribeStreaming();
    };
  }, [queryClient, remoteRuntimeUrl]);

  return null;
}
