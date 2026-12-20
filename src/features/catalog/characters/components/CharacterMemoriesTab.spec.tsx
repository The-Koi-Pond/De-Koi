import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CharacterMemoriesTab } from "./CharacterMemoriesTab";

const hookMocks = vi.hoisted(() => ({
  memories: [] as Array<Record<string, unknown>>,
  createMemory: {
    mutateAsync: vi.fn(async () => ({
      memory: { id: "memory-new" },
      indexRefreshFailed: false,
    })),
    isPending: false,
  },
  rebuildMemoryIndex: {
    mutateAsync: vi.fn(async () => ({ rebuilt: 1 })),
    isPending: false,
  },
  updateMemory: {
    mutateAsync: vi.fn(async () => undefined),
  },
  invalidateMemories: vi.fn(async () => undefined),
  recoveryProps: null as Record<string, unknown> | null,
  proposals: [] as unknown[],
}));

vi.mock("../../../../engine/generation/memory-lifespan-review", () => ({
  proposeMemoryLifespans: async () => hookMocks.proposals,
}));

vi.mock("../hooks/use-character-memories", () => ({
  useCharacterMemories: () => ({ data: hookMocks.memories, isLoading: false }),
  useCreateCharacterMemory: () => hookMocks.createMemory,
  useRebuildCharacterMemoryIndex: () => hookMocks.rebuildMemoryIndex,
  useUpdateCharacterMemory: () => hookMocks.updateMemory,
  useImportCharacterMemories: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCharacterMemorySourceChats: () => ({ data: [] }),
  useChatMemoryRows: () => ({ data: [], isLoading: false }),
  useInvalidateCharacterMemoryScope: () => hookMocks.invalidateMemories,
}));

vi.mock("../../memory-maintenance", () => ({
  MemoryMaintenanceRecovery: (props: Record<string, unknown>) => {
    hookMocks.recoveryProps = props;
    return null;
  },
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

describe("CharacterMemoriesTab manual entry", () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    hookMocks.createMemory.mutateAsync.mockClear();
    hookMocks.createMemory.mutateAsync.mockImplementation(async () => ({
      memory: { id: "memory-new" },
      indexRefreshFailed: false,
    }));
    hookMocks.rebuildMemoryIndex.mutateAsync.mockClear();
    hookMocks.updateMemory.mutateAsync.mockClear();
    hookMocks.invalidateMemories.mockClear();
    hookMocks.memories = [
      {
        id: "mira-memory",
        kind: "fact",
        status: "active",
        scope: { kind: "character", id: "char-1" },
        content: "Mira keeps the brass key.",
        confidence: 0.9,
        provenance: { messageIds: ["message-1"], characterId: "char-1" },
        tags: ["automatic"],
        payload: { automatic: true },
        createdAt: "2026-07-01T00:00:00.000Z",
        updatedAt: "2026-07-01T00:00:00.000Z",
      },
    ];
    hookMocks.recoveryProps = null;
  });

  afterEach(() => {
    if (root) act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
  });

  function renderTab(characterId = "char-1", characterName = "Mira") {
    act(() => {
      root ??= createRoot(container!);
      root.render(
        <CharacterMemoriesTab
          characterId={characterId}
          characterName={characterName}
          memoryPersistence="character"
          onMemoryPersistenceChange={vi.fn()}
        />,
      );
    });
  }

  it("adds a trimmed memory from the character panel", async () => {
    renderTab();

    const newMemory = Array.from(container!.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "New memory",
    );
    expect(newMemory).toBeTruthy();
    expect(newMemory?.getAttribute("aria-expanded")).toBe("false");
    expect(newMemory?.getAttribute("aria-controls")).toBeTruthy();
    act(() => newMemory?.click());
    expect(newMemory?.getAttribute("aria-expanded")).toBe("true");

    const textarea = container!.querySelector<HTMLTextAreaElement>('textarea[aria-label="New character memory"]');
    expect(textarea?.closest("[id]")?.id).toBe(newMemory?.getAttribute("aria-controls"));
    const save = Array.from(container!.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Save memory",
    );
    expect(textarea).toBeTruthy();
    expect(save).toBeTruthy();

    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        textarea,
        "  Mira keeps the brass key.  ",
      );
      textarea?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => save?.click());

    expect(hookMocks.createMemory.mutateAsync).toHaveBeenCalledWith("Mira keeps the brass key.");
  });

  it("does not submit an empty character memory", async () => {
    renderTab();
    const newMemory = Array.from(container!.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "New memory",
    );
    act(() => newMemory?.click());
    const save = Array.from(container!.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Save memory",
    );

    expect(save?.disabled).toBe(true);
    expect(container!.textContent).toContain("Enter a memory before saving.");
    await act(async () => save?.click());
    expect(hookMocks.createMemory.mutateAsync).not.toHaveBeenCalled();
  });

  it("marks edited automatic memories so cleanup keeps them protected", async () => {
    renderTab();
    const edit = container!.querySelector<HTMLButtonElement>('button[aria-label="Edit memory"]');
    act(() => edit?.click());
    const textarea = container!.querySelector<HTMLTextAreaElement>("article textarea");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        textarea,
        "Mira keeps the brass key in her coat.",
      );
      textarea?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const save = container!.querySelector<HTMLButtonElement>('button[aria-label="Save memory"]');
    await act(async () => save?.click());

    expect(hookMocks.updateMemory.mutateAsync).toHaveBeenCalledWith({
      memoryId: "mira-memory",
      patch: {
        content: "Mira keeps the brass key in her coat.",
        payload: { automatic: true, userEdited: true },
      },
    });
  });

  it("keeps a durable recovery action visible until recall indexing succeeds", async () => {
    hookMocks.createMemory.mutateAsync.mockResolvedValueOnce({
      memory: { id: "memory-new" },
      indexRefreshFailed: true,
    });
    renderTab();
    const newMemory = Array.from(container!.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "New memory",
    );
    act(() => newMemory?.click());
    const textarea = container!.querySelector<HTMLTextAreaElement>('textarea[aria-label="New character memory"]');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        textarea,
        "Mira keeps the brass key.",
      );
      textarea?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const save = Array.from(container!.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Save memory",
    );
    await act(async () => save?.click());

    expect(container!.textContent).toContain("Memory was saved, but it is not ready for recall.");
    const retry = Array.from(container!.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Retry recall indexing",
    );
    expect(retry).toBeTruthy();
    await act(async () => retry?.click());
    expect(hookMocks.rebuildMemoryIndex.mutateAsync).toHaveBeenCalledOnce();
    expect(container!.textContent).not.toContain("Memory was saved, but it is not ready for recall.");
  });

  it("does not carry an unsaved draft into another character", () => {
    renderTab();
    const newMemory = Array.from(container!.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "New memory",
    );
    act(() => newMemory?.click());
    const textarea = container!.querySelector<HTMLTextAreaElement>('textarea[aria-label="New character memory"]');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        textarea,
        "Only Mira should see this.",
      );
      textarea?.dispatchEvent(new Event("input", { bubbles: true }));
    });

    renderTab("char-2", "Nia");

    const nextNewMemory = Array.from(container!.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "New memory",
    );
    expect(nextNewMemory?.getAttribute("aria-expanded")).toBe("false");
    act(() => nextNewMemory?.click());
    expect(container!.querySelector<HTMLTextAreaElement>('textarea[aria-label="New character memory"]')?.value).toBe(
      "",
    );
  });

  it("does not apply a completed save to a character opened while the request was pending", async () => {
    let finishSave!: (value: { memory: { id: string }; indexRefreshFailed: boolean }) => void;
    hookMocks.createMemory.mutateAsync.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSave = resolve;
        }),
    );
    renderTab();
    const newMemory = Array.from(container!.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "New memory",
    );
    act(() => newMemory?.click());
    const textarea = container!.querySelector<HTMLTextAreaElement>('textarea[aria-label="New character memory"]');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        textarea,
        "Only Mira should save this.",
      );
      textarea?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const save = Array.from(container!.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Save memory",
    );
    act(() => save?.click());

    renderTab("char-2", "Nia");
    const nextNewMemory = Array.from(container!.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "New memory",
    );
    act(() => nextNewMemory?.click());
    const nextTextarea = container!.querySelector<HTMLTextAreaElement>('textarea[aria-label="New character memory"]');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        nextTextarea,
        "Nia's separate draft.",
      );
      nextTextarea?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => finishSave({ memory: { id: "memory-new" }, indexRefreshFailed: true }));

    expect(nextNewMemory?.getAttribute("aria-expanded")).toBe("true");
    expect(container!.querySelector<HTMLTextAreaElement>('textarea[aria-label="New character memory"]')?.value).toBe(
      "Nia's separate draft.",
    );
    expect(container!.textContent).not.toContain("not ready for recall");
  });

  it("does not expose manual tidy controls and scopes optional recovery to the current character", () => {
    renderTab();
    expect(container!.textContent).not.toContain("Tidy memories");
    expect(container!.textContent).not.toContain("Analyze memories");
    expect(container!.textContent).not.toContain("Apply cleanup");
    expect(hookMocks.recoveryProps?.targets).toEqual([
      { store: "canonical", scope: { kind: "character", id: "char-1" } },
    ]);
  });

  describe("memories that expire", () => {
    const passing = (id: string, content: string, expiresAt: string, overrides: Record<string, unknown> = {}) => ({
      ...hookMocks.memories[0],
      id,
      content,
      payload: { automatic: true, lifespan: "passing", expiresAt },
      ...overrides,
    });
    const article = (text: string) =>
      Array.from(container!.querySelectorAll("article")).find((row) => row.textContent?.includes(text));
    const choose = (value: string) =>
      act(() => {
        const select = container!.querySelector("select")!;
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });

    it("shows expired memories only under Expired, and restores one for good", async () => {
      hookMocks.memories = [
        passing("unswept", "Rook is tired.", "2026-01-01T00:00:00.000Z"),
        passing("swept", "Rook is cold.", "2026-01-01T00:00:00.000Z", {
          status: "stale",
          payload: {
            automatic: true,
            lifespan: "passing",
            expiresAt: "2026-01-01T00:00:00.000Z",
            staleReason: "expired",
          },
        }),
        passing("edited", "Rook is loud.", "2026-01-01T00:00:00.000Z", {
          status: "stale",
          payload: { automatic: true, staleReason: "source_message_edited" },
        }),
      ];
      renderTab();
      expect(container!.querySelectorAll("article")).toHaveLength(0);
      choose("expired");
      expect(article("Rook is tired.")).toBeTruthy();
      expect(article("Rook is cold.")).toBeTruthy();
      expect(article("Rook is loud.")).toBeFalsy();

      const restore = Array.from(article("Rook is cold.")!.querySelectorAll("button")).find(
        (button) => button.textContent?.trim() === "Restore",
      );
      await act(async () => restore?.click());
      expect(hookMocks.updateMemory.mutateAsync).toHaveBeenCalledWith({
        memoryId: "swept",
        patch: { status: "active", payload: { automatic: true, lifespan: "lasting", lifespanSource: "user" } },
      });
    });

    it("keeps a passing memory forever", async () => {
      hookMocks.memories = [passing("soon", "Rook is tired.", "2999-01-01T00:00:00.000Z"), hookMocks.memories[0]!];
      renderTab();
      expect(article("Rook is tired.")?.textContent).toContain("Passing moment · expires");
      expect(article("brass key")?.querySelector('[aria-label="Keep forever"]')).toBeNull();
      const keep = article("Rook is tired.")!.querySelector<HTMLButtonElement>('[aria-label="Keep forever"]');
      await act(async () => keep?.click());
      expect(hookMocks.updateMemory.mutateAsync).toHaveBeenCalledWith({
        memoryId: "soon",
        patch: { status: "active", payload: { automatic: true, lifespan: "lasting", lifespanSource: "user" } },
      });
    });

    it("changes only the older memories that are ticked", async () => {
      const tired = { ...hookMocks.memories[0], id: "old-tired", content: "Rook is tired." };
      const cold = { ...hookMocks.memories[0], id: "old-cold", content: "Rook is cold." };
      hookMocks.memories = [tired, cold];
      const payload = { automatic: true, lifespan: "passing", expiresAt: "2026-01-01T00:00:00.000Z" };
      hookMocks.proposals = [tired, cold].map((memory) => ({ memory, lifespan: "passing", payload }));
      renderTab();
      const button = (label: string) =>
        Array.from(container!.querySelectorAll("button")).find((entry) => entry.textContent?.trim() === label);
      await act(async () => button("Look now")?.click());
      expect(hookMocks.updateMemory.mutateAsync).not.toHaveBeenCalled();
      const row = Array.from(container!.querySelectorAll("label")).find((entry) =>
        entry.textContent?.includes("Rook is cold."),
      );
      act(() => row!.querySelector("input")!.click());
      await act(async () => button("Let 1 expire")?.click());
      expect(hookMocks.updateMemory.mutateAsync).toHaveBeenCalledTimes(1);
      expect(hookMocks.updateMemory.mutateAsync).toHaveBeenCalledWith({
        memoryId: "old-cold",
        patch: { status: "stale", payload: { ...payload, staleReason: "expired" } },
      });
    });
  });
});
