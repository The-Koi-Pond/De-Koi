import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CoachAdvice } from "../../../../engine/modes/roleplay/coach/coach-prompt";
import { RoleplayCoachCard, type RoleplayCoachCardState } from "./RoleplayCoachCard";

const advice: CoachAdvice = {
  verdict: "rut",
  whatISee: "You agree to everything Mara asks.",
  askYourself: "What does your courier want?",
  tieItBack: "The unsigned letter from the first scene.",
  tryNext: "Refuse one part of the plan.",
};

let root: Root | null = null;

function render(
  state: RoleplayCoachCardState,
  handlers: Partial<Record<"onAnother" | "onRetry" | "onClose", () => void>> = {},
) {
  const container = document.createElement("div");
  root = createRoot(container);
  act(() =>
    root!.render(
      <RoleplayCoachCard
        state={state}
        onAnother={handlers.onAnother ?? vi.fn()}
        onRetry={handlers.onRetry ?? vi.fn()}
        onClose={handlers.onClose ?? vi.fn()}
      />,
    ),
  );
  return container;
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
});

describe("RoleplayCoachCard", () => {
  it("shows the four rows", () => {
    const text = render({ status: "ready", advice }).textContent ?? "";

    for (const label of ["What I see", "Ask yourself", "Tie it back", "Try next"]) expect(text).toContain(label);
    for (const line of [advice.whatISee, advice.askYourself, advice.tieItBack!, advice.tryNext]) {
      expect(text).toContain(line);
    }
    expect(text).not.toContain("this is working");
  });

  it("hides Tie it back when null", () => {
    const text = render({ status: "ready", advice: { ...advice, tieItBack: null } }).textContent ?? "";

    expect(text).not.toContain("Tie it back");
    expect(text).toContain("Try next");
  });

  it("shows the good verdict title", () => {
    const text = render({ status: "ready", advice: { ...advice, verdict: "good" } }).textContent ?? "";

    expect(text).toContain("Scene coach — this is working");
  });

  it("asks for another angle and closes", () => {
    const onAnother = vi.fn();
    const onClose = vi.fn();
    const container = render({ status: "ready", advice }, { onAnother, onClose });

    act(() => container.querySelector<HTMLButtonElement>("button[data-coach-another]")!.click());
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Close coach"]')!.click());

    expect(onAnother).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("shows loading", () => {
    expect(render({ status: "loading" }).textContent).toContain("Reading the scene…");
  });

  it("error shows Try again", () => {
    const onRetry = vi.fn();
    const container = render({ status: "error", message: "The model is rate limited." }, { onRetry });

    expect(container.textContent).toContain("The model is rate limited.");
    const retry = [...container.querySelectorAll("button")].find((button) => button.textContent === "Try again");
    act(() => retry!.click());
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("renders nothing when idle", () => {
    expect(render({ status: "idle" }).innerHTML).toBe("");
  });
});
