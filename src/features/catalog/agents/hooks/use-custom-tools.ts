import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createCustomToolSchema,
  updateCustomToolSchema,
  type CreateCustomToolInput,
  type UpdateCustomToolInput,
} from "../../../../engine/contracts/schemas/custom-tool.schema";
import { boolish } from "../../../../engine/generation/runtime-records";
import { customToolApi } from "../../../../shared/api/custom-tool-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import { useEnabledToggleMutation } from "../../lib/use-enabled-toggle-mutation";

const CUSTOM_TOOL_KEYS = {
  all: ["custom-tools"] as const,
  capabilities: ["custom-tools", "capabilities"] as const,
};

export interface CustomToolRow {
  id: string;
  name: string;
  description: string;
  parametersSchema: Record<string, unknown>;
  executionType: string;
  webhookUrl: string | null;
  staticResult: string | null;
  enabled: boolean | string | number;
  createdAt?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface CustomToolCapabilities {
  scriptExecutionSupported?: boolean;
  webhookEnabled?: boolean;
  [key: string]: unknown;
}

export function isCustomToolSelectable(
  tool: Pick<CustomToolRow, "enabled" | "executionType" | "staticResult" | "webhookUrl">,
  capabilities?: CustomToolCapabilities | null,
): boolean {
  if (!boolish(tool.enabled, false)) return false;
  if (tool.executionType === "static") {
    return typeof tool.staticResult === "string" && tool.staticResult.trim().length > 0;
  }
  if (tool.executionType === "webhook") {
    if (capabilities && capabilities.webhookEnabled === false) return false;
    return typeof tool.webhookUrl === "string" && tool.webhookUrl.trim().length > 0;
  }
  return false;
}

export function useCustomTools() {
  return useQuery({
    queryKey: CUSTOM_TOOL_KEYS.all,
    queryFn: () => storageApi.list<CustomToolRow>("custom-tools"),
  });
}

export function useCustomToolCapabilities() {
  return useQuery({
    queryKey: CUSTOM_TOOL_KEYS.capabilities,
    queryFn: () => customToolApi.capabilities<CustomToolCapabilities>(),
    staleTime: 5 * 60_000,
  });
}

export function useCreateCustomTool() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateCustomToolInput | Record<string, unknown>) =>
      storageApi.create<CustomToolRow>("custom-tools", createCustomToolSchema.parse(data)),
    onSuccess: () => qc.invalidateQueries({ queryKey: CUSTOM_TOOL_KEYS.all }),
  });
}

export function useUpdateCustomTool() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string } & (UpdateCustomToolInput | Record<string, unknown>)) =>
      storageApi.update<CustomToolRow>("custom-tools", id, updateCustomToolSchema.parse(data)),
    onSuccess: () => qc.invalidateQueries({ queryKey: CUSTOM_TOOL_KEYS.all }),
  });
}

export function useSetCustomToolEnabled() {
  return useEnabledToggleMutation({
    mutationKey: ["custom-tools", "enabled"],
    queryKey: CUSTOM_TOOL_KEYS.all,
    update: (id, enabled) => storageApi.update("custom-tools", id, updateCustomToolSchema.parse({ enabled })),
    errorMessage: "Couldn't update custom tool state. Try again.",
  });
}

export function useDeleteCustomTool() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => storageApi.delete("custom-tools", id),
    onSuccess: () => qc.invalidateQueries({ queryKey: CUSTOM_TOOL_KEYS.all }),
  });
}
