import { useQueryClient } from "@tanstack/react-query";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import { adminApi, getExpungeFailureReceipt } from "../../../../shared/api/admin-api";
import { clearTTSAudioCache } from "../../../../shared/lib/tts-audio-cache";
import { cancelPendingUiStorageWrites } from "../../../../shared/stores/ui/pending-ui-storage-writes";
import { resetClientDataState, resetClientSessionState } from "../../actions";

export type ExpungeScope =
  "chats" | "characters" | "personas" | "lorebooks" | "presets" | "connections" | "automation" | "media";

export function useExpungeData() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (scopes: ExpungeScope[]) => adminApi.expunge(scopes),
    onSuccess: async () => {
      resetClientDataState(qc);
    },
    onError: (error) => {
      const receipt = getExpungeFailureReceipt(error);
      if (receipt && (receipt.completedScopes.length > 0 || receipt.clearedCollections.length > 0)) {
        resetClientDataState(qc);
      }
    },
  });
}

export function useClearAllData() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => adminApi.clearAll(),
    onSuccess: async () => {
      resetClientSessionState(qc);
      cancelPendingUiStorageWrites();
      window.localStorage.clear();
      window.sessionStorage.clear();
      await clearTTSAudioCache();
    },
  });
}
