import { describe, expect, it } from "vitest";
import { systemClock } from "../core/clock";
import { createId } from "../core/ids";
import { parseJsonArray, parseJsonObject } from "../core/json";
import {
  humanizeIdleDuration,
  resolveDeferredCharacterMacros,
  resolveMacros,
  type MacroContext,
} from "./macros/macro-engine";
import { parseGameJsonish } from "./parsing-jsonish";
import {
  prepareKeywordMatcher,
  testPreparedPrimaryKeysAsync,
  testPreparedSecondaryKeysAsync,
  testPrimaryKeys,
} from "./regex/lorebook-keyword-matching";
import { applyRegexReplacement } from "./regex/regex-replacement";
import { isPatternSafe } from "./regex/regex-safety";
import { estimateAgentLoadCost } from "./scoring/agent-cost";
import {
  appendChatSummaryEntryToMetadata,
  compileChatSummaryEntries,
  normalizeChatSummaryMetadata,
} from "./text/chat-summary-entries";
import { collapseExcessBlankLines } from "./text/newlines";
import { cleanPromptText } from "./text/prompt-comments";
import { nameToXmlTag } from "./text/xml-wrapper";
import { formatZonedDate, formatZonedIsoDateTime, formatZonedTime, normalizeUserTimeZone } from "./time/timezone";
import { applyQuestUpdatesToPlayerStats, mergeCustomTrackerFieldsFromAgent } from "./tracker-state/player-stats";
import { coerceTrackerStateTextFields } from "./tracker-state/tracker-state-text";
import { createInlineThinkingStreamParser, extractLeadingThinkingBlocks } from "../generation-core/llm/inline-thinking";
import { semanticShortlistLorebookEntries } from "../generation-core/lorebooks/embeddings";
import { entryInclusionGroups, scanForActivatedEntriesWithTrace } from "../generation-core/lorebooks/keyword-scanner";
import { injectAtDepth, processActivatedEntries } from "../generation-core/lorebooks/prompt-injector";
import { registerHostRegexRunner, vmRegexExecutor } from "../generation-core/lorebooks/regex-timeout";
import { wrapContent, wrapGroup } from "../generation-core/prompt/format-engine";
import { mergeAdjacentMessages, squashLeadingSystemMessages } from "../generation-core/prompt/merger";
import { applyRegexScriptsToPromptMessages } from "../generation-core/regex/regex-application";

describe("TB-3a engine shared, core & generation-core golden contracts", () => {
  it("covers core clock, ids, and json parsers", () => {
    expect(typeof systemClock.nowMs()).toBe("number");
    expect(createId("msg").startsWith("msg_")).toBe(true);
    expect(parseJsonObject('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonObject("[1,2]")).toEqual({});
    expect(parseJsonArray("[1,2]")).toEqual([1, 2]);
    expect(parseJsonArray('{"a":1}')).toEqual([]);
  });

  it("covers macro-engine variables, conditionals, deferred character macros, and idle duration", () => {
    const ctx: MacroContext = {
      user: "Chai",
      char: "Luna",
      characters: ["Luna", "Sol"],
      variables: {},
      chatId: "chat-42",
      characterFields: { description: "A silver fox" },
    };
    const out = resolveMacros(
      '{{setvar::mood::calm}}{{// ignored}}{{#if char == "Luna"}}Hi {{user}}, {{getvar::mood}} {{uppercase}}fox{{/uppercase}}{{/if}}',
      ctx,
    );
    expect(out).toBe("Hi Chai, calm FOX");

    const deferred = resolveMacros('{{#if char == "Sol"}}Sun{{else}}Moon{{/if}}: {{char}}', ctx, {
      deferCharacterMacros: "names",
    });
    expect(resolveDeferredCharacterMacros(deferred, { name: "Sol" }, ctx)).toBe("Sun: Sol");
    expect(humanizeIdleDuration(new Date(Date.now() - 120_000).toISOString(), new Date())).toBe("2 minutes");
  });

  it("covers parseGameJsonish, regex-safety, regex-replacement, and keyword matching", async () => {
    expect(parseGameJsonish('```json\n{\n  // comment\n  "a": "hi"\n  "b": [1, 2,]\n}\n```')).toEqual({
      a: "hi",
      b: [1, 2],
    });
    expect(isPatternSafe("(a+)+")).toBe(false);
    expect(isPatternSafe("(a|a)+")).toBe(false);
    expect(isPatternSafe(".*.*")).toBe(false);
    expect(isPatternSafe("\\bdragon\\b")).toBe(true);

    expect(applyRegexReplacement("hello world", /(hello) (world)/, "\\u$1 \\U$2\\E!")).toBe("Hello WORLD!");

    expect(
      testPrimaryKeys(["cat"], "concatenate", { useRegex: false, matchWholeWords: true, caseSensitive: false }).matched,
    ).toBe(false);
    const prepared = prepareKeywordMatcher(["cat", "dog"], {
      useRegex: false,
      matchWholeWords: true,
      caseSensitive: false,
    });
    expect((await testPreparedPrimaryKeysAsync(prepared, "a cat naps")).matchedKeys).toEqual(["cat"]);
    expect(await testPreparedSecondaryKeysAsync(prepared, "a cat naps", "and_all")).toBe(false);
    expect(await testPreparedSecondaryKeysAsync(prepared, "a cat naps", "or")).toBe(true);
  });

  it("covers agent-cost, summary entries, text helpers, timezone, and tracker-state helpers", () => {
    const cost = estimateAgentLoadCost(
      [
        { type: "html", phase: "post_response", connectionId: null, promptTemplate: "abcd" },
        { type: "world-state", phase: "post_response", connectionId: null, promptTemplate: "a".repeat(16000) },
      ],
      "conn-1",
    );
    expect(cost.extraCalls).toBe(1);
    expect(cost.level).toBe("high");

    const appended = appendChatSummaryEntryToMetadata(
      { summary: "Old arc" },
      { content: "New arc" },
      { now: "2026-01-01T00:00:00.000Z" },
    );
    expect(appended.entries).toHaveLength(2);
    expect(compileChatSummaryEntries(appended.entries)).toBe("Old arc\n\nNew arc");
    expect(normalizeChatSummaryMetadata({ summaryEntries: appended.entries }).summary).toBe("Old arc\n\nNew arc");

    expect(collapseExcessBlankLines("a\n\n\n\nb")).toBe("a\n\nb");
    expect(cleanPromptText("Hi {{// note}}\n\n\nThere")).toBe("Hi \n\nThere");
    expect(nameToXmlTag("World Info (Before)")).toBe("world_info_before");

    expect(normalizeUserTimeZone("America/New_York")).toBe("America/New_York");
    expect(normalizeUserTimeZone("Mars/Olympus")).toBeUndefined();
    const d = new Date("2026-06-15T15:30:00Z");
    expect(formatZonedDate(d, "UTC")).toBe("2026-06-15");
    expect(formatZonedTime(d, "UTC")).toBe("15:30");
    expect(formatZonedIsoDateTime(d, "UTC")).toBe("2026-06-15T15:30:00+00:00");

    const mergedFields = mergeCustomTrackerFieldsFromAgent(
      [{ customFieldId: "manual-1", name: "Gold", value: "50" }],
      [{ customFieldId: "f1", name: "Mood", value: "Calm" }],
    );
    expect(mergedFields.map((f) => f.name)).toEqual(["Mood", "Gold"]);

    const questResult = applyQuestUpdatesToPlayerStats({}, [
      { action: "create", questName: "Find Key", objectives: ["Search desk"] },
    ]);
    expect(questResult.changed).toBe(true);
    expect(questResult.playerStats.activeQuests[0]?.name).toBe("Find Key");

    expect(coerceTrackerStateTextFields({ location: { name: "Harbor" }, weather: ["Rain", "Fog"] })).toEqual({
      location: "Harbor",
      weather: "Rain, Fog",
    });
  });

  it("covers generation-core inline-thinking, embeddings, keyword-scanner, prompt-injector, regex-timeout, format-engine, merger, and regex-application", async () => {
    const parser = createInlineThinkingStreamParser();
    const parts = [...parser.push("<thi"), ...parser.push("nk>plan</think>Hello")].concat(parser.flush());
    expect(
      parts
        .filter((p) => p.type === "thinking")
        .map((p) => p.text)
        .join(""),
    ).toBe("plan");
    expect(
      parts
        .filter((p) => p.type === "content")
        .map((p) => p.text)
        .join(""),
    ).toBe("Hello");
    expect(extractLeadingThinkingBlocks("<think>a</think>  Hi")).toEqual({
      cleanText: "  Hi",
      leadingThinking: "<think>a</think>",
    });

    const entry = {
      id: "e1",
      lorebookId: "lb1",
      name: "Dragon",
      content: "Ancient wyrm",
      keys: ["dragon"],
      secondaryKeys: [],
      enabled: true,
      constant: false,
      selective: false,
      selectiveLogic: "and" as const,
      order: 10,
      position: 0,
      depth: 0,
      role: "system" as const,
      scanDepth: null,
      caseSensitive: false,
      matchWholeWords: false,
      useRegex: false,
      probability: 100,
      sticky: null,
      cooldown: null,
      delay: null,
      activationConditions: [],
      schedule: null,
      excludeFromVectorization: false,
      embedding: [1, 0],
      group: "beasts, legends",
    };
    expect(entryInclusionGroups(entry)).toEqual(["beasts", "legends"]);
    const shortlist = await semanticShortlistLorebookEntries([entry as never], "", {
      chatEmbedding: [1, 0],
      threshold: 0.5,
    });
    expect(shortlist?.[0]?.entry.id).toBe("e1");

    const scan = await scanForActivatedEntriesWithTrace(
      [{ role: "user", content: "A dragon approaches" }],
      [entry as never],
    );
    expect(scan.activatedEntries).toHaveLength(1);
    expect(scan.activatedEntries[0]?.matchedLatestUserMessage).toBe(true);

    const processed = processActivatedEntries(scan.activatedEntries, 100);
    expect(processed.worldInfoBefore).toBe("Ancient wyrm");
    expect(
      injectAtDepth([{ role: "user", content: "Hi" }], [{ role: "system", content: "Note", depth: 0 }]),
    ).toHaveLength(2);

    registerHostRegexRunner((src, flags, txt) => new RegExp(src, flags).test(txt));
    try {
      expect(await vmRegexExecutor(/dragon/i, "Dragon")).toBe(true);
      expect(await vmRegexExecutor(/(a+)+/, "aaaa")).toBe(false);
    } finally {
      registerHostRegexRunner(null);
    }

    expect(wrapContent("Body", "World Info", "xml")).toBe("<world_info>\n    Body\n</world_info>");
    expect(wrapGroup("Child", "Section", "markdown")).toBe("# Section\nChild");

    const merged = mergeAdjacentMessages([
      { role: "system", content: "A" },
      { role: "system", content: "B" },
      { role: "user", content: "C" },
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0]?.content).toBe("A\n\nB");
    expect(
      squashLeadingSystemMessages([
        { role: "system", content: "1" },
        { role: "system", content: "2" },
        { role: "user", content: "3" },
      ]),
    ).toHaveLength(2);

    const msgs = [
      { role: "system", content: "foo", contextKind: "prompt" },
      { role: "assistant", content: "foo", contextKind: "history" },
    ];
    applyRegexScriptsToPromptMessages(msgs, [
      { enabled: true, findRegex: "foo", replaceString: "bar", placement: ["ai_output"], promptOnly: true },
    ]);
    expect(msgs[0]?.content).toBe("foo");
    expect(msgs[1]?.content).toBe("bar");
  });
});
