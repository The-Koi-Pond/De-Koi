import { create } from "zustand";
import type { TrackerState } from "../../../../engine/contracts/types/tracker-state";
import { normalizeTrackerStateTrackerRows } from "../../../../engine/shared/tracker-state/tracker-row-ids";
import { coerceTrackerStateTextFields } from "../../../../engine/shared/tracker-state/tracker-state-text";

const DEFAULT_EXPANDED_SECTIONS = ["location", "characters", "stats"] as const;

type FlushPatchCallback = () => Promise<void>;

const flushPatchCallbacks = new Map<string, FlushPatchCallback>();

function buildFlushPatchAggregator(): FlushPatchCallback | null {
  if (flushPatchCallbacks.size === 0) return null;
  return async () => {
    const callbacks = Array.from(flushPatchCallbacks.values());
    const results = await Promise.allSettled(callbacks.map((callback) => callback()));
    const rejected = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
    if (rejected) {
      throw rejected.reason instanceof Error
        ? rejected.reason
        : new Error(String(rejected.reason ?? "Failed to flush tracker state patches."));
    }
  };
}

interface TrackerStateStore {
  current: TrackerState | null;
  isVisible: boolean;
  isRefreshing: boolean;
  refreshingChatId: string | null;
  expandedSections: Set<string>;
  flushPatch: FlushPatchCallback | null;
  setTrackerState: (state: TrackerState | null) => void;
  setVisible: (visible: boolean) => void;
  setRefreshingChat: (chatId: string | null) => void;
  clearRefreshingChat: (chatId: string) => void;
  registerFlushPatch: (id: string, fn: FlushPatchCallback) => () => void;
  toggleSection: (section: string) => void;
  reset: () => void;
}

export const useTrackerStateStore = create<TrackerStateStore>((set) => ({
  current: null,
  isVisible: true,
  isRefreshing: false,
  refreshingChatId: null,
  expandedSections: new Set(DEFAULT_EXPANDED_SECTIONS),
  flushPatch: null,

  setTrackerState: (state) => {
    const normalized = state
      ? normalizeTrackerStateTrackerRows({
          ...state,
          ...coerceTrackerStateTextFields(state),
        })
      : null;

    set((store) => ({
      current: normalized,
      isRefreshing: store.refreshingChatId !== null && store.refreshingChatId === normalized?.chatId,
    }));
  },

  setVisible: (visible) => set({ isVisible: visible }),

  setRefreshingChat: (chatId) =>
    set((store) => ({
      refreshingChatId: chatId,
      isRefreshing: chatId !== null && chatId === store.current?.chatId,
    })),

  clearRefreshingChat: (chatId) =>
    set((store) =>
      store.refreshingChatId === chatId
        ? {
            refreshingChatId: null,
            isRefreshing: false,
          }
        : store,
    ),

  registerFlushPatch: (id, fn) => {
    flushPatchCallbacks.set(id, fn);
    set({ flushPatch: buildFlushPatchAggregator() });
    return () => {
      if (flushPatchCallbacks.get(id) === fn) {
        flushPatchCallbacks.delete(id);
        set({ flushPatch: buildFlushPatchAggregator() });
      }
    };
  },

  toggleSection: (section) =>
    set((store) => {
      const next = new Set(store.expandedSections);
      if (next.has(section)) {
        next.delete(section);
      } else {
        next.add(section);
      }
      return { expandedSections: next };
    }),

  reset: () => {
    flushPatchCallbacks.clear();
    set({
      current: null,
      isVisible: true,
      isRefreshing: false,
      refreshingChatId: null,
      expandedSections: new Set(DEFAULT_EXPANDED_SECTIONS),
      flushPatch: null,
    });
  },
}));
