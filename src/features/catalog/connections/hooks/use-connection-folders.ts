import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { ConnectionFolder } from "../../../../engine/contracts/types/connection";
import { connectionCommandApi } from "../../../../shared/api/connection-command-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import { optimisticallyUpdateFolder, rollbackOptimisticFolderUpdate } from "../../lib/optimistic-folder-update";
import { connectionKeys } from "../query-keys";
import { assertStoredConnectionId } from "./use-connections";

const loadConnectionSchemas = () => import("../../../../engine/contracts/schemas/connection.schema");

const connectionFolderKeys = {
  all: ["connection-folders"] as const,
  list: () => ["connection-folders", "list"] as const,
};

export function useConnectionFolders() {
  return useQuery({
    queryKey: connectionFolderKeys.list(),
    queryFn: () => storageApi.list<ConnectionFolder>("connection-folders"),
    staleTime: 2 * 60_000,
  });
}

export function useCreateConnectionFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; color?: string; sortOrder?: number; collapsed?: boolean }) =>
      storageApi.create<ConnectionFolder>("connection-folders", {
        name: data.name,
        color: data.color ?? "",
        sortOrder: data.sortOrder ?? 0,
        collapsed: data.collapsed ?? false,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: connectionFolderKeys.list() }),
  });
}

export function useUpdateConnectionFolder() {
  const qc = useQueryClient();
  const queryKey = connectionFolderKeys.list();
  const mutationKey = [...queryKey, "update"] as const;
  return useMutation({
    meta: { handlesOwnErrors: true },
    mutationKey,
    mutationFn: ({
      id,
      ...data
    }: {
      id: string;
      name?: string;
      color?: string;
      collapsed?: boolean;
      sortOrder?: number;
    }) => storageApi.update<ConnectionFolder>("connection-folders", id, data),
    onMutate: (variables) => optimisticallyUpdateFolder<ConnectionFolder>(qc, queryKey, variables),
    onError: (_error, _variables, context) => {
      rollbackOptimisticFolderUpdate<ConnectionFolder>(qc, queryKey, context);
      toast.error("Couldn't update that folder. Your previous folder state was restored.");
    },
    onSettled: () => {
      if (qc.isMutating({ mutationKey }) <= 1) return qc.invalidateQueries({ queryKey });
    },
  });
}

export function useDeleteConnectionFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => storageApi.delete("connection-folders", id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: connectionFolderKeys.list() });
      void qc.invalidateQueries({ queryKey: connectionKeys.list() });
    },
  });
}

export function useReorderConnectionFolders() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (orderedIds: string[]) => connectionCommandApi.reorderFolders(orderedIds),
    onSuccess: () => qc.invalidateQueries({ queryKey: connectionFolderKeys.list() }),
  });
}

export function useMoveConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ connectionId, folderId }: { connectionId: string; folderId: string | null }) => {
      assertStoredConnectionId(connectionId);
      const { updateConnectionSchema } = await loadConnectionSchemas();
      return storageApi.update("connections", connectionId, updateConnectionSchema.parse({ folderId }));
    },
    onSuccess: (_data, variables) => {
      void qc.invalidateQueries({ queryKey: connectionKeys.list() });
      void qc.invalidateQueries({ queryKey: connectionKeys.detail(variables.connectionId) });
    },
  });
}
