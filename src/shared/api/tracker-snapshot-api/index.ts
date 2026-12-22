import type { TrackerSnapshotSelectionQuery } from "../../../engine/capabilities/storage";
import type { TrackerState } from "../../../engine/contracts/types/tracker-state";
import { invokeTauri } from "../tauri-client";

export type TrackerSnapshot = TrackerState;

export interface TrackerSnapshotTarget {
  /** Empty string is the valid bootstrap target before any assistant message exists. */
  messageId: string;
  swipeIndex?: number;
}

export type TrackerSnapshotInput = Partial<TrackerSnapshot> & {
  messageId: string;
  swipeIndex?: number;
};

export const trackerSnapshotApi = {
  latest(chatId: string): Promise<TrackerSnapshot | null> {
    return invokeTauri<TrackerSnapshot | null>("tracker_snapshot_latest", { chatId });
  },

  get(chatId: string, target: TrackerSnapshotTarget): Promise<TrackerSnapshot | null> {
    const swipeIndex =
      typeof target.swipeIndex === "number" && Number.isFinite(target.swipeIndex)
        ? Math.max(0, Math.floor(target.swipeIndex))
        : 0;
    return invokeTauri<TrackerSnapshot | null>("tracker_snapshot_get", {
      chatId,
      messageId: target.messageId,
      swipeIndex,
    });
  },

  select(chatId: string, query: TrackerSnapshotSelectionQuery): Promise<TrackerSnapshot | null> {
    return invokeTauri<TrackerSnapshot | null>("tracker_snapshot_select", { chatId, query });
  },

  save(chatId: string, snapshot: TrackerSnapshotInput): Promise<TrackerSnapshot> {
    return invokeTauri<TrackerSnapshot>("tracker_snapshot_save", { chatId, snapshot });
  },
};
