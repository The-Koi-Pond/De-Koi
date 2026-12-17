import { describe, expect, it } from "vitest";

import { COACH_BRIEF_KEY, COACH_LIMITS, coachSystemPrompt, coachUserPrompt, readCoachBrief } from "./coach-prompt";
import type { CoachSource } from "./coach-source";

function source(overrides: Partial<CoachSource> = {}): CoachSource {
  return {
    chatId: "chat-1",
    personaName: "Chai",
    personaDescription: "A courier who never says where she's from.",
    characters: [
      { name: "Mara", description: "A ferrywoman with debts." },
      { name: "Tov", description: "Mara's brother, a liar." },
    ],
    transcript: [
      { role: "narrator", content: "Rain on the bridge." },
      { role: "assistant", content: "Mara asks if you'll carry a letter." },
      { role: "user", content: "Sure, I'll do it." },
    ],
    openThreads: ["Who sent the letter?"],
    ...overrides,
  };
}

const none = { draft: "", previous: null, brief: "" };

describe("coachUserPrompt", () => {
  it("marks the user's own turns", () => {
    const prompt = coachUserPrompt(source(), none);

    expect(prompt).toContain("YOU (Chai): Sure, I'll do it.");
    expect(prompt).toContain("CHARACTER: Mara asks if you'll carry a letter.");
    expect(prompt).toContain("NARRATOR: Rain on the bridge.");
    expect(prompt).not.toContain("YOU (Chai): Mara asks");
    expect(prompt).toContain("A courier who never says where she's from.");
    expect(prompt).toContain("Mara");
    expect(prompt).toContain("Tov");
    expect(prompt).toContain("Who sent the letter?");
  });

  it("names the user's turns plainly when there is no persona", () => {
    const prompt = coachUserPrompt(source({ personaName: "", personaDescription: "" }), none);

    expect(prompt).toContain("YOU: Sure, I'll do it.");
  });

  it("reviews the draft when there is one", () => {
    const withDraft = coachUserPrompt(source(), { ...none, draft: "I nod." });
    expect(withDraft).toContain("UNSENT DRAFT");
    expect(withDraft).toContain("I nod.");
    expect(withDraft).not.toContain("Review the user's latest sent reply");
    // A draft can be ready as it is: the task doesn't assume something needs changing.
    expect(withDraft).toContain("is it ready to send");
    expect(withDraft).not.toContain("how could it go deeper");

    const withoutDraft = coachUserPrompt(source(), { ...none, draft: "   " });
    expect(withoutDraft).not.toContain("UNSENT DRAFT");
    expect(withoutDraft).toContain("Review the user's latest sent reply");
  });

  it("keeps replies the user hasn't answered yet apart from the reply under review", () => {
    const transcript: CoachSource["transcript"] = [
      { role: "assistant", content: "Mara asks if you'll carry a letter." },
      { role: "user", content: "Sure, I'll do it." },
      { role: "assistant", content: "Tov grabs your wrist and whispers a warning." },
    ];
    const prompt = coachUserPrompt(source({ transcript }), none);

    const scene = prompt.slice(prompt.indexOf("RECENT SCENE"), prompt.indexOf("AFTER YOUR LATEST REPLY"));
    expect(scene).toContain("YOU (Chai): Sure, I'll do it.");
    expect(scene).not.toContain("Tov grabs your wrist");
    const after = prompt.slice(prompt.indexOf("AFTER YOUR LATEST REPLY"), prompt.indexOf("TASK:"));
    expect(after).toContain("hasn't answered");
    expect(after).toContain("CHARACTER: Tov grabs your wrist and whispers a warning.");
    expect(prompt).toContain("only against what came before it");

    expect(coachUserPrompt(source(), none)).not.toContain("AFTER YOUR LATEST REPLY");
    expect(coachUserPrompt(source({ transcript }), { ...none, draft: "I pull free." })).not.toContain(
      "AFTER YOUR LATEST REPLY",
    );
  });

  it("asks how to open when the user hasn't written yet", () => {
    const prompt = coachUserPrompt(
      source({ transcript: [{ role: "assistant", content: "Mara waves you over." }] }),
      none,
    );

    expect(prompt).toContain("hasn't written a reply yet");
    expect(prompt).not.toContain("Review the user's latest sent reply");
    // Nothing to judge yet, so no verdict chip.
    expect(prompt).toContain("Don't start with a VERDICT line");
  });

  it("asks for another take", () => {
    const prompt = coachUserPrompt(source(), { ...none, previous: "You keep saying yes. Push back on Mara once." });

    expect(prompt).toContain("another take");
    expect(prompt).toContain("You keep saying yes. Push back on Mara once.");
  });

  it("passes on the player's brief, capped", () => {
    const prompt = coachUserPrompt(source(), { ...none, brief: "Critique like you're Ernest Hemingway." });
    expect(prompt).toContain("THE PLAYER'S BRIEF");
    expect(prompt).toContain("Critique like you're Ernest Hemingway.");

    expect(coachUserPrompt(source(), none)).not.toContain("THE PLAYER'S BRIEF");

    const long = coachUserPrompt(source(), { ...none, brief: "z".repeat(5000) });
    expect(long).not.toContain("z".repeat(COACH_LIMITS.briefChars + 1));
  });

  it("caps long text", () => {
    const long = coachUserPrompt(source(), { ...none, draft: "x".repeat(5000) });
    expect(long).toContain(`${"x".repeat(COACH_LIMITS.draftChars)}…`);
    expect(long).not.toContain("x".repeat(COACH_LIMITS.draftChars + 1));

    const transcript = Array.from({ length: 16 }, (_, index) => ({
      role: "user" as const,
      content: `turn-${index} ${"y".repeat(3000)}`,
    }));
    const prompt = coachUserPrompt(source({ transcript }), none);
    expect(prompt).toContain("turn-15");
    expect(prompt).not.toContain("turn-0 ");
    expect(prompt).not.toContain("y".repeat(COACH_LIMITS.messageChars + 1));
    const scene = prompt.slice(prompt.indexOf("RECENT SCENE"), prompt.indexOf("TASK:"));
    expect(scene.length).toBeLessThan(COACH_LIMITS.transcriptChars + 200);
  });

  it("handles an empty scene", () => {
    const prompt = coachUserPrompt(source({ transcript: [], openThreads: [] }), none);

    expect(prompt).toContain("The scene hasn't started");
  });
});

describe("coachSystemPrompt", () => {
  it("asks for a few plain sentences and keeps the coaching rules", () => {
    const prompt = coachSystemPrompt();

    expect(prompt).toContain("No headings");
    expect(prompt).toContain("Never write the user's reply");
    expect(prompt).toContain("depth, not less heat");
    expect(prompt).toContain("never lecture");
    expect(prompt).toContain("never fault a line for not reacting to something written after it");
  });

  it("asks for an honest verdict first and lets good writing be left alone", () => {
    const prompt = coachSystemPrompt();

    expect(prompt).toContain("VERDICT: nothing");
    expect(prompt).toContain("VERDICT: tweak");
    expect(prompt).toContain("VERDICT: fix");
    expect(prompt).toContain("don't hunt for a problem");
    expect(prompt).toContain("When the verdict is nothing");
    // The old rule made every note end in a suggestion, so the coach always found something wrong.
    expect(prompt).not.toMatch(/^Weigh the player's own lines.*leave them with one thing to try/m);
  });
});

describe("readCoachBrief", () => {
  it("reads the chat's brief from metadata", () => {
    expect(readCoachBrief({ [COACH_BRIEF_KEY]: "  More fun, please.  " })).toBe("More fun, please.");
    expect(readCoachBrief(JSON.stringify({ [COACH_BRIEF_KEY]: "Realism." }))).toBe("Realism.");
    expect(readCoachBrief({})).toBe("");
    expect(readCoachBrief(null)).toBe("");
    expect(readCoachBrief({ [COACH_BRIEF_KEY]: 4 })).toBe("");
  });
});
