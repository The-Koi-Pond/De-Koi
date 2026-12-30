import { describe, expect, it, vi } from "vitest";
import {
  consumePendingConnectedInfluences,
  persistConnectedCommandTags,
  pruneConnectedConversationNotes,
} from "./connected-commands";
import {
  appendReadableAttachmentsToContent,
  mergeStoredGenerationParameters,
  preserveTrackerCharacterUiFields,
  resolveRegenerationTrackerStateAnchor,
  shouldPreferLatestVisibleTrackerState,
} from "./generate-route-utils";
import { generateCharacterMaker, generateLorebookMaker } from "./makers";
import {
  generationInfoFromVisibleParameters,
  providerVisibleLlmParameters,
  reasoningEffortSentAs,
} from "./provider-visible-parameters";
import { buildMainToolDefinitions, executeMainToolCall, normalizeToolCall } from "./tools-runtime";

describe("TB-5c golden regressions", () => {
  it("merges stored generation parameters, preserves tracker UI fields, and formats readable attachments", () => {
    expect(shouldPreferLatestVisibleTrackerState({ userMessage: "  " })).toBe(true);
    expect(shouldPreferLatestVisibleTrackerState({ userMessage: "hi" })).toBe(false);
    expect(
      resolveRegenerationTrackerStateAnchor(
        [
          { id: "m1", role: "assistant", activeSwipeIndex: 2 },
          { id: "m2", role: "user" },
          { id: "m3", role: "assistant", activeSwipeIndex: 0 },
        ],
        "m3",
      ),
    ).toEqual({ messageId: "m1", swipeIndex: 2 });

    const merged = mergeStoredGenerationParameters(
      { temperature: 0.7, customParameters: { a: { x: 1 }, b: 2 } },
      { temperature: 0.9, customParameters: { a: { y: 2 } } },
    );
    expect(merged).toMatchObject({ temperature: 0.9, customParameters: { a: { x: 1, y: 2 }, b: 2 } });

    const nextChars: Array<Record<string, unknown>> = [{ characterId: "c1", name: "Aria" }];
    preserveTrackerCharacterUiFields(nextChars, [
      {
        characterId: "c1",
        name: "Aria",
        avatarPath: "/a.png",
        portraitFocusX: 40,
        portraitFocusY: 30,
        portraitZoom: 1.2,
      },
    ]);
    expect(nextChars[0]).toMatchObject({
      avatarPath: "/a.png",
      portraitFocusX: 40,
      portraitFocusY: 30,
      portraitZoom: 1.2,
    });

    const attached = appendReadableAttachmentsToContent("Hi", [
      { name: "note.txt", type: "text/plain", data: "data:text/plain;base64,SGVsbG8=" },
    ]);
    expect(attached).toContain('<attached_file name="note.txt" type="text/plain">\nHello\n</attached_file>');
  });

  it("maps provider-visible parameters and reasoning effort across providers", () => {
    const anthropic = providerVisibleLlmParameters(
      { provider: "anthropic", model: "claude-opus-4-7", maxTokensOverride: 4096 },
      { temperature: 0.8, maxTokens: 8192, reasoningEffort: "xhigh" },
      { stream: true },
    );
    expect(anthropic.max_tokens).toBe(4096);
    expect(anthropic.temperature).toBeUndefined();
    expect(anthropic.thinking).toEqual({ type: "adaptive", display: "summarized" });
    expect(anthropic.output_config).toEqual({ effort: "xhigh" });

    expect(reasoningEffortSentAs({ provider: "anthropic", model: "claude-opus-4-7" }, "maximum")).toBe("maximum");
    expect(reasoningEffortSentAs({ provider: "claude_subscription", model: "claude-sonnet-4-6" }, "none")).toBe("low");

    const info = generationInfoFromVisibleParameters(
      { provider: "google", model: "gemini-3-pro" },
      providerVisibleLlmParameters(
        { provider: "google", model: "gemini-3-pro" },
        { temperature: 0.9, maxTokens: 2048, reasoningEffort: "high" },
      ),
    );
    expect(info.temperature).toBeNull();
    expect(info.reasoningEffort).toBe("high");
    expect(info.showThoughts).toBe(true);
  });

  it("builds main tool definitions with allowlist enforcement and executes roll_dice", async () => {
    const storage = { list: vi.fn().mockResolvedValue([]) } as never;
    const integrations = { customTools: { execute: vi.fn() } } as never;
    const chat = { id: "chat-1", metadata: { enableTools: true, toolSelectionMode: "all" } };

    const defs = await buildMainToolDefinitions({ chat, storage, integrations });
    expect(defs).not.toBeNull();
    expect(defs!.allowedToolNames.has("roll_dice")).toBe(true);
    expect(defs!.allowedToolNames.has("save_lorebook_entry")).toBe(false);

    const call = normalizeToolCall({ id: "t1", function: { name: "roll_dice", arguments: '{"notation":"2d6+1"}' } })!;
    const out = JSON.parse(
      await executeMainToolCall({
        deps: { storage, integrations },
        input: { chat, activatedLorebookEntries: [], characters: [], persona: null, chatSummary: null },
        customTools: defs!.customTools,
        allowedToolNames: defs!.allowedToolNames,
        characterWebResearchGrant: null,
        characterWebResearchGrantState: "missing",
        call,
      }),
    );
    expect(out.notation).toBe("2d6+1");
    expect(out.rolls).toHaveLength(2);
    expect(out.total).toBeGreaterThanOrEqual(3);
  });

  it("streams character/lorebook makers and prunes/consumes connected notes", async () => {
    const llm = {
      complete: vi
        .fn()
        .mockResolvedValueOnce('<think>plan</think>{"name":"Koi","description":"Warm"}')
        .mockResolvedValueOnce(
          '{"lorebook_name":"Pond","entries":[{"name":"Lily","content":"Floats","keys":["lily"]}]}',
        ),
    } as never;

    const charEvents = [];
    for await (const ev of generateCharacterMaker(
      { llm },
      { prompt: "A pond spirit", connectionId: "c1", streaming: false },
    )) {
      charEvents.push(ev);
    }
    expect(JSON.parse(charEvents.at(-1)!.data as string)).toEqual({ name: "Koi", description: "Warm" });

    const lbEvents = [];
    for await (const ev of generateLorebookMaker(
      { llm },
      { prompt: "Pond", connectionId: "c1", entryCount: 1, streaming: false },
    )) {
      lbEvents.push(ev);
    }
    expect(JSON.parse(lbEvents.at(-1)!.data as string).entries).toHaveLength(1);

    const pruned = pruneConnectedConversationNotes(
      [
        { type: "note", content: "old".repeat(30) },
        { type: "note", content: "new" },
      ],
      "c1",
      10,
    );
    expect(pruned.map((n) => n.content)).toEqual(["new"]);

    const update = vi.fn().mockResolvedValue({});
    await consumePendingConnectedInfluences({ update } as never, {
      id: "c1",
      mode: "roleplay",
      connectedChatId: "c2",
      notes: [{ id: "n1", type: "influence", consumed: false }],
    });
    expect(update).toHaveBeenCalledTimes(1);

    const cmdResult = await persistConnectedCommandTags(
      {
        get: vi.fn().mockResolvedValue(null),
        list: vi.fn().mockResolvedValue([]),
        update: vi.fn().mockResolvedValue({}),
      } as never,
      { id: "c1", mode: "conversation", notes: [] },
      'Hello! [navigate: panel="settings", tab="general"]',
    );
    expect(cmdResult.displayContent).toBe("Hello!");
    expect(cmdResult.executedCommands).toEqual(["navigate"]);
  });
});
