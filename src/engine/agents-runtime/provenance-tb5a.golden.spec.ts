import { describe, expect, it, vi } from "vitest";
import type { AgentContext } from "../contracts/types/agent";
import type { LorebookEntry } from "../contracts/types/lorebook";
import type { BaseLLMProvider } from "../generation-core/llm/base-provider";
import { createAgentRuntimeDebug } from "./debug";
import {
  executeAgent,
  executeAgentBatch,
  shouldRunAgentIndividually,
  type AgentExecConfig,
} from "./executor/agent-executor";
import { executeKnowledgeRetrieval } from "./knowledge/knowledge-retrieval";
import { executeKnowledgeRouter } from "./knowledge/knowledge-router";
import { stripAvatarPathsReplacer } from "./strip-avatar-paths";

function makeContext(overrides: Partial<AgentContext> = {}): AgentContext {
  return {
    chatId: "chat-1",
    chatMode: "roleplay",
    mainResponse: null,
    gameState: null,
    activatedLorebookEntries: null,
    writableLorebookIds: null,
    chatSummary: null,
    characters: [{ id: "char-1", name: "Aria", description: "Mage" }],
    persona: { name: "Chai", description: "" },
    recentMessages: [
      { role: "user", content: "<b>Hello</b>" },
      {
        role: "assistant",
        content: "Hi there!",
        gameState: {
          location: "Tavern",
          presentCharacters: [{ name: "Aria", avatarPath: "data:image/png;base64,HUGE" }],
        } as never,
      },
    ],
    memory: {},
    streaming: false,
    ...overrides,
  };
}

describe("TB-5a golden regressions", () => {
  it("strips avatarPath recursively and compacts oversized debug payloads", () => {
    const serialized = JSON.stringify(
      { ok: 1, nested: { avatarPath: "data:image/png;base64,AAA", keep: true } },
      stripAvatarPathsReplacer,
    );
    expect(serialized).toBe('{"ok":1,"nested":{"keep":true}}');

    const emitted: unknown[] = [];
    const debug = createAgentRuntimeDebug(
      makeContext({
        debugMode: true,
        debugSink: (entry) => emitted.push(entry),
      }),
    );
    expect(debug.enabled).toBe(true);
    debug.emit({ level: "info", phase: "pre_generation", message: "big", args: ["a".repeat(5000)] });
    expect(emitted).toHaveLength(1);
    const first = emitted[0] as { args?: string[]; timestamp?: number };
    expect(first.timestamp).toBeTypeOf("number");
    expect(first.args?.[0]).toContain("[debug output truncated before UI dispatch: 1000 more characters]");
  });

  it("executes single JSON agent with invalid-JSON retry, tool loop, and batch parsing with fallback", async () => {
    expect(shouldRunAgentIndividually({ type: "expression" })).toBe(true);
    expect(shouldRunAgentIndividually({ type: "world-state" })).toBe(false);

    const retryProvider: BaseLLMProvider = {
      maxTokensOverrideValue: null,
      chatComplete: vi
        .fn()
        .mockResolvedValueOnce({ content: "not json at all", usage: { totalTokens: 10 } })
        .mockResolvedValueOnce({
          content: '```json\n{"location":"Dock", /* comment */}\n```',
          usage: { totalTokens: 12 },
        }),
    };
    const cfg: AgentExecConfig = {
      id: "cont-retry",
      type: "continuity",
      name: "Continuity",
      phase: "post_processing",
      promptTemplate: "Check continuity",
      connectionId: "conn-1",
      settings: {},
    };
    const res = await executeAgent(cfg, makeContext({ mainResponse: "We reached the dock." }), retryProvider, "m1");
    expect(res.success).toBe(true);
    expect(res.data).toEqual({ location: "Dock" });
    expect(res.tokensUsed).toBe(22);

    const wsCfg: AgentExecConfig = {
      id: "ws-1",
      type: "world-state",
      name: "World State",
      phase: "post_processing",
      promptTemplate: "Track state",
      connectionId: "conn-1",
      settings: {},
    };
    const batchProvider: BaseLLMProvider = {
      maxTokensOverrideValue: null,
      chatComplete: vi.fn().mockResolvedValue({
        content: `<result agent="world-state">{"location":"Pier"}</result>\n<result agent="continuity">{"consistent":true}</result>`,
        usage: { totalTokens: 40 },
      }),
    };
    const batchResults = await executeAgentBatch(
      [wsCfg, cfg],
      makeContext({ mainResponse: "At the pier." }),
      batchProvider,
      "m1",
    );
    expect(batchResults).toHaveLength(2);
    expect(batchResults.every((r) => r.success)).toBe(true);
  });

  it("handles chunked knowledge retrieval under-merge safety and knowledge router selection", async () => {
    const chunkA = "Fact Alpha: The silver key opens the cellar door beneath the library.";
    const chunkB = "Fact Beta: The cellar floods whenever the moon is full.";
    const krProvider: BaseLLMProvider = {
      maxTokensOverrideValue: null,
      chatComplete: vi
        .fn()
        .mockResolvedValueOnce({ content: chunkA, usage: { totalTokens: 5 } })
        .mockResolvedValueOnce({ content: chunkB, usage: { totalTokens: 5 } }),
    };
    const krCfg: AgentExecConfig = {
      id: "kr-1",
      type: "knowledge-retrieval",
      name: "Knowledge Retrieval",
      phase: "pre_generation",
      promptTemplate: "Extract facts",
      connectionId: "conn-1",
      settings: { sourceContextBudget: 25 },
    };
    const krRes = await executeKnowledgeRetrieval(
      krCfg,
      makeContext(),
      krProvider,
      "m1",
      `${chunkA} ${"word ".repeat(30)}\n\n${chunkB} ${"word ".repeat(30)}`,
    );
    expect(krRes.success).toBe(true);
    const krText = (krRes.data as { text: string }).text;
    expect(krText).toContain("Fact Alpha");
    expect(krText).toContain("Fact Beta");

    const entries: LorebookEntry[] = [
      {
        id: "e1",
        lorebookId: "lb1",
        name: "Silver Key",
        description: "Opens cellar",
        content: "Hidden under the rug.",
        keys: ["key"],
        secondaryKeys: [],
        enabled: true,
        constant: false,
        selective: false,
        order: 1,
        position: "before_char",
        depth: 4,
        probability: 100,
        useProbability: false,
        caseSensitive: false,
        matchWholeWords: false,
        regex: false,
        activationConditions: [],
      } as unknown as LorebookEntry,
    ];
    const routerProvider: BaseLLMProvider = {
      maxTokensOverrideValue: null,
      chatComplete: vi.fn().mockResolvedValue({ content: '```json\n{"entryIds": [" e1 ", "e1", "ghost"]}\n```' }),
    };
    const routerRes = await executeKnowledgeRouter(
      { ...krCfg, id: "router-1", type: "knowledge-router", name: "Router", settings: {} },
      makeContext(),
      routerProvider,
      "m1",
      entries,
    );
    expect(routerRes.success).toBe(true);
    expect((routerRes.data as { text: string }).text).toBe("### Silver Key\nHidden under the rug.");
  });
});
