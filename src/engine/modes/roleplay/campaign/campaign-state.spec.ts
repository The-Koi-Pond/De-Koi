import { describe, expect, it } from "vitest";

import type { CampaignProgress, RoleplayCampaignState } from "../../../contracts/types/roleplay-campaign";
import { buildCampaignContext } from "./campaign-context";
import { mergeReplan } from "./campaign-plan";
import type { CampaignTick } from "./campaign-schemas";
import {
  applyTick,
  currentProgress,
  currentSituation,
  progressAfterReplan,
  readCampaign,
  replanDue,
  replyKey,
  START_KEY,
  unplannedUnwanted,
  unreadExchange,
  unwantedThreads,
  withoutThread,
  withProgress,
  withThreadAllowed,
} from "./campaign-state";

const NOW = "2026-11-20T12:00:00.000Z";

function start(): CampaignProgress {
  return {
    key: START_KEY,
    situationId: "arrival",
    begun: true,
    clock: 0,
    replies: 0,
    outcomes: [],
    facts: [],
    debts: [],
    revealedClueIds: [],
    stances: {},
    ladder: {},
    pacing: "hold",
    swipedAway: [],
    notInterested: [],
    endingId: null,
    turn: 0,
  };
}

function campaign(overrides: Partial<RoleplayCampaignState> = {}): RoleplayCampaignState {
  return {
    version: 1,
    status: "playing",
    request: {
      ask: "a lighthouse mystery",
      focus: "story",
      secondaryFocus: null,
      heat: "none",
      limits: ["no harm to animals"],
      length: "short",
      blind: true,
    },
    plan: {
      title: "The Last Lamp",
      pitch: "A keeper is missing.",
      truth: "The keeper staged it.",
      keyTruths: [{ id: "staged", text: "The keeper staged it." }],
      tableRules: "Consequences stick.",
      cast: [
        {
          id: "ivo",
          name: "Ivo",
          role: "the keeper's son",
          want: "his father back",
          fear: "the sea",
          secret: "he helped",
          towardPlayer: "wary",
          towardCast: [],
          ladder: [
            { looksLike: "short answers", opensNext: "the player keeps a promise" },
            { looksLike: "jokes", opensNext: "the player shares a secret" },
            { looksLike: "trust", opensNext: "nothing" },
          ],
        },
      ],
      clues: [
        { id: "boots", text: "Dry boots by the door.", truthId: "staged" },
        { id: "letter", text: "A half-burned letter.", truthId: "staged" },
      ],
      endings: [
        { id: "found", condition: "The keeper is found", tone: "bittersweet" },
        { id: "gone", condition: "The keeper is never found", tone: "grim" },
      ],
      situations: [
        {
          id: "arrival",
          act: 1,
          title: "Arrival",
          happening: "The lamp is dark.",
          question: "Climb the tower or question the son?",
          present: ["ivo"],
          pressure: ["A storm rolls in.", "The boat drifts off."],
          clueIds: ["boots"],
          holds: ["Ivo helped"],
          exits: [
            { id: "climb", text: "Climb the tower", consequence: "Ivo is left alone", leadsTo: "tower" },
            { id: "question", text: "Question Ivo", consequence: "The lamp stays dark", leadsTo: null },
          ],
        },
        {
          id: "cellar",
          act: 1,
          title: "Cellar",
          happening: "Water on the floor.",
          question: "Open the trunk?",
          present: [],
          pressure: ["The tide rises."],
          clueIds: ["letter"],
          holds: [],
          exits: [{ id: "open", text: "Open it", consequence: "Wet papers", leadsTo: null }],
        },
        {
          id: "tower",
          act: 2,
          title: "Tower",
          happening: "Wind at the top.",
          question: "Light the lamp?",
          present: ["ivo"],
          pressure: ["A ship nears the rocks.", "The ship hits."],
          clueIds: [],
          holds: [],
          exits: [{ id: "light", text: "Light it", consequence: "Saved ship", leadsTo: null }],
        },
      ],
      revision: 0,
    },
    progress: [start()],
    notInterested: [],
    plannedWithout: [],
    lastReplanTurn: 0,
    narratorCharacterId: null,
    lorebookId: null,
    planningConnectionId: null,
    planningReasoningEffort: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function tick(overrides: Partial<CampaignTick> = {}): CampaignTick {
  return {
    situation: "ongoing",
    exitId: null,
    outcome: "",
    onPage: undefined,
    clockAdvanced: false,
    newFacts: [],
    revealedClueIds: [],
    debtsCreated: [],
    debtsPaidIds: [],
    stances: [],
    ladder: [],
    pacing: "hold",
    swipedAway: [],
    notInterested: [],
    endingId: null,
    replan: false,
    replanWhy: "",
    ...overrides,
  };
}

const opening = { id: "m0", role: "assistant", content: "The lamp is dark." };
const user1 = { id: "m1", role: "user", content: "I look around the room carefully for anything odd." };
const reply1 = { id: "m2", role: "assistant", content: "You find dry boots." };

function ctx(key: string, lengths: number[] = [80]) {
  return { key, recentUserLengths: lengths, now: NOW };
}

describe("campaign state", () => {
  it("reads only a complete stored campaign", () => {
    expect(readCampaign({ roleplayCampaign: campaign() })?.plan.title).toBe("The Last Lamp");
    expect(readCampaign({ roleplayCampaign: { version: 1 } })).toBeNull();
    expect(readCampaign({})).toBeNull();
  });

  it("rolls back to the snapshot before a regenerated or edited reply", () => {
    const state0 = campaign();
    const after1 = applyTick(state0, state0.progress[0]!, tick({ revealedClueIds: ["boots"] }), ctx(replyKey(reply1)));
    const state1 = withProgress(state0, state0.progress[0]!, after1, NOW);

    expect(currentProgress(state1, [opening, user1, reply1]).revealedClueIds).toEqual(["boots"]);
    // A swipe of reply1 has different text: the boots were never found in it.
    const swiped = { ...reply1, content: "Nothing but dust." };
    expect(currentProgress(state1, [opening, user1, swiped]).key).toBe(START_KEY);
    // Regenerating reply1 builds on the history before it.
    expect(currentProgress(state1, [opening, user1]).key).toBe(START_KEY);
  });

  it("rolls back to before an edited older reply, so later reads of the old text stop counting", () => {
    const user2 = { id: "m3", role: "user", content: "I pull the boots on and head for the door." };
    const reply2 = { id: "m4", role: "assistant", content: "The door creaks open onto the moor." };
    const state0 = campaign();
    const after1 = applyTick(state0, state0.progress[0]!, tick({ revealedClueIds: ["boots"] }), ctx(replyKey(reply1)));
    const state1 = withProgress(state0, state0.progress[0]!, after1, NOW);
    const after2 = applyTick(state1, after1, tick({ newFacts: ["wearing the boots"] }), ctx(replyKey(reply2)));
    const state2 = withProgress(state1, after1, after2, NOW);
    expect(currentProgress(state2, [opening, user1, reply1, user2, reply2]).key).toBe(replyKey(reply2));

    // The player cuts the boots out of the older reply; the newest reply is untouched.
    const edited1 = { ...reply1, content: "You find nothing." };
    const chat = [opening, user1, edited1, user2, reply2];
    expect(currentProgress(state2, chat).key).toBe(START_KEY);
    expect(currentProgress(state2, chat).revealedClueIds).toEqual([]);
    // The next read starts at the edited reply, and saving it drops the snapshots built on the old text.
    const unread = unreadExchange(state2, chat);
    expect(unread.turns.map((m) => m.id)).toEqual(["m1", "m2", "m3", "m4"]);
    const reread = applyTick(state2, unread.from, tick(), ctx(replyKey(reply2)));
    expect(withProgress(state2, unread.from, reread, NOW).progress.map((p) => p.key)).toEqual([
      START_KEY,
      replyKey(reply2),
    ]);
  });

  it("skips a processed reply that is missing from a partial page instead of rolling back", () => {
    const user2 = { id: "m3", role: "user", content: "I pull the boots on and head for the door." };
    const reply2 = { id: "m4", role: "assistant", content: "The door creaks open onto the moor." };
    const state0 = campaign();
    const after1 = applyTick(state0, state0.progress[0]!, tick(), ctx(replyKey(reply1)));
    const state1 = withProgress(state0, state0.progress[0]!, after1, NOW);
    const after2 = applyTick(state1, after1, tick(), ctx(replyKey(reply2)));
    const state2 = withProgress(state1, after1, after2, NOW);
    // A newest-first page that no longer reaches reply1.
    expect(currentProgress(state2, [user2, reply2]).key).toBe(replyKey(reply2));
  });

  it("reads only what came after the last processed reply, and nothing before the player speaks", () => {
    const state0 = campaign();
    expect(unreadExchange(state0, [opening]).turns).toEqual([]);
    expect(unreadExchange(state0, [opening, user1, reply1]).turns.map((m) => m.id)).toEqual(["m1", "m2"]);
    const after1 = applyTick(state0, state0.progress[0]!, tick(), ctx(replyKey(reply1)));
    const state1 = withProgress(state0, state0.progress[0]!, after1, NOW);
    expect(unreadExchange(state1, [opening, user1, reply1]).turns).toEqual([]);
  });

  it("follows the chosen exit, records the outcome and asks the next reply to turn", () => {
    const state = campaign();
    const next = applyTick(state, state.progress[0]!, tick({ situation: "resolved", exitId: "climb" }), ctx("k"));
    expect(next.situationId).toBe("tower");
    expect(next.outcomes).toEqual([{ situationId: "arrival", text: "Climb the tower" }]);
    expect(next.pacing).toBe("turn");
    expect(next.clock).toBe(0);
  });

  it("goes to the next unplayed situation when the exit names none", () => {
    const state = campaign();
    const next = applyTick(state, state.progress[0]!, tick({ situation: "resolved", exitId: "question" }), ctx("k"));
    expect(next.situationId).toBe("cellar");
  });

  it("resolves the situation when its clock ran out, after the player has had a reply to answer the last step", () => {
    const state = campaign();
    const ticking: CampaignProgress = { ...state.progress[0]!, clock: 1, pacing: "press" };
    const landed = applyTick(state, ticking, tick({ clockAdvanced: true, pacing: "press" }), ctx("k"));
    expect(landed).toMatchObject({ situationId: "arrival", clock: 2, pacing: "hold", outcomes: [] });
    // The player is playing out what it brought: the story stays with them.
    expect(applyTick(state, landed, tick({ pacing: "hold" }), ctx("k2")).situationId).toBe("arrival");
    // The player's answer settles it like any other move.
    expect(
      applyTick(state, landed, tick({ situation: "resolved", exitId: "climb", pacing: "turn" }), ctx("k2")).situationId,
    ).toBe("tower");
    const next = applyTick(state, landed, tick({ pacing: "press" }), ctx("k2"));
    expect(next.outcomes[0]?.text).toContain("The boat drifts off.");
    expect(next.situationId).toBe("cellar");
    expect(next.pacing).toBe("turn");
  });

  it("brings the pressure in when the story sits still or the player is passive", () => {
    const state = campaign();
    const still = { ...state.progress[0]!, replies: 3 };
    expect(applyTick(state, still, tick(), ctx("k")).pacing).toBe("press");
    expect(applyTick(state, state.progress[0]!, tick(), ctx("k", [10, 12, 8])).pacing).toBe("press");
    expect(applyTick(state, state.progress[0]!, tick(), ctx("k", [10, 200, 8])).pacing).toBe("hold");
    // The reply after a beat of pressure is the player's while they are enjoying it.
    expect(applyTick(state, { ...still, pacing: "press" }, tick(), ctx("k")).pacing).toBe("hold");
  });

  it("lets a lingering moment pass unless the player is enjoying it there", () => {
    const state = campaign();
    const lingering = { ...state.progress[0]!, replies: 4 };
    const moved = applyTick(state, lingering, tick({ pacing: "press" }), ctx("k"));
    expect(moved.situationId).toBe("cellar");
    expect(moved.outcomes[0]?.text).toBe("The moment passed before it was settled.");
    expect(applyTick(state, lingering, tick({ pacing: "hold" }), ctx("k")).situationId).toBe("arrival");
    // Short messages are not the player leaving.
    expect(applyTick(state, lingering, tick({ pacing: "hold" }), ctx("k", [5, 9, 7])).situationId).toBe("arrival");
  });

  it("settles, presses and ends nothing that has not begun on the page", () => {
    const state = campaign();
    const waiting: CampaignProgress = {
      ...state.progress[0]!,
      situationId: "tower",
      begun: false,
      pacing: "turn",
      outcomes: [{ situationId: "arrival", text: "a" }],
    };
    const early = tick({
      situation: "resolved",
      exitId: "light",
      endingId: "found",
      pacing: "land",
      clockAdvanced: true,
    });
    // Still in the scene before it: a line that sounds like the finale's answer is not one.
    const still = applyTick(state, waiting, { ...early, onPage: null }, ctx("k"));
    expect(still).toMatchObject({ situationId: "tower", begun: false, clock: 0, endingId: null });
    expect(still.outcomes).toHaveLength(1);
    expect(still.pacing).toBe("hold");
    // It opens in this reply: the player answers it in a later one.
    const opened = applyTick(state, waiting, early, ctx("k"));
    expect(opened).toMatchObject({ situationId: "tower", begun: true, clock: 0, replies: 1, endingId: null });
    // Short as the player's lines are, waiting brings no pressure in; when they are done, the story moves on.
    expect(applyTick(state, waiting, tick({ onPage: null }), ctx("k", [5, 9, 7])).pacing).toBe("hold");
    expect(applyTick(state, waiting, tick({ onPage: null, pacing: "press" }), ctx("k")).pacing).toBe("turn");
    const long: CampaignProgress = { ...waiting, replies: 4, pacing: "hold" };
    expect(applyTick(state, long, tick({ onPage: null }), ctx("k")).pacing).toBe("turn");
    // The last situation is never dropped unplayed; one with another after it can be.
    const gone = tick({ onPage: null, situation: "left", pacing: "turn" });
    expect(applyTick(state, waiting, gone, ctx("k")).situationId).toBe("tower");
    const cellar = { ...waiting, situationId: "cellar" };
    expect(applyTick(state, cellar, gone, ctx("k"))).toMatchObject({ situationId: "tower", begun: false });
  });

  it("follows a player who takes the plan in another order, keeping what they went past", () => {
    const state = campaign();
    const waiting: CampaignProgress = {
      ...state.progress[0]!,
      situationId: "cellar",
      begun: false,
      outcomes: [{ situationId: "arrival", text: "a" }],
    };
    const there = applyTick(state, waiting, tick({ onPage: "tower" }), ctx("k"));
    expect(there).toMatchObject({ situationId: "tower", begun: true, replies: 1 });
    expect(there.outcomes).toHaveLength(1);
    // A played or unknown situation is nowhere to go.
    for (const onPage of ["arrival", "nowhere"])
      expect(applyTick(state, waiting, tick({ onPage }), ctx("k"))).toMatchObject({
        situationId: "cellar",
        begun: false,
      });
    // Mid-scene too: the one left unsettled stays unplayed, and the new one opens fresh.
    const inPlay: CampaignProgress = { ...waiting, begun: true, clock: 1, replies: 3 };
    const went = applyTick(state, inPlay, tick({ onPage: "tower", clockAdvanced: true, endingId: "found" }), ctx("k"));
    expect(went).toMatchObject({ situationId: "tower", begun: true, clock: 0, replies: 1, endingId: null });
    expect(went.outcomes).toHaveLength(1);
    expect(applyTick(state, went, tick({ onPage: "cellar" }), ctx("k2")).situationId).toBe("cellar");
    // Settling one goes where the story already is.
    const settled = tick({ situation: "resolved", exitId: "open", onPage: "tower", pacing: "turn" });
    expect(applyTick(state, inPlay, settled, ctx("k"))).toMatchObject({
      situationId: "tower",
      begun: true,
      pacing: "hold",
    });
  });

  it("lets a replan rewrite a situation that has not begun, and waits for the new plan's first one", () => {
    const state = campaign();
    const waiting: CampaignProgress = {
      ...state.progress[0]!,
      key: "k1",
      situationId: "tower",
      begun: false,
      outcomes: [
        { situationId: "arrival", text: "a" },
        { situationId: "cellar", text: "b" },
      ],
    };
    const stored = { ...state, progress: [state.progress[0]!, waiting] };
    const boat = { ...state.plan.situations[2]!, id: "boat", title: "Boat" };
    const replan = {
      current: null,
      situations: [boat, state.plan.situations[2]!],
      clues: [],
      endings: state.plan.endings,
    };
    const plan = mergeReplan(stored, waiting, replan);
    expect(plan.situations.map((situation) => situation.id)).toEqual(["arrival", "cellar", "boat", "tower"]);
    expect(progressAfterReplan(stored, waiting, plan).map((p) => p.situationId)).toEqual(["arrival", "boat"]);
    // Once it has begun it is fixed.
    const begun = { ...waiting, begun: true };
    const fixed = mergeReplan(stored, begun, replan);
    expect(fixed.situations.map((situation) => situation.id)).toEqual(["arrival", "cellar", "tower", "boat"]);
    // An older snapshot waiting for one the replan dropped waits for the first unplayed one.
    const dropped = { ...stored, plan: { ...plan, situations: plan.situations.filter((s) => s.id !== "tower") } };
    expect(currentSituation(dropped, waiting).id).toBe("boat");
  });

  it("leaves the last situation to the player, and lands no ending before they settle it", () => {
    const state = campaign();
    const last: CampaignProgress = {
      ...state.progress[0]!,
      situationId: "tower",
      clock: 2,
      replies: 20,
      outcomes: [
        { situationId: "arrival", text: "a" },
        { situationId: "cellar", text: "b" },
      ],
    };
    const next = applyTick(state, last, tick({ pacing: "land", endingId: "gone" }), ctx("k"));
    expect(next).toMatchObject({ situationId: "tower", endingId: null, pacing: "hold" });
    expect(applyTick(state, last, tick({ pacing: "press" }), ctx("k"))).toMatchObject({
      situationId: "tower",
      endingId: null,
    });
    const settled = applyTick(
      state,
      last,
      tick({ situation: "resolved", exitId: "light", endingId: "gone" }),
      ctx("k"),
    );
    expect(settled).toMatchObject({ endingId: "gone", pacing: "land" });
  });

  it("reads a snapshot stored before situations had to begin as begun", () => {
    const state = campaign();
    const { begun: _dropped, ...old } = state.progress[0]!;
    expect(readCampaign({ roleplayCampaign: { ...state, progress: [old] } })?.progress[0]?.begun).toBe(true);
  });

  it("does not turn without a resolution, and drops ids the plan does not have", () => {
    const state = campaign();
    const next = applyTick(
      state,
      state.progress[0]!,
      tick({ pacing: "turn", revealedClueIds: ["boots", "made-up"], stances: [{ castId: "nobody", text: "x" }] }),
      ctx("k"),
    );
    expect(next.pacing).toBe("press");
    expect(next.revealedClueIds).toEqual(["boots"]);
    expect(next.stances).toEqual({});
  });

  it("moves closeness one stage at a time", () => {
    const state = campaign();
    const next = applyTick(state, state.progress[0]!, tick({ ladder: [{ castId: "ivo", stage: 2 }] }), ctx("k"));
    expect(next.ladder).toEqual({ ivo: 1 });
  });

  it("lands an ending when nothing is left, and ends after the landing reply", () => {
    const state = campaign();
    const last = {
      ...state.progress[0]!,
      situationId: "tower",
      outcomes: [
        { situationId: "arrival", text: "a" },
        { situationId: "cellar", text: "b" },
      ],
    };
    const landing = applyTick(state, last, tick({ situation: "resolved", exitId: "light" }), ctx("k1"));
    expect(landing.pacing).toBe("land");
    expect(landing.endingId).toBe("found");
    const withLanding = withProgress(state, state.progress[0]!, landing, NOW);
    const after = applyTick(withLanding, landing, tick(), ctx("k2"));
    expect(withProgress(withLanding, landing, after, NOW).status).toBe("ended");
  });

  it("drops what the player turned down: nothing is pushed until the plan is rewritten without it", () => {
    const state = campaign();
    const still = { ...state.progress[0]!, replies: 3 };
    const dropped = applyTick(state, still, tick({ notInterested: ["Mehmet"] }), ctx("k"));
    expect(dropped).toMatchObject({ pacing: "hold", notInterested: ["Mehmet"] });
    const saved = withProgress(state, state.progress[0]!, dropped, NOW);
    // Replans are rare, but this one doesn't wait; once the plan was rewritten without it, it is not asked for again.
    expect(replanDue(saved, dropped, false)).toBe(true);
    const planned = { ...saved, plannedWithout: ["mehmet"] };
    expect(replanDue(planned, dropped, false)).toBe(false);
    expect(applyTick(planned, { ...dropped, replies: 3 }, tick(), ctx("k2"))).toMatchObject({
      pacing: "press",
      notInterested: ["Mehmet"],
    });
    // It belongs to the reply it was seen in: redo that reply and it is undecided again.
    expect(unwantedThreads(saved, saved.progress[0]!)).toEqual([]);
  });

  it("gives a thread swiped away once a rest, and remembers it", () => {
    const state = campaign();
    const still = { ...state.progress[0]!, replies: 3 };
    const rested = applyTick(state, still, tick({ swipedAway: ["the storm"], pacing: "press" }), ctx("k"));
    expect(rested).toMatchObject({ pacing: "hold", replies: 0, swipedAway: ["the storm"], notInterested: [] });
    expect(replanDue(state, rested, false)).toBe(false);
  });

  it("keeps what the player typed through a rollback, and lets them take any of it back", () => {
    const state = campaign();
    const seen = applyTick(state, state.progress[0]!, tick({ notInterested: ["the boat"] }), ctx("k"));
    const typed = withoutThread(withProgress(state, state.progress[0]!, seen, NOW), "  Mehmet ", NOW);
    expect(unwantedThreads(typed, typed.progress[0]!)).toEqual(["Mehmet"]);
    expect(unwantedThreads(typed, typed.progress[1]!)).toEqual(["Mehmet", "the boat"]);
    expect(withoutThread(typed, "mehmet", NOW).notInterested).toEqual(["Mehmet"]);
    const allowed = withThreadAllowed({ ...typed, plannedWithout: ["the boat"] }, "The boat", NOW);
    expect(unwantedThreads(allowed, allowed.progress[1]!)).toEqual(["Mehmet"]);
    expect(allowed.plannedWithout).toEqual([]);
    // All of it survives being stored.
    const stored = readCampaign({ roleplayCampaign: { ...typed, plannedWithout: ["Mehmet"] } })!;
    expect(unplannedUnwanted(stored, stored.progress[1]!)).toEqual(["the boat"]);
  });

  it("keeps start plus the newest snapshots and drops ones from replaced replies", () => {
    let state = campaign();
    let from = state.progress[0]!;
    for (let index = 1; index <= 12; index += 1) {
      const next = applyTick(state, from, tick(), ctx(`k${index}`));
      state = withProgress(state, from, next, NOW);
      from = next;
    }
    expect(state.progress[0]!.key).toBe(START_KEY);
    expect(state.progress).toHaveLength(9);
    expect(state.progress.at(-1)!.key).toBe("k12");
    // Branching off an older snapshot drops everything after it.
    const older = state.progress[3]!;
    const branch = applyTick(state, older, tick(), ctx("branch"));
    const branched = withProgress(state, older, branch, NOW);
    expect(branched.progress.map((snapshot) => snapshot.key).slice(-2)).toEqual([older.key, "branch"]);
  });
});

describe("campaign prompt block", () => {
  it("shows the current situation and never the truth, secrets or later situations", () => {
    const state = campaign();
    const context = buildCampaignContext({
      chatId: "c1",
      chatMode: "roleplay",
      metadata: { roleplayCampaign: state },
      messages: [opening],
    });
    expect(context?.block).toContain("The lamp is dark.");
    expect(context?.block).toContain("Dry boots by the door.");
    expect(context?.block).toContain("Never: no harm to animals.");
    expect(context?.block).not.toContain("The keeper staged it.");
    expect(context?.block).not.toContain("he helped");
    expect(context?.block).not.toContain("Wind at the top.");
    expect(context?.attributionItems[0]?.snippet).toBeNull();
  });

  it("grounds a lost or returning player first, and leaves other replies alone", () => {
    const metadata = { roleplayCampaign: campaign() };
    const reply = { ...opening, createdAt: "2026-01-01T10:00:00.000Z" };
    const block = (latestUserInput: string, hoursLater: number) =>
      buildCampaignContext({
        chatId: "c1",
        chatMode: "roleplay",
        metadata,
        messages: [reply],
        latestUserInput,
        nowMs: Date.parse(reply.createdAt) + hoursLater * 3_600_000,
      })!.block;

    const plain = block("I climb to the lamp room.", 0.1);
    expect(plain).not.toContain("sounds lost");
    expect(plain).not.toContain("coming back after a break");

    for (const lost of [
      "(ooc: sorry, I'm confused)",
      "wait, who is that?",
      "What should I do now?",
      "I'm so overwhelmed rn",
    ]) {
      expect(block(lost, 0.1)).toContain("sounds lost");
    }
    expect(block("I lost my footing on the stair.", 0.1)).not.toContain("sounds lost");

    expect(block("I climb to the lamp room.", 20)).toContain("coming back after a break of about 20 hours");
    expect(block("I climb to the lamp room.", 72)).toContain("about 3 days");
  });

  it("keeps a situation that has not begun out of the scene the player is enjoying", () => {
    const state = campaign();
    const block = (overrides: Partial<CampaignProgress>) =>
      buildCampaignContext({
        chatId: "c1",
        chatMode: "roleplay",
        metadata: { roleplayCampaign: { ...state, progress: [{ ...state.progress[0]!, ...overrides }] } },
        messages: [opening],
      })!.block;

    const waiting = block({ begun: false, pacing: "hold", replies: 2 });
    expect(waiting).toContain("Coming next, not started — Arrival.");
    expect(waiting).toContain("Stay in the scene the player is in");
    expect(waiting).not.toContain("A storm rolls in.");
    expect(waiting).not.toContain("Dry boots by the door.");
    expect(waiting).not.toContain("Present:");
    expect(block({ begun: false, pacing: "turn", replies: 2 })).toContain("Situation — Arrival. How it opens:");
    expect(block({ begun: true, replies: 2 })).toContain("already under way");
  });

  it("shows how the present cast treat each other only when both are in the room", () => {
    const base = campaign();
    const ivo = { ...base.plan.cast[0]!, towardCast: [{ castId: "mara", text: "goes quiet when she talks" }] };
    const mara = {
      ...ivo,
      id: "mara",
      name: "Mara",
      towardCast: [
        { castId: "ivo", text: "needles him about the boat." },
        { castId: "ghost", text: "nobody here" },
      ],
    };
    const withCast = (present: string[]) =>
      campaign({
        plan: {
          ...base.plan,
          cast: [ivo, mara],
          situations: base.plan.situations.map((s) => (s.id === "arrival" ? { ...s, present } : s)),
        },
      });
    const block = (present: string[], latestUserInput = "I climb to the lamp room.") =>
      buildCampaignContext({
        chatId: "c1",
        chatMode: "roleplay",
        metadata: { roleplayCampaign: withCast(present) },
        messages: [opening],
        latestUserInput,
      })!.block;

    const both = block(["ivo", "mara"]);
    expect(both).toContain("Between them (how it shows when they share the room):");
    expect(both).toContain("- Ivo toward Mara: goes quiet when she talks.");
    expect(both).toContain("- Mara toward Ivo: needles him about the boat.");
    expect(both).not.toContain("nobody here");
    expect(both).toContain("in the room with each other");

    const alone = block(["ivo"]);
    expect(alone).not.toContain("Between them");
    expect(alone).not.toContain("in the room with each other");

    const lost = block(["ivo", "mara"], "wait, who is that?");
    expect(lost).toContain("Between them");
    expect(lost).not.toContain("in the room with each other");
  });

  it("keeps every present cast member's first relation when a big scene hits the cap", () => {
    const base = campaign();
    const ids = ["a", "b", "c", "d"];
    const cast = ids.map((id) => ({
      ...base.plan.cast[0]!,
      id,
      name: id.toUpperCase(),
      towardCast: ids.filter((other) => other !== id).map((other) => ({ castId: other, text: `watches ${other}` })),
    }));
    const state = campaign({
      plan: {
        ...base.plan,
        cast,
        situations: base.plan.situations.map((s) => (s.id === "arrival" ? { ...s, present: ids } : s)),
      },
    });
    const block = buildCampaignContext({
      chatId: "c1",
      chatMode: "roleplay",
      metadata: { roleplayCampaign: state },
      messages: [opening],
      latestUserInput: "I climb to the lamp room.",
    })!.block;

    const between = block.split("\n").filter((line) => / toward [A-D]: /.test(line));
    expect(between).toHaveLength(6);
    for (const name of ["A", "B", "C", "D"])
      expect(between.some((line) => line.startsWith(`- ${name} toward`))).toBe(true);
  });

  it("reads a campaign stored before cast relations with none, and keeps stored ones", () => {
    const state = campaign();
    const { towardCast: _dropped, ...oldIvo } = state.plan.cast[0]!;
    const old = { ...state, plan: { ...state.plan, cast: [oldIvo] } };
    expect(readCampaign({ roleplayCampaign: old })?.plan.cast[0]?.towardCast).toEqual([]);

    const relation = { castId: "mara", text: "owes her" };
    const kept = { ...state, plan: { ...state.plan, cast: [{ ...state.plan.cast[0]!, towardCast: [relation] }] } };
    expect(readCampaign({ roleplayCampaign: kept })?.plan.cast[0]?.towardCast).toEqual([relation]);
  });

  it("reads a campaign stored before threads could be turned down with none", () => {
    const { notInterested: _a, plannedWithout: _b, ...state } = campaign();
    const { notInterested: _c, swipedAway: _d, ...snapshot } = start();
    const read = readCampaign({ roleplayCampaign: { ...state, progress: [snapshot] } })!;
    expect(unwantedThreads(read, read.progress[0]!)).toEqual([]);
    expect(read.progress[0]!.swipedAway).toEqual([]);
  });

  it("leaves what it was pushing out of a redone reply, and waits with the next situation after two redos", () => {
    const base = campaign();
    const block = (overrides: Partial<CampaignProgress>, thrownAwayVersions: number) =>
      buildCampaignContext({
        chatId: "c1",
        chatMode: "roleplay",
        metadata: { roleplayCampaign: { ...base, progress: [{ ...base.progress[0]!, ...overrides }] } },
        messages: [opening],
        thrownAwayVersions,
      })!.block;

    const owed = { pacing: "press" as const, debts: [{ id: "d", text: "Ivo owes a lamp.", due: "soon" as const }] };
    const first = block(owed, 0);
    expect(first).toContain("bring the pressure in now");
    expect(first).toContain("A storm rolls in.");
    expect(first).toContain("Ivo owes a lamp.");
    const redo = block(owed, 1);
    expect(redo).toContain("stay in the moment");
    expect(redo).toContain("threw away an earlier version");
    expect(redo).not.toContain("A storm rolls in.");
    expect(redo).not.toContain("Ivo owes a lamp.");

    const turning = { pacing: "turn" as const, begun: false };
    expect(block(turning, 1)).toContain("move the story on");
    expect(block(turning, 2)).toContain("Coming next, not started");
    expect(block({ pacing: "land", endingId: "found" }, 2)).toContain("an ending has been reached");
  });

  it("tells the writer an unwanted thread is over, and pushes nothing until the plan is rewritten without it", () => {
    const state = campaign({ notInterested: ["the storm"] });
    const block = (stored: RoleplayCampaignState) =>
      buildCampaignContext({
        chatId: "c1",
        chatMode: "roleplay",
        metadata: { roleplayCampaign: { ...stored, progress: [{ ...start(), pacing: "press" }] } },
        messages: [opening],
      })!.block;
    const pending = block(state);
    expect(pending).toContain("The player isn't interested in: the storm.");
    expect(pending).not.toContain("A storm rolls in.");
    const planned = block({ ...state, plannedWithout: ["the storm"] });
    expect(planned).toContain("The player isn't interested in: the storm.");
    expect(planned).toContain("bring the pressure in now");
  });

  it("adds a crowded-room spotlight budget when three or more cast members are present", () => {
    const base = campaign();
    const ids = ["a", "b", "c"];
    const cast = ids.map((id) => ({
      ...base.plan.cast[0]!,
      id,
      name: id.toUpperCase(),
      towardCast: [],
    }));
    const state = campaign({
      plan: {
        ...base.plan,
        cast,
        situations: base.plan.situations.map((s) => (s.id === "arrival" ? { ...s, present: ids } : s)),
      },
    });
    const crowded = buildCampaignContext({
      chatId: "c1",
      chatMode: "roleplay",
      metadata: { roleplayCampaign: state },
      messages: [opening],
      latestUserInput: "I look around the room.",
    })!.block;
    expect(crowded).toContain("This room is crowded: give the floor to one lead speaker");

    const duo = buildCampaignContext({
      chatId: "c1",
      chatMode: "roleplay",
      metadata: {
        roleplayCampaign: campaign({
          plan: {
            ...state.plan,
            situations: state.plan.situations.map((s) => (s.id === "arrival" ? { ...s, present: ["a", "b"] } : s)),
          },
        }),
      },
      messages: [opening],
      latestUserInput: "I look around the room.",
    })!.block;
    expect(duo).not.toContain("This room is crowded");
  });

  it("suppresses pressure when lost, catches slow-down phrases, and carries calm pacing into the next turn", () => {
    const base = campaign();
    const pressed = {
      ...base,
      progress: [
        { ...start(), pacing: "press" as const, debts: [{ id: "d", text: "Ivo owes a lamp.", due: "soon" as const }] },
      ],
    };
    const slowed = buildCampaignContext({
      chatId: "c1",
      chatMode: "roleplay",
      metadata: { roleplayCampaign: pressed },
      messages: [opening],
      latestUserInput: "Please go slow, that was too much at once.",
    })!.block;
    expect(slowed).toContain("sounds lost");
    expect(slowed).toContain("Never scold, lecture, or argue");
    expect(slowed).toContain("stay in the moment");
    expect(slowed).not.toContain("bring the pressure in now");
    expect(slowed).not.toContain("A storm rolls in.");
    expect(slowed).not.toContain("Ivo owes a lamp.");

    const followup = buildCampaignContext({
      chatId: "c1",
      chatMode: "roleplay",
      metadata: { roleplayCampaign: base },
      messages: [
        opening,
        { id: "u1", role: "user", content: "Please go slow, one thing at a time.", createdAt: NOW },
        { id: "a1", role: "assistant", content: "Okay, just Ivo here.", createdAt: NOW },
      ],
      latestUserInput: "Okay, tell me about the lamp.",
    })!.block;
    expect(followup).toContain("asked to slow down on the previous turn");
    expect(followup).not.toContain("sounds lost");
  });

  it("adds nothing outside Roleplay or once the campaign has ended", () => {
    const metadata = { roleplayCampaign: campaign() };
    expect(buildCampaignContext({ chatId: "c1", chatMode: "conversation", metadata, messages: [] })).toBeNull();
    const ended = { roleplayCampaign: campaign({ status: "ended" }) };
    expect(buildCampaignContext({ chatId: "c1", chatMode: "roleplay", metadata: ended, messages: [] })).toBeNull();
  });
});
