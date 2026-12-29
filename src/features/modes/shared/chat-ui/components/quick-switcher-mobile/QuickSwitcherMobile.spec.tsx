import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { useChatStore } from "../../../../../../shared/stores/chat.store";
import type { ConnectionSummary } from "../../../../../catalog/connections/index";
import type { PersonaSummary } from "../../../../../catalog/personas/index";
import { QuickSwitcherMobile } from "./index";
import { getVisibleConnections, organizePersonasAndGroups, truncatePersonaComment } from "./quick-switcher-helpers";

const mockUseChat = vi.fn();
const mockUpdateChatMutate = vi.fn();
const mockUseConnections = vi.fn();
const mockUpdateConnectionMutate = vi.fn();
const mockUsePersonaSummaries = vi.fn();
const mockUsePersonaGroups = vi.fn();

vi.mock("../../../../../catalog/chats/index", () => ({
  useChat: (chatId: string | null) => mockUseChat(chatId),
  useUpdateChat: () => ({ mutate: mockUpdateChatMutate }),
}));

vi.mock("../../../../../catalog/connections/index", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../../catalog/connections/index")>();
  return {
    ...actual,
    useConnections: (enabled?: boolean) => mockUseConnections(enabled),
    useUpdateConnection: () => ({ mutate: mockUpdateConnectionMutate }),
  };
});

vi.mock("../../../../../catalog/personas/index", () => ({
  PersonaAvatarImage: ({ persona, alt }: { persona: { name?: string | null }; alt?: string }) => (
    <img data-testid="persona-avatar" alt={alt ?? persona.name ?? ""} />
  ),
  usePersonaSummaries: (enabled?: boolean) => mockUsePersonaSummaries(enabled),
  usePersonaGroups: (enabled?: boolean) => mockUsePersonaGroups(enabled),
}));

function makeConnection(overrides: Partial<ConnectionSummary> = {}): ConnectionSummary {
  return {
    id: "conn-1",
    name: "Claude Sonnet",
    provider: "anthropic",
    useForRandom: false,
    ...overrides,
  };
}

function makePersona(overrides: Partial<PersonaSummary> = {}): PersonaSummary {
  return {
    id: "persona-1",
    name: "Rowan",
    comment: null,
    avatarPath: null,
    ...overrides,
  };
}

describe("quick-switcher-helpers", () => {
  it("filters out image_generation connections, sorts by name, and hides synthetic connections in random mode", () => {
    const connections: ConnectionSummary[] = [
      makeConnection({ id: "c-z", name: "Zeta", provider: "openai" }),
      makeConnection({ id: "c-img", name: "Aurora Image", provider: "image_generation" }),
      makeConnection({ id: "c-local", name: "Local Model", provider: "custom", synthetic: true }),
      makeConnection({ id: "c-a", name: "Alpha", provider: "anthropic" }),
    ];

    expect(getVisibleConnections(connections, false).map((c) => c.id)).toEqual(["c-a", "c-local", "c-z"]);
    expect(getVisibleConnections(connections, true).map((c) => c.id)).toEqual(["c-a", "c-z"]);
  });

  it("sorts personas and non-empty groups alphabetically and separates ungrouped personas", () => {
    const personas: PersonaSummary[] = [
      makePersona({ id: "p-3", name: "Zara" }),
      makePersona({ id: "p-1", name: "Alex" }),
      makePersona({ id: "p-2", name: "Morgan" }),
    ];
    const groups = [
      { id: "g-empty", name: "Empty Group", personaIds: ["missing-id"] },
      { id: "g-b", name: "Beta Squad", personaIds: ["p-3"] },
      { id: "g-a", name: "Alpha Squad", personaIds: ["p-2", "missing-id"] },
    ];

    const result = organizePersonasAndGroups(personas, groups);
    expect(result.sortedPersonas.map((p) => p.id)).toEqual(["p-1", "p-2", "p-3"]);
    expect(result.groups.map((g) => ({ id: g.id, members: g.members.map((m) => m.id) }))).toEqual([
      { id: "g-a", members: ["p-2"] },
      { id: "g-b", members: ["p-3"] },
    ]);
    expect(result.ungrouped.map((p) => p.id)).toEqual(["p-1"]);
  });

  it("truncates comments longer than 60 characters with an ellipsis", () => {
    expect(truncatePersonaComment(null)).toBeNull();
    expect(truncatePersonaComment("")).toBeNull();
    expect(truncatePersonaComment("Short bio")).toBe("Short bio");

    const exact60 = "a".repeat(60);
    expect(truncatePersonaComment(exact60)).toBe(exact60);

    const over60 = `${exact60}bcde`;
    expect(truncatePersonaComment(over60)).toBe(`${exact60}…`);
  });
});

describe("QuickSwitcherMobile", () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    useChatStore.setState({ activeChatId: "chat-1" });

    mockUseChat.mockReturnValue({
      data: {
        id: "chat-1",
        connectionId: "conn-1",
        personaId: "persona-1",
      },
    });
    mockUseConnections.mockReturnValue({
      data: [
        makeConnection({ id: "conn-2", name: "OpenAI GPT", useForRandom: false }),
        makeConnection({ id: "conn-1", name: "Claude Sonnet", useForRandom: true }),
        makeConnection({ id: "conn-local", name: "Local Model", synthetic: true, useForRandom: false }),
      ],
    });
    mockUsePersonaSummaries.mockReturnValue({
      data: [
        makePersona({ id: "persona-2", name: "Sable", comment: "Quiet observer" }),
        makePersona({
          id: "persona-1",
          name: "Ash",
          avatarPath: "/avatars/ash.png",
          comment: "x".repeat(70),
        }),
      ],
    });
    mockUsePersonaGroups.mockReturnValue({
      data: [{ id: "group-1", name: "Travelers", personaIds: ["persona-2"] }],
    });
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
    }
    root = null;
    container?.remove();
    container = null;
    vi.clearAllMocks();
  });

  function renderSwitcher() {
    act(() => {
      root = createRoot(container!);
      root.render(
        <div className="rounded-2xl">
          <QuickSwitcherMobile />
        </div>,
      );
    });
  }

  function findTriggerButton(): HTMLButtonElement | null {
    return container!.querySelector<HTMLButtonElement>('button[aria-label="Switch connection or persona"]');
  }

  function findButtonByText(text: string): HTMLButtonElement | undefined {
    return Array.from(document.body.querySelectorAll<HTMLButtonElement>("button")).find((btn) =>
      btn.textContent?.includes(text),
    );
  }

  it("renders null when activeChatId is null or empty", () => {
    useChatStore.setState({ activeChatId: null });
    renderSwitcher();
    expect(findTriggerButton()).toBeNull();

    act(() => {
      useChatStore.setState({ activeChatId: "" });
    });
    expect(findTriggerButton()).toBeNull();
  });

  it("opens and closes on trigger click, dismisses on outside mousedown, and keeps all buttons type='button'", () => {
    renderSwitcher();

    const trigger = findTriggerButton();
    expect(trigger).not.toBeNull();
    expect(trigger!.getAttribute("title")).toBe("Quick Switcher");
    expect(trigger!.getAttribute("type")).toBe("button");
    expect(mockUseConnections).toHaveBeenLastCalledWith(false);
    expect(mockUsePersonaSummaries).toHaveBeenLastCalledWith(false);
    expect(mockUsePersonaGroups).toHaveBeenLastCalledWith(false);

    // Open menu
    act(() => {
      trigger!.click();
    });
    // Menu portals to document.body so backdrop-blur on the chat input box cannot trap fixed positioning
    expect(findButtonByText("Connections")).toBeDefined();
    expect(findButtonByText("Personas")).toBeDefined();
    expect(container!.contains(findButtonByText("Connections")!)).toBe(false);
    expect(mockUseConnections).toHaveBeenLastCalledWith(true);

    // Verify all buttons have type="button"
    for (const button of Array.from(document.body.querySelectorAll("button"))) {
      expect(button.getAttribute("type")).toBe("button");
    }

    // Inside mousedown keeps menu open
    const connectionsTabBtn = findButtonByText("Connections")!;
    act(() => {
      connectionsTabBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(findButtonByText("Connections")).toBeDefined();

    // Outside mousedown dismisses menu
    act(() => {
      document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(findButtonByText("Connections")).toBeUndefined();

    // Re-open and close via trigger click
    act(() => {
      trigger!.click();
    });
    expect(findButtonByText("Connections")).toBeDefined();
    act(() => {
      trigger!.click();
    });
    expect(findButtonByText("Connections")).toBeUndefined();
  });

  it("switches active connection and closes the menu", () => {
    renderSwitcher();

    act(() => {
      findTriggerButton()!.click();
    });

    const activeRow = findButtonByText("Claude Sonnet");
    expect(activeRow?.textContent).toContain("✓");

    const otherRow = findButtonByText("OpenAI GPT");
    expect(otherRow).toBeDefined();
    act(() => {
      otherRow!.click();
    });

    expect(mockUpdateChatMutate).toHaveBeenCalledWith({
      id: "chat-1",
      connectionId: "conn-2",
    });
    // Menu closes after selecting a connection
    expect(findButtonByText("Connections")).toBeUndefined();
  });

  it("toggles random pool mode without closing, excludes synthetic connections, and toggles pool membership", () => {
    renderSwitcher();

    act(() => {
      findTriggerButton()!.click();
    });

    // Enable random mode
    const randomBtn = findButtonByText("🎲 Random")!;
    expect(randomBtn.getAttribute("title")).toBe("Use random connection from pool");
    act(() => {
      randomBtn.click();
    });

    expect(mockUpdateChatMutate).toHaveBeenCalledWith({
      id: "chat-1",
      connectionId: "random",
    });
    // Menu remains open
    expect(findButtonByText("🎲 Random")).toBeDefined();

    // Re-render with chat now in random mode
    mockUseChat.mockReturnValue({
      data: {
        id: "chat-1",
        connectionId: "random",
        personaId: "persona-1",
      },
    });
    act(() => {
      root!.render(
        <div className="rounded-2xl">
          <QuickSwitcherMobile />
        </div>,
      );
    });

    const activeRandomBtn = findButtonByText("🎲 Random")!;
    expect(activeRandomBtn.textContent).toContain("active");
    expect(activeRandomBtn.getAttribute("title")).toBe("Random pool active — click to disable");

    // Synthetic connection is hidden in random mode
    expect(findButtonByText("Local Model")).toBeUndefined();

    // Toggle an in-pool connection off (menu stays open)
    const claudeRow = findButtonByText("Claude Sonnet")!;
    expect(claudeRow.getAttribute("title")).toBe("In random pool — click to remove");
    act(() => {
      claudeRow.click();
    });
    expect(mockUpdateConnectionMutate).toHaveBeenCalledWith({
      id: "conn-1",
      useForRandom: false,
    });
    expect(findButtonByText("Claude Sonnet")).toBeDefined();

    // Toggle an out-of-pool connection on
    const openaiRow = findButtonByText("OpenAI GPT")!;
    expect(openaiRow.getAttribute("title")).toBe("Click to add to random pool");
    act(() => {
      openaiRow.click();
    });
    expect(mockUpdateConnectionMutate).toHaveBeenCalledWith({
      id: "conn-2",
      useForRandom: true,
    });

    // Disable random mode
    act(() => {
      activeRandomBtn.click();
    });
    expect(mockUpdateChatMutate).toHaveBeenLastCalledWith({
      id: "chat-1",
      connectionId: null,
    });
  });

  it("switches to Personas tab, expands groups, selects a persona, and selects None", () => {
    renderSwitcher();

    act(() => {
      findTriggerButton()!.click();
    });

    const personasTabBtn = findButtonByText("Personas")!;
    act(() => {
      personasTabBtn.click();
    });

    expect(mockUsePersonaSummaries).toHaveBeenLastCalledWith(true);
    expect(mockUsePersonaGroups).toHaveBeenLastCalledWith(true);

    // Group row is collapsed by default; ungrouped persona is visible with truncated comment and active check
    expect(findButtonByText("Travelers (1)")).toBeDefined();
    expect(findButtonByText("Travelers (1)")?.textContent).toContain("1 persona");
    expect(findButtonByText("Sable")).toBeUndefined();

    const ashRow = findButtonByText("Ash")!;
    expect(ashRow.textContent).toContain("✓");
    expect(ashRow.textContent).toContain(`${"x".repeat(60)}…`);

    // Expand group to reveal member
    act(() => {
      findButtonByText("Travelers (1)")!.click();
    });
    const sableRow = findButtonByText("Sable");
    expect(sableRow).toBeDefined();
    expect(sableRow!.textContent).toContain("Quiet observer");

    // Select grouped persona -> updates chat and closes menu
    act(() => {
      sableRow!.click();
    });
    expect(mockUpdateChatMutate).toHaveBeenCalledWith({
      id: "chat-1",
      personaId: "persona-2",
    });
    expect(findButtonByText("Personas")).toBeUndefined();

    // Re-open, switch to Personas tab, and select None
    act(() => {
      findTriggerButton()!.click();
    });
    const noneBtn = findButtonByText("None")!;
    act(() => {
      noneBtn.click();
    });
    expect(mockUpdateChatMutate).toHaveBeenLastCalledWith({
      id: "chat-1",
      personaId: null,
    });
    expect(findButtonByText("None")).toBeUndefined();
  });

  it("shows empty states when no connections or personas exist", () => {
    mockUseConnections.mockReturnValue({ data: [] });
    mockUsePersonaSummaries.mockReturnValue({ data: [] });
    mockUsePersonaGroups.mockReturnValue({ data: [] });

    renderSwitcher();
    act(() => {
      findTriggerButton()!.click();
    });
    expect(document.body.textContent).toContain("No connections found.");

    act(() => {
      findButtonByText("Personas")!.click();
    });
    expect(document.body.textContent).toContain("No personas found.");
  });

  it("closes the menu when Escape is pressed", () => {
    renderSwitcher();
    act(() => {
      findTriggerButton()!.click();
    });
    expect(findButtonByText("Connections")).toBeDefined();

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(findButtonByText("Connections")).toBeUndefined();
  });
});
