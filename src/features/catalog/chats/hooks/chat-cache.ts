import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { Chat } from "../../../../engine/contracts/types/chat";
import { isRecord } from "../../../../engine/shared/value-readers";
import { parseChatMetadata } from "../../../../shared/lib/chat-display";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { chatKeys } from "../query-keys";

export interface ChatCacheRecord {
  id: string;
  groupId?: string | null;
  metadata?: unknown;
  [key: string]: unknown;
}

function recentSummaryLimit(queryKey: QueryKey): number | null {
  if (
    Array.isArray(queryKey) &&
    queryKey.length === 5 &&
    queryKey[0] === "chats" &&
    queryKey[1] === "list" &&
    queryKey[2] === "summaries" &&
    queryKey[3] === "recent" &&
    typeof queryKey[4] === "number" &&
    Number.isFinite(queryKey[4]) &&
    queryKey[4] > 0
  ) {
    return Math.floor(queryKey[4]);
  }
  return null;
}

function findLoadedSourceChat(qc: QueryClient, sourceChatId: string, groupId: string): ChatCacheRecord | null {
  const detail = qc.getQueryData<ChatCacheRecord>(chatKeys.detail(sourceChatId));
  if (detail && detail.id === sourceChatId) return detail;

  for (const [, rows] of qc.getQueriesData<ChatCacheRecord[]>({ queryKey: chatKeys.list() })) {
    if (!Array.isArray(rows)) continue;
    const match = rows.find((row) => row.id === sourceChatId);
    if (match) return match;
  }

  const groupRows = qc.getQueryData<ChatCacheRecord[]>(chatKeys.group(groupId));
  if (Array.isArray(groupRows)) {
    const match = groupRows.find((row) => row.id === sourceChatId);
    if (match) return match;
  }

  const activeChat = useChatStore.getState().activeChat;
  if (activeChat && activeChat.id === sourceChatId) {
    return activeChat as unknown as ChatCacheRecord;
  }
  return null;
}

export function upsertChatCacheRows<T extends ChatCacheRecord>(rows: T[] | undefined, chat: T): T[] | undefined {
  if (!Array.isArray(rows)) return rows;
  const chatId = typeof chat.id === "string" ? chat.id.trim() : "";
  if (!chatId) return rows;

  const existingIndex = rows.findIndex((row) => row.id === chatId);
  if (existingIndex >= 0) {
    const next = [...rows];
    next[existingIndex] = { ...rows[existingIndex]!, ...chat };
    return next;
  }
  return [chat, ...rows];
}

export function syncChatBranchCacheRows<T extends ChatCacheRecord>(
  rows: T[] | undefined,
  sourceChatId: string,
  newChat: T,
): T[] | undefined {
  if (!Array.isArray(rows)) return rows;
  const groupId = typeof newChat.groupId === "string" ? newChat.groupId.trim() : "";
  const patchedRows = groupId ? rows.map((row) => (row.id === sourceChatId ? { ...row, groupId } : row)) : rows;
  return upsertChatCacheRows(patchedRows, newChat);
}

export function applyChatFieldPatch<T extends ChatCacheRecord>(chat: T, patch: Record<string, unknown>): T {
  if ("metadata" in patch && isRecord(patch.metadata)) {
    const { metadata, ...rest } = patch;
    return applyChatMetadataPatch({ ...chat, ...rest }, metadata);
  }
  return { ...chat, ...patch };
}

export function applyChatMetadataPatch<T extends ChatCacheRecord>(chat: T, patch: Record<string, unknown>): T {
  const currentMetadata = parseChatMetadata(chat.metadata);
  return {
    ...chat,
    metadata: {
      ...currentMetadata,
      ...patch,
    },
  };
}

export function setChatCacheRecord(
  qc: QueryClient,
  id: string,
  updater: <T extends ChatCacheRecord>(chat: T) => T,
): void {
  qc.setQueryData<ChatCacheRecord | undefined>(chatKeys.detail(id), (current) =>
    current ? updater(current) : current,
  );

  const patchRows = (rows: ChatCacheRecord[] | undefined): ChatCacheRecord[] | undefined => {
    if (!Array.isArray(rows)) return rows;
    let changed = false;
    const next = rows.map((row) => {
      if (row.id !== id) return row;
      changed = true;
      return updater(row);
    });
    return changed ? next : rows;
  };

  qc.setQueriesData<ChatCacheRecord[]>({ queryKey: chatKeys.list() }, patchRows);
  qc.setQueriesData<ChatCacheRecord[]>({ queryKey: [...chatKeys.all, "group"] }, patchRows);

  const activeChat = useChatStore.getState().activeChat;
  if (activeChat && activeChat.id === id) {
    useChatStore.getState().setActiveChat(updater(activeChat as unknown as ChatCacheRecord) as unknown as Chat);
  }
}

export function upsertChatCacheRecord(qc: QueryClient, chat: ChatCacheRecord): void {
  const chatId = typeof chat.id === "string" ? chat.id.trim() : "";
  if (!chatId) return;

  qc.setQueryData(chatKeys.detail(chatId), chat);

  for (const [queryKey, rows] of qc.getQueriesData<ChatCacheRecord[]>({ queryKey: chatKeys.list() })) {
    if (!Array.isArray(rows)) continue;
    let next = upsertChatCacheRows(rows, chat);
    const limit = recentSummaryLimit(queryKey);
    if (next && limit !== null) {
      next = next.slice(0, limit);
    }
    qc.setQueryData(queryKey, next);
  }

  const groupId = typeof chat.groupId === "string" ? chat.groupId.trim() : "";
  if (groupId) {
    const groupRows = qc.getQueryData<ChatCacheRecord[]>(chatKeys.group(groupId));
    if (Array.isArray(groupRows)) {
      qc.setQueryData(chatKeys.group(groupId), upsertChatCacheRows(groupRows, chat));
    }
  }
}

export function syncBranchedChatCacheRecord(qc: QueryClient, sourceChatId: string, newChat: ChatCacheRecord): void {
  const newChatId = typeof newChat.id === "string" ? newChat.id.trim() : "";
  if (!newChatId) return;

  const groupId = typeof newChat.groupId === "string" ? newChat.groupId.trim() : "";
  const sourceChat = groupId ? findLoadedSourceChat(qc, sourceChatId, groupId) : null;

  qc.setQueryData(chatKeys.detail(newChatId), newChat);

  for (const [queryKey, rows] of qc.getQueriesData<ChatCacheRecord[]>({ queryKey: chatKeys.list() })) {
    if (!Array.isArray(rows)) continue;
    let next = syncChatBranchCacheRows(rows, sourceChatId, newChat);
    const limit = recentSummaryLimit(queryKey);
    if (next && limit !== null) {
      next = next.slice(0, limit);
    }
    qc.setQueryData(queryKey, next);
  }

  if (!groupId) return;

  if (qc.getQueryData<ChatCacheRecord>(chatKeys.detail(sourceChatId)) !== undefined) {
    qc.setQueryData<ChatCacheRecord | undefined>(chatKeys.detail(sourceChatId), (current) =>
      current ? { ...current, groupId } : current,
    );
  }

  const groupRows = qc.getQueryData<ChatCacheRecord[]>(chatKeys.group(groupId));
  if (Array.isArray(groupRows)) {
    const nextGroup = syncChatBranchCacheRows(groupRows, sourceChatId, newChat) ?? [];
    if (sourceChat && !nextGroup.some((row) => row.id === sourceChatId)) {
      const branchIndex = nextGroup.findIndex((row) => row.id === newChatId);
      const patchedSource = { ...sourceChat, groupId };
      if (branchIndex >= 0) {
        nextGroup.splice(branchIndex + 1, 0, patchedSource);
      } else {
        nextGroup.push(patchedSource);
      }
    }
    qc.setQueryData(chatKeys.group(groupId), nextGroup);
  }

  const activeChat = useChatStore.getState().activeChat;
  if (activeChat && activeChat.id === sourceChatId) {
    useChatStore.getState().setActiveChat({ ...activeChat, groupId });
  }
}

export function cancelChatCacheQueries(qc: QueryClient, id: string): void {
  void qc.cancelQueries({ queryKey: chatKeys.detail(id) }).catch(() => undefined);
  void qc.cancelQueries({ queryKey: chatKeys.list() }).catch(() => undefined);
  void qc.cancelQueries({ queryKey: [...chatKeys.all, "group"] }).catch(() => undefined);
}
