import type { DiscoveryAction, DiscoveryChatDestination, DiscoveryMode } from "../discovery-types";
import { toast } from "sonner";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { DISCOVERY_APP_EVENT, type DiscoveryAppEventDetail } from "../../../../shared/lib/discovery-navigation";
import { openBugReport } from "../../../../shared/lib/support-report";

function emitDiscoveryEvent(detail: DiscoveryAppEventDetail) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<DiscoveryAppEventDetail>(DISCOVERY_APP_EVENT, { detail }));
}

const DESTINATION_MODES: Partial<Record<DiscoveryChatDestination, readonly DiscoveryMode[]>> = {
  "chat-settings": ["conversation", "roleplay"],
  "chat-settings-prompt-preset": ["conversation", "roleplay"],
  "chat-settings-continuity": ["conversation", "roleplay"],
  "chat-settings-agents": ["conversation", "roleplay"],
  "chat-settings-workflow-profile": ["roleplay"],
  "slash-commands": ["conversation", "roleplay"],
  "prompt-inspector": ["conversation", "roleplay"],
  "message-actions": ["conversation", "roleplay"],
  "roleplay-context": ["roleplay"],
};

function modeLabel(mode: DiscoveryMode) {
  if (mode === "fanfic") return "Fanfic";
  if (mode === "trance") return "Scripts";
  return mode === "roleplay" ? "Roleplay" : "Conversation";
}

function destinationLabel(destination: DiscoveryChatDestination) {
  const labels: Record<DiscoveryChatDestination, string> = {
    "chat-settings": "Chat Settings",
    "chat-settings-prompt-preset": "Prompt Preset",
    "chat-settings-continuity": "Chat Continuity",
    "chat-settings-agents": "Chat Agents",
    "chat-settings-workflow-profile": "Roleplay Workflow Profiles",
    "slash-commands": "Slash Commands",
    "prompt-inspector": "Prompt Inspector",
    "message-actions": "Message Actions",
    "roleplay-context": "Roleplay Context",
  };
  return labels[destination] ?? "Chat destination";
}

export function getDiscoveryActionLabel(action: DiscoveryAction) {
  if (action.label) return action.label;
  switch (action.type) {
    case "open-panel":
      return "Open";
    case "open-settings":
      return "Open Settings";
    case "replay-onboarding":
      return "Replay Tutorial";
    case "open-deki":
      return "Open Deki-senpai";
    case "open-help":
      return "Open Help";
    case "report-bug":
      return "Report Bug";
    case "go-home":
      return "Go Home";
    case "open-mode-setup":
      return `Set up ${modeLabel(action.mode)}`;
    case "open-chat-destination":
      return `Open ${destinationLabel(action.destination)}`;
    case "open-chat-list":
      return "Choose a chat";
    case "show-active-chat":
      return "Show active chat";
  }
}

export type DiscoveryActionOutcome =
  { status: "handled" } | { status: "blocked"; message: string; fallback: DiscoveryAction };

export function resolveDiscoveryAction(action: DiscoveryAction): DiscoveryActionOutcome {
  if (action.type === "show-active-chat") {
    const { activeChatId, activeChat } = useChatStore.getState();
    if (!activeChatId || !activeChat) {
      return {
        status: "blocked",
        message: "Open a chat first to jump back to it.",
        fallback: { type: "open-chat-list", label: "Choose a chat" },
      };
    }
    return { status: "handled" };
  }

  if (action.type !== "open-chat-destination") return { status: "handled" };

  const { activeChatId, activeChat } = useChatStore.getState();
  if (!activeChatId || !activeChat) {
    return {
      status: "blocked",
      message: `${destinationLabel(action.destination)} needs an active chat.`,
      fallback: { type: "open-chat-list", label: "Choose a chat" },
    };
  }

  const requiredModes = DESTINATION_MODES[action.destination];
  if (requiredModes && !requiredModes.includes(activeChat.mode as DiscoveryMode)) {
    if (requiredModes.length > 1) {
      return {
        status: "blocked",
        message: `${destinationLabel(action.destination)} needs an active ${requiredModes.map(modeLabel).join(" or ")} chat.`,
        fallback: { type: "open-chat-list", label: "Choose a chat" },
      };
    }
    const requiredMode = requiredModes[0];
    return {
      status: "blocked",
      message: `${destinationLabel(action.destination)} needs an active ${modeLabel(requiredMode)} chat.`,
      fallback: { type: "open-mode-setup", mode: requiredMode, label: `Set up ${modeLabel(requiredMode)}` },
    };
  }

  return { status: "handled" };
}

export function runDiscoveryAction(action: DiscoveryAction): DiscoveryActionOutcome {
  const outcome = resolveDiscoveryAction(action);
  if (outcome.status === "blocked") return outcome;
  const ui = useUIStore.getState();

  switch (action.type) {
    case "open-panel":
      ui.openRightPanel(action.panel);
      break;
    case "open-settings":
      ui.openRightPanel("settings");
      ui.setSettingsTab(action.tab);
      ui.setPendingSettingsDestination(action.destination ?? null);
      break;
    case "replay-onboarding":
      ui.setOnboardingTourOpen(true);
      break;
    case "open-deki":
      emitDiscoveryEvent({ type: "open-deki" });
      break;
    case "open-help":
      ui.openRightPanel("help");
      break;
    case "report-bug":
      void openBugReport({
        source: "discover",
        reportText: "Bug report started from Discover. Add what happened below.",
      }).catch(() => toast.error("Couldn't open the bug report. Allow pop-ups and try again."));
      break;
    case "go-home":
      useChatStore.getState().setActiveChatId(null);
      ui.closeAllDetails();
      ui.closeRightPanel();
      emitDiscoveryEvent({ type: "go-home" });
      break;
    case "open-mode-setup":
      emitDiscoveryEvent({ type: "open-mode-setup", mode: action.mode });
      break;
    case "open-chat-list":
      emitDiscoveryEvent({ type: "open-chat-list" });
      break;
    case "show-active-chat":
      emitDiscoveryEvent({ type: "show-active-chat" });
      break;
    case "open-chat-destination":
      emitDiscoveryEvent({ type: "open-chat-destination", destination: action.destination });
      break;
  }

  return outcome;
}
