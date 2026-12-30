import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { Chat, ChatFolder, ChatMode } from "../../../../engine/contracts/types/chat";
import { chatFolderApi } from "../../../../shared/api/chat-folder-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import { optimisticallyUpdateFolder, rollbackOptimisticFolderUpdate } from "../../lib/optimistic-folder-update";
import { chatKeys } from "../query-keys";

const folderKeys = {
  all: ["chat-folders"] as const,
  list: () => [...folderKeys.all, "list"] as const,
};

const UPDATE_FOLDER_MUTATION_KEY = ["chat-folders", "update"] as const;

type CreateChatFolderInput = {
  name: string;
  mode: ChatMode;
  color?: string;
  sortOrder?: number;
  collapsed?: boolean;
};

type UpdateChatFolderInput = {
  id: string;
  name?: string;
  color?: string;
  sortOrder?: number;
  collapsed?: boolean;
};

type ReorderChatFoldersInput =
  | { mode: ChatMode; orderedIds: string[]; folderIds?: never }
  | { mode: ChatMode; folderIds: string[]; orderedIds?: never };

export function useChatFolders() {
  return useQuery({
    queryKey: folderKeys.list(),
    queryFn: () => storageApi.list<ChatFolder>("chat-folders"),
    staleTime: 2 * 60_000,
  });
}

export function useCreateFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateChatFolderInput) => storageApi.create<ChatFolder>("chat-folders", data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: folderKeys.list() });
    },
  });
}

export function useUpdateFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: UPDATE_FOLDER_MUTATION_KEY,
    meta: { handlesOwnErrors: true },
    mutationFn: ({ id, ...patch }: UpdateChatFolderInput) => storageApi.update<ChatFolder>("chat-folders", id, patch),
    onMutate: (variables) => optimisticallyUpdateFolder<ChatFolder>(qc, folderKeys.list(), variables),
    onError: (_error, _variables, context) => {
      rollbackOptimisticFolderUpdate<ChatFolder>(qc, folderKeys.list(), context);
      toast.error("Couldn't update that folder. Your previous folder state was restored.");
    },
    onSettled: () => {
      if (qc.isMutating({ mutationKey: UPDATE_FOLDER_MUTATION_KEY }) <= 1) {
        return qc.invalidateQueries({ queryKey: folderKeys.list() });
      }
      return undefined;
    },
  });
}

export function useDeleteFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => storageApi.delete("chat-folders", id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: folderKeys.list() });
      qc.invalidateQueries({ queryKey: chatKeys.list() });
    },
  });
}

export function useReorderFolders() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ReorderChatFoldersInput) =>
      chatFolderApi.reorder({
        mode: input.mode,
        folderIds:
          "orderedIds" in input && Array.isArray(input.orderedIds) ? input.orderedIds : (input.folderIds ?? []),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: folderKeys.list() });
    },
  });
}

export function useMoveChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ chatId, folderId }: { chatId: string; folderId: string | null }) =>
      storageApi.update<Chat>("chats", chatId, { folderId }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chatKeys.list() });
    },
  });
}
