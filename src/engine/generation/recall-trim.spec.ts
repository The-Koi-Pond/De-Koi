import { describe, expect, it } from "vitest";

import { distinctiveTermWeights, queryTermFocus } from "./distinctive-terms";
import { trimRecalledMemory, type RecallTrimFocus } from "./recall-trim";

const words = (text: string) => text.toLowerCase().match(/[a-z]{2,}/g) ?? [];
const set = (text: string) => new Set(words(text));

const filler = (count: number, from = 0) =>
  Array.from({ length: count }, (_, index) => `Odile steers the barge past bank number ${from + index}.`).join(" ");

// The answer sits in the middle, where a start-and-end cut drops it.
const memory = `${filler(20)} Cass shrugs off the green oilskin she lent at the lock and hangs it to dry. ${filler(20, 20)}`;

function focusFor(question: string): RecallTrimFocus {
  const documents = [set(memory), ...Array.from({ length: 30 }, (_, index) => set(filler(1, index)))];
  return { queryFocus: queryTermFocus(question, words), weights: distinctiveTermWeights(documents), tokenize: words };
}

describe("trimRecalledMemory", () => {
  it("keeps the opening and the middle sentence the question points at when the plain cut would drop it", () => {
    const plain = trimRecalledMemory(memory, 100);
    const focused = trimRecalledMemory(memory, 100, focusFor("Are you staying dry in what I lent you at the lock?"));

    expect(plain).not.toContain("oilskin");
    expect(focused.startsWith("Odile steers the barge past bank number 0.")).toBe(true);
    expect(focused).toContain("Cass shrugs off the green oilskin she lent at the lock and hangs it to dry.");
    expect(focused.indexOf("\n...[recalled memory truncated]...\n")).toBeLessThan(focused.indexOf("oilskin"));
    expect(focused.endsWith("\n...[recalled memory truncated]...")).toBe(true);
  });

  it("keeps the plain cut when it already covers the question's words", () => {
    const opening = `Cass marks the gauge at the ninth notch by the lock. ${filler(30)} The river runs higher by the lock.`;
    const question = focusFor("What did the gauge read at the lock?");

    expect(trimRecalledMemory(opening, 100, question)).toBe(trimRecalledMemory(opening, 100));
  });

  it("is never longer than the plain cut", () => {
    for (const budget of [40, 60, 100, 160, 220]) {
      const focused = trimRecalledMemory(memory, budget, focusFor("What did I lend you at the lock?"));
      expect(focused.length).toBeLessThanOrEqual(trimRecalledMemory(memory, budget).length);
    }
  });

  it("keeps the start and end when no question word appears in the memory", () => {
    const trimmed = trimRecalledMemory(memory, 100, focusFor("Do you still keep my hymnal?"));

    expect(trimmed).toBe(trimRecalledMemory(memory, 100));
  });

  it("leaves a memory that already fits untouched", () => {
    const short = "Cass lent Odile the oilskin at the lock.";

    expect(trimRecalledMemory(short, 100, focusFor("What did I lend you?"))).toBe(short);
  });

  it("falls back to the plain cut when no whole sentence fits", () => {
    const oneLongSentence = `${"lock ".repeat(200)}oilskin`;

    expect(trimRecalledMemory(oneLongSentence, 40, focusFor("Where is the oilskin from the lock?"))).toBe(
      trimRecalledMemory(oneLongSentence, 40),
    );
  });
});
