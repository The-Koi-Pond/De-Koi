import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModelPickerField } from "./ModelPickerField";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("ModelPickerField", () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    vi.clearAllMocks();
  });

  it("keeps the picker open when interacting with the search input and closes on outside pointerdown", () => {
    const onSelectModel = vi.fn();

    act(() => {
      root = createRoot(container!);
      root.render(
        <ModelPickerField
          provider="anthropic"
          model="claude-sonnet-4-5-20250929"
          remoteModels={[]}
          fetchPending={false}
          fetchMessage={null}
          fetchError={null}
          onFetchModels={vi.fn().mockResolvedValue(undefined)}
          onSelectModel={onSelectModel}
          onManualModelChange={vi.fn()}
        />,
      );
    });

    const trigger = Array.from(container!.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("claude-sonnet-4-5-20250929"),
    );
    expect(trigger).toBeDefined();

    act(() => {
      trigger!.click();
    });

    const searchInput = container!.querySelector<HTMLInputElement>('input[placeholder="Search models…"]');
    expect(searchInput).not.toBeNull();
    // Must not render a full-screen z-[95] backdrop that covers the search input
    expect(document.body.querySelector(".fixed.inset-0")).toBeNull();

    // Pointer-down on the search input must keep the picker open
    act(() => {
      searchInput!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(container!.querySelector('input[placeholder="Search models…"]')).not.toBeNull();

    // Pointer-down outside closes the picker
    act(() => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(container!.querySelector('input[placeholder="Search models…"]')).toBeNull();
  });
});
