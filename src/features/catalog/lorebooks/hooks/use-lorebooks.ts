import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createLorebookEntrySchema,
  createLorebookFolderSchema,
  createLorebookSchema,
  updateLorebookEntrySchema,
  updateLorebookFolderSchema,
  updateLorebookSchema,
} from "../../../../engine/contracts/schemas/lorebook.schema";
import type { Lorebook, LorebookEntry, LorebookFolder } from "../../../../engine/contracts/types/lorebook";
import { scanActiveLorebookEntries } from "../../../../engine/generation/active-lorebooks";
import { ApiError } from "../../../../shared/api/api-errors";
import { lorebookCommandApi } from "../../../../shared/api/lorebook-command-api";
import { lorebookEntryApi } from "../../../../shared/api/lorebook-entry-api";
import { lorebookFolderApi } from "../../../../shared/api/lorebook-folder-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { storageCommandsApi } from "../../../../shared/api/storage-commands-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import { characterKeys } from "../../characters/query-keys";
import { lorebookKeys } from "../query-keys";

export { lorebookKeys } from "../query-keys";

export function useLorebooks(category?: string) {
  return useQuery({
    queryKey: category ? lorebookKeys.byCategory(category) : lorebookKeys.list(),
    queryFn: async () => {
      const lorebooks = await storageApi.list<Lorebook>("lorebooks");
      if (!category) return lorebooks;
      return lorebooks.filter((lb) => (lb.category ?? "uncategorized") === category);
    },
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}

export function useLorebook(id: string | null) {
  return useQuery({
    queryKey: lorebookKeys.detail(id ?? ""),
    queryFn: async () => {
      const lorebook = await storageApi.get<Lorebook | null>("lorebooks", id!);
      if (!lorebook) throw new ApiError("Lorebook not found", 404);
      return lorebook;
    },
    enabled: !!id,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: (failureCount, error) => {
      if (error instanceof ApiError && error.status === 404) return false;
      return failureCount < 3;
    },
  });
}

export function useCreateLorebook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      storageApi.create<Lorebook>("lorebooks", createLorebookSchema.parse(data)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: lorebookKeys.all });
    },
  });
}

export function useUpdateLorebook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string } & Record<string, unknown>) =>
      storageApi.update<Lorebook>("lorebooks", id, updateLorebookSchema.parse(data)),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: lorebookKeys.all });
      qc.invalidateQueries({ queryKey: lorebookKeys.list() });
      qc.invalidateQueries({ queryKey: lorebookKeys.detail(variables.id) });
      qc.invalidateQueries({ queryKey: lorebookKeys.active() });
      qc.invalidateQueries({ queryKey: characterKeys.all });
    },
  });
}

export function useUploadLorebookImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, image, filename }: { id: string; image: string; filename?: string }) =>
      lorebookCommandApi.uploadImage<Lorebook>(id, image, filename),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: lorebookKeys.all });
      qc.invalidateQueries({ queryKey: lorebookKeys.list() });
      qc.invalidateQueries({ queryKey: lorebookKeys.detail(variables.id) });
    },
  });
}

export function useDeleteLorebook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => storageApi.delete("lorebooks", id),
    onSuccess: (_data, id) => {
      qc.removeQueries({ queryKey: lorebookKeys.detail(id) });
      qc.removeQueries({ queryKey: lorebookKeys.entries(id) });
      qc.invalidateQueries({ queryKey: lorebookKeys.all });
      qc.invalidateQueries({ queryKey: characterKeys.all });
    },
  });
}

export function useDuplicateLorebook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => storageCommandsApi.duplicate<Lorebook>("lorebooks", id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: lorebookKeys.all });
    },
  });
}

export function useLorebookEntries(lorebookId: string | null) {
  return useQuery({
    queryKey: lorebookKeys.entries(lorebookId ?? ""),
    queryFn: () => storageApi.list<LorebookEntry>("lorebook-entries", { filters: { lorebookId } }),
    enabled: !!lorebookId,
  });
}

export function useEntriesAcrossLorebooks(lorebookIds: string[]) {
  const uniqueIds = Array.from(new Set(lorebookIds.filter(Boolean)));
  const queries = useQueries({
    queries: uniqueIds.map((lorebookId) => ({
      queryKey: lorebookKeys.entries(lorebookId),
      queryFn: () => storageApi.list<LorebookEntry>("lorebook-entries", { filters: { lorebookId } }),
      enabled: !!lorebookId,
    })),
  });

  const isLoading = queries.some((query) => query.isLoading);
  const isError = queries.some((query) => query.isError);
  const error = queries.find((query) => query.error)?.error ?? null;
  const entries: LorebookEntry[] | undefined =
    uniqueIds.length === 0
      ? []
      : queries.every((query) => query.isSuccess)
        ? queries.flatMap((query) => query.data ?? [])
        : undefined;

  return { entries, isLoading, isError, error };
}

export function useCreateLorebookEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ lorebookId, ...data }: { lorebookId: string } & Record<string, unknown>) =>
      storageApi.create<LorebookEntry>("lorebook-entries", createLorebookEntrySchema.parse({ ...data, lorebookId })),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: lorebookKeys.entries(variables.lorebookId) });
      qc.invalidateQueries({ queryKey: lorebookKeys.active() });
      qc.invalidateQueries({ queryKey: characterKeys.all });
    },
  });
}

export function useDuplicateLorebookEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ entry }: { entry: LorebookEntry }) => {
      const { id: _id, ...rest } = entry;
      const suffix = " (Copy)";
      const baseName = entry.name.length + suffix.length > 200 ? entry.name.slice(0, 200 - suffix.length) : entry.name;
      return storageApi.create<LorebookEntry>(
        "lorebook-entries",
        createLorebookEntrySchema.parse({
          ...rest,
          name: `${baseName}${suffix}`,
        }),
      );
    },
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: lorebookKeys.entries(variables.entry.lorebookId) });
      qc.invalidateQueries({ queryKey: lorebookKeys.active() });
      qc.invalidateQueries({ queryKey: characterKeys.all });
    },
  });
}

export function useUpdateLorebookEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      lorebookId: _lorebookId,
      entryId,
      ...data
    }: { lorebookId: string; entryId: string } & Record<string, unknown>) =>
      storageApi.update<LorebookEntry>("lorebook-entries", entryId, updateLorebookEntrySchema.parse(data)),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: lorebookKeys.entries(variables.lorebookId) });
      qc.invalidateQueries({ queryKey: lorebookKeys.entry(variables.entryId) });
      qc.invalidateQueries({ queryKey: lorebookKeys.active() });
      qc.invalidateQueries({ queryKey: characterKeys.all });
    },
  });
}

export function useDeleteLorebookEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ entryId }: { lorebookId: string; entryId: string }) =>
      storageApi.delete("lorebook-entries", entryId),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: lorebookKeys.entries(variables.lorebookId) });
      qc.invalidateQueries({ queryKey: lorebookKeys.active() });
      qc.invalidateQueries({ queryKey: characterKeys.all });
    },
  });
}

export function useBulkUnvectorizeLorebookEntries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lorebookId, entryIds }: { lorebookId: string; entryIds?: string[] }) => {
      const requestedIds = entryIds ? Array.from(new Set(entryIds.filter(Boolean))) : null;
      const targets: LorebookEntry[] = requestedIds
        ? (
            await Promise.all(
              requestedIds.map((entryId) => storageApi.get<LorebookEntry | null>("lorebook-entries", entryId)),
            )
          ).filter((entry): entry is LorebookEntry => Boolean(entry && entry.lorebookId === lorebookId))
        : await storageApi.list<LorebookEntry>("lorebook-entries", { filters: { lorebookId } });

      let cleared = 0;
      const patch = updateLorebookEntrySchema.parse({ embedding: null });
      for (const entry of targets) {
        if (!Array.isArray(entry.embedding) || entry.embedding.length === 0) continue;
        await storageApi.update<LorebookEntry>("lorebook-entries", entry.id, patch);
        cleared += 1;
      }

      return {
        lorebookId,
        requested: requestedIds ? requestedIds.length : targets.length,
        cleared,
      };
    },
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: lorebookKeys.entries(variables.lorebookId) });
      qc.invalidateQueries({ queryKey: lorebookKeys.active() });
      qc.invalidateQueries({ queryKey: characterKeys.all });
    },
  });
}

export function useTransferLorebookEntries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      sourceLorebookId,
      targetLorebookId,
      entryIds,
      operation,
    }: {
      sourceLorebookId: string;
      targetLorebookId: string;
      entryIds: string[];
      operation: "copy" | "move";
    }) => {
      const uniqueIds = Array.from(new Set(entryIds.filter(Boolean)));
      let transferred = 0;
      const created: LorebookEntry[] = [];

      for (const entryId of uniqueIds) {
        const entry = await storageApi.get<LorebookEntry | null>("lorebook-entries", entryId);
        if (!entry || entry.lorebookId !== sourceLorebookId) continue;

        if (operation === "move") {
          await storageApi.update<LorebookEntry>(
            "lorebook-entries",
            entry.id,
            updateLorebookEntrySchema.parse({ lorebookId: targetLorebookId, folderId: null }),
          );
          transferred += 1;
        } else {
          const { id: _id, ...rest } = entry;
          const copy = await storageApi.create<LorebookEntry>(
            "lorebook-entries",
            createLorebookEntrySchema.parse({
              ...rest,
              lorebookId: targetLorebookId,
              folderId: null,
            }),
          );
          created.push(copy);
          transferred += 1;
        }
      }

      return {
        operation,
        sourceLorebookId,
        targetLorebookId,
        requested: uniqueIds.length,
        transferred,
        created,
      };
    },
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: lorebookKeys.entries(variables.sourceLorebookId) });
      qc.invalidateQueries({ queryKey: lorebookKeys.entries(variables.targetLorebookId) });
      qc.invalidateQueries({ queryKey: lorebookKeys.active() });
      qc.invalidateQueries({ queryKey: characterKeys.all });
    },
  });
}

export function useReorderLorebookEntries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { lorebookId: string; entryIds: string[]; folderId: string | null }) =>
      lorebookEntryApi.reorder(input),
    onSuccess: (entries, variables) => {
      qc.setQueryData(lorebookKeys.entries(variables.lorebookId), entries);
      qc.invalidateQueries({ queryKey: lorebookKeys.entries(variables.lorebookId) });
      qc.invalidateQueries({ queryKey: lorebookKeys.active() });
      qc.invalidateQueries({ queryKey: characterKeys.all });
    },
  });
}

export function useLorebookFolders(lorebookId: string | null) {
  return useQuery({
    queryKey: lorebookKeys.folders(lorebookId ?? ""),
    queryFn: () => storageApi.list<LorebookFolder>("lorebook-folders", { filters: { lorebookId } }),
    enabled: !!lorebookId,
  });
}

export function useCreateLorebookFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ lorebookId, ...data }: { lorebookId: string } & Record<string, unknown>) =>
      storageApi.create<LorebookFolder>("lorebook-folders", createLorebookFolderSchema.parse({ ...data, lorebookId })),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: lorebookKeys.folders(variables.lorebookId) });
    },
  });
}

export function useUpdateLorebookFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      lorebookId: _lorebookId,
      folderId,
      ...data
    }: { lorebookId: string; folderId: string } & Record<string, unknown>) =>
      storageApi.update<LorebookFolder>("lorebook-folders", folderId, updateLorebookFolderSchema.parse(data)),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: lorebookKeys.folders(variables.lorebookId) });
      qc.invalidateQueries({ queryKey: lorebookKeys.active() });
    },
  });
}

export function useDeleteLorebookFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ folderId }: { lorebookId: string; folderId: string }) =>
      storageApi.delete("lorebook-folders", folderId),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: lorebookKeys.folders(variables.lorebookId) });
      qc.invalidateQueries({ queryKey: lorebookKeys.entries(variables.lorebookId) });
      qc.invalidateQueries({ queryKey: lorebookKeys.active() });
      qc.invalidateQueries({ queryKey: characterKeys.all });
    },
  });
}

export function useReorderLorebookFolders() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { lorebookId: string; folderIds: string[]; parentFolderId: string | null }) =>
      lorebookFolderApi.reorder(input),
    onSuccess: (folders, variables) => {
      qc.setQueryData(lorebookKeys.folders(variables.lorebookId), folders);
      qc.invalidateQueries({ queryKey: lorebookKeys.folders(variables.lorebookId) });
      qc.invalidateQueries({ queryKey: lorebookKeys.active() });
    },
  });
}

export function useActiveLorebookEntries(
  chatId: string | null,
  enabled = false,
  options: { includeTestScanTrigger?: boolean } = {},
) {
  const includeTestScanTrigger = Boolean(options.includeTestScanTrigger);
  return useQuery({
    queryKey: [...lorebookKeys.active(chatId), { includeTestScanTrigger }] as const,
    queryFn: () => scanActiveLorebookEntries(storageApi, chatId!, { includeTestScanTrigger }),
    enabled: !!chatId && enabled,
    staleTime: 30_000,
  });
}
