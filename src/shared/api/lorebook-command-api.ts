import { invalidateRemoteManagedAssetObjectUrlsAfter } from "./local-file-api";
import { invokeTauri } from "./tauri-client";

export interface LorebookVectorizeInput {
  connectionId?: string | null;
  model?: string | null;
  entryIds?: string[];
  onlyMissing?: boolean;
  [key: string]: unknown;
}

export type LorebookKeeperReviewTransitionStatus = "pending" | "applying" | "applied" | "rejected";

export interface LorebookKeeperReviewTransition {
  updated: boolean;
  status?: LorebookKeeperReviewTransitionStatus | string | null;
  [key: string]: unknown;
}

export const lorebookCommandApi = {
  vectorize: <T = unknown>(id: string, body: LorebookVectorizeInput = {}) =>
    invokeTauri<T>("lorebook_vectorize", { id, body }, { timeoutMs: null }),

  uploadImage: <T = Record<string, unknown>>(id: string, image: string, filename?: string) =>
    invalidateRemoteManagedAssetObjectUrlsAfter(
      invokeTauri<T>("lorebook_image_upload", {
        id,
        body: filename ? { image, filename } : { image },
      }),
      "lorebook",
    ),

  keeperReviewUpdate: (input: {
    runId: string;
    updateIndex: number;
    expectedStatuses: Array<"pending" | "applying">;
    status: LorebookKeeperReviewTransitionStatus;
    claimId?: string;
    staleAfterMs?: number;
  }) =>
    invokeTauri<LorebookKeeperReviewTransition>("agent_run_keeper_review_update", {
      runId: input.runId,
      updateIndex: input.updateIndex,
      expectedStatuses: input.expectedStatuses,
      status: input.status,
      ...(input.claimId !== undefined ? { claimId: input.claimId } : {}),
      ...(input.staleAfterMs !== undefined ? { staleAfterMs: input.staleAfterMs } : {}),
    }),
};
