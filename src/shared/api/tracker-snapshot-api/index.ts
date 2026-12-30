import type { TrackerState } from "../../../engine/contracts/types/tracker-state";
import { invokeTauri } from "../tauri-client";

export type TrackerSnapshot = TrackerState;

export interface TrackerSnapshotTarget {
  messageId: string;
  swipeIndex?: number;
}

export type TrackerSnapshotInput = Partial<TrackerState> | Record<string, unknown>;

function normalizeSwipeIndex(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.trunc(value));
}

export const trackerSnapshotApi = {
  latest: (chatId: string) => invokeTauri<TrackerSnapshot | null>("tracker_snapshot_latest", { chatId }),

  get: (chatId: string, target: TrackerSnapshotTarget) =>
    invokeTauri<TrackerSnapshot | null>("tracker_snapshot_get", {
      chatId,
      messageId: target.messageId,
      swipeIndex: normalizeSwipeIndex(target.swipeIndex),
    }),

  select: (chatId: string, query: Record<string, unknown>) =>
    invokeTauri<TrackerSnapshot | null>("tracker_snapshot_select", { chatId, query }),

  save: (chatId: string, snapshot: TrackerSnapshotInput) =>
    invokeTauri<TrackerSnapshot>("tracker_snapshot_save", { chatId, snapshot }),
};
