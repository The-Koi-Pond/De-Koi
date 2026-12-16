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

    const withoutDraft = coachUserPrompt(source(), { ...none, draft: "   " });
    expect(withoutDraft).not.toContain("UNSENT DRAFT");
    expect(withoutDraft).toContain("Review the user's latest sent reply");
  });

  it("asks how to open when the user hasn't written yet", () => {
    const prompt = coachUserPrompt(
      source({ transcript: [{ role: "assistant", content: "Mara waves you over." }] }),
      none,
    );

    expect(prompt).toContain("hasn't written a reply yet");
    expect(prompt).not.toContain("Review the user's latest sent reply");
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
