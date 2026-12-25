// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { DISCOVERY_APP_EVENT } from "../../../../shared/lib/discovery-navigation";
import { getDiscoveryActionLabel, resolveDiscoveryAction, runDiscoveryAction } from "./discovery-actions";

const mocks = vi.hoisted(() => ({
  openBugReport: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("../../../../shared/lib/support-report", () => ({
  openBugReport: mocks.openBugReport,
}));

vi.mock("sonner", () => ({
  toast: { error: mocks.toastError },
}));

describe("settings discovery actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useChatStore.getState().reset();
    useUIStore.setState({ rightPanelOpen: false, settingsTab: "general", pendingSettingsDestination: null });
  });

  it("opens Settings at a stable destination", () => {
    runDiscoveryAction({ type: "open-settings", tab: "appearance", destination: "notification-sounds" });

    expect(useUIStore.getState()).toMatchObject({
      rightPanelOpen: true,
      rightPanel: "settings",
      settingsTab: "appearance",
      pendingSettingsDestination: "notification-sounds",
    });
  });

  it("opens Help as a right sidebar panel", () => {
    runDiscoveryAction({ type: "open-help" });

    expect(useUIStore.getState()).toMatchObject({ rightPanelOpen: true, rightPanel: "help" });
  });

  it("routes an available contextual destination without replacing the active chat", () => {
    useChatStore.setState({
      activeChatId: "roleplay-chat",
      activeChat: { id: "roleplay-chat", mode: "roleplay" } as never,
    });
    const listener = vi.fn();
    window.addEventListener(DISCOVERY_APP_EVENT, listener);

    expect(runDiscoveryAction({ type: "open-chat-destination", destination: "roleplay-context" })).toEqual({
      status: "handled",
    });

    expect(useChatStore.getState().activeChatId).toBe("roleplay-chat");
    expect(listener).toHaveBeenCalledOnce();
    expect((listener.mock.calls[0]?.[0] as CustomEvent).detail).toEqual({
      type: "open-chat-destination",
      destination: "roleplay-context",
    });
    window.removeEventListener(DISCOVERY_APP_EVENT, listener);
  });

  it("explains a missing mode and offers setup without navigating home", () => {
    useChatStore.setState({
      activeChatId: "conversation-chat",
      activeChat: { id: "conversation-chat", mode: "conversation" } as never,
    });

    expect(resolveDiscoveryAction({ type: "open-chat-destination", destination: "roleplay-context" })).toEqual({
      status: "blocked",
      message: "Roleplay Context needs an active Roleplay chat.",
      fallback: { type: "open-mode-setup", mode: "roleplay", label: "Set up Roleplay" },
    });
    expect(useChatStore.getState().activeChatId).toBe("conversation-chat");
  });

  it("offers the chat list when a chat-owned destination has no active chat", () => {
    expect(resolveDiscoveryAction({ type: "open-chat-destination", destination: "chat-settings" })).toEqual({
      status: "blocked",
      message: "Chat Settings needs an active chat.",
      fallback: { type: "open-chat-list", label: "Choose a chat" },
    });
  });

  it("does not choose an arbitrary setup mode when a destination supports multiple modes", () => {
    useChatStore.setState({
      activeChatId: "fanfic-chat",
      activeChat: { id: "fanfic-chat", mode: "fanfic" } as never,
    });

    expect(resolveDiscoveryAction({ type: "open-chat-destination", destination: "slash-commands" })).toEqual({
      status: "blocked",
      message: "Slash Commands needs an active Conversation or Roleplay chat.",
      fallback: { type: "open-chat-list", label: "Choose a chat" },
    });
  });

  it("routes workflow profiles only for an active Roleplay chat", () => {
    useChatStore.setState({
      activeChatId: "conversation-chat",
      activeChat: { id: "conversation-chat", mode: "conversation" } as never,
    });
    expect(
      resolveDiscoveryAction({ type: "open-chat-destination", destination: "chat-settings-workflow-profile" as never }),
    ).toEqual({
      status: "blocked",
      message: "Roleplay Workflow Profiles needs an active Roleplay chat.",
      fallback: { type: "open-mode-setup", mode: "roleplay", label: "Set up Roleplay" },
    });

    useChatStore.setState({
      activeChatId: "roleplay-chat",
      activeChat: { id: "roleplay-chat", mode: "roleplay" } as never,
    });
    expect(
      resolveDiscoveryAction({ type: "open-chat-destination", destination: "chat-settings-workflow-profile" as never }),
    ).toEqual({ status: "handled" });
  });

  it("keeps malformed runtime destinations readable instead of rendering undefined", () => {
    expect(
      getDiscoveryActionLabel({
        type: "open-chat-destination",
        destination: "future-destination" as never,
      }),
    ).toBe("Open Chat destination");
  });

  it("identifies Discover reports and explains popup recovery when the form cannot open", async () => {
    mocks.openBugReport.mockRejectedValueOnce(new Error("popup blocked"));

    expect(runDiscoveryAction({ type: "report-bug" })).toEqual({ status: "handled" });
    await Promise.resolve();

    expect(mocks.openBugReport).toHaveBeenCalledWith({
      source: "discover",
      reportText: "Bug report started from Discover. Add what happened below.",
    });
    expect(mocks.toastError).toHaveBeenCalledWith("Couldn't open the bug report. Allow pop-ups and try again.");
  });

  it("blocks chat-surface destinations in Fanfic and Trance modes and blocks show-active-chat on Home", () => {
    expect(resolveDiscoveryAction({ type: "show-active-chat" })).toEqual({
      status: "blocked",
      message: "Open a chat first to jump back to it.",
      fallback: { type: "open-chat-list", label: "Choose a chat" },
    });

    useChatStore.setState({
      activeChatId: "fanfic-chat",
      activeChat: { id: "fanfic-chat", mode: "fanfic" } as never,
    });
    for (const destination of [
      "chat-settings",
      "chat-settings-prompt-preset",
      "chat-settings-continuity",
      "chat-settings-agents",
      "prompt-inspector",
      "message-actions",
    ] as const) {
      expect(resolveDiscoveryAction({ type: "open-chat-destination", destination })).toMatchObject({
        status: "blocked",
        fallback: { type: "open-chat-list", label: "Choose a chat" },
      });
    }
  });
});
