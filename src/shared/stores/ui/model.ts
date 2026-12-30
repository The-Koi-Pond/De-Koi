import type { ImageStyleProfileSettings } from "../../../engine/generation/image-style-profile-settings";
import type { QuoteFormat } from "../../lib/dialogue-quotes";
import type { CustomNotificationSound, NotificationSoundId } from "../../lib/notification-sound";
import { normalizeTemperatureUnit, type TemperatureUnit } from "../../lib/temperature-units";
import type { CustomTextBlipSound, TextBlipMode } from "../../lib/text-blip-sound";

export type { QuoteFormat, TextBlipMode };

export const TRANCE_VIEW_MODES = ["progressive", "full", "focus"] as const;
export const TRANCE_BACKDROPS = ["drift", "breathe", "spiral", "plain"] as const;
export const TRANCE_VOICE_MODES = ["off", "read-along", "eyes-closed"] as const;
export const TRANCE_PACES = ["press", "auto"] as const;
export const TRANCE_BUTTON_WORDS = ["quiet", "affirming"] as const;
export const TRANCE_AMBIENCES = ["auto", "rain", "ocean", "wind", "chimes", "pad", "binaural", "off"] as const;

export type TranceViewMode = (typeof TRANCE_VIEW_MODES)[number];
export type TranceBackdrop = (typeof TRANCE_BACKDROPS)[number];
export type TranceVoiceMode = (typeof TRANCE_VOICE_MODES)[number];
export type TrancePace = (typeof TRANCE_PACES)[number];
export type TranceButtonWords = (typeof TRANCE_BUTTON_WORDS)[number];
export type TranceAmbience = (typeof TRANCE_AMBIENCES)[number];
export type TranceSoundscape = Exclude<TranceAmbience, "auto" | "off">;

export type Panel =
  | "chat"
  | "bot-browser"
  | "characters"
  | "lorebooks"
  | "presets"
  | "connections"
  | "agents"
  | "personas"
  | "gallery"
  | "settings"
  | "help";

export type FontSize = 12 | 14 | 16 | 17 | 19 | 22;
export type VisualTheme = "default" | "pond" | "sillytavern";
export type HudPosition = "top" | "left" | "right";
export type TrackerPanelSide = "left" | "right";
export type TrackerThoughtBubbleDisplay = "inline" | "floating";
export type ImagePromptFormat = "descriptive" | "tags";
export type TrackerTemperatureUnit = TemperatureUnit;

export const TRACKER_PANEL_SIZE_PROFILES = ["compact", "standard", "expanded"] as const;
export type TrackerPanelSizeProfile = (typeof TRACKER_PANEL_SIZE_PROFILES)[number];

export const TRACKER_DATA_PANEL_SECTIONS = ["world", "persona", "characters", "quests", "custom"] as const;
export type TrackerDataPanelSection = (typeof TRACKER_DATA_PANEL_SECTIONS)[number];

export type EchoChamberSide = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type UserStatus = "active" | "idle" | "dnd";
export type RoleplayAvatarStyle = "none" | "circles" | "rectangles" | "panel";
export type ConversationMessageStyle = "classic" | "bubble";
export type SummaryPopoverSourceMode = "all" | "last" | "range";
export type QuickReplyActionScope = "global" | "mode" | "chat";
export type QuickReplyModeScope = "conversation" | "roleplay";

export const QUICK_REPLY_ICON_IDS = [
  "file-text",
  "wand",
  "user-check",
  "message-circle",
  "scroll-text",
  "bookmark",
  "zap",
  "dices",
] as const;
export type QuickReplyIconId = (typeof QUICK_REPLY_ICON_IDS)[number];

export interface UserQuickReplyActionConfig {
  id: string;
  label: string;
  iconId: QuickReplyIconId;
  commandTemplate: string;
  includeDraft: boolean;
  scope: QuickReplyActionScope;
  mode?: QuickReplyModeScope;
  chatId?: string;
  enabled: boolean;
}

export const APP_LANGUAGE_OPTIONS = [{ id: "en", label: "English" }] as const;
export type AppLanguage = (typeof APP_LANGUAGE_OPTIONS)[number]["id"];

export const CONVERSATION_MESSAGE_STYLE_OPTIONS: ReadonlyArray<{
  id: ConversationMessageStyle;
  label: string;
  description: string;
}> = [
  { id: "classic", label: "Classic", description: "Linear message rows" },
  { id: "bubble", label: "Bubbles", description: "Messenger-style chat bubbles" },
];

export const SIDEBAR_WIDTH_DEFAULT = 320;
export const RIGHT_PANEL_WIDTH_DEFAULT = 320;
export const SIDEBAR_WIDTH_MIN = 280;
export const SIDEBAR_WIDTH_MAX = 520;
export const RIGHT_PANEL_WIDTH_MIN = 280;
export const RIGHT_PANEL_WIDTH_MAX = 520;
export const IMAGE_DIMENSION_MIN = 64;
export const IMAGE_DIMENSION_MAX = 4096;
export const ROLEPLAY_AVATAR_SCALE_MIN = 0.75;
export const ROLEPLAY_AVATAR_SCALE_MAX = 2.5;
export const ROLEPLAY_SPRITE_SCALE_MIN = 0.5;
export const ROLEPLAY_SPRITE_SCALE_MAX = 1.75;

interface SummaryPopoverSettings {
  sourceMode: SummaryPopoverSourceMode;
  contextSize: number | null;
  rangeStart: number | null;
  rangeEnd: number | null;
  hideSummarizedMessages: boolean;
  collapseHiddenMessages: boolean;
}

export const DEFAULT_SUMMARY_POPOVER_SETTINGS: SummaryPopoverSettings = {
  sourceMode: "all",
  contextSize: null,
  rangeStart: null,
  rangeEnd: null,
  hideSummarizedMessages: false,
  collapseHiddenMessages: false,
};

export const CLEARED_DETAIL_IDS = {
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
} as const;

type ConvoGradient = {
  dark: { from: string; to: string };
  light: { from: string; to: string };
};

type CharacterDetailDestination = "memories" | null;

export interface UIState {
  // Layout & panels
  sidebarOpen: boolean;
  sidebarWidth: number;
  rightPanelOpen: boolean;
  rightPanel: Panel;
  rightPanelWidth: number;
  settingsTab: string;
  pendingSettingsDestination: string | null;
  centerCompact: boolean;
  mobileChatToolsOpen: boolean;

  // Modals & full-page detail routes
  modal: { type: string; props?: Record<string, unknown> } | null;
  characterDetailId: string | null;
  characterDetailDestination: CharacterDetailDestination;
  lorebookDetailId: string | null;
  lorebookEntryDetailId: string | null;
  presetDetailId: string | null;
  connectionDetailId: string | null;
  agentDetailId: string | null;
  toolDetailId: string | null;
  personaDetailId: string | null;
  regexDetailId: string | null;
  characterLibraryOpen: boolean;
  botBrowserOpen: boolean;
  editorDirty: boolean;
  mobileDetailOriginPanel: Panel | null;

  // Appearance & typography
  theme: "dark" | "light";
  followSystemTheme: boolean;
  visualTheme: VisualTheme;
  language: AppLanguage;
  fontSize: FontSize;
  fontFamily: string;
  chatFontSize: number;
  chatFontColor: string;
  chatFontOpacity: number;
  narrationOpacity: number;
  textStrokeWidth: number;
  textStrokeColor: string;
  convoGradient: ConvoGradient;
  chatBackground: string | null;
  chatBackgroundBlur: number;

  // Chat behavior & presentation
  enableStreaming: boolean;
  streamingSpeed: number;
  enterToSendRP: boolean;
  enterToSendConvo: boolean;
  confirmBeforeDelete: boolean;
  messagesPerPage: number;
  messageGrouping: boolean;
  conversationMessageStyle: ConversationMessageStyle;
  showTimestamps: boolean;
  showModelName: boolean;
  showTokenUsage: boolean;
  showMessageNumbers: boolean;
  showMemoryRecallIndicators: boolean;
  automaticMemoryCaptureNotifications: boolean;
  quoteFormat: QuoteFormat;
  trimIncompleteModelOutput: boolean;
  speechToTextEnabled: boolean;
  intuitiveSwipeNavigation: boolean;
  intuitiveSwipeRerollLatest: boolean;
  editLastMessageOnArrowUp: boolean;
  editMessagesOnDoubleClick: boolean;
  guideGenerations: boolean;
  scheduleGenerationPreferences: string;
  customConversationPrompt: string | null;

  // Quick replies & impersonate
  showQuickRepliesMenu: boolean;
  showQuickReplyPostOnly: boolean;
  showQuickReplyGuide: boolean;
  showQuickReplyImpersonate: boolean;
  userQuickReplyActions: UserQuickReplyActionConfig[];
  impersonatePromptTemplate: string;
  impersonateCyoaChoices: boolean;
  impersonatePresetId: string | null;
  impersonateConnectionId: string | null;
  impersonateBlockAgents: boolean;

  // Image generation settings
  reviewImagePromptsBeforeSend: boolean;
  imagePromptIncludeAppearances: boolean;
  imagePromptFormat: ImagePromptFormat;
  imageStyleProfiles: ImageStyleProfileSettings;
  imageBackgroundWidth: number;
  imageBackgroundHeight: number;
  imagePortraitWidth: number;
  imagePortraitHeight: number;
  imageSelfieWidth: number;
  imageSelfieHeight: number;

  // Roleplay visuals & sound
  roleplayAvatarStyle: RoleplayAvatarStyle;
  roleplayAvatarScale: number;
  roleplaySpriteScale: number;
  weatherEffects: boolean;
  roleplaySceneSound: boolean;
  sceneAmbientVolume: number;
  sceneEffectsVolume: number;

  // Tracker panel
  trackerPanelEnabled: boolean;
  trackerPanelOpen: boolean;
  trackerPanelSide: TrackerPanelSide;
  trackerPanelSizeProfile: TrackerPanelSizeProfile;
  trackerPanelHideHudWidgets: boolean;
  trackerPanelUseExpressionSprites: boolean;
  trackerPanelThoughtBubbleDisplay: TrackerThoughtBubbleDisplay;
  trackerPanelDockedThoughtsAlwaysVisible: boolean;
  trackerTemperatureUnit: TrackerTemperatureUnit;
  trackerPanelCollapsedSections: Partial<Record<TrackerDataPanelSection, boolean>>;
  trackerPanelSectionOrder: TrackerDataPanelSection[];

  // Echo chamber
  echoChamberOpen: boolean;
  echoChamberSide: EchoChamberSide;
  echoChamberDismissedChatIds: Record<string, boolean>;

  // Music player widget
  musicPlayerEnabled?: boolean;
  musicPlayerMobileWidgetCollapsed: boolean;
  musicPlayerMobileWidgetPosition: { x: number; y: number };

  // Notifications & sounds
  convoNotificationSound: boolean;
  rpNotificationSound: boolean;
  notificationSound: NotificationSoundId;
  customNotificationSound: CustomNotificationSound | null;
  textBlipMode: TextBlipMode;
  customTextBlipSound: CustomTextBlipSound | null;
  conversationBrowserNotifications: boolean;

  // Summary popover
  summaryPopoverSettings: SummaryPopoverSettings;

  // User presence & misc
  userStatus: UserStatus;
  userStatusManual: "active" | "dnd";
  userActivity: string;
  debugMode: boolean;
  hasCompletedOnboarding: boolean;
  onboardingTourOpen: boolean;
  linkApiBannerDismissed: boolean;
  remoteRuntimeUrl: string;

  // Trance preferences
  tranceViewMode: TranceViewMode;
  tranceBackdrop: TranceBackdrop;
  tranceVoice: TranceVoiceMode;
  trancePace: TrancePace;
  tranceButtonWords: TranceButtonWords;
  tranceAmbience: TranceAmbience;
  tranceAmbienceVolume: number;

  // Actions — layout & panels
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  setSidebarWidth: (width: number) => void;
  setRightPanelWidth: (width: number) => void;
  openRightPanel: (panel: Panel) => void;
  closeRightPanel: () => void;
  setSettingsTab: (tab: string) => void;
  setPendingSettingsDestination: (destination: string | null) => void;
  setCenterCompact: (compact: boolean) => void;
  setMobileChatToolsOpen: (open: boolean) => void;

  // Actions — modals & detail routes
  openModal: (type: string, props?: Record<string, unknown>) => void;
  closeModal: () => void;
  openCharacterDetail: (id: string, destination?: CharacterDetailDestination) => void;
  closeCharacterDetail: () => void;
  clearCharacterDetailDestination: () => void;
  openCharacterLibrary: () => void;
  closeCharacterLibrary: () => void;
  openBotBrowser: () => void;
  closeBotBrowser: () => void;
  openLorebookDetail: (id: string) => void;
  openLorebookEntryDetail: (lorebookId: string, entryId: string) => void;
  clearLorebookEntryDetail: () => void;
  closeLorebookDetail: () => void;
  openPresetDetail: (id: string) => void;
  closePresetDetail: () => void;
  openConnectionDetail: (id: string) => void;
  closeConnectionDetail: () => void;
  openAgentDetail: (id: string) => void;
  closeAgentDetail: () => void;
  openToolDetail: (id: string) => void;
  closeToolDetail: () => void;
  openPersonaDetail: (id: string) => void;
  closePersonaDetail: () => void;
  openRegexDetail: (id: string) => void;
  closeRegexDetail: () => void;
  setEditorDirty: (dirty: boolean) => void;
  hasAnyDetailOpen: () => boolean;
  closeAllDetails: () => void;

  // Actions — appearance & typography
  setTheme: (theme: "dark" | "light") => void;
  setFollowSystemTheme: (follow: boolean) => void;
  setVisualTheme: (visualTheme: VisualTheme) => void;
  setLanguage: (language: AppLanguage) => void;
  setFontSize: (fontSize: FontSize) => void;
  setFontFamily: (fontFamily: string) => void;
  setChatFontSize: (size: number) => void;
  setChatFontColor: (color: string) => void;
  setChatFontOpacity: (opacity: number) => void;
  setNarrationOpacity: (opacity: number) => void;
  setTextStrokeWidth: (width: number) => void;
  setTextStrokeColor: (color: string) => void;
  setConvoGradientField: (scheme: "dark" | "light", field: "from" | "to", value: string) => void;
  setChatBackground: (url: string | null) => void;
  setChatBackgroundBlur: (blur: number) => void;

  // Actions — chat behavior & presentation
  setEnableStreaming: (enabled: boolean) => void;
  setStreamingSpeed: (speed: number) => void;
  setEnterToSendRP: (enabled: boolean) => void;
  setEnterToSendConvo: (enabled: boolean) => void;
  setConfirmBeforeDelete: (enabled: boolean) => void;
  setMessagesPerPage: (count: number) => void;
  setMessageGrouping: (enabled: boolean) => void;
  setConversationMessageStyle: (style: ConversationMessageStyle) => void;
  setShowTimestamps: (show: boolean) => void;
  setShowModelName: (show: boolean) => void;
  setShowTokenUsage: (show: boolean) => void;
  setShowMessageNumbers: (show: boolean) => void;
  setShowMemoryRecallIndicators: (show: boolean) => void;
  setAutomaticMemoryCaptureNotifications: (enabled: boolean) => void;
  setQuoteFormat: (format: QuoteFormat) => void;
  setTrimIncompleteModelOutput: (enabled: boolean) => void;
  setSpeechToTextEnabled: (enabled: boolean) => void;
  setIntuitiveSwipeNavigation: (enabled: boolean) => void;
  setIntuitiveSwipeRerollLatest: (enabled: boolean) => void;
  setEditLastMessageOnArrowUp: (enabled: boolean) => void;
  setEditMessagesOnDoubleClick: (enabled: boolean) => void;
  setGuideGenerations: (enabled: boolean) => void;
  setScheduleGenerationPreferences: (preferences: string) => void;
  setCustomConversationPrompt: (prompt: string | null) => void;

  // Actions — quick replies & impersonate
  setShowQuickRepliesMenu: (show: boolean) => void;
  setShowQuickReplyPostOnly: (show: boolean) => void;
  setShowQuickReplyGuide: (show: boolean) => void;
  setShowQuickReplyImpersonate: (show: boolean) => void;
  setUserQuickReplyActions: (actions: UserQuickReplyActionConfig[]) => void;
  setImpersonatePromptTemplate: (template: string) => void;
  setImpersonateCyoaChoices: (enabled: boolean) => void;
  setImpersonatePresetId: (presetId: string | null) => void;
  setImpersonateConnectionId: (connectionId: string | null) => void;
  setImpersonateBlockAgents: (block: boolean) => void;

  // Actions — image generation
  setReviewImagePromptsBeforeSend: (review: boolean) => void;
  setImagePromptIncludeAppearances: (include: boolean) => void;
  setImagePromptFormat: (format: ImagePromptFormat) => void;
  setImageStyleProfiles: (profiles: ImageStyleProfileSettings) => void;
  setImageStyleProfileId: (profileId: string) => void;
  setImageBackgroundDimensions: (width: number, height: number) => void;
  setImagePortraitDimensions: (width: number, height: number) => void;
  setImageSelfieDimensions: (width: number, height: number) => void;

  // Actions — roleplay visuals & sound
  setRoleplayAvatarStyle: (style: RoleplayAvatarStyle) => void;
  setRoleplayAvatarScale: (scale: number) => void;
  setRoleplaySpriteScale: (scale: number) => void;
  setWeatherEffects: (enabled: boolean) => void;
  setRoleplaySceneSound: (enabled: boolean) => void;
  setSceneAmbientVolume: (volume: number) => void;
  setSceneEffectsVolume: (volume: number) => void;

  // Actions — tracker panel
  setTrackerPanelEnabled: (enabled: boolean) => void;
  setTrackerPanelOpen: (open: boolean) => void;
  toggleTrackerPanel: () => void;
  setTrackerPanelSide: (side: TrackerPanelSide) => void;
  setTrackerPanelSizeProfile: (profile: TrackerPanelSizeProfile) => void;
  setTrackerPanelHideHudWidgets: (hidden: boolean) => void;
  setTrackerPanelUseExpressionSprites: (enabled: boolean) => void;
  setTrackerPanelThoughtBubbleDisplay: (display: TrackerThoughtBubbleDisplay) => void;
  setTrackerPanelDockedThoughtsAlwaysVisible: (visible: boolean) => void;
  setTrackerTemperatureUnit: (unit: TrackerTemperatureUnit) => void;
  toggleTrackerPanelSectionCollapsed: (section: TrackerDataPanelSection) => void;
  setTrackerPanelSectionOrder: (order: TrackerDataPanelSection[]) => void;

  // Actions — echo chamber
  setEchoChamberOpen: (open: boolean, chatId?: string | null) => void;
  toggleEchoChamber: (chatId?: string | null) => void;
  setEchoChamberSide: (side: EchoChamberSide) => void;

  // Actions — music player widget
  setMusicPlayerMobileWidgetCollapsed: (collapsed: boolean) => void;
  setMusicPlayerMobileWidgetPosition: (position: { x: number; y: number }) => void;

  // Actions — notifications & sounds
  setConvoNotificationSound: (enabled: boolean) => void;
  setRpNotificationSound: (enabled: boolean) => void;
  setNotificationSound: (sound: NotificationSoundId) => void;
  setCustomNotificationSound: (sound: CustomNotificationSound | null) => void;
  setTextBlipMode: (mode: TextBlipMode) => void;
  setCustomTextBlipSound: (sound: CustomTextBlipSound | null) => void;
  setConversationBrowserNotifications: (enabled: boolean) => void;

  // Actions — summary popover
  setSummaryPopoverSettings: (patch: Partial<SummaryPopoverSettings>) => void;

  // Actions — user presence & misc
  setUserStatus: (status: UserStatus) => void;
  setUserStatusManual: (status: UserStatus) => void;
  setUserActivity: (activity: string) => void;
  setDebugMode: (enabled: boolean) => void;
  setHasCompletedOnboarding: (completed: boolean) => void;
  setOnboardingTourOpen: (open: boolean) => void;
  dismissLinkApiBanner: () => void;
  setRemoteRuntimeUrl: (url: string) => void;

  // Actions — trance
  setTranceViewMode: (mode: TranceViewMode) => void;
  setTranceBackdrop: (backdrop: TranceBackdrop) => void;
  setTranceVoice: (voice: TranceVoiceMode) => void;
  setTrancePace: (pace: TrancePace) => void;
  setTranceButtonWords: (words: TranceButtonWords) => void;
  setTranceAmbience: (ambience: TranceAmbience) => void;
  setTranceAmbienceVolume: (volume: number) => void;
}

export type FullPageRoutePatch = Partial<
  Pick<
    UIState,
    | "characterDetailId"
    | "characterDetailDestination"
    | "lorebookDetailId"
    | "lorebookEntryDetailId"
    | "presetDetailId"
    | "connectionDetailId"
    | "agentDetailId"
    | "toolDetailId"
    | "personaDetailId"
    | "regexDetailId"
    | "characterLibraryOpen"
    | "botBrowserOpen"
    | "rightPanelOpen"
    | "rightPanel"
    | "editorDirty"
    | "mobileDetailOriginPanel"
  >
>;

const TRACKER_PANEL_PROFILE_WIDTHS: Record<TrackerPanelSizeProfile, number> = {
  compact: 280,
  standard: 340,
  expanded: 420,
};

const QUICK_REPLY_MAX_ITEMS = 24;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMobileViewport(): boolean {
  return typeof window !== "undefined" && window.innerWidth < 768;
}

export function clampImageDimension(value: number): number {
  const rounded = Number.isFinite(value) ? Math.round(value) : 0;
  return Math.max(IMAGE_DIMENSION_MIN, Math.min(IMAGE_DIMENSION_MAX, rounded));
}

export function getTrackerPanelWidthForProfile(profile: TrackerPanelSizeProfile): number {
  return TRACKER_PANEL_PROFILE_WIDTHS[profile];
}

export function normalizeTrackerPanelSizeProfile(value: unknown, legacyWidth?: unknown): TrackerPanelSizeProfile {
  if (typeof value === "string" && (TRACKER_PANEL_SIZE_PROFILES as readonly string[]).includes(value)) {
    return value as TrackerPanelSizeProfile;
  }
  if (typeof legacyWidth === "number" && Number.isFinite(legacyWidth)) {
    const clamped = Math.max(280, Math.min(420, legacyWidth));
    if (clamped <= 300) return "compact";
    if (clamped >= 380) return "expanded";
  }
  return "standard";
}

export function normalizeTrackerThoughtBubbleDisplay(value: unknown): TrackerThoughtBubbleDisplay {
  return value === "floating" ? "floating" : "inline";
}

export function normalizeTrackerTemperatureUnit(value: unknown): TrackerTemperatureUnit {
  return normalizeTemperatureUnit(value);
}

export function normalizeTextBlipMode(value: unknown): TextBlipMode {
  return value === "default" || value === "custom" ? value : "off";
}

export function normalizeConversationMessageStyle(value: unknown): ConversationMessageStyle {
  return value === "bubble" ? "bubble" : "classic";
}

export function normalizeTrackerPanelCollapsedSections(
  value: unknown,
): Partial<Record<TrackerDataPanelSection, boolean>> {
  const normalized: Partial<Record<TrackerDataPanelSection, boolean>> = {};
  if (!isPlainRecord(value)) return normalized;
  for (const section of TRACKER_DATA_PANEL_SECTIONS) {
    if (value[section] === true) {
      normalized[section] = true;
    }
  }
  return normalized;
}

export function normalizeTrackerPanelSectionOrder(value: unknown): TrackerDataPanelSection[] {
  const seen = new Set<TrackerDataPanelSection>();
  const ordered: TrackerDataPanelSection[] = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      if (
        typeof item === "string" &&
        (TRACKER_DATA_PANEL_SECTIONS as readonly string[]).includes(item) &&
        !seen.has(item as TrackerDataPanelSection)
      ) {
        const section = item as TrackerDataPanelSection;
        seen.add(section);
        ordered.push(section);
      }
    }
  }
  for (const section of TRACKER_DATA_PANEL_SECTIONS) {
    if (!seen.has(section)) {
      ordered.push(section);
    }
  }
  return ordered;
}

function readPositiveIntOrNull(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) return null;
  return Math.round(value);
}

export function normalizeSummaryPopoverSettings(value: unknown): SummaryPopoverSettings {
  if (!isPlainRecord(value)) {
    return { ...DEFAULT_SUMMARY_POPOVER_SETTINGS };
  }
  const sourceMode: SummaryPopoverSourceMode =
    value.sourceMode === "all" || value.sourceMode === "last" || value.sourceMode === "range"
      ? value.sourceMode
      : DEFAULT_SUMMARY_POPOVER_SETTINGS.sourceMode;
  const hideSummarizedMessages =
    typeof value.hideSummarizedMessages === "boolean"
      ? value.hideSummarizedMessages
      : typeof value.hideSummarisedMessages === "boolean"
        ? value.hideSummarisedMessages
        : DEFAULT_SUMMARY_POPOVER_SETTINGS.hideSummarizedMessages;
  const collapseHiddenMessages =
    typeof value.collapseHiddenMessages === "boolean"
      ? value.collapseHiddenMessages
      : DEFAULT_SUMMARY_POPOVER_SETTINGS.collapseHiddenMessages;

  return {
    sourceMode,
    contextSize: readPositiveIntOrNull(value.contextSize),
    rangeStart: readPositiveIntOrNull(value.rangeStart),
    rangeEnd: readPositiveIntOrNull(value.rangeEnd),
    hideSummarizedMessages,
    collapseHiddenMessages,
  };
}

export function normalizeUserQuickReplyActions(value: unknown): UserQuickReplyActionConfig[] {
  if (!Array.isArray(value)) return [];
  const seenIds = new Set<string>();
  const normalized: UserQuickReplyActionConfig[] = [];

  for (const entry of value) {
    if (normalized.length >= QUICK_REPLY_MAX_ITEMS) break;
    if (!isPlainRecord(entry)) continue;

    const id = typeof entry.id === "string" ? entry.id.trim().slice(0, 80) : "";
    const label = typeof entry.label === "string" ? entry.label.trim().slice(0, 24) : "";
    const commandTemplate = typeof entry.commandTemplate === "string" ? entry.commandTemplate.trim().slice(0, 500) : "";
    if (!id || !label || !commandTemplate || seenIds.has(id)) continue;

    const iconId: QuickReplyIconId =
      typeof entry.iconId === "string" && (QUICK_REPLY_ICON_IDS as readonly string[]).includes(entry.iconId)
        ? (entry.iconId as QuickReplyIconId)
        : "wand";
    const scope: QuickReplyActionScope =
      entry.scope === "global" || entry.scope === "mode" || entry.scope === "chat" ? entry.scope : "global";
    const includeDraft = entry.includeDraft === true;
    const enabled = entry.enabled !== false;

    if (scope === "mode") {
      const mode: QuickReplyModeScope | undefined =
        entry.mode === "conversation" || entry.mode === "roleplay" ? entry.mode : undefined;
      if (!mode) continue;
      normalized.push({ id, label, iconId, commandTemplate, includeDraft, scope, mode, enabled });
    } else if (scope === "chat") {
      const chatId = typeof entry.chatId === "string" ? entry.chatId.trim() : "";
      if (!chatId) continue;
      normalized.push({ id, label, iconId, commandTemplate, includeDraft, scope, chatId, enabled });
    } else {
      normalized.push({ id, label, iconId, commandTemplate, includeDraft, scope, enabled });
    }

    seenIds.add(id);
  }

  return normalized;
}

export function mobilePanelClosePatch(): Partial<Pick<UIState, "rightPanelOpen">> {
  return isMobileViewport() ? { rightPanelOpen: false } : {};
}

export function openDetailRouteState(
  state: Pick<UIState, "rightPanelOpen" | "rightPanel" | "mobileDetailOriginPanel">,
  patch: FullPageRoutePatch,
): FullPageRoutePatch {
  const mobileOriginPatch: FullPageRoutePatch = isMobileViewport()
    ? {
        rightPanelOpen: false,
        mobileDetailOriginPanel: state.rightPanelOpen ? state.rightPanel : state.mobileDetailOriginPanel,
      }
    : {};

  return {
    ...CLEARED_DETAIL_IDS,
    ...patch,
    ...mobileOriginPatch,
  };
}

export function closeDetailRouteState(
  state: Pick<UIState, "mobileDetailOriginPanel">,
  patch: FullPageRoutePatch,
): FullPageRoutePatch {
  const restorePanel: FullPageRoutePatch =
    isMobileViewport() && state.mobileDetailOriginPanel
      ? {
          rightPanelOpen: true,
          rightPanel: state.mobileDetailOriginPanel,
        }
      : {};

  return {
    ...patch,
    editorDirty: false,
    mobileDetailOriginPanel: null,
    ...restorePanel,
  };
}
