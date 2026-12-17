import { describe, expect, it } from "vitest";

import type { CoachSource } from "../coach/coach-source";
import { FLESH_OUT_LIMITS, fleshOutSystemPrompt, fleshOutUserPrompt } from "./flesh-out-prompt";

function source(overrides: Partial<CoachSource> = {}): CoachSource {
  return {
    chatId: "chat-1",
    personaName: "Chai",
    personaDescription: "A courier who never says where she's from.",
    characters: [{ name: "Mara", description: "A ferrywoman with debts." }],
    transcript: [
      { role: "user", content: 'I lean on the rail and watch the water. "Long night?"' },
      { role: "assistant", content: "Mara laughs and hands you a letter." },
      { role: "user", content: "I turn the letter over twice before I pocket it." },
      { role: "assistant", content: 'Mara steps closer. "Don\'t open it."' },
    ],
    openThreads: [],
    ...overrides,
  };
}

describe("fleshOutUserPrompt", () => {
  it("gives the sketch, the scene and the player's own earlier replies", () => {
    const prompt = fleshOutUserPrompt(source(), "kiss her, take the letter back");

    expect(prompt).toContain("kiss her, take the letter back");
    expect(prompt).toContain("Chai");
    expect(prompt).toContain("A courier who never says where she's from.");
    expect(prompt).toContain("Mara");

    const style = prompt.slice(prompt.indexOf("THE PLAYER'S EARLIER REPLIES"), prompt.indexOf("RECENT SCENE"));
    expect(style).toContain("I turn the letter over twice");
    expect(style).not.toContain("Mara laughs");

    const scene = prompt.slice(prompt.indexOf("RECENT SCENE"), prompt.indexOf("THE SKETCH"));
    expect(scene).toContain("CHARACTER: Mara steps closer.");
    expect(scene).toContain("YOU (Chai): I turn the letter over twice");
  });

  it("says so when the player has no earlier replies", () => {
    const prompt = fleshOutUserPrompt(
      source({ transcript: [{ role: "assistant", content: "Mara waves you over." }] }),
      "wave back",
    );

    expect(prompt).not.toContain("THE PLAYER'S EARLIER REPLIES");
    expect(prompt).toContain("same person and tense as the sketch");
  });

  it("caps long text and keeps the newest scene", () => {
    const long = fleshOutUserPrompt(source(), "x".repeat(5000));
    expect(long).not.toContain("x".repeat(FLESH_OUT_LIMITS.sketchChars + 1));

    const transcript = Array.from({ length: 16 }, (_, index) => ({
      role: index % 2 ? ("assistant" as const) : ("user" as const),
      content: `turn-${index} ${"y".repeat(3000)}`,
    }));
    const prompt = fleshOutUserPrompt(source({ transcript }), "nod");
    expect(prompt).toContain("turn-15");
    expect(prompt).not.toContain("turn-0 ");
    expect(prompt).not.toContain("y".repeat(FLESH_OUT_LIMITS.messageChars + 1));
    const scene = prompt.slice(prompt.indexOf("RECENT SCENE"), prompt.indexOf("THE SKETCH"));
    expect(scene.length).toBeLessThan(FLESH_OUT_LIMITS.sceneChars + 200);
    const style = prompt.slice(prompt.indexOf("THE PLAYER'S EARLIER REPLIES"), prompt.indexOf("RECENT SCENE"));
    expect(style.match(/^- /gm)?.length ?? 0).toBeLessThanOrEqual(FLESH_OUT_LIMITS.styleSamples);
  });
});

describe("fleshOutSystemPrompt", () => {
  it("keeps the player's choices and writes only for their character", () => {
    const prompt = fleshOutSystemPrompt();

    expect(prompt).toContain("Keep everything in the sketch");
    expect(prompt).toContain("Never add a new decision");
    expect(prompt).toContain("never act, speak or decide for any other character");
    expect(prompt).toContain("don't soften");
    expect(prompt).toContain("Output only the reply text");
  });
});
