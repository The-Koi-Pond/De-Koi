import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RoleplayCoachCard, type RoleplayCoachCardState } from "./RoleplayCoachCard";

const note = "You agree to everything Mara asks.\n\nWhat does your courier want? Try refusing one part of the plan.";

let root: Root | null = null;

type Handlers = Partial<{
  onAnother: () => void;
  onRetry: () => void;
  onClose: () => void;
  onSaveBrief: (brief: string) => void;
}>;

function render(state: RoleplayCoachCardState, handlers: Handlers = {}, brief = "") {
  // Attached, so the brief form's submit button really submits.
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  act(() =>
    root!.render(
      <RoleplayCoachCard
        state={state}
        brief={brief}
        savingBrief={false}
        onAnother={handlers.onAnother ?? vi.fn()}
        onRetry={handlers.onRetry ?? vi.fn()}
        onClose={handlers.onClose ?? vi.fn()}
        onSaveBrief={handlers.onSaveBrief ?? vi.fn()}
      />,
    ),
  );
  return container;
}

function button(container: HTMLElement, text: string) {
  return [...container.querySelectorAll("button")].find((element) => element.textContent?.includes(text));
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = "";
});

describe("RoleplayCoachCard", () => {
  it("shows the note as plain paragraphs, with no headings or labels", () => {
    const container = render({ status: "ready", note, verdict: null });
    const paragraphs = [...container.querySelectorAll("[data-coach-note] p")].map((p) => p.textContent);

    expect(paragraphs).toEqual([
      "You agree to everything Mara asks.",
      "What does your courier want? Try refusing one part of the plan.",
    ]);
    expect(container.querySelector("h1, h2, h3, h4, dl, dt")).toBeNull();
    expect(container.textContent).not.toContain("What I see");
  });

  it("shows the coach's verdict as a chip, and no chip without one", () => {
    const labels = { nothing: "Nothing to fix", tweak: "Small tweak", fix: "Worth fixing" } as const;
    for (const [verdict, label] of Object.entries(labels)) {
      const container = render({ status: "ready", note, verdict: verdict as keyof typeof labels });
      const chip = container.querySelector(`[data-coach-verdict="${verdict}"]`);
      expect(chip?.textContent).toBe(label);
      act(() => root!.unmount());
      root = null;
      document.body.innerHTML = "";
    }

    expect(render({ status: "ready", note, verdict: null }).querySelector("[data-coach-verdict]")).toBeNull();
  });

  it("asks for another take and closes", () => {
    const onAnother = vi.fn();
    const onClose = vi.fn();
    const container = render({ status: "ready", note, verdict: null }, { onAnother, onClose });

    act(() => container.querySelector<HTMLButtonElement>("button[data-coach-another]")!.click());
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Close coach"]')!.click());

    expect(onAnother).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("edits and saves the chat's brief", () => {
    const onSaveBrief = vi.fn();
    const container = render({ status: "ready", note, verdict: null }, { onSaveBrief }, "Critique like Hemingway.");
    expect(container.textContent).toContain("Brief: Critique like Hemingway.");

    act(() => container.querySelector<HTMLButtonElement>("button[data-coach-brief]")!.click());
    const textarea = container.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(textarea.value).toBe("Critique like Hemingway.");

    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    act(() => {
      setValue.call(textarea, "I just want to have more fun.");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => button(container, "Save and ask again")!.click());

    expect(onSaveBrief).toHaveBeenCalledWith("I just want to have more fun.");
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("offers a brief when there is none, and Cancel leaves it alone", () => {
    const onSaveBrief = vi.fn();
    const container = render({ status: "ready", note, verdict: null }, { onSaveBrief });

    act(() => button(container, "Tell your coach what you want")!.click());
    act(() => button(container, "Cancel")!.click());

    expect(onSaveBrief).not.toHaveBeenCalled();
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("shows loading", () => {
    expect(render({ status: "loading" }).textContent).toContain("Reading the scene…");
  });

  it("error shows Try again", () => {
    const onRetry = vi.fn();
    const container = render({ status: "error", message: "The model is rate limited." }, { onRetry });

    expect(container.textContent).toContain("The model is rate limited.");
    act(() => button(container, "Try again")!.click());
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("renders nothing when idle", () => {
    expect(render({ status: "idle" }).innerHTML).toBe("");
  });
});
