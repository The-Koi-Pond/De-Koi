import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Chat, StreamEvent } from "../../../../engine/contracts/types/chat";
import { chatKeys } from "../../../catalog/chats";
import { useChatStore } from "../../../../shared/stores/chat.store";

const mocks = vi.hoisted(() => ({
  startGeneration: vi.fn(),
  retryGenerationAgents: vi.fn(),
}));

vi.mock("../../../../engine/generation/start-generation", () => ({
  startGeneration: mocks.startGeneration,
  retryGenerationAgents: mocks.retryGenerationAgents,
}));

import { useGenerate, type GenerateArgs } from "./use-generate";

describe("useGenerate regeneration", () => {
  let container: HTMLDivElement;
  let root: Root | null;
  let queryClient: QueryClient;
  let generate: ((args: GenerateArgs) => Promise<boolean>) | null;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    generate = null;
    mocks.startGeneration.mockImplementation(async function* () {
      yield {
        type: "assistant_message",
        data: {
          id: "assistant-2",
          chatId: "chat-1",
          role: "assistant",
          content: "Researched answer.",
        },
      } as StreamEvent;
      yield { type: "done" } as StreamEvent;
    });
  });

  afterEach(() => {
    act(() => root?.unmount());
    queryClient.clear();
    container.remove();
    useChatStore.getState().reset();
    vi.clearAllMocks();
  });

  function Harness() {
    generate = useGenerate().generate;
    return null;
  }

  it("lets the engine own regeneration replay when the browser message cache is stale", async () => {
    queryClient.setQueryData(chatKeys.detail("chat-1"), {
      id: "chat-1",
      mode: "conversation",
      metadata: {},
    } as Chat);
    queryClient.setQueryData(chatKeys.messages("chat-1"), []);

    act(() => {
      root?.render(
        <QueryClientProvider client={queryClient}>
          <Harness />
        </QueryClientProvider>,
      );
    });

    await expect(
      act(async () => {
        await generate?.({
          chatId: "chat-1",
          regenerateMessageId: "assistant-1",
        });
      }),
    ).resolves.toBeUndefined();
    expect(mocks.startGeneration).toHaveBeenCalledOnce();
  });

  it("keeps a provider failure attached to the chat until retry or dismissal", async () => {
    queryClient.setQueryData(chatKeys.detail("chat-1"), {
      id: "chat-1",
      mode: "conversation",
      metadata: {},
    } as Chat);
    mocks.startGeneration.mockImplementation(async function* () {
      yield* [] as StreamEvent[];
      throw new Error("The model connection timed out.");
    });

    act(() => {
      root?.render(
        <QueryClientProvider client={queryClient}>
          <Harness />
        </QueryClientProvider>,
      );
    });

    await expect(
      act(async () => {
        await generate?.({ chatId: "chat-1", connectionId: null });
      }),
    ).rejects.toThrow("The model connection timed out.");
    expect(useChatStore.getState().generationFailures.get("chat-1")).toEqual(
      expect.objectContaining({ message: "The model connection timed out." }),
    );
  });

  describe("what Retry redoes after a failure", () => {
    function failAfter(events: StreamEvent[]) {
      queryClient.setQueryData(chatKeys.detail("chat-1"), { id: "chat-1", mode: "roleplay", metadata: {} } as Chat);
      mocks.startGeneration.mockImplementation(async function* () {
        yield* events;
        throw new Error("No response.");
      });
      act(() => {
        root?.render(
          <QueryClientProvider client={queryClient}>
            <Harness />
          </QueryClientProvider>,
        );
      });
    }
    const failure = () => useChatStore.getState().generationFailures.get("chat-1");

    it("records a failed guided regenerate's own request, and says it started", async () => {
      failAfter([]);
      const onStarted = vi.fn();
      await act(async () => {
        await generate?.({
          chatId: "chat-1",
          connectionId: null,
          regenerateMessageId: "assistant-1",
          forCharacterId: "char-1",
          generationGuide: "Make it shorter.",
          generationGuideSource: "guide",
          onStarted,
        }).catch(() => undefined);
      });
      expect(onStarted).toHaveBeenCalledOnce();
      expect(failure()?.retryRequest).toEqual({
        connectionId: null,
        regenerateMessageId: "assistant-1",
        forCharacterId: "char-1",
        generationGuide: "Make it shorter.",
        generationGuideSource: "guide",
      });
    });

    it("sends the box again when the user's message never got saved", async () => {
      failAfter([]);
      await act(async () => {
        await generate?.({ chatId: "chat-1", connectionId: null, message: "Hello there." }).catch(() => undefined);
      });
      expect(failure()?.retryRequest).toBeNull();
    });

    it("asks for the reply again once the user's message was saved", async () => {
      failAfter([
        { type: "user_message", data: { id: "user-1", chatId: "chat-1", role: "user", content: "Hello there." } },
      ] as StreamEvent[]);
      await act(async () => {
        await generate?.({ chatId: "chat-1", connectionId: null, message: "Hello there." }).catch(() => undefined);
      });
      expect(failure()?.retryRequest).toEqual({ connectionId: null });
    });

    it("doesn't start, or say it started, while another reply runs", async () => {
      const onStarted = vi.fn();
      useChatStore.getState().abortControllers.set("chat-1", new AbortController());
      failAfter([]);
      await act(async () => {
        await generate?.({ chatId: "chat-1", connectionId: null, onStarted });
      });
      expect(onStarted).not.toHaveBeenCalled();
    });
  });
});
