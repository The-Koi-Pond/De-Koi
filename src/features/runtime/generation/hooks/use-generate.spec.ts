// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { chatKeys } from "../../../catalog/chats/index";
import { chatCommandApi } from "../../../../shared/api/chat-command-api";
import { generationRunnerApi } from "../../../../shared/api/generation-runner-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { getRecentClientDiagnostics } from "../../../../shared/lib/client-diagnostics";
import { CHAT_SCROLL_TO_BOTTOM_EVENT, type ChatScrollToBottomDetail } from "../../../../shared/lib/chat-scroll-events";
import { MUSIC_PLAYBACK_EVENT, type MusicPlaybackEventDetail } from "../../../../shared/lib/music-playback-events";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../shared/stores/ui.store";
import {
  generateAndApplyBackgroundRequest,
  handleGenerationDiagnosticEvent,
  handleSceneCreatedGenerationEvent,
  isTrackerPatchRetryRequest,
  notifyOffChatAssistantMessage,
  isReportedGenerationFailure,
  runGenerationWithUi,
  runReplyOnRunner,
  showAgentWarningToast,
  type GenerateArgs,
} from "./use-generate";
import { markMessageSentDuringReply } from "../lib/sent-during-reply";
import type { AgentResult } from "../../../../engine/contracts/types/agent";
import type { Chat, Message, StreamEvent } from "../../../../engine/contracts/types/chat";

const notificationMocks = vi.hoisted(() => ({
  showLocalChatNotification: vi.fn(async () => true),
}));
const notificationSoundMocks = vi.hoisted(() => ({
  playNotificationPing: vi.fn(),
}));
const worldStateApiMocks = vi.hoisted(() => ({
  get: vi.fn(async () => null),
}));

vi.mock("../../../../shared/lib/local-notifications", () => notificationMocks);
vi.mock("../../../../shared/lib/notification-sound", () => notificationSoundMocks);
vi.mock("../../world-state/index", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../world-state/index")>();
  return {
    ...actual,
    worldStateApi: {
      ...actual.worldStateApi,
      get: worldStateApiMocks.get,
    },
  };
});

vi.mock("sonner", () => {
  const base = vi.fn();
  return {
    toast: Object.assign(base, {
      error: vi.fn(),
      info: vi.fn(),
      success: vi.fn(),
      warning: vi.fn(),
    }),
  };
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  window.localStorage.clear();
  useChatStore.getState().reset();
  useUIStore.getState().setEnableStreaming(true);
  useUIStore.getState().setStreamingSpeed(50);
});

describe("off-chat assistant notifications", () => {
  it("shows the local notification with chat identity for Roleplay messages", async () => {
    const queryClient = new QueryClient();
    const chat = { id: "roleplay-chat", mode: "roleplay", metadata: {} } as Chat;
    queryClient.setQueryData(chatKeys.detail(chat.id), chat);
    vi.spyOn(chatCommandApi, "markAutonomousUnread").mockResolvedValue(chat);
    useChatStore.setState({ activeChatId: "other-chat" });
    useUIStore.setState({
      conversationBrowserNotifications: true,
      rpNotificationSound: false,
    });

    await notifyOffChatAssistantMessage(queryClient, chat.id, {
      id: "assistant-message",
      chatId: chat.id,
      role: "assistant",
      characterId: null,
      content: "A quiet reply",
      createdAt: new Date().toISOString(),
      extra: {},
    });

    expect(notificationMocks.showLocalChatNotification).toHaveBeenCalledWith({
      enabled: true,
      chatId: "roleplay-chat",
      characterName: "Someone",
      tag: "marinara-roleplay-roleplay-chat",
    });
    expect(notificationSoundMocks.playNotificationPing).not.toHaveBeenCalled();
  });

  it("does not use the Roleplay sound toggle for Conversation messages", async () => {
    const queryClient = new QueryClient();
    const chat = { id: "conversation-chat", mode: "conversation", metadata: {} } as Chat;
    queryClient.setQueryData(chatKeys.detail(chat.id), chat);
    vi.spyOn(chatCommandApi, "markAutonomousUnread").mockResolvedValue(chat);
    useChatStore.setState({ activeChatId: "other-chat" });
    useUIStore.setState({
      conversationBrowserNotifications: true,
      convoNotificationSound: false,
      rpNotificationSound: true,
    });

    await notifyOffChatAssistantMessage(queryClient, chat.id, {
      id: "assistant-message",
      chatId: chat.id,
      role: "assistant",
      characterId: null,
      content: "A quiet reply",
      createdAt: new Date().toISOString(),
      extra: {},
    });

    expect(notificationSoundMocks.playNotificationPing).not.toHaveBeenCalled();
    expect(notificationMocks.showLocalChatNotification).toHaveBeenCalledWith(
      expect.objectContaining({ chatId: "conversation-chat" }),
    );
  });
});

function backgroundResult(generate: Record<string, unknown>): AgentResult {
  return {
    agentId: "background-agent",
    agentType: "background",
    type: "background_change",
    success: true,
    data: {
      chosen: null,
      generate,
    },
  } as AgentResult;
}

describe("generateAndApplyBackgroundRequest", () => {
  it("quietly skips an optional generated background when no image connection exists", async () => {
    await expect(
      generateAndApplyBackgroundRequest(
        "chat-1",
        backgroundResult({
          location: "Moonlit Archive",
          prompt: "Wide background of a moonlit archive, empty, no characters.",
        }),
        {
          storage: {
            async get() {
              return null;
            },
            async list() {
              return [];
            },
          } as never,
          backgrounds: { upload: vi.fn() } as never,
          image: { generate: vi.fn() } as never,
          showChoice: vi.fn(),
        },
      ),
    ).resolves.toBeNull();
  });

  it("executes valid background-agent generate requests and applies the uploaded background", async () => {
    const imageGenerate = vi.fn();
    const image = {
      generate: async <T = unknown>(input: Record<string, unknown>): Promise<T> => {
        imageGenerate(input);
        return {
          base64: "iVBORw0KGgo=",
          mimeType: "image/png",
          ext: "png",
        } as T;
      },
    };
    const upload = vi.fn();
    const backgrounds = {
      upload: async <T = unknown>(file: File): Promise<T> => {
        upload(file);
        return {
          filename: file.name,
          url: "asset://generated",
        } as T;
      },
    };
    const showChoice = vi.fn(async () => undefined);
    const updateChatIfUnchanged = vi.fn(async () => ({ updated: true, chat: {} }));

    const chosen = await generateAndApplyBackgroundRequest(
      "chat-1",
      backgroundResult({
        location: "Moonlit Archive",
        prompt: "Wide background of a moonlit archive, empty, no characters.",
        reason: "No listed background matches the new location.",
      }),
      {
        storage: {
          async get(entity: string) {
            if (entity === "agents") return { settings: { imageConnectionId: "image-conn" } };
            if (entity === "chats") return { metadata: {} };
            return null;
          },
          async list() {
            return [];
          },
          updateChatIfUnchanged,
        } as never,
        backgrounds,
        image,
        showChoice,
      },
    );

    expect(imageGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        connectionId: "image-conn",
        kind: "background",
        prompt: "Wide background of a moonlit archive, empty, no characters.",
        width: 1280,
        height: 720,
      }),
    );
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0]?.[0].name).toBe("moonlit-archive.png");
    // Saved only if the chat still has no background, then shown.
    expect(updateChatIfUnchanged).toHaveBeenCalledWith(
      "chat-1",
      { metadata: { background: null } },
      { metadata: { background: "moonlit-archive.png" } },
    );
    expect(showChoice).toHaveBeenCalledWith("chat-1", "moonlit-archive.png");
    expect(chosen).toBe("moonlit-archive.png");
  });

  it("ignores malformed generate payloads without calling providers", async () => {
    const imageGenerate = vi.fn();
    const upload = vi.fn();
    const image = {
      generate: async <T = unknown>(input: Record<string, unknown>): Promise<T> => {
        imageGenerate(input);
        return undefined as T;
      },
    };
    const backgrounds = {
      upload: async <T = unknown>(file: File): Promise<T> => {
        upload(file);
        return undefined as T;
      },
    };
    const showChoice = vi.fn();

    const chosen = await generateAndApplyBackgroundRequest("chat-1", backgroundResult({ location: "Nowhere" }), {
      storage: {
        async get() {
          return null;
        },
        async list() {
          return [];
        },
      } as never,
      backgrounds,
      image,
      showChoice,
    });

    expect(chosen).toBeNull();
    expect(imageGenerate).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(showChoice).not.toHaveBeenCalled();
  });

  it("does not generate over a background that is already set", async () => {
    const imageGenerate = vi.fn();
    const upload = vi.fn();
    const showChoice = vi.fn();

    const chosen = await generateAndApplyBackgroundRequest(
      "chat-1",
      backgroundResult({
        location: "Moonlit Archive",
        prompt: "Wide background of a moonlit archive, empty, no characters.",
      }),
      {
        storage: {
          async get(entity: string) {
            if (entity === "chats") return { metadata: { background: "library/castle.png" } };
            if (entity === "agents") return { settings: { imageConnectionId: "image-conn" } };
            return null;
          },
          async list() {
            return [];
          },
        } as never,
        backgrounds: { upload: upload as never },
        image: { generate: imageGenerate as never },
        showChoice,
      },
    );

    expect(chosen).toBeNull();
    expect(imageGenerate).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(showChoice).not.toHaveBeenCalled();
  });

  it("removes the uploaded background when it can't be applied, so the library keeps no orphan", async () => {
    const remove = vi.fn(async () => undefined);
    const showChoice = vi.fn();

    await expect(
      generateAndApplyBackgroundRequest(
        "chat-1",
        backgroundResult({
          location: "Moonlit Archive",
          prompt: "Wide background of a moonlit archive, empty, no characters.",
        }),
        {
          storage: {
            async get(entity: string) {
              if (entity === "agents") return { settings: { imageConnectionId: "image-conn" } };
              if (entity === "chats") return { metadata: {} };
              return null;
            },
            async list() {
              return [];
            },
            async updateChatIfUnchanged() {
              throw new Error("chat save failed");
            },
          } as never,
          backgrounds: {
            upload: async <T = unknown>(file: File): Promise<T> => ({ filename: file.name }) as T,
            delete: remove as never,
          },
          image: { generate: async () => ({ base64: "iVBORw0KGgo=", mimeType: "image/png", ext: "png" }) } as never,
          showChoice,
        },
      ),
    ).rejects.toThrow("chat save failed");
    expect(remove).toHaveBeenCalledWith("moonlit-archive.png");
    expect(showChoice).not.toHaveBeenCalled();
  });

  it("keeps the background another client set first and removes its own upload", async () => {
    const remove = vi.fn(async () => undefined);
    const showChoice = vi.fn();
    // Both clients read an empty chat; the other one's conditional save landed first.
    const updateChatIfUnchanged = vi.fn(async () => ({
      updated: false,
      chat: { metadata: { background: "rainy-pier.png" } },
    }));

    const chosen = await generateAndApplyBackgroundRequest(
      "chat-1",
      backgroundResult({
        location: "Moonlit Archive",
        prompt: "Wide background of a moonlit archive, empty, no characters.",
      }),
      {
        storage: {
          async get(entity: string) {
            if (entity === "agents") return { settings: { imageConnectionId: "image-conn" } };
            if (entity === "chats") return { metadata: {} };
            return null;
          },
          async list() {
            return [];
          },
          updateChatIfUnchanged,
        } as never,
        backgrounds: {
          upload: async <T = unknown>(file: File): Promise<T> =>
            ({ filename: "moonlit-archive-1.png", name: file.name }) as T,
          delete: remove as never,
        },
        image: { generate: async () => ({ base64: "iVBORw0KGgo=", mimeType: "image/png", ext: "png" }) } as never,
        showChoice,
      },
    );

    expect(chosen).toBeNull();
    expect(remove).toHaveBeenCalledWith("moonlit-archive-1.png");
    expect(showChoice).not.toHaveBeenCalled();
  });

  it("does not apply a generated background when one is selected during generation", async () => {
    let backgroundWasSelected = false;
    const upload = vi.fn();
    const showChoice = vi.fn();
    const imageGenerate = vi.fn(async () => {
      backgroundWasSelected = true;
      return { base64: "iVBORw0KGgo=", mimeType: "image/png", ext: "png" };
    });

    const chosen = await generateAndApplyBackgroundRequest(
      "chat-1",
      backgroundResult({
        location: "Moonlit Archive",
        prompt: "Wide background of a moonlit archive, empty, no characters.",
      }),
      {
        storage: {
          async get(entity: string) {
            if (entity === "chats") {
              return { metadata: backgroundWasSelected ? { background: "library/castle.png" } : {} };
            }
            if (entity === "agents") return { settings: { imageConnectionId: "image-conn" } };
            return null;
          },
          async list() {
            return [];
          },
        } as never,
        backgrounds: { upload: upload as never },
        image: { generate: imageGenerate as never },
        showChoice,
      },
    );

    expect(chosen).toBeNull();
    expect(imageGenerate).toHaveBeenCalledTimes(1);
    expect(upload).not.toHaveBeenCalled();
    expect(showChoice).not.toHaveBeenCalled();
  });
});

describe("handleGenerationDiagnosticEvent", () => {
  it("records generation timing diagnostics for troubleshooting", () => {
    handleGenerationDiagnosticEvent({
      kind: "timing",
      name: "assemble-prompt",
      durationMs: 42,
      chatId: "chat-1",
      chatMode: "roleplay",
      groupChatMode: "merged",
      characterCount: 3,
      targetCharacterId: null,
      messageCount: 12,
      promptMessageCount: 8,
    });

    expect(getRecentClientDiagnostics()[0]).toEqual(
      expect.objectContaining({
        level: "info",
        source: "generation-timing",
        message: "assemble-prompt completed in 42ms",
        details: expect.objectContaining({
          chatId: "chat-1",
          chatMode: "roleplay",
          groupChatMode: "merged",
          characterCount: 3,
          messageCount: 12,
          promptMessageCount: 8,
        }),
      }),
    );
  });
});
describe("isTrackerPatchRetryRequest", () => {
  it("only classifies retry requests for agents that should return tracker patches", () => {
    expect(isTrackerPatchRetryRequest(["world-state", "character-tracker", "persona-stats", "custom-tracker"])).toBe(
      true,
    );
    expect(isTrackerPatchRetryRequest(["background"])).toBe(false);
    expect(isTrackerPatchRetryRequest(["expression"])).toBe(false);
    expect(isTrackerPatchRetryRequest(["quest"])).toBe(false);
    expect(isTrackerPatchRetryRequest(["world-state", "background"])).toBe(false);
    expect(isTrackerPatchRetryRequest([])).toBe(false);
  });
});

describe("showAgentWarningToast", () => {
  it("opens the affected connection from an actionable missing-embedding warning and dedupes it for the session", () => {
    const warning = {
      code: "memory_embedding_unavailable",
      severity: "warning",
      message: "Memory is matching by keywords.",
      agentNames: [],
      connectionId: "conn-memory",
      connectionName: "Memory connection",
      reason: "missing_model",
    };

    showAgentWarningToast(warning, new Set(), { chatId: "chat-memory" });
    showAgentWarningToast(warning, new Set(), { chatId: "chat-memory" });

    expect(vi.mocked(toast.info)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast.warning)).not.toHaveBeenCalled();
    const options = vi.mocked(toast.info).mock.calls[0]?.[1] as
      { action?: { label?: string; onClick?: () => void } } | undefined;
    expect(options?.action?.label).toBe("Open Connections");
    options?.action?.onClick?.();
    expect(useUIStore.getState()).toMatchObject({
      rightPanelOpen: true,
      rightPanel: "connections",
      connectionDetailId: "conn-memory",
    });
  });

  it("shows image delivery warnings as visible toasts", () => {
    showAgentWarningToast(
      {
        code: "image_attachment_delivery",
        severity: "warning",
        message: "large.png could not be delivered to the model.",
        agentNames: [],
      },
      new Set(),
    );

    expect(vi.mocked(toast.warning)).toHaveBeenCalledWith(
      "large.png could not be delivered to the model.",
      expect.objectContaining({ duration: 10_000 }),
    );
  });

  it("dismisses default agent connection warnings per connection key", () => {
    const firstWarning = {
      code: "default_agent_connection_active",
      severity: "warning",
      message: "One agent is using the default agent connection.",
      agentNames: ["One"],
      connectionId: "conn-paid",
      connectionName: "Paid API",
      model: "gpt-paid",
      dismissalKey: "default_agent_connection_active:conn-paid",
    };
    const otherWarning = {
      ...firstWarning,
      message: "Two agent is using the other default agent connection.",
      connectionId: "conn-other",
      connectionName: "Other API",
      dismissalKey: "default_agent_connection_active:conn-other",
    };

    showAgentWarningToast(firstWarning, new Set());
    const options = vi.mocked(toast.warning).mock.calls[0]?.[1] as
      { action?: { label?: string; onClick?: () => void } } | undefined;
    expect(options?.action?.label).toBe("Don't warn again");

    options?.action?.onClick?.();
    showAgentWarningToast(firstWarning, new Set());
    showAgentWarningToast(otherWarning, new Set());

    expect(vi.mocked(toast.warning)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(toast.warning).mock.calls[1]?.[0]).toBe(otherWarning.message);
  });
});
describe("runGenerationWithUi", () => {
  it("answers a message the user sent while the reply was being written", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-sent-during-reply";
    queryClient.setQueryData(chatKeys.detail(chatId), { id: chatId, mode: "conversation", metadata: {} } as Chat);
    const message = (id: string, role: string, answers?: string) =>
      ({
        id,
        chatId,
        role,
        characterId: role === "assistant" ? "char-1" : null,
        content: id,
        activeSwipeIndex: 0,
        createdAt: "2026-11-05T19:27:35.000Z",
        extra: answers ? { answersUserVersion: { messageId: answers, index: 0 } } : {},
      }) as Message;
    // u2 came in while r1 (answering u1) was being written; r2 is the follow-up that answers it.
    const stored = [message("u1", "user"), message("u2", "user"), message("r1", "assistant", "u1")];
    const listMessages = vi.spyOn(storageApi, "listChatMessages").mockImplementation(async () => [...stored] as never);
    const calls: GenerateArgs[] = [];
    let followUpDone!: () => void;
    const followUpFinished = new Promise<void>((resolve) => {
      followUpDone = resolve;
    });
    async function* stream(args: GenerateArgs): AsyncGenerator<StreamEvent> {
      calls.push(args);
      if (calls.length === 1) {
        markMessageSentDuringReply(chatId);
        yield { type: "assistant_message", data: stored[2] } as StreamEvent;
      } else {
        stored.push(message("r2", "assistant", "u2"));
        yield { type: "assistant_message", data: stored[3] } as StreamEvent;
        followUpDone();
      }
      yield { type: "done" } as StreamEvent;
    }

    try {
      await runGenerationWithUi(queryClient, { chatId, userMessage: "u1" }, stream);
      await followUpFinished;
      await vi.waitFor(() => expect(useChatStore.getState().abortControllers.has(chatId)).toBe(false));
      expect(calls).toHaveLength(2);
      expect(calls[1]).toEqual({ chatId, connectionId: null });
      // The follow-up answered u2, so nothing else runs.
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(calls).toHaveLength(2);
    } finally {
      listMessages.mockRestore();
      queryClient.clear();
    }
  });

  it("answers a message sent during a reattached reply with a new reply, not by following the old job again", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-sent-during-reattached-reply";
    queryClient.setQueryData(chatKeys.detail(chatId), { id: chatId, mode: "conversation", metadata: {} } as Chat);
    const message = (id: string, role: string, answers?: string) =>
      ({
        id,
        chatId,
        role,
        characterId: role === "assistant" ? "char-1" : null,
        content: id,
        activeSwipeIndex: 0,
        createdAt: "2026-12-17T10:00:00.000Z",
        extra: answers ? { answersUserVersion: { messageId: answers, index: 0 } } : {},
      }) as Message;
    const stored = [message("u1", "user"), message("u2", "user"), message("r1", "assistant", "u1")];
    const listMessages = vi.spyOn(storageApi, "listChatMessages").mockImplementation(async () => [...stored] as never);
    let reattachCalls = 0;
    const nextTurnCalls: GenerateArgs[] = [];
    let followUpDone!: () => void;
    const followUpFinished = new Promise<void>((resolve) => {
      followUpDone = resolve;
    });
    // The job the tab reattached to: following it again would replay r1.
    async function* reattached(): AsyncGenerator<StreamEvent> {
      reattachCalls += 1;
      markMessageSentDuringReply(chatId);
      yield { type: "assistant_message", data: stored[2] } as StreamEvent;
      yield { type: "done" } as StreamEvent;
    }
    async function* nextTurn(args: GenerateArgs): AsyncGenerator<StreamEvent> {
      nextTurnCalls.push(args);
      stored.push(message("r2", "assistant", "u2"));
      yield { type: "assistant_message", data: stored[3] } as StreamEvent;
      followUpDone();
      yield { type: "done" } as StreamEvent;
    }

    try {
      await runGenerationWithUi(queryClient, { chatId, connectionId: null }, reattached, {
        nextTurnStreamFactory: nextTurn,
      });
      await followUpFinished;
      await vi.waitFor(() => expect(useChatStore.getState().abortControllers.has(chatId)).toBe(false));
      expect(reattachCalls).toBe(1);
      expect(nextTurnCalls).toEqual([{ chatId, connectionId: null }]);
    } finally {
      listMessages.mockRestore();
      queryClient.clear();
    }
  });

  it("leaves a message sent during a failed reply for the Retry button", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-sent-during-failed-reply";
    queryClient.setQueryData(chatKeys.detail(chatId), { id: chatId, mode: "conversation", metadata: {} } as Chat);
    const listMessages = vi.spyOn(storageApi, "listChatMessages");
    let calls = 0;
    // eslint-disable-next-line require-yield
    async function* stream(): AsyncGenerator<StreamEvent> {
      calls += 1;
      markMessageSentDuringReply(chatId);
      throw new Error("Provider returned reasoning but no final assistant text.");
    }

    try {
      await expect(runGenerationWithUi(queryClient, { chatId }, stream)).rejects.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(calls).toBe(1);
      expect(listMessages).not.toHaveBeenCalled();
    } finally {
      listMessages.mockRestore();
      queryClient.clear();
    }
  });

  it("keeps a saved assistant reply visible when an older timeline request finishes late", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-late-timeline-response";
    const existingMessage = {
      id: "message-before-reply",
      chatId,
      role: "user",
      characterId: null,
      content: "Are you there?",
      activeSwipeIndex: 0,
      createdAt: "2026-08-10T00:00:00.000Z",
      extra: {},
    } as Message;
    const savedReply = {
      id: "assistant-saved-reply",
      chatId,
      role: "assistant",
      characterId: "char-1",
      content: "I am here.",
      activeSwipeIndex: 0,
      createdAt: "2026-08-10T00:00:01.000Z",
      extra: {},
    } as Message;
    queryClient.setQueryData(chatKeys.detail(chatId), {
      id: chatId,
      mode: "conversation",
      metadata: {},
    } as Chat);
    queryClient.setQueryData(chatKeys.messages(chatId), {
      pages: [[existingMessage]],
      pageParams: [undefined],
    });
    useChatStore.getState().setActiveChatId(chatId);

    let markStaleQueryStarted!: () => void;
    const staleQueryStarted = new Promise<void>((resolve) => {
      markStaleQueryStarted = resolve;
    });
    let releaseStaleQuery!: () => void;
    const staleQuery = queryClient.fetchInfiniteQuery({
      queryKey: chatKeys.messages(chatId),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: () => undefined,
      queryFn: async ({ signal }) => {
        await new Promise<void>((resolve, reject) => {
          releaseStaleQuery = resolve;
          signal.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")), {
            once: true,
          });
          markStaleQueryStarted();
        });
        return [existingMessage];
      },
    });
    await staleQueryStarted;

    const scrollRequests: ChatScrollToBottomDetail[] = [];
    const onScrollRequest = (event: Event) => {
      scrollRequests.push((event as CustomEvent<ChatScrollToBottomDetail>).detail);
    };
    window.addEventListener(CHAT_SCROLL_TO_BOTTOM_EVENT, onScrollRequest);

    let markReplyHandled!: () => void;
    const replyHandled = new Promise<void>((resolve) => {
      markReplyHandled = resolve;
    });
    let finishGeneration!: () => void;
    const waitToFinish = new Promise<void>((resolve) => {
      finishGeneration = resolve;
    });
    async function* stream(): AsyncGenerator<StreamEvent> {
      yield { type: "assistant_message", data: savedReply } as StreamEvent;
      markReplyHandled();
      await waitToFinish;
      yield { type: "done" } as StreamEvent;
    }

    const run = runGenerationWithUi(queryClient, { chatId }, stream);
    try {
      await replyHandled;
      releaseStaleQuery();
      await staleQuery.catch(() => undefined);

      const cachedRows = queryClient.getQueryData<{ pages: Message[][] }>(chatKeys.messages(chatId))?.pages.flat();
      expect(cachedRows).toEqual(expect.arrayContaining([expect.objectContaining({ id: savedReply.id })]));
      expect(scrollRequests).toContainEqual({ chatId, behavior: "auto" });
    } finally {
      window.removeEventListener(CHAT_SCROLL_TO_BOTTOM_EVENT, onScrollRequest);
      releaseStaleQuery();
      finishGeneration();
      await Promise.allSettled([staleQuery, run]);
      queryClient.clear();
    }
  });

  it("stops the phase clock while a character is deliberately away", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-delayed-clock";
    queryClient.setQueryData(chatKeys.detail(chatId), { id: chatId, mode: "conversation", metadata: {} } as Chat);
    queryClient.setQueryData(chatKeys.messages(chatId), { pages: [[]], pageParams: [undefined] });
    useChatStore.getState().setActiveChatId(chatId);

    let markDelayed!: () => void;
    const delayed = new Promise<void>((resolve) => {
      markDelayed = resolve;
    });
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    async function* stream(): AsyncGenerator<StreamEvent> {
      yield { type: "delayed", data: { characters: ["Wren"], status: "dnd" } } as StreamEvent;
      markDelayed();
      await finished;
      yield { type: "done" } as StreamEvent;
    }

    const run = runGenerationWithUi(queryClient, { chatId }, stream);
    try {
      await delayed;
      expect(useChatStore.getState().generationPhaseByChatId.has(chatId)).toBe(false);
      expect(useChatStore.getState().generationPhaseStartedAtByChatId.has(chatId)).toBe(false);
    } finally {
      finish();
      await Promise.allSettled([run]);
      queryClient.clear();
    }
  });

  it("shows a voice note as recording until the reply lands, even after its words start streaming", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-voice-note";
    queryClient.setQueryData(chatKeys.detail(chatId), { id: chatId, mode: "conversation", metadata: {} } as Chat);
    queryClient.setQueryData(chatKeys.messages(chatId), { pages: [[]], pageParams: [undefined] });
    useChatStore.getState().setActiveChatId(chatId);
    const recording = () => useChatStore.getState().voiceNoteRecordingChatIds.has(chatId);

    let markStreamed!: () => void;
    const streamed = new Promise<void>((resolve) => {
      markStreamed = resolve;
    });
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    async function* stream(): AsyncGenerator<StreamEvent> {
      yield { type: "typing", data: { characters: ["Mira"], voiceNote: true } } as StreamEvent;
      yield { type: "token", data: "omw. save me a seat" } as StreamEvent;
      markStreamed();
      await finished;
      yield {
        type: "assistant_message",
        data: { id: "m-voice", chatId, role: "assistant", content: "omw. save me a seat" },
      } as StreamEvent;
      yield { type: "done" } as StreamEvent;
    }

    const run = runGenerationWithUi(queryClient, { chatId }, stream);
    try {
      await streamed;
      expect(recording()).toBe(true);
    } finally {
      finish();
      await Promise.allSettled([run]);
    }
    expect(recording()).toBe(false);

    async function* typed(): AsyncGenerator<StreamEvent> {
      yield { type: "typing", data: { characters: ["Mira"] } } as StreamEvent;
      expect(recording()).toBe(false);
      yield { type: "done" } as StreamEvent;
    }
    await runGenerationWithUi(queryClient, { chatId }, typed);
    queryClient.clear();
  });

  it("records each phase for its own chat and clears it once the reply is released", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-phase-text";
    queryClient.setQueryData(chatKeys.detail(chatId), { id: chatId, mode: "roleplay", metadata: {} } as Chat);
    queryClient.setQueryData(chatKeys.messages(chatId), { pages: [[]], pageParams: [undefined] });
    useChatStore.getState().setActiveChatId(chatId);
    useChatStore.getState().setGenerationPhase("other-chat", "Calling model...");

    let markWaiting!: () => void;
    const waiting = new Promise<void>((resolve) => {
      markWaiting = resolve;
    });
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    async function* stream(): AsyncGenerator<StreamEvent> {
      yield { type: "phase", data: "Finishing the last reply's trackers..." } as StreamEvent;
      markWaiting();
      await finished;
      yield {
        type: "assistant_message",
        data: {
          id: "reply-1",
          chatId,
          role: "assistant",
          content: "Here.",
          createdAt: "2026-10-09T00:00:00.000Z",
          extra: {},
        },
      } as StreamEvent;
      yield { type: "done" } as StreamEvent;
    }

    const run = runGenerationWithUi(queryClient, { chatId }, stream);
    try {
      await waiting;
      const phases = useChatStore.getState().generationPhaseByChatId;
      expect(phases.get(chatId)).toBe("Finishing the last reply's trackers...");
      // Another chat's phase is left alone.
      expect(phases.get("other-chat")).toBe("Calling model...");
      finish();
      await run;
      expect(useChatStore.getState().generationPhaseByChatId.has(chatId)).toBe(false);
    } finally {
      finish();
      await Promise.allSettled([run]);
      useChatStore.getState().setGenerationPhase("other-chat", null);
      queryClient.clear();
    }
  });

  it("shows an optimistic user message for an image-only send", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-image-only-optimistic";
    const attachment = {
      type: "image/png",
      data: "data:image/png;base64,current-image",
      filename: "image.png",
    };
    queryClient.setQueryData(chatKeys.detail(chatId), {
      id: chatId,
      mode: "conversation",
      metadata: {},
    } as Chat);
    queryClient.setQueryData(chatKeys.messages(chatId), {
      pages: [[]],
      pageParams: [undefined],
    });

    let markStreamStarted!: () => void;
    const streamStarted = new Promise<void>((resolve) => {
      markStreamStarted = resolve;
    });
    let releaseStream!: () => void;
    const waitForStream = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });
    async function* stream(): AsyncGenerator<StreamEvent> {
      markStreamStarted();
      await waitForStream;
      yield { type: "done" } as StreamEvent;
    }

    const run = runGenerationWithUi(queryClient, { chatId, userMessage: "", attachments: [attachment] }, stream);
    try {
      await streamStarted;

      const optimisticRows = queryClient.getQueryData<{ pages: Message[][] }>(chatKeys.messages(chatId))?.pages.flat();
      expect(optimisticRows).toEqual([
        expect.objectContaining({
          role: "user",
          content: "",
          extra: expect.objectContaining({ attachments: [attachment] }),
        }),
      ]);
    } finally {
      releaseStream();
      await Promise.allSettled([run]);
      queryClient.clear();
    }
  });

  it("keeps the optimistic user message when an older messages query finishes", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-stale-message-query";
    const existingMessage = {
      id: "message-before-send",
      chatId,
      role: "assistant",
      characterId: "char-1",
      content: "Before",
      activeSwipeIndex: 0,
      createdAt: "2026-07-28T12:00:00.000Z",
      extra: {},
    } as Message;
    queryClient.setQueryData(chatKeys.detail(chatId), {
      id: chatId,
      mode: "conversation",
      metadata: {},
    } as Chat);
    queryClient.setQueryData(chatKeys.messages(chatId), {
      pages: [[existingMessage]],
      pageParams: [undefined],
    });

    let markStaleQueryStarted!: () => void;
    const staleQueryStarted = new Promise<void>((resolve) => {
      markStaleQueryStarted = resolve;
    });
    let releaseStaleQuery!: () => void;
    const staleQuery = queryClient.fetchInfiniteQuery({
      queryKey: chatKeys.messages(chatId),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: () => undefined,
      queryFn: async ({ signal }) => {
        await new Promise<void>((resolve, reject) => {
          releaseStaleQuery = resolve;
          signal.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")), {
            once: true,
          });
          markStaleQueryStarted();
        });
        return [existingMessage];
      },
    });
    await staleQueryStarted;

    let markStreamStarted!: () => void;
    const streamStarted = new Promise<void>((resolve) => {
      markStreamStarted = resolve;
    });
    let releaseStream!: () => void;
    const waitForStream = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });
    async function* stream(): AsyncGenerator<StreamEvent> {
      markStreamStarted();
      await waitForStream;
      yield { type: "done" } as StreamEvent;
    }

    const run = runGenerationWithUi(queryClient, { chatId, userMessage: "Still here" }, stream);
    try {
      await streamStarted;

      const optimisticRows = queryClient.getQueryData<{ pages: Message[][] }>(chatKeys.messages(chatId))?.pages.flat();
      expect(optimisticRows).toEqual(
        expect.arrayContaining([expect.objectContaining({ role: "user", content: "Still here" })]),
      );

      releaseStaleQuery();
      await staleQuery.catch(() => undefined);

      const rowsAfterStaleQuery = queryClient
        .getQueryData<{ pages: Message[][] }>(chatKeys.messages(chatId))
        ?.pages.flat();
      expect(rowsAfterStaleQuery).toEqual(
        expect.arrayContaining([expect.objectContaining({ role: "user", content: "Still here" })]),
      );
    } finally {
      releaseStaleQuery();
      releaseStream();
      await Promise.allSettled([staleQuery, run]);
      queryClient.clear();
    }
  });

  it("clears a completed group responder while the next turn is still being selected", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "conversation-group-turn-gap";
    queryClient.setQueryData(chatKeys.detail(chatId), {
      id: chatId,
      mode: "conversation",
      metadata: {},
    } as Chat);
    useChatStore.getState().setActiveChatId(chatId);
    useUIStore.getState().setEnableStreaming(false);

    let markFirstTurnHandled!: () => void;
    const firstTurnHandled = new Promise<void>((resolve) => {
      markFirstTurnHandled = resolve;
    });
    let releaseNextTurn!: () => void;
    const waitForNextTurn = new Promise<void>((resolve) => {
      releaseNextTurn = resolve;
    });
    let markNextTurnHandled!: () => void;
    const nextTurnHandled = new Promise<void>((resolve) => {
      markNextTurnHandled = resolve;
    });
    let finishGeneration!: () => void;
    const waitToFinish = new Promise<void>((resolve) => {
      finishGeneration = resolve;
    });

    async function* stream(): AsyncGenerator<StreamEvent> {
      yield {
        type: "group_turn",
        data: { characterId: "char-a", characterName: "Aki", index: 0, total: 2 },
      } as StreamEvent;
      yield { type: "token", data: "Aki answers." } as StreamEvent;
      yield {
        type: "assistant_message",
        data: { id: "message-a", chatId, role: "assistant", characterId: "char-a", content: "Aki answers." },
      } as StreamEvent;
      markFirstTurnHandled();
      await waitForNextTurn;
      yield {
        type: "group_turn",
        data: { characterId: "char-b", characterName: "Bea", index: 1, total: 2 },
      } as StreamEvent;
      markNextTurnHandled();
      await waitToFinish;
      yield { type: "done" } as StreamEvent;
    }

    const run = runGenerationWithUi(queryClient, { chatId }, stream);
    await firstTurnHandled;

    const betweenTurns = useChatStore.getState();
    expect(betweenTurns.typingCharacterName).toBeNull();
    expect(betweenTurns.streamingCharacterId).toBeNull();
    expect(betweenTurns.abortControllers.has(chatId)).toBe(true);

    releaseNextTurn();
    await nextTurnHandled;

    const nextTurn = useChatStore.getState();
    expect(nextTurn.typingCharacterName).toBe("Bea");
    expect(nextTurn.streamingCharacterId).toBe("char-b");

    finishGeneration();
    await run;

    expect(useChatStore.getState().typingCharacterName).toBeNull();
    queryClient.clear();
  });

  it("does not force a fresh Music Player pick for automatic roleplay cues", async () => {
    vi.useFakeTimers();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-music-cadence";
    queryClient.setQueryData(chatKeys.detail(chatId), {
      id: chatId,
      mode: "roleplay",
      metadata: {},
    } as Chat);
    const playbackEvents: MusicPlaybackEventDetail[] = [];
    const onPlaybackEvent = (event: Event) => {
      playbackEvents.push((event as CustomEvent<MusicPlaybackEventDetail>).detail);
    };
    window.addEventListener(MUSIC_PLAYBACK_EVENT, onPlaybackEvent);

    async function* stream(): AsyncGenerator<StreamEvent> {
      yield {
        type: "agent_result",
        data: {
          agentId: "music-dj",
          agentType: "music-dj",
          type: "music_control",
          success: true,
          data: {
            action: "play",
            mood: "quiet wounded intimacy",
            setting: "forest cabin",
            intensity: "low",
            constraints: ["instrumental", "ambient", "no vocals"],
            volume: 35,
            reason: "The scene remains quiet and intimate.",
          },
        },
      } as StreamEvent;
      yield {
        type: "assistant_message",
        data: { id: "message-1", chatId, role: "assistant", content: "The cabin stays quiet." },
      } as StreamEvent;
      yield { type: "done" } as StreamEvent;
    }

    try {
      await runGenerationWithUi(queryClient, { chatId }, stream);
      await vi.advanceTimersByTimeAsync(20);
    } finally {
      window.removeEventListener(MUSIC_PLAYBACK_EVENT, onPlaybackEvent);
      queryClient.clear();
    }

    expect(playbackEvents).toContainEqual(
      expect.objectContaining({
        type: "cue",
        query: "quiet wounded intimacy forest cabin low instrumental ambient no vocals instrumental ambience",
        volume: 35,
        fresh: false,
      }),
    );
  });

  it("keeps the origin conversation active when a character-created scene is ready", () => {
    vi.useFakeTimers();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");
    useChatStore.getState().setActiveChatId("conversation-1");

    handleSceneCreatedGenerationEvent(queryClient, "conversation-1", {
      chatId: "scene-1",
      chatName: "Moonlit Library",
      originChatId: "conversation-1",
    });

    expect(useChatStore.getState().activeChatId).toBe("conversation-1");
    expect(toast).toHaveBeenCalledWith("Scene created: Moonlit Library", {
      action: { label: "Go to scene", onClick: expect.any(Function) },
    });
    const options = vi.mocked(toast).mock.calls.at(-1)?.[1] as unknown as { action: { onClick: () => void } };
    options.action.onClick();
    expect(useChatStore.getState().activeChatId).toBe("scene-1");

    vi.advanceTimersByTime(75);

    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: chatKeys.messages("conversation-1") });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: chatKeys.messages("scene-1") });
    queryClient.clear();
  });

  it("opens a character-created scene through the normal Roleplay generation stream", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const originChatId = "conversation-1";
    const sceneChatId = "scene-1";
    const openingGenerationGuide =
      "[Narrator instruction]\nOpen the planned scene without swapping character ownership.";
    queryClient.setQueryData(chatKeys.detail(originChatId), {
      id: originChatId,
      mode: "conversation",
      metadata: {},
    } as Chat);
    queryClient.setQueryData(chatKeys.detail(sceneChatId), {
      id: sceneChatId,
      mode: "roleplay",
      metadata: { sceneStatus: "active" },
    } as unknown as Chat);
    useChatStore.getState().setActiveChatId(originChatId);
    const streamCalls: GenerateArgs[] = [];

    async function* stream(args: GenerateArgs): AsyncGenerator<StreamEvent> {
      streamCalls.push(args);
      if (args.chatId === originChatId) {
        yield {
          type: "scene_created",
          data: {
            chatId: sceneChatId,
            chatName: "Quiet Hours",
            originChatId,
            openingGenerationGuide,
          },
        } as StreamEvent;
      } else {
        yield { type: "token", data: "Cobalt gives Shlo the space to absorb the news." } as StreamEvent;
        yield {
          type: "assistant_message",
          data: {
            id: "scene-opening-1",
            chatId: sceneChatId,
            role: "assistant",
            characterId: "char-1",
            content: "Cobalt gives Shlo the space to absorb the news.",
          },
        } as StreamEvent;
      }
      yield { type: "done" } as StreamEvent;
    }

    await runGenerationWithUi(queryClient, { chatId: originChatId }, stream);

    expect(streamCalls).toEqual([
      expect.objectContaining({ chatId: originChatId }),
      expect.objectContaining({
        chatId: sceneChatId,
        connectionId: null,
        generationGuide: openingGenerationGuide,
        generationGuideSource: "narrator",
      }),
    ]);
    expect(useChatStore.getState().activeChatId).toBe(originChatId);
    expect(toast.warning).not.toHaveBeenCalled();
    queryClient.clear();
  });

  it("records diagnostic stream events without disrupting generation", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-diagnostic-stream";
    queryClient.setQueryData(chatKeys.detail(chatId), {
      id: chatId,
      mode: "roleplay",
      metadata: { groupChatMode: "merged" },
    } as Chat);
    useChatStore.getState().setActiveChatId(chatId);

    async function* stream(): AsyncGenerator<StreamEvent> {
      yield {
        type: "diagnostic",
        data: {
          kind: "timing",
          name: "model-call",
          durationMs: 100,
          chatId,
          chatMode: "roleplay",
          groupChatMode: "merged",
          characterCount: 2,
          targetCharacterId: null,
        },
      } as StreamEvent;
      yield { type: "done" } as StreamEvent;
    }

    await runGenerationWithUi(queryClient, { chatId }, stream);

    expect(getRecentClientDiagnostics()[0]).toEqual(
      expect.objectContaining({
        source: "generation-timing",
        message: "model-call completed in 100ms",
      }),
    );
    expect(toast.error).not.toHaveBeenCalled();
    queryClient.clear();
  });
  it("says why a concluded scene can't take a reply, so callers don't fail silently", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-concluded-scene";
    queryClient.setQueryData(chatKeys.detail(chatId), {
      id: chatId,
      mode: "roleplay",
      metadata: { sceneStatus: "concluded" },
    } as unknown as Chat);
    async function* stream(): AsyncGenerator<StreamEvent> {
      yield { type: "done" } as StreamEvent;
    }

    let failure: unknown;
    await runGenerationWithUi(queryClient, { chatId }, stream).catch((error: unknown) => {
      failure = error;
    });

    expect(toast.error).toHaveBeenCalledWith(
      "This scene is concluded. Convert or reopen it before sending new messages.",
    );
    expect(isReportedGenerationFailure(failure)).toBe(true);
    queryClient.clear();
  });

  it("labels image provider failures as attachment delivery failures", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-image-failure";
    queryClient.setQueryData(chatKeys.detail(chatId), {
      id: chatId,
      mode: "conversation",
      metadata: {},
    } as Chat);

    async function* stream(): AsyncGenerator<StreamEvent> {
      yield {
        type: "diagnostic",
        data: {
          kind: "timing",
          name: "image-provider-call",
          durationMs: 1,
          chatId,
          chatMode: "conversation",
          groupChatMode: null,
          characterCount: 1,
          targetCharacterId: null,
        },
      } as StreamEvent;
      throw Object.assign(new Error("Provider API error: Unable to process input image."), {
        code: "llm_provider_error",
      });
    }

    await expect(
      runGenerationWithUi(
        queryClient,
        {
          chatId,
          userMessage: "describe this",
          attachments: [{ type: "image/png", data: "data:image/png;base64,abc", filename: "tiny.png" }],
        },
        stream,
      ),
    ).rejects.toThrow("Unable to process input image");

    expect(toast.error).toHaveBeenCalledWith(
      "Image attachment could not be delivered: Provider API error: Unable to process input image.",
      expect.objectContaining({
        description: "Your message was kept. Use Retry to send it again.",
        action: expect.objectContaining({ label: "Open Connections" }),
      }),
    );
    queryClient.clear();
  });
  it("clears streamed partial text from the screen when the provider fails", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-replaced-reply";
    queryClient.setQueryData(chatKeys.detail(chatId), {
      id: chatId,
      mode: "roleplay",
      metadata: {},
    } as Chat);
    useChatStore.getState().setActiveChatId(chatId);
    useUIStore.getState().setEnableStreaming(true);
    // A hidden page paints streamed text at once instead of waiting for typewriter frames.
    const visibilityState = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    let failStream!: () => void;
    const streamFailed = new Promise<void>((resolve) => {
      failStream = resolve;
    });
    const message =
      "Claude Code restarted this reply after its stream broke, so the text shown so far is not the final reply. Retry the request.";

    async function* stream(): AsyncGenerator<StreamEvent> {
      yield { type: "token", data: "The lamp" } as StreamEvent;
      await streamFailed;
      throw new Error(message);
    }

    const run = runGenerationWithUi(queryClient, { chatId }, stream);
    try {
      for (let i = 0; i < 20 && useChatStore.getState().streamBuffer === ""; i += 1) {
        await Promise.resolve();
      }
      expect(useChatStore.getState().streamBuffer).toBe("The lamp");
    } finally {
      failStream();
    }
    await expect(run).rejects.toThrow(message);

    expect(useChatStore.getState().streamBuffer).toBe("");
    expect(useChatStore.getState().isStreaming).toBe(false);
    expect(useChatStore.getState().streamingChatId).not.toBe(chatId);
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining(message), expect.anything());
    visibilityState.mockRestore();
    queryClient.clear();
  });
  it("reveals the completed reply immediately instead of waiting for typewriter frames", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-completed-reply-flush";
    queryClient.setQueryData(chatKeys.detail(chatId), {
      id: chatId,
      mode: "conversation",
      metadata: {},
    } as Chat);
    useChatStore.getState().setActiveChatId(chatId);
    useUIStore.getState().setEnableStreaming(true);
    useUIStore.getState().setStreamingSpeed(1);

    const requestAnimationFrame = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    const visibilityState = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");

    async function* stream(): AsyncGenerator<StreamEvent> {
      yield { type: "token", data: "complete answer" } as StreamEvent;
      yield {
        type: "assistant_message",
        data: {
          id: "assistant-1",
          chatId,
          role: "assistant",
          content: "complete answer",
          createdAt: new Date().toISOString(),
          extra: {},
        },
      } as StreamEvent;
      yield { type: "done" } as StreamEvent;
    }

    const run = runGenerationWithUi(queryClient, { chatId }, stream);
    try {
      for (let i = 0; i < 10 && requestAnimationFrame.mock.calls.length === 0; i += 1) {
        await Promise.resolve();
      }
      for (let i = 0; i < 10 && useChatStore.getState().streamBuffer === ""; i += 1) {
        await Promise.resolve();
      }

      expect(useChatStore.getState().streamBuffer).toBe("complete answer");
      await run;
      expect(useChatStore.getState().isStreaming).toBe(false);
    } finally {
      visibilityState.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      await run;
      queryClient.clear();
    }
  });
  it("accelerates the typewriter when streamed text builds a large backlog", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-stream-backlog";
    queryClient.setQueryData(chatKeys.detail(chatId), {
      id: chatId,
      mode: "conversation",
      metadata: {},
    } as Chat);
    useChatStore.getState().setActiveChatId(chatId);
    useUIStore.getState().setEnableStreaming(true);
    useUIStore.getState().setStreamingSpeed(1);

    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    const visibilityState = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    let releaseStream: (() => void) | undefined;

    async function* stream(): AsyncGenerator<StreamEvent> {
      yield { type: "token", data: "x".repeat(500) } as StreamEvent;
      await new Promise<void>((resolve) => {
        releaseStream = resolve;
      });
    }

    const run = runGenerationWithUi(queryClient, { chatId }, stream);
    try {
      for (let i = 0; i < 10 && frames.length === 0; i += 1) await Promise.resolve();
      frames.shift()?.(16);
      frames.shift()?.(116);

      expect(useChatStore.getState().streamBuffer.length).toBeGreaterThan(100);
    } finally {
      visibilityState.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      releaseStream?.();
      await run;
      queryClient.clear();
    }
  });
  it("flushes pending typewriter text when the page becomes hidden", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-background-flush";
    queryClient.setQueryData(chatKeys.detail(chatId), {
      id: chatId,
      mode: "conversation",
      metadata: {},
    } as Chat);
    useChatStore.getState().setActiveChatId(chatId);
    useUIStore.getState().setEnableStreaming(true);
    useUIStore.getState().setStreamingSpeed(1);

    const requestAnimationFrame = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    const cancelAnimationFrame = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    const visibilityState = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    let releaseStream: (() => void) | undefined;

    async function* stream(): AsyncGenerator<StreamEvent> {
      yield { type: "token", data: "hello" } as StreamEvent;
      await new Promise<void>((resolve) => {
        releaseStream = resolve;
      });
    }

    const run = runGenerationWithUi(queryClient, { chatId }, stream);
    for (let i = 0; i < 10 && requestAnimationFrame.mock.calls.length === 0; i += 1) {
      await Promise.resolve();
    }
    for (let i = 0; i < 10 && !releaseStream; i += 1) {
      await Promise.resolve();
    }

    expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(useChatStore.getState().streamBuffer).toBe("");

    visibilityState.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));

    expect(useChatStore.getState().streamBuffer).toBe("hello");
    expect(releaseStream).toEqual(expect.any(Function));
    releaseStream?.();
    await run;
    expect(cancelAnimationFrame).toHaveBeenCalledWith(1);
    queryClient.clear();
  });

  it("keeps typewriter pacing when the window blurs but the page remains visible", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chatId = "chat-window-blur";
    queryClient.setQueryData(chatKeys.detail(chatId), {
      id: chatId,
      mode: "conversation",
      metadata: {},
    } as Chat);
    useChatStore.getState().setActiveChatId(chatId);
    useUIStore.getState().setEnableStreaming(true);
    useUIStore.getState().setStreamingSpeed(1);

    const requestAnimationFrame = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    const cancelAnimationFrame = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    const visibilityState = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    let releaseStream: (() => void) | undefined;

    async function* stream(): AsyncGenerator<StreamEvent> {
      yield { type: "token", data: "hello" } as StreamEvent;
      await new Promise<void>((resolve) => {
        releaseStream = resolve;
      });
    }

    const run = runGenerationWithUi(queryClient, { chatId }, stream);
    for (let i = 0; i < 10 && requestAnimationFrame.mock.calls.length === 0; i += 1) {
      await Promise.resolve();
    }
    for (let i = 0; i < 10 && !releaseStream; i += 1) {
      await Promise.resolve();
    }

    expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("blur"));

    expect(useChatStore.getState().streamBuffer).toBe("");
    expect(cancelAnimationFrame).not.toHaveBeenCalledWith(1);
    visibilityState.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));

    releaseStream?.();
    await run;
    queryClient.clear();
  });
});

describe("runReplyOnRunner", () => {
  const event = (type: string, id: string) => ({ type, data: { id, chatId: "chat-busy" } }) as StreamEvent;
  function mockRunner(starts: Array<{ jobId: string; alreadyRunning: boolean }>) {
    const start = vi.spyOn(generationRunnerApi, "start");
    for (const result of starts) start.mockResolvedValueOnce(result);
    const followed: string[] = [];
    vi.spyOn(generationRunnerApi, "follow").mockImplementation(async function* (jobId: string) {
      followed.push(jobId);
      yield event("user_message", `${jobId}-user`);
      yield event("assistant_message", `${jobId}-reply`);
    });
    return { start, followed };
  }
  async function collect(input: Record<string, unknown>): Promise<string[]> {
    const ids: string[] = [];
    for await (const item of runReplyOnRunner(input, new AbortController().signal)) {
      ids.push(`${item.type}:${(item.data as { id: string }).id}`);
    }
    return ids;
  }

  it("follows the reply already running for the chat, then sends the typed message", async () => {
    const { start, followed } = mockRunner([
      { jobId: "other", alreadyRunning: true },
      { jobId: "mine", alreadyRunning: false },
    ]);

    const events = await collect({ chatId: "chat-busy", userMessage: "Hi" });

    expect(start).toHaveBeenCalledTimes(2);
    expect(followed).toEqual(["other", "mine"]);
    // The other reply's user message is not this send's: it must not count as accepting the typed message.
    expect(events).toEqual(["assistant_message:other-reply", "user_message:mine-user", "assistant_message:mine-reply"]);
  });

  it("only follows the running reply when there is no typed message to send", async () => {
    const { start, followed } = mockRunner([{ jobId: "other", alreadyRunning: true }]);

    const events = await collect({ chatId: "chat-busy" });

    expect(start).toHaveBeenCalledTimes(1);
    expect(followed).toEqual(["other"]);
    expect(events).toEqual(["user_message:other-user", "assistant_message:other-reply"]);
  });

  it("fails without losing the message when the chat is still busy after the running reply", async () => {
    mockRunner([
      { jobId: "other", alreadyRunning: true },
      { jobId: "another", alreadyRunning: true },
    ]);

    await expect(collect({ chatId: "chat-busy", userMessage: "Hi" })).rejects.toMatchObject({ status: 409 });
  });
});
