import { describe, expect, it } from "vitest";
import { normalizeDekiEntryAction, runDekiEntry, type DekiGateway } from "./deki-entry";

const input = { sessionId: "session-1", userMessage: "hello", messages: [] };

describe("runDekiEntry usage", () => {
  it("preserves normalized usage returned by the gateway", async () => {
    const gateway: DekiGateway = {
      async prompt() {
        return {
          content: "Hi!",
          createdAt: "2026-07-10T00:00:00.000Z",
          usage: {
            promptTokens: 10,
            completionTokens: 4,
            cachedPromptTokens: 3,
            cacheWritePromptTokens: null,
            totalTokens: 14,
          },
        };
      },
    };

    await expect(runDekiEntry(input, gateway)).resolves.toMatchObject({
      content: "Hi!",
      usage: { promptTokens: 10, completionTokens: 4, totalTokens: 14 },
    });
  });

  it("normalizes absent gateway usage to null", async () => {
    const gateway: DekiGateway = {
      async prompt() {
        return { content: "Hi!", createdAt: "2026-07-10T00:00:00.000Z" };
      },
    };

    await expect(runDekiEntry(input, gateway)).resolves.toMatchObject({ usage: null });
  });
});

describe("normalizeDekiEntryAction chat access modes", () => {
  it("accepts trance, fanfic, visual_novel, and script aliases and rejects unknown modes", () => {
    expect(
      normalizeDekiEntryAction({
        type: "request_chat_access",
        scope: { type: "mode", modes: ["scripts", "trance", "fanfic", "visual_novel"] },
        window: { messageCount: 25 },
      }),
    ).toMatchObject({
      type: "request_chat_access",
      scope: { type: "mode", modes: ["trance", "fanfic", "visual_novel"] },
      window: { messageCount: 25 },
    });

    expect(
      normalizeDekiEntryAction({
        type: "request_chat_access",
        scope: { type: "mode", modes: ["game"] },
      }),
    ).toMatchObject({ type: "none" });
  });
});
