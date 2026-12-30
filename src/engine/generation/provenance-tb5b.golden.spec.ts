import { describe, expect, it, vi } from "vitest";
import {
  activeCharacterIds,
  assertChatHasActiveCharacters,
  assertRequestedCharacterIsActive,
} from "./active-characters";
import { loadAgentMemory } from "./agent-memory-runtime";
import { buildBuiltInAgentFallback, builtInAgentType, isBuiltInAgent } from "./built-in-agent-fallback";
import {
  applyCachedContextInjectionsToRegenerateInput,
  applyGenerationReplayToRegenerateInput,
  buildGenerationReplay,
  normalizeGenerationReplay,
} from "./generation-replay";
import { reviewPromptPreset } from "./prompt-reviewer";
import {
  boolish,
  bySortOrder,
  hiddenFromAi,
  oldestFirst,
  parseArray,
  parseRecord,
  readNonNegativeInteger,
  readNumber,
  stringArray,
} from "./runtime-records";
import {
  buildAvailableSpriteCharacter,
  completeRequiredSpriteExpressionEntries,
  normalizeSpriteDisplayModes,
} from "./sprite-expression-validation";
import { normalizeStartGenerationInput } from "./start-generation-input";
import { worldStatePatchFromAgentData } from "./world-state-agent-result";

describe("TB-5b golden regressions", () => {
  it("normalizes runtime records, ordering, and active character assertions", async () => {
    expect(parseRecord('{"a":1}')).toEqual({ a: 1 });
    expect(parseArray("one, two")).toEqual(["one", "two"]);
    expect(stringArray(["a", "", "b"])).toEqual(["a", "b"]);
    expect(readNumber("42", 0)).toBe(42);
    expect(readNonNegativeInteger(3.5, 9)).toBe(9);
    expect(boolish("yes", false)).toBe(true);
    expect(boolish("off", true)).toBe(false);
    expect(hiddenFromAi({ extra: { hiddenFromAi: true } })).toBe(true);
    expect(
      [
        { sortOrder: 2, createdAt: "2026-01-01" },
        { sortOrder: 1, createdAt: "2026-01-02" },
      ].sort(bySortOrder)[0]?.sortOrder,
    ).toBe(1);
    expect(oldestFirst([{ createdAt: "2026-01-02" }, { createdAt: "2026-01-01" }])[0]?.createdAt).toBe("2026-01-01");

    const chat = { characterIds: ["c1", "c2"], metadata: { inactiveCharacterIds: ["c2"] } };
    expect(activeCharacterIds(chat)).toEqual(["c1"]);
    expect(() => assertRequestedCharacterIsActive(chat, "c2")).toThrow("inactive");
    expect(() =>
      assertChatHasActiveCharacters({ characterIds: ["c1"], metadata: { inactiveCharacterIds: ["c1"] } }),
    ).toThrow("At least one character must be active");

    const memory = await loadAgentMemory(
      {
        list: vi.fn().mockResolvedValue([
          { agentConfigId: "a1", chatId: "chat1", key: "k1", value: '{"x":1}' },
          { agentConfigId: "a1", chatId: "chat1", key: "k2", value: "plain" },
        ]),
      } as never,
      "a1",
      "chat1",
    );
    expect(memory).toEqual({ k1: { x: 1 }, k2: "plain" });
  });

  it("handles built-in agent fallbacks, generation replay, and start-generation input validation", () => {
    expect(builtInAgentType({ agentType: "world-state" })).toBe("world-state");
    expect(isBuiltInAgent({ type: "world-state" })).toBe(true);
    expect(buildBuiltInAgentFallback("world-state", { allowDisabled: true })?.id).toBe("builtin:world-state");

    const replay = normalizeGenerationReplay(
      buildGenerationReplay({
        impersonate: true,
        userMessage: "Wave hello",
        generationGuide: "Steer warmly",
        generationGuideSource: "guide",
      }),
    );
    const regen: Record<string, unknown> = {};
    expect(applyGenerationReplayToRegenerateInput(regen, replay)).toBe(true);
    expect(regen.impersonate).toBe(true);
    expect(regen.userMessage).toBe("Wave hello");

    expect(
      applyCachedContextInjectionsToRegenerateInput(regen, [
        { agentType: "director", text: "skip me" },
        { agentType: "knowledge-router", text: "keep me" },
      ]),
    ).toBe(true);
    expect(regen.agentInjectionOverrides).toEqual([{ agentType: "knowledge-router", text: "keep me" }]);

    const normalized = normalizeStartGenerationInput({ chatId: "c1" });
    expect(normalized.streaming).toBe(true);
    expect(normalized.userStatus).toBe("active");
    expect(() => normalizeStartGenerationInput({})).toThrow("Invalid generation request");
  });

  it("parses world-state agent patches and validates/completes sprite expressions", () => {
    expect(
      worldStatePatchFromAgentData("Tavern - Rainy - Evening - 18°C", {
        sourceText: "It was Tuesday evening at 18°C.",
      }),
    ).toMatchObject({ location: "Tavern", weather: "Rainy", date: "Tuesday", temperature: "18°C" });

    expect(normalizeSpriteDisplayModes(["fullBody", "expressions"])).toEqual(["full-body", "expressions"]);
    const avail = buildAvailableSpriteCharacter("c1", "The Fox", ["joy_01", "joy_02", "neutral", "blush"])!;
    expect(avail.expressionChoices).toEqual(["joy", "neutral", "blush"]);
    const completed = completeRequiredSpriteExpressionEntries([], [avail], ["c1"], {
      defaultSourceText: "The Fox blushes brightly.",
    });
    expect(completed.expressions).toEqual([
      { characterId: "c1", characterName: "The Fox", expression: "blush", transition: "crossfade" },
    ]);
  });

  it("streams and normalizes prompt preset reviews", async () => {
    const events: Array<{ type: string; data: string }> = [];
    for await (const ev of reviewPromptPreset(
      {
        storage: {
          get: vi.fn().mockResolvedValue({ id: "p1", name: "Main", wrapFormat: "xml" }),
          promptFull: vi.fn().mockResolvedValue({
            preset: { id: "p1", sectionOrder: ["s1"] },
            groups: [],
            choiceBlocks: [],
            sections: [{ id: "s1", name: "System", role: "system", content: "Be kind.", enabled: true }],
          }),
          list: vi.fn().mockResolvedValue([]),
        } as never,
        llm: {
          complete: vi.fn().mockResolvedValue('<think>hmm</think>{"overall_score":9,"summary":"Great"}'),
        } as never,
      },
      { presetId: "p1", connectionId: "conn-1", streaming: false },
    )) {
      events.push(ev);
    }
    expect(events.map((e) => e.type)).toEqual(["token", "done"]);
    expect(JSON.parse(events[1]!.data)).toEqual({ overall_score: 9, summary: "Great" });
  });
});
