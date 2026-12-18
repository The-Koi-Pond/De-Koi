import { describe, expect, it } from "vitest";

import type { FanficState } from "../../contracts/types/fanfic";
import type { StorageGateway } from "../../capabilities/storage";
import {
  FANFIC_PLAN_AFTER_POLISH_KEY,
  fanficAfterChapterSteps,
  fanficBatchContinues,
  fanficDurationLabel,
  fanficFollowUpInput,
  fanficFollowUpWrite,
  fanficWriteAllEstimateMinutes,
  fanficWriteSavedFinished,
  fanficWriteSavedFinishedChapter,
  fanficWriteSavedFinishedId,
} from "./batch";
import { defaultFanficRequest, normalizeFanficRequest } from "./request";

describe("Write all estimate", () => {
  const at = (minutes: number) => new Date(Date.UTC(2026, 10, 11, 1, 0) + minutes * 60_000).toISOString();

  it("uses the fic's median chapter gap times the chapters left", () => {
    // Gaps of 8, 10 and 12 minutes; the 3-hour gap is a break and doesn't count.
    const times = [at(0), at(8), at(18), at(30), at(210)];
    expect(fanficWriteAllEstimateMinutes(times, 4)).toBe(40);
  });

  it("has no estimate until two chapters were written back to back", () => {
    expect(fanficWriteAllEstimateMinutes([at(0)], 3)).toBeNull();
    expect(fanficWriteAllEstimateMinutes([at(0), at(120)], 3)).toBeNull();
    expect(fanficWriteAllEstimateMinutes([], 3)).toBeNull();
  });

  it("reads times out of order and skips unreadable ones", () => {
    expect(fanficWriteAllEstimateMinutes([at(20), "not a date", at(0), at(10)], 2)).toBe(20);
  });

  it("words minutes and hours", () => {
    expect(fanficDurationLabel(7)).toBe("about 7 min");
    expect(fanficDurationLabel(60)).toBe("about 1 h");
    expect(fanficDurationLabel(83)).toBe("about 1 h 25 min");
    expect(fanficDurationLabel(119)).toBe("about 2 h");
  });
});

const state = (approved = true, autoPolish = false): FanficState => ({
  version: 1,
  request: normalizeFanficRequest({
    ...defaultFanficRequest(),
    fandom: "Good Omens",
    prompt: "Snow.",
    chapterCount: 3,
    autoPolish,
  }),
  outline: {
    title: "Snow Day",
    summary: "Snowed in.",
    chapters: [1, 2, 3].map((number) => ({ number, title: `Ch ${number}`, summary: "Beats." })),
  },
  outlineApproved: approved,
  research: null,
});

const chapter = (id: string, unfinished = false) => ({
  id,
  chatId: "chat-1",
  role: "assistant",
  content: `Text of ${id}.`,
  extra: {
    fanficVersion: {
      models: [],
      origin: { kind: "chapter", notes: "" },
      unfinished: unfinished ? { reason: "length" } : null,
    },
  },
});

function storage(fanfic: FanficState, rows: ReturnType<typeof chapter>[]): StorageGateway {
  return {
    get: async (_entity: string, id: string) => (id === "chat-1" ? { id, mode: "fanfic", metadata: { fanfic } } : null),
    listChatMessages: async () => rows,
  } as unknown as StorageGateway;
}

const saved = (row: ReturnType<typeof chapter>) => [
  { type: "token", data: "..." },
  { type: "assistant_message", data: row },
];

describe("write all: when the run goes on", () => {
  it("goes on while the outline plans more chapters and nothing waits unfinished", async () => {
    await expect(fanficBatchContinues(storage(state(), [chapter("m1")]), "chat-1")).resolves.toBe(true);
  });

  it("stops after the last planned chapter", async () => {
    const rows = [chapter("m1"), chapter("m2"), chapter("m3")];
    await expect(fanficBatchContinues(storage(state(), rows), "chat-1")).resolves.toBe(false);
  });

  it("stops at a cut-off chapter so the requester can Reset, Continue or Keep it", async () => {
    const rows = [chapter("m1"), chapter("m2", true)];
    await expect(fanficBatchContinues(storage(state(), rows), "chat-1")).resolves.toBe(false);
  });

  it("stops when the fic is no longer in its writing stage", async () => {
    await expect(fanficBatchContinues(storage(state(false), [chapter("m1")]), "chat-1")).resolves.toBe(false);
  });

  it("only counts a write that saved a finished chapter, so an empty or cut-off write can't loop", () => {
    expect(fanficWriteSavedFinished(saved(chapter("m2")))).toBe(true);
    expect(fanficWriteSavedFinished(saved(chapter("m2", true)))).toBe(false);
    expect(fanficWriteSavedFinished([{ type: "token", data: "..." }, { type: "done" }])).toBe(false);
  });

  it("keeps the first chapter's notes to that chapter", () => {
    expect(
      fanficFollowUpInput({ chatId: "chat-1", fanficKind: "chapter", notes: "Bigger moment." }, { kind: "chapter" }),
    ).toEqual({ chatId: "chat-1", fanficKind: "chapter", notes: null, regenerateMessageId: null });
  });
});

describe("what follows a write by itself", () => {
  const follow = (
    fanfic: FanficState,
    rows: ReturnType<typeof chapter>[],
    write: Partial<Parameters<typeof fanficFollowUpWrite>[1]>,
  ) =>
    fanficFollowUpWrite(storage(fanfic, rows), {
      chatId: "chat-1",
      kind: "chapter",
      batch: false,
      finished: { messageId: "m1", origin: "chapter" },
      ...write,
    });

  it.each(["chapter", "extra", "regenerate", "revise", "continue"] as const)(
    "polishes the chapter a %s finished when the switch is on",
    async (kind) => {
      await expect(follow(state(true, true), [chapter("m1")], { kind })).resolves.toEqual({
        kind: "polish",
        messageId: "m1",
        planAfter: true,
      });
    },
  );

  it("never polishes a polish, and nothing follows a single write's polish", async () => {
    await expect(follow(state(true, true), [chapter("m1")], { kind: "polish" })).resolves.toBeNull();
  });

  it("polishes nothing when the write saved no finished chapter", async () => {
    await expect(follow(state(true, true), [chapter("m1")], { finished: null })).resolves.toBeNull();
  });

  it("with the switch off, a single write ends and a run goes straight to the next chapter", async () => {
    await expect(follow(state(), [chapter("m1")], {})).resolves.toBeNull();
    await expect(follow(state(), [chapter("m1")], { batch: true })).resolves.toEqual({ kind: "chapter" });
  });

  it("in a run, writes the chapter's polish and then the next chapter", async () => {
    await expect(follow(state(true, true), [chapter("m1")], { batch: true })).resolves.toEqual({
      kind: "polish",
      messageId: "m1",
      planAfter: false,
    });
    await expect(follow(state(true, true), [chapter("m1")], { batch: true, kind: "polish" })).resolves.toEqual({
      kind: "chapter",
    });
  });

  it("ends a run after the last chapter's polish", async () => {
    const rows = [chapter("m1"), chapter("m2"), chapter("m3")];
    await expect(
      follow(state(true, true), rows, { batch: true, kind: "polish", finished: { messageId: "m3", origin: "revise" } }),
    ).resolves.toBeNull();
  });

  it("makes a polish input that names the chapter and drops what only the write before needed", () => {
    const input = {
      chatId: "chat-1",
      fanficKind: "continue",
      continueMessageId: "m1",
      replacesVersion: 0,
      parentChapter: 1,
      notes: "More snow.",
      fanficBatch: true,
      userTimeZone: "UTC",
    };
    expect(fanficFollowUpInput(input, { kind: "polish", messageId: "m1", planAfter: false })).toEqual({
      chatId: "chat-1",
      fanficKind: "polish",
      regenerateMessageId: "m1",
      notes: null,
      fanficBatch: true,
      userTimeZone: "UTC",
    });
  });

  it("marks the polish of a new chapter so it re-plans when it ends, and only that write", () => {
    const polish = fanficFollowUpInput(
      { chatId: "chat-1", fanficKind: "chapter" },
      {
        kind: "polish",
        messageId: "m1",
        planAfter: true,
      },
    );
    expect(polish).toEqual({
      chatId: "chat-1",
      fanficKind: "polish",
      regenerateMessageId: "m1",
      notes: null,
      [FANFIC_PLAN_AFTER_POLISH_KEY]: true,
    });
    expect(fanficFollowUpInput(polish, { kind: "chapter" })).not.toHaveProperty(FANFIC_PLAN_AFTER_POLISH_KEY);
  });

  it("reads which chapter a write finished from its events", () => {
    expect(fanficWriteSavedFinishedId(saved(chapter("m2")))).toBe("m2");
    expect(fanficWriteSavedFinishedId(saved(chapter("m2", true)))).toBeNull();
  });
});

describe("what runs once a chapter is finished", () => {
  const plain = { polish: false, polishNext: false, batch: false };
  const settled = (proposePlan: boolean) => ({ phraseBansFor: "m3", updateLedger: true, proposePlan });

  it("cleans banned phrases, updates the ledger and re-plans after a chapter written as a new chapter", () => {
    expect(fanficAfterChapterSteps({ messageId: "m3", origin: "chapter" }, plain)).toEqual(settled(true));
  });

  it.each(["regenerate", "revise", "extra"] as const)("does everything but the re-plan after a %s", (origin) => {
    expect(fanficAfterChapterSteps({ messageId: "m3", origin }, plain)).toEqual(settled(false));
  });

  it("skips the re-plan when the version record can't be read", () => {
    expect(fanficAfterChapterSteps({ messageId: "m3", origin: null }, plain)).toEqual(settled(false));
  });

  it("leaves bans, the ledger and the re-plan for the polished text while a polish comes next", () => {
    // A plan made from the text before the polish no longer matches the chapter once the polish lands.
    expect(fanficAfterChapterSteps({ messageId: "m3", origin: "chapter" }, { ...plain, polishNext: true })).toEqual({
      phraseBansFor: null,
      updateLedger: false,
      proposePlan: false,
    });
  });

  it("after the polish of a new chapter, cleans bans, updates the ledger and re-plans", () => {
    // The polished version's origin is "revise"; the polish write carries the new-chapter fact.
    expect(
      fanficAfterChapterSteps({ messageId: "m3", origin: "revise" }, { ...plain, polish: true, planAfterPolish: true }),
    ).toEqual(settled(true));
  });

  it("after any other polish, cleans bans and updates the ledger without a re-plan", () => {
    // A polish that changed nothing still shows the version written as a new chapter.
    expect(fanficAfterChapterSteps({ messageId: "m3", origin: "chapter" }, { ...plain, polish: true })).toEqual(
      settled(false),
    );
  });

  it("skips the re-plan in a write-all run, which follows the outline as it is", () => {
    expect(fanficAfterChapterSteps({ messageId: "m3", origin: "chapter" }, { ...plain, batch: true })).toEqual(
      settled(false),
    );
  });

  it("reads the finished chapter and the kind of write that made it from a write's events", () => {
    expect(fanficWriteSavedFinishedChapter(saved(chapter("m2")))).toEqual({ messageId: "m2", origin: "chapter" });
    expect(fanficWriteSavedFinishedChapter(saved(chapter("m2", true)))).toBeNull();
  });
});
