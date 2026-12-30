import { useQuery } from "@tanstack/react-query";
import type { Chat } from "../../../../engine/contracts/types/chat";
import { apiQueryRetryDelay, shouldRetryApiQuery } from "../../../../shared/api/query-retry";
import { storageApi } from "../../../../shared/api/storage-api";
import { markPerformanceMilestoneOnce } from "../../../../shared/lib/performance-diagnostics";
import { CHAT_SUMMARY_FIELDS, CHAT_SUMMARY_METADATA_FIELDS } from "../lib/chat-summary-projection";
import { chatKeys } from "../query-keys";

type ChatSummaryField = (typeof CHAT_SUMMARY_FIELDS)[number];
type ChatSummaryMetadataField = (typeof CHAT_SUMMARY_METADATA_FIELDS)[number];

export type ChatListItem = Pick<Chat, Exclude<ChatSummaryField, "metadata">> & {
  metadata: Partial<Pick<Chat["metadata"], ChatSummaryMetadataField>>;
};

export const CHAT_SUMMARY_SESSION_STALE_TIME_MS = 5 * 60_000;
const CHAT_SUMMARY_SESSION_GC_TIME_MS = 30 * 60_000;

const CHAT_SUMMARY_QUERY_POLICY = {
  staleTime: CHAT_SUMMARY_SESSION_STALE_TIME_MS,
  gcTime: CHAT_SUMMARY_SESSION_GC_TIME_MS,
  refetchOnMount: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  refetchInterval: (query: { state: { error: unknown } }) =>
    query.state.error && shouldRetryApiQuery(0, query.state.error, { maxRetries: 1 }) ? 5_000 : false,
  retry: (failureCount: number, error: unknown) => shouldRetryApiQuery(failureCount, error, { maxRetries: 10 }),
  retryDelay: (attemptIndex: number, error: unknown) =>
    apiQueryRetryDelay(attemptIndex, error, { baseDelayMs: 750, maxDelayMs: 5_000 }),
} as const;

export function useChatSummaries() {
  return useQuery({
    queryKey: chatKeys.summaries(),
    queryFn: async () => {
      const rows = await storageApi.list<ChatListItem>("chats", {
        filters: { ownerChatId: null },
        fields: [...CHAT_SUMMARY_FIELDS],
        fieldSelections: { metadata: [...CHAT_SUMMARY_METADATA_FIELDS] },
      });
      markPerformanceMilestoneOnce("chat.summary-list.ready", { rowCount: rows.length });
      return rows;
    },
    ...CHAT_SUMMARY_QUERY_POLICY,
  });
}

export function useRecentChatSummaries(limit = 3) {
  return useQuery({
    queryKey: chatKeys.recentSummaries(limit),
    queryFn: () =>
      storageApi.list<ChatListItem>("chats", {
        filters: { ownerChatId: null },
        orderBy: "updatedAt",
        descending: true,
        limit,
        fields: [...CHAT_SUMMARY_FIELDS],
        fieldSelections: { metadata: [...CHAT_SUMMARY_METADATA_FIELDS] },
      }),
    ...CHAT_SUMMARY_QUERY_POLICY,
  });
}
