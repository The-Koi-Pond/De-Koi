// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDelayedLoading } from "./use-delayed-loading";

describe("useDelayedLoading", () => {
  let container: HTMLDivElement;
  let root: Root;

  function Harness({ loading, delayMs, minDwellMs }: { loading: boolean; delayMs?: number; minDwellMs?: number }) {
    const visible = useDelayedLoading(loading, { delayMs, minDwellMs });
    return <span data-visible={String(visible)} />;
  }

  function isVisible() {
    return container.querySelector("span")?.dataset.visible === "true";
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it("never shows when loading resolves faster than delayMs", () => {
    act(() => root.render(<Harness loading={true} />));
    expect(isVisible()).toBe(false);

    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(isVisible()).toBe(false);

    act(() => root.render(<Harness loading={false} />));
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(isVisible()).toBe(false);
  });

  it("shows after delayMs and holds for at least minDwellMs", () => {
    act(() => root.render(<Harness loading={true} delayMs={250} minDwellMs={350} />));

    act(() => {
      vi.advanceTimersByTime(249);
    });
    expect(isVisible()).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(isVisible()).toBe(true);

    // Loading finishes 50ms after the spinner appeared; must hold for remaining 300ms.
    act(() => {
      vi.advanceTimersByTime(50);
    });
    act(() => root.render(<Harness loading={false} delayMs={250} minDwellMs={350} />));
    expect(isVisible()).toBe(true);

    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(isVisible()).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(isVisible()).toBe(false);
  });

  it("hides immediately when already shown longer than minDwellMs", () => {
    act(() => root.render(<Harness loading={true} delayMs={200} minDwellMs={300} />));

    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(isVisible()).toBe(true);

    act(() => root.render(<Harness loading={false} delayMs={200} minDwellMs={300} />));
    expect(isVisible()).toBe(false);
  });

  it("cancels pending hide if loading resumes during dwell window", () => {
    act(() => root.render(<Harness loading={true} delayMs={200} minDwellMs={300} />));

    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(isVisible()).toBe(true);

    act(() => root.render(<Harness loading={false} delayMs={200} minDwellMs={300} />));
    act(() => {
      vi.advanceTimersByTime(100);
    });
    act(() => root.render(<Harness loading={true} delayMs={200} minDwellMs={300} />));
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(isVisible()).toBe(true);
  });
});
