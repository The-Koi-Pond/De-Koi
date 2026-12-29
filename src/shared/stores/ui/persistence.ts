import { createJSONStorage } from "zustand/middleware";
import { trackPendingUiStorageFlush } from "./pending-ui-storage-writes";
import type { SetupJourneyIntent, SetupJourneyRecovery } from "../../../engine/onboarding";
import {
  normalizeImageStyleProfileSettings,
  type ImageStyleProfileSettings,
} from "../../../engine/generation/image-style-profile-settings";
import { decodeLocalAssetPath, userBackgroundUrl } from "../../api/managed-asset-paths";
import { normalizeQuoteFormat } from "../../lib/dialogue-quotes";
import { normalizeCustomNotificationSound, normalizeNotificationSoundId } from "../../lib/notification-sound";
import { normalizeCustomTextBlipSound } from "../../lib/text-blip-sound";
import {
  RIGHT_PANEL_WIDTH_DEFAULT,
  RIGHT_PANEL_WIDTH_MAX,
  RIGHT_PANEL_WIDTH_MIN,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  TRANCE_BACKDROPS,
  TRANCE_VIEW_MODES,
  TRANCE_VOICE_MODES,
  TRANCE_PACES,
  TRANCE_BUTTON_WORDS,
  TRANCE_AMBIENCES,
  normalizeTrackerPanelSectionOrder,
  normalizeTrackerPanelSizeProfile,
  normalizeConversationMessageStyle,
  normalizeSummaryPopoverSettings,
  normalizeTextBlipMode,
  normalizeTrackerPanelCollapsedSections,
  normalizeUserQuickReplyActions,
  normalizeTrackerTemperatureUnit,
  normalizeTrackerThoughtBubbleDisplay,
} from "./model";
import type { UIState } from "./model";
import { isRecord } from "../../../engine/shared/value-readers";

export const UI_STORE_NAME = "marinara-engine-ui-tauri";
export const UI_STORE_VERSION = 14;

/** Music Player settings saved under their old Spotify-era names, and their current names. */
const RENAMED_MUSIC_PLAYER_KEYS = [
  ["spotifyPlayerEnabled", "musicPlayerEnabled"],
  ["spotifyMobileWidgetCollapsed", "musicPlayerMobileWidgetCollapsed"],
  ["spotifyMobileWidgetPosition", "musicPlayerMobileWidgetPosition"],
] as const;

function renameMusicPlayerKeys(persisted: Record<string, unknown>): void {
  for (const [oldKey, newKey] of RENAMED_MUSIC_PLAYER_KEYS) {
    if (!(oldKey in persisted)) continue;
    if (!(newKey in persisted)) persisted[newKey] = persisted[oldKey];
    delete persisted[oldKey];
  }
}

const LEGACY_SIDEBAR_WIDTH_DEFAULT = 280;

type PersistedUiState = Partial<UIState> & {
  trackerPanelWidth?: unknown;
  imageStyleProfiles?: unknown;
};

interface SetupJourneyPersistableState {
  intent: SetupJourneyIntent | null;
  recovery: SetupJourneyRecovery | null;
}

export function partializeSetupJourneyState(state: SetupJourneyPersistableState): SetupJourneyPersistableState {
  const intent = state.intent;
  const recovery = state.recovery;
  const persistedRecovery =
    recovery &&
    ["created", "reconciled", "preset-applied", "greeting-initialized", "finalizing"].includes(recovery.stage)
      ? { createdChatId: recovery.createdChatId, journeyId: recovery.journeyId, stage: recovery.stage }
      : null;
  if (!intent) return { intent: null, recovery: persistedRecovery };
  return {
    intent: {
      journeyId: intent.journeyId,
      mode: intent.mode,
      originCharacterId: intent.originCharacterId,
      selectedConnectionId: intent.selectedConnectionId,
      dismissed: intent.dismissed,
      completed: intent.completed,
    },
    recovery: persistedRecovery,
  };
}

function normalizePersistedWidth(value: unknown, fallback: number, min: number, max: number): number {
  const width = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.max(min, Math.min(max, width));
}

function normalizeBooleanRecord(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).flatMap(([key, entry]) => {
      const id = key.trim();
      return id && entry === true ? [[id, true] as const] : [];
    }),
  );
}

export function createDebouncedUiStorage() {
  return createJSONStorage(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pendingName: string | null = null;
    let pendingValue: string | null = null;

    const flush = () => {
      if (pendingName !== null && pendingValue !== null) {
        localStorage.setItem(pendingName, pendingValue);
        pendingName = null;
        pendingValue = null;
      }
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const cancel = () => {
      pendingName = null;
      pendingValue = null;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    trackPendingUiStorageFlush(flush, cancel);
    if (typeof window !== "undefined") {
      window.addEventListener("beforeunload", flush);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") flush();
      });
    }

    return {
      getItem: (name: string) => localStorage.getItem(name),
      setItem: (name: string, value: string) => {
        pendingName = name;
        pendingValue = value;
        if (timer) clearTimeout(timer);
        timer = setTimeout(flush, 1000);
      },
      removeItem: (name: string) => localStorage.removeItem(name),
    };
  });
}

export function partializeUiState(state: UIState) {
  return {
    sidebarOpen: state.sidebarOpen,
    sidebarWidth: state.sidebarWidth,
    rightPanelWidth: state.rightPanelWidth,
    trackerPanelEnabled: state.trackerPanelEnabled,
    trackerPanelOpen: state.trackerPanelOpen,
    trackerPanelSide: state.trackerPanelSide,
    trackerPanelHideHudWidgets: state.trackerPanelHideHudWidgets,
    trackerPanelUseExpressionSprites: state.trackerPanelUseExpressionSprites,
    trackerPanelThoughtBubbleDisplay: state.trackerPanelThoughtBubbleDisplay,
    trackerPanelDockedThoughtsAlwaysVisible: state.trackerPanelDockedThoughtsAlwaysVisible,
    trackerPanelSizeProfile: state.trackerPanelSizeProfile,
    trackerTemperatureUnit: state.trackerTemperatureUnit,
    trackerPanelCollapsedSections: state.trackerPanelCollapsedSections,
    trackerPanelSectionOrder: state.trackerPanelSectionOrder,
    theme: state.theme,
    followSystemTheme: state.followSystemTheme,
    chatBackground: state.chatBackground,
    chatBackgroundBlur: state.chatBackgroundBlur,
    fontSize: state.fontSize,
    language: state.language,
    chatFontSize: state.chatFontSize,
    fontFamily: state.fontFamily,
    enableStreaming: state.enableStreaming,
    debugMode: state.debugMode,
    streamingSpeed: state.streamingSpeed,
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
    messageGrouping: state.messageGrouping,
    conversationMessageStyle: state.conversationMessageStyle,
    showTimestamps: state.showTimestamps,
    showMemoryRecallIndicators: state.showMemoryRecallIndicators,
    showModelName: state.showModelName,
    showTokenUsage: state.showTokenUsage,
    showMessageNumbers: state.showMessageNumbers,
    guideGenerations: state.guideGenerations,
    showQuickRepliesMenu: state.showQuickRepliesMenu,
    showQuickReplyPostOnly: state.showQuickReplyPostOnly,
    showQuickReplyGuide: state.showQuickReplyGuide,
    showQuickReplyImpersonate: state.showQuickReplyImpersonate,
    userQuickReplyActions: state.userQuickReplyActions,
    confirmBeforeDelete: state.confirmBeforeDelete,
    messagesPerPage: state.messagesPerPage,
    quoteFormat: state.quoteFormat,
    trimIncompleteModelOutput: state.trimIncompleteModelOutput,
    speechToTextEnabled: state.speechToTextEnabled,
    musicPlayerEnabled: state.musicPlayerEnabled,
    remoteRuntimeUrl: state.remoteRuntimeUrl,
    musicPlayerMobileWidgetCollapsed: state.musicPlayerMobileWidgetCollapsed,
    musicPlayerMobileWidgetPosition: state.musicPlayerMobileWidgetPosition,
    intuitiveSwipeNavigation: state.intuitiveSwipeNavigation,
    intuitiveSwipeRerollLatest: state.intuitiveSwipeRerollLatest,
    editLastMessageOnArrowUp: state.editLastMessageOnArrowUp,
    editMessagesOnDoubleClick: state.editMessagesOnDoubleClick,
    summaryPopoverSettings: state.summaryPopoverSettings,
    narrationFontColor: state.narrationFontColor,
    narrationOpacity: state.narrationOpacity,
    chatFontColor: state.chatFontColor,
    chatFontOpacity: state.chatFontOpacity,
    roleplayAvatarStyle: state.roleplayAvatarStyle,
    roleplayAvatarScale: state.roleplayAvatarScale,
    roleplaySpriteScale: state.roleplaySpriteScale,
    textStrokeWidth: state.textStrokeWidth,
    textStrokeColor: state.textStrokeColor,
    visualTheme: state.visualTheme,
    convoGradient: state.convoGradient,
    enterToSendRP: state.enterToSendRP,
    enterToSendConvo: state.enterToSendConvo,
    weatherEffects: state.weatherEffects,
    roleplaySceneSound: state.roleplaySceneSound,
    tranceViewMode: state.tranceViewMode,
    tranceBackdrop: state.tranceBackdrop,
    tranceVoice: state.tranceVoice,
    trancePace: state.trancePace,
    tranceButtonWords: state.tranceButtonWords,
    tranceAmbience: state.tranceAmbience,
    tranceAmbienceVolume: state.tranceAmbienceVolume,
    sceneAmbientVolume: state.sceneAmbientVolume,
    sceneEffectsVolume: state.sceneEffectsVolume,
    hudPosition: state.hudPosition,
    hasCompletedOnboarding: state.hasCompletedOnboarding,
    linkApiBannerDismissed: state.linkApiBannerDismissed,
    echoChamberOpen: state.echoChamberOpen,
    echoChamberSide: state.echoChamberSide,
    echoChamberDismissedChatIds: state.echoChamberDismissedChatIds,
    userStatusManual: state.userStatusManual === "dnd" ? "dnd" : "active",
    userActivity: state.userActivity,
    convoNotificationSound: state.convoNotificationSound,
    rpNotificationSound: state.rpNotificationSound,
    notificationSound: state.notificationSound,
    customNotificationSound: state.customNotificationSound,
    textBlipMode: state.textBlipMode,
    customTextBlipSound: state.customTextBlipSound,
    conversationBrowserNotifications: state.conversationBrowserNotifications,
    automaticMemoryCaptureNotifications: state.automaticMemoryCaptureNotifications,
    customConversationPrompt: state.customConversationPrompt,
    scheduleGenerationPreferences: state.scheduleGenerationPreferences,
    impersonatePromptTemplate: state.impersonatePromptTemplate,
    impersonateShowQuickButton: state.impersonateShowQuickButton,
    impersonateCyoaChoices: state.impersonateCyoaChoices,
    impersonatePresetId: state.impersonatePresetId,
    impersonateConnectionId: state.impersonateConnectionId,
    impersonateBlockAgents: state.impersonateBlockAgents,
  };
}

const RETIRED_GAME_ASSET_URL_PREFIX = "marinara-game-asset:";
const RETIRED_USER_BACKGROUND_FOLDER = "__user_bg__/";

/**
 * The removed Game asset library listed the user's backgrounds as
 * `marinara-game-asset:__user_bg__/<file>`. Point those at the background library; any
 * other Game asset no longer exists, so the background is cleared.
 */
function retireGameAssetBackground(value: unknown): string | null | undefined {
  if (typeof value !== "string" || !value.startsWith(RETIRED_GAME_ASSET_URL_PREFIX)) {
    return value as string | null | undefined;
  }
  const path = decodeLocalAssetPath(value.slice(RETIRED_GAME_ASSET_URL_PREFIX.length));
  const filename = path.startsWith(RETIRED_USER_BACKGROUND_FOLDER)
    ? path.slice(RETIRED_USER_BACKGROUND_FOLDER.length)
    : "";
  return filename ? userBackgroundUrl(filename) : null;
}

export function migrateUiState(persistedState: unknown): Partial<UIState> {
  const persisted =
    typeof persistedState === "object" && persistedState !== null ? { ...(persistedState as PersistedUiState) } : {};

  const legacyWidth = persisted.trackerPanelWidth;
  delete (persisted as Record<string, unknown>)["chibiDekiEnabled"];
  delete (persisted as Record<string, unknown>)["chibiProfessorMariEnabled"];
  renameMusicPlayerKeys(persisted as Record<string, unknown>);
  persisted.sidebarWidth = normalizePersistedWidth(
    persisted.sidebarWidth === LEGACY_SIDEBAR_WIDTH_DEFAULT ? SIDEBAR_WIDTH_DEFAULT : persisted.sidebarWidth,
    SIDEBAR_WIDTH_DEFAULT,
    SIDEBAR_WIDTH_MIN,
    SIDEBAR_WIDTH_MAX,
  );
  persisted.rightPanelWidth = normalizePersistedWidth(
    persisted.rightPanelWidth,
    RIGHT_PANEL_WIDTH_DEFAULT,
    RIGHT_PANEL_WIDTH_MIN,
    RIGHT_PANEL_WIDTH_MAX,
  );
  persisted.trackerPanelThoughtBubbleDisplay = normalizeTrackerThoughtBubbleDisplay(
    persisted.trackerPanelThoughtBubbleDisplay,
  );
  persisted.trackerPanelDockedThoughtsAlwaysVisible = persisted.trackerPanelDockedThoughtsAlwaysVisible === true;
  persisted.trackerPanelSizeProfile = normalizeTrackerPanelSizeProfile(persisted.trackerPanelSizeProfile, legacyWidth);
  persisted.trackerTemperatureUnit = normalizeTrackerTemperatureUnit(persisted.trackerTemperatureUnit);
  persisted.trackerPanelCollapsedSections = normalizeTrackerPanelCollapsedSections(
    persisted.trackerPanelCollapsedSections,
  );
  persisted.trackerPanelSectionOrder = normalizeTrackerPanelSectionOrder(persisted.trackerPanelSectionOrder);
  persisted.conversationMessageStyle = normalizeConversationMessageStyle(persisted.conversationMessageStyle);
  persisted.showTimestamps = true;
  persisted.showMemoryRecallIndicators = persisted.showMemoryRecallIndicators !== false;
  persisted.summaryPopoverSettings = normalizeSummaryPopoverSettings(persisted.summaryPopoverSettings);
  persisted.userQuickReplyActions = normalizeUserQuickReplyActions(persisted.userQuickReplyActions);
  persisted.quoteFormat = normalizeQuoteFormat(persisted.quoteFormat);
  persisted.chatBackground = retireGameAssetBackground(persisted.chatBackground);
  persisted.editMessagesOnDoubleClick = persisted.editMessagesOnDoubleClick !== false;
  persisted.imagePromptIncludeAppearances = persisted.imagePromptIncludeAppearances !== false;
  persisted.imagePromptFormat = persisted.imagePromptFormat === "tags" ? "tags" : "descriptive";
  persisted.imageStyleProfiles = normalizeLegacyImageStyleProfiles(
    persisted.imageStyleProfiles,
    persisted.imagePromptFormat,
  );
  persisted.echoChamberDismissedChatIds = normalizeBooleanRecord(persisted.echoChamberDismissedChatIds);
  persisted.userStatusManual = persisted.userStatusManual === "dnd" ? "dnd" : "active";
  persisted.userStatus = persisted.userStatusManual === "dnd" ? "dnd" : "active";
  persisted.notificationSound = normalizeNotificationSoundId(persisted.notificationSound);
  persisted.customNotificationSound = normalizeCustomNotificationSound(persisted.customNotificationSound);
  persisted.textBlipMode = normalizeTextBlipMode(persisted.textBlipMode);
  persisted.customTextBlipSound = normalizeCustomTextBlipSound(persisted.customTextBlipSound);
  persisted.mobileChatToolsOpen = false;
  // Saved before "Match system" existed: keep the scheme people already had. Only new installs follow the device.
  persisted.followSystemTheme = persisted.followSystemTheme === true;
  persisted.tranceViewMode = (TRANCE_VIEW_MODES as readonly unknown[]).includes(persisted.tranceViewMode)
    ? persisted.tranceViewMode
    : "progressive";
  persisted.tranceBackdrop = (TRANCE_BACKDROPS as readonly unknown[]).includes(persisted.tranceBackdrop)
    ? persisted.tranceBackdrop
    : "drift";
  persisted.tranceVoice = (TRANCE_VOICE_MODES as readonly unknown[]).includes(persisted.tranceVoice)
    ? persisted.tranceVoice
    : "off";
  persisted.trancePace = (TRANCE_PACES as readonly unknown[]).includes(persisted.trancePace)
    ? persisted.trancePace
    : "press";
  // Missing for people who used Trance before the choice existed: they get the quiet words too.
  persisted.tranceButtonWords = (TRANCE_BUTTON_WORDS as readonly unknown[]).includes(persisted.tranceButtonWords)
    ? persisted.tranceButtonWords
    : "quiet";
  persisted.tranceAmbience = (TRANCE_AMBIENCES as readonly unknown[]).includes(persisted.tranceAmbience)
    ? persisted.tranceAmbience
    : "auto";
  persisted.tranceAmbienceVolume =
    typeof persisted.tranceAmbienceVolume === "number" && Number.isFinite(persisted.tranceAmbienceVolume)
      ? Math.min(1, Math.max(0, persisted.tranceAmbienceVolume))
      : 0.5;
  delete persisted.trackerPanelWidth;

  return persisted;
}

function normalizeLegacyImageStyleProfiles(raw: unknown, format: unknown): ImageStyleProfileSettings {
  const normalized = normalizeImageStyleProfileSettings(raw);
  if (hasPersistedImageStyleProfiles(raw)) return normalized;
  return {
    ...normalized,
    defaultProfileId: format === "tags" ? "danbooru" : normalized.defaultProfileId,
  };
}

function hasPersistedImageStyleProfiles(raw: unknown): boolean {
  if (!isRecord(raw) || typeof raw.defaultProfileId !== "string" || !Array.isArray(raw.profiles)) return false;
  return raw.profiles.some((profile) => isRecord(profile) && typeof profile.id === "string" && !!profile.id.trim());
}
