import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerState } from "../../../../../engine/contracts/types/tracker-state";
import { useAgentStore } from "../../../../../shared/stores/agent.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { useTrackerStateStore } from "../../../../runtime/world-state/index";

const mocks = vi.hoisted(() => ({
  toastError: vi.fn(),
  clearManualState: vi.fn(),
  clearRunsForChat: vi.fn(),
  discardPendingTrackerStatePatch: vi.fn(),
  useAgentConfigs: vi.fn(),
  useChat: vi.fn(),
  useRestoreAgentFailures: vi.fn(),
  useTrackerStateController: vi.fn(),
  latestActionsGroupProps: null as Record<string, unknown> | null,
}));

vi.mock("sonner", () => ({
  toast: {
    error: mocks.toastError,
  },
}));

vi.mock("../../api/roleplay-tracker-api", () => ({
  roleplayTrackerApi: {
    clearManualState: mocks.clearManualState,
  },
}));

vi.mock("../../../../../shared/api/agent-api", () => ({
  agentApi: {
    clearRunsForChat: mocks.clearRunsForChat,
  },
}));

vi.mock("../../../../catalog/agents/index", () => ({
  useAgentConfigs: mocks.useAgentConfigs,
}));

vi.mock("../../../../catalog/chats/index", () => ({
  useChat: mocks.useChat,
}));

vi.mock("../../hooks/use-restore-agent-failures", () => ({
  useRestoreAgentFailures: mocks.useRestoreAgentFailures,
}));

vi.mock("../../../../runtime/world-state/index", async () => {
  const actual = await vi.importActual<typeof import("../../../../runtime/world-state/index")>(
    "../../../../runtime/world-state/index",
  );
  return {
    ...actual,
    discardPendingTrackerStatePatch: mocks.discardPendingTrackerStatePatch,
    useTrackerStateController: mocks.useTrackerStateController,
  };
});

vi.mock("../RoleplayHUDActionsGroup", () => ({
  ActionsGroup: (props: Record<string, unknown>) => {
    mocks.latestActionsGroupProps = props;
    return <div data-testid="actions-group" />;
  },
}));

vi.mock("../RoleplayHUDPlayerWidget", () => ({
  CombinedPlayerWidget: (props: Record<string, unknown>) => (
    <div
      data-testid="combined-player-widget"
      data-show-persona={String(props.showPersona)}
      data-show-characters={String(props.showCharacters)}
      data-show-inventory={String(props.showInventory)}
      data-show-quests={String(props.showQuests)}
      data-show-custom={String(props.showCustomTracker)}
    />
  ),
}));

vi.mock("../hud-world/index", () => ({
  CombinedWorldWidget: () => <div data-testid="combined-world-widget" />,
}));

vi.mock("../RoleplayHUDTrackerWidgets", () => ({
  PersonaStatsWidget: () => <div data-testid="persona-stats-widget" />,
  CharactersWidget: () => <div data-testid="characters-widget" />,
  InventoryWidget: () => <div data-testid="inventory-widget" />,
  QuestsWidget: () => <div data-testid="quests-widget" />,
  CustomTrackerWidget: () => <div data-testid="custom-tracker-widget" />,
}));

import { RoleplayHUD } from "./index";

type MatchMediaController = {
  setMatches: (next: boolean) => void;
};

function installMatchMedia(initialMatches: boolean): MatchMediaController {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const mediaQueryList = {
    get matches() {
      return matches;
    },
    media: "(min-width: 768px)",
    onchange: null,
    addEventListener: vi.fn((event: string, listener: EventListenerOrEventListenerObject) => {
      if (event === "change" && typeof listener === "function") {
        listeners.add(listener as (event: MediaQueryListEvent) => void);
      }
    }),
    removeEventListener: vi.fn((event: string, listener: EventListenerOrEventListenerObject) => {
      if (event === "change" && typeof listener === "function") {
        listeners.delete(listener as (event: MediaQueryListEvent) => void);
      }
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  } as unknown as MediaQueryList;

  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn(() => mediaQueryList),
  });

  return {
    setMatches(next: boolean) {
      matches = next;
      const event = { matches: next, media: "(min-width: 768px)" } as MediaQueryListEvent;
      for (const listener of listeners) {
        listener(event);
      }
    },
  };
}

function makeControllerResult(overrides: Record<string, unknown> = {}) {
  const snapshot = {
    gameState: null,
    playerStats: null,
    personaStats: [],
    presentCharacters: [],
    inventory: [],
    quests: [],
    customTrackerFields: [],
  };
  return {
    ...snapshot,
    loadingTrackerState: false,
    gameStateRefreshing: false,
    isLoadingTrackerState: false,
    getSnapshot: vi.fn(() => snapshot),
    patchField: vi.fn(),
    patchPlayerStats: vi.fn(),
    flushPatch: vi.fn(),
    ...overrides,
  };
}

describe("RoleplayHUD", () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);

    vi.clearAllMocks();
    mocks.latestActionsGroupProps = null;
    mocks.discardPendingTrackerStatePatch.mockResolvedValue(undefined);
    mocks.clearManualState.mockResolvedValue({});
    mocks.clearRunsForChat.mockResolvedValue(undefined);
    mocks.useAgentConfigs.mockReturnValue({
      data: [
        { id: "1", type: "world-state" },
        { id: "2", type: "persona-stats" },
        { id: "3", type: "character-tracker" },
        { id: "4", type: "quest" },
        { id: "5", type: "custom-tracker" },
      ],
    });
    mocks.useChat.mockReturnValue({
      data: {
        id: "chat-1",
        metadata: JSON.stringify({ enableAgents: true, showInjectionsPanel: true }),
      },
    });
    mocks.useTrackerStateController.mockReturnValue(makeControllerResult());

    useAgentStore.getState().reset();
    useTrackerStateStore.getState().reset();
    useUIStore.setState({
      trackerPanelEnabled: true,
      trackerPanelOpen: false,
      trackerPanelHideHudWidgets: false,
      trackerTemperatureUnit: "celsius",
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
  });

  it("mounts only the mobile widget strip below 768px and switches to desktop strip on breakpoint change", () => {
    const mm = installMatchMedia(false);

    act(() => {
      root = createRoot(container!);
      root.render(<RoleplayHUD chatId="chat-1" characterCount={2} isStreaming={false} />);
    });

    expect(container!.querySelector('[data-testid="combined-world-widget"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="combined-player-widget"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="persona-stats-widget"]')).toBeNull();
    expect(container!.querySelector('[data-testid="characters-widget"]')).toBeNull();

    act(() => {
      mm.setMatches(true);
    });

    expect(container!.querySelector('[data-testid="combined-player-widget"]')).toBeNull();
    expect(container!.querySelector('[data-testid="combined-world-widget"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="persona-stats-widget"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="characters-widget"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="inventory-widget"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="quests-widget"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="custom-tracker-widget"]')).not.toBeNull();
  });

  it("hides HUD tracker widgets when tracker panel hides HUD widgets and gates the toggle button", () => {
    installMatchMedia(true);
    useUIStore.setState({
      trackerPanelEnabled: true,
      trackerPanelOpen: false,
      trackerPanelHideHudWidgets: true,
    });

    act(() => {
      root = createRoot(container!);
      root.render(<RoleplayHUD chatId="chat-1" characterCount={1} isStreaming={false} />);
    });

    expect(container!.querySelector('[data-tracker-panel-toggle="roleplay-hud"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="combined-world-widget"]')).toBeNull();
    expect(container!.querySelector('[data-testid="persona-stats-widget"]')).toBeNull();

    act(() => {
      useUIStore.setState({ trackerPanelOpen: true });
    });

    expect(container!.querySelector('[data-tracker-panel-toggle="roleplay-hud"]')).toBeNull();
  });

  it("gates tracker sections according to enabledAgentTypes", () => {
    installMatchMedia(true);

    act(() => {
      root = createRoot(container!);
      root.render(
        <RoleplayHUD
          chatId="chat-1"
          characterCount={1}
          isStreaming={false}
          enabledAgentTypes={new Set(["world-state", "quest"])}
        />,
      );
    });

    expect(container!.querySelector('[data-testid="combined-world-widget"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="quests-widget"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="inventory-widget"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="persona-stats-widget"]')).toBeNull();
    expect(container!.querySelector('[data-testid="characters-widget"]')).toBeNull();
    expect(container!.querySelector('[data-testid="custom-tracker-widget"]')).toBeNull();

    act(() => {
      root!.render(
        <RoleplayHUD
          chatId="chat-1"
          characterCount={1}
          isStreaming={false}
          enabledAgentTypes={new Set(["world-state"])}
        />,
      );
    });

    expect(container!.querySelector('[data-testid="combined-world-widget"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="inventory-widget"]')).toBeNull();
    expect(container!.querySelector('[data-testid="quests-widget"]')).toBeNull();
  });

  it("renders manual tracker trigger button and disables it while streaming", () => {
    installMatchMedia(true);
    const onRetriggerTrackers = vi.fn();

    act(() => {
      root = createRoot(container!);
      root.render(
        <RoleplayHUD
          chatId="chat-1"
          characterCount={1}
          isStreaming={false}
          manualTrackers
          onRetriggerTrackers={onRetriggerTrackers}
        />,
      );
    });

    const runButton = container!.querySelector('button[title="Run Trackers"]') as HTMLButtonElement | null;
    expect(runButton).not.toBeNull();
    expect(runButton!.type).toBe("button");
    expect(runButton!.disabled).toBe(false);

    act(() => {
      runButton!.click();
    });
    expect(onRetriggerTrackers).toHaveBeenCalledTimes(1);

    act(() => {
      root!.render(
        <RoleplayHUD
          chatId="chat-1"
          characterCount={1}
          isStreaming
          manualTrackers
          onRetriggerTrackers={onRetriggerTrackers}
        />,
      );
    });

    const busyButton = container!.querySelector('button[title="Trackers running…"]') as HTMLButtonElement | null;
    expect(busyButton).not.toBeNull();
    expect(busyButton!.disabled).toBe(true);
    expect(busyButton!.querySelector("svg")?.getAttribute("class")).toContain("animate-spin");
  });

  it("clears tracker state optimistically, discards pending patches, clears remote state/runs, and resets agent store", async () => {
    installMatchMedia(true);
    const existingState: TrackerState = {
      id: "state-1",
      chatId: "chat-1",
      messageId: "msg-1",
      swipeIndex: 0,
      date: "2026-04-15",
      time: "12:00",
      location: "Tavern",
      weather: "Rain",
      temperature: "15°C",
      presentCharacters: [],
      recentEvents: ["Met the merchant"],
      playerStats: {
        stats: [],
        attributes: null,
        skills: { stealth: 2 },
        inventory: [],
        activeQuests: [],
        status: "Alert",
      },
      personaStats: [],
      createdAt: "2026-04-15T12:00:00Z",
    };
    useTrackerStateStore.getState().setTrackerState(existingState);
    useAgentStore.getState().addThoughtBubble("agent-1", "Narrator", "Watching closely");

    act(() => {
      root = createRoot(container!);
      root.render(<RoleplayHUD chatId="chat-1" characterCount={1} isStreaming={false} />);
    });

    const clearTrackerState = mocks.latestActionsGroupProps?.clearTrackerState as (() => void) | undefined;
    expect(clearTrackerState).toBeTypeOf("function");

    await act(async () => {
      clearTrackerState?.();
      await Promise.resolve();
    });

    const nextState = useTrackerStateStore.getState().current;
    expect(nextState?.chatId).toBe("chat-1");
    expect(nextState?.id).toBe("state-1");
    expect(nextState?.location).toBeNull();
    expect(nextState?.date).toBeNull();
    expect(nextState?.time).toBeNull();
    expect(nextState?.weather).toBeNull();
    expect(nextState?.temperature).toBeNull();
    expect(nextState?.presentCharacters).toEqual([]);
    expect(nextState?.recentEvents).toEqual([]);
    expect(nextState?.personaStats).toEqual([]);
    expect(nextState?.playerStats).toEqual({
      stats: [],
      attributes: null,
      skills: {},
      inventory: [],
      activeQuests: [],
      status: "",
    });

    expect(mocks.discardPendingTrackerStatePatch).toHaveBeenCalledWith("chat-1");
    expect(mocks.clearManualState).toHaveBeenCalledWith(
      "chat-1",
      expect.objectContaining({
        date: null,
        time: null,
        location: null,
        weather: null,
        temperature: null,
      }),
    );
    expect(mocks.clearRunsForChat).toHaveBeenCalledWith("chat-1");
    expect(useAgentStore.getState().thoughtBubbles).toEqual([]);
  });

  it("reports toast errors if clearing manual state or agent runs rejects", async () => {
    installMatchMedia(true);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.clearManualState.mockRejectedValueOnce(new Error("boom-state"));
    mocks.clearRunsForChat.mockRejectedValueOnce(new Error("boom-runs"));

    act(() => {
      root = createRoot(container!);
      root.render(<RoleplayHUD chatId="chat-1" characterCount={1} isStreaming={false} />);
    });

    const clearTrackerState = mocks.latestActionsGroupProps?.clearTrackerState as (() => void) | undefined;
    await act(async () => {
      clearTrackerState?.();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.toastError).toHaveBeenCalledTimes(2);
    expect(errorSpy).toHaveBeenCalledTimes(2);
    errorSpy.mockRestore();
  });
});
