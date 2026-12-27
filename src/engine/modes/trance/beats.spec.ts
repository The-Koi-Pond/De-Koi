import { describe, expect, it } from "vitest";

import { beatSpokenText, isPauseOnlyBeat, parseBeatSegments, scriptBeats, scriptHasExits } from "./beats";

describe("scriptBeats and scriptHasExits", () => {
  it("prefers beats when present and falls back to legacy lines 1:1", () => {
    expect(
      scriptBeats({
        beats: [{ text: "Beat one." }, { text: "Beat two.", phase: "deepener" }],
        lines: [{ phase: "pretalk", text: "Legacy." }],
      }),
    ).toEqual([{ text: "Beat one." }, { text: "Beat two.", phase: "deepener" }]);

    expect(
      scriptBeats({
        lines: [{ phase: "induction", text: "Legacy line." }],
      }),
    ).toEqual([{ text: "Legacy line.", phase: "induction" }]);

    expect(scriptBeats(null)).toEqual([]);
  });

  it("detects whether a script has gentle or calm exits", () => {
    expect(scriptHasExits({ exits: { gentle: [], calm: [] } })).toBe(false);
    expect(scriptHasExits({ exits: { gentle: ["Up."], calm: [] } })).toBe(true);
    expect(scriptHasExits({ exits: { gentle: [], calm: ["Safe."] } })).toBe(true);
    expect(scriptHasExits(null)).toBe(false);
  });
});

describe("parseBeatSegments and beatSpokenText", () => {
  it("splits spoken dialogue and parenthetical stage cues cleanly", () => {
    expect(parseBeatSegments("(leans closer) Hold still, kitten.\n(soft chuckle) Just listen.")).toEqual([
      { kind: "cue", text: "(leans closer)" },
      { kind: "spoken", text: " Hold still, kitten.\n" },
      { kind: "cue", text: "(soft chuckle)" },
      { kind: "spoken", text: " Just listen." },
    ]);
    expect(beatSpokenText("(leans closer) Hold still, kitten.\n(soft chuckle) Just listen.")).toBe(
      "Hold still, kitten.\nJust listen.",
    );
  });

  it("keeps empty () and unmatched parentheses as plain spoken text", () => {
    expect(parseBeatSegments("Empty () and (unclosed text")).toEqual([
      { kind: "spoken", text: "Empty () and (unclosed text" },
    ]);
    expect(beatSpokenText("Empty () and (unclosed text")).toBe("Empty () and (unclosed text");
  });

  it("identifies cue-only beats and strips them to empty spoken text", () => {
    expect(beatSpokenText("(a long, quiet pause)")).toBe("");
    expect(isPauseOnlyBeat("(a long, quiet pause)")).toBe(true);
    expect(isPauseOnlyBeat("(soft sigh) Stay right there.")).toBe(false);
    expect(isPauseOnlyBeat("Plain line.")).toBe(false);
  });
});
