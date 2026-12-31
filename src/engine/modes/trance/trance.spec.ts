import { describe, expect, it, vi } from "vitest";

import type { LlmGateway } from "../../capabilities/llm";
import type { StorageEntity, StorageGateway } from "../../capabilities/storage";
import { filterAgentIdsForChatMode } from "../../contracts/types/agent";
import { getEffectiveMemoryRecallEnabled } from "../../contracts/types/chat";
import type { TranceRequest, TranceState } from "../../contracts/types/trance";
import {
  buildTranceRequestPrompt,
  buildTranceSystemPrompt,
  isTranceMultiCharacterCast,
  pickTranceShape,
  TRANCE_DEEPENERS,
  TRANCE_THREADS,
  TRANCE_WAYS_IN,
  tranceSessionExcerpt,
} from "./prompts";
import {
  createTranceState,
  defaultTranceRequest,
  normalizeTranceRequest,
  normalizeTranceScript,
  readTranceState,
  tranceChapters,
  tranceEstimatedMinutes,
  tranceStage,
  tranceReadingPace,
  tranceTargetBeats,
  tranceTargetLines,
  TRANCE_MAX_LINES,
  quickTranceRequest,
  withTranceRun,
  TRANCE_RUN_LIMIT,
} from "./request";
import {
  generateTranceChapter,
  generateTranceScript,
  parseTranceReply,
  splitTranceLine,
  TranceScriptParseError,
} from "./script";
import { parseTrancePitchReply, suggestTrancePitches, TrancePitchParseError } from "./pitches";
import { deleteTranceChapter, recordTranceRun, saveTranceRequest, tranceButtonLabel } from "./session";
import { buildTranceShare, openSharedTrance, parseTranceShare, tranceShareFilename } from "./share";
import { tranceSessionLines } from "../../shared/text/chat-transcript";

function lines(prefix: string, count: number): string {
  return Array.from({ length: count }, (_, index) => `${prefix} ${index + 1}.`).join("\n");
}

function beatBlocks(prefix: string, count: number): string {
  return Array.from({ length: count }, (_, index) => `${prefix} ${index + 1}.\n(quiet beat)`).join("\n\n");
}

function reply(options: { ending?: "wake" | "sleep"; beats?: number; skip?: string[] } = {}): string {
  const count = options.beats ?? 24;
  const skip = new Set(options.skip ?? []);
  const sections: Array<[string, string]> = [
    ["## session", beatBlocks("Stay with me", count)],
    ["## exit: gentle", lines("Coming up", 5)],
    ["## exit: calm", lines("You are safe", 6)],
  ];
  return sections
    .filter(([heading]) => !skip.has(heading))
    .map(([heading, body]) => `${heading}\n${body}`)
    .join("\n\n");
}

describe("trance request", () => {
  it("normalizes unknown values to defaults and keeps sexual features out of gentle sessions", () => {
    const request = normalizeTranceRequest({
      type: "gentle",
      category: "nope",
      features: ["fractionation", "arousal", "orgasm", "made-up"],
      mood: "anxious",
      minutes: 7,
      ending: "sleep",
      idea: "x".repeat(2000),
    });
    expect(request.category).toBe("relax");
    expect(request.features).toEqual(["fractionation"]);
    // Sessions saved before moods were a list stored a single `mood`.
    expect(request.moods).toEqual(["anxious"]);
    expect(request.minutes).toBe(10);
    expect(request.ending).toBe("sleep");
    expect(request.idea.length).toBe(600);
  });

  it("keeps sexual features for erotic and kinky sessions", () => {
    expect(normalizeTranceRequest({ type: "kinky", features: ["orgasm", "obedience"] }).features).toEqual([
      "obedience",
      "orgasm",
    ]);
  });

  it("defaults fresh requests to scene/wrap, legacy missing style to trance, and strips trance features outside trance", () => {
    expect(defaultTranceRequest()).toMatchObject({ style: "scene", ending: "wrap", minutes: 10, features: [] });
    expect(normalizeTranceRequest({ type: "kinky", features: ["obedience"] })).toMatchObject({
      style: "trance",
      ending: "wake",
      features: ["obedience"],
    });
    expect(normalizeTranceRequest({ style: "scene", type: "kinky", features: ["obedience", "arousal"] })).toMatchObject(
      {
        style: "scene",
        ending: "wrap",
        features: [],
      },
    );
    expect(normalizeTranceRequest({ style: "unwind", features: ["fractionation"] }).features).toEqual([]);
    expect(tranceTargetBeats(5)).toBe(16);
    expect(tranceTargetBeats(10)).toBe(32);
    expect(tranceTargetBeats(20)).toBe(64);
    expect(tranceTargetBeats(30)).toBe(76);
  });

  it("normalizes both beat-based and legacy line-based scripts", () => {
    expect(
      normalizeTranceScript({ beats: [{ text: "First beat." }], lines: [], exits: { gentle: [], calm: [] } }),
    ).toMatchObject({
      beats: [{ text: "First beat." }],
      lines: [],
    });
    expect(
      normalizeTranceScript({ lines: [{ phase: "induction", text: "Legacy." }], exits: { gentle: [], calm: [] } }),
    ).toMatchObject({
      lines: [{ phase: "induction", text: "Legacy." }],
    });
    expect(normalizeTranceScript({ beats: [], lines: [] })).toBeNull();
  });

  it("reads stored state and reports the stage", () => {
    expect(readTranceState({})).toBeNull();
    expect(tranceStage(null)).toBe("request");
    const state = createTranceState(defaultTranceRequest());
    expect(tranceStage(readTranceState({ trance: state }))).toBe("script");
    const withScript = {
      ...state,
      script: {
        lines: [{ phase: "induction", text: "Hi" }],
        exits: { gentle: [], calm: [] },
        connectionId: "c",
        createdAt: "t",
      },
    };
    expect(tranceStage(readTranceState({ trance: withScript }))).toBe("ready");
  });

  it("maps minutes to lines and back", () => {
    expect(tranceTargetLines(10)).toBe(100);
    expect(tranceEstimatedMinutes(100)).toBe(10);
    expect(tranceEstimatedMinutes(3)).toBe(1);
  });

  it("writes for a reader's own pace, capped so one call can write it", () => {
    expect(tranceTargetLines(5, 30)).toBe(150);
    expect(tranceTargetLines(20, 30)).toBe(TRANCE_MAX_LINES);
    expect(tranceEstimatedMinutes(150, 30)).toBe(5);
    expect(tranceEstimatedMinutes(300, 30)).toBe(10);
  });

  it("learns the reading pace from real runs and ignores runs that weren't reading", () => {
    // Real pressed-through runs from the Pi: 52 lines in 88 s and 207 s, 79 lines in 153 s, and a run left open.
    const runs = [
      { lines: 52, seconds: 88 },
      { lines: 52, seconds: 207 },
      { lines: 79, seconds: 153 },
      { lines: 79, seconds: 1182 },
    ];
    expect(tranceReadingPace(runs)).toBe(30);
    expect(tranceReadingPace([{ lines: 60, seconds: 180 }])).toBe(20);
    expect(tranceReadingPace([{ lines: 50, seconds: 600 }])).toBe(10);
    expect(tranceReadingPace([])).toBe(10);
  });

  it("keeps a run's pace and line count, and drops bad ones", () => {
    const base = { finishedBy: "completed" as const, rating: null, fullyAwake: null, note: "", seconds: 90, at: "x" };
    let state = withTranceRun(createTranceState(defaultTranceRequest()), { ...base, pace: "press", lines: 52 });
    expect(state.runs[0]).toMatchObject({ pace: "press", lines: 52 });
    state = withTranceRun(state, { ...base, pace: "sideways" as never, lines: -3 });
    expect(state.runs[0]).not.toHaveProperty("pace");
    expect(state.runs[0]).not.toHaveProperty("lines");
  });

  it("keeps runs newest first and capped", () => {
    let state = createTranceState(defaultTranceRequest());
    for (let index = 0; index < TRANCE_RUN_LIMIT + 3; index += 1) {
      state = withTranceRun(state, {
        finishedBy: "completed",
        rating: 7,
        fullyAwake: true,
        note: `${index}`,
        seconds: 600,
        at: `${index}`,
      });
    }
    expect(state.runs).toHaveLength(TRANCE_RUN_LIMIT);
    expect(state.runs[0]!.note).toBe(`${TRANCE_RUN_LIMIT + 2}`);
  });

  it("drops out-of-range ratings", () => {
    const state = withTranceRun(createTranceState(defaultTranceRequest()), {
      finishedBy: "stop",
      rating: 11,
      fullyAwake: null,
      note: "",
      seconds: null,
      at: "t",
    });
    expect(state.runs[0]!.rating).toBeNull();
  });
});

describe("trance mode gates", () => {
  it("runs no agents and no memory recall", () => {
    expect([...filterAgentIdsForChatMode(["world-state", "expression"], "trance")]).toEqual([]);
    expect(getEffectiveMemoryRecallEnabled("trance", { enableMemoryRecall: true })).toBe(false);
  });
});

describe("trance prompt", () => {
  const tranceRequest: TranceRequest = {
    ...defaultTranceRequest(),
    style: "trance",
    type: "kinky",
    ending: "wake",
    features: ["obedience"],
    moods: ["anxious", "lonely"],
    moodNote: "long day",
    idea: "a puppet in a box",
  };

  it("keeps hypnosis boilerplate out of scene and unwind prompts, and drops therapist hedging on kinky", () => {
    const scene = buildTranceSystemPrompt("scene", "kinky");
    expect(scene).toMatch(/Style: Scene/);
    expect(scene).toMatch(/parentheses/);
    expect(scene).not.toMatch(/## exit: gentle/);
    expect(scene).not.toMatch(/might, may, perhaps/);
    expect(scene).not.toMatch(/<[a-z]+>/);

    const unwind = buildTranceSystemPrompt("unwind", "gentle");
    expect(unwind).toMatch(/Style: Unwind/);
    expect(unwind).not.toMatch(/## exit: gentle/);
    expect(unwind).not.toMatch(/wandering mind/);

    const trance = buildTranceSystemPrompt("trance", "kinky");
    expect(trance).toMatch(/## session/);
    expect(trance).toMatch(/## exit: gentle/);
    expect(trance).toMatch(/## exit: calm/);
    expect(trance).not.toMatch(/might, may, perhaps/);
    expect(trance).not.toMatch(/both outcomes/);
    expect(trance).not.toMatch(/Don't name other people from their life/);
  });

  it("includes character systemPrompt and bounded lorebook entries in the request prompt", () => {
    const sceneReq: TranceRequest = { ...defaultTranceRequest(), style: "scene", idea: "midnight blood feeding" };
    const prompt = buildTranceRequestPrompt(
      sceneReq,
      {
        name: "Harlequin",
        description: "{{char}} collects insects.",
        systemPrompt: "{{char}} speaks in sharp provocations.",
      },
      pickTranceShape(() => 0),
      [],
      26,
      "- Circus Lore: Pierrot watches from the rafters.",
    );
    expect(prompt).toMatch(/### Harlequin/);
    expect(prompt).toMatch(/Voice and portrayal rules: Harlequin speaks in sharp provocations\./);
    expect(prompt).toMatch(/## World and lore/);
    expect(prompt).toMatch(/Pierrot watches from the rafters\./);
    expect(prompt).toMatch(/about 26 beats/);
    expect(prompt).not.toMatch(/Way in/);
  });

  it("picks a way in, deepener and thread at random for trance style", () => {
    expect(pickTranceShape(() => 0)).toEqual({
      wayIn: TRANCE_WAYS_IN[0],
      deepener: TRANCE_DEEPENERS[0],
      thread: TRANCE_THREADS[0],
    });
    const last = pickTranceShape(() => 0.999999);
    expect(last.wayIn).toBe(TRANCE_WAYS_IN.at(-1));
    expect(last.deepener).toBe(TRANCE_DEEPENERS.at(-1));
    expect(last.thread).toBe(TRANCE_THREADS.at(-1));
    const prompt = buildTranceRequestPrompt(
      tranceRequest,
      { name: "Jester" },
      pickTranceShape(() => 0),
    );
    expect(prompt).toContain(`Way in (woven into your style): ${TRANCE_WAYS_IN[0]}`);
    expect(prompt).toContain(`Deepener (woven into your style): ${TRANCE_DEEPENERS[0]}`);
    expect(prompt).toContain(TRANCE_THREADS[0]);
    expect(prompt).not.toMatch(/## Earlier scripts/);
  });

  it("no deepener is a plain count down: that's what models fall back to on their own", () => {
    for (const deepener of TRANCE_DEEPENERS) expect(deepener).not.toMatch(/count(?:ing)? down from/i);
  });

  it("lists earlier scripts with the character so the new one goes somewhere else", () => {
    const prompt = buildTranceRequestPrompt(
      tranceRequest,
      { name: "Jester" },
      pickTranceShape(() => 0),
      [["The boat is moving.", "Stay still."], ["The tent is quiet."]],
    );
    expect(prompt).toMatch(/## Earlier scripts with this character/);
    expect(prompt).toMatch(/Script 1:\n> The boat is moving\.\n> Stay still\.\nScript 2:\n> The tent is quiet\./);
  });

  it("excerpts representative beats/lines from an earlier script", () => {
    const entries = Array.from({ length: 16 }, (_, index) => ({ text: `beat ${index + 1}` }));
    const excerpt = tranceSessionExcerpt(entries);
    expect(excerpt).toHaveLength(8);
    expect(excerpt[0]).toBe("beat 1");
    expect(excerpt.at(-1)).toBe("beat 16");
  });

  it("puts the character, mood, idea and beat length in the request", () => {
    const prompt = buildTranceRequestPrompt(
      tranceRequest,
      { name: "Jester", description: "{{char}} teases {{user}}." },
      pickTranceShape(() => 0),
    );
    expect(prompt).toMatch(/### Jester/);
    expect(prompt).toMatch(/Jester teases the listener\./);
    expect(prompt).toMatch(/anxious/);
    expect(prompt).toMatch(/In their words: long day/);
    expect(prompt).toMatch(/lonely/);
    expect(prompt).toMatch(/a puppet in a box/);
    expect(prompt).toMatch(/about 32 beats/);
    expect(prompt).toMatch(/Obedience/);
  });
});

describe("parseTranceReply", () => {
  it("parses beat blocks for scene and unwind without requiring exits, and falls back to lines when blank lines are omitted", () => {
    const raw = "(leans closer)\nHold still.\n\nDon't look away.\n\n(soft laugh) Good.";
    const parsed = parseTranceReply(raw, "wrap", "scene");
    expect(parsed.beats).toHaveLength(3);
    expect(parsed.beats[0]).toEqual({ text: "(leans closer)\nHold still." });
    expect(parsed.exits).toEqual({ gentle: [], calm: [] });

    const singleBlock = parseTranceReply("First line.\nSecond line.\nThird line.", "wrap", "unwind");
    expect(singleBlock.beats).toEqual([{ text: "First line." }, { text: "Second line." }, { text: "Third line." }]);
  });

  it("reads trance session beats and keeps exits apart", () => {
    const parsed = parseTranceReply(reply({ beats: 6 }), "wake", "trance");
    expect(parsed.beats).toHaveLength(6);
    expect(parsed.beats[0]!.text).toBe("Stay with me 1.\n(quiet beat)");
    expect(parsed.exits.gentle).toHaveLength(5);
    expect(parsed.exits.calm).toHaveLength(6);
  });

  it("cleans bullets, numbers and quotes and tolerates legacy phase headings", () => {
    const raw = reply({ beats: 4 }).replace("## session\n", "### Induction:\n- “Look at me.”\n\n2) Breathe.\n\n");
    const parsed = parseTranceReply(raw, "wake", "trance");
    expect(parsed.beats[0]).toEqual({ text: "Look at me.", phase: "induction" });
    expect(parsed.beats[1]).toEqual({ text: "Breathe.", phase: "induction" });
  });

  it("fails on empty output, too few beats, or missing trance exits", () => {
    expect(() => parseTranceReply("   ", "wrap", "scene")).toThrow(TranceScriptParseError);
    expect(() => parseTranceReply("One beat.\n\nTwo beats.", "wrap", "scene")).toThrow(/too few beats/);
    expect(() => parseTranceReply(reply({ skip: ["## exit: calm"] }), "wake", "trance")).toThrow(/no calm exit/);
    expect(() => parseTranceReply(reply({ skip: ["## exit: gentle"] }), "wake", "trance")).toThrow(/no gentle exit/);
  });

  it("splits long lines at sentence ends only", () => {
    const long = `${"Breathe in slowly and feel it. ".repeat(6)}And out.`;
    const parts = splitTranceLine(long.trim());
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.length <= 140)).toBe(true);
    const oneSentence = "word ".repeat(40).trim();
    expect(splitTranceLine(oneSentence)).toEqual([oneSentence]);
  });
});

describe("tranceButtonLabel", () => {
  it("affirming words follow the phase and never repeat the previous word", () => {
    expect(["Slowly waking", "More aware", "Almost awake", "Feeling brighter"]).toContain(
      tranceButtonLabel("wake", "3...", null, "affirming"),
    );
    let previous: string | null = null;
    for (const text of ["a", "b", "c", "d", "e", "f", "g"]) {
      const label = tranceButtonLabel("deepener", text, previous, "affirming");
      expect(label).not.toBe(previous);
      previous = label;
    }
    expect(tranceButtonLabel("induction", "same", null, "affirming")).toBe(
      tranceButtonLabel("induction", "same", null, "affirming"),
    );
  });

  it("quiet words never name a feeling, in any phase", () => {
    const seen = new Set<string>();
    for (const phase of ["pretalk", "induction", "deepener", "suggestions", "wake", "sleep", "exit"] as const) {
      let previous: string | null = null;
      for (const text of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
        const label = tranceButtonLabel(phase, text, previous, "quiet");
        expect(label).not.toBe(previous);
        seen.add(label);
        previous = label;
      }
    }
    expect([...seen].sort()).toEqual(["Go on", "Next", "Okay"]);
  });
});

function storageFor(state: TranceState | null, chat: Record<string, unknown> = {}) {
  const chats = new Map<string, Record<string, unknown>>([
    [
      "s1",
      {
        id: "s1",
        mode: "trance",
        connectionId: "conn",
        characterIds: ["jester"],
        metadata: state ? { trance: state } : {},
        ...chat,
      },
    ],
  ]);
  const patches: Array<Record<string, unknown>> = [];
  const updates: Array<Record<string, unknown>> = [];
  const storage = {
    async get<T = unknown>(entity: StorageEntity, id: string): Promise<T | null> {
      if (entity === "chats") return (chats.get(id) ?? null) as T | null;
      if (entity === "characters" && id === "jester")
        return { id, data: { name: "Jester", description: "A clown." } } as T;
      return null;
    },
    async list<T = unknown>(entity: StorageEntity): Promise<T[]> {
      return (entity === "chats" ? [...chats.values()] : []) as T[];
    },
    async update(entity: StorageEntity, id: string, value: Record<string, unknown>) {
      updates.push(value);
      if (entity === "chats") chats.set(id, { ...chats.get(id), ...value });
      return chats.get(id);
    },
    async patchChatMetadata(id: string, patch: Record<string, unknown>) {
      patches.push(patch);
      const row = chats.get(id)!;
      chats.set(id, { ...row, metadata: { ...(row.metadata as object), ...patch } });
    },
  } as unknown as StorageGateway;
  return { storage, chats, patches, updates };
}

function llmReplying(...replies: string[]) {
  const complete = vi.fn(async () => replies.shift() ?? "");
  return { llm: { complete } as unknown as LlmGateway, complete };
}

describe("generateTranceScript", () => {
  const sceneState = createTranceState(defaultTranceRequest());
  const tranceState = createTranceState({ ...defaultTranceRequest(), style: "trance", ending: "wake" });

  it("writes a beat-based scene script with systemPrompt and without hypnosis exits", async () => {
    const { storage, patches } = storageFor(sceneState);
    const origGet = storage.get.bind(storage);
    storage.get = (async (entity: StorageEntity, id: string) => {
      if (entity === "characters" && id === "jester") {
        return {
          id,
          data: { name: "Jester", description: "A clown.", system_prompt: "Always speak in sharp riddles." },
        };
      }
      return origGet(entity, id);
    }) as StorageGateway["get"];
    const { llm, complete } = llmReplying(beatBlocks("Listen closely", 24));
    const next = await generateTranceScript({ storage, llm }, "s1", { now: () => new Date("2026-11-12T00:00:00Z") });
    expect(complete).toHaveBeenCalledOnce();
    const sent = (
      complete.mock.calls[0] as unknown as [{ messages: Array<{ content: string }>; connectionId: string }]
    )[0];
    expect(sent.connectionId).toBe("conn");
    expect(sent.messages[1]!.content).toMatch(/### Jester/);
    expect(sent.messages[1]!.content).toMatch(/Voice and portrayal rules: Always speak in sharp riddles\./);
    expect(next.script?.beats).toHaveLength(24);
    expect(next.script?.lines).toEqual([]);
    expect(next.script?.exits).toEqual({ gentle: [], calm: [] });
    expect(next.script?.createdAt).toBe("2026-11-12T00:00:00.000Z");
    expect(patches).toHaveLength(1);
  });

  it("injects matching linked lorebook entries and degrades gracefully when lorebook lookup fails", async () => {
    const { storage } = storageFor(createTranceState({ ...defaultTranceRequest(), idea: "Pierrot in the rafters" }));
    const origList = storage.list.bind(storage);
    storage.list = (async (entity: StorageEntity) => {
      if (entity === "lorebooks") {
        return [{ id: "lb1", name: "Circus", scope: "character", characterIds: ["jester"], enabled: true }];
      }
      return origList(entity);
    }) as StorageGateway["list"];
    storage.listLorebookEntries = (async (lorebookId: string) =>
      lorebookId === "lb1"
        ? [
            {
              id: "e1",
              lorebookId: "lb1",
              name: "Pierrot",
              keys: ["pierrot"],
              content: "Pierrot lingers quietly near the rafters.",
              enabled: true,
            },
          ]
        : []) as StorageGateway["listLorebookEntries"];
    const { llm, complete } = llmReplying(beatBlocks("Stay still", 24));
    await generateTranceScript({ storage, llm }, "s1");
    const sent = (complete.mock.calls[0] as unknown as [{ messages: Array<{ content: string }> }])[0];
    expect(sent.messages[1]!.content).toMatch(/## World and lore/);
    expect(sent.messages[1]!.content).toMatch(/Pierrot lingers quietly near the rafters\./);

    // Storage failure on lorebook lookup degrades cleanly without failing script generation.
    storage.list = (async (entity: StorageEntity) => {
      if (entity === "lorebooks") throw new Error("lore db offline");
      return origList(entity);
    }) as StorageGateway["list"];
    const fallback = llmReplying(beatBlocks("Stay still", 24));
    await expect(generateTranceScript({ storage, llm: fallback.llm }, "s1")).resolves.toBeTruthy();
  });

  it("retries once on a broken reply, then fails with what was wrong", async () => {
    const { storage } = storageFor(tranceState);
    const ok = llmReplying("no headings at all", reply({ beats: 24 }));
    await expect(generateTranceScript({ storage, llm: ok.llm }, "s1")).resolves.toBeTruthy();
    expect(ok.complete).toHaveBeenCalledTimes(2);

    const bad = llmReplying("nope", "still nope");
    await expect(generateTranceScript({ storage, llm: bad.llm }, "s1")).rejects.toThrow(/no gentle exit/);
  });

  it("asks again when far too short and keeps the longer script", async () => {
    const { storage } = storageFor(tranceState);
    const { llm, complete } = llmReplying(reply({ beats: 5 }), reply({ beats: 24 }));
    const next = await generateTranceScript({ storage, llm }, "s1", { random: () => 0.5 });
    expect(complete).toHaveBeenCalledTimes(2);
    expect(next.script?.beats).toHaveLength(24);
    const shapes = complete.mock.calls.map(
      (call) =>
        (call as unknown as [{ messages: Array<{ content: string }> }])[0].messages[1]!.content.match(
          /Way in [^\n]*\n[^\n]*\n[^\n]*/,
        )?.[0],
    );
    expect(shapes[0]).toContain(TRANCE_WAYS_IN[3]);
    expect(shapes[0]).toContain(TRANCE_DEEPENERS[2]);
    expect(shapes[0]).toContain(TRANCE_THREADS[2]);
    expect(shapes[1]).toBe(shapes[0]);
  });

  it("shows the writer this character's latest earlier scripts, so a new one doesn't repeat them", async () => {
    const script = (first: string, createdAt: string) => ({
      beats: [{ text: first }],
      lines: [],
      exits: { gentle: [], calm: [] },
      connectionId: "conn",
      createdAt,
    });
    const own = { ...sceneState, script: script("This session, first try.", "2026-11-12T05:00:00Z") };
    const { storage, chats } = storageFor(own);
    const other = (id: string, characterIds: string[], first: string | null, createdAt = "2026-11-10T00:00:00Z") =>
      chats.set(id, {
        id,
        mode: "trance",
        characterIds,
        metadata: { trance: { ...sceneState, script: first ? script(first, createdAt) : null } },
      });
    other("old", ["jester"], "Oldest.", "2026-11-01T00:00:00Z");
    other("new", ["jester"], "Newest other.", "2026-11-11T00:00:00Z");
    other("mid", ["jester"], "Middle.", "2026-11-05T00:00:00Z");
    other("someone-else", ["pierrot"], "Not this guide.");
    other("unwritten", ["jester"], null);
    chats.set("chat", { id: "chat", mode: "conversation", characterIds: ["jester"], metadata: {} });

    const { llm, complete } = llmReplying(beatBlocks("Fresh beat", 24));
    await generateTranceScript({ storage, llm }, "s1");
    const sent = (complete.mock.calls[0] as unknown as [{ messages: Array<{ content: string }> }])[0];
    const earlier = sent.messages[1]!.content.split("## Earlier scripts with this character")[1] ?? "";
    expect(earlier).toMatch(
      /Script 1:\n> This session, first try\.\nScript 2:\n> Newest other\.\nScript 3:\n> Middle\./,
    );
    expect(earlier).not.toMatch(/Oldest|Not this guide/);
  });

  it("leaves the earlier-scripts part out for a first script with this character", async () => {
    const { storage } = storageFor(sceneState);
    const { llm, complete } = llmReplying(beatBlocks("First", 24));
    await generateTranceScript({ storage, llm }, "s1");
    const sent = (complete.mock.calls[0] as unknown as [{ messages: Array<{ content: string }> }])[0];
    expect(sent.messages[1]!.content).not.toMatch(/Earlier scripts/);
  });

  it("retries short Long (20m) scripts under the 72% threshold and budgets reasoning headroom bounded by context", async () => {
    const longState = createTranceState({ ...defaultTranceRequest(), minutes: 20 });
    const { storage } = storageFor(longState);
    const { llm, complete } = llmReplying(beatBlocks("Scene beat", 35), beatBlocks("Fuller beat", 58));
    const next = await generateTranceScript({ storage, llm }, "s1");
    expect(complete).toHaveBeenCalledTimes(2);
    expect(next.script?.beats).toHaveLength(58);
    const firstCall = (
      complete.mock.calls[0] as unknown as [{ parameters: { maxTokens: number }; messages: Array<{ content: string }> }]
    )[0];
    expect(firstCall.messages[1]!.content).toContain("about 64 beats");
    expect(firstCall.parameters.maxTokens).toBe(14896);

    const smallCtx = storageFor(longState);
    const origGet = smallCtx.storage.get.bind(smallCtx.storage);
    smallCtx.storage.get = (async <T = unknown>(entity: StorageEntity, id: string): Promise<T | null> => {
      if (entity === "connections" && id === "conn") return { id, maxContext: 8192 } as T;
      return origGet(entity, id);
    }) as StorageGateway["get"];
    const bounded = llmReplying(beatBlocks("Bounded beat", 50));
    await generateTranceScript({ storage: smallCtx.storage, llm: bounded.llm }, "s1");
    const boundedCall = (bounded.complete.mock.calls[0] as unknown as [{ parameters: { maxTokens: number } }])[0];
    expect(boundedCall.parameters.maxTokens).toBe(3686);
  });

  it("keeps a short script when the retry fails to parse", async () => {
    const { storage } = storageFor(tranceState);
    const { llm } = llmReplying(reply({ beats: 5 }), "broken");
    const next = await generateTranceScript({ storage, llm }, "s1");
    expect(next.script?.beats).toHaveLength(5);
  });

  it("says what's missing before calling the model", async () => {
    const noConnection = storageFor(sceneState, { connectionId: null });
    const noCharacter = storageFor(sceneState, { characterIds: [] });
    const { llm, complete } = llmReplying();
    await expect(generateTranceScript({ storage: noConnection.storage, llm }, "s1")).rejects.toThrow(
      /model connection/,
    );
    await expect(generateTranceScript({ storage: noCharacter.storage, llm }, "s1")).rejects.toThrow(/character/);
    expect(complete).not.toHaveBeenCalled();
  });

  it("drops the reply when stopped", async () => {
    const { storage, patches } = storageFor(sceneState);
    const controller = new AbortController();
    const llm = {
      complete: vi.fn(
        () =>
          new Promise<string>((resolve) => {
            setTimeout(() => resolve(beatBlocks("Wait", 20)), 10);
          }),
      ),
    } as unknown as LlmGateway;
    const run = generateTranceScript({ storage, llm }, "s1", { signal: controller.signal });
    controller.abort();
    await expect(run).rejects.toThrow(/aborted/);
    expect(patches).toHaveLength(0);
  });
});

describe("saving requests and runs", () => {
  it("saves the connection, character and a fresh request, keeping past runs", async () => {
    const old = withTranceRun(createTranceState(defaultTranceRequest()), {
      finishedBy: "completed",
      rating: 8,
      fullyAwake: true,
      note: "",
      seconds: null,
      at: "t",
    });
    const { storage, chats } = storageFor(old);
    const saved = await saveTranceRequest(storage, {
      chatId: "s1",
      request: { ...defaultTranceRequest(), minutes: 20 },
      connectionId: "other",
      characterId: "jester",
    });
    expect(saved.script).toBeNull();
    expect(saved.runs).toHaveLength(1);
    expect(chats.get("s1")!.connectionId).toBe("other");
    expect(chats.get("s1")!.characterIds).toEqual(["jester"]);
    expect(chats.get("s1")!.name).toBe("Jester - Script");
  });

  it("leaves a name the person chose", async () => {
    const { storage, chats } = storageFor(null, { name: "Bedtime" });
    await saveTranceRequest(storage, {
      chatId: "s1",
      request: defaultTranceRequest(),
      connectionId: "c",
      characterId: "jester",
    });
    expect(chats.get("s1")!.name).toBe("Bedtime");
  });

  it("puts the connection and character back when the request write fails", async () => {
    const { storage, chats } = storageFor(null);
    (storage as unknown as { patchChatMetadata: () => Promise<void> }).patchChatMetadata = async () => {
      throw new Error("disk full");
    };
    await expect(
      saveTranceRequest(storage, {
        chatId: "s1",
        request: defaultTranceRequest(),
        connectionId: "other",
        characterId: "x",
      }),
    ).rejects.toThrow("disk full");
    expect(chats.get("s1")!.connectionId).toBe("conn");
    expect(chats.get("s1")!.characterIds).toEqual(["jester"]);
  });

  it("records a run on the stored state", async () => {
    const { storage } = storageFor(createTranceState(defaultTranceRequest()));
    const next = await recordTranceRun(storage, "s1", {
      finishedBy: "calm",
      rating: 4,
      fullyAwake: false,
      note: "felt odd",
      seconds: 540,
      at: "t",
    });
    expect(next.runs[0]).toMatchObject({
      finishedBy: "calm",
      rating: 4,
      fullyAwake: false,
      note: "felt odd",
      seconds: 540,
    });
  });
});

describe("quickTranceRequest", () => {
  const at = (hour: number) => new Date(2026, 10, 12, hour, 0, 0);

  it("is gentle, 10 minutes and waking by day, 20 minutes drifting to sleep at night", () => {
    expect(quickTranceRequest({ moods: [], moodNote: "", now: at(14) })).toMatchObject({
      type: "gentle",
      category: "relax",
      minutes: 10,
      ending: "wake",
      features: [],
    });
    expect(quickTranceRequest({ moods: [], moodNote: "", now: at(23) })).toMatchObject({
      category: "sleep",
      minutes: 20,
      ending: "sleep",
    });
    expect(quickTranceRequest({ moods: [], moodNote: "", now: at(4) }).ending).toBe("sleep");
  });

  it("drifts to sleep for someone tired in the evening, and still wakes them by day", () => {
    expect(quickTranceRequest({ moods: ["tired"], moodNote: "", now: at(19) })).toMatchObject({
      category: "sleep",
      ending: "sleep",
    });
    expect(quickTranceRequest({ moods: ["tired"], moodNote: "", now: at(14) }).ending).toBe("wake");
    expect(quickTranceRequest({ moods: ["calm"], moodNote: "", now: at(19) }).ending).toBe("wake");
  });

  it("adds fractionation for a restless mind and keeps how they feel", () => {
    const request = quickTranceRequest({ moods: ["wired", "tired"], moodNote: "brain won't stop", now: at(14) });
    expect(request.features).toEqual(["fractionation"]);
    expect(request.moods).toEqual(["wired", "tired"]);
    expect(request.moodNote).toBe("brain won't stop");
  });
});

describe("session ideas", () => {
  const input = {
    connectionId: "conn",
    characterId: "jester",
    moods: ["tired" as const],
    moodNote: "long week",
    idea: "",
  };
  const pitch = (overrides: Record<string, unknown> = {}) => ({
    title: "The Quiet Box",
    summary: "You're tucked away somewhere soft and safe.",
    sample: ["Well, hello there.", "You're reading this.", "And breathing."],
    type: "gentle",
    category: "relax",
    features: ["fractionation"],
    minutes: 10,
    ending: "wake",
    idea: "a velvet box",
    ...overrides,
  });

  it("reads ideas into ready-to-save requests that remember the pitch", () => {
    const [first] = parseTrancePitchReply(JSON.stringify({ pitches: [pitch()] }), input);
    expect(first!.title).toBe("The Quiet Box");
    expect(first!.request).toMatchObject({
      category: "relax",
      features: ["fractionation"],
      idea: "a velvet box",
      moods: ["tired"],
      moodNote: "long week",
      pitch: { title: "The Quiet Box", sample: ["Well, hello there.", "You're reading this.", "And breathing."] },
    });
  });

  it("keeps sexual features off gentle ideas and drops ideas without a real taste", () => {
    const pitches = parseTrancePitchReply(
      JSON.stringify({
        pitches: [pitch({ features: ["arousal"] }), pitch({ title: "Too short", sample: ["Hi."] })],
      }),
      input,
    );
    expect(pitches).toHaveLength(1);
    expect(pitches[0]!.request.features).toEqual([]);
  });

  it("previews exactly the chosen settings whatever the model wrote", () => {
    const exact = {
      ...defaultTranceRequest(),
      style: "trance" as const,
      type: "kinky" as const,
      features: ["obedience" as const],
      minutes: 30 as const,
    };
    const [preview] = parseTrancePitchReply(JSON.stringify({ pitches: [pitch(), pitch({ title: "Second" })] }), {
      ...input,
      exact,
    });
    expect(preview!.request).toMatchObject({ style: "trance", type: "kinky", features: ["obedience"], minutes: 30 });
    expect(preview!.request.pitch?.title).toBe("The Quiet Box");
  });

  it("fails clearly when nothing usable came back", () => {
    expect(() => parseTrancePitchReply("not json", input)).toThrow(TrancePitchParseError);
  });

  it("asks the character's voice once more after an unreadable reply", async () => {
    const { storage } = storageFor(null);
    const { llm, complete } = llmReplying("nonsense", JSON.stringify({ pitches: [pitch(), pitch({ title: "B" })] }));
    const pitches = await suggestTrancePitches({ storage, llm }, input);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(pitches.map((item) => item.title)).toEqual(["The Quiet Box", "B"]);
    const sent = (complete.mock.calls[0] as unknown as [{ messages: Array<{ content: string }> }])[0];
    expect(sent.messages[1]!.content).toMatch(/### Jester/);
    expect(sent.messages[1]!.content).toMatch(/Tired; in their words: long week/);
  });

  it("tells the script writer to open with the lines that were previewed", () => {
    const [chosen] = parseTrancePitchReply(JSON.stringify({ pitches: [pitch()] }), input);
    const prompt = buildTranceRequestPrompt(
      chosen!.request,
      { name: "Jester" },
      pickTranceShape(() => 0),
    );
    expect(prompt).toMatch(/## The opening they picked/);
    expect(prompt).toMatch(/Title: The Quiet Box/);
    expect(prompt).toMatch(/You're reading this\./);
  });
});

describe("sharing a session", () => {
  const written: TranceState = {
    ...createTranceState({
      ...defaultTranceRequest(),
      moods: ["lonely", "anxious"],
      moodNote: "rough day at work",
      pitch: { title: "Stage Fright", summary: "Strings go slack.", sample: ["Sit down."] },
    }),
    script: {
      lines: [
        { phase: "pretalk", text: "Sit down." },
        { phase: "induction", text: "Breathe." },
      ],
      exits: { gentle: ["Up."], calm: ["Safe."] },
      connectionId: "private-connection",
      createdAt: "2026-11-12T20:00:00.000Z",
    },
    runs: [{ finishedBy: "completed", rating: 9, fullyAwake: true, note: "slept", seconds: 600, at: "t" }],
  };

  function withCharacters(storage: StorageGateway, names: Record<string, string>) {
    (storage as unknown as { list: () => Promise<unknown[]> }).list = async () =>
      Object.entries(names).map(([id, name]) => ({ id, data: { name } }));
    return storage;
  }

  it("leaves out how the sharer felt, their runs and their connection", () => {
    const share = buildTranceShare(written, "Jester", new Date("2026-11-12T21:00:00.000Z"));
    const text = JSON.stringify(share);
    for (const secret of ["lonely", "rough day", "private-connection", "slept"]) expect(text).not.toContain(secret);
    expect(share.script.lines).toHaveLength(2);
    expect(share.request.pitch?.title).toBe("Stage Fright");
    expect(tranceShareFilename(share)).toBe("Jester - Stage Fright.trance.json");
  });

  it("opens a shared file ready to play, with the matching card as guide", async () => {
    const { storage, chats } = storageFor(null, { name: "New Trance", characterIds: [] });
    withCharacters(storage, { "my-jester": "jester", other: "Pierrot" });
    const file = JSON.parse(JSON.stringify(buildTranceShare(written, "Jester", new Date())));

    const state = await openSharedTrance(storage, "s1", parseTranceShare(file));

    expect(tranceStage(state)).toBe("ready");
    expect(state.runs).toEqual([]);
    expect(state.script?.connectionId).toBeNull();
    expect(chats.get("s1")!.characterIds).toEqual(["my-jester"]);
    expect(chats.get("s1")!.name).toBe("Jester - Script");
    expect(readTranceState(chats.get("s1")!.metadata)?.guideName).toBe("Jester");
  });

  it("keeps the guide's name when no card matches, and refuses a chat that already has a session", async () => {
    const empty = storageFor(null, { characterIds: [] });
    withCharacters(empty.storage, { other: "Pierrot" });
    await openSharedTrance(empty.storage, "s1", parseTranceShare(buildTranceShare(written, "Jester", new Date())));
    expect(empty.chats.get("s1")!.characterIds).toEqual([]);
    expect(readTranceState(empty.chats.get("s1")!.metadata)?.guideName).toBe("Jester");

    const busy = storageFor(createTranceState(defaultTranceRequest()));
    withCharacters(busy.storage, {});
    await expect(
      openSharedTrance(busy.storage, "s1", parseTranceShare(buildTranceShare(written, "Jester", new Date()))),
    ).rejects.toThrow("already has settings");
  });

  it("explains files that aren't shared trances and supports beat-based shares", () => {
    expect(() => parseTranceShare({ type: "marinara_character" })).toThrow("isn't a shared script");
    expect(() => parseTranceShare({ type: "de-koi-trance", version: 2 })).toThrow("newer De-Koi");
    expect(() => parseTranceShare({ type: "de-koi-trance", version: 1, script: { lines: [] } })).toThrow("no lines");

    const beatState: TranceState = {
      ...createTranceState(defaultTranceRequest()),
      script: {
        beats: [{ text: "(leans in) Hold still." }, { text: "Good." }],
        lines: [],
        exits: { gentle: [], calm: [] },
        connectionId: "conn",
        createdAt: "2026-12-27T00:00:00Z",
      },
    };
    const exported = buildTranceShare(beatState, "Harlequin", new Date("2026-12-27T01:00:00Z"));
    const imported = parseTranceShare(JSON.parse(JSON.stringify(exported)));
    expect(imported.script.beats).toEqual([{ text: "(leans in) Hold still." }, { text: "Good." }]);
    expect(imported.script.lines).toEqual([]);

    // Raw De-Koi 1.15.0 .trance.json share (no request.style, no script.beats) imports cleanly as trance.
    const legacy115 = parseTranceShare({
      type: "de-koi-trance",
      version: 1,
      exportedAt: "2026-12-24T00:00:00Z",
      guideName: "Harlequin",
      request: { type: "kinky", category: "fantasy", features: ["obedience"], minutes: 20, ending: "sleep" },
      script: {
        lines: [{ phase: "pretalk", text: "Come here." }],
        exits: { gentle: ["Up."], calm: ["Safe."] },
        createdAt: "2026-12-24T00:00:00Z",
      },
    });
    expect(legacy115.request.style).toBe("trance");
    expect(legacy115.request.features).toEqual(["obedience"]);
    expect(legacy115.script.lines).toEqual([{ phase: "pretalk", text: "Come here." }]);
  });

  it("extracts transcript lines from both beat-based and legacy line-based scripts", () => {
    const beatLines = tranceSessionLines(
      {
        trance: {
          request: defaultTranceRequest(),
          script: {
            beats: [{ text: "First beat." }, { text: "Second beat." }],
            lines: [],
            exits: { gentle: [], calm: [] },
          },
          runs: [],
        },
      },
      { guide: "Harlequin", listener: "Reader" },
    );
    expect(beatLines).toEqual([
      { role: "assistant", name: "Harlequin", content: "First beat.\n\nSecond beat.", note: false },
    ]);
  });
});

describe("multi-character and optional persona scripts", () => {
  function multiStorage(
    state: TranceState | null,
    chat: Record<string, unknown> = {},
    personas: Record<string, Record<string, unknown>> = {},
  ) {
    const base = storageFor(state, chat);
    const charMap = new Map<string, Record<string, unknown>>([
      [
        "pierrot",
        {
          id: "pierrot",
          data: {
            name: "Pierrot",
            description: "Quiet and possessive toward {{user}}.",
            personality: "Devoted, softly menacing.",
          },
        },
      ],
      [
        "harlequin",
        {
          id: "harlequin",
          data: {
            name: "Harlequin",
            description: "Loud, sharp-toothed tease for {{user}}.",
            system_prompt: "Speak with biting humor.",
          },
        },
      ],
      [
        "doctor",
        {
          id: "doctor",
          data: {
            name: "Doctor",
            description: "Clinical observer monitoring {{user}}.",
          },
        },
      ],
    ]);
    const personaMap = new Map<string, Record<string, unknown>>(Object.entries(personas));
    const origGet = base.storage.get.bind(base.storage);
    const origList = base.storage.list.bind(base.storage);
    base.storage.get = (async <T = unknown>(entity: StorageEntity, id: string): Promise<T | null> => {
      if (entity === "characters" && charMap.has(id)) return charMap.get(id) as T;
      if (entity === "personas" && personaMap.has(id)) return personaMap.get(id) as T;
      return origGet(entity, id);
    }) as typeof base.storage.get;
    base.storage.list = (async <T = unknown>(entity: StorageEntity): Promise<T[]> => {
      if (entity === "characters") return [...charMap.values()] as T[];
      if (entity === "personas") return [...personaMap.values()] as T[];
      return origList(entity);
    }) as typeof base.storage.list;
    return base;
  }

  it("injects all selected character cards and an explicitly chosen persona into the script prompt", async () => {
    const req = { ...defaultTranceRequest(), style: "scene" as const, type: "kinky" as const, idea: "Backstage" };
    const { storage } = multiStorage(
      createTranceState(req),
      { characterIds: ["pierrot", "harlequin", "doctor"], personaId: "chai" },
      {
        chai: {
          id: "chai",
          name: "Chai",
          description: "31, nonbinary (they/them).",
          appearance: "Green glasses.",
          isActive: true,
        },
      },
    );
    let capturedSystem = "";
    let capturedUser = "";
    const llm: LlmGateway = {
      complete: vi.fn(async (call) => {
        capturedSystem = String(call.messages[0]?.content ?? "");
        capturedUser = String(call.messages[1]?.content ?? "");
        return beatBlocks("Beat", 24);
      }),
      completeRich: vi.fn(),
      embed: vi.fn(),
      listModels: vi.fn(),
      stream: vi.fn(),
    };

    await generateTranceScript({ storage, llm }, "s1");

    expect(capturedSystem).toContain("Multiple characters are in this scene");
    expect(capturedSystem).toContain("honoring the listener persona's details, name, and pronouns faithfully");
    expect(capturedSystem).toContain("Do not pad beats with repetitive smell or taste descriptions");
    expect(capturedUser).toContain("## The characters");
    expect(capturedUser).toContain("### Pierrot");
    expect(capturedUser).toContain("### Harlequin");
    expect(capturedUser).toContain("### Doctor");
    expect(capturedUser).toContain("Quiet and possessive toward Chai.");
    expect(capturedUser).toContain("## The listener (persona)");
    expect(capturedUser).toContain("### Chai");
    expect(capturedUser).toContain("Appearance: Green glasses.");
    expect(capturedUser).toContain("Write the complete script now featuring Pierrot, Harlequin, and Doctor.");
  });

  it("does not inject a persona when personaId is unset, even if a persona is globally active", async () => {
    const req = { ...defaultTranceRequest(), style: "scene" as const };
    const { storage } = multiStorage(
      createTranceState(req),
      { characterIds: ["pierrot"], personaId: null },
      {
        chai: { id: "chai", name: "Chai", description: "Active elsewhere", isActive: true },
      },
    );
    let capturedSystem = "";
    let capturedUser = "";
    const llm: LlmGateway = {
      complete: vi.fn(async (call) => {
        capturedSystem = String(call.messages[0]?.content ?? "");
        capturedUser = String(call.messages[1]?.content ?? "");
        return beatBlocks("Beat", 24);
      }),
      completeRich: vi.fn(),
      embed: vi.fn(),
      listModels: vi.fn(),
      stream: vi.fn(),
    };

    await generateTranceScript({ storage, llm }, "s1");

    expect(capturedSystem).toContain("Never invent a name for the listener or assume their gender.");
    expect(capturedUser).not.toContain("## The listener (persona)");
    expect(capturedUser).not.toContain("### Chai");
    expect(capturedUser).toContain("Quiet and possessive toward the listener.");
  });

  it("saves multiple characterIds, optional personaId, and cast auto-name in saveTranceRequest", async () => {
    const { storage, chats } = multiStorage(null, { name: "New Script", characterIds: [] });
    await saveTranceRequest(storage, {
      chatId: "s1",
      request: defaultTranceRequest(),
      connectionId: "conn",
      characterId: "pierrot",
      characterIds: ["pierrot", "harlequin", "doctor", "pierrot"],
      personaId: "chai",
    });

    const saved = chats.get("s1")!;
    expect(saved.characterIds).toEqual(["pierrot", "harlequin", "doctor"]);
    expect(saved.personaId).toBe("chai");
    expect(saved.name).toBe("Pierrot, Harlequin & Doctor - Script");
  });

  it("forwards multiple characterIds and personaId when suggesting script pitches", async () => {
    const { storage } = multiStorage(null, {}, { chai: { id: "chai", name: "Chai", description: "They/them." } });
    let capturedUser = "";
    const llm: LlmGateway = {
      complete: vi.fn(async (call) => {
        capturedUser = String(call.messages[1]?.content ?? "");
        return JSON.stringify({
          pitches: [
            {
              title: "Backstage",
              summary: "A late-night moment.",
              sample: ["Pierrot: Come here.", "Harlequin: Look who stayed."],
              style: "scene",
              type: "kinky",
              category: "fantasy",
              features: [],
              minutes: 10,
              ending: "wrap",
              idea: "Backstage",
            },
          ],
        });
      }),
      completeRich: vi.fn(),
      embed: vi.fn(),
      listModels: vi.fn(),
      stream: vi.fn(),
    };

    const pitches = await suggestTrancePitches(
      { storage, llm },
      {
        connectionId: "conn",
        characterId: "pierrot",
        characterIds: ["pierrot", "harlequin"],
        personaId: "chai",
        moods: [],
        moodNote: "",
        idea: "Backstage",
      },
    );

    expect(pitches).toHaveLength(1);
    expect(capturedUser).toContain("## The characters");
    expect(capturedUser).toContain("### Pierrot");
    expect(capturedUser).toContain("### Harlequin");
    expect(capturedUser).toContain("## The listener (persona)");
    expect(capturedUser).toContain("### Chai");
  });

  it("preserves multi-character cast names in shared scripts and uses Script as untitled filename fallback", async () => {
    const { storage, chats } = multiStorage(null, { name: "New Script", characterIds: [] });
    const baseState: TranceState = {
      ...createTranceState(defaultTranceRequest()),
      script: {
        beats: [{ text: "Pierrot: Come closer." }, { text: "Harlequin: Stay." }],
        lines: [],
        exits: { gentle: [], calm: [] },
        connectionId: "conn",
        createdAt: "2026-12-27T00:00:00Z",
      },
    };
    const share = buildTranceShare(baseState, "Pierrot & Harlequin", new Date("2026-12-27T01:00:00Z"), [
      "Pierrot",
      "Harlequin",
    ]);

    expect(share.guideNames).toEqual(["Pierrot", "Harlequin"]);
    expect(tranceShareFilename(share)).toBe("Pierrot & Harlequin - Script.trance.json");

    const parsed = parseTranceShare(JSON.parse(JSON.stringify(share)));
    await openSharedTrance(storage, "s1", parsed);
    expect(chats.get("s1")!.characterIds).toEqual(["pierrot", "harlequin"]);
  });

  it("detects single-card ensembles without false-positiving solo cards and enforces direct beat grammar", async () => {
    expect(isTranceMultiCharacterCast([{ name: "The Freak Circus - All Five" }])).toBe(true);
    expect(isTranceMultiCharacterCast([{ name: "Pierrot & Harlequin" }])).toBe(true);
    expect(
      isTranceMultiCharacterCast([
        { name: "Circus Troupe", mesExample: "Pierrot: Stay close.\nHarlequin: Don't listen to him." },
      ]),
    ).toBe(true);
    expect(
      isTranceMultiCharacterCast([
        {
          name: "Harlequin",
          description: "## Appearance\nTall.\n## Backstory\nKnown to Pierrot and Jester.",
          mesExample: "{{char}}: Look at you.\nHarlequin: Stay still.\n{{user}}: No.",
        },
      ]),
    ).toBe(false);

    const req = { ...defaultTranceRequest(), style: "scene" as const, type: "kinky" as const };
    const { storage } = storageFor(createTranceState(req), { characterIds: ["ensemble"] });
    const origGet = storage.get.bind(storage);
    storage.get = (async <T = unknown>(entity: StorageEntity, id: string): Promise<T | null> => {
      if (entity === "characters" && id === "ensemble") {
        return {
          id,
          data: {
            name: "The Freak Circus - All Five",
            description: "Pierrot, Harlequin, Jester, Ticket Taker, and Doctor surround {{user}}.",
          },
        } as T;
      }
      return origGet(entity, id);
    }) as StorageGateway["get"];

    let capturedSystem = "";
    let capturedUser = "";
    const llm: LlmGateway = {
      complete: vi.fn(async (call) => {
        capturedSystem = String(call.messages[0]?.content ?? "");
        capturedUser = String(call.messages[1]?.content ?? "");
        return beatBlocks("Pierrot: Stay.", 24);
      }),
      completeRich: vi.fn(),
      embed: vi.fn(),
      listModels: vi.fn(),
      stream: vi.fn(),
    };

    await generateTranceScript({ storage, llm }, "s1");

    expect(capturedSystem).toContain("Multiple characters are in this scene");
    expect(capturedSystem).toContain("without quotation marks or prose dialogue tags");
    expect(capturedSystem).toContain("Never call them 'the listener' or 'the user' aloud in dialogue.");
    expect(capturedUser).toContain("## The characters");
    expect(capturedUser).toContain("Write the complete script now featuring The Freak Circus - All Five.");
  });

  it("appends, rewrites, and deletes Script chapters with continuity, transcript export, and share round-trip", async () => {
    const ch1State: TranceState = {
      ...createTranceState({
        ...defaultTranceRequest(),
        style: "scene",
        type: "kinky",
        minutes: 5,
        ending: "wrap",
        pitch: { title: "Backstage", summary: "Late night", sample: ["Stay right there."] },
      }),
      script: {
        beats: [{ text: "Pierrot: Stay right there." }, { text: "Harlequin: The curtain's down." }],
        lines: [],
        exits: { gentle: [], calm: [] },
        connectionId: "conn",
        createdAt: "2026-12-27T00:00:00Z",
      },
    };
    expect(tranceChapters(ch1State)).toHaveLength(1);
    expect(tranceChapters(ch1State)[0]!.title).toBe("Backstage");

    const { storage, chats } = multiStorage(ch1State);
    const prompts: string[] = [];
    const llm: LlmGateway = {
      complete: vi.fn(async (call) => {
        prompts.push(String(call.messages[1]?.content ?? ""));
        return beatBlocks("Morning light fills the dressing room", 12);
      }),
      completeRich: vi.fn(),
      embed: vi.fn(),
      listModels: vi.fn(),
      stream: vi.fn(),
    };

    // Append Chapter 2 with direction and a style/length tweak.
    const appended = await generateTranceChapter(
      { storage, llm },
      "s1",
      {
        title: "Morning After",
        notes: "Pick up the next morning with coffee.",
        request: { style: "unwind", minutes: 5, ending: "wrap" },
      },
      { now: () => new Date("2026-12-27T02:00:00Z") },
    );

    expect(appended.chapter.number).toBe(2);
    expect(appended.chapter.title).toBe("Morning After");
    expect(appended.chapter.request.style).toBe("unwind");
    expect(appended.chapter.request.pitch).toBeNull();
    expect(tranceChapters(appended.state)).toHaveLength(2);
    expect(prompts[0]).toContain("## Earlier chapters in this script");
    expect(prompts[0]).toContain("### Chapter 1: Backstage");
    expect(prompts[0]).toContain("Pierrot: Stay right there.");
    expect(prompts[0]).toContain("## Direction for Chapter 2");
    expect(prompts[0]).toContain("Pick up the next morning with coffee.");
    expect(prompts[0]).not.toContain("## The opening they picked");

    // Multi-chapter transcript emits every chapter in order.
    const transcript = tranceSessionLines(chats.get("s1")!.metadata, { guide: "Pierrot & Harlequin", listener: "You" });
    const joined = transcript.map((line) => line.content).join("\n");
    expect(joined).toContain("Chapter 1: Backstage");
    expect(joined).toContain("Pierrot: Stay right there.");
    expect(joined).toContain("Chapter 2: Morning After");
    expect(joined).toContain("Morning light fills the dressing room 1.");

    // Multi-chapter share round-trips all chapters while stripping personal moods/notes/basis.
    const share = buildTranceShare(appended.state, "Pierrot & Harlequin", new Date("2026-12-27T03:00:00Z"), [
      "Pierrot",
      "Harlequin",
    ]);
    expect(share.chapters).toHaveLength(2);
    const parsedShare = parseTranceShare(JSON.parse(JSON.stringify(share)));
    expect(parsedShare.chapters).toHaveLength(2);
    expect(parsedShare.chapters![1]!.title).toBe("Morning After");

    // Rewriting Chapter 2 only replaces Chapter 2 and keeps Chapter 1 intact.
    const rewritten = await generateTranceChapter(
      { storage, llm },
      "s1",
      { rewriteChapterNumber: 2, notes: "Make it rain outside instead." },
      { now: () => new Date("2026-12-27T04:00:00Z") },
    );
    expect(tranceChapters(rewritten.state)).toHaveLength(2);
    expect(rewritten.chapter.notes).toBe("Make it rain outside instead.");
    expect(prompts[1]).toContain("Make it rain outside instead.");

    // Deleting Chapter 1 renumbers the remaining chapter cleanly and refuses deleting the last remaining chapter.
    const afterDelete = await deleteTranceChapter(storage, "s1", 1);
    expect(tranceChapters(afterDelete)).toHaveLength(1);
    expect(tranceChapters(afterDelete)[0]!.number).toBe(1);
    expect(tranceChapters(afterDelete)[0]!.title).toBe("Morning After");
    await expect(deleteTranceChapter(storage, "s1", 1)).rejects.toThrow("only chapter");
  });
});
