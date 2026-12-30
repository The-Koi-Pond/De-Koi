import { useCallback, useEffect } from "react";
import type { PlayerStats, TrackerState } from "../../../../engine/contracts/types/tracker-state";
import { worldStateApi, type WorldStatePatch } from "../api/world-state-api";
import { useTrackerStateStore } from "../stores/world-state.store";
import type { TrackerStatePatchField, TrackerStatePatchValue } from "../types";

const DEBOUNCE_MS = 500;
const DURABLE_STORAGE_KEY = "marinara:pending-game-state-patches:v1";

interface PendingPatchEntry {
  key: string;
  chatId: string;
  messageId: string;
  swipeIndex: number;
  patch: Partial<TrackerState>;
  revision: number;
}

interface InFlightFlush {
  key: string;
  chatId: string;
  controller: AbortController;
  promise: Promise<void>;
  canceled: boolean;
}

const pendingEntries = new Map<string, PendingPatchEntry>();
const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();
const inFlightFlushes = new Map<string, InFlightFlush>();

let revisionCounter = 0;
let hydratedFromStorage = false;
let beforeUnloadRefCount = 0;
let beforeUnloadListener: (() => void) | null = null;

function makePatchKey(chatId: string, messageId: string, swipeIndex: number): string {
  return `${chatId}\u0000${messageId}\u0000${swipeIndex}`;
}

function createEmptyPlayerStats(): PlayerStats {
  return {
    stats: [],
    attributes: null,
    skills: {},
    inventory: [],
    activeQuests: [],
    status: "",
  };
}

function createEmptyTrackerState(chatId: string): TrackerState {
  return {
    id: "",
    chatId,
    messageId: "",
    swipeIndex: 0,
    date: null,
    time: null,
    location: null,
    weather: null,
    temperature: null,
    presentCharacters: [],
    recentEvents: [],
    playerStats: null,
    personaStats: null,
    createdAt: "",
  };
}

function mergePendingPatch(existing: Partial<TrackerState>, incoming: Partial<TrackerState>): Partial<TrackerState> {
  const merged: Partial<TrackerState> = {
    ...existing,
    ...incoming,
  };
  if (existing.playerStats && incoming.playerStats) {
    merged.playerStats = {
      ...existing.playerStats,
      ...incoming.playerStats,
    };
  }
  return merged;
}

function readDurableStorage(): PendingPatchEntry[] {
  if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(DURABLE_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: PendingPatchEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const record = item as Record<string, unknown>;
      if (typeof record.chatId !== "string" || !record.chatId) continue;
      const messageId = typeof record.messageId === "string" ? record.messageId : "";
      const swipeIndex =
        typeof record.swipeIndex === "number" && Number.isFinite(record.swipeIndex)
          ? Math.max(0, Math.floor(record.swipeIndex))
          : 0;
      if (!record.patch || typeof record.patch !== "object" || Array.isArray(record.patch)) continue;
      const key = makePatchKey(record.chatId, messageId, swipeIndex);
      valid.push({
        key,
        chatId: record.chatId,
        messageId,
        swipeIndex,
        patch: record.patch as Partial<TrackerState>,
        revision: ++revisionCounter,
      });
    }
    return valid;
  } catch {
    return [];
  }
}

function writeDurableStorage(): void {
  if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
    return;
  }
  try {
    const entries = Array.from(pendingEntries.values()).map(({ chatId, messageId, swipeIndex, patch }) => ({
      chatId,
      messageId,
      swipeIndex,
      patch,
    }));
    if (entries.length === 0) {
      window.localStorage.removeItem(DURABLE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(DURABLE_STORAGE_KEY, JSON.stringify(entries));
    }
  } catch {
    /* Storage quota or unavailable storage; keep in-memory queue intact. */
  }
}

function clearTimerForKey(key: string): void {
  const timer = pendingTimers.get(key);
  if (timer !== undefined) {
    clearTimeout(timer);
    pendingTimers.delete(key);
  }
}

function scheduleKeyFlush(key: string): void {
  clearTimerForKey(key);
  const timer = setTimeout(() => {
    pendingTimers.delete(key);
    void flushKey(key).catch(() => undefined);
  }, DEBOUNCE_MS);
  pendingTimers.set(key, timer);
}

function hydrateDurablePatchesOnce(): void {
  if (hydratedFromStorage) return;
  hydratedFromStorage = true;
  const restored = readDurableStorage();
  for (const entry of restored) {
    const existing = pendingEntries.get(entry.key);
    if (existing) {
      pendingEntries.set(entry.key, {
        ...existing,
        patch: mergePendingPatch(entry.patch, existing.patch),
      });
    } else {
      pendingEntries.set(entry.key, entry);
      scheduleKeyFlush(entry.key);
    }
  }
}

async function flushKey(key: string): Promise<void> {
  clearTimerForKey(key);

  while (true) {
    const active = inFlightFlushes.get(key);
    if (active) {
      try {
        await active.promise;
      } catch {
        // If there is no newer pending entry, propagate the failure from the in-flight write.
        if (!pendingEntries.has(key)) {
          throw new Error("Failed to flush pending tracker state patch.");
        }
      }
      if (!pendingEntries.has(key)) return;
      continue;
    }

    const entry = pendingEntries.get(key);
    if (!entry) return;

    pendingEntries.delete(key);
    writeDurableStorage();

    const controller = new AbortController();
    const payload: WorldStatePatch = {
      ...entry.patch,
      messageId: entry.messageId,
      swipeIndex: entry.swipeIndex,
      manual: true,
    };

    const inFlight: InFlightFlush = {
      key,
      chatId: entry.chatId,
      controller,
      canceled: false,
      promise: Promise.resolve(),
    };

    const runPromise = (async () => {
      try {
        const saved = await worldStateApi.patch(entry.chatId, payload, { signal: controller.signal });
        if (inFlight.canceled) return;
        const newerPending = pendingEntries.get(key);
        if (newerPending && newerPending.revision > entry.revision) return;

        const store = useTrackerStateStore.getState();
        if (store.refreshingChatId === entry.chatId) return;
        if (store.current?.chatId !== entry.chatId) return;

        const currentMessageId = store.current.messageId ?? "";
        const currentSwipeIndex = store.current.swipeIndex ?? 0;
        const sameTarget =
          currentMessageId === "" || (currentMessageId === entry.messageId && currentSwipeIndex === entry.swipeIndex);
        if (sameTarget) {
          store.setTrackerState(saved);
        }
      } catch (error) {
        if (!inFlight.canceled) {
          const newerPending = pendingEntries.get(key);
          if (newerPending) {
            pendingEntries.set(key, {
              ...newerPending,
              patch: mergePendingPatch(entry.patch, newerPending.patch),
            });
          } else {
            pendingEntries.set(key, entry);
          }
          writeDurableStorage();
          throw error;
        }
      } finally {
        if (inFlightFlushes.get(key) === inFlight) {
          inFlightFlushes.delete(key);
        }
      }
    })();

    inFlight.promise = runPromise;
    inFlightFlushes.set(key, inFlight);

    await runPromise;
    if (!pendingEntries.has(key)) return;
  }
}

async function flushKeys(keys: readonly string[]): Promise<void> {
  if (keys.length === 0) return;
  const results = await Promise.allSettled(keys.map((key) => flushKey(key)));
  const rejected = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
  if (rejected) {
    throw rejected.reason instanceof Error
      ? rejected.reason
      : new Error(String(rejected.reason ?? "Failed to flush tracker state patches."));
  }
}

function collectKeysForChat(chatId: string | null): string[] {
  const keys = new Set<string>();
  for (const [key, entry] of pendingEntries) {
    if (chatId === null || entry.chatId === chatId) {
      keys.add(key);
    }
  }
  for (const [key, entry] of inFlightFlushes) {
    if (chatId === null || entry.chatId === chatId) {
      keys.add(key);
    }
  }
  return Array.from(keys);
}

function flushAllPendingOnBeforeUnload(): void {
  writeDurableStorage();
  const keys = collectKeysForChat(null);
  if (keys.length > 0) {
    void flushKeys(keys).catch(() => undefined);
  }
}

function retainBeforeUnloadListener(): () => void {
  beforeUnloadRefCount += 1;
  if (beforeUnloadRefCount === 1 && typeof window !== "undefined") {
    beforeUnloadListener = flushAllPendingOnBeforeUnload;
    window.addEventListener("beforeunload", beforeUnloadListener);
  }

  return () => {
    beforeUnloadRefCount = Math.max(0, beforeUnloadRefCount - 1);
    if (beforeUnloadRefCount === 0 && beforeUnloadListener && typeof window !== "undefined") {
      window.removeEventListener("beforeunload", beforeUnloadListener);
      beforeUnloadListener = null;
    }
  };
}

export async function discardPendingTrackerStatePatch(chatId?: string): Promise<void> {
  const matchingInFlight: Promise<void>[] = [];

  for (const [key, entry] of pendingEntries) {
    if (!chatId || entry.chatId === chatId) {
      clearTimerForKey(key);
      pendingEntries.delete(key);
    }
  }

  for (const [key] of pendingTimers) {
    if (!chatId || key.startsWith(`${chatId}\u0000`)) {
      clearTimerForKey(key);
    }
  }

  for (const [, inFlight] of inFlightFlushes) {
    if (!chatId || inFlight.chatId === chatId) {
      inFlight.canceled = true;
      inFlight.controller.abort();
      matchingInFlight.push(inFlight.promise);
    }
  }

  if (!chatId) {
    hydratedFromStorage = false;
    revisionCounter = 0;
    if (typeof window !== "undefined" && typeof window.localStorage !== "undefined") {
      try {
        window.localStorage.removeItem(DURABLE_STORAGE_KEY);
      } catch {
        /* Ignore storage errors during reset. */
      }
    }
  } else {
    writeDurableStorage();
  }

  if (matchingInFlight.length > 0) {
    await Promise.allSettled(matchingInFlight);
  }
}

function queueOptimisticPatch(chatId: string, patchDelta: Partial<TrackerState>, nextState: TrackerState): void {
  const messageId = nextState.messageId ?? "";
  const swipeIndex =
    typeof nextState.swipeIndex === "number" && Number.isFinite(nextState.swipeIndex)
      ? Math.max(0, Math.floor(nextState.swipeIndex))
      : 0;
  const key = makePatchKey(chatId, messageId, swipeIndex);
  const existing = pendingEntries.get(key);
  const revision = ++revisionCounter;

  pendingEntries.set(key, {
    key,
    chatId,
    messageId,
    swipeIndex,
    patch: existing ? mergePendingPatch(existing.patch, patchDelta) : patchDelta,
    revision,
  });

  writeDurableStorage();
  scheduleKeyFlush(key);
}

export function useTrackerStatePatcher(chatId: string | null, registrationId?: string) {
  useEffect(() => {
    hydrateDurablePatchesOnce();
    return retainBeforeUnloadListener();
  }, []);

  const flushPatch = useCallback(async () => {
    if (!chatId) return;
    const keys = collectKeysForChat(chatId);
    await flushKeys(keys);
  }, [chatId]);

  useEffect(() => {
    const unregister =
      registrationId && chatId
        ? useTrackerStateStore.getState().registerFlushPatch(registrationId, flushPatch)
        : undefined;

    return () => {
      unregister?.();
      if (chatId) {
        void flushPatch().catch(() => undefined);
      }
    };
  }, [chatId, flushPatch, registrationId]);

  const patchField = useCallback(
    <K extends TrackerStatePatchField>(field: K, value: TrackerStatePatchValue[K]) => {
      if (!chatId) return;
      const store = useTrackerStateStore.getState();
      if (store.refreshingChatId === chatId) return;

      const base = store.current?.chatId === chatId ? store.current : createEmptyTrackerState(chatId);
      const patchDelta = { [field]: value } as Partial<TrackerState>;
      const nextState: TrackerState = {
        ...base,
        ...patchDelta,
      };

      store.setTrackerState(nextState);
      queueOptimisticPatch(chatId, patchDelta, nextState);
    },
    [chatId],
  );

  const patchPlayerStats = useCallback(
    <K extends keyof PlayerStats>(field: K, value: PlayerStats[K]) => {
      if (!chatId) return;
      const store = useTrackerStateStore.getState();
      if (store.refreshingChatId === chatId) return;

      const base = store.current?.chatId === chatId ? store.current : createEmptyTrackerState(chatId);
      const nextPlayerStats: PlayerStats = {
        ...(base.playerStats ?? createEmptyPlayerStats()),
        [field]: value,
      };
      const patchDelta: Partial<TrackerState> = {
        playerStats: nextPlayerStats,
      };
      const nextState: TrackerState = {
        ...base,
        playerStats: nextPlayerStats,
      };

      store.setTrackerState(nextState);
      queueOptimisticPatch(chatId, patchDelta, nextState);
    },
    [chatId],
  );

  return {
    patchField,
    patchPlayerStats,
    flushPatch,
  };
}
