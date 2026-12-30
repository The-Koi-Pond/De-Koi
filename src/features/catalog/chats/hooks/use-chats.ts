import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { Character } from "../../../../engine/contracts/types/character";
import type {
  Chat,
  ChatMemoryChunk,
  ChatSummaryEntry,
  ConversationNote,
  DaySummaryEntry,
  Message,
  WeekSummaryEntry,
} from "../../../../engine/contracts/types/chat";
import type {
  ChatMemoryRecallExportPayload,
  ChatMemoryRecallImportResult,
  ExportEnvelope,
} from "../../../../engine/contracts/types/export";
import type { CanonicalMemoryRecord } from "../../../../engine/contracts/types/memory";
import { activeCharacterIds } from "../../../../engine/generation/active-characters";
import { effectiveCharacterMemoryPersistence } from "../../../../engine/generation/character-memory-scope";
import { appendChatSummaryEntryToMetadata } from "../../../../engine/shared/text/chat-summary-entries";
import { isRecord } from "../../../../engine/shared/value-readers";
import { ApiError } from "../../../../shared/api/api-errors";
import { canonicalMemoryApi } from "../../../../shared/api/canonical-memory-api";
import { chatCommandApi } from "../../../../shared/api/chat-command-api";
import { llmApi } from "../../../../shared/api/llm-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { useMutation } from "../../../../shared/hooks/use-mutation";
import { parseCharacterDisplayData } from "../../../../shared/lib/character-display";
import { normalizeChatCharacterIds, parseChatMetadata } from "../../../../shared/lib/chat-display";
import { markPerformanceMilestoneOnce } from "../../../../shared/lib/performance-diagnostics";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { lorebookKeys } from "../../lorebooks/query-keys";
import {
  chatDetailQueryOptions,
  chatMessagesInfiniteQueryOptions,
  DEFAULT_CHAT_MESSAGE_PAGE_SIZE,
} from "../chat-query-options";
import { completeCharacterTitleUpdate } from "../lib/chat-character-update";
import { selectChatSummarySourceMessages, type ChatSummarySourceMode } from "../lib/chat-summary-source";
import { downloadTextFile } from "../lib/download";
import {
  finishMessagesDeleting,
  hasPendingMessageDeletes,
  markMessagesDeleting,
  withoutPendingMessageDeletes,
} from "../lib/pending-message-deletes";
import {
  forgetRecentMessageContentEdit,
  preserveRecentMessageContentEdit,
  rememberRecentMessageContentEdit,
} from "../lib/recent-message-content-edits";
import { sanitizeTimelineMessage } from "../lib/timeline-message";
import { chatKeys } from "../query-keys";
import {
  applyChatFieldPatch,
  cancelChatCacheQueries,
  setChatCacheRecord,
  syncBranchedChatCacheRecord,
  type ChatCacheRecord,
} from "./chat-cache";

export { chatKeys } from "../query-keys";
export { useCreateChat, useDeleteChat, useDeleteChatGroup, useUpdateChatMetadata } from "./use-chat-lifecycle";
export { useChatSummaries, useRecentChatSummaries } from "./use-chat-summaries";
export type { ChatListItem } from "./use-chat-summaries";

export interface InheritedCharacterMemory {
  characterId: string;
  characterName: string;
  memory: CanonicalMemoryRecord;
}

export interface RepairChatMemoriesResult {
  refresh: unknown;
  migrate: unknown;
  rebuild: unknown;
}

export interface GenerateSummaryInput {
  chatId: string;
  sourceMode?: ChatSummarySourceMode;
  contextSize?: number;
  rangeStartIndex?: number;
  rangeEndIndex?: number;
  promptTemplateId?: string | null;
}

export interface GenerateSummaryResult {
  summary: string;
  entry: ChatSummaryEntry;
  entries: ChatSummaryEntry[];
  messageIds: string[];
}

type UpdateChatVariables = {
  id: string;
  [key: string]: unknown;
};

type CreateMessageVariables = {
  role: string;
  content: string;
  characterId?: string | null;
  extra?: Record<string, unknown>;
  activeSwipeIndex?: number;
  swipes?: Array<{ content: string; [key: string]: unknown }>;
};

const MAX_MEMORY_IMPORT_BYTES = 25 * 1024 * 1024;
const DELETE_REFRESH_DEBOUNCE_MS = 75;

const LOREBOOK_CHAT_FIELDS = new Set(["characterIds", "personaId", "promptPresetId", "connectionId"]);

const SWIPE_SCOPED_EXTRA_KEYS = [
  "displayText",
  "isGenerated",
  "tokenCount",
  "generationInfo",
  "thinking",
  "spriteExpressions",
  "cyoaChoices",
  "contextInjections",
  "chatSummaryFingerprint",
  "cachedPrompt",
  "generationReplay",
  "generationPromptSnapshot",
  "attachments",
  "reasoning",
  "reasoning_content",
  "fanficVersion",
] as const;

const preOptimisticChatByVars = new WeakMap<object, ChatCacheRecord | null>();
const deleteRefreshTimers = new Map<string, ReturnType<typeof setTimeout>>();

function parseExtraRecord(value: unknown): Record<string, unknown> {
  if (isRecord(value)) return value;
  if (typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function findCachedChatRecord(qc: QueryClient, id: string): ChatCacheRecord | null {
  const detail = qc.getQueryData<ChatCacheRecord>(chatKeys.detail(id));
  if (detail) return detail;
  for (const [, rows] of qc.getQueriesData<ChatCacheRecord[]>({ queryKey: chatKeys.list() })) {
    if (!Array.isArray(rows)) continue;
    const found = rows.find((row) => row.id === id);
    if (found) return found;
  }
  const activeChat = useChatStore.getState().activeChat;
  if (activeChat && activeChat.id === id) {
    return activeChat as unknown as ChatCacheRecord;
  }
  return null;
}

function findCachedMessage(qc: QueryClient, chatId: string, messageId: string): Message | undefined {
  const data = qc.getQueryData<InfiniteData<Message[]>>(chatKeys.messages(chatId));
  if (!data) return undefined;
  for (const page of data.pages) {
    const found = page.find((message) => message.id === messageId);
    if (found) return found;
  }
  return undefined;
}

function mapCachedMessages(
  data: InfiniteData<Message[]> | undefined,
  updater: (message: Message) => Message,
): InfiniteData<Message[]> | undefined {
  if (!data) return data;
  let changed = false;
  const pages = data.pages.map((page) => {
    let pageChanged = false;
    const nextPage = page.map((message) => {
      const next = updater(message);
      if (next !== message) pageChanged = true;
      return next;
    });
    if (pageChanged) changed = true;
    return pageChanged ? nextPage : page;
  });
  return changed ? { ...data, pages } : data;
}

function dedupeIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const rawId of ids) {
    const id = typeof rawId === "string" ? rawId.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function scheduleMessageDeleteRefresh(qc: QueryClient, chatId: string): void {
  const existing = deleteRefreshTimers.get(chatId);
  if (existing) clearTimeout(existing);
  if (hasPendingMessageDeletes(chatId)) {
    deleteRefreshTimers.delete(chatId);
    return;
  }
  const timer = setTimeout(() => {
    deleteRefreshTimers.delete(chatId);
    if (hasPendingMessageDeletes(chatId)) return;
    qc.invalidateQueries({ queryKey: chatKeys.messages(chatId) });
    qc.invalidateQueries({ queryKey: chatKeys.messageCount(chatId) });
    qc.invalidateQueries({ queryKey: lorebookKeys.active(chatId) });
  }, DELETE_REFRESH_DEBOUNCE_MS);
  deleteRefreshTimers.set(chatId, timer);
}

function extractSummaryText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const fenceMatch = trimmed.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
  const candidate = fenceMatch ? fenceMatch[1]!.trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (isRecord(parsed) && typeof parsed.summary === "string") {
      return parsed.summary.trim();
    }
  } catch {
    // Plain-text summary response.
  }
  return trimmed;
}

export function useChat(id: string | null) {
  return useQuery({
    ...chatDetailQueryOptions(id ?? ""),
    enabled: !!id,
  });
}

export function useChatMessages(chatId: string | null, pageSize = DEFAULT_CHAT_MESSAGE_PAGE_SIZE, enabled = true) {
  const base = chatMessagesInfiniteQueryOptions(chatId ?? "", pageSize);
  return useInfiniteQuery({
    ...base,
    queryFn: async (context) => {
      const rows = typeof base.queryFn === "function" ? await base.queryFn(context) : [];
      if (context.pageParam === undefined) {
        markPerformanceMilestoneOnce("chat.message-page.ready", { rowCount: rows.length });
      }
      return rows;
    },
    enabled: !!chatId && enabled,
  });
}

export function useChatMessageCount(chatId: string | null) {
  return useQuery({
    queryKey: chatKeys.messageCount(chatId ?? ""),
    queryFn: () => chatCommandApi.messageCount(chatId),
    enabled: !!chatId,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

export function useChatMemories(chatId: string | null, enabled = true) {
  return useQuery({
    queryKey: chatKeys.memories(chatId ?? ""),
    queryFn: () => chatCommandApi.memoriesList<ChatMemoryChunk[]>(chatId),
    enabled: !!chatId && enabled,
  });
}

export function useCreateChatMemory(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (content: string) => chatCommandApi.memoryCreate<ChatMemoryChunk>(chatId, { content }),
    onSuccess: () => {
      if (chatId) {
        qc.invalidateQueries({ queryKey: chatKeys.memories(chatId) });
      }
    },
  });
}

export function useInheritedCharacterMemories(chatId: string | null, enabled = true) {
  return useQuery({
    queryKey: chatKeys.inheritedMemories(chatId ?? ""),
    queryFn: async (): Promise<InheritedCharacterMemory[]> => {
      if (!chatId) return [];
      const chat = await storageApi.get<Chat>("chats", chatId, {
        fields: ["id", "characterIds", "metadata"],
      });
      if (!chat) return [];

      const activeIds = activeCharacterIds(chat as unknown as Record<string, unknown>);
      if (activeIds.length === 0) return [];

      const characters = await Promise.all(
        activeIds.map((id) => storageApi.get<Character>("characters", id).catch(() => null)),
      );
      const persistentCharacters = characters.filter(
        (character): character is Character =>
          !!character && effectiveCharacterMemoryPersistence(character.memoryPersistence) === "character",
      );
      if (persistentCharacters.length === 0) return [];

      const groups = await Promise.all(
        persistentCharacters.map(async (character) => {
          const memories = await canonicalMemoryApi.query({
            scope: { kind: "character", id: character.id },
            statuses: ["active", "pinned"],
          });
          const characterName = parseCharacterDisplayData(character).name || "Character";
          return memories.map((memory): InheritedCharacterMemory => ({
            characterId: character.id,
            characterName,
            memory,
          }));
        }),
      );
      return groups.flat();
    },
    enabled: !!chatId && enabled,
  });
}

export function useUpdateChatMemory(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ memoryId, content }: { memoryId: string; content: string }) =>
      chatCommandApi.memoryUpdate<ChatMemoryChunk>(chatId, memoryId, { content }),
    onSuccess: () => {
      if (chatId) qc.invalidateQueries({ queryKey: chatKeys.memories(chatId) });
    },
  });
}

export function useSoftDeleteChatMemory(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (memoryId: string) => chatCommandApi.memorySoftDelete(chatId, memoryId),
    onSuccess: () => {
      if (chatId) qc.invalidateQueries({ queryKey: chatKeys.memories(chatId) });
    },
  });
}

export function useRestoreChatMemory(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (memoryId: string) => chatCommandApi.memoryRestore<ChatMemoryChunk>(chatId, memoryId),
    onSuccess: () => {
      if (chatId) qc.invalidateQueries({ queryKey: chatKeys.memories(chatId) });
    },
  });
}

export function usePinChatMemory(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ memoryId, pinned }: { memoryId: string; pinned: boolean }) =>
      chatCommandApi.memoryPin(chatId, memoryId, pinned),
    onSuccess: () => {
      if (chatId) qc.invalidateQueries({ queryKey: chatKeys.memories(chatId) });
    },
  });
}

export function useCorrectChatMemory(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ memoryId, replacementContent }: { memoryId: string; replacementContent?: string }) =>
      chatCommandApi.memoryCorrect<ChatMemoryChunk>(chatId, memoryId, { replacementContent }),
    onSuccess: () => {
      if (chatId) qc.invalidateQueries({ queryKey: chatKeys.memories(chatId) });
    },
  });
}

export function useClearChatMemories(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => chatCommandApi.memoriesClear(chatId),
    onSuccess: () => {
      if (chatId) qc.invalidateQueries({ queryKey: chatKeys.memories(chatId) });
    },
  });
}

export function useRepairChatMemories(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<RepairChatMemoriesResult> => {
      if (!chatId) throw new Error("No chat selected.");
      const refresh = await chatCommandApi.memoriesRefresh(chatId);
      const migrate = await chatCommandApi.memoriesMigrate(chatId);
      const rebuild = await chatCommandApi.memoryIndexesRebuild(chatId);
      return { refresh, migrate, rebuild };
    },
    onSuccess: () => {
      if (chatId) qc.invalidateQueries({ queryKey: chatKeys.memories(chatId) });
    },
  });
}

export function useExportChatMemories(chatId: string | null) {
  return useMutation({
    mutationFn: async () => {
      if (!chatId) throw new Error("No chat selected.");
      const envelope = await chatCommandApi.memoriesExport<ExportEnvelope<ChatMemoryRecallExportPayload>>(chatId);
      await downloadTextFile(
        JSON.stringify(envelope, null, 2),
        "memory-recall.marinara.json",
        "application/json;charset=utf-8",
      );
      return envelope;
    },
  });
}

export function useImportChatMemories(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: File | { file: File; replace?: boolean }): Promise<ChatMemoryRecallImportResult> => {
      if (!chatId) throw new Error("No chat selected.");
      const file = input instanceof File ? input : input.file;
      const replace = input instanceof File ? undefined : input.replace;

      if (file.size > MAX_MEMORY_IMPORT_BYTES) {
        throw new Error("Memory export file is too large (maximum 25 MB).");
      }

      const rawText = await file.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        throw new Error("Memory import file is not valid JSON.");
      }

      if (
        !isRecord(parsed) ||
        parsed.type !== "marinara_memory_recall" ||
        parsed.version !== 1 ||
        !isRecord(parsed.data) ||
        !Array.isArray(parsed.data.chunks)
      ) {
        throw new Error("Selected file is not a valid Memory Recall export.");
      }

      return chatCommandApi.memoriesImport<ChatMemoryRecallImportResult>(chatId, parsed, replace);
    },
    onSuccess: () => {
      if (chatId) qc.invalidateQueries({ queryKey: chatKeys.memories(chatId) });
    },
  });
}

export function useChatNotes(chatId: string | null) {
  return useQuery({
    queryKey: chatKeys.notes(chatId ?? ""),
    queryFn: () => chatCommandApi.notesList<ConversationNote[]>(chatId),
    enabled: !!chatId,
  });
}

export function useDeleteChatNote(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (noteId: string) => chatCommandApi.noteDelete(chatId, noteId),
    onSuccess: () => {
      if (chatId) qc.invalidateQueries({ queryKey: chatKeys.notes(chatId) });
    },
  });
}

export function useClearChatNotes(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => chatCommandApi.notesClear(chatId),
    onSuccess: () => {
      if (chatId) qc.invalidateQueries({ queryKey: chatKeys.notes(chatId) });
    },
  });
}

export function useChatGroup(groupId: string | null) {
  return useQuery({
    queryKey: chatKeys.group(groupId ?? ""),
    queryFn: () => storageApi.list<Chat>("chats", { filters: { groupId } }),
    enabled: !!groupId,
  });
}

export function useUpdateChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (variables: UpdateChatVariables) => {
      const { id, ...rawPatch } = variables;
      const currentChat = preOptimisticChatByVars.has(variables)
        ? preOptimisticChatByVars.get(variables)
        : findCachedChatRecord(qc, id);
      preOptimisticChatByVars.delete(variables);

      const completedPatch = await completeCharacterTitleUpdate(rawPatch, currentChat, async (characterId) => {
        const row = await storageApi.get<{ name?: unknown; data?: { name?: unknown } }>("characters", characterId);
        if (!row) return null;
        if (isRecord(row.data) && typeof row.data.name === "string" && row.data.name.trim()) {
          return row.data.name.trim();
        }
        return typeof row.name === "string" && row.name.trim() ? row.name.trim() : null;
      });

      return storageApi.update<Chat>("chats", id, completedPatch);
    },
    onMutate: (variables) => {
      const { id, ...patch } = variables;
      preOptimisticChatByVars.set(variables, findCachedChatRecord(qc, id));
      cancelChatCacheQueries(qc, id);

      const previousDetail = qc.getQueryData<Chat>(chatKeys.detail(id));
      const previousLists = qc.getQueriesData<Chat[]>({ queryKey: chatKeys.list() });
      const previousGroups = qc.getQueriesData<Chat[]>({ queryKey: [...chatKeys.all, "group"] });
      const previousActiveChat = useChatStore.getState().activeChat;

      setChatCacheRecord(qc, id, (chat) => applyChatFieldPatch(chat, patch));

      return { previousDetail, previousLists, previousGroups, previousActiveChat };
    },
    onError: (_error, variables, context) => {
      preOptimisticChatByVars.delete(variables);
      const { id } = variables;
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
    onSuccess: (updated, variables) => {
      const { id, ...patch } = variables;
      if (updated) {
        qc.setQueryData(chatKeys.detail(id), updated);
        setChatCacheRecord(qc, id, (current) => ({ ...current, ...(updated as unknown as typeof current) }));
        if (updated.groupId) {
          qc.invalidateQueries({ queryKey: chatKeys.group(updated.groupId) });
        }
      }
      if (Object.keys(patch).some((key) => LOREBOOK_CHAT_FIELDS.has(key))) {
        qc.invalidateQueries({ queryKey: lorebookKeys.active(id) });
      }
    },
  });
}

export function useUpdateChatSummaries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      id: string;
      daySummaries?: Record<string, DaySummaryEntry>;
      weekSummaries?: Record<string, WeekSummaryEntry>;
    }) => {
      const { summariesPatchSchema } = await import("../../../../engine/contracts/schemas/chat.schema");
      const { id, ...rest } = input;
      const patch = summariesPatchSchema.parse(rest);
      return storageApi.patchChatSummaries<Chat>(id, patch);
    },
    onSuccess: (updated, { id }) => {
      if (updated) {
        qc.setQueryData(chatKeys.detail(id), updated);
      }
      qc.invalidateQueries({ queryKey: chatKeys.detail(id) });
    },
  });
}

export function useBackfillConversationSummaries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      chatId: string;
      maxMissingDays?: number;
      connectionId?: string | null;
      timeZone?: string | null;
      signal?: AbortSignal;
    }) => {
      const { backfillConversationSummaries } =
        await import("../../../../engine/modes/chat/core/summaries/auto-summary.service");
      return backfillConversationSummaries({ storage: storageApi, llm: llmApi }, input);
    },
    onSuccess: (_result, { chatId }) => {
      qc.invalidateQueries({ queryKey: chatKeys.detail(chatId) });
    },
  });
}

export function useGenerateSummary() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: GenerateSummaryInput): Promise<GenerateSummaryResult> => {
      const chat = await storageApi.get<Chat>("chats", input.chatId);
      if (!chat) throw new ApiError("Chat not found", 404);

      const allMessages = await storageApi.listChatMessages<Message>(input.chatId);
      const metadata = parseChatMetadata(chat.metadata);
      const defaultLimit =
        typeof metadata.summaryContextSize === "number" && Number.isFinite(metadata.summaryContextSize)
          ? metadata.summaryContextSize
          : 50;

      const selection = selectChatSummarySourceMessages(allMessages, {
        limit: input.contextSize ?? defaultLimit,
        sourceMode: input.sourceMode,
        rangeStartIndex: input.rangeStartIndex,
        rangeEndIndex: input.rangeEndIndex,
      });

      if (selection.messages.length === 0) {
        throw new Error("No messages available to summarize.");
      }

      const characterIds = Array.from(
        new Set([
          ...normalizeChatCharacterIds(chat.characterIds),
          ...selection.messages
            .map((message) => (typeof message.characterId === "string" ? message.characterId.trim() : ""))
            .filter(Boolean),
        ]),
      );

      const characterNameEntries = await Promise.all(
        characterIds.map(async (id) => {
          const character = await storageApi.get<Character>("characters", id).catch(() => null);
          const name = character ? parseCharacterDisplayData(character).name : "";
          return [id, name] as const;
        }),
      );
      const characterNames = new Map<string, string>(characterNameEntries.filter(([, name]) => Boolean(name)));

      let userName = "User";
      if (chat.personaId) {
        const persona = await storageApi.get<{ name?: unknown }>("personas", chat.personaId).catch(() => null);
        if (typeof persona?.name === "string" && persona.name.trim()) {
          userName = persona.name.trim();
        }
      }

      const transcript = selection.messages
        .map((message) => {
          const speaker =
            message.role === "user"
              ? userName
              : message.role === "narrator"
                ? "Narrator"
                : message.role === "system"
                  ? "System"
                  : ((message.characterId ? characterNames.get(message.characterId) : undefined) ?? "Assistant");
          return `${speaker}: ${message.content.trim()}`;
        })
        .join("\n\n");

      const [{ resolveChatSummaryRunConnectionId }, { getDefaultAgentPrompt }] = await Promise.all([
        import("../../../../engine/modes/chat/core/summaries/summary-connection"),
        import("../../../../engine/contracts/constants/agent-prompts"),
      ]);

      const templates = Array.isArray(metadata.summaryPromptTemplates) ? metadata.summaryPromptTemplates : [];
      const templateId =
        typeof input.promptTemplateId === "string" && input.promptTemplateId.trim()
          ? input.promptTemplateId.trim()
          : typeof metadata.activeSummaryPromptTemplateId === "string" && metadata.activeSummaryPromptTemplateId.trim()
            ? metadata.activeSummaryPromptTemplateId.trim()
            : null;
      const matchedTemplate = templateId
        ? templates.find(
            (item): item is { id: string; prompt: string } =>
              isRecord(item) &&
              item.id === templateId &&
              typeof item.prompt === "string" &&
              item.prompt.trim().length > 0,
          )
        : undefined;
      const systemPrompt = matchedTemplate?.prompt.trim() || getDefaultAgentPrompt("chat-summary");

      const connectionId = await resolveChatSummaryRunConnectionId(storageApi, chat);
      const existingSummary = typeof metadata.summary === "string" ? metadata.summary.trim() : "";
      const userPrompt = existingSummary
        ? `Existing summary:\n${existingSummary}\n\nMessages to summarize:\n${transcript}`
        : `Messages to summarize:\n${transcript}`;

      const completion = await llmApi.complete({
        connectionId,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        parameters: {
          temperature: 0.2,
          maxTokens: 700,
        },
      });

      const summaryContent = extractSummaryText(completion);
      if (!summaryContent) {
        throw new Error("Summary model returned an empty response.");
      }

      const messageIds = selection.messages.map((message) => message.id);
      const appended = appendChatSummaryEntryToMetadata(metadata, {
        content: summaryContent,
        origin: "manual",
        sourceMode: selection.sourceMode,
        messageCount: selection.messages.length,
        ...(selection.rangeStartIndex !== undefined ? { rangeStartIndex: selection.rangeStartIndex } : {}),
        ...(selection.rangeEndIndex !== undefined ? { rangeEndIndex: selection.rangeEndIndex } : {}),
        messageIds,
        promptTemplateId: templateId,
      });

      await storageApi.patchChatMetadata(input.chatId, {
        summary: appended.summary,
        summaryEntries: appended.entries,
      });

      return {
        summary: appended.summary ?? appended.entry.content,
        entry: appended.entry,
        entries: appended.entries,
        messageIds,
      };
    },
    onSuccess: (_result, { chatId }) => {
      qc.invalidateQueries({ queryKey: chatKeys.detail(chatId) });
    },
  });
}

export function useCreateMessage(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: CreateMessageVariables) => {
      if (!chatId) throw new Error("No chat selected.");
      const { createMessageSchema } = await import("../../../../engine/contracts/schemas/chat.schema");
      const parsed = createMessageSchema.parse({ ...data, chatId });
      return storageApi.createChatMessage<Message>(chatId, parsed);
    },
    onMutate: async (data) => {
      if (!chatId) return {};
      await qc.cancelQueries({ queryKey: chatKeys.messages(chatId), exact: true });

      const previousMessages = qc.getQueryData<InfiniteData<Message[]>>(chatKeys.messages(chatId));
      const previousCount = qc.getQueryData<{ count: number }>(chatKeys.messageCount(chatId));
      const optimisticId = `optimistic-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const optimisticMessage: Message = {
        id: optimisticId,
        chatId,
        role: data.role as Message["role"],
        characterId: data.characterId ?? null,
        content: data.content,
        activeSwipeIndex: data.activeSwipeIndex ?? 0,
        extra: {
          displayText: null,
          isGenerated: data.role !== "user",
          tokenCount: null,
          generationInfo: null,
          ...(data.extra ?? {}),
        },
        createdAt: new Date().toISOString(),
      };

      if (previousMessages) {
        const pages = previousMessages.pages.length
          ? [[...previousMessages.pages[0]!, optimisticMessage], ...previousMessages.pages.slice(1)]
          : [[optimisticMessage]];
        qc.setQueryData<InfiniteData<Message[]>>(chatKeys.messages(chatId), {
          ...previousMessages,
          pages,
        });
      }

      if (previousCount !== undefined) {
        qc.setQueryData<{ count: number }>(chatKeys.messageCount(chatId), {
          count: previousCount.count + 1,
        });
      }

      return { previousMessages, previousCount, optimisticId };
    },
    onSuccess: (created, _data, context) => {
      if (!chatId) return;
      if (created) {
        const normalized = preserveRecentMessageContentEdit(chatId, sanitizeTimelineMessage(created));
        qc.setQueryData<InfiniteData<Message[]> | undefined>(chatKeys.messages(chatId), (current) => {
          if (!current) return current;
          let replaced = false;
          const pages = current.pages.map((page) =>
            page.map((row) => {
              if (context?.optimisticId && row.id === context.optimisticId) {
                replaced = true;
                return normalized;
              }
              return row;
            }),
          );
          if (replaced) return { ...current, pages };
          if (pages.some((page) => page.some((row) => row.id === normalized.id))) {
            return { ...current, pages };
          }
          const nextPages = pages.length ? [[...pages[0]!, normalized], ...pages.slice(1)] : [[normalized]];
          return { ...current, pages: nextPages };
        });
      } else {
        qc.invalidateQueries({ queryKey: chatKeys.messages(chatId) });
      }
      qc.invalidateQueries({ queryKey: chatKeys.messageCount(chatId) });
      qc.invalidateQueries({ queryKey: chatKeys.list() });
      qc.invalidateQueries({ queryKey: lorebookKeys.active(chatId) });
    },
    onError: (_error, _data, context) => {
      if (!chatId) return;
      if (context?.previousMessages !== undefined) {
        qc.setQueryData(chatKeys.messages(chatId), context.previousMessages);
      }
      if (context?.previousCount !== undefined) {
        qc.setQueryData(chatKeys.messageCount(chatId), context.previousCount);
      }
    },
  });
}

function useDeleteMessageIds(chatId: string | null) {
  const qc = useQueryClient();

  const mutateDelete = async (rawIds: readonly string[]) => {
    if (!chatId) throw new Error("No chat selected.");
    const ids = dedupeIds(rawIds);
    if (ids.length === 0) throw new Error("Choose at least one message to delete.");
    const result = await chatCommandApi.bulkDeleteMessages(chatId, ids);
    if ((result?.deleted ?? 0) < ids.length) {
      throw new Error("Could not delete all selected messages.");
    }
    return result;
  };

  const onMutateIds = async (rawIds: readonly string[]) => {
    if (!chatId) return { ids: [] as string[] };
    const ids = dedupeIds(rawIds);
    if (ids.length === 0) return { ids };

    markMessagesDeleting(chatId, ids);
    await qc.cancelQueries({ queryKey: chatKeys.messages(chatId), exact: true });

    const previousMessages = qc.getQueryData<InfiniteData<Message[]>>(chatKeys.messages(chatId));
    const previousCount = qc.getQueryData<{ count: number }>(chatKeys.messageCount(chatId));

    const idSet = new Set(ids);
    let removedCount = 0;
    if (previousMessages) {
      const pages = previousMessages.pages.map((page) => {
        const kept = page.filter((message) => {
          const remove = idSet.has(message.id);
          if (remove) removedCount += 1;
          return !remove;
        });
        return kept.length === page.length ? page : kept;
      });
      qc.setQueryData<InfiniteData<Message[]>>(chatKeys.messages(chatId), {
        ...previousMessages,
        pages,
      });
    }

    if (previousCount !== undefined) {
      const decrement = removedCount > 0 ? removedCount : ids.length;
      qc.setQueryData<{ count: number }>(chatKeys.messageCount(chatId), {
        count: Math.max(0, previousCount.count - decrement),
      });
    }

    return { previousMessages, previousCount, ids };
  };

  const onSuccessIds = (rawIds: readonly string[]) => {
    if (!chatId) return;
    const ids = dedupeIds(rawIds);
    for (const id of ids) {
      forgetRecentMessageContentEdit(chatId, id);
    }
    finishMessagesDeleting(chatId, ids);
  };

  const onErrorIds = (
    rawIds: readonly string[],
    context:
      | {
          previousMessages?: InfiniteData<Message[]>;
          previousCount?: { count: number };
          ids: string[];
        }
      | undefined,
  ) => {
    if (!chatId) return;
    const ids = context?.ids?.length ? context.ids : dedupeIds(rawIds);
    finishMessagesDeleting(chatId, ids);

    if (context?.previousMessages !== undefined) {
      qc.setQueryData<InfiniteData<Message[]>>(chatKeys.messages(chatId), {
        ...context.previousMessages,
        pages: context.previousMessages.pages.map((page) => withoutPendingMessageDeletes(chatId, page)),
      });
    }
    if (context?.previousCount !== undefined) {
      qc.setQueryData(chatKeys.messageCount(chatId), context.previousCount);
    }
  };

  const onSettledIds = () => {
    if (!chatId) return;
    scheduleMessageDeleteRefresh(qc, chatId);
  };

  return { mutateDelete, onMutateIds, onSuccessIds, onErrorIds, onSettledIds };
}

export function useDeleteMessage(chatId: string | null) {
  const { mutateDelete, onMutateIds, onSuccessIds, onErrorIds, onSettledIds } = useDeleteMessageIds(chatId);
  return useMutation({
    mutationFn: (messageId: string) => mutateDelete([messageId]),
    onMutate: (messageId) => onMutateIds([messageId]),
    onSuccess: (_result, messageId) => onSuccessIds([messageId]),
    onError: (_error, messageId, context) => onErrorIds([messageId], context),
    onSettled: () => onSettledIds(),
  });
}

export function useDeleteMessages(chatId: string | null) {
  const { mutateDelete, onMutateIds, onSuccessIds, onErrorIds, onSettledIds } = useDeleteMessageIds(chatId);
  return useMutation({
    mutationFn: (messageIds: string[]) => mutateDelete(messageIds),
    onMutate: (messageIds) => onMutateIds(messageIds),
    onSuccess: (_result, messageIds) => onSuccessIds(messageIds),
    onError: (_error, messageIds, context) => onErrorIds(messageIds, context),
    onSettled: () => onSettledIds(),
  });
}

export function useUpdateMessage(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ messageId, content }: { messageId: string; content: string }) =>
      storageApi.updateChatMessage<Message>(messageId, { content }),
    onMutate: ({ messageId, content }) => {
      if (!chatId) return {};
      void qc.cancelQueries({ queryKey: chatKeys.messages(chatId), exact: true }).catch(() => undefined);

      const previousMessages = qc.getQueryData<InfiniteData<Message[]>>(chatKeys.messages(chatId));
      const existing = findCachedMessage(qc, chatId, messageId);
      rememberRecentMessageContentEdit(chatId, messageId, content, existing?.activeSwipeIndex ?? null);

      qc.setQueryData<InfiniteData<Message[]> | undefined>(chatKeys.messages(chatId), (current) =>
        mapCachedMessages(current, (message) => (message.id === messageId ? { ...message, content } : message)),
      );

      return { previousMessages };
    },
    onSuccess: (updated, { messageId }) => {
      if (!chatId || !updated) return;
      const normalized = preserveRecentMessageContentEdit(chatId, sanitizeTimelineMessage(updated));
      qc.setQueryData<InfiniteData<Message[]> | undefined>(chatKeys.messages(chatId), (current) =>
        mapCachedMessages(current, (message) => (message.id === messageId ? normalized : message)),
      );
    },
    onError: (_error, { messageId }, context) => {
      if (!chatId) return;
      forgetRecentMessageContentEdit(chatId, messageId);
      if (context?.previousMessages !== undefined) {
        qc.setQueryData(chatKeys.messages(chatId), context.previousMessages);
      }
    },
    onSettled: () => {
      if (!chatId) return;
      const state = useChatStore.getState();
      if (!(state.isStreaming && state.streamingChatId === chatId)) {
        qc.invalidateQueries({ queryKey: lorebookKeys.active(chatId) });
      }
    },
  });
}

export function useUpdateMessageExtra(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    meta: { handlesOwnErrors: true },
    mutationFn: ({ messageId, extra }: { messageId: string; extra: Record<string, unknown> }) =>
      storageApi.patchChatMessageExtra<Message>(messageId, extra),
    onMutate: async ({ messageId, extra }) => {
      if (!chatId) return {};
      await qc.cancelQueries({ queryKey: chatKeys.messages(chatId), exact: true });
      const previousMessages = qc.getQueryData<InfiniteData<Message[]>>(chatKeys.messages(chatId));

      qc.setQueryData<InfiniteData<Message[]> | undefined>(chatKeys.messages(chatId), (current) =>
        mapCachedMessages(current, (message) => {
          if (message.id !== messageId) return message;
          return {
            ...message,
            extra: {
              ...parseExtraRecord(message.extra),
              ...extra,
            } as Message["extra"],
          };
        }),
      );

      return { previousMessages };
    },
    onError: (_error, _variables, context) => {
      if (chatId && context?.previousMessages !== undefined) {
        qc.setQueryData(chatKeys.messages(chatId), context.previousMessages);
      }
      toast.error("Couldn't update message details. Try again.");
    },
    onSettled: async () => {
      if (!chatId) return;
      await Promise.all([
        qc.invalidateQueries({ queryKey: chatKeys.messages(chatId) }),
        qc.invalidateQueries({ queryKey: lorebookKeys.active(chatId) }),
      ]);
    },
  });
}

export function useBulkSetMessagesHiddenFromAI(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ messageIds, hidden }: { messageIds: string[]; hidden: boolean }) => {
      if (!chatId) throw new Error("No chat selected.");
      const uniqueIds = dedupeIds(messageIds);
      const patch = { hiddenFromAI: hidden, hiddenFromAi: hidden };
      const updated: Message[] = [];
      for (const messageId of uniqueIds) {
        const cached = findCachedMessage(qc, chatId, messageId);
        if (cached && cached.chatId !== chatId) continue;
        if (!cached && typeof storageApi.getChatMessage === "function") {
          const record = await storageApi.getChatMessage<{ chatId?: unknown }>(messageId, { fields: ["chatId"] });
          if (!record || record.chatId !== chatId) continue;
        }
        updated.push(await storageApi.patchChatMessageExtra<Message>(messageId, patch));
      }
      return updated;
    },
    onMutate: async ({ messageIds, hidden }) => {
      if (!chatId) return {};
      await qc.cancelQueries({ queryKey: chatKeys.messages(chatId), exact: true });
      const previousMessages = qc.getQueryData<InfiniteData<Message[]>>(chatKeys.messages(chatId));
      const idSet = new Set(dedupeIds(messageIds));
      const patch = { hiddenFromAI: hidden, hiddenFromAi: hidden };

      qc.setQueryData<InfiniteData<Message[]> | undefined>(chatKeys.messages(chatId), (current) =>
        mapCachedMessages(current, (message) => {
          if (!idSet.has(message.id) || message.chatId !== chatId) return message;
          return {
            ...message,
            extra: {
              ...parseExtraRecord(message.extra),
              ...patch,
            } as unknown as Message["extra"],
          };
        }),
      );

      return { previousMessages };
    },
    onError: (_error, _variables, context) => {
      if (chatId && context?.previousMessages !== undefined) {
        qc.setQueryData(chatKeys.messages(chatId), context.previousMessages);
      }
    },
    onSettled: () => {
      if (!chatId) return;
      qc.invalidateQueries({ queryKey: chatKeys.messages(chatId) });
      qc.invalidateQueries({ queryKey: lorebookKeys.active(chatId) });
    },
  });
}

export function useBranchChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ chatId, upToMessageId }: { chatId: string; upToMessageId?: string | null }) =>
      chatCommandApi.branch<Chat>(chatId, upToMessageId),
    onSuccess: (newChat, { chatId }) => {
      if (newChat) {
        syncBranchedChatCacheRecord(qc, chatId, newChat as unknown as ChatCacheRecord);
      }
      qc.invalidateQueries({ queryKey: chatKeys.list() });
      qc.invalidateQueries({ queryKey: chatKeys.detail(chatId) });
      if (newChat?.groupId) {
        qc.invalidateQueries({ queryKey: chatKeys.group(newChat.groupId) });
      }
    },
  });
}

export function useSetActiveSwipe(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ messageId, index }: { messageId: string; index: number }) =>
      chatCommandApi.setActiveSwipe<Message>(chatId, messageId, index),
    onMutate: ({ messageId, index }) => {
      if (!chatId) return {};
      void qc.cancelQueries({ queryKey: chatKeys.messages(chatId), exact: true }).catch(() => undefined);

      const previousMessage = findCachedMessage(qc, chatId, messageId);
      qc.setQueryData<InfiniteData<Message[]> | undefined>(chatKeys.messages(chatId), (current) =>
        mapCachedMessages(current, (message) => {
          if (message.id !== messageId) return message;
          const nextExtra: Record<string, unknown> = { ...parseExtraRecord(message.extra) };
          for (const key of SWIPE_SCOPED_EXTRA_KEYS) {
            if (key in nextExtra) delete nextExtra[key];
          }
          const previews = (message as Message & { swipePreviews?: unknown }).swipePreviews;
          const preview = Array.isArray(previews) ? previews[index] : undefined;
          let nextContent = message.content;
          let nextCharacterId = message.characterId;
          if (isRecord(preview)) {
            if (typeof preview.content === "string") nextContent = preview.content;
            if ("characterId" in preview) {
              nextCharacterId = typeof preview.characterId === "string" ? preview.characterId : null;
            }
            if (isRecord(preview.extra)) {
              Object.assign(nextExtra, preview.extra);
            }
          }
          return {
            ...message,
            content: nextContent,
            characterId: nextCharacterId,
            activeSwipeIndex: index,
            extra: nextExtra as Message["extra"],
          };
        }),
      );

      return { previousMessage };
    },
    onSuccess: (updated, { messageId, index }) => {
      if (!chatId || !updated) return;
      const current = findCachedMessage(qc, chatId, messageId);
      if (current && current.activeSwipeIndex !== index) return;

      const normalized = sanitizeTimelineMessage(updated);
      qc.setQueryData<InfiniteData<Message[]> | undefined>(chatKeys.messages(chatId), (data) =>
        mapCachedMessages(data, (message) => (message.id === messageId ? normalized : message)),
      );
      qc.invalidateQueries({ queryKey: lorebookKeys.active(chatId) });
    },
    onError: (_error, { messageId, index }, context) => {
      if (!chatId || !context?.previousMessage) return;
      const current = findCachedMessage(qc, chatId, messageId);
      if (current && current.activeSwipeIndex !== index) return;

      const previousMessage = context.previousMessage;
      qc.setQueryData<InfiniteData<Message[]> | undefined>(chatKeys.messages(chatId), (data) =>
        mapCachedMessages(data, (message) => (message.id === messageId ? previousMessage : message)),
      );
    },
  });
}

export function useDeleteSwipe(chatId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ messageId, index }: { messageId: string; index: number }) =>
      chatCommandApi.deleteSwipe<Message>(chatId, messageId, index),
    onSuccess: () => {
      if (!chatId) return;
      qc.invalidateQueries({ queryKey: chatKeys.messages(chatId) });
      qc.invalidateQueries({ queryKey: lorebookKeys.active(chatId) });
    },
  });
}

export function useConnectChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ chatId, targetChatId }: { chatId: string; targetChatId: string }) =>
      chatCommandApi.connect(chatId, targetChatId),
    onSuccess: (_data, { chatId, targetChatId }) => {
      qc.invalidateQueries({ queryKey: chatKeys.detail(chatId) });
      qc.invalidateQueries({ queryKey: chatKeys.detail(targetChatId) });
      qc.invalidateQueries({ queryKey: chatKeys.list() });
    },
  });
}

export function useDisconnectChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (chatId: string) => chatCommandApi.disconnect(chatId),
    onSuccess: (_data, chatId) => {
      qc.invalidateQueries({ queryKey: chatKeys.detail(chatId) });
      qc.invalidateQueries({ queryKey: chatKeys.list() });
    },
  });
}
