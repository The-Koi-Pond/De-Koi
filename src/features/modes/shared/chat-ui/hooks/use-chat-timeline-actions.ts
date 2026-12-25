import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import {
  useBranchChat,
  useDeleteMessage,
  useDeleteMessages,
  useDeleteSwipe,
  useSetActiveSwipe,
  useUpdateMessage,
  useUpdateMessageExtra,
} from "../../../../catalog/chats/index";
import { usePeekPrompt } from "./use-peek-prompt";
import { useGenerate, useRunnerReattach } from "../../../../runtime/generation/index";
import { useTrackerStateStore, worldStateApi, type WorldStateTarget } from "../../../../runtime/world-state/index";
import { BUILT_IN_AGENTS } from "../../../../../engine/contracts/types/agent";
import { buildGuidedGenerationInstructionMessage } from "../../../../../engine/shared/text/generation-guide";
import { buildPromptBudgetEstimate } from "../../../../../engine/generation/prompt-budget";
import type { ContextFitDecision } from "../../../../../engine/generation/context-window";
import { reconstructPromptSnapshotPreview } from "../../../../../engine/shared/prompt-snapshot-preview";
import { showConfirmDialog } from "../../../../../shared/lib/app-dialogs";
import { formatTextQuotes } from "../../../../../shared/lib/dialogue-quotes";
import { useAgentStore } from "../../../../../shared/stores/agent.store";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import type {
  MessageSelectionToggle,
  MessageWithSwipes,
  PeekPromptData,
  PeekPromptOptions,
  RegenerateOptions,
} from "../types";
import { dispatchGenerationGuideUsed } from "../lib/generation-guide-events";
import { resolvePromptSnapshotFromExtra } from "../lib/prompt-snapshot";
import type { SaveMomentSource } from "../lib/save-moment";

const TRACKER_AGENT_IDS = new Set(
  BUILT_IN_AGENTS.filter((agent) => agent.category === "tracker").map((agent) => agent.id),
);
const PEEK_PROMPT_CONTEXT_KINDS = new Set([
  "prompt",
  "history",
  "injection",
  "summary",
  "canonical_memory",
  "memory",
  "memory_recall",
  "lorebook",
  "character",
  "agent",
  "directive",
  "optional",
]);

type UseChatTimelineActionsOptions = {
  activeChatId: string;
  messages: MessageWithSwipes[] | undefined;
  messageIdByOrderIndex: Map<number, string>;
  enabledAgentTypes?: Set<string>;
  refreshWorldStateOnTimelineChange?: boolean;
};

function readMessageExtra(message: MessageWithSwipes): Record<string, unknown> {
  return message.extra && typeof message.extra === "object" && !Array.isArray(message.extra)
    ? (message.extra as unknown as Record<string, unknown>)
    : {};
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function readRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function promptSnapshotMessagesToPeekMessages(value: unknown): PeekPromptData["messages"] {
  const rawMessages = Array.isArray(value) ? value : [];
  return rawMessages
    .map((message) => {
      const record = readRecord(message);
      const role = readString(record.role).trim();
      const content = readString(record.content);
      const contextKind = readString(record.contextKind).trim();
      const displayName = readString(record.displayName || record.name).trim();
      const images = Array.isArray(record.images) ? record.images.map(readString).filter(Boolean) : [];
      return role && content
        ? {
            role,
            content,
            ...(PEEK_PROMPT_CONTEXT_KINDS.has(contextKind)
              ? { contextKind: contextKind as NonNullable<PeekPromptData["messages"][number]["contextKind"]> }
              : {}),
            ...(displayName ? { displayName } : {}),
            ...(images.length ? { images } : {}),
          }
        : null;
    })
    .filter((message): message is PeekPromptData["messages"][number] => !!message);
}

function contextFitDecisionFromSnapshot(value: unknown): ContextFitDecision | null {
  const record = readRecord(value);
  const removedMessages = Array.isArray(record.removedMessages) ? record.removedMessages : [];
  const truncatedMessages = Array.isArray(record.truncatedMessages) ? record.truncatedMessages : [];
  const originalEstimatedTokens = Number(record.originalEstimatedTokens) || 0;
  const fittedEstimatedTokens = Number(record.fittedEstimatedTokens) || 0;
  const inputBudgetTokens = Number(record.inputBudgetTokens) || 0;
  const softLimitTokens = Number(record.softLimitTokens) || 0;
  const softLimitFallbackUsed = record.softLimitFallbackUsed === true;
  if (
    removedMessages.length === 0 &&
    truncatedMessages.length === 0 &&
    originalEstimatedTokens === 0 &&
    fittedEstimatedTokens === 0 &&
    inputBudgetTokens === 0
  ) {
    return null;
  }
  return {
    removedMessages: removedMessages.map((entry) => {
      const item = readRecord(entry);
      return {
        contextKind: readString(item.contextKind).trim() || "unknown",
        ...(readString(item.displayName).trim() ? { displayName: readString(item.displayName).trim() } : {}),
        estimatedTokens: Number(item.estimatedTokens) || 0,
      };
    }),
    truncatedMessages: truncatedMessages.map((entry) => {
      const item = readRecord(entry);
      return {
        contextKind: readString(item.contextKind).trim() || "unknown",
        removedEstimatedTokens: Number(item.removedEstimatedTokens) || 0,
      };
    }),
    originalEstimatedTokens,
    fittedEstimatedTokens,
    inputBudgetTokens,
    ...(softLimitTokens > 0 ? { softLimitTokens } : {}),
    ...(typeof record.softLimitFallbackUsed === "boolean" ? { softLimitFallbackUsed } : {}),
  };
}

export function promptSnapshotToPeekPromptData(value: unknown): PeekPromptData | null {
  const snapshot = readRecord(value);
  const messages = promptSnapshotMessagesToPeekMessages(snapshot.messages);
  const previewMessages = promptSnapshotMessagesToPeekMessages(
    reconstructPromptSnapshotPreview(snapshot.messages, snapshot.previewMessageRefs, snapshot.previewMessages),
  );
  if (messages.length === 0) return null;
  const parameters = readRecord(snapshot.parameters);
  const contextFitDecision = contextFitDecisionFromSnapshot(snapshot.contextFitDecision);
  const budget = buildPromptBudgetEstimate({
    messages: messages as Parameters<typeof buildPromptBudgetEstimate>[0]["messages"],
    parameters,
    contextFitDecision,
  });
  return {
    messages,
    ...(previewMessages.length ? { previewMessages } : {}),
    parameters,
    promptPresetId: readString(snapshot.promptPresetId).trim() || null,
    source: "cached",
    exact: true,
    contextAttribution: snapshot.contextAttribution as PeekPromptData["contextAttribution"],
    generationInfo: readRecord(snapshot.generationInfo) as PeekPromptData["generationInfo"],
    budget,
    agentNote: "This is the cached text prompt saved after provider preparation for the active assistant swipe.",
  };
}

function promptSnapshotForMessage(message: MessageWithSwipes | undefined): PeekPromptData | null {
  if (!message) return null;
  const snapshot = resolvePromptSnapshotFromExtra(readMessageExtra(message), message.activeSwipeIndex);
  return promptSnapshotToPeekPromptData(snapshot);
}

function useLatestRef<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  }, [value]);
  return ref;
}

export function useChatTimelineActions({
  activeChatId,
  messages,
  messageIdByOrderIndex,
  enabledAgentTypes = new Set<string>(),
  refreshWorldStateOnTimelineChange = false,
}: UseChatTimelineActionsOptions) {
  const guideGenerations = useUIStore((state) => state.guideGenerations);
  const quoteFormat = useUIStore((state) => state.quoteFormat);
  const isStreamingGlobal = useChatStore((state) => state.isStreaming);
  const streamingChatId = useChatStore((state) => state.streamingChatId);
  const isStreaming = isStreamingGlobal && streamingChatId === activeChatId;
  const regenerateMessageId = useChatStore((state) => state.regenerateMessageId);
  const failedAgentTypes = useAgentStore((state) => state.failedAgentTypes);
  const agentProcessing = useAgentStore((state) => state.isProcessing);

  const deleteMessage = useDeleteMessage(activeChatId);
  const deleteMessages = useDeleteMessages(activeChatId);
  const deleteSwipe = useDeleteSwipe(activeChatId);
  const updateMessage = useUpdateMessage(activeChatId);
  const updateMessageExtra = useUpdateMessageExtra(activeChatId);
  const peekPrompt = usePeekPrompt();
  const branchChat = useBranchChat();
  const setActiveSwipe = useSetActiveSwipe(activeChatId);
  const { generate, retryAgents } = useGenerate();
  // A reply still running on the hosted runner for this chat streams here too.
  useRunnerReattach(activeChatId);
  const updateMessageRef = useLatestRef(updateMessage);
  const updateMessageExtraRef = useLatestRef(updateMessageExtra);
  const setActiveSwipeRef = useLatestRef(setActiveSwipe);
  const peekPromptRef = useLatestRef(peekPrompt);
  const branchChatRef = useLatestRef(branchChat);
  const messagesRef = useLatestRef(messages);

  const swipeActionSeq = useRef(0);
  const destructiveTimelineActionSeq = useRef(0);
  const peekPromptActionSeq = useRef(0);
  const pendingSwipeMutationsRef = useRef(new Map<string, Promise<void>>());
  const pendingBranchMessageIdsRef = useRef(new Set<string>());
  const swipeRequestSeqCounterRef = useRef(0);
  const swipeRequestSeqRef = useRef(new Map<string, number>());
  const [deleteDialogMessageId, setDeleteDialogMessageId] = useState<string | null>(null);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedMessageIds, setSelectedMessageIds] = useState<Set<string>>(new Set());
  const [selectionAnchorIndex, setSelectionAnchorIndex] = useState<number | null>(null);
  const [peekPromptData, setPeekPromptData] = useState<PeekPromptData | null>(null);

  const deleteDialogMessage = useMemo(
    () => messages?.find((message) => message.id === deleteDialogMessageId) ?? null,
    [deleteDialogMessageId, messages],
  );
  const deleteDialogCanDeleteSwipe = (deleteDialogMessage?.swipeCount ?? 0) > 1;
  const deleteDialogActiveSwipeIndex = deleteDialogMessage?.activeSwipeIndex ?? 0;
  const deleteDialogSwipeCount = deleteDialogMessage?.swipeCount ?? 0;

  const refreshVisibleWorldState = useCallback(
    async (target?: WorldStateTarget | null) => {
      if (!refreshWorldStateOnTimelineChange) return;
      try {
        const state = target ? await worldStateApi.get(activeChatId, target) : await worldStateApi.get(activeChatId);
        if (useChatStore.getState().activeChatId !== activeChatId) return;
        useTrackerStateStore.getState().setTrackerState(state ?? null);
      } catch {
        /* Non-critical refresh failure; the next tracker load will fetch again. */
      }
    },
    [activeChatId, refreshWorldStateOnTimelineChange],
  );

  const flushTrackerPatchesForTimelineAction = useCallback(
    async (
      actionId: number,
      errorMessage: string,
      shouldReportFailure: () => boolean = () => swipeActionSeq.current === actionId,
    ) => {
      const flushPatch = useTrackerStateStore.getState().flushPatch;
      if (!flushPatch) return true;
      try {
        await flushPatch();
        return true;
      } catch {
        if (shouldReportFailure()) {
          toast.error(errorMessage);
        }
        return false;
      }
    },
    [],
  );

  const clearRefreshingTimeline = useCallback(
    (actionId: number) => {
      if (swipeActionSeq.current === actionId) {
        useTrackerStateStore.getState().clearRefreshingChat(activeChatId);
      }
    },
    [activeChatId],
  );

  const scheduleVisibleWorldStateRefresh = useCallback(
    (actionId: number, target?: WorldStateTarget | null) => {
      if (!refreshWorldStateOnTimelineChange) return;
      const run = () => {
        if (swipeActionSeq.current !== actionId) return;
        useTrackerStateStore.getState().setRefreshingChat(activeChatId);
        void refreshVisibleWorldState(target).finally(() => clearRefreshingTimeline(actionId));
      };
      const idleWindow = window as Window & {
        requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
      };
      if (typeof idleWindow.requestIdleCallback === "function") {
        idleWindow.requestIdleCallback(run, { timeout: 500 });
      } else {
        window.setTimeout(run, 16);
      }
    },
    [activeChatId, clearRefreshingTimeline, refreshVisibleWorldState, refreshWorldStateOnTimelineChange],
  );

  const handleDelete = useCallback((messageId: string) => {
    setDeleteDialogMessageId(messageId);
  }, []);

  const handleDeleteConfirm = useCallback(() => {
    const messageId = deleteDialogMessageId;
    setDeleteDialogMessageId(null);
    if (!messageId) return;
    const actionId = ++swipeActionSeq.current;
    void (async () => {
      try {
        if (
          !(await flushTrackerPatchesForTimelineAction(
            actionId,
            "Could not save tracker changes before deleting the message.",
          ))
        ) {
          return;
        }
        if (swipeActionSeq.current !== actionId) return;
        destructiveTimelineActionSeq.current += 1;
        await deleteMessage.mutateAsync(messageId);
        if (swipeActionSeq.current !== actionId) return;
        scheduleVisibleWorldStateRefresh(actionId);
      } catch {
        if (swipeActionSeq.current !== actionId) return;
        toast.error("Couldn't delete the message. Try again.");
      }
    })();
  }, [deleteDialogMessageId, deleteMessage, flushTrackerPatchesForTimelineAction, scheduleVisibleWorldStateRefresh]);

  const handleDeleteSwipe = useCallback(() => {
    const messageId = deleteDialogMessageId;
    const index = deleteDialogActiveSwipeIndex;
    setDeleteDialogMessageId(null);
    if (!messageId || !deleteDialogCanDeleteSwipe) return;
    const actionId = ++swipeActionSeq.current;
    void (async () => {
      try {
        if (
          !(await flushTrackerPatchesForTimelineAction(
            actionId,
            "Could not save tracker changes before deleting the swipe.",
          ))
        ) {
          return;
        }
        if (swipeActionSeq.current !== actionId) return;
        destructiveTimelineActionSeq.current += 1;
        await deleteSwipe.mutateAsync({ messageId, index });
        if (swipeActionSeq.current !== actionId) return;
        scheduleVisibleWorldStateRefresh(actionId);
      } catch {
        if (swipeActionSeq.current !== actionId) return;
        toast.error("Couldn't delete the swipe. Try again.");
      }
    })();
  }, [
    deleteDialogActiveSwipeIndex,
    deleteDialogCanDeleteSwipe,
    deleteDialogMessageId,
    deleteSwipe,
    flushTrackerPatchesForTimelineAction,
    scheduleVisibleWorldStateRefresh,
  ]);

  const handleDeleteMore = useCallback(() => {
    if (deleteDialogMessageId) {
      const startIdx = messages?.findIndex((message) => message.id === deleteDialogMessageId) ?? -1;
      if (messages && startIdx >= 0) {
        const ids = new Set<string>();
        for (let index = startIdx; index < messages.length; index += 1) ids.add(messages[index]!.id);
        setSelectedMessageIds(ids);
      } else {
        setSelectedMessageIds(new Set([deleteDialogMessageId]));
      }
    }
    setDeleteDialogMessageId(null);
    setMultiSelectMode(true);
  }, [deleteDialogMessageId, messages]);

  const handleToggleSelectMessage = useCallback(
    (toggle: MessageSelectionToggle) => {
      const { messageId, orderIndex, checked, shiftKey } = toggle;
      setSelectedMessageIds((previous) => {
        const next = new Set(previous);
        if (shiftKey && selectionAnchorIndex != null) {
          const start = Math.min(selectionAnchorIndex, orderIndex);
          const end = Math.max(selectionAnchorIndex, orderIndex);
          for (let current = start; current <= end; current += 1) {
            const rangeMessageId = messageIdByOrderIndex.get(current);
            if (!rangeMessageId) continue;
            if (checked) next.add(rangeMessageId);
            else next.delete(rangeMessageId);
          }
        } else {
          if (checked) next.add(messageId);
          else next.delete(messageId);
        }
        return next;
      });
      if (!shiftKey || selectionAnchorIndex == null) {
        setSelectionAnchorIndex(orderIndex);
      }
    },
    [messageIdByOrderIndex, selectionAnchorIndex],
  );

  const handleBulkDelete = useCallback(() => {
    const messageIds = [...selectedMessageIds];
    if (messageIds.length === 0) return;
    const actionId = ++swipeActionSeq.current;
    void (async () => {
      try {
        if (
          !(await flushTrackerPatchesForTimelineAction(
            actionId,
            "Could not save tracker changes before deleting messages.",
          ))
        ) {
          return;
        }
        if (swipeActionSeq.current !== actionId) return;
        destructiveTimelineActionSeq.current += 1;
        await deleteMessages.mutateAsync(messageIds);
        if (swipeActionSeq.current !== actionId) return;
        scheduleVisibleWorldStateRefresh(actionId);
        if (swipeActionSeq.current !== actionId) return;
        setMultiSelectMode(false);
        setSelectedMessageIds(new Set());
        setSelectionAnchorIndex(null);
      } catch {
        if (swipeActionSeq.current !== actionId) return;
        toast.error("Couldn't delete those messages. Try again.");
      }
    })();
  }, [deleteMessages, flushTrackerPatchesForTimelineAction, scheduleVisibleWorldStateRefresh, selectedMessageIds]);

  const handleCancelMultiSelect = useCallback(() => {
    setMultiSelectMode(false);
    setSelectedMessageIds(new Set());
    setSelectionAnchorIndex(null);
  }, []);

  useEffect(() => {
    setMultiSelectMode(false);
    setSelectedMessageIds(new Set());
    setSelectionAnchorIndex(null);
    peekPromptActionSeq.current += 1;
    setPeekPromptData(null);
    setDeleteDialogMessageId(null);
  }, [activeChatId]);

  const handleUnselectAllMessages = useCallback(() => {
    setSelectedMessageIds(new Set());
  }, []);

  const handleSelectAllAboveSelection = useCallback(() => {
    if (!messages || messages.length === 0) return;
    setSelectedMessageIds((previous) => {
      if (previous.size === 0) return previous;
      let firstIdx = -1;
      for (let index = 0; index < messages.length; index += 1) {
        if (previous.has(messages[index]!.id)) {
          firstIdx = index;
          break;
        }
      }
      if (firstIdx <= 0) return previous;
      const next = new Set(previous);
      for (let index = 0; index < firstIdx; index += 1) next.add(messages[index]!.id);
      return next;
    });
  }, [messages]);

  const handleSelectAllBelowSelection = useCallback(() => {
    if (!messages || messages.length === 0) return;
    setSelectedMessageIds((previous) => {
      if (previous.size === 0) return previous;
      let lastIdx = -1;
      for (let index = messages.length - 1; index >= 0; index -= 1) {
        if (previous.has(messages[index]!.id)) {
          lastIdx = index;
          break;
        }
      }
      if (lastIdx < 0 || lastIdx >= messages.length - 1) return previous;
      const next = new Set(previous);
      for (let index = lastIdx + 1; index < messages.length; index += 1) next.add(messages[index]!.id);
      return next;
    });
  }, [messages]);

  const handleRegenerate = useCallback(
    async (messageId: string, options?: RegenerateOptions) => {
      const targetChatId = readString(options?.chatId).trim() || activeChatId;
      const chatState = useChatStore.getState();
      if (!targetChatId || (chatState.isStreaming && chatState.streamingChatId === targetChatId)) return;
      if (
        !options?.skipTouchConfirm &&
        window.matchMedia("(pointer: coarse)").matches &&
        !(await showConfirmDialog({
          title: "Regenerate Message",
          message: "Regenerate this message as a new swipe?",
          confirmLabel: "Regenerate",
        }))
      ) {
        return;
      }
      try {
        if (options?.continueResponse) {
          const forCharacterId = readString(options.forCharacterId).trim() || null;
          await generate({ chatId: targetChatId, connectionId: null, forCharacterId });
          return;
        }
        const currentInput = useChatStore.getState().currentInput;
        const generationGuide = currentInput.trim();
        const hasInput = generationGuide.length > 0;
        const forCharacterId = readString(options?.forCharacterId).trim() || null;
        const regenerateArgs = {
          chatId: targetChatId,
          connectionId: null,
          regenerateMessageId: messageId,
          forCharacterId,
        };
        await generate(
          guideGenerations && hasInput
            ? {
                ...regenerateArgs,
                generationGuide: buildGuidedGenerationInstructionMessage(generationGuide),
                generationGuideSource: "guide",
                // The guide now belongs to this request (Retry replays it), so it leaves the box. A refused start keeps it.
                onStarted: () => dispatchGenerationGuideUsed({ chatId: targetChatId, text: generationGuide }),
              }
            : regenerateArgs,
        );
      } catch (error) {
        /* Error toast is shown by the generate hook. */
        if (options?.propagateErrors) throw error;
      }
    },
    [activeChatId, generate, guideGenerations],
  );

  const handleRetryFailedAgents = useCallback(async () => {
    if (!activeChatId || isStreaming || agentProcessing || failedAgentTypes.length === 0) return;
    await retryAgents(activeChatId, failedAgentTypes);
  }, [activeChatId, agentProcessing, failedAgentTypes, isStreaming, retryAgents]);

  const handleRetryAgent = useCallback(
    async (agentType: string, options?: { allowDuringGeneration?: boolean; requestedMusicVolume?: number }) => {
      const type = agentType.trim();
      const canRunDuringGeneration = type === "music-dj" && options?.allowDuringGeneration === true && isStreaming;
      if (
        !activeChatId ||
        !type ||
        (isStreaming && !canRunDuringGeneration) ||
        (agentProcessing && !canRunDuringGeneration)
      ) {
        return;
      }
      await retryAgents(activeChatId, [type], {
        ...(typeof options?.requestedMusicVolume === "number"
          ? { requestedMusicVolume: options.requestedMusicVolume }
          : {}),
        ...(canRunDuringGeneration ? { runInBackground: true } : {}),
      });
    },
    [activeChatId, agentProcessing, isStreaming, retryAgents],
  );

  const handleRerunTrackers = useCallback(async () => {
    if (!activeChatId || isStreaming || agentProcessing) return;
    const types = Array.from(enabledAgentTypes).filter((type) => TRACKER_AGENT_IDS.has(type));
    if (types.length === 0) return;
    await retryAgents(activeChatId, types);
  }, [activeChatId, agentProcessing, enabledAgentTypes, isStreaming, retryAgents]);

  const handleRerunSingleTracker = useCallback(
    async (agentType: string) => {
      if (!activeChatId || isStreaming || agentProcessing) return;
      if (!TRACKER_AGENT_IDS.has(agentType) || !enabledAgentTypes.has(agentType)) return;
      await retryAgents(activeChatId, [agentType]);
    },
    [activeChatId, agentProcessing, enabledAgentTypes, isStreaming, retryAgents],
  );

  const handleIllustrate = useCallback(
    async (source?: SaveMomentSource) => {
      const forMessageId = readString(source?.messageId).trim();
      await retryAgents(activeChatId, ["illustrator"], {
        ...(forMessageId ? { forMessageId } : {}),
        illustratorManualRequest: true,
      });
    },
    [activeChatId, retryAgents],
  );

  const handleSetActiveSwipe = useCallback(
    (messageId: string, index: number) => {
      const actionId = ++swipeActionSeq.current;
      const requestId = ++swipeRequestSeqCounterRef.current;
      const destructiveTimelineActionId = destructiveTimelineActionSeq.current;
      const initialStoreChatId = useChatStore.getState().activeChatId;
      const mutateSwipe = setActiveSwipeRef.current.mutateAsync;
      const previousMutation = pendingSwipeMutationsRef.current.get(messageId);
      let resolvePendingTransition: () => void = () => undefined;
      const pendingTransition = new Promise<void>((resolve) => {
        resolvePendingTransition = resolve;
      });
      swipeRequestSeqRef.current.set(messageId, requestId);
      pendingSwipeMutationsRef.current.set(messageId, pendingTransition);
      const isLatestSwipeRequest = () => swipeRequestSeqRef.current.get(messageId) === requestId;
      const stillOnTargetChat = () =>
        !initialStoreChatId || useChatStore.getState().activeChatId === initialStoreChatId;
      const canPersistSwipeRequest = () =>
        destructiveTimelineActionSeq.current === destructiveTimelineActionId &&
        isLatestSwipeRequest() &&
        stillOnTargetChat();
      const ownsTimelineSideEffects = () =>
        swipeActionSeq.current === actionId && isLatestSwipeRequest() && stillOnTargetChat();
      void (async () => {
        try {
          if (
            refreshWorldStateOnTimelineChange &&
            !(await flushTrackerPatchesForTimelineAction(
              actionId,
              "Could not save tracker changes before switching swipes.",
              canPersistSwipeRequest,
            ))
          ) {
            return;
          }
          if (!canPersistSwipeRequest()) return;
          if (previousMutation) {
            try {
              await previousMutation;
            } catch {
              // The active action below will report its own failure if needed.
            }
          }
          if (!canPersistSwipeRequest()) return;
          const mutation = mutateSwipe({ messageId, index });
          await mutation;
          if (!ownsTimelineSideEffects()) return;
          scheduleVisibleWorldStateRefresh(actionId);
        } catch (error) {
          if (canPersistSwipeRequest()) {
            toast.error(toUserMessage(error, { fallback: "Couldn't switch swipes. Try again." }));
          }
        } finally {
          resolvePendingTransition();
          if (pendingSwipeMutationsRef.current.get(messageId) === pendingTransition) {
            pendingSwipeMutationsRef.current.delete(messageId);
          }
          if (isLatestSwipeRequest()) {
            swipeRequestSeqRef.current.delete(messageId);
          }
        }
      })();
    },
    [
      flushTrackerPatchesForTimelineAction,
      refreshWorldStateOnTimelineChange,
      scheduleVisibleWorldStateRefresh,
      setActiveSwipeRef,
    ],
  );

  const handleEdit = useCallback(
    async (messageId: string, content: string) => {
      const formattedContent = formatTextQuotes(content, quoteFormat);
      try {
        await updateMessageRef.current.mutateAsync({ messageId, content: formattedContent });
      } catch (error) {
        // Rethrow so the editor stays open with the typed text and shows its own error.
        toast.error(toUserMessage(error, { fallback: "Couldn't save your edit. Try again." }));
        throw error;
      }
    },
    [quoteFormat, updateMessageRef],
  );

  const handleToggleConversationStart = useCallback(
    (messageId: string, current: boolean) => {
      updateMessageExtraRef.current.mutate({ messageId, extra: { isConversationStart: !current } });
    },
    [updateMessageExtraRef],
  );

  const handleToggleHiddenFromAI = useCallback(
    (messageId: string, current: boolean) => {
      updateMessageExtraRef.current.mutate({ messageId, extra: { hiddenFromAI: !current, hiddenFromAi: !current } });
    },
    [updateMessageExtraRef],
  );

  const handleBranch = useCallback(
    async (messageId: string) => {
      if (!activeChatId || pendingBranchMessageIdsRef.current.has(messageId)) return;
      pendingBranchMessageIdsRef.current.add(messageId);
      try {
        const newChat = await branchChatRef.current.mutateAsync({
          chatId: activeChatId,
          upToMessageId: messageId,
        });
        if (newChat) useChatStore.getState().setActiveChatId(newChat.id);
      } catch (error) {
        toast.error(toUserMessage(error, { fallback: "Couldn't create the branch. Try again." }));
      } finally {
        pendingBranchMessageIdsRef.current.delete(messageId);
      }
    },
    [activeChatId, branchChatRef],
  );

  const handlePeekPrompt = useCallback(
    (options?: PeekPromptOptions) => {
      const actionId = ++peekPromptActionSeq.current;
      const messageId = options?.messageId ?? null;
      setPeekPromptData({ messages: [], parameters: null, generationInfo: null, loading: true });

      void (async () => {
        while (messageId) {
          const pendingSwipeMutation = pendingSwipeMutationsRef.current.get(messageId);
          if (!pendingSwipeMutation) break;
          await pendingSwipeMutation;
          if (pendingSwipeMutationsRef.current.get(messageId) === pendingSwipeMutation) break;
        }
        if (peekPromptActionSeq.current !== actionId) return;
        const latestMessage = messageId ? messagesRef.current?.find((message) => message.id === messageId) : undefined;
        const savedSnapshot =
          promptSnapshotForMessage(latestMessage) ?? promptSnapshotToPeekPromptData(options?.promptSnapshot);
        if (savedSnapshot) {
          setPeekPromptData(savedSnapshot);
          return;
        }
        peekPromptRef.current.mutate(
          {
            chatId: activeChatId,
            forCharacterId: options?.forCharacterId ?? null,
            beforeMessageId: messageId,
            userMessage: readString(options?.userMessage ?? options?.message).trim() || null,
            attachments: options?.attachments ?? null,
          },
          {
            onSuccess: (data) => {
              if (peekPromptActionSeq.current === actionId) {
                const peekData = data as PeekPromptData;
                setPeekPromptData({
                  ...peekData,
                  agentNote:
                    messageId != null
                      ? "No saved prompt snapshot was available for this response, so this was rebuilt from current chat data before the selected message."
                      : peekData.agentNote,
                });
              }
            },
            onError: (error) => {
              if (peekPromptActionSeq.current !== actionId) return;
              setPeekPromptData({
                messages: [],
                parameters: null,
                generationInfo: null,
                error: error instanceof Error ? error.message : "Could not assemble prompt.",
              });
            },
          },
        );
      })();
    },
    [activeChatId, messagesRef, peekPromptRef],
  );

  const closePeekPrompt = useCallback(() => {
    peekPromptActionSeq.current++;
    setPeekPromptData(null);
  }, []);

  const lastAssistantMessageId = useMemo(() => {
    if (!messages) return null;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index]!.role === "assistant") return messages[index]!.id;
    }
    return null;
  }, [messages]);

  const latestAssistantMessageForSwipes = useMemo(() => {
    if (!messages) return null;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const candidate = messages[index]!;
      if (candidate.role === "assistant") return candidate;
    }
    return null;
  }, [messages]);

  const latestMessageForEdit = useMemo(() => {
    if (!messages) return null;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const candidate = messages[index]!;
      if (candidate.role !== "user" && candidate.role !== "assistant") continue;
      const extra = readMessageExtra(candidate);
      if (extra?.hiddenFromUser === true) continue;
      return candidate;
    }
    return null;
  }, [messages]);

  const isGrouped = useCallback(
    (index: number) => {
      if (index === 0 || !messages) return false;
      const prev = messages[index - 1];
      const curr = messages[index];
      if (!prev || !curr) return false;
      if (prev.role !== curr.role || prev.characterId !== curr.characterId) return false;
      if (prev.role === "user" && curr.role === "user") {
        const prevSnapshot = readRecord(readMessageExtra(prev).personaSnapshot);
        const currSnapshot = readRecord(readMessageExtra(curr).personaSnapshot);
        const prevId = readString(prevSnapshot.personaId);
        const currId = readString(currSnapshot.personaId);
        if (prevId && currId && prevId !== currId) return false;
      }
      return true;
    },
    [messages],
  );

  return {
    isStreaming,
    regenerateMessageId,
    agentProcessing,
    failedAgentTypes,
    deleteDialogMessageId,
    deleteDialogCanDeleteSwipe,
    deleteDialogActiveSwipeIndex,
    deleteDialogSwipeCount,
    multiSelectMode,
    selectedMessageIds,
    peekPromptData,
    latestAssistantMessageForSwipes,
    latestMessageForEdit,
    lastAssistantMessageId,
    isGrouped,
    handleDelete,
    handleDeleteConfirm,
    handleDeleteSwipe,
    handleDeleteMore,
    handleToggleSelectMessage,
    handleBulkDelete,
    handleCancelMultiSelect,
    handleUnselectAllMessages,
    handleSelectAllAboveSelection,
    handleSelectAllBelowSelection,
    handleRegenerate,
    handleRetryFailedAgents,
    handleRerunTrackers,
    handleRerunSingleTracker,
    handleIllustrate,
    handleSetActiveSwipe,
    handleEdit,
    handleToggleConversationStart,
    handleToggleHiddenFromAI,
    handleBranch,
    handlePeekPrompt,
    closePeekPrompt,
    handleRetryAgent,
    closeDeleteDialog: () => setDeleteDialogMessageId(null),
  };
}
