import { describe, expect, it } from "vitest";

import { COACH_LIMITS, coachSystemPrompt, coachUserPrompt, type CoachAdvice } from "./coach-prompt";
import type { CoachSource } from "./coach-source";

function source(overrides: Partial<CoachSource> = {}): CoachSource {
  return {
    chatId: "chat-1",
    chatConnectionId: "writer",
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

const advice: CoachAdvice = {
  verdict: "rut",
  whatISee: "You agree to everything.",
  askYourself: "What does Chai want?",
  tieItBack: "The letter.",
  tryNext: "Push back on one thing Mara asks.",
};

describe("coachUserPrompt", () => {
  it("marks the user's own turns", () => {
    const prompt = coachUserPrompt(source(), { draft: "", previous: null });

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
    const prompt = coachUserPrompt(source({ personaName: "", personaDescription: "" }), { draft: "", previous: null });

    expect(prompt).toContain("YOU: Sure, I'll do it.");
  });

  it("reviews the draft when there is one", () => {
    const withDraft = coachUserPrompt(source(), { draft: "I nod.", previous: null });
    expect(withDraft).toContain("UNSENT DRAFT");
    expect(withDraft).toContain("I nod.");
    expect(withDraft).not.toContain("Review the user's latest sent reply");

    const withoutDraft = coachUserPrompt(source(), { draft: "   ", previous: null });
    expect(withoutDraft).not.toContain("UNSENT DRAFT");
    expect(withoutDraft).toContain("Review the user's latest sent reply");
  });

  it("asks how to open when the user hasn't written yet", () => {
    const prompt = coachUserPrompt(source({ transcript: [{ role: "assistant", content: "Mara waves you over." }] }), {
      draft: "",
      previous: null,
    });

    expect(prompt).toContain("hasn't written a reply yet");
    expect(prompt).not.toContain("Review the user's latest sent reply");
  });

  it("asks for a different angle", () => {
    const prompt = coachUserPrompt(source(), { draft: "", previous: advice });

    expect(prompt).toContain("different angle");
    expect(prompt).toContain("Push back on one thing Mara asks.");
  });

  it("caps long text", () => {
    const long = coachUserPrompt(source(), { draft: "x".repeat(5000), previous: null });
    expect(long).toContain(`${"x".repeat(COACH_LIMITS.draftChars)}…`);
    expect(long).not.toContain("x".repeat(COACH_LIMITS.draftChars + 1));

    const transcript = Array.from({ length: 16 }, (_, index) => ({
      role: "user" as const,
      content: `turn-${index} ${"y".repeat(3000)}`,
    }));
    const prompt = coachUserPrompt(source({ transcript }), { draft: "", previous: null });
    expect(prompt).toContain("turn-15");
    expect(prompt).not.toContain("turn-0 ");
    expect(prompt).not.toContain("y".repeat(COACH_LIMITS.messageChars + 1));
    const scene = prompt.slice(prompt.indexOf("RECENT SCENE"), prompt.indexOf("TASK:"));
    expect(scene.length).toBeLessThan(COACH_LIMITS.transcriptChars + 200);
  });

  it("handles an empty scene", () => {
    const prompt = coachUserPrompt(source({ transcript: [], openThreads: [] }), { draft: "", previous: null });

    expect(prompt).toContain("The scene hasn't started");
  });
});

describe("coachSystemPrompt", () => {
  it("keeps the coaching rules", () => {
    const prompt = coachSystemPrompt();

    expect(prompt).toContain("Never write the user's reply");
    expect(prompt).toContain("depth, not less heat");
    expect(prompt).toContain("never lecture");
  });
});
