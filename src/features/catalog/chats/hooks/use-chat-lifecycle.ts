import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { MemoryCleanupResult } from "../../../../engine/capabilities/storage";
import type { Chat, ChatMode } from "../../../../engine/contracts/types/chat";
import { clearChatActivity } from "../../../../engine/modes/chat/autonomous/activity-state";
import { isRecord } from "../../../../engine/shared/value-readers";
import { ApiError } from "../../../../shared/api/api-errors";
import { chatCommandApi } from "../../../../shared/api/chat-command-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { lorebookKeys } from "../../lorebooks/query-keys";
import { chatKeys } from "../query-keys";
import {
  applyChatMetadataPatch,
  cancelChatCacheQueries,
  setChatCacheRecord,
  upsertChatCacheRecord,
} from "./chat-cache";

export type DeleteChatInput =
  | string
  | {
      id: string;
      groupId?: string | null;
      deleteMemories?: boolean;
    };

type CreateChatVariables = {
  name: string;
  mode: ChatMode;
  characterIds?: string[];
  groupId?: string | null;
  personaId?: string | null;
  promptPresetId?: string | null;
  connectionId?: string | null;
  metadata?: Record<string, unknown>;
  [key: string]: unknown;
};

type DeleteChatGroupInput =
  | string
  | {
      groupId: string;
      deleteMemories?: boolean;
    };

type UpdateChatMetadataInput = {
  id: string;
  [key: string]: unknown;
};

const LOREBOOK_METADATA_KEYS = new Set([
  "activeLorebookIds",
  "lorebookTokenBudget",
  "lorebookKeeperTargetLorebookId",
  "gameLorebookKeeperEnabled",
  "gameLorebookKeeperLorebookId",
]);

function normalizeDeleteChatInput(input: DeleteChatInput): {
  id: string;
  groupId?: string | null;
  deleteMemories?: boolean;
} {
  return typeof input === "string" ? { id: input } : input;
}

function normalizeDeleteChatGroupInput(input: DeleteChatGroupInput): {
  groupId: string;
  deleteMemories?: boolean;
} {
  return typeof input === "string" ? { groupId: input } : input;
}

function isRemoteRuntimeTimeout(error: unknown): boolean {
  return error instanceof ApiError && isRecord(error.details) && error.details.code === "remote_runtime_timeout";
}

function handleDeletedChatCleanup(
  qc: QueryClient,
  deletedChatIds: readonly string[],
  memoryCleanup: MemoryCleanupResult | undefined,
): void {
  for (const chatId of deletedChatIds) {
    if (chatId) clearChatActivity(chatId);
  }
  qc.invalidateQueries({ queryKey: ["character-memories"] });
  qc.invalidateQueries({ queryKey: ["character-memory-chat-rows"] });
  if (memoryCleanup?.requested && !memoryCleanup.completed) {
    toast.warning("Chat deleted, but some cross-chat memories could not be cleaned up.");
  }
}

export function useCreateChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: CreateChatVariables) => {
      const { createChatSchema } = await import("../../../../engine/contracts/schemas/chat.schema");
      const parsed = createChatSchema.parse(data);
      const payload: Record<string, unknown> = {
        ...parsed,
        ...(isRecord(data.metadata)
          ? { metadata: { ...(isRecord(parsed.metadata) ? parsed.metadata : {}), ...data.metadata } }
          : {}),
      };
      return storageApi.create<Chat>("chats", payload);
    },
    onSuccess: (chat) => {
      upsertChatCacheRecord(qc, chat as unknown as { id: string; groupId?: string | null; [key: string]: unknown });
      qc.invalidateQueries({ queryKey: chatKeys.list() });
      qc.invalidateQueries({ queryKey: chatKeys.summaries() });
      if (chat.groupId) {
        qc.invalidateQueries({ queryKey: chatKeys.group(chat.groupId) });
      }
    },
  });
}

export function useDeleteChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: DeleteChatInput) => {
      const { id, deleteMemories } = normalizeDeleteChatInput(input);
      return storageApi.delete("chats", id, deleteMemories === undefined ? undefined : { deleteMemories });
    },
    onMutate: async (input) => {
      const { id, groupId } = normalizeDeleteChatInput(input);
      await qc.cancelQueries({ queryKey: chatKeys.list() });
      await qc.cancelQueries({ queryKey: chatKeys.summaries() });
      if (groupId) {
        await qc.cancelQueries({ queryKey: chatKeys.group(groupId) });
      }

      const previous = qc.getQueryData<Chat[]>(chatKeys.list());
      const previousSummaries = qc.getQueriesData<Chat[]>({ queryKey: chatKeys.summaries() });
      const previousGroup = groupId ? qc.getQueryData<Chat[]>(chatKeys.group(groupId)) : undefined;

      qc.setQueryData<Chat[] | undefined>(chatKeys.list(), (rows) =>
        Array.isArray(rows) ? rows.filter((row) => row.id !== id) : rows,
      );
      qc.setQueriesData<Chat[]>({ queryKey: chatKeys.summaries() }, (rows) =>
        Array.isArray(rows) ? rows.filter((row) => row.id !== id) : rows,
      );
      if (groupId) {
        qc.setQueryData<Chat[] | undefined>(chatKeys.group(groupId), (rows) =>
          Array.isArray(rows) ? rows.filter((row) => row.id !== id) : rows,
        );
      }

      return { previous, previousSummaries, previousGroup, groupId };
    },
    onSuccess: (result, input) => {
      const { id } = normalizeDeleteChatInput(input);
      const deletedIds = result?.deletedChatIds?.length ? result.deletedChatIds : [id];
      handleDeletedChatCleanup(qc, deletedIds, result?.memoryCleanup);
    },
    onError: (error, _input, context) => {
      if (isRemoteRuntimeTimeout(error)) return;
      if (context?.previous !== undefined) {
        qc.setQueryData(chatKeys.list(), context.previous);
      }
      for (const [queryKey, data] of context?.previousSummaries ?? []) {
        qc.setQueryData(queryKey, data);
      }
      if (context?.groupId && context.previousGroup !== undefined) {
        qc.setQueryData(chatKeys.group(context.groupId), context.previousGroup);
      }
    },
    onSettled: (_data, _error, input) => {
      const { groupId } = normalizeDeleteChatInput(input);
      qc.invalidateQueries({ queryKey: chatKeys.list() });
      qc.invalidateQueries({ queryKey: chatKeys.summaries() });
      if (groupId) {
        qc.invalidateQueries({ queryKey: chatKeys.group(groupId) });
      }
    },
  });
}

export function useDeleteChats() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, deleteMemories }: { ids: string[]; deleteMemories?: boolean }) =>
      chatCommandApi.deleteMany(ids, deleteMemories === undefined ? undefined : { deleteMemories }),
    onMutate: async ({ ids }) => {
      const idSet = new Set(ids);
      await qc.cancelQueries({ queryKey: chatKeys.list() });
      await qc.cancelQueries({ queryKey: chatKeys.summaries() });
      await qc.cancelQueries({ queryKey: [...chatKeys.all, "group"] });

      const removeSelected = (rows: Chat[] | undefined) =>
        Array.isArray(rows) ? rows.filter((row) => !idSet.has(row.id)) : rows;

      qc.setQueryData<Chat[] | undefined>(chatKeys.list(), removeSelected);
      qc.setQueriesData<Chat[]>({ queryKey: chatKeys.summaries() }, removeSelected);
      qc.setQueriesData<Chat[]>({ queryKey: [...chatKeys.all, "group"] }, removeSelected);
    },
    onSuccess: (result, { ids }) => {
      const deletedIds = result?.deletedChatIds?.length ? result.deletedChatIds : ids;
      handleDeletedChatCleanup(qc, deletedIds, result?.memoryCleanup);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: chatKeys.list() });
      qc.invalidateQueries({ queryKey: chatKeys.summaries() });
      qc.invalidateQueries({ queryKey: [...chatKeys.all, "group"] });
    },
  });
}

export function useDeleteChatGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: DeleteChatGroupInput) => {
      const { groupId, deleteMemories } = normalizeDeleteChatGroupInput(input);
      return chatCommandApi.groupDelete(groupId, deleteMemories === undefined ? undefined : { deleteMemories });
    },
    onMutate: async (input) => {
      const { groupId } = normalizeDeleteChatGroupInput(input);
      await qc.cancelQueries({ queryKey: chatKeys.list() });
      await qc.cancelQueries({ queryKey: chatKeys.summaries() });
      await qc.cancelQueries({ queryKey: chatKeys.group(groupId) });

      const previous = qc.getQueryData<Chat[]>(chatKeys.list());
      const previousSummaries = qc.getQueriesData<Chat[]>({ queryKey: chatKeys.summaries() });
      const previousGroup = qc.getQueryData<Chat[]>(chatKeys.group(groupId));

      const removeGroup = (rows: Chat[] | undefined) =>
        Array.isArray(rows) ? rows.filter((row) => row.groupId !== groupId) : rows;

      qc.setQueryData<Chat[] | undefined>(chatKeys.list(), removeGroup);
      qc.setQueriesData<Chat[]>({ queryKey: chatKeys.summaries() }, removeGroup);
      qc.setQueryData<Chat[]>(chatKeys.group(groupId), []);

      return { previous, previousSummaries, previousGroup, groupId };
    },
    onSuccess: (result) => {
      handleDeletedChatCleanup(qc, result?.deletedChatIds ?? [], result?.memoryCleanup);
    },
    onError: (_error, _input, context) => {
      if (context?.previous !== undefined) {
        qc.setQueryData(chatKeys.list(), context.previous);
      }
      for (const [queryKey, data] of context?.previousSummaries ?? []) {
        qc.setQueryData(queryKey, data);
      }
      if (context?.groupId && context.previousGroup !== undefined) {
        qc.setQueryData(chatKeys.group(context.groupId), context.previousGroup);
      }
    },
    onSettled: (_data, _error, input) => {
      const { groupId } = normalizeDeleteChatGroupInput(input);
      qc.invalidateQueries({ queryKey: chatKeys.list() });
      qc.invalidateQueries({ queryKey: chatKeys.summaries() });
      qc.invalidateQueries({ queryKey: chatKeys.group(groupId) });
    },
  });
}

export function useUpdateChatMetadata() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...metadata }: UpdateChatMetadataInput) => storageApi.patchChatMetadata<Chat>(id, metadata),
    onMutate: ({ id, ...metadata }) => {
      cancelChatCacheQueries(qc, id);
      const previousDetail = qc.getQueryData<Chat>(chatKeys.detail(id));
      const previousLists = qc.getQueriesData<Chat[]>({ queryKey: chatKeys.list() });
      const previousGroups = qc.getQueriesData<Chat[]>({ queryKey: [...chatKeys.all, "group"] });
      const previousActiveChat = useChatStore.getState().activeChat;

      setChatCacheRecord(qc, id, (chat) => applyChatMetadataPatch(chat, metadata));

      return { previousDetail, previousLists, previousGroups, previousActiveChat };
    },
    onError: (_error, { id }, context) => {
      if (context?.previousDetail !== undefined) {
        qc.setQueryData(chatKeys.detail(id), context.previousDetail);
      }
      for (const [queryKey, data] of context?.previousLists ?? []) {
        qc.setQueryData(queryKey, data);
      }
      for (const [queryKey, data] of context?.previousGroups ?? []) {
        qc.setQueryData(queryKey, data);
      }
      if (context?.previousActiveChat && useChatStore.getState().activeChat?.id === id) {
        useChatStore.getState().setActiveChat(context.previousActiveChat);
      }
    },
    onSuccess: (updated, { id, ...metadata }) => {
      if (updated) {
        qc.setQueryData(chatKeys.detail(id), updated);
        setChatCacheRecord(qc, id, (current) => ({ ...current, ...(updated as unknown as typeof current) }));
      }
      if (Object.keys(metadata).some((key) => LOREBOOK_METADATA_KEYS.has(key))) {
        qc.invalidateQueries({ queryKey: lorebookKeys.active(id) });
      }
    },
  });
}
