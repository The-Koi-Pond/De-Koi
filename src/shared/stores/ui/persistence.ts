import { createJSONStorage, type PersistStorage } from "zustand/middleware";
import { normalizeImageStyleProfileSettings } from "../../../engine/generation/image-style-profile-settings";
import type { SetupJourneyIntent, SetupJourneyRecovery, SetupJourneyRecoveryStage } from "../../../engine/onboarding";
import { decodeLocalAssetPath, userBackgroundUrl } from "../../api/managed-asset-paths";
import { normalizeQuoteFormat } from "../../lib/dialogue-quotes";
import { normalizeCustomNotificationSound, normalizeNotificationSoundId } from "../../lib/notification-sound";
import { normalizeCustomTextBlipSound } from "../../lib/text-blip-sound";
import {
  normalizeConversationMessageStyle,
  normalizeSummaryPopoverSettings,
  normalizeTextBlipMode,
  normalizeTrackerPanelCollapsedSections,
  normalizeTrackerPanelSectionOrder,
  normalizeTrackerPanelSizeProfile,
  normalizeTrackerTemperatureUnit,
  normalizeTrackerThoughtBubbleDisplay,
  normalizeUserQuickReplyActions,
  RIGHT_PANEL_WIDTH_MAX,
  RIGHT_PANEL_WIDTH_MIN,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  TRANCE_AMBIENCES,
  TRANCE_BACKDROPS,
  TRANCE_BUTTON_WORDS,
  TRANCE_PACES,
  TRANCE_VIEW_MODES,
  TRANCE_VOICE_MODES,
  type ImagePromptFormat,
  type TranceAmbience,
  type TranceBackdrop,
  type TranceButtonWords,
  type TrancePace,
  type TranceViewMode,
  type TranceVoiceMode,
  type UIState,
} from "./model";
import { trackPendingUiStorageFlush } from "./pending-ui-storage-writes";

export const UI_STORE_NAME = "marinara-engine-ui-tauri";
export const UI_STORE_VERSION = 14;

const UI_STORAGE_DEBOUNCE_MS = 1_000;
const LEGACY_SIDEBAR_WIDTH_DEFAULT = 280;
const LEGACY_GAME_ASSET_PREFIX = "marinara-game-asset:";
const LEGACY_USER_BG_PREFIX = "__user_bg__/";

const SETUP_JOURNEY_RECOVERY_STAGES: readonly SetupJourneyRecoveryStage[] = [
  "created",
  "reconciled",
  "preset-applied",
  "greeting-initialized",
  "finalizing",
];

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readEnumOrDefault<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function partializeSetupJourneyState(state: {
  intent: SetupJourneyIntent | null;
  recovery: SetupJourneyRecovery | null;
}): {
  intent: SetupJourneyIntent | null;
  recovery: SetupJourneyRecovery | null;
} {
  const intent: SetupJourneyIntent | null = state.intent
    ? {
        journeyId: state.intent.journeyId,
        mode: state.intent.mode,
        originCharacterId: state.intent.originCharacterId,
        selectedConnectionId: state.intent.selectedConnectionId,
        dismissed: state.intent.dismissed,
        completed: state.intent.completed,
      }
    : null;

  const recovery: SetupJourneyRecovery | null =
    state.recovery && SETUP_JOURNEY_RECOVERY_STAGES.includes(state.recovery.stage)
      ? {
          createdChatId: state.recovery.createdChatId,
          journeyId: state.recovery.journeyId,
          stage: state.recovery.stage,
        }
      : null;

  return { intent, recovery };
}

export function createDebouncedUiStorage<S = unknown>(): PersistStorage<S> | undefined {
  let pendingKey: string | null = null;
  let pendingValue: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pendingKey !== null && pendingValue !== null) {
      const key = pendingKey;
      const value = pendingValue;
      pendingKey = null;
      pendingValue = null;
      localStorage.setItem(key, value);
    }
  };

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    pendingKey = null;
    pendingValue = null;
  };

  trackPendingUiStorageFlush(flush, cancel);

  if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", flush);
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        flush();
      }
    });
  }

  return createJSONStorage<S>(() => ({
    getItem: (name: string) => {
      if (pendingKey === name && pendingValue !== null) return pendingValue;
      return localStorage.getItem(name);
    },
    setItem: (name: string, value: string) => {
      if (pendingKey !== null && pendingKey !== name) {
        flush();
      }
      pendingKey = name;
      pendingValue = value;
      if (timer !== null) {
        clearTimeout(timer);
      }
      timer = setTimeout(flush, UI_STORAGE_DEBOUNCE_MS);
    },
    removeItem: (name: string) => {
      if (pendingKey === name) {
        cancel();
      }
      localStorage.removeItem(name);
    },
  }));
}

export function partializeUiState(state: UIState): Partial<UIState> {
  return {
    sidebarOpen: state.sidebarOpen,
    sidebarWidth: state.sidebarWidth,
    rightPanelWidth: state.rightPanelWidth,
    theme: state.theme,
    followSystemTheme: state.followSystemTheme,
    visualTheme: state.visualTheme,
    language: state.language,
    fontSize: state.fontSize,
    fontFamily: state.fontFamily,
    chatFontSize: state.chatFontSize,
    chatFontColor: state.chatFontColor,
    chatFontOpacity: state.chatFontOpacity,
    narrationOpacity: state.narrationOpacity,
    textStrokeWidth: state.textStrokeWidth,
    textStrokeColor: state.textStrokeColor,
    convoGradient: state.convoGradient,
    chatBackground: state.chatBackground,
    chatBackgroundBlur: state.chatBackgroundBlur,
    enableStreaming: state.enableStreaming,
    streamingSpeed: state.streamingSpeed,
    enterToSendRP: state.enterToSendRP,
    enterToSendConvo: state.enterToSendConvo,
    confirmBeforeDelete: state.confirmBeforeDelete,
    messagesPerPage: state.messagesPerPage,
    messageGrouping: state.messageGrouping,
    conversationMessageStyle: state.conversationMessageStyle,
    showTimestamps: state.showTimestamps,
    showModelName: state.showModelName,
    showTokenUsage: state.showTokenUsage,
    showMessageNumbers: state.showMessageNumbers,
    showMemoryRecallIndicators: state.showMemoryRecallIndicators,
    automaticMemoryCaptureNotifications: state.automaticMemoryCaptureNotifications,
    quoteFormat: state.quoteFormat,
    trimIncompleteModelOutput: state.trimIncompleteModelOutput,
    speechToTextEnabled: state.speechToTextEnabled,
    intuitiveSwipeNavigation: state.intuitiveSwipeNavigation,
    intuitiveSwipeRerollLatest: state.intuitiveSwipeRerollLatest,
    editLastMessageOnArrowUp: state.editLastMessageOnArrowUp,
    editMessagesOnDoubleClick: state.editMessagesOnDoubleClick,
    guideGenerations: state.guideGenerations,
    scheduleGenerationPreferences: state.scheduleGenerationPreferences,
    customConversationPrompt: state.customConversationPrompt,
    showQuickRepliesMenu: state.showQuickRepliesMenu,
    showQuickReplyPostOnly: state.showQuickReplyPostOnly,
    showQuickReplyGuide: state.showQuickReplyGuide,
    showQuickReplyImpersonate: state.showQuickReplyImpersonate,
    userQuickReplyActions: state.userQuickReplyActions,
    impersonatePromptTemplate: state.impersonatePromptTemplate,
    impersonateCyoaChoices: state.impersonateCyoaChoices,
    impersonatePresetId: state.impersonatePresetId,
    impersonateConnectionId: state.impersonateConnectionId,
    impersonateBlockAgents: state.impersonateBlockAgents,
    reviewImagePromptsBeforeSend: state.reviewImagePromptsBeforeSend,
    imagePromptIncludeAppearances: state.imagePromptIncludeAppearances,
    imagePromptFormat: state.imagePromptFormat,
    imageStyleProfiles: state.imageStyleProfiles,
    imageBackgroundWidth: state.imageBackgroundWidth,
    imageBackgroundHeight: state.imageBackgroundHeight,
    imagePortraitWidth: state.imagePortraitWidth,
    imagePortraitHeight: state.imagePortraitHeight,
    imageSelfieWidth: state.imageSelfieWidth,
    imageSelfieHeight: state.imageSelfieHeight,
    roleplayAvatarStyle: state.roleplayAvatarStyle,
    roleplayAvatarScale: state.roleplayAvatarScale,
    roleplaySpriteScale: state.roleplaySpriteScale,
    weatherEffects: state.weatherEffects,
    roleplaySceneSound: state.roleplaySceneSound,
    sceneAmbientVolume: state.sceneAmbientVolume,
    sceneEffectsVolume: state.sceneEffectsVolume,
    trackerPanelEnabled: state.trackerPanelEnabled,
    trackerPanelOpen: state.trackerPanelOpen,
    trackerPanelSide: state.trackerPanelSide,
    trackerPanelSizeProfile: state.trackerPanelSizeProfile,
    trackerPanelHideHudWidgets: state.trackerPanelHideHudWidgets,
    trackerPanelUseExpressionSprites: state.trackerPanelUseExpressionSprites,
    trackerPanelThoughtBubbleDisplay: state.trackerPanelThoughtBubbleDisplay,
    trackerPanelDockedThoughtsAlwaysVisible: state.trackerPanelDockedThoughtsAlwaysVisible,
    trackerTemperatureUnit: state.trackerTemperatureUnit,
    trackerPanelCollapsedSections: state.trackerPanelCollapsedSections,
    trackerPanelSectionOrder: state.trackerPanelSectionOrder,
    echoChamberOpen: state.echoChamberOpen,
    echoChamberSide: state.echoChamberSide,
    echoChamberDismissedChatIds: state.echoChamberDismissedChatIds,
    musicPlayerMobileWidgetCollapsed: state.musicPlayerMobileWidgetCollapsed,
    musicPlayerMobileWidgetPosition: state.musicPlayerMobileWidgetPosition,
    convoNotificationSound: state.convoNotificationSound,
    rpNotificationSound: state.rpNotificationSound,
    notificationSound: state.notificationSound,
    customNotificationSound: state.customNotificationSound,
    textBlipMode: state.textBlipMode,
    customTextBlipSound: state.customTextBlipSound,
    conversationBrowserNotifications: state.conversationBrowserNotifications,
    summaryPopoverSettings: state.summaryPopoverSettings,
    userStatusManual: state.userStatusManual === "dnd" ? "dnd" : "active",
    userActivity: state.userActivity,
    debugMode: state.debugMode,
    hasCompletedOnboarding: state.hasCompletedOnboarding,
    linkApiBannerDismissed: state.linkApiBannerDismissed,
    remoteRuntimeUrl: state.remoteRuntimeUrl,
    tranceViewMode: state.tranceViewMode,
    tranceBackdrop: state.tranceBackdrop,
    tranceVoice: state.tranceVoice,
    trancePace: state.trancePace,
    tranceButtonWords: state.tranceButtonWords,
    tranceAmbience: state.tranceAmbience,
    tranceAmbienceVolume: state.tranceAmbienceVolume,
  };
}

export function migrateUiState(persistedState: unknown): Partial<UIState> {
  const persisted: Record<string, unknown> = isPlainRecord(persistedState) ? { ...persistedState } : {};

  const legacyTrackerPanelWidth = persisted.trackerPanelWidth;
  delete persisted.chibiDekiEnabled;
  delete persisted.chibiProfessorMariEnabled;
  delete persisted.trackerPanelWidth;

  const spotifyRenames = [
    ["spotifyPlayerEnabled", "musicPlayerEnabled"],
    ["spotifyMobileWidgetCollapsed", "musicPlayerMobileWidgetCollapsed"],
    ["spotifyMobileWidgetPosition", "musicPlayerMobileWidgetPosition"],
  ] as const;

  for (const [legacyKey, nextKey] of spotifyRenames) {
    if (legacyKey in persisted) {
      if (!(nextKey in persisted) || persisted[nextKey] === undefined) {
        persisted[nextKey] = persisted[legacyKey];
      }
      delete persisted[legacyKey];
    }
  }

  if (typeof persisted.sidebarWidth === "number" && Number.isFinite(persisted.sidebarWidth)) {
    const upgraded =
      persisted.sidebarWidth === LEGACY_SIDEBAR_WIDTH_DEFAULT ? SIDEBAR_WIDTH_DEFAULT : persisted.sidebarWidth;
    persisted.sidebarWidth = Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, Math.round(upgraded)));
  }

  if (typeof persisted.rightPanelWidth === "number" && Number.isFinite(persisted.rightPanelWidth)) {
    persisted.rightPanelWidth = Math.max(
      RIGHT_PANEL_WIDTH_MIN,
      Math.min(RIGHT_PANEL_WIDTH_MAX, Math.round(persisted.rightPanelWidth)),
    );
  }

  persisted.trackerPanelThoughtBubbleDisplay = normalizeTrackerThoughtBubbleDisplay(
    persisted.trackerPanelThoughtBubbleDisplay,
  );
  persisted.trackerPanelDockedThoughtsAlwaysVisible = persisted.trackerPanelDockedThoughtsAlwaysVisible === true;
  persisted.trackerPanelSizeProfile = normalizeTrackerPanelSizeProfile(
    persisted.trackerPanelSizeProfile,
    legacyTrackerPanelWidth,
  );
  persisted.trackerTemperatureUnit = normalizeTrackerTemperatureUnit(persisted.trackerTemperatureUnit);
  persisted.trackerPanelCollapsedSections = normalizeTrackerPanelCollapsedSections(
    persisted.trackerPanelCollapsedSections,
  );
  persisted.trackerPanelSectionOrder = normalizeTrackerPanelSectionOrder(persisted.trackerPanelSectionOrder);

  persisted.conversationMessageStyle = normalizeConversationMessageStyle(persisted.conversationMessageStyle);
  persisted.summaryPopoverSettings = normalizeSummaryPopoverSettings(persisted.summaryPopoverSettings);
  persisted.userQuickReplyActions = normalizeUserQuickReplyActions(persisted.userQuickReplyActions);
  persisted.quoteFormat = normalizeQuoteFormat(persisted.quoteFormat);
  persisted.notificationSound = normalizeNotificationSoundId(persisted.notificationSound);
  persisted.customNotificationSound = normalizeCustomNotificationSound(persisted.customNotificationSound);
  persisted.textBlipMode = normalizeTextBlipMode(persisted.textBlipMode);
  persisted.customTextBlipSound = normalizeCustomTextBlipSound(persisted.customTextBlipSound);

  persisted.showTimestamps = true;
  persisted.mobileChatToolsOpen = false;
  persisted.showMemoryRecallIndicators = persisted.showMemoryRecallIndicators !== false;
  persisted.editMessagesOnDoubleClick = persisted.editMessagesOnDoubleClick !== false;
  persisted.imagePromptIncludeAppearances = persisted.imagePromptIncludeAppearances !== false;

  if (typeof persisted.chatBackground === "string" && persisted.chatBackground.startsWith(LEGACY_GAME_ASSET_PREFIX)) {
    const decoded = decodeLocalAssetPath(persisted.chatBackground.slice(LEGACY_GAME_ASSET_PREFIX.length));
    if (decoded.startsWith(LEGACY_USER_BG_PREFIX)) {
      const filename = decoded.slice(LEGACY_USER_BG_PREFIX.length).trim();
      persisted.chatBackground = filename ? userBackgroundUrl(filename) : null;
    } else {
      persisted.chatBackground = null;
    }
  }

  const imagePromptFormat: ImagePromptFormat = persisted.imagePromptFormat === "tags" ? "tags" : "descriptive";
  persisted.imagePromptFormat = imagePromptFormat;

  const rawProfiles = persisted.imageStyleProfiles;
  const hasValidPersistedProfiles =
    isPlainRecord(rawProfiles) &&
    Array.isArray(rawProfiles.profiles) &&
    rawProfiles.profiles.some(
      (item) => isPlainRecord(item) && typeof item.id === "string" && item.id.trim().length > 0,
    );
  const normalizedProfiles = normalizeImageStyleProfileSettings(rawProfiles);
  if (!hasValidPersistedProfiles && imagePromptFormat === "tags") {
    normalizedProfiles.defaultProfileId = "danbooru";
  }
  persisted.imageStyleProfiles = normalizedProfiles;

  const dismissedRaw = persisted.echoChamberDismissedChatIds;
  const dismissedNormalized: Record<string, boolean> = {};
  if (isPlainRecord(dismissedRaw)) {
    for (const [key, value] of Object.entries(dismissedRaw)) {
      const trimmedKey = key.trim();
      if (trimmedKey && value === true) {
        dismissedNormalized[trimmedKey] = true;
      }
    }
  }
  persisted.echoChamberDismissedChatIds = dismissedNormalized;

  const manualStatus: "active" | "dnd" = persisted.userStatusManual === "dnd" ? "dnd" : "active";
  persisted.userStatusManual = manualStatus;
  persisted.userStatus = manualStatus;

  persisted.followSystemTheme = persisted.followSystemTheme === true;

  persisted.tranceViewMode = readEnumOrDefault<TranceViewMode>(
    persisted.tranceViewMode,
    TRANCE_VIEW_MODES,
    "progressive",
  );
  persisted.tranceBackdrop = readEnumOrDefault<TranceBackdrop>(persisted.tranceBackdrop, TRANCE_BACKDROPS, "drift");
  persisted.tranceVoice = readEnumOrDefault<TranceVoiceMode>(persisted.tranceVoice, TRANCE_VOICE_MODES, "off");
  persisted.trancePace = readEnumOrDefault<TrancePace>(persisted.trancePace, TRANCE_PACES, "press");
  persisted.tranceButtonWords = readEnumOrDefault<TranceButtonWords>(
    persisted.tranceButtonWords,
    TRANCE_BUTTON_WORDS,
    "quiet",
  );
  persisted.tranceAmbience = readEnumOrDefault<TranceAmbience>(persisted.tranceAmbience, TRANCE_AMBIENCES, "auto");
  persisted.tranceAmbienceVolume =
    typeof persisted.tranceAmbienceVolume === "number" && Number.isFinite(persisted.tranceAmbienceVolume)
      ? Math.max(0, Math.min(1, persisted.tranceAmbienceVolume))
      : 0.5;

  return persisted as Partial<UIState>;
}
