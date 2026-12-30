import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LOCAL_SIDECAR_CONNECTION_ID } from "../../../../engine/contracts/types/sidecar";
import { isRecord } from "../../../../engine/generation/runtime-records";
import { connectionCatalogApi, type AvailableConnectionSummary } from "../../../../shared/api/connection-catalog-api";
import { connectionCommandApi } from "../../../../shared/api/connection-command-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import { chatKeys } from "../../chats/query-keys";
import { connectionKeys } from "../query-keys";
import type { ConnectionRow, ConnectionTestResult } from "../types";

export { connectionKeys };

const loadConnectionSchemas = () => import("../../../../engine/contracts/schemas/connection.schema");

export type ConnectionSummary = AvailableConnectionSummary;

export interface ClaudeSubscriptionDiagnosis {
  success: boolean;
  requestedModel: string;
  modelsBilled: string[];
  modelUsageDetail: unknown[];
  fastModeState: string | null;
  downgraded: boolean;
  response: string;
  latencyMs: number;
  error?: string;
}

export function isSyntheticConnection(
  conn: { id?: string | null; synthetic?: boolean | null } | null | undefined,
): boolean {
  return Boolean(conn && (conn.synthetic === true || conn.id === LOCAL_SIDECAR_CONNECTION_ID));
}

export function assertStoredConnectionId(id: string): void {
  if (id === LOCAL_SIDECAR_CONNECTION_ID) {
    throw new Error("Local Model is a runtime-only connection option and cannot be modified as a stored connection.");
  }
}

export function useConnections(enabled = true) {
  return useQuery({
    queryKey: connectionKeys.list(),
    queryFn: () => connectionCatalogApi.listAvailable(),
    enabled,
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
}

export function useConnection(id: string | null | undefined) {
  const normalizedId = typeof id === "string" ? id : "";
  return useQuery({
    queryKey: connectionKeys.detail(normalizedId),
    queryFn: () => storageApi.get<ConnectionRow>("connections", normalizedId),
    enabled: Boolean(normalizedId) && normalizedId !== LOCAL_SIDECAR_CONNECTION_ID,
  });
}

export function useCreateConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      const { createConnectionSchema } = await loadConnectionSchemas();
      return storageApi.create<ConnectionRow>("connections", createConnectionSchema.parse(data));
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: connectionKeys.list() }),
  });
}

export function useUpdateConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...data }: { id: string; [key: string]: unknown }) => {
      assertStoredConnectionId(id);
      const { updateConnectionSchema } = await loadConnectionSchemas();
      return storageApi.update<ConnectionRow>("connections", id, updateConnectionSchema.parse(data));
    },
    onSuccess: (_data, variables) => {
      void qc.invalidateQueries({ queryKey: connectionKeys.list() });
      void qc.invalidateQueries({ queryKey: connectionKeys.detail(variables.id) });
    },
  });
}

export function useRefreshConnection() {
  const qc = useQueryClient();
  return useCallback(
    async (id?: string) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: connectionKeys.list() }),
        ...(id ? [qc.invalidateQueries({ queryKey: connectionKeys.detail(id) })] : []),
      ]);
    },
    [qc],
  );
}

export function useDuplicateConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      assertStoredConnectionId(id);
      const existing = await storageApi.get<ConnectionRow>("connections", id);
      if (!existing) throw new Error("Connection not found");
      const { createConnectionSchema } = await loadConnectionSchemas();
      const copyPayload = createConnectionSchema.parse({
        ...existing,
        name: `${existing.name} (Copy)`,
        isDefault: false,
        defaultForAgents: false,
        imagePath: null,
      });
      return storageApi.create<ConnectionRow>("connections", copyPayload);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: connectionKeys.list() }),
  });
}

type DeleteConnectionVariables = string | { id: string; force?: boolean };

export function useDeleteConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (variables: DeleteConnectionVariables) => {
      const id = typeof variables === "string" ? variables : variables.id;
      const force = typeof variables === "string" ? false : Boolean(variables.force);
      assertStoredConnectionId(id);
      return storageApi.delete("connections", id, force ? { force: true } : undefined);
    },
    onSuccess: (data, variables) => {
      const id = typeof variables === "string" ? variables : variables.id;
      void qc.invalidateQueries({ queryKey: connectionKeys.list() });
      void qc.invalidateQueries({ queryKey: connectionKeys.detail(id) });
      const cleared =
        typeof variables === "object" ||
        (isRecord(data) &&
          (Boolean(data.cleared) ||
            Boolean(data.clearedChats) ||
            Boolean(data.clearedAgents) ||
            (typeof data.detachedChats === "number" && data.detachedChats > 0) ||
            (typeof data.detachedAgents === "number" && data.detachedAgents > 0)));
      if (cleared) {
        void qc.invalidateQueries({ queryKey: chatKeys.all });
        void qc.invalidateQueries({ queryKey: ["agents"] });
      }
    },
    onSettled: (_data, _error, variables) => {
      if (typeof variables === "object" && variables.force) {
        void qc.invalidateQueries({ queryKey: connectionKeys.list() });
        void qc.invalidateQueries({ queryKey: chatKeys.all });
        void qc.invalidateQueries({ queryKey: ["agents"] });
      }
    },
  });
}

export function useTestConnection() {
  return useMutation({
    mutationFn: (id: string) => {
      assertStoredConnectionId(id);
      return connectionCommandApi.test<ConnectionTestResult>(id);
    },
  });
}

export function useTestMessage() {
  return useMutation({
    mutationFn: (id: string) => {
      assertStoredConnectionId(id);
      return connectionCommandApi.testMessage<{
        success: boolean;
        response: string;
        latencyMs: number;
        error?: string;
      }>(id);
    },
  });
}

export function useTestImageGeneration() {
  return useMutation({
    mutationFn: (id: string) => {
      assertStoredConnectionId(id);
      return connectionCommandApi.testImage<{
        success: boolean;
        base64?: string | null;
        mimeType?: string | null;
        latencyMs?: number;
        prompt?: string;
        error?: string;
      }>(id);
    },
  });
}

export function useDiagnoseClaudeSubscription() {
  return useMutation({
    mutationFn: (id: string) => {
      assertStoredConnectionId(id);
      return connectionCommandApi.diagnoseClaudeSubscription<ClaudeSubscriptionDiagnosis>(id);
    },
  });
}

export function useFetchModels() {
  return useMutation({
    mutationFn: (id: string) => {
      assertStoredConnectionId(id);
      return connectionCommandApi.models<{
        models?: Array<{
          id: string;
          name: string;
          context?: number | null;
          maxOutput?: number | null;
          fallback?: boolean;
        }>;
        providerError?: string;
        fallback?: boolean;
      }>(id);
    },
  });
}

export function useSaveConnectionDefaults() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, params }: { id: string; params: Record<string, unknown> | null }) => {
      assertStoredConnectionId(id);
      return connectionCommandApi.saveDefaultParameters(id, params);
    },
    onSuccess: (_data, variables) => {
      void qc.invalidateQueries({ queryKey: connectionKeys.list() });
      void qc.invalidateQueries({ queryKey: connectionKeys.detail(variables.id) });
    },
  });
}

export function useUploadConnectionImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, image, filename }: { id: string; image: string; filename?: string }) => {
      assertStoredConnectionId(id);
      return connectionCommandApi.uploadImage<ConnectionRow>(id, image, filename);
    },
    onSuccess: (_data, variables) => {
      void qc.invalidateQueries({ queryKey: connectionKeys.list() });
      void qc.invalidateQueries({ queryKey: connectionKeys.detail(variables.id) });
    },
  });
}
