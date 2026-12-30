import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { toast } from "sonner";
import type { LlmMessage } from "../../../../../engine/capabilities/llm";
import type {
  GenerationContextAttribution,
  GenerationPromptSnapshotInfo,
  Message,
} from "../../../../../engine/contracts/types/chat";
import type { ChatMLMessage } from "../../../../../engine/contracts/types/prompt";
import type { ContextFitDecision } from "../../../../../engine/generation/context-window";
import { buildPromptBudgetEstimate } from "../../../../../engine/generation/prompt-budget";
import { reconstructPromptSnapshotPreview } from "../../../../../engine/shared/prompt-snapshot-preview";
import { buildGuidedGenerationInstructionMessage } from "../../../../../engine/shared/text/generation-guide";
import { isRecord } from "../../../../../engine/shared/value-readers";
import { showConfirmDialog } from "../../../../../shared/lib/app-dialogs";
import { formatTextQuotes } from "../../../../../shared/lib/dialogue-quotes";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { useAgentStore } from "../../../../../shared/stores/agent.store";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import {
  chatKeys,
  useBranchChat,
  useDeleteMessage,
  useDeleteMessages,
  useDeleteSwipe,
  useSetActiveSwipe,
  useUpdateMessage,
  useUpdateMessageExtra,
} from "../../../../catalog/chats/index";
import { useGenerate, useRunnerReattach } from "../../../../runtime/generation/index";
import { TRACKER_AGENT_TYPE_IDS, useTrackerStateStore, worldStateApi } from "../../../../runtime/world-state/index";
import { dispatchGenerationGuideUsed } from "../lib/generation-guide-events";
import { resolvePromptSnapshotFromExtra } from "../lib/prompt-snapshot";
import type { SaveMomentSource } from "../lib/save-moment";
import type {
  MessageSelectionToggle,
  MessageWithSwipes,
  PeekPromptData,
  PeekPromptOptions,
  RegenerateOptions,
} from "../types";
import { usePeekPrompt } from "./use-peek-prompt";

type SnapshotContextKind = NonNullable<ChatMLMessage["contextKind"]>;

const ALLOWED_SNAPSHOT_CONTEXT_KINDS: ReadonlySet<SnapshotContextKind> = new Set<SnapshotContextKind>([
  "prompt",
  "history",
  "injection",
  "summary",
  "canonical_memory",
  "story_projection",
  "continuity_director",
  "campaign",
  "memory",
  "memory_recall",
  "lorebook",
  "character",
  "agent",
  "directive",
  "optional",
]);

const CACHED_PROMPT_AGENT_NOTE =
  "This is the cached text prompt saved after provider preparation for the active assistant swipe.";
const MESSAGE_LIVE_PREVIEW_FALLBACK_NOTE =
  "No saved prompt snapshot was available for this message, so this is a live best-effort preview assembled without sending.";

const EMPTY_AGENT_SET = new Set<string>();
const WORLD_STATE_IDLE_TIMEOUT_MS = 350;
const WORLD_STATE_FALLBACK_DELAY_MS = 48;

type WindowWithIdleCallback = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

type PeekPromptMessage = PeekPromptData["messages"][number];

function normalizeSnapshotMessage(raw: unknown): PeekPromptMessage | null {
  if (!isRecord(raw)) return null;
  const role = typeof raw.role === "string" ? raw.role.trim() : "";
  const content = typeof raw.content === "string" ? raw.content : "";
  if (!role || !content) return null;

  const rawContextKind = typeof raw.contextKind === "string" ? raw.contextKind.trim() : "";
  const contextKind = ALLOWED_SNAPSHOT_CONTEXT_KINDS.has(rawContextKind as SnapshotContextKind)
    ? (rawContextKind as SnapshotContextKind)
    : undefined;

  const displayName =
    (typeof raw.displayName === "string" && raw.displayName.trim()) ||
    (typeof raw.name === "string" && raw.name.trim()) ||
    undefined;

  const images = Array.isArray(raw.images)
    ? raw.images.filter((image): image is string => typeof image === "string" && image.trim().length > 0)
    : [];

  return {
    role,
    content,
    ...(contextKind ? { contextKind } : {}),
    ...(displayName ? { displayName } : {}),
    ...(images.length > 0 ? { images } : {}),
  };
}

function normalizeSnapshotMessages(rawList: unknown): PeekPromptMessage[] {
  if (!Array.isArray(rawList)) return [];
  const normalized: PeekPromptMessage[] = [];
  for (const item of rawList) {
    const entry = normalizeSnapshotMessage(item);
    if (entry) normalized.push(entry);
  }
  return normalized;
}

function readNonNegativeFiniteNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function parseContextFitDecision(raw: unknown): ContextFitDecision | null {
  if (!isRecord(raw)) return null;

  const removedMessages: ContextFitDecision["removedMessages"] = [];
  if (Array.isArray(raw.removedMessages)) {
    for (const item of raw.removedMessages) {
      if (!isRecord(item)) continue;
      const contextKind = typeof item.contextKind === "string" ? item.contextKind.trim() : "";
      if (!contextKind) continue;
      const displayName =
        typeof item.displayName === "string" && item.displayName.trim() ? item.displayName : undefined;
      removedMessages.push({
        contextKind,
        ...(displayName ? { displayName } : {}),
        estimatedTokens: readNonNegativeFiniteNumber(item.estimatedTokens),
      });
    }
  }

  const truncatedMessages: ContextFitDecision["truncatedMessages"] = [];
  if (Array.isArray(raw.truncatedMessages)) {
    for (const item of raw.truncatedMessages) {
      if (!isRecord(item)) continue;
      const contextKind = typeof item.contextKind === "string" ? item.contextKind.trim() : "";
      if (!contextKind) continue;
      truncatedMessages.push({
        contextKind,
        removedEstimatedTokens: readNonNegativeFiniteNumber(item.removedEstimatedTokens),
      });
    }
  }

  const originalEstimatedTokens = readNonNegativeFiniteNumber(raw.originalEstimatedTokens);
  const fittedEstimatedTokens = readNonNegativeFiniteNumber(raw.fittedEstimatedTokens);
  const inputBudgetTokens = readNonNegativeFiniteNumber(raw.inputBudgetTokens);
  const softLimitTokens =
    typeof raw.softLimitTokens === "number" && Number.isFinite(raw.softLimitTokens) && raw.softLimitTokens > 0
      ? raw.softLimitTokens
      : undefined;
  const softLimitFallbackUsed = typeof raw.softLimitFallbackUsed === "boolean" ? raw.softLimitFallbackUsed : undefined;

  if (
    removedMessages.length === 0 &&
    truncatedMessages.length === 0 &&
    originalEstimatedTokens === 0 &&
    fittedEstimatedTokens === 0 &&
    inputBudgetTokens === 0 &&
    softLimitTokens === undefined &&
    softLimitFallbackUsed === undefined
  ) {
    return null;
  }

  return {
    removedMessages,
    truncatedMessages,
    originalEstimatedTokens,
    fittedEstimatedTokens,
    inputBudgetTokens,
    ...(softLimitTokens !== undefined ? { softLimitTokens } : {}),
    ...(softLimitFallbackUsed !== undefined ? { softLimitFallbackUsed } : {}),
  };
}

function toBudgetRole(role: string): LlmMessage["role"] {
  if (role === "system" || role === "user" || role === "assistant" || role === "tool") {
    return role;
  }
  return "system";
}

function parseContextAttribution(raw: unknown): GenerationContextAttribution | null {
  if (!isRecord(raw) || !Array.isArray(raw.items)) return null;
  return raw as unknown as GenerationContextAttribution;
}

export function promptSnapshotToPeekPromptData(value: unknown): PeekPromptData | null {
  if (!isRecord(value)) return null;

  const messages = normalizeSnapshotMessages(value.messages);
  if (messages.length === 0) return null;

  const reconstructedPreview = reconstructPromptSnapshotPreview(
    value.messages,
    value.previewMessageRefs,
    value.previewMessages,
  );
  const previewMessages = normalizeSnapshotMessages(reconstructedPreview);

  const parameters = isRecord(value.parameters) ? value.parameters : {};
  const contextFitDecision = parseContextFitDecision(value.contextFitDecision);
  const budgetMessages: LlmMessage[] = messages.map((message) => ({
    role: toBudgetRole(message.role),
    content: message.content,
    ...(message.contextKind ? { contextKind: message.contextKind } : {}),
    ...(message.displayName ? { displayName: message.displayName } : {}),
    ...(message.images ? { images: message.images } : {}),
  }));
  const budget = buildPromptBudgetEstimate({
    messages: budgetMessages,
    parameters,
    contextFitDecision,
  });

  const promptPresetId =
    typeof value.promptPresetId === "string" && value.promptPresetId.trim() ? value.promptPresetId.trim() : null;
  const generationInfo = isRecord(value.generationInfo) ? (value.generationInfo as GenerationPromptSnapshotInfo) : null;
  const contextAttribution = parseContextAttribution(value.contextAttribution);

  return {
    messages,
    ...(previewMessages.length > 0 ? { previewMessages } : {}),
    parameters,
    promptPresetId,
    contextAttribution,
    source: "cached",
    exact: true,
    generationInfo,
    agentNote: CACHED_PROMPT_AGENT_NOTE,
    budget,
  };
}

function promptSnapshotForMessage(message: MessageWithSwipes | null | undefined): PeekPromptData | null {
  if (!message) return null;
  const rawSnapshot = resolvePromptSnapshotFromExtra(message.extra, message.activeSwipeIndex);
  return promptSnapshotToPeekPromptData(rawSnapshot);
}

function isChatStreamingInStore(chatId: string): boolean {
  const state = useChatStore.getState();
  return state.abortControllers.has(chatId) || (state.isStreaming && state.streamingChatId === chatId);
}

function readMessageSwipeCount(message: MessageWithSwipes | null | undefined): number {
  if (!message) return 1;
  return Math.max(message.swipeCount ?? 0, message.swipes?.length ?? 0, message.swipePreviews?.length ?? 0, 1);
}

function readUserMessagePersonaId(message: MessageWithSwipes): string | null {
  if (!isRecord(message.extra) || !isRecord(message.extra.personaSnapshot)) return null;
  const personaId = message.extra.personaSnapshot.personaId;
  return typeof personaId === "string" && personaId.trim() ? personaId.trim() : null;
}

interface UseChatTimelineActionsOptions {
  activeChatId: string | null;
  messages: MessageWithSwipes[] | undefined;
  messageIdByOrderIndex: Map<number, string>;
  enabledAgentTypes?: Set<string>;
  refreshWorldStateOnTimelineChange?: boolean;
}

interface RetryAgentOptions {
  allowDuringGeneration?: boolean;
  requestedMusicVolume?: number;
}

export function useChatTimelineActions({
  activeChatId,
  messages,
  messageIdByOrderIndex,
  enabledAgentTypes = EMPTY_AGENT_SET,
  refreshWorldStateOnTimelineChange = false,
}: UseChatTimelineActionsOptions) {
  useRunnerReattach(activeChatId);

  const queryClient = useQueryClient();
  const isStreaming = useChatStore(
    (state) =>
      Boolean(activeChatId) && state.isStreaming && (!state.streamingChatId || state.streamingChatId === activeChatId),
  );
  const regenerateMessageId = useChatStore((state) => {
    if (!activeChatId) return null;
    return (
      state.regenerateMessageIdByChatId.get(activeChatId) ??
      (state.streamingChatId === activeChatId ? state.regenerateMessageId : null)
    );
  });
  const setActiveChatId = useChatStore((state) => state.setActiveChatId);
  const agentProcessing = useAgentStore((state) => state.isProcessing);

  const { generate, retryAgents } = useGenerate();
  const deleteMessage = useDeleteMessage(activeChatId);
  const deleteMessages = useDeleteMessages(activeChatId);
  const deleteSwipe = useDeleteSwipe(activeChatId);
  const updateMessage = useUpdateMessage(activeChatId);
  const updateMessageExtra = useUpdateMessageExtra(activeChatId);
  const setActiveSwipe = useSetActiveSwipe(activeChatId);
  const branchChat = useBranchChat();
  const peekPrompt = usePeekPrompt();

  const [peekPromptData, setPeekPromptData] = useState<PeekPromptData | null>(null);
  const [deleteDialogMessageId, setDeleteDialogMessageId] = useState<string | null>(null);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedMessageIds, setSelectedMessageIds] = useState<Set<string>>(() => new Set());

  const activeChatIdRef = useRef(activeChatId);
  activeChatIdRef.current = activeChatId;

  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const selectionAnchorIndexRef = useRef<number | null>(null);
  const peekPromptActionSeqRef = useRef(0);
  const swipeActionSeqRef = useRef(0);
  const destructiveTimelineActionSeqRef = useRef(0);
  const swipeRequestSeqRef = useRef(new Map<string, number>());
  const pendingSwipeMutationsRef = useRef(new Map<string, Promise<void>>());
  const pendingBranchIdsRef = useRef(new Set<string>());
  const cancelWorldStateRefreshRef = useRef<(() => void) | null>(null);

  const cancelScheduledWorldStateRefresh = useCallback(() => {
    const cancel = cancelWorldStateRefreshRef.current;
    cancelWorldStateRefreshRef.current = null;
    cancel?.();
  }, []);

  // Reset per-chat timeline UI state on chat switch.
  useEffect(() => {
    cancelScheduledWorldStateRefresh();
    peekPromptActionSeqRef.current += 1;
    selectionAnchorIndexRef.current = null;
    setMultiSelectMode(false);
    setSelectedMessageIds(new Set());
    setPeekPromptData(null);
    setDeleteDialogMessageId(null);
  }, [activeChatId, cancelScheduledWorldStateRefresh]);

  useEffect(() => cancelScheduledWorldStateRefresh, [cancelScheduledWorldStateRefresh]);

  const flushTrackerPatches = useCallback(async () => {
    const flushPatch = useTrackerStateStore.getState().flushPatch;
    if (!flushPatch) return;
    try {
      await flushPatch();
    } catch (error) {
      console.warn("[timeline] failed to flush tracker patches before timeline change", error);
    }
  }, []);

  const scheduleWorldStateRefresh = useCallback(
    (chatId: string) => {
      if (!refreshWorldStateOnTimelineChange || activeChatIdRef.current !== chatId) return;
      cancelScheduledWorldStateRefresh();

      let cancelled = false;
      let idleId: number | null = null;
      let timeoutId: number | null = null;
      const win = window as WindowWithIdleCallback;

      const cleanup = () => {
        cancelled = true;
        if (idleId !== null && typeof win.cancelIdleCallback === "function") {
          win.cancelIdleCallback(idleId);
          idleId = null;
        }
        if (timeoutId !== null) {
          window.clearTimeout(timeoutId);
          timeoutId = null;
        }
      };

      cancelWorldStateRefreshRef.current = cleanup;

      const runRefresh = () => {
        if (cancelled || activeChatIdRef.current !== chatId) return;
        if (cancelWorldStateRefreshRef.current === cleanup) {
          cancelWorldStateRefreshRef.current = null;
        }
        const trackerStore = useTrackerStateStore.getState();
        trackerStore.setRefreshingChat(chatId);
        void worldStateApi
          .get(chatId)
          .then((nextState) => {
            if (cancelled || activeChatIdRef.current !== chatId) return;
            useTrackerStateStore.getState().setTrackerState(nextState);
          })
          .catch((error) => {
            console.warn("[timeline] world-state refresh failed", error);
          })
          .finally(() => {
            useTrackerStateStore.getState().clearRefreshingChat(chatId);
          });
      };

      if (typeof win.requestIdleCallback === "function") {
        idleId = win.requestIdleCallback(
          () => {
            idleId = null;
            runRefresh();
          },
          { timeout: WORLD_STATE_IDLE_TIMEOUT_MS },
        );
      } else {
        timeoutId = window.setTimeout(() => {
          timeoutId = null;
          runRefresh();
        }, WORLD_STATE_FALLBACK_DELAY_MS);
      }
    },
    [cancelScheduledWorldStateRefresh, refreshWorldStateOnTimelineChange],
  );

  const deleteDialogMessage = useMemo(
    () => (deleteDialogMessageId ? (messages?.find((message) => message.id === deleteDialogMessageId) ?? null) : null),
    [deleteDialogMessageId, messages],
  );
  const deleteDialogSwipeCount = readMessageSwipeCount(deleteDialogMessage);
  const deleteDialogCanDeleteSwipe = deleteDialogSwipeCount > 1;
  const deleteDialogActiveSwipeIndex = deleteDialogMessage
    ? Math.max(0, Math.min(deleteDialogSwipeCount - 1, deleteDialogMessage.activeSwipeIndex ?? 0))
    : 0;

  const handleDelete = useCallback((messageId: string) => {
    setDeleteDialogMessageId(messageId);
  }, []);

  const closeDeleteDialog = useCallback(() => {
    setDeleteDialogMessageId(null);
  }, []);

  const handleDeleteConfirm = useCallback(() => {
    const targetId = deleteDialogMessageId;
    const chatId = activeChatId;
    if (!targetId || !chatId) return;
    setDeleteDialogMessageId(null);

    void (async () => {
      swipeActionSeqRef.current += 1;
      await flushTrackerPatches();
      destructiveTimelineActionSeqRef.current += 1;
      try {
        await deleteMessage.mutateAsync(targetId);
        if (refreshWorldStateOnTimelineChange) {
          scheduleWorldStateRefresh(chatId);
        }
      } catch (error) {
        toast.error(toUserMessage(error, { fallback: "Couldn't delete the message. Try again." }));
      }
    })();
  }, [
    activeChatId,
    deleteDialogMessageId,
    deleteMessage,
    flushTrackerPatches,
    refreshWorldStateOnTimelineChange,
    scheduleWorldStateRefresh,
  ]);

  const handleDeleteSwipe = useCallback(() => {
    const targetId = deleteDialogMessageId;
    const chatId = activeChatId;
    const swipeIndex = deleteDialogActiveSwipeIndex;
    if (!targetId || !chatId || !deleteDialogCanDeleteSwipe) return;
    setDeleteDialogMessageId(null);

    void (async () => {
      swipeActionSeqRef.current += 1;
      await flushTrackerPatches();
      destructiveTimelineActionSeqRef.current += 1;
      try {
        await deleteSwipe.mutateAsync({ messageId: targetId, index: swipeIndex });
        if (refreshWorldStateOnTimelineChange) {
          scheduleWorldStateRefresh(chatId);
        }
      } catch (error) {
        toast.error(toUserMessage(error, { fallback: "Couldn't delete this swipe. Try again." }));
      }
    })();
  }, [
    activeChatId,
    deleteDialogActiveSwipeIndex,
    deleteDialogCanDeleteSwipe,
    deleteDialogMessageId,
    deleteSwipe,
    flushTrackerPatches,
    refreshWorldStateOnTimelineChange,
    scheduleWorldStateRefresh,
  ]);

  const handleDeleteMore = useCallback(() => {
    const targetId = deleteDialogMessageId;
    const list = messagesRef.current ?? [];
    setDeleteDialogMessageId(null);
    if (!targetId) return;

    const startIndex = list.findIndex((message) => message.id === targetId);
    const nextSelected = new Set<string>();
    if (startIndex >= 0) {
      for (let index = startIndex; index < list.length; index += 1) {
        const message = list[index];
        if (message) nextSelected.add(message.id);
      }
      selectionAnchorIndexRef.current = startIndex;
    } else {
      nextSelected.add(targetId);
      selectionAnchorIndexRef.current = null;
    }
    setSelectedMessageIds(nextSelected);
    setMultiSelectMode(true);
  }, [deleteDialogMessageId]);

  const handleBulkDelete = useCallback(() => {
    const chatId = activeChatId;
    const ids = Array.from(selectedMessageIds);
    if (!chatId || ids.length === 0) return;

    setMultiSelectMode(false);
    setSelectedMessageIds(new Set());
    selectionAnchorIndexRef.current = null;

    void (async () => {
      swipeActionSeqRef.current += 1;
      await flushTrackerPatches();
      destructiveTimelineActionSeqRef.current += 1;
      try {
        await deleteMessages.mutateAsync(ids);
        if (refreshWorldStateOnTimelineChange) {
          scheduleWorldStateRefresh(chatId);
        }
      } catch (error) {
        toast.error(toUserMessage(error, { fallback: "Couldn't delete the selected messages. Try again." }));
      }
    })();
  }, [
    activeChatId,
    deleteMessages,
    flushTrackerPatches,
    refreshWorldStateOnTimelineChange,
    scheduleWorldStateRefresh,
    selectedMessageIds,
  ]);

  const handleToggleSelectMessage = useCallback(
    ({ messageId, orderIndex, checked, shiftKey }: MessageSelectionToggle) => {
      setSelectedMessageIds((previous) => {
        const next = new Set(previous);
        const anchor = selectionAnchorIndexRef.current;

        if (shiftKey && anchor !== null) {
          const start = Math.min(anchor, orderIndex);
          const end = Math.max(anchor, orderIndex);
          const list = messagesRef.current;
          const useOrderIndexMap = messageIdByOrderIndex.get(orderIndex) === messageId;

          for (let index = start; index <= end; index += 1) {
            const id = useOrderIndexMap
              ? messageIdByOrderIndex.get(index)
              : (list?.[index]?.id ?? messageIdByOrderIndex.get(index));
            if (!id) continue;
            if (checked) next.add(id);
            else next.delete(id);
          }
        } else if (checked) {
          next.add(messageId);
        } else {
          next.delete(messageId);
        }

        return next;
      });
      selectionAnchorIndexRef.current = orderIndex;
    },
    [messageIdByOrderIndex],
  );

  const handleCancelMultiSelect = useCallback(() => {
    setMultiSelectMode(false);
    setSelectedMessageIds(new Set());
    selectionAnchorIndexRef.current = null;
  }, []);

  const handleUnselectAllMessages = useCallback(() => {
    setSelectedMessageIds(new Set());
    selectionAnchorIndexRef.current = null;
  }, []);

  const handleSelectAllAboveSelection = useCallback(() => {
    const list = messagesRef.current ?? [];
    if (list.length === 0) return;

    setSelectedMessageIds((previous) => {
      if (previous.size === 0) return previous;
      let boundaryIndex = -1;
      for (let index = 0; index < list.length; index += 1) {
        if (previous.has(list[index]!.id)) {
          boundaryIndex = index;
          break;
        }
      }
      if (boundaryIndex < 0) return previous;

      const next = new Set(previous);
      for (let index = 0; index <= boundaryIndex; index += 1) {
        next.add(list[index]!.id);
      }
      return next;
    });
  }, []);

  const handleSelectAllBelowSelection = useCallback(() => {
    const list = messagesRef.current ?? [];
    if (list.length === 0) return;

    setSelectedMessageIds((previous) => {
      if (previous.size === 0) return previous;
      let boundaryIndex = -1;
      for (let index = list.length - 1; index >= 0; index -= 1) {
        if (previous.has(list[index]!.id)) {
          boundaryIndex = index;
          break;
        }
      }
      if (boundaryIndex < 0) return previous;

      const next = new Set(previous);
      for (let index = boundaryIndex; index < list.length; index += 1) {
        next.add(list[index]!.id);
      }
      return next;
    });
  }, []);

  const handleRegenerate = useCallback(
    async (messageId: string, options?: RegenerateOptions) => {
      const targetChatId = options?.chatId?.trim() || activeChatId;
      if (!targetChatId) return;
      if (isChatStreamingInStore(targetChatId)) return;

      if (!options?.skipTouchConfirm && typeof window !== "undefined" && typeof window.matchMedia === "function") {
        if (window.matchMedia("(pointer: coarse)").matches) {
          const confirmed = await showConfirmDialog({
            title: "Regenerate Message",
            message: "Regenerate this message as a new swipe?",
            confirmLabel: "Regenerate",
          });
          if (!confirmed) return;
        }
      }

      const forCharacterId = options?.forCharacterId ?? null;
      if (options?.continueResponse) {
        try {
          await generate({
            chatId: targetChatId,
            connectionId: null,
            forCharacterId,
          });
        } catch (error) {
          if (options.propagateErrors) throw error;
        }
        return;
      }

      const guideGenerations = useUIStore.getState().guideGenerations;
      const generationGuide = useChatStore.getState().currentInput.trim();
      const hasGuide = guideGenerations && generationGuide.length > 0;

      try {
        await generate({
          chatId: targetChatId,
          connectionId: null,
          regenerateMessageId: messageId,
          forCharacterId,
          ...(hasGuide
            ? {
                generationGuide: buildGuidedGenerationInstructionMessage(generationGuide),
                generationGuideSource: "guide" as const,
                onStarted: () => dispatchGenerationGuideUsed({ chatId: targetChatId, text: generationGuide }),
              }
            : {}),
        });
      } catch (error) {
        if (options?.propagateErrors) throw error;
      }
    },
    [activeChatId, generate],
  );

  const handleRetryFailedAgents = useCallback(async () => {
    if (!activeChatId) return;
    if (isChatStreamingInStore(activeChatId) || useAgentStore.getState().isProcessing) return;
    const failed = useAgentStore.getState().failedAgentTypes;
    if (failed.length === 0) return;

    try {
      await retryAgents(activeChatId, failed);
    } catch {
      // retryAgents surfaces user-facing toast errors.
    }
  }, [activeChatId, retryAgents]);

  const handleRetryAgent = useCallback(
    async (agentType: string, options?: RetryAgentOptions) => {
      if (!activeChatId) return;
      const streaming = isChatStreamingInStore(activeChatId);
      const processing = useAgentStore.getState().isProcessing;
      const allowBackgroundMusic = agentType === "music-dj" && options?.allowDuringGeneration === true && streaming;

      if (streaming && !allowBackgroundMusic) return;
      if (processing && !allowBackgroundMusic) return;

      const retryOptions: Record<string, unknown> = {};
      if (allowBackgroundMusic) {
        retryOptions.runInBackground = true;
      }
      if (typeof options?.requestedMusicVolume === "number") {
        retryOptions.requestedMusicVolume = options.requestedMusicVolume;
      }

      if (Object.keys(retryOptions).length > 0) {
        await retryAgents(activeChatId, [agentType], retryOptions);
      } else {
        await retryAgents(activeChatId, [agentType]);
      }
    },
    [activeChatId, retryAgents],
  );

  const handleRerunTrackers = useCallback(async () => {
    if (!activeChatId) return;
    if (isChatStreamingInStore(activeChatId) || useAgentStore.getState().isProcessing) return;

    const trackerIds = Array.from(enabledAgentTypes).filter((id) => TRACKER_AGENT_TYPE_IDS.has(id));
    if (trackerIds.length === 0) return;

    try {
      await retryAgents(activeChatId, trackerIds);
    } catch {
      // retryAgents surfaces user-facing toast errors.
    }
  }, [activeChatId, enabledAgentTypes, retryAgents]);

  const handleRerunSingleTracker = useCallback(
    async (agentType: string) => {
      if (!activeChatId) return;
      if (isChatStreamingInStore(activeChatId) || useAgentStore.getState().isProcessing) return;
      if (!TRACKER_AGENT_TYPE_IDS.has(agentType) || !enabledAgentTypes.has(agentType)) return;

      try {
        await retryAgents(activeChatId, [agentType]);
      } catch {
        // retryAgents surfaces user-facing toast errors.
      }
    },
    [activeChatId, enabledAgentTypes, retryAgents],
  );

  const handleIllustrate = useCallback(
    async (source?: SaveMomentSource) => {
      const targetChatId = source?.chatId?.trim() || activeChatId;
      if (!targetChatId) return;
      if (isChatStreamingInStore(targetChatId) || useAgentStore.getState().isProcessing) return;

      const options: Record<string, unknown> = { illustratorManualRequest: true };
      const targetMessageId = source?.messageId?.trim();
      if (targetMessageId) {
        options.forMessageId = targetMessageId;
      }

      try {
        await retryAgents(targetChatId, ["illustrator"], options);
      } catch {
        // retryAgents surfaces user-facing toast errors.
      }
    },
    [activeChatId, retryAgents],
  );

  const handleSetActiveSwipe = useCallback(
    (messageId: string, index: number) => {
      const chatId = activeChatId;
      if (!chatId) return;

      const requestSeq = (swipeRequestSeqRef.current.get(messageId) ?? 0) + 1;
      swipeRequestSeqRef.current.set(messageId, requestSeq);
      const actionSeq = swipeActionSeqRef.current;
      const destructiveSeq = destructiveTimelineActionSeqRef.current;

      const isStale = () =>
        activeChatIdRef.current !== chatId ||
        swipeRequestSeqRef.current.get(messageId) !== requestSeq ||
        swipeActionSeqRef.current !== actionSeq ||
        destructiveTimelineActionSeqRef.current !== destructiveSeq;

      const previous = pendingSwipeMutationsRef.current.get(messageId) ?? Promise.resolve();
      const task = previous
        .catch(() => undefined)
        .then(async () => {
          if (isStale()) return;
          if (refreshWorldStateOnTimelineChange) {
            await flushTrackerPatches();
            if (isStale()) return;
          }
          await setActiveSwipe.mutateAsync({ messageId, index });
          if (isStale()) return;
          if (refreshWorldStateOnTimelineChange) {
            scheduleWorldStateRefresh(chatId);
          }
        })
        .catch((error) => {
          if (!isStale()) {
            toast.error(toUserMessage(error, { fallback: "Couldn't switch swipe. Try again." }));
          }
        })
        .finally(() => {
          if (pendingSwipeMutationsRef.current.get(messageId) === task) {
            pendingSwipeMutationsRef.current.delete(messageId);
          }
        });

      pendingSwipeMutationsRef.current.set(messageId, task);
    },
    [activeChatId, flushTrackerPatches, refreshWorldStateOnTimelineChange, scheduleWorldStateRefresh, setActiveSwipe],
  );

  const handleEdit = useCallback(
    async (messageId: string, content: string) => {
      const quoteFormat = useUIStore.getState().quoteFormat;
      const formatted = formatTextQuotes(content, quoteFormat);
      try {
        await updateMessage.mutateAsync({ messageId, content: formatted });
      } catch (error) {
        toast.error(toUserMessage(error, { fallback: "Couldn't save your edit. Try again." }));
        throw error;
      }
    },
    [updateMessage],
  );

  const handleToggleConversationStart = useCallback(
    (messageId: string, current: boolean) => {
      updateMessageExtra.mutate({ messageId, extra: { isConversationStart: !current } });
    },
    [updateMessageExtra],
  );

  const handleToggleHiddenFromAI = useCallback(
    (messageId: string, current: boolean) => {
      updateMessageExtra.mutate({ messageId, extra: { hiddenFromAI: !current, hiddenFromAi: !current } });
    },
    [updateMessageExtra],
  );

  const handleBranch = useCallback(
    async (messageId: string) => {
      if (!activeChatId || pendingBranchIdsRef.current.has(messageId)) return;
      pendingBranchIdsRef.current.add(messageId);
      try {
        const newChat = await branchChat.mutateAsync({ chatId: activeChatId, upToMessageId: messageId });
        if (newChat?.id) {
          setActiveChatId(newChat.id);
        }
      } catch {
        toast.error("Couldn't create the branch. Try again.");
      } finally {
        pendingBranchIdsRef.current.delete(messageId);
      }
    },
    [activeChatId, branchChat, setActiveChatId],
  );

  const closePeekPrompt = useCallback(() => {
    peekPromptActionSeqRef.current += 1;
    setPeekPromptData(null);
  }, []);

  const handlePeekPrompt = useCallback(
    (options?: PeekPromptOptions) => {
      const chatId = activeChatId;
      if (!chatId) return;

      const seq = ++peekPromptActionSeqRef.current;
      const targetMessageId = options?.messageId?.trim() || null;

      void (async () => {
        if (targetMessageId) {
          const pendingSwipe = pendingSwipeMutationsRef.current.get(targetMessageId);
          if (pendingSwipe) {
            await pendingSwipe.catch(() => undefined);
          }
        }
        if (peekPromptActionSeqRef.current !== seq || activeChatIdRef.current !== chatId) return;

        let latestMessage: MessageWithSwipes | null = null;
        if (targetMessageId) {
          const cached = queryClient.getQueryData<InfiniteData<Message[]>>(chatKeys.messages(chatId));
          if (cached?.pages) {
            for (const page of cached.pages) {
              const found = page.find((entry) => entry.id === targetMessageId);
              if (found) {
                latestMessage = found as MessageWithSwipes;
                break;
              }
            }
          }
          if (!latestMessage) {
            latestMessage = messagesRef.current?.find((entry) => entry.id === targetMessageId) ?? null;
          }
        }

        const savedSnapshot =
          promptSnapshotForMessage(latestMessage) ?? promptSnapshotToPeekPromptData(options?.promptSnapshot);
        if (savedSnapshot) {
          setPeekPromptData(savedSnapshot);
          return;
        }

        setPeekPromptData({ messages: [], parameters: null, loading: true });
        peekPrompt.mutate(
          {
            chatId,
            forCharacterId: options?.forCharacterId ?? null,
            beforeMessageId: targetMessageId,
            message: options?.message ?? null,
            userMessage: options?.userMessage ?? null,
            attachments: options?.attachments ? [...options.attachments] : null,
          },
          {
            onSuccess: (result) => {
              if (peekPromptActionSeqRef.current !== seq || activeChatIdRef.current !== chatId) return;
              setPeekPromptData({
                messages: result.messages,
                previewMessages: result.previewMessages,
                parameters: result.parameters,
                promptPresetId: result.promptPresetId,
                source: result.source,
                exact: result.exact,
                generationInfo: result.generationInfo,
                agentNote:
                  targetMessageId !== null
                    ? (result.agentNote ?? MESSAGE_LIVE_PREVIEW_FALLBACK_NOTE)
                    : result.agentNote,
                budget: result.budget,
              });
            },
            onError: (error) => {
              if (peekPromptActionSeqRef.current !== seq || activeChatIdRef.current !== chatId) return;
              setPeekPromptData({
                messages: [],
                parameters: null,
                error: toUserMessage(error, { fallback: "Couldn't assemble prompt preview." }),
              });
            },
          },
        );
      })();
    },
    [activeChatId, peekPrompt, queryClient],
  );

  const lastAssistantMessageId = useMemo(() => {
    if (!messages) return null;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message?.role === "assistant") return message.id;
    }
    return null;
  }, [messages]);

  const latestAssistantMessageForSwipes = useMemo(() => {
    if (!messages) return null;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message && message.role === "assistant" && message.extra?.hiddenFromUser !== true) {
        return message;
      }
    }
    return null;
  }, [messages]);

  const latestMessageForEdit = useMemo(() => {
    if (!messages) return null;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message && message.extra?.hiddenFromUser !== true) {
        return message;
      }
    }
    return null;
  }, [messages]);

  const isGrouped = useCallback(
    (index: number) => {
      if (!messages || index <= 0 || index >= messages.length) return false;
      const current = messages[index];
      if (!current) return false;

      let previousIndex = index - 1;
      while (previousIndex >= 0 && messages[previousIndex]?.extra?.hiddenFromUser === true) {
        previousIndex -= 1;
      }
      if (previousIndex < 0) return false;

      const previous = messages[previousIndex];
      if (!previous) return false;
      if (previous.role !== current.role) return false;
      if ((previous.characterId ?? null) !== (current.characterId ?? null)) return false;

      if (current.role === "user") {
        if (readUserMessagePersonaId(previous) !== readUserMessagePersonaId(current)) {
          return false;
        }
      }

      return true;
    },
    [messages],
  );

  return {
    isStreaming,
    regenerateMessageId,
    agentProcessing,
    peekPromptData,
    closePeekPrompt,
    deleteDialogMessageId,
    deleteDialogCanDeleteSwipe,
    deleteDialogActiveSwipeIndex,
    deleteDialogSwipeCount,
    closeDeleteDialog,
    multiSelectMode,
    selectedMessageIds,
    lastAssistantMessageId,
    latestAssistantMessageForSwipes,
    latestMessageForEdit,
    isGrouped,
    handleDelete,
    handleDeleteConfirm,
    handleDeleteSwipe,
    handleDeleteMore,
    handleBulkDelete,
    handleToggleSelectMessage,
    handleCancelMultiSelect,
    handleUnselectAllMessages,
    handleSelectAllAboveSelection,
    handleSelectAllBelowSelection,
    handleRegenerate,
    handleRetryFailedAgents,
    handleRetryAgent,
    handleRerunTrackers,
    handleRerunSingleTracker,
    handleIllustrate,
    handleSetActiveSwipe,
    handleEdit,
    handleToggleConversationStart,
    handleToggleHiddenFromAI,
    handleBranch,
    handlePeekPrompt,
  };
}
