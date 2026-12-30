import type { MemoryCleanupResult } from "../../engine/capabilities/storage";
import { invokeTauri } from "./tauri-client";

export interface ChatGroupDeleteOptions {
  deleteMemories?: boolean;
}

export interface ChatGroupDeleteResult {
  deleted?: boolean;
  deletedChatIds?: string[];
  memoryCleanup?: MemoryCleanupResult;
  [key: string]: unknown;
}

export interface ChatsDeleteResult {
  deleted?: number;
  deletedChatIds?: string[];
  memoryCleanup?: MemoryCleanupResult;
  [key: string]: unknown;
}

interface ChatMemoryListOptions {
  limit?: number;
  order?: "asc" | "desc" | string;
  excludeRecentMessageIds?: string[];
  excludeRecentStartAt?: string | null;
}

function memoryListArgs(chatId: string | null, options?: ChatMemoryListOptions): Record<string, unknown> {
  const args: Record<string, unknown> = { chatId };
  if (!options) return args;
  if (typeof options.limit === "number" && Number.isFinite(options.limit) && options.limit > 0) {
    args.limit = Math.trunc(options.limit);
  }
  if (typeof options.order === "string" && options.order.trim()) {
    args.order = options.order.trim();
  }
  if (Array.isArray(options.excludeRecentMessageIds) && options.excludeRecentMessageIds.length > 0) {
    args.excludeRecentMessageIds = options.excludeRecentMessageIds;
  }
  if (typeof options.excludeRecentStartAt === "string" && options.excludeRecentStartAt.trim()) {
    args.excludeRecentStartAt = options.excludeRecentStartAt.trim();
  }
  return args;
}

export const chatCommandApi = {
  memoriesList: <T = unknown[]>(chatId: string | null, options?: ChatMemoryListOptions) =>
    invokeTauri<T>("chat_memories_list", memoryListArgs(chatId, options)),

  memoryCreate: <T = Record<string, unknown>>(chatId: string | null, body: Record<string, unknown>) =>
    invokeTauri<T>("chat_memory_create", { chatId, body }),

  memoryDelete: <T = Record<string, unknown>>(chatId: string | null, memoryId: string) =>
    invokeTauri<T>("chat_memory_delete", { chatId, memoryId }),

  memoryUpdate: <T = Record<string, unknown>>(chatId: string | null, memoryId: string, body: Record<string, unknown>) =>
    invokeTauri<T>("chat_memory_update", { chatId, memoryId, body }),

  memorySoftDelete: <T = Record<string, unknown>>(chatId: string | null, memoryId: string) =>
    invokeTauri<T>("chat_memory_soft_delete", { chatId, memoryId }),

  memoryRestore: <T = Record<string, unknown>>(chatId: string | null, memoryId: string) =>
    invokeTauri<T>("chat_memory_restore", { chatId, memoryId }),

  memoryPin: <T = Record<string, unknown>>(chatId: string | null, memoryId: string, pinned: boolean) =>
    invokeTauri<T>("chat_memory_pin", { chatId, memoryId, pinned }),

  memoryCorrect: <T = Record<string, unknown>>(
    chatId: string | null,
    memoryId: string,
    body: Record<string, unknown>,
  ) => invokeTauri<T>("chat_memory_correct", { chatId, memoryId, body }),

  memoriesClear: <T = Record<string, unknown>>(chatId: string | null) =>
    invokeTauri<T>("chat_memories_clear", { chatId }),

  memoriesRefresh: <T = Record<string, unknown>>(chatId: string, sourceMessageIds?: string[]) =>
    invokeTauri<T>("chat_memories_refresh", {
      chatId,
      ...(sourceMessageIds !== undefined ? { sourceMessageIds } : {}),
    }),

  memoryCapturePreview: <T = Record<string, unknown>>(chatId: string, sourceMessageIds: string[]) =>
    invokeTauri<T>("chat_memory_capture_preview", {
      body: {
        version: 1,
        chatId,
        sourceMessageIds,
      },
    }),

  memoryCaptureCommit: <T = Record<string, unknown>>(body: Record<string, unknown>) =>
    invokeTauri<T>("chat_memory_capture_commit", { body }),

  memoriesMigrate: <T = Record<string, unknown>>(chatId: string) => invokeTauri<T>("chat_memories_migrate", { chatId }),

  memoryIndexesRebuild: <T = Record<string, unknown>>(chatId: string) =>
    invokeTauri<T>("chat_memory_indexes_rebuild", { chatId }),

  memoriesExport: <T = Record<string, unknown>>(chatId: string) => invokeTauri<T>("chat_memories_export", { chatId }),

  memoriesImport: <T = Record<string, unknown>>(chatId: string, body: unknown, replace?: boolean) =>
    invokeTauri<T>("chat_memories_import", {
      chatId,
      body,
      ...(replace !== undefined ? { replace } : {}),
    }),

  notesList: <T = unknown[]>(chatId: string | null) => invokeTauri<T>("chat_notes_list", { chatId }),

  noteDelete: <T = Record<string, unknown>>(chatId: string | null, noteId: string) =>
    invokeTauri<T>("chat_note_delete", { chatId, noteId }),

  notesClear: <T = Record<string, unknown>>(chatId: string | null) => invokeTauri<T>("chat_notes_clear", { chatId }),

  groupDelete: (groupId: string, options?: ChatGroupDeleteOptions) =>
    invokeTauri<ChatGroupDeleteResult>("chat_group_delete", {
      groupId,
      ...(options?.deleteMemories !== undefined ? { deleteMemories: options.deleteMemories } : {}),
    }),

  deleteMany: (ids: string[], options?: ChatGroupDeleteOptions) =>
    invokeTauri<ChatsDeleteResult>("storage_delete_chats", {
      ids,
      ...(options?.deleteMemories !== undefined ? { deleteMemories: options.deleteMemories } : {}),
    }),

  bulkDeleteMessages: <T = { deleted: number }>(chatId: string, messageIds: string[]) =>
    invokeTauri<T>("chat_messages_bulk_delete", { chatId, messageIds }, { timeoutMs: null }),

  messageCount: (chatId: string | null) => invokeTauri<{ count: number }>("chat_message_count", { chatId }),

  branch: <T = Record<string, unknown>>(chatId: string, upToMessageId?: string | null) =>
    invokeTauri<T>("chat_branch", { chatId, upToMessageId: upToMessageId ?? null }),

  swipes: <T = unknown[]>(chatId: string, messageId: string) =>
    invokeTauri<T>("chat_message_swipes", { chatId, messageId }),

  setActiveSwipe: <T = Record<string, unknown>>(chatId: string | null, messageId: string, index: number) =>
    invokeTauri<T>("chat_message_set_active_swipe", { chatId, messageId, index }),

  deleteSwipe: <T = Record<string, unknown>>(chatId: string | null, messageId: string, index: number | string) =>
    invokeTauri<T>("chat_message_delete_swipe", { chatId, messageId, index: String(index) }),

  markAutonomousUnread: <T = Record<string, unknown>>(chatId: string, body: Record<string, unknown>) =>
    invokeTauri<T>("chat_autonomous_unread_mark", { chatId, body }),

  clearAutonomousUnread: <T = Record<string, unknown>>(chatId: string) =>
    invokeTauri<T>("chat_autonomous_unread_clear", { chatId }),

  connect: <T = Record<string, unknown>>(chatId: string, targetChatId: string) =>
    invokeTauri<T>("chat_connect", { chatId, targetChatId }),

  disconnect: <T = Record<string, unknown>>(chatId: string) => invokeTauri<T>("chat_disconnect", { chatId }),
};
