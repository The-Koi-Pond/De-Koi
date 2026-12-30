import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  createDefaultImageStyleProfileSettings,
  normalizeImageStyleProfileSettings,
} from "../../engine/generation/image-style-profile-settings";
import { normalizeQuoteFormat } from "../lib/dialogue-quotes";
import { normalizeCustomNotificationSound, normalizeNotificationSoundId } from "../lib/notification-sound";
import { systemColorScheme } from "../lib/system-color-scheme";
import { normalizeCustomTextBlipSound } from "../lib/text-blip-sound";
import {
  APP_LANGUAGE_OPTIONS,
  clampImageDimension,
  CLEARED_DETAIL_IDS,
  closeDetailRouteState,
  CONVERSATION_MESSAGE_STYLE_OPTIONS,
  DEFAULT_SUMMARY_POPOVER_SETTINGS,
  getTrackerPanelWidthForProfile,
  IMAGE_DIMENSION_MAX,
  IMAGE_DIMENSION_MIN,
  mobilePanelClosePatch,
  normalizeConversationMessageStyle,
  normalizeSummaryPopoverSettings,
  normalizeTextBlipMode,
  normalizeTrackerPanelSectionOrder,
  normalizeTrackerPanelSizeProfile,
  normalizeTrackerTemperatureUnit,
  normalizeTrackerThoughtBubbleDisplay,
  normalizeUserQuickReplyActions,
  openDetailRouteState,
  QUICK_REPLY_ICON_IDS,
  RIGHT_PANEL_WIDTH_DEFAULT,
  RIGHT_PANEL_WIDTH_MAX,
  RIGHT_PANEL_WIDTH_MIN,
  ROLEPLAY_AVATAR_SCALE_MAX,
  ROLEPLAY_AVATAR_SCALE_MIN,
  ROLEPLAY_SPRITE_SCALE_MAX,
  ROLEPLAY_SPRITE_SCALE_MIN,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  TRACKER_DATA_PANEL_SECTIONS,
  TRACKER_PANEL_SIZE_PROFILES,
  type AppLanguage,
  type ConversationMessageStyle,
  type EchoChamberSide,
  type FontSize,
  type HudPosition,
  type ImagePromptFormat,
  type Panel,
  type QuickReplyActionScope,
  type QuickReplyIconId,
  type QuickReplyModeScope,
  type QuoteFormat,
  type RoleplayAvatarStyle,
  type SummaryPopoverSourceMode,
  type TrackerDataPanelSection,
  type TrackerPanelSide,
  type TrackerPanelSizeProfile,
  type TrackerTemperatureUnit,
  type TrackerThoughtBubbleDisplay,
  type UIState,
  type UserQuickReplyActionConfig,
  type UserStatus,
  type VisualTheme,
} from "./ui/model";
import {
  createDebouncedUiStorage,
  migrateUiState,
  partializeUiState,
  UI_STORE_NAME,
  UI_STORE_VERSION,
} from "./ui/persistence";

export {
  APP_LANGUAGE_OPTIONS,
  CONVERSATION_MESSAGE_STYLE_OPTIONS,
  getTrackerPanelWidthForProfile,
  IMAGE_DIMENSION_MAX,
  IMAGE_DIMENSION_MIN,
  QUICK_REPLY_ICON_IDS,
  RIGHT_PANEL_WIDTH_MAX,
  RIGHT_PANEL_WIDTH_MIN,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  TRACKER_DATA_PANEL_SECTIONS,
  TRACKER_PANEL_SIZE_PROFILES,
};

export type {
  AppLanguage,
  ConversationMessageStyle,
  EchoChamberSide,
  FontSize,
  HudPosition,
  ImagePromptFormat,
  Panel,
  QuickReplyActionScope,
  QuickReplyIconId,
  QuickReplyModeScope,
  QuoteFormat,
  RoleplayAvatarStyle,
  SummaryPopoverSourceMode,
  TrackerDataPanelSection,
  TrackerPanelSide,
  TrackerPanelSizeProfile,
  TrackerTemperatureUnit,
  TrackerThoughtBubbleDisplay,
  UserQuickReplyActionConfig,
  UserStatus,
  VisualTheme,
};

function clampNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function clampRounded(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function updateEchoChamberState(
  state: Pick<UIState, "echoChamberDismissedChatIds">,
  open: boolean,
  chatId?: string | null,
): Pick<UIState, "echoChamberOpen" | "echoChamberDismissedChatIds"> {
  const chatKey = typeof chatId === "string" ? chatId.trim() : "";
  if (!chatKey) {
    return { echoChamberOpen: open, echoChamberDismissedChatIds: state.echoChamberDismissedChatIds };
  }
  const nextDismissed = { ...state.echoChamberDismissedChatIds };
  if (open) {
    delete nextDismissed[chatKey];
  } else {
    nextDismissed[chatKey] = true;
  }
  return { echoChamberOpen: open, echoChamberDismissedChatIds: nextDismissed };
}

export const useUIStore = create<UIState>()(
  persist<UIState, [], [], Partial<UIState>>(
    (set, get) => ({
      // Layout & panels
      sidebarOpen: true,
      sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
      rightPanelOpen: false,
      rightPanel: "chat",
      rightPanelWidth: RIGHT_PANEL_WIDTH_DEFAULT,
      settingsTab: "general",
      pendingSettingsDestination: null,
      centerCompact: false,
      mobileChatToolsOpen: false,

      // Modals & full-page detail routes
      modal: null,
      characterDetailId: null,
      characterDetailDestination: null,
      lorebookDetailId: null,
      lorebookEntryDetailId: null,
      presetDetailId: null,
      connectionDetailId: null,
      agentDetailId: null,
      toolDetailId: null,
      personaDetailId: null,
      regexDetailId: null,
      characterLibraryOpen: false,
      botBrowserOpen: false,
      editorDirty: false,
      mobileDetailOriginPanel: null,

      // Appearance & typography
      theme: systemColorScheme(),
      followSystemTheme: true,
      visualTheme: "default",
      language: "en",
      fontSize: 17,
      fontFamily: "",
      chatFontSize: 16,
      chatFontColor: "",
      chatFontOpacity: 90,
      narrationOpacity: 80,
      textStrokeWidth: 0.5,
      textStrokeColor: "#000000",
      convoGradient: {
        dark: { from: "#0a0a0e", to: "#1c2133" },
        light: { from: "#f2eff7", to: "#eae6f0" },
      },
      chatBackground: null,
      chatBackgroundBlur: 0,

      // Chat behavior & presentation
      enableStreaming: true,
      streamingSpeed: 50,
      enterToSendRP: false,
      enterToSendConvo: true,
      confirmBeforeDelete: true,
      messagesPerPage: 20,
      messageGrouping: true,
      conversationMessageStyle: "classic",
      showTimestamps: true,
      showModelName: false,
      showTokenUsage: false,
      showMessageNumbers: false,
      showMemoryRecallIndicators: true,
      automaticMemoryCaptureNotifications: true,
      quoteFormat: "straight",
      trimIncompleteModelOutput: false,
      speechToTextEnabled: false,
      intuitiveSwipeNavigation: false,
      intuitiveSwipeRerollLatest: false,
      editLastMessageOnArrowUp: false,
      editMessagesOnDoubleClick: true,
      guideGenerations: false,
      scheduleGenerationPreferences: "",
      customConversationPrompt: null,

      // Quick replies & impersonate
      showQuickRepliesMenu: true,
      showQuickReplyPostOnly: true,
      showQuickReplyGuide: true,
      showQuickReplyImpersonate: true,
      userQuickReplyActions: [],
      impersonatePromptTemplate: "",
      impersonateCyoaChoices: false,
      impersonatePresetId: null,
      impersonateConnectionId: null,
      impersonateBlockAgents: true,

      // Image generation settings
      reviewImagePromptsBeforeSend: false,
      imagePromptIncludeAppearances: true,
      imagePromptFormat: "descriptive",
      imageStyleProfiles: createDefaultImageStyleProfileSettings(),
      imageBackgroundWidth: 1280,
      imageBackgroundHeight: 720,
      imagePortraitWidth: 1024,
      imagePortraitHeight: 1024,
      imageSelfieWidth: 896,
      imageSelfieHeight: 1152,

      // Roleplay visuals & sound
      roleplayAvatarStyle: "circles",
      roleplayAvatarScale: 1,
      roleplaySpriteScale: 1,
      weatherEffects: true,
      roleplaySceneSound: false,
      sceneAmbientVolume: 0.35,
      sceneEffectsVolume: 0.6,

      // Tracker panel
      trackerPanelEnabled: true,
      trackerPanelOpen: false,
      trackerPanelSide: "right",
      trackerPanelSizeProfile: "standard",
      trackerPanelHideHudWidgets: false,
      trackerPanelUseExpressionSprites: true,
      trackerPanelThoughtBubbleDisplay: "inline",
      trackerPanelDockedThoughtsAlwaysVisible: false,
      trackerTemperatureUnit: "celsius",
      trackerPanelCollapsedSections: {},
      trackerPanelSectionOrder: [...TRACKER_DATA_PANEL_SECTIONS],

      // Echo chamber
      echoChamberOpen: false,
      echoChamberSide: "bottom-right",
      echoChamberDismissedChatIds: {},

      // Music player widget
      musicPlayerMobileWidgetCollapsed: false,
      musicPlayerMobileWidgetPosition: { x: 16, y: 96 },

      // Notifications & sounds
      convoNotificationSound: true,
      rpNotificationSound: false,
      notificationSound: "frog",
      customNotificationSound: null,
      textBlipMode: "off",
      customTextBlipSound: null,
      conversationBrowserNotifications: false,

      // Summary popover
      summaryPopoverSettings: { ...DEFAULT_SUMMARY_POPOVER_SETTINGS },

      // User presence & misc
      userStatus: "active",
      userStatusManual: "active",
      userActivity: "",
      debugMode: false,
      hasCompletedOnboarding: false,
      onboardingTourOpen: false,
      linkApiBannerDismissed: false,
      remoteRuntimeUrl: "",

      // Trance preferences
      tranceViewMode: "progressive",
      tranceBackdrop: "drift",
      tranceVoice: "off",
      trancePace: "press",
      tranceButtonWords: "quiet",
      tranceAmbience: "auto",
      tranceAmbienceVolume: 0.5,

      // Actions — layout & panels
      toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
      setSidebarOpen: (open) => set({ sidebarOpen: open }),
      setSidebarWidth: (width) =>
        set({ sidebarWidth: clampRounded(width, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_DEFAULT) }),
      setRightPanelWidth: (width) =>
        set({
          rightPanelWidth: clampRounded(width, RIGHT_PANEL_WIDTH_MIN, RIGHT_PANEL_WIDTH_MAX, RIGHT_PANEL_WIDTH_DEFAULT),
        }),
      openRightPanel: (panel) => set({ rightPanel: panel, rightPanelOpen: true }),
      closeRightPanel: () => set({ rightPanelOpen: false }),
      setSettingsTab: (tab) => set({ settingsTab: tab }),
      setPendingSettingsDestination: (destination) => set({ pendingSettingsDestination: destination }),
      setCenterCompact: (compact) => set({ centerCompact: compact }),
      setMobileChatToolsOpen: (open) => set({ mobileChatToolsOpen: open }),

      // Actions — modals & detail routes
      openModal: (type, props) => set({ modal: { type, props } }),
      closeModal: () => set({ modal: null }),
      openCharacterDetail: (id, destination) =>
        set((state) =>
          openDetailRouteState(state, {
            characterDetailId: id,
            characterDetailDestination: destination ?? null,
          }),
        ),
      closeCharacterDetail: () =>
        set((state) =>
          closeDetailRouteState(state, {
            characterDetailId: null,
            characterDetailDestination: null,
          }),
        ),
      clearCharacterDetailDestination: () => set({ characterDetailDestination: null }),
      openCharacterLibrary: () =>
        set({
          ...CLEARED_DETAIL_IDS,
          characterLibraryOpen: true,
          botBrowserOpen: false,
          editorDirty: false,
          rightPanelOpen: false,
        }),
      closeCharacterLibrary: () => set((state) => closeDetailRouteState(state, { characterLibraryOpen: false })),
      openBotBrowser: () =>
        set({
          ...CLEARED_DETAIL_IDS,
          botBrowserOpen: true,
          characterLibraryOpen: false,
          ...mobilePanelClosePatch(),
        }),
      closeBotBrowser: () => set((state) => closeDetailRouteState(state, { botBrowserOpen: false })),
      openLorebookDetail: (id) =>
        set((state) => openDetailRouteState(state, { lorebookDetailId: id, lorebookEntryDetailId: null })),
      openLorebookEntryDetail: (lorebookId, entryId) =>
        set((state) => openDetailRouteState(state, { lorebookDetailId: lorebookId, lorebookEntryDetailId: entryId })),
      clearLorebookEntryDetail: () => set({ lorebookEntryDetailId: null }),
      closeLorebookDetail: () =>
        set((state) => closeDetailRouteState(state, { lorebookDetailId: null, lorebookEntryDetailId: null })),
      openPresetDetail: (id) => set((state) => openDetailRouteState(state, { presetDetailId: id })),
      closePresetDetail: () => set((state) => closeDetailRouteState(state, { presetDetailId: null })),
      openConnectionDetail: (id) => set((state) => openDetailRouteState(state, { connectionDetailId: id })),
      closeConnectionDetail: () => set((state) => closeDetailRouteState(state, { connectionDetailId: null })),
      openAgentDetail: (id) => set((state) => openDetailRouteState(state, { agentDetailId: id })),
      closeAgentDetail: () => set((state) => closeDetailRouteState(state, { agentDetailId: null })),
      openToolDetail: (id) => set((state) => openDetailRouteState(state, { toolDetailId: id })),
      closeToolDetail: () => set((state) => closeDetailRouteState(state, { toolDetailId: null })),
      openPersonaDetail: (id) => set((state) => openDetailRouteState(state, { personaDetailId: id })),
      closePersonaDetail: () => set((state) => closeDetailRouteState(state, { personaDetailId: null })),
      openRegexDetail: (id) => set((state) => openDetailRouteState(state, { regexDetailId: id })),
      closeRegexDetail: () => set((state) => closeDetailRouteState(state, { regexDetailId: null })),
      setEditorDirty: (dirty) => set({ editorDirty: dirty }),
      hasAnyDetailOpen: () => {
        const s = get();
        return Boolean(
          s.characterDetailId ||
          s.lorebookDetailId ||
          s.lorebookEntryDetailId ||
          s.presetDetailId ||
          s.connectionDetailId ||
          s.agentDetailId ||
          s.toolDetailId ||
          s.personaDetailId ||
          s.regexDetailId ||
          s.characterLibraryOpen ||
          s.botBrowserOpen,
        );
      },
      closeAllDetails: () => set({ ...CLEARED_DETAIL_IDS, editorDirty: false, mobileDetailOriginPanel: null }),

      // Actions — appearance & typography
      setTheme: (theme) => set({ theme }),
      setFollowSystemTheme: (follow) => set({ followSystemTheme: follow }),
      setVisualTheme: (visualTheme) => set({ visualTheme }),
      setLanguage: (language) => set({ language }),
      setFontSize: (fontSize) => set({ fontSize }),
      setFontFamily: (fontFamily) => set({ fontFamily }),
      setChatFontSize: (size) => set({ chatFontSize: size }),
      setChatFontColor: (color) => set({ chatFontColor: color }),
      setChatFontOpacity: (opacity) => set({ chatFontOpacity: clampRounded(opacity, 0, 100, 90) }),
      setNarrationOpacity: (opacity) => set({ narrationOpacity: clampRounded(opacity, 0, 100, 80) }),
      setTextStrokeWidth: (width) => set({ textStrokeWidth: clampNumber(width, 0, 5, 0.5) }),
      setTextStrokeColor: (color) => set({ textStrokeColor: color }),
      setConvoGradientField: (scheme, field, value) =>
        set((state) => ({
          convoGradient: {
            ...state.convoGradient,
            [scheme]: {
              ...state.convoGradient[scheme],
              [field]: value,
            },
          },
        })),
      setChatBackground: (url) => set({ chatBackground: url }),
      setChatBackgroundBlur: (blur) => set({ chatBackgroundBlur: clampRounded(blur, 0, 24, 0) }),

      // Actions — chat behavior & presentation
      setEnableStreaming: (enabled) => set({ enableStreaming: enabled }),
      setStreamingSpeed: (speed) => set({ streamingSpeed: clampRounded(speed, 1, 100, 50) }),
      setEnterToSendRP: (enabled) => set({ enterToSendRP: enabled }),
      setEnterToSendConvo: (enabled) => set({ enterToSendConvo: enabled }),
      setConfirmBeforeDelete: (enabled) => set({ confirmBeforeDelete: enabled }),
      setMessagesPerPage: (count) => set({ messagesPerPage: count }),
      setMessageGrouping: (enabled) => set({ messageGrouping: enabled }),
      setConversationMessageStyle: (style) =>
        set({ conversationMessageStyle: normalizeConversationMessageStyle(style) }),
      setShowTimestamps: (show) => set({ showTimestamps: show }),
      setShowModelName: (show) => set({ showModelName: show }),
      setShowTokenUsage: (show) => set({ showTokenUsage: show }),
      setShowMessageNumbers: (show) => set({ showMessageNumbers: show }),
      setShowMemoryRecallIndicators: (show) => set({ showMemoryRecallIndicators: show }),
      setAutomaticMemoryCaptureNotifications: (enabled) => set({ automaticMemoryCaptureNotifications: enabled }),
      setQuoteFormat: (format) => set({ quoteFormat: normalizeQuoteFormat(format) }),
      setTrimIncompleteModelOutput: (enabled) => set({ trimIncompleteModelOutput: enabled }),
      setSpeechToTextEnabled: (enabled) => set({ speechToTextEnabled: enabled }),
      setIntuitiveSwipeNavigation: (enabled) => set({ intuitiveSwipeNavigation: enabled }),
      setIntuitiveSwipeRerollLatest: (enabled) => set({ intuitiveSwipeRerollLatest: enabled }),
      setEditLastMessageOnArrowUp: (enabled) => set({ editLastMessageOnArrowUp: enabled }),
      setEditMessagesOnDoubleClick: (enabled) => set({ editMessagesOnDoubleClick: enabled }),
      setGuideGenerations: (enabled) => set({ guideGenerations: enabled }),
      setScheduleGenerationPreferences: (preferences) => set({ scheduleGenerationPreferences: preferences }),
      setCustomConversationPrompt: (prompt) => set({ customConversationPrompt: prompt }),

      // Actions — quick replies & impersonate
      setShowQuickRepliesMenu: (show) => set({ showQuickRepliesMenu: show }),
      setShowQuickReplyPostOnly: (show) => set({ showQuickReplyPostOnly: show }),
      setShowQuickReplyGuide: (show) => set({ showQuickReplyGuide: show }),
      setShowQuickReplyImpersonate: (show) => set({ showQuickReplyImpersonate: show }),
      setUserQuickReplyActions: (actions) => set({ userQuickReplyActions: normalizeUserQuickReplyActions(actions) }),
      setImpersonatePromptTemplate: (template) => set({ impersonatePromptTemplate: template }),
      setImpersonateCyoaChoices: (enabled) => set({ impersonateCyoaChoices: enabled }),
      setImpersonatePresetId: (presetId) => set({ impersonatePresetId: presetId }),
      setImpersonateConnectionId: (connectionId) => set({ impersonateConnectionId: connectionId }),
      setImpersonateBlockAgents: (block) => set({ impersonateBlockAgents: block }),

      // Actions — image generation
      setReviewImagePromptsBeforeSend: (review) => set({ reviewImagePromptsBeforeSend: review }),
      setImagePromptIncludeAppearances: (include) => set({ imagePromptIncludeAppearances: include }),
      setImagePromptFormat: (format) => set({ imagePromptFormat: format }),
      setImageStyleProfiles: (profiles) => set({ imageStyleProfiles: normalizeImageStyleProfileSettings(profiles) }),
      setImageStyleProfileId: (profileId) =>
        set((state) => ({
          imageStyleProfiles: normalizeImageStyleProfileSettings({
            ...state.imageStyleProfiles,
            defaultProfileId: profileId,
          }),
        })),
      setImageBackgroundDimensions: (width, height) =>
        set({
          imageBackgroundWidth: clampImageDimension(width),
          imageBackgroundHeight: clampImageDimension(height),
        }),
      setImagePortraitDimensions: (width, height) =>
        set({
          imagePortraitWidth: clampImageDimension(width),
          imagePortraitHeight: clampImageDimension(height),
        }),
      setImageSelfieDimensions: (width, height) =>
        set({
          imageSelfieWidth: clampImageDimension(width),
          imageSelfieHeight: clampImageDimension(height),
        }),

      // Actions — roleplay visuals & sound
      setRoleplayAvatarStyle: (style) => set({ roleplayAvatarStyle: style }),
      setRoleplayAvatarScale: (scale) =>
        set({ roleplayAvatarScale: clampNumber(scale, ROLEPLAY_AVATAR_SCALE_MIN, ROLEPLAY_AVATAR_SCALE_MAX, 1) }),
      setRoleplaySpriteScale: (scale) =>
        set({ roleplaySpriteScale: clampNumber(scale, ROLEPLAY_SPRITE_SCALE_MIN, ROLEPLAY_SPRITE_SCALE_MAX, 1) }),
      setWeatherEffects: (enabled) => set({ weatherEffects: enabled }),
      setRoleplaySceneSound: (enabled) => set({ roleplaySceneSound: enabled }),
      setSceneAmbientVolume: (volume) => set({ sceneAmbientVolume: clampNumber(volume, 0, 1, 0.35) }),
      setSceneEffectsVolume: (volume) => set({ sceneEffectsVolume: clampNumber(volume, 0, 1, 0.6) }),

      // Actions — tracker panel
      setTrackerPanelEnabled: (enabled) =>
        set((state) => ({
          trackerPanelEnabled: enabled,
          trackerPanelOpen: enabled ? state.trackerPanelOpen : false,
        })),
      setTrackerPanelOpen: (open) =>
        set((state) => ({
          trackerPanelOpen: state.trackerPanelEnabled ? open : false,
        })),
      toggleTrackerPanel: () =>
        set((state) => ({
          trackerPanelOpen: state.trackerPanelEnabled ? !state.trackerPanelOpen : false,
        })),
      setTrackerPanelSide: (side) => set({ trackerPanelSide: side }),
      setTrackerPanelSizeProfile: (profile) =>
        set({ trackerPanelSizeProfile: normalizeTrackerPanelSizeProfile(profile) }),
      setTrackerPanelHideHudWidgets: (hidden) => set({ trackerPanelHideHudWidgets: hidden }),
      setTrackerPanelUseExpressionSprites: (enabled) => set({ trackerPanelUseExpressionSprites: enabled }),
      setTrackerPanelThoughtBubbleDisplay: (display) =>
        set({ trackerPanelThoughtBubbleDisplay: normalizeTrackerThoughtBubbleDisplay(display) }),
      setTrackerPanelDockedThoughtsAlwaysVisible: (visible) =>
        set({ trackerPanelDockedThoughtsAlwaysVisible: visible }),
      setTrackerTemperatureUnit: (unit) => set({ trackerTemperatureUnit: normalizeTrackerTemperatureUnit(unit) }),
      toggleTrackerPanelSectionCollapsed: (section) =>
        set((state) => {
          const next = { ...state.trackerPanelCollapsedSections };
          if (next[section]) {
            delete next[section];
          } else {
            next[section] = true;
          }
          return { trackerPanelCollapsedSections: next };
        }),
      setTrackerPanelSectionOrder: (order) =>
        set({ trackerPanelSectionOrder: normalizeTrackerPanelSectionOrder(order) }),

      // Actions — echo chamber
      setEchoChamberOpen: (open, chatId) => set((state) => updateEchoChamberState(state, open, chatId)),
      toggleEchoChamber: (chatId) => set((state) => updateEchoChamberState(state, !state.echoChamberOpen, chatId)),
      setEchoChamberSide: (side) => set({ echoChamberSide: side }),

      // Actions — music player widget
      setMusicPlayerMobileWidgetCollapsed: (collapsed) => set({ musicPlayerMobileWidgetCollapsed: collapsed }),
      setMusicPlayerMobileWidgetPosition: (position) =>
        set({
          musicPlayerMobileWidgetPosition: {
            x: Number.isFinite(position.x) ? Math.max(8, Math.round(position.x)) : 16,
            y: Number.isFinite(position.y) ? Math.max(8, Math.round(position.y)) : 96,
          },
        }),

      // Actions — notifications & sounds
      setConvoNotificationSound: (enabled) => set({ convoNotificationSound: enabled }),
      setRpNotificationSound: (enabled) => set({ rpNotificationSound: enabled }),
      setNotificationSound: (sound) => set({ notificationSound: normalizeNotificationSoundId(sound) }),
      setCustomNotificationSound: (sound) => set({ customNotificationSound: normalizeCustomNotificationSound(sound) }),
      setTextBlipMode: (mode) => set({ textBlipMode: normalizeTextBlipMode(mode) }),
      setCustomTextBlipSound: (sound) => set({ customTextBlipSound: normalizeCustomTextBlipSound(sound) }),
      setConversationBrowserNotifications: (enabled) => set({ conversationBrowserNotifications: enabled }),

      // Actions — summary popover
      setSummaryPopoverSettings: (patch) =>
        set((state) => ({
          summaryPopoverSettings: normalizeSummaryPopoverSettings({
            ...state.summaryPopoverSettings,
            ...patch,
          }),
        })),

      // Actions — user presence & misc
      setUserStatus: (status) =>
        set((state) => ({
          userStatus: state.userStatusManual === "dnd" ? "dnd" : status === "dnd" ? "active" : status,
        })),
      setUserStatusManual: (status) =>
        set({
          userStatusManual: status === "dnd" ? "dnd" : "active",
          userStatus: status,
        }),
      setUserActivity: (activity) => set({ userActivity: activity.slice(0, 120) }),
      setDebugMode: (enabled) => set({ debugMode: enabled }),
      setHasCompletedOnboarding: (completed) => set({ hasCompletedOnboarding: completed }),
      setOnboardingTourOpen: (open) => set({ onboardingTourOpen: open }),
      dismissLinkApiBanner: () => set({ linkApiBannerDismissed: true }),
      setRemoteRuntimeUrl: (url) => set({ remoteRuntimeUrl: url.trim() }),

      // Actions — trance
      setTranceViewMode: (mode) => set({ tranceViewMode: mode }),
      setTranceBackdrop: (backdrop) => set({ tranceBackdrop: backdrop }),
      setTranceVoice: (voice) => set({ tranceVoice: voice }),
      setTrancePace: (pace) => set({ trancePace: pace }),
      setTranceButtonWords: (words) => set({ tranceButtonWords: words }),
      setTranceAmbience: (ambience) => set({ tranceAmbience: ambience }),
      setTranceAmbienceVolume: (volume) => set({ tranceAmbienceVolume: clampNumber(volume, 0, 1, 0.5) }),
    }),
    {
      name: UI_STORE_NAME,
      version: UI_STORE_VERSION,
      storage: createDebouncedUiStorage<Partial<UIState>>(),
      migrate: migrateUiState,
      partialize: partializeUiState,
    },
  ),
);
