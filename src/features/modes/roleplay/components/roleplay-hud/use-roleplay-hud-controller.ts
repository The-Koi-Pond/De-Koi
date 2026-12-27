import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { Message } from "../../../../../engine/contracts/types/chat";
import type {
  CharacterStat,
  CustomTrackerField,
  InventoryItem,
  PresentCharacter,
  QuestProgress,
  TrackerState,
} from "../../../../../engine/contracts/types/tracker-state";
import { agentApi } from "../../../../../shared/api/agent-api";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { useAgentStore } from "../../../../../shared/stores/agent.store";
import { useUIStore, type HudPosition } from "../../../../../shared/stores/ui.store";
import { useAgentConfigs, type AgentConfigRow } from "../../../../catalog/agents/index";
import { useChat } from "../../../../catalog/chats/index";
import {
  TRACKER_SECTION_AGENT_TYPES,
  discardPendingTrackerStatePatch,
  mergeCharacterStatListUpdate,
  mergeCustomTrackerFieldListUpdate,
  mergeInventoryItemListUpdate,
  mergePresentCharacterListUpdate,
  mergeQuestProgressListUpdate,
  useTrackerStateController,
  useTrackerStateStore,
} from "../../../../runtime/world-state/index";
import { roleplayTrackerApi } from "../../api/roleplay-tracker-api";
import { useRestoreAgentFailures } from "../../hooks/use-restore-agent-failures";

const DESKTOP_HUD_MEDIA_QUERY = "(min-width: 768px)";
const EMPTY_AGENT_CONFIGS: AgentConfigRow[] = [];
const EMPTY_CHAT_METADATA: Record<string, unknown> = {};

export interface RoleplayHUDProps {
  chatId: string;
  characterCount: number;
  layout?: HudPosition;
  isStreaming: boolean;
  onRetriggerTrackers?: () => void;
  onRerunSingleTracker?: (agentType: string) => void;
  onRetryFailedAgents?: () => void;
  onRetryAgent?: (agentType: string) => void;
  manualTrackers?: boolean;
  mobileCompact?: boolean;
  enabledAgentTypes?: Set<string>;
  injectionSourceMessages?: Message[];
}

function getInitialDesktopMatch(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(DESKTOP_HUD_MEDIA_QUERY).matches;
}

function useDesktopHudLayout(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(getInitialDesktopMatch);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }

    const mediaQueryList = window.matchMedia(DESKTOP_HUD_MEDIA_QUERY);
    setIsDesktop(mediaQueryList.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      setIsDesktop(event.matches);
    };
    mediaQueryList.addEventListener("change", handleChange);

    return () => {
      mediaQueryList.removeEventListener("change", handleChange);
    };
  }, []);

  return isDesktop;
}

function parseChatMetadata(rawMetadata: unknown): Record<string, unknown> {
  if (typeof rawMetadata === "string") {
    try {
      const parsed: unknown = JSON.parse(rawMetadata);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return EMPTY_CHAT_METADATA;
    } catch {
      return EMPTY_CHAT_METADATA;
    }
  }

  if (rawMetadata && typeof rawMetadata === "object" && !Array.isArray(rawMetadata)) {
    return rawMetadata as Record<string, unknown>;
  }

  return EMPTY_CHAT_METADATA;
}

export function useRoleplayHUDController({
  chatId,
  isStreaming,
  enabledAgentTypes: enabledAgentTypesProp,
}: Pick<RoleplayHUDProps, "chatId" | "isStreaming" | "enabledAgentTypes">) {
  const [agentsOpen, setAgentsOpen] = useState(false);
  const isDesktopHudLayout = useDesktopHudLayout();

  const { data: agentConfigsData } = useAgentConfigs();
  const agentConfigs = agentConfigsData ?? EMPTY_AGENT_CONFIGS;

  const globalEnabledAgentTypes = useMemo(() => {
    const types = new Set<string>();
    for (const config of agentConfigs) {
      if (typeof config.type === "string" && config.type.trim().length > 0) {
        types.add(config.type);
      }
    }
    return types;
  }, [agentConfigs]);

  const enabledAgentTypes = enabledAgentTypesProp ?? globalEnabledAgentTypes;

  const trackerStateEnabled = useMemo(
    () => Object.values(TRACKER_SECTION_AGENT_TYPES).some((agentType) => enabledAgentTypes.has(agentType)),
    [enabledAgentTypes],
  );

  const {
    gameState,
    playerStats,
    personaStats,
    presentCharacters,
    inventory,
    quests,
    customTrackerFields,
    gameStateRefreshing,
    getSnapshot,
    patchField,
    patchPlayerStats,
  } = useTrackerStateController(chatId, "roleplay-hud", trackerStateEnabled);

  const { data: chat } = useChat(chatId);
  const chatMetadata = useMemo(() => parseChatMetadata(chat?.metadata), [chat?.metadata]);
  const showInjectionsTab = chatMetadata.showInjectionsPanel === true;
  useRestoreAgentFailures(chatId, chatMetadata.enableAgents === true);

  const thoughtBubbles = useAgentStore((state) => state.thoughtBubbles);
  const isAgentProcessing = useAgentStore((state) => state.isProcessing);
  const failedAgentTypes = useAgentStore((state) => state.failedAgentTypes);
  const failedAgentFailures = useAgentStore((state) => state.failedAgentFailures);
  const dismissThoughtBubble = useAgentStore((state) => state.dismissThoughtBubble);
  const clearThoughtBubbles = useAgentStore((state) => state.clearThoughtBubbles);
  const resetAgentStore = useAgentStore((state) => state.reset);

  const trackerPanelEnabled = useUIStore((state) => state.trackerPanelEnabled);
  const trackerPanelOpen = useUIStore((state) => state.trackerPanelOpen);
  const trackerPanelHideHudWidgets = useUIStore((state) => state.trackerPanelHideHudWidgets);
  const trackerTemperatureUnit = useUIStore((state) => state.trackerTemperatureUnit);
  const toggleTrackerPanel = useUIStore((state) => state.toggleTrackerPanel);

  const setTrackerState = useTrackerStateStore((state) => state.setTrackerState);

  const isTrackerBusy = isAgentProcessing || isStreaming || gameStateRefreshing;
  const showHudTrackerWidgets = !gameStateRefreshing && !(trackerPanelEnabled && trackerPanelHideHudWidgets);
  const showMobileTrackerWidgets = showHudTrackerWidgets && !isDesktopHudLayout;
  const showDesktopTrackerWidgets = showHudTrackerWidgets && isDesktopHudLayout;

  const showWorldTracker = enabledAgentTypes.has(TRACKER_SECTION_AGENT_TYPES.world);
  const showPersonaTracker = enabledAgentTypes.has(TRACKER_SECTION_AGENT_TYPES.persona);
  const showCharactersTracker = enabledAgentTypes.has(TRACKER_SECTION_AGENT_TYPES.characters);
  const showQuestsTracker = enabledAgentTypes.has(TRACKER_SECTION_AGENT_TYPES.quests);
  const showCustomTracker = enabledAgentTypes.has(TRACKER_SECTION_AGENT_TYPES.custom);
  const hasPlayerTrackerSections =
    showPersonaTracker || showCharactersTracker || showQuestsTracker || showCustomTracker;
  const showInventoryTracker = hasPlayerTrackerSections;

  const clearTrackerState = useCallback(() => {
    const cleared = {
      date: null,
      time: null,
      location: null,
      weather: null,
      temperature: null,
      presentCharacters: [] as PresentCharacter[],
      recentEvents: [] as string[],
      personaStats: [] as CharacterStat[],
      playerStats: {
        stats: [] as CharacterStat[],
        attributes: null,
        skills: {},
        inventory: [] as InventoryItem[],
        activeQuests: [] as QuestProgress[],
        status: "",
      },
    };

    const current = useTrackerStateStore.getState().current;
    const baseState: TrackerState =
      current?.chatId === chatId
        ? current
        : {
            id: "",
            chatId,
            messageId: "",
            swipeIndex: 0,
            date: null,
            time: null,
            location: null,
            weather: null,
            temperature: null,
            presentCharacters: [],
            recentEvents: [],
            playerStats: null,
            personaStats: null,
            createdAt: "",
          };

    setTrackerState({
      ...baseState,
      ...cleared,
    });

    void discardPendingTrackerStatePatch(chatId)
      .then(() => roleplayTrackerApi.clearManualState(chatId, cleared))
      .catch((error: unknown) => {
        console.error("Failed to clear manual roleplay tracker state:", error);
        toast.error(toUserMessage(error, "roleplayStateClear"));
      });

    void agentApi.clearRunsForChat(chatId).catch((error: unknown) => {
      console.error("Failed to clear agent runs for chat:", error);
      toast.error(toUserMessage(error, "roleplayStateClear"));
    });

    resetAgentStore();
  }, [chatId, resetAgentStore, setTrackerState]);

  const handleSaveLocation = useCallback((value: string) => patchField("location", value), [patchField]);
  const handleSaveDate = useCallback((value: string) => patchField("date", value), [patchField]);
  const handleSaveTime = useCallback((value: string) => patchField("time", value), [patchField]);
  const handleSaveWeather = useCallback((value: string) => patchField("weather", value), [patchField]);
  const handleSaveTemperature = useCallback((value: string) => patchField("temperature", value), [patchField]);

  const handleUpdatePersonaStatus = useCallback(
    (status: string) => patchPlayerStats("status", status),
    [patchPlayerStats],
  );

  const handleUpdatePersonaStats = useCallback(
    (next: CharacterStat[]) => {
      const merged = mergeCharacterStatListUpdate(personaStats, getSnapshot().personaStats, next);
      patchField("personaStats", merged);
    },
    [getSnapshot, patchField, personaStats],
  );

  const handleUpdatePresentCharacters = useCallback(
    (next: PresentCharacter[]) => {
      const merged = mergePresentCharacterListUpdate(presentCharacters, getSnapshot().presentCharacters, next);
      patchField("presentCharacters", merged);
    },
    [getSnapshot, patchField, presentCharacters],
  );

  const handleUpdateInventory = useCallback(
    (next: InventoryItem[]) => {
      const merged = mergeInventoryItemListUpdate(inventory, getSnapshot().inventory, next);
      patchPlayerStats("inventory", merged);
    },
    [getSnapshot, inventory, patchPlayerStats],
  );

  const handleUpdateQuests = useCallback(
    (next: QuestProgress[]) => {
      const merged = mergeQuestProgressListUpdate(quests, getSnapshot().quests, next);
      patchPlayerStats("activeQuests", merged);
    },
    [getSnapshot, patchPlayerStats, quests],
  );

  const handleUpdateCustomTrackerFields = useCallback(
    (next: CustomTrackerField[]) => {
      const merged = mergeCustomTrackerFieldListUpdate(customTrackerFields, getSnapshot().customTrackerFields, next);
      patchPlayerStats("customTrackerFields", merged);
    },
    [customTrackerFields, getSnapshot, patchPlayerStats],
  );

  return {
    agentsOpen,
    setAgentsOpen,
    agentConfigs,
    enabledAgentTypes,
    showInjectionsTab,
    thoughtBubbles,
    isAgentProcessing,
    failedAgentTypes,
    failedAgentFailures,
    dismissThoughtBubble,
    clearThoughtBubbles,
    trackerPanelEnabled,
    trackerPanelOpen,
    trackerTemperatureUnit,
    toggleTrackerPanel,
    isTrackerBusy,
    showMobileTrackerWidgets,
    showDesktopTrackerWidgets,
    showWorldTracker,
    showPersonaTracker,
    showCharactersTracker,
    showInventoryTracker,
    showQuestsTracker,
    showCustomTracker,
    hasPlayerTrackerSections,
    worldFields: {
      location: gameState?.location ?? "",
      date: gameState?.date ?? "",
      time: gameState?.time ?? "",
      weather: gameState?.weather ?? "",
      temperature: gameState?.temperature ?? "",
    },
    personaStatus: playerStats?.status ?? "",
    personaStats,
    presentCharacters,
    inventory,
    quests,
    customTrackerFields,
    clearTrackerState,
    handleSaveLocation,
    handleSaveDate,
    handleSaveTime,
    handleSaveWeather,
    handleSaveTemperature,
    handleUpdatePersonaStatus,
    handleUpdatePersonaStats,
    handleUpdatePresentCharacters,
    handleUpdateInventory,
    handleUpdateQuests,
    handleUpdateCustomTrackerFields,
  };
}
