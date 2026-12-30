import { create } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";
import type { Chat, ChatMode, Message } from "../../engine/contracts/types/chat";
import { notifyDraftPersistenceFailure } from "../lib/draft-persistence-events";
import type { AvatarCropValue } from "../lib/utils";

const ACTIVE_CHAT_STORAGE_KEY = "marinara-active-chat-id";
const INPUT_DRAFTS_STORAGE_KEY = "marinara-input-drafts";

type AssistantPhase = "thinking" | "updating";

interface DelayedCharacterInfo {
  name: string;
  status: string;
}

interface GenerationFailureState {
  message: string;
  failedAt: number;
  providerIssue?: boolean;
  retryRequest?: Readonly<Record<string, unknown>> | null;
}

interface NewChatSetupIntent {
  chatId: string;
  openSettings: boolean;
  openWizard: boolean;
  shortcutMode: boolean;
}

interface ChatNotification {
  chatId: string;
  characterName: string;
  avatarUrl: string | null;
  avatarCrop?: AvatarCropValue | null;
  count: number;
}

interface UnreadHydrationItem {
  chatId: string;
  count: number;
  characterName: string;
  avatarUrl: string | null;
  avatarCrop?: AvatarCropValue | null;
}

interface GotoMessageRequest {
  chatId: string;
  messageNumber: number;
  token: number;
}

function loadActiveChatId(): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(ACTIVE_CHAT_STORAGE_KEY)?.trim();
    return raw ? raw : null;
  } catch (error) {
    notifyDraftPersistenceFailure("active chat selection", "load", error);
    return null;
  }
}

function saveActiveChatId(id: string | null): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (id) {
      localStorage.setItem(ACTIVE_CHAT_STORAGE_KEY, id);
    } else {
      localStorage.removeItem(ACTIVE_CHAT_STORAGE_KEY);
    }
  } catch (error) {
    notifyDraftPersistenceFailure("active chat selection", id ? "save" : "clear", error);
  }
}

function loadDrafts(): Map<string, string> {
  if (typeof localStorage === "undefined") return new Map();
  try {
    const raw = localStorage.getItem(INPUT_DRAFTS_STORAGE_KEY);
    if (!raw) return new Map();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Map();
    const map = new Map<string, string>();
    for (const entry of parsed) {
      if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string") {
        map.set(entry[0], entry[1]);
      }
    }
    return map;
  } catch (error) {
    notifyDraftPersistenceFailure("conversation drafts", "load", error);
    return new Map();
  }
}

function saveDrafts(drafts: Map<string, string>): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (drafts.size === 0) {
      localStorage.removeItem(INPUT_DRAFTS_STORAGE_KEY);
    } else {
      localStorage.setItem(INPUT_DRAFTS_STORAGE_KEY, JSON.stringify(Array.from(drafts.entries())));
    }
  } catch (error) {
    notifyDraftPersistenceFailure("conversation drafts", "save", error);
  }
}

interface ChatState {
  activeChatId: string | null;
  activeChat: Chat | null;
  messages: Message[];
  isStreaming: boolean;
  streamingChatId: string | null;
  assistantPhaseByChatId: Map<string, AssistantPhase>;
  streamBuffer: string;
  streamBuffers: Map<string, string>;
  thinkingBuffer: string;
  thinkingBuffers: Map<string, string>;
  abortControllers: Map<string, AbortController>;
  regenerateMessageId: string | null;
  regenerateMessageIdByChatId: Map<string, string>;
  streamingCharacterId: string | null;
  streamingCharacterIdByChatId: Map<string, string>;
  typingCharacterName: string | null;
  generationPhaseByChatId: Map<string, string>;
  generationPhaseStartedAtByChatId: Map<string, number>;
  delayedCharacterInfo: DelayedCharacterInfo | null;
  perChatTyping: Map<string, string>;
  perChatDelayed: Map<string, DelayedCharacterInfo>;
  voiceNoteRecordingChatIds: Set<string>;
  generationFailures: Map<string, GenerationFailureState>;
  swipeIndex: Map<string, number>;
  shouldOpenSettings: boolean;
  shouldOpenWizard: boolean;
  shouldOpenWizardInShortcutMode: boolean;
  newChatSetupIntent: NewChatSetupIntent | null;
  pendingNewChatMode: ChatMode | null;
  inputDrafts: Map<string, string>;
  currentInput: string;
  unreadCounts: Map<string, number>;
  chatNotifications: Map<string, ChatNotification>;
  dismissedNotifications: Set<string>;
  gotoRequest: GotoMessageRequest | null;

  setActiveChat: (chat: Chat | null) => void;
  setActiveChatId: (id: string | null) => void;
  setMessages: (messages: Message[]) => void;
  addMessage: (message: Message) => void;
  updateLastMessage: (content: string) => void;
  setStreaming: (streaming: boolean, chatId?: string | null) => void;
  setAssistantPhase: (chatId: string, phase: AssistantPhase | "idle") => void;
  setAbortController: (chatId: string, controller: AbortController | null) => void;
  stopGeneration: () => void;
  appendStreamBuffer: (chunk: string, chatId?: string) => void;
  setStreamBuffer: (text: string, chatId?: string) => void;
  clearStreamBuffer: (chatId?: string) => void;
  appendThinkingBuffer: (chunk: string, chatId?: string) => void;
  setThinkingBuffer: (text: string, chatId?: string) => void;
  clearThinkingBuffer: (chatId?: string) => void;
  setRegenerateMessageId: (id: string | null, chatId?: string) => void;
  setStreamingCharacterId: (id: string | null, chatId?: string) => void;
  setTypingCharacterName: (name: string | null) => void;
  setDelayedCharacterInfo: (info: DelayedCharacterInfo | null) => void;
  setGenerationPhase: (chatId: string, phase: string | null) => void;
  setPerChatTyping: (chatId: string, name: string | null) => void;
  setPerChatDelayed: (chatId: string, info: DelayedCharacterInfo | null) => void;
  setVoiceNoteRecording: (chatId: string, recording: boolean) => void;
  setGenerationFailure: (chatId: string, failure: GenerationFailureState | null) => void;
  clearPerChatState: (chatId: string) => void;
  setSwipeIndex: (messageId: string, index: number) => void;
  setShouldOpenSettings: (v: boolean, chatId?: string) => void;
  setShouldOpenWizard: (v: boolean, chatId?: string) => void;
  setShouldOpenWizardInShortcutMode: (v: boolean, chatId?: string) => void;
  setNewChatSetupIntent: (intent: NewChatSetupIntent | null) => void;
  consumeNewChatSetupIntent: (chatId: string) => NewChatSetupIntent | null;
  setPendingNewChatMode: (mode: ChatMode | null) => void;
  setInputDraft: (chatId: string, text: string) => void;
  clearInputDraft: (chatId: string) => void;
  setCurrentInput: (text: string) => void;
  incrementUnread: (chatId: string) => void;
  clearUnread: (chatId: string) => void;
  hydrateUnread: (unread: UnreadHydrationItem[], knownChatIds?: string[]) => void;
  addNotification: (
    chatId: string,
    characterName: string,
    avatarUrl: string | null,
    avatarCrop?: AvatarCropValue | null,
  ) => void;
  dismissNotification: (chatId: string) => void;
  requestGotoMessage: (chatId: string, messageNumber: number) => void;
  clearGotoRequest: () => void;
  reset: () => void;
}

function createEmptyChatFields() {
  return {
    activeChatId: null as string | null,
    activeChat: null as Chat | null,
    messages: [] as Message[],
    isStreaming: false,
    streamingChatId: null as string | null,
    assistantPhaseByChatId: new Map<string, AssistantPhase>(),
    streamBuffer: "",
    streamBuffers: new Map<string, string>(),
    thinkingBuffer: "",
    thinkingBuffers: new Map<string, string>(),
    abortControllers: new Map<string, AbortController>(),
    regenerateMessageId: null as string | null,
    regenerateMessageIdByChatId: new Map<string, string>(),
    streamingCharacterId: null as string | null,
    streamingCharacterIdByChatId: new Map<string, string>(),
    typingCharacterName: null as string | null,
    generationPhaseByChatId: new Map<string, string>(),
    generationPhaseStartedAtByChatId: new Map<string, number>(),
    delayedCharacterInfo: null as DelayedCharacterInfo | null,
    perChatTyping: new Map<string, string>(),
    perChatDelayed: new Map<string, DelayedCharacterInfo>(),
    voiceNoteRecordingChatIds: new Set<string>(),
    generationFailures: new Map<string, GenerationFailureState>(),
    swipeIndex: new Map<string, number>(),
    shouldOpenSettings: false,
    shouldOpenWizard: false,
    shouldOpenWizardInShortcutMode: false,
    newChatSetupIntent: null as NewChatSetupIntent | null,
    pendingNewChatMode: null as ChatMode | null,
    inputDrafts: new Map<string, string>(),
    currentInput: "",
    unreadCounts: new Map<string, number>(),
    chatNotifications: new Map<string, ChatNotification>(),
    dismissedNotifications: new Set<string>(),
    gotoRequest: null as GotoMessageRequest | null,
  };
}

export const useChatStore = create<ChatState>()(
  subscribeWithSelector((set, get) => ({
    ...createEmptyChatFields(),
    activeChatId: loadActiveChatId(),
    inputDrafts: loadDrafts(),

    setActiveChat: (chat) => set({ activeChat: chat }),

    setActiveChatId: (id) => {
      set((state) => {
        const prev = state.activeChatId;
        const patch: Partial<ChatState> = {
          activeChatId: id,
          swipeIndex: new Map(),
        };

        if (!id) {
          patch.activeChat = null;
        }

        if (id) {
          if (state.unreadCounts.has(id)) {
            const nextUnread = new Map(state.unreadCounts);
            nextUnread.delete(id);
            patch.unreadCounts = nextUnread;
          }
          if (state.chatNotifications.has(id)) {
            const nextNotifications = new Map(state.chatNotifications);
            nextNotifications.delete(id);
            patch.chatNotifications = nextNotifications;
          }
          if (state.dismissedNotifications.has(id)) {
            const nextDismissed = new Set(state.dismissedNotifications);
            nextDismissed.delete(id);
            patch.dismissedNotifications = nextDismissed;
          }
        }

        if (id !== prev) {
          if (id) {
            const hasActiveGeneration = state.abortControllers.has(id);
            patch.typingCharacterName = state.perChatTyping.get(id) ?? null;
            patch.delayedCharacterInfo = state.perChatDelayed.get(id) ?? null;
            patch.isStreaming = hasActiveGeneration;
            patch.streamingChatId = hasActiveGeneration ? id : null;
            patch.streamBuffer = hasActiveGeneration ? (state.streamBuffers.get(id) ?? "") : "";
            patch.thinkingBuffer = hasActiveGeneration ? (state.thinkingBuffers.get(id) ?? "") : "";
            patch.regenerateMessageId = state.regenerateMessageIdByChatId.get(id) ?? null;
            patch.streamingCharacterId = state.streamingCharacterIdByChatId.get(id) ?? null;
          } else {
            patch.typingCharacterName = null;
            patch.delayedCharacterInfo = null;
            patch.isStreaming = false;
            patch.streamingChatId = null;
            patch.streamBuffer = "";
            patch.thinkingBuffer = "";
            patch.regenerateMessageId = null;
            patch.streamingCharacterId = null;
          }
        }

        return patch;
      });
      saveActiveChatId(id);
    },

    setMessages: (messages) => set({ messages }),

    addMessage: (message) =>
      set((state) => ({
        messages: [...state.messages, message],
      })),

    updateLastMessage: (content) =>
      set((state) => {
        if (state.messages.length === 0) return state;
        const next = [...state.messages];
        const last = next[next.length - 1]!;
        next[next.length - 1] = { ...last, content };
        return { messages: next };
      }),

    setStreaming: (streaming, chatId) =>
      set((state) => {
        if (streaming) {
          if (chatId && state.activeChatId && state.activeChatId !== chatId) return state;
          return { isStreaming: true, streamingChatId: chatId ?? state.activeChatId ?? null };
        }
        if (chatId && state.streamingChatId && state.streamingChatId !== chatId) return state;
        return { isStreaming: false, streamingChatId: null };
      }),

    setAssistantPhase: (chatId, phase) =>
      set((state) => {
        const current = state.assistantPhaseByChatId.get(chatId);
        if (phase === "idle") {
          if (current === undefined) return state;
          const next = new Map(state.assistantPhaseByChatId);
          next.delete(chatId);
          return { assistantPhaseByChatId: next };
        }
        if (current === phase) return state;
        const next = new Map(state.assistantPhaseByChatId);
        next.set(chatId, phase);
        return { assistantPhaseByChatId: next };
      }),

    setAbortController: (chatId, controller) =>
      set((state) => {
        const next = new Map(state.abortControllers);
        if (controller) {
          next.set(chatId, controller);
        } else {
          next.delete(chatId);
        }
        return { abortControllers: next };
      }),

    stopGeneration: () => {
      const { activeChatId, streamingChatId, abortControllers } = get();
      if (activeChatId) {
        const activeController = abortControllers.get(activeChatId);
        if (activeController) {
          activeController.abort();
          return;
        }
      }
      if (streamingChatId) {
        const streamingController = abortControllers.get(streamingChatId);
        if (streamingController) {
          streamingController.abort();
          return;
        }
      }
      for (const controller of abortControllers.values()) {
        if (!controller.signal.aborted) {
          controller.abort();
          return;
        }
      }
    },

    appendStreamBuffer: (chunk, chatId) =>
      set((state) => {
        const targetChatId = chatId ?? state.streamingChatId ?? state.activeChatId ?? "";
        if (!targetChatId) {
          return { streamBuffer: state.streamBuffer + chunk };
        }
        const nextText = (state.streamBuffers.get(targetChatId) ?? "") + chunk;
        const nextBuffers = new Map(state.streamBuffers);
        nextBuffers.set(targetChatId, nextText);
        return state.activeChatId === targetChatId
          ? { streamBuffers: nextBuffers, streamBuffer: nextText }
          : { streamBuffers: nextBuffers };
      }),

    setStreamBuffer: (text, chatId) =>
      set((state) => {
        const targetChatId = chatId ?? state.streamingChatId ?? state.activeChatId ?? "";
        if (!targetChatId) {
          return { streamBuffer: text };
        }
        const nextBuffers = new Map(state.streamBuffers);
        if (text) {
          nextBuffers.set(targetChatId, text);
        } else {
          nextBuffers.delete(targetChatId);
        }
        return state.activeChatId === targetChatId
          ? { streamBuffers: nextBuffers, streamBuffer: text }
          : { streamBuffers: nextBuffers };
      }),

    clearStreamBuffer: (chatId) =>
      set((state) => {
        const targetChatId = chatId ?? state.streamingChatId ?? state.activeChatId ?? "";
        if (!targetChatId) {
          return { streamBuffer: "", streamBuffers: new Map() };
        }
        const nextBuffers = new Map(state.streamBuffers);
        nextBuffers.delete(targetChatId);
        return state.activeChatId === targetChatId
          ? { streamBuffers: nextBuffers, streamBuffer: "" }
          : { streamBuffers: nextBuffers };
      }),

    appendThinkingBuffer: (chunk, chatId) =>
      set((state) => {
        const targetChatId = chatId ?? state.streamingChatId ?? state.activeChatId ?? "";
        if (!targetChatId) {
          return { thinkingBuffer: state.thinkingBuffer + chunk };
        }
        const nextText = (state.thinkingBuffers.get(targetChatId) ?? "") + chunk;
        const nextBuffers = new Map(state.thinkingBuffers);
        nextBuffers.set(targetChatId, nextText);
        return state.activeChatId === targetChatId
          ? { thinkingBuffers: nextBuffers, thinkingBuffer: nextText }
          : { thinkingBuffers: nextBuffers };
      }),

    setThinkingBuffer: (text, chatId) =>
      set((state) => {
        const targetChatId = chatId ?? state.streamingChatId ?? state.activeChatId ?? "";
        if (!targetChatId) {
          return { thinkingBuffer: text };
        }
        const nextBuffers = new Map(state.thinkingBuffers);
        if (text) {
          nextBuffers.set(targetChatId, text);
        } else {
          nextBuffers.delete(targetChatId);
        }
        return state.activeChatId === targetChatId
          ? { thinkingBuffers: nextBuffers, thinkingBuffer: text }
          : { thinkingBuffers: nextBuffers };
      }),

    clearThinkingBuffer: (chatId) =>
      set((state) => {
        const targetChatId = chatId ?? state.streamingChatId ?? state.activeChatId ?? "";
        if (!targetChatId) {
          return { thinkingBuffer: "", thinkingBuffers: new Map() };
        }
        const nextBuffers = new Map(state.thinkingBuffers);
        nextBuffers.delete(targetChatId);
        return state.activeChatId === targetChatId
          ? { thinkingBuffers: nextBuffers, thinkingBuffer: "" }
          : { thinkingBuffers: nextBuffers };
      }),

    setRegenerateMessageId: (id, chatId) =>
      set((state) => {
        const targetChatId = chatId ?? state.streamingChatId ?? state.activeChatId ?? "";
        if (!targetChatId) {
          return { regenerateMessageId: id };
        }
        const nextMap = new Map(state.regenerateMessageIdByChatId);
        if (id) {
          nextMap.set(targetChatId, id);
        } else {
          nextMap.delete(targetChatId);
        }
        return state.activeChatId === targetChatId
          ? { regenerateMessageIdByChatId: nextMap, regenerateMessageId: id }
          : { regenerateMessageIdByChatId: nextMap };
      }),

    setStreamingCharacterId: (id, chatId) =>
      set((state) => {
        const targetChatId = chatId ?? state.streamingChatId ?? state.activeChatId ?? "";
        if (!targetChatId) {
          return { streamingCharacterId: id };
        }
        const nextMap = new Map(state.streamingCharacterIdByChatId);
        if (id) {
          nextMap.set(targetChatId, id);
        } else {
          nextMap.delete(targetChatId);
        }
        return state.activeChatId === targetChatId
          ? { streamingCharacterIdByChatId: nextMap, streamingCharacterId: id }
          : { streamingCharacterIdByChatId: nextMap };
      }),

    setTypingCharacterName: (name) => set({ typingCharacterName: name, delayedCharacterInfo: null }),

    setDelayedCharacterInfo: (info) => set({ delayedCharacterInfo: info, typingCharacterName: null }),

    setGenerationPhase: (chatId, phase) =>
      set((state) => {
        const current = state.generationPhaseByChatId.get(chatId) ?? null;
        const normalized = phase || null;
        if (current === normalized) return state;
        const nextPhases = new Map(state.generationPhaseByChatId);
        const nextStartedAt = new Map(state.generationPhaseStartedAtByChatId);
        if (normalized) {
          nextPhases.set(chatId, normalized);
          nextStartedAt.set(chatId, Date.now());
        } else {
          nextPhases.delete(chatId);
          nextStartedAt.delete(chatId);
        }
        return {
          generationPhaseByChatId: nextPhases,
          generationPhaseStartedAtByChatId: nextStartedAt,
        };
      }),

    setPerChatTyping: (chatId, name) =>
      set((state) => {
        const nextTyping = new Map(state.perChatTyping);
        if (name) {
          nextTyping.set(chatId, name);
          if (state.perChatDelayed.has(chatId)) {
            const nextDelayed = new Map(state.perChatDelayed);
            nextDelayed.delete(chatId);
            return { perChatTyping: nextTyping, perChatDelayed: nextDelayed };
          }
        } else {
          nextTyping.delete(chatId);
        }
        return { perChatTyping: nextTyping };
      }),

    setPerChatDelayed: (chatId, info) =>
      set((state) => {
        const nextDelayed = new Map(state.perChatDelayed);
        if (info) {
          nextDelayed.set(chatId, info);
          if (state.perChatTyping.has(chatId)) {
            const nextTyping = new Map(state.perChatTyping);
            nextTyping.delete(chatId);
            return { perChatDelayed: nextDelayed, perChatTyping: nextTyping };
          }
        } else {
          nextDelayed.delete(chatId);
        }
        return { perChatDelayed: nextDelayed };
      }),

    setVoiceNoteRecording: (chatId, recording) =>
      set((state) => {
        const has = state.voiceNoteRecordingChatIds.has(chatId);
        if (recording === has) return state;
        const next = new Set(state.voiceNoteRecordingChatIds);
        if (recording) {
          next.add(chatId);
        } else {
          next.delete(chatId);
        }
        return { voiceNoteRecordingChatIds: next };
      }),

    setGenerationFailure: (chatId, failure) =>
      set((state) => {
        const next = new Map(state.generationFailures);
        if (failure) {
          next.set(chatId, failure);
        } else {
          next.delete(chatId);
        }
        return { generationFailures: next };
      }),

    clearPerChatState: (chatId) =>
      set((state) => {
        const nextTyping = new Map(state.perChatTyping);
        nextTyping.delete(chatId);
        const nextDelayed = new Map(state.perChatDelayed);
        nextDelayed.delete(chatId);
        const nextThinking = new Map(state.thinkingBuffers);
        nextThinking.delete(chatId);
        return {
          perChatTyping: nextTyping,
          perChatDelayed: nextDelayed,
          thinkingBuffers: nextThinking,
          ...(state.activeChatId === chatId ? { thinkingBuffer: "" } : {}),
        };
      }),

    setSwipeIndex: (messageId, index) =>
      set((state) => {
        const next = new Map(state.swipeIndex);
        next.set(messageId, index);
        return { swipeIndex: next };
      }),

    setShouldOpenSettings: (v, chatId) =>
      set((state) => ({
        shouldOpenSettings: v,
        newChatSetupIntent: v
          ? chatId
            ? {
                chatId,
                openSettings: true,
                openWizard: state.newChatSetupIntent?.chatId === chatId ? state.newChatSetupIntent.openWizard : false,
                shortcutMode:
                  state.newChatSetupIntent?.chatId === chatId ? state.newChatSetupIntent.shortcutMode : false,
              }
            : state.newChatSetupIntent
          : null,
      })),

    setShouldOpenWizard: (v, chatId) =>
      set((state) => ({
        shouldOpenWizard: v,
        newChatSetupIntent: v
          ? chatId
            ? {
                chatId,
                openSettings:
                  state.newChatSetupIntent?.chatId === chatId ? state.newChatSetupIntent.openSettings : true,
                openWizard: true,
                shortcutMode:
                  state.newChatSetupIntent?.chatId === chatId ? state.newChatSetupIntent.shortcutMode : false,
              }
            : state.newChatSetupIntent
          : state.newChatSetupIntent
            ? { ...state.newChatSetupIntent, openWizard: false }
            : null,
      })),

    setShouldOpenWizardInShortcutMode: (v, chatId) =>
      set((state) => ({
        shouldOpenWizardInShortcutMode: v,
        newChatSetupIntent: v
          ? chatId
            ? {
                chatId,
                openSettings:
                  state.newChatSetupIntent?.chatId === chatId ? state.newChatSetupIntent.openSettings : true,
                openWizard: state.newChatSetupIntent?.chatId === chatId ? state.newChatSetupIntent.openWizard : true,
                shortcutMode: true,
              }
            : state.newChatSetupIntent
          : state.newChatSetupIntent
            ? { ...state.newChatSetupIntent, shortcutMode: false }
            : null,
      })),

    setNewChatSetupIntent: (intent) => set({ newChatSetupIntent: intent }),

    consumeNewChatSetupIntent: (chatId) => {
      const intent = get().newChatSetupIntent;
      if (!intent || intent.chatId !== chatId) return null;
      set({
        newChatSetupIntent: null,
        shouldOpenSettings: false,
        shouldOpenWizard: false,
        shouldOpenWizardInShortcutMode: false,
      });
      return intent;
    },

    setPendingNewChatMode: (mode) => set({ pendingNewChatMode: mode }),

    setInputDraft: (chatId, text) =>
      set((state) => {
        const next = new Map(state.inputDrafts);
        if (text) {
          next.set(chatId, text);
        } else {
          next.delete(chatId);
        }
        saveDrafts(next);
        return { inputDrafts: next };
      }),

    clearInputDraft: (chatId) =>
      set((state) => {
        if (!state.inputDrafts.has(chatId)) return state;
        const next = new Map(state.inputDrafts);
        next.delete(chatId);
        saveDrafts(next);
        return { inputDrafts: next };
      }),

    setCurrentInput: (text) => set({ currentInput: text }),

    incrementUnread: (chatId) =>
      set((state) => {
        const next = new Map(state.unreadCounts);
        next.set(chatId, (next.get(chatId) ?? 0) + 1);
        return { unreadCounts: next };
      }),

    clearUnread: (chatId) =>
      set((state) => {
        const patch: Partial<ChatState> = {};
        if (state.unreadCounts.has(chatId)) {
          const nextUnread = new Map(state.unreadCounts);
          nextUnread.delete(chatId);
          patch.unreadCounts = nextUnread;
        }
        if (state.chatNotifications.has(chatId)) {
          const nextNotifications = new Map(state.chatNotifications);
          nextNotifications.delete(chatId);
          patch.chatNotifications = nextNotifications;
        }
        if (state.dismissedNotifications.has(chatId)) {
          const nextDismissed = new Set(state.dismissedNotifications);
          nextDismissed.delete(chatId);
          patch.dismissedNotifications = nextDismissed;
        }
        return Object.keys(patch).length > 0 ? patch : state;
      }),

    hydrateUnread: (unread, knownChatIds) =>
      set((state) => {
        const nextUnread = new Map(state.unreadCounts);
        const nextNotifications = new Map(state.chatNotifications);
        const serverChatIds = new Set<string>();

        for (const item of unread) {
          if (item.count <= 0 || state.activeChatId === item.chatId) continue;
          serverChatIds.add(item.chatId);
          nextUnread.set(item.chatId, item.count);
          if (!state.dismissedNotifications.has(item.chatId)) {
            const prev = nextNotifications.get(item.chatId);
            nextNotifications.set(item.chatId, {
              chatId: item.chatId,
              characterName: item.characterName,
              avatarUrl: item.avatarUrl,
              avatarCrop: item.avatarCrop !== undefined ? item.avatarCrop : (prev?.avatarCrop ?? null),
              count: item.count,
            });
          }
        }

        if (knownChatIds) {
          const known = new Set(knownChatIds);
          for (const chatId of Array.from(nextUnread.keys())) {
            if (!known.has(chatId) || !serverChatIds.has(chatId)) {
              nextUnread.delete(chatId);
            }
          }
          for (const chatId of Array.from(nextNotifications.keys())) {
            if (!known.has(chatId) || !serverChatIds.has(chatId)) {
              nextNotifications.delete(chatId);
            }
          }
        }

        return {
          unreadCounts: nextUnread,
          chatNotifications: nextNotifications,
        };
      }),

    addNotification: (chatId, characterName, avatarUrl, avatarCrop) =>
      set((state) => {
        if (state.activeChatId === chatId || state.dismissedNotifications.has(chatId)) return state;
        const next = new Map(state.chatNotifications);
        const prev = next.get(chatId);
        next.set(chatId, {
          chatId,
          characterName,
          avatarUrl,
          avatarCrop: avatarCrop !== undefined ? avatarCrop : (prev?.avatarCrop ?? null),
          count: (prev?.count ?? 0) + 1,
        });
        return { chatNotifications: next };
      }),

    dismissNotification: (chatId) =>
      set((state) => {
        const nextNotifications = new Map(state.chatNotifications);
        nextNotifications.delete(chatId);
        const nextDismissed = new Set(state.dismissedNotifications);
        nextDismissed.add(chatId);
        return {
          chatNotifications: nextNotifications,
          dismissedNotifications: nextDismissed,
        };
      }),

    requestGotoMessage: (chatId, messageNumber) =>
      set((state) => ({
        gotoRequest: {
          chatId,
          messageNumber,
          token: (state.gotoRequest?.token ?? 0) + 1,
        },
      })),

    clearGotoRequest: () => set({ gotoRequest: null }),

    reset: () => {
      for (const controller of get().abortControllers.values()) {
        if (!controller.signal.aborted) {
          controller.abort();
        }
      }
      set(createEmptyChatFields());
      if (typeof localStorage !== "undefined") {
        try {
          localStorage.removeItem(ACTIVE_CHAT_STORAGE_KEY);
          localStorage.removeItem(INPUT_DRAFTS_STORAGE_KEY);
        } catch (error) {
          notifyDraftPersistenceFailure("conversation state", "clear", error);
        }
      }
    },
  })),
);
