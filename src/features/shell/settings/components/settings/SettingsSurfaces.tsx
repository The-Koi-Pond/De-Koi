import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  Code2,
  Download,
  ExternalLink,
  FolderOpen,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Palette,
  Pencil,
  Plus,
  Power,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  Sparkles,
  Trash2,
  Type,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { isInjectableExtensionCss, isInjectableThemeCss } from "../../../../../engine/contracts/customization-content";
import { extensionCompatibilityStatus } from "../../../../../engine/contracts/extension-compatibility";
import type { InstalledExtension } from "../../../../../engine/contracts/types/extension";
import type { Theme } from "../../../../../engine/contracts/types/theme";
import {
  findImageStyleProfile,
  normalizeImageStyleProfileSettings,
  type ImagePromptDedupeStrength,
  type ImagePromptKind,
  type ImagePromptMode,
  type ImageStyleProfile,
} from "../../../../../engine/generation/image-style-profiles";
import { currentRuntimeConsentScope } from "../../../../../shared/api/customization-api";
import { openExternalUrl } from "../../../../../shared/api/external-link-api";
import { saveTextFileToUserSelectedLocation } from "../../../../../shared/api/file-save-api";
import { importApi } from "../../../../../shared/api/import-api";
import {
  checkRemoteRuntimeHealth,
  readAdminSecretStorage,
  writeAdminSecretStorage,
} from "../../../../../shared/api/remote-runtime";
import { fontsApi } from "../../../../../shared/api/settings-assets-api";
import { storageApi } from "../../../../../shared/api/storage-api";
import {
  canOpenUpdateRelease,
  formatUpdateIdentity,
  openUpdateRelease,
  updatesApi,
  type UpdateCheckResponse,
} from "../../../../../shared/api/updates-api";
import { DraftNumberInput } from "../../../../../shared/components/ui/DraftNumberInput";
import { HelpTooltip } from "../../../../../shared/components/ui/HelpTooltip";
import { useMutation } from "../../../../../shared/hooks/use-mutation";
import { chatBackgroundUrlToMetadata } from "../../../../../shared/lib/backgrounds";
import { forceRefreshSpa } from "../../../../../shared/lib/browser-runtime";
import { QUOTE_FORMATS, type QuoteFormat } from "../../../../../shared/lib/dialogue-quotes";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import {
  extensionConsentFingerprint,
  extensionDeviceConsentStore,
} from "../../../../../shared/lib/extension-device-consent";
import {
  buildImportedExtensionInput,
  extensionHasRunnableJavaScript,
} from "../../../../../shared/lib/extension-import";
import { cn } from "../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useSetupJourneyStore } from "../../../../../shared/stores/setup-journey.store";
import {
  APP_LANGUAGE_OPTIONS,
  IMAGE_DIMENSION_MAX,
  IMAGE_DIMENSION_MIN,
  useUIStore,
  type AppLanguage,
  type FontSize,
  type ImagePromptFormat,
  type RoleplayAvatarStyle,
  type VisualTheme,
} from "../../../../../shared/stores/ui.store";
import { offerCardLintReview } from "../../../../catalog/characters";
import { chatKeys, useUpdateChatMetadata } from "../../../../catalog/chats/index";
import { TrackerCardColorSettings } from "../../../../runtime/tracker/shell";
import { restoreSetupJourneyFocus } from "../../../onboarding/shell";
import { useExtensionDeviceActivation } from "../../hooks/use-extension-device-activation";
import {
  useCreateExtension,
  useDeleteExtension,
  useExtensionRetainedData,
  useExtensions,
  usePurgeRetainedExtensionData,
  useReconnectExtensionData,
  useUpdateExtension,
} from "../../hooks/use-extensions";
import { useCreateTheme, useDeleteTheme, useSetActiveTheme, useThemes, useUpdateTheme } from "../../hooks/use-themes";
import { fontManagementMode } from "../../lib/font-settings-actions";
import {
  initialRemoteRuntimeHealth,
  remoteRuntimeHealthDotTone,
  remoteRuntimeHealthErrorView,
  type RemoteRuntimeHealthView,
} from "../../lib/remote-runtime-settings-actions";
import {
  buildThemeSaveInput,
  findImportedThemeDuplicate,
  parseThemeImportText,
} from "../../lib/theme-settings-actions";
import { ProfileImportSection } from "../ProfileImportSection";
import { BackgroundPicker } from "./BackgroundPicker";
import { ChatBehaviorSettings } from "./ChatBehaviorSettings";
import { ChatPresentationSettings } from "./ChatPresentationSettings";
import { ExtensionActivationDialog } from "./ExtensionActivationDialog";
import { ExtensionRemovalDialog } from "./ExtensionRemovalDialog";
import { ImportButton } from "./ImportButton";
import { PromptOverridesEditor } from "./PromptOverridesEditor";
import { RoleplaySceneSoundSettings } from "./RoleplaySceneSoundSettings";
import { ConversationSoundSetting, ToggleSetting } from "./SettingControls";
import { ThemePreview } from "./ThemePreview";
import { TrackerPanelAppearanceDrawer } from "./TrackerPanelAppearanceDrawer";

type CustomFontFace = {
  filename: string;
  family: string;
  url?: string;
  absolutePath?: string;
  weight?: string;
  style?: string;
  unicodeRange?: string | null;
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const QUOTE_FORMAT_META: Record<QuoteFormat, { label: string; sample: string }> = {
  straight: { label: "Straight", sample: '"Hello", it\'s me.' },
  typographic: { label: "Typographic", sample: "“Hello,” it’s me." },
};

const IMAGE_PROMPT_MODE_OPTIONS: Array<{ value: ImagePromptMode; label: string }> = [
  { value: "natural", label: "Natural" },
  { value: "tagged", label: "Tagged" },
  { value: "danbooru", label: "Danbooru" },
  { value: "hybrid", label: "Hybrid" },
];

const IMAGE_DEDUPE_OPTIONS: Array<{ value: ImagePromptDedupeStrength; label: string }> = [
  { value: "light", label: "Light" },
  { value: "normal", label: "Normal" },
  { value: "strict", label: "Strict" },
];

const IMAGE_SUBJECT_TAG_FIELDS: Array<{ kind: ImagePromptKind; label: string }> = [
  { kind: "portrait", label: "Portrait" },
  { kind: "selfie", label: "Selfie" },
  { kind: "background", label: "Background" },
  { kind: "illustration", label: "Illustration" },
  { kind: "sprite", label: "Sprite" },
  { kind: "avatar", label: "Avatar" },
];

const VISUAL_STYLE_OPTIONS: Array<{ id: VisualTheme; label: string; description: string }> = [
  { id: "default", label: "Default (De-Koi)", description: "Classic balanced interface" },
  { id: "pond", label: "Pond (new look)", description: "Left rail with spacious layout" },
  { id: "sillytavern", label: "SillyTavern", description: "Compact tavern-inspired layout" },
];

const DISPLAY_SIZE_OPTIONS: Array<{ value: FontSize; label: string }> = [
  { value: 12, label: "Tiny (12px)" },
  { value: 14, label: "Small (14px)" },
  { value: 16, label: "Medium (16px)" },
  { value: 17, label: "Default (17px)" },
  { value: 19, label: "Large (19px)" },
  { value: 22, label: "Huge (22px)" },
];

const ROLEPLAY_AVATAR_OPTIONS: Array<{ id: RoleplayAvatarStyle; label: string; description: string }> = [
  { id: "none", label: "None", description: "Text only" },
  { id: "circles", label: "Circles", description: "Round portrait" },
  { id: "rectangles", label: "Rectangles", description: "Tall portrait" },
  { id: "panel", label: "Panel", description: "Side column" },
];

const DEFAULT_CONVO_GRADIENT = {
  dark: { from: "#0a0a0e", to: "#1c2133" },
  light: { from: "#f2eff7", to: "#eae6f0" },
} as const;

const STARTER_THEME_CSS = `/* Custom De-Koi theme overrides */
:root {
  /* --background: #0f172a; */
  /* --foreground: #f8fafc; */
  /* --card: #1e293b; */
  /* --primary: #f472b6; */
  /* --border: #334155; */
}
`;

const THEME_CSS_VARIABLES = [
  ["--background", "Main app background"],
  ["--foreground", "Primary text color"],
  ["--card", "Elevated panel and card surfaces"],
  ["--primary", "Primary accent and active highlight"],
  ["--primary-foreground", "Text on primary buttons"],
  ["--secondary", "Secondary fills and input surfaces"],
  ["--muted-foreground", "Secondary captions and labels"],
  ["--accent", "Hover and selection tint"],
  ["--border", "Dividers and outline borders"],
  ["--destructive", "Error and danger accents"],
] as const;

function isHexColor(value: string): boolean {
  return HEX_COLOR_RE.test(value.trim());
}

function sanitizeExportFilename(name: string, fallback: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || fallback;
}

function ImageDimensionRow({
  label,
  width,
  height,
  onCommit,
}: {
  label: string;
  width: number;
  height: number;
  onCommit: (nextWidth: number, nextHeight: number) => void;
}) {
  return (
    <div className="grid grid-cols-1 items-center gap-1.5 sm:grid-cols-[7.5rem_minmax(0,1fr)]">
      <span className="text-[0.6875rem] font-medium text-[var(--foreground)]">{label}</span>
      <div className="flex min-w-0 items-center gap-1.5">
        <DraftNumberInput
          value={width}
          min={IMAGE_DIMENSION_MIN}
          max={IMAGE_DIMENSION_MAX}
          selectOnFocus
          aria-label={`${label} width`}
          onCommit={(nextWidth) => onCommit(nextWidth, height)}
          className="min-w-0 flex-1 rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs tabular-nums text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
        />
        <span className="shrink-0 text-[0.6875rem] text-[var(--muted-foreground)]" aria-hidden="true">
          ×
        </span>
        <DraftNumberInput
          value={height}
          min={IMAGE_DIMENSION_MIN}
          max={IMAGE_DIMENSION_MAX}
          selectOnFocus
          aria-label={`${label} height`}
          onCommit={(nextHeight) => onCommit(width, nextHeight)}
          className="min-w-0 flex-1 rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs tabular-nums text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
        />
      </div>
    </div>
  );
}

export function GeneralSettings() {
  const language = useUIStore((s) => s.language);
  const setLanguage = useUIStore((s) => s.setLanguage);
  const enableStreaming = useUIStore((s) => s.enableStreaming);
  const setEnableStreaming = useUIStore((s) => s.setEnableStreaming);
  const streamingSpeed = useUIStore((s) => s.streamingSpeed);
  const setStreamingSpeed = useUIStore((s) => s.setStreamingSpeed);
  const enterToSendRP = useUIStore((s) => s.enterToSendRP);
  const setEnterToSendRP = useUIStore((s) => s.setEnterToSendRP);
  const enterToSendConvo = useUIStore((s) => s.enterToSendConvo);
  const setEnterToSendConvo = useUIStore((s) => s.setEnterToSendConvo);
  const confirmBeforeDelete = useUIStore((s) => s.confirmBeforeDelete);
  const setConfirmBeforeDelete = useUIStore((s) => s.setConfirmBeforeDelete);
  const messagesPerPage = useUIStore((s) => s.messagesPerPage);
  const setMessagesPerPage = useUIStore((s) => s.setMessagesPerPage);
  const quoteFormat = useUIStore((s) => s.quoteFormat);
  const setQuoteFormat = useUIStore((s) => s.setQuoteFormat);
  const trimIncompleteModelOutput = useUIStore((s) => s.trimIncompleteModelOutput);
  const setTrimIncompleteModelOutput = useUIStore((s) => s.setTrimIncompleteModelOutput);
  const speechToTextEnabled = useUIStore((s) => s.speechToTextEnabled);
  const setSpeechToTextEnabled = useUIStore((s) => s.setSpeechToTextEnabled);
  const intuitiveSwipeNavigation = useUIStore((s) => s.intuitiveSwipeNavigation);
  const setIntuitiveSwipeNavigation = useUIStore((s) => s.setIntuitiveSwipeNavigation);
  const intuitiveSwipeRerollLatest = useUIStore((s) => s.intuitiveSwipeRerollLatest);
  const setIntuitiveSwipeRerollLatest = useUIStore((s) => s.setIntuitiveSwipeRerollLatest);
  const editLastMessageOnArrowUp = useUIStore((s) => s.editLastMessageOnArrowUp);
  const setEditLastMessageOnArrowUp = useUIStore((s) => s.setEditLastMessageOnArrowUp);
  const editMessagesOnDoubleClick = useUIStore((s) => s.editMessagesOnDoubleClick);
  const setEditMessagesOnDoubleClick = useUIStore((s) => s.setEditMessagesOnDoubleClick);

  const reviewImagePromptsBeforeSend = useUIStore((s) => s.reviewImagePromptsBeforeSend);
  const setReviewImagePromptsBeforeSend = useUIStore((s) => s.setReviewImagePromptsBeforeSend);
  const imagePromptIncludeAppearances = useUIStore((s) => s.imagePromptIncludeAppearances);
  const setImagePromptIncludeAppearances = useUIStore((s) => s.setImagePromptIncludeAppearances);
  const imagePromptFormat = useUIStore((s) => s.imagePromptFormat);
  const setImagePromptFormat = useUIStore((s) => s.setImagePromptFormat);
  const imageStyleProfiles = useUIStore((s) => s.imageStyleProfiles);
  const setImageStyleProfiles = useUIStore((s) => s.setImageStyleProfiles);
  const setImageStyleProfileId = useUIStore((s) => s.setImageStyleProfileId);
  const imageBackgroundWidth = useUIStore((s) => s.imageBackgroundWidth);
  const imageBackgroundHeight = useUIStore((s) => s.imageBackgroundHeight);
  const setImageBackgroundDimensions = useUIStore((s) => s.setImageBackgroundDimensions);
  const imagePortraitWidth = useUIStore((s) => s.imagePortraitWidth);
  const imagePortraitHeight = useUIStore((s) => s.imagePortraitHeight);
  const setImagePortraitDimensions = useUIStore((s) => s.setImagePortraitDimensions);
  const imageSelfieWidth = useUIStore((s) => s.imageSelfieWidth);
  const imageSelfieHeight = useUIStore((s) => s.imageSelfieHeight);
  const setImageSelfieDimensions = useUIStore((s) => s.setImageSelfieDimensions);

  const selectedProfile = useMemo(
    () => findImageStyleProfile(imageStyleProfiles, imageStyleProfiles.defaultProfileId),
    [imageStyleProfiles],
  );
  const isBuiltInProfile = selectedProfile.builtIn === true;

  const updateSelectedProfile = (updater: (profile: ImageStyleProfile) => ImageStyleProfile) => {
    if (isBuiltInProfile) return;
    setImageStyleProfiles({
      ...imageStyleProfiles,
      profiles: imageStyleProfiles.profiles.map((profile) =>
        profile.id === selectedProfile.id ? updater(profile) : profile,
      ),
    });
  };

  const handleDuplicateProfile = () => {
    const id = `custom-${Date.now().toString(36)}`;
    const copy: ImageStyleProfile = {
      ...selectedProfile,
      id,
      name: `${selectedProfile.name} Copy`,
      baseStyle: "custom",
      builtIn: false,
      subjectTags: { ...selectedProfile.subjectTags },
      rules: { ...selectedProfile.rules },
    };
    setImageStyleProfiles({
      defaultProfileId: id,
      profiles: [...imageStyleProfiles.profiles, copy],
    });
    toast.success(`Duplicated "${selectedProfile.name}" as a custom profile.`);
  };

  const handleResetProfiles = () => {
    setImageStyleProfiles(normalizeImageStyleProfileSettings(null));
    toast.success("Image style profiles reset to defaults.");
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="text-xs text-[var(--muted-foreground)]">General application settings.</p>

      <ChatBehaviorSettings />

      <div className="flex min-w-0 flex-col gap-2.5 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)]">
        <label className="flex min-w-0 flex-col gap-1">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--foreground)]">
            Language
            <HelpTooltip text="Interface language for De-Koi. Additional translations can be bundled in future updates." />
          </span>
          <select
            value={language}
            onChange={(event) => setLanguage(event.target.value as AppLanguage)}
            className="w-full min-w-0 rounded-lg bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
          >
            {APP_LANGUAGE_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
          <span className="text-[0.625rem] text-[var(--muted-foreground)]">
            English is the only bundled language for now.
          </span>
        </label>

        <ToggleSetting
          label="Enable streaming responses"
          checked={enableStreaming}
          onChange={setEnableStreaming}
          help="Display model output incrementally as tokens arrive instead of waiting for the complete reply."
        />

        <div
          className={cn(
            "flex min-w-0 flex-col gap-1 rounded-lg bg-[var(--background)]/45 p-2.5 ring-1 ring-[var(--border)] transition-opacity",
            !enableStreaming && "pointer-events-none opacity-40",
          )}
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-[var(--foreground)]">Streaming speed</span>
            <span className="tabular-nums text-[var(--muted-foreground)]">{streamingSpeed}</span>
          </div>
          <input
            type="range"
            min={1}
            max={100}
            step={1}
            value={streamingSpeed}
            disabled={!enableStreaming}
            aria-label="Streaming speed"
            onChange={(event) => setStreamingSpeed(Number(event.target.value))}
            className="w-full min-w-0 accent-[var(--primary)]"
          />
          <div className="flex items-center justify-between text-[0.625rem] text-[var(--muted-foreground)]">
            <span>Slow</span>
            <span>Fast</span>
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5 rounded-lg bg-[var(--background)]/45 p-2.5 ring-1 ring-[var(--border)]">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-[var(--foreground)]">Send on Enter</span>
            <HelpTooltip text="Choose which chat modes send when pressing Enter instead of inserting a newline." />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={enterToSendRP}
              onClick={() => setEnterToSendRP(!enterToSendRP)}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                enterToSendRP
                  ? "border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--primary)]"
                  : "border-[var(--border)] bg-[var(--secondary)]/50 text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
              )}
            >
              Roleplay
            </button>
            <button
              type="button"
              aria-pressed={enterToSendConvo}
              onClick={() => setEnterToSendConvo(!enterToSendConvo)}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                enterToSendConvo
                  ? "border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--primary)]"
                  : "border-[var(--border)] bg-[var(--secondary)]/50 text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
              )}
            >
              Conversations
            </button>
          </div>
        </div>

        <ToggleSetting
          label="Confirm before deleting"
          checked={confirmBeforeDelete}
          onChange={setConfirmBeforeDelete}
          help="Ask for confirmation before deleting messages or chats."
        />

        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--background)]/45 px-2.5 py-2 ring-1 ring-[var(--border)]">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--foreground)]">
            Messages per page
            <HelpTooltip text="How many recent messages load per page in a chat (1–500)." />
          </span>
          <DraftNumberInput
            value={messagesPerPage}
            min={1}
            max={500}
            selectOnFocus
            aria-label="Messages per page"
            onCommit={(next) => setMessagesPerPage(Math.max(1, Math.min(500, next)))}
            className="w-24 rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-right text-xs tabular-nums text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
          />
        </div>

        <div className="flex min-w-0 flex-col gap-1.5 rounded-lg bg-[var(--background)]/45 p-2.5 ring-1 ring-[var(--border)]">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-[var(--foreground)]">Quote style</span>
            <HelpTooltip text="Choose whether dialogue quotes use straight ASCII marks or typographic curly quotes." />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {QUOTE_FORMATS.map((format) => {
              const meta = QUOTE_FORMAT_META[format];
              const selected = quoteFormat === format;
              return (
                <button
                  key={format}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setQuoteFormat(format)}
                  className={cn(
                    "flex min-w-0 flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors",
                    selected
                      ? "border-[var(--primary)] bg-[var(--primary)]/12 text-[var(--foreground)]"
                      : "border-[var(--border)] bg-[var(--secondary)]/45 text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                  )}
                >
                  <span className="text-xs font-semibold">{meta.label}</span>
                  <span className="text-[0.6875rem] text-[var(--muted-foreground)]">{meta.sample}</span>
                </button>
              );
            })}
          </div>
        </div>

        <ToggleSetting
          label="Trim incomplete model endings"
          checked={trimIncompleteModelOutput}
          onChange={setTrimIncompleteModelOutput}
          help="Trim trailing cut-off fragments back to the last complete sentence when a reply hits the token limit."
        />

        <ToggleSetting
          label="Speech-to-text microphone"
          checked={speechToTextEnabled}
          onChange={setSpeechToTextEnabled}
          help="Show a microphone dictation button in the chat composer."
        />

        <div className="flex flex-col gap-1">
          <ToggleSetting
            label="Intuitive swipe navigation"
            checked={intuitiveSwipeNavigation}
            onChange={setIntuitiveSwipeNavigation}
            help="Navigate message swipes with left/right arrows and horizontal touch gestures."
          />
          <div className={cn("pl-6 transition-opacity", !intuitiveSwipeNavigation && "opacity-50")}>
            <ToggleSetting
              label="Reroll past the newest swipe"
              checked={intuitiveSwipeRerollLatest}
              disabled={!intuitiveSwipeNavigation}
              onChange={setIntuitiveSwipeRerollLatest}
              help="Swiping past the last variation on the newest reply generates another alternative."
            />
          </div>
        </div>

        <ToggleSetting
          label="Up Arrow edits last message"
          checked={editLastMessageOnArrowUp}
          onChange={setEditLastMessageOnArrowUp}
          help="Pressing Up Arrow with an empty chat box opens your latest message for editing."
        />

        <ToggleSetting
          label="Double-click edits messages"
          checked={editMessagesOnDoubleClick}
          onChange={setEditMessagesOnDoubleClick}
          help="Double-clicking or double-tapping a message opens its inline editor."
        />
      </div>

      <section
        id="settings-destination-image-settings"
        className="scroll-mt-4 flex min-w-0 flex-col gap-3 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)] transition-shadow duration-700"
      >
        <div className="flex items-center gap-1.5">
          <ImageIcon size="0.875rem" className="shrink-0 text-[var(--primary)]" />
          <h3 className="text-xs font-semibold text-[var(--foreground)]">Image Generation</h3>
        </div>

        <div className="flex flex-col gap-1">
          <ToggleSetting
            label="Expose image prompts before sending"
            checked={reviewImagePromptsBeforeSend}
            onChange={setReviewImagePromptsBeforeSend}
            help="Let you review and edit compiled prompts before calling your image provider."
          />
          <ToggleSetting
            label="Include card appearances"
            checked={imagePromptIncludeAppearances}
            onChange={setImagePromptIncludeAppearances}
            help="Include character and persona appearance text when generating image prompts."
          />
        </div>

        <label className="flex min-w-0 flex-col gap-1">
          <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Prompt wording</span>
          <select
            value={imagePromptFormat}
            onChange={(event) => setImagePromptFormat(event.target.value as ImagePromptFormat)}
            className="w-full min-w-0 rounded-lg bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
          >
            <option value="descriptive">Proper descriptions</option>
            <option value="tags">Tags</option>
          </select>
        </label>

        <div className="flex min-w-0 flex-col gap-2.5 rounded-lg bg-[var(--background)]/45 p-2.5 ring-1 ring-[var(--border)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--foreground)]">Image style profile</span>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={handleDuplicateProfile}
                title="Duplicate selected profile"
                aria-label="Duplicate selected profile"
                className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--secondary)] px-2 text-[0.6875rem] font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)]"
              >
                <Plus size="0.75rem" />
                <span>Duplicate</span>
              </button>
              <button
                type="button"
                onClick={handleResetProfiles}
                title="Reset image style profiles"
                aria-label="Reset image style profiles"
                className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--secondary)] px-2 text-[0.6875rem] font-medium text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
              >
                <RotateCcw size="0.75rem" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          <select
            aria-label="Image style profile"
            value={selectedProfile.id}
            onChange={(event) => setImageStyleProfileId(event.target.value)}
            className="w-full min-w-0 rounded-lg bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
          >
            {imageStyleProfiles.profiles.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.name}
                {profile.builtIn ? " (Built-in)" : ""}
              </option>
            ))}
          </select>

          {isBuiltInProfile && (
            <p className="text-[0.625rem] text-[var(--muted-foreground)]">
              Built-in profiles are read-only. Duplicate this profile to customize its tags and rules.
            </p>
          )}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-[0.625rem] font-medium text-[var(--muted-foreground)]">Mode</span>
              <select
                value={selectedProfile.promptMode}
                disabled={isBuiltInProfile}
                onChange={(event) =>
                  updateSelectedProfile((profile) => ({
                    ...profile,
                    promptMode: event.target.value as ImagePromptMode,
                  }))
                }
                className="w-full min-w-0 rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)] disabled:opacity-60"
              >
                {IMAGE_PROMPT_MODE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-[0.625rem] font-medium text-[var(--muted-foreground)]">Dedupe</span>
              <select
                value={selectedProfile.rules.dedupeStrength}
                disabled={isBuiltInProfile}
                onChange={(event) =>
                  updateSelectedProfile((profile) => ({
                    ...profile,
                    rules: {
                      ...profile.rules,
                      dedupeStrength: event.target.value as ImagePromptDedupeStrength,
                    },
                  }))
                }
                className="w-full min-w-0 rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)] disabled:opacity-60"
              >
                {IMAGE_DEDUPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-[0.625rem] font-medium text-[var(--muted-foreground)]">Profile name</span>
            <input
              type="text"
              value={selectedProfile.name}
              disabled={isBuiltInProfile}
              onChange={(event) =>
                updateSelectedProfile((profile) => ({
                  ...profile,
                  name: event.target.value,
                }))
              }
              className="w-full min-w-0 rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)] disabled:opacity-60"
            />
          </label>

          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-[0.625rem] font-medium text-[var(--muted-foreground)]">Style text</span>
            <textarea
              rows={2}
              value={selectedProfile.styleText}
              disabled={isBuiltInProfile}
              onChange={(event) =>
                updateSelectedProfile((profile) => ({
                  ...profile,
                  styleText: event.target.value,
                }))
              }
              className="w-full min-w-0 resize-y rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)] disabled:opacity-60"
            />
          </label>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-[0.625rem] font-medium text-[var(--muted-foreground)]">Positive tags</span>
              <textarea
                rows={2}
                value={selectedProfile.positiveTags}
                disabled={isBuiltInProfile}
                onChange={(event) =>
                  updateSelectedProfile((profile) => ({
                    ...profile,
                    positiveTags: event.target.value,
                  }))
                }
                className="w-full min-w-0 resize-y rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)] disabled:opacity-60"
              />
            </label>

            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-[0.625rem] font-medium text-[var(--muted-foreground)]">Negative tags</span>
              <textarea
                rows={2}
                value={selectedProfile.negativeTags}
                disabled={isBuiltInProfile}
                onChange={(event) =>
                  updateSelectedProfile((profile) => ({
                    ...profile,
                    negativeTags: event.target.value,
                  }))
                }
                className="w-full min-w-0 resize-y rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)] disabled:opacity-60"
              />
            </label>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[0.625rem] font-medium text-[var(--muted-foreground)]">Subject tags</span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {IMAGE_SUBJECT_TAG_FIELDS.map(({ kind, label }) => (
                <label key={kind} className="flex min-w-0 flex-col gap-1">
                  <span className="text-[0.625rem] text-[var(--muted-foreground)]">{label}</span>
                  <input
                    type="text"
                    value={selectedProfile.subjectTags[kind] ?? ""}
                    disabled={isBuiltInProfile}
                    onChange={(event) =>
                      updateSelectedProfile((profile) => ({
                        ...profile,
                        subjectTags: {
                          ...profile.subjectTags,
                          [kind]: event.target.value,
                        },
                      }))
                    }
                    className="w-full min-w-0 rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)] disabled:opacity-60"
                  />
                </label>
              ))}
            </div>
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-2 rounded-lg bg-[var(--background)]/45 p-2.5 ring-1 ring-[var(--border)]">
          <span className="text-xs font-semibold text-[var(--foreground)]">Default dimensions (px)</span>
          <ImageDimensionRow
            label="Backgrounds"
            width={imageBackgroundWidth}
            height={imageBackgroundHeight}
            onCommit={setImageBackgroundDimensions}
          />
          <ImageDimensionRow
            label="Portraits"
            width={imagePortraitWidth}
            height={imagePortraitHeight}
            onCommit={setImagePortraitDimensions}
          />
          <ImageDimensionRow
            label="Selfies"
            width={imageSelfieWidth}
            height={imageSelfieHeight}
            onCommit={setImageSelfieDimensions}
          />
        </div>
      </section>
    </div>
  );
}

function RoleplayAvatarMiniPreview({ style }: { style: RoleplayAvatarStyle }) {
  if (style === "none") {
    return (
      <div className="flex h-8 w-12 flex-col justify-center gap-1 rounded border border-[var(--border)]/70 bg-[var(--background)]/70 p-1.5">
        <span className="h-1 w-7 rounded-full bg-[var(--muted-foreground)]/50" />
        <span className="h-1 w-5 rounded-full bg-[var(--muted-foreground)]/35" />
      </div>
    );
  }
  if (style === "circles") {
    return (
      <div className="flex h-8 w-12 items-center gap-1 rounded border border-[var(--border)]/70 bg-[var(--background)]/70 p-1">
        <span className="h-4 w-4 shrink-0 rounded-full bg-[var(--primary)]/50 ring-1 ring-[var(--primary)]/60" />
        <span className="flex flex-1 flex-col gap-1">
          <span className="h-1 w-full rounded-full bg-[var(--muted-foreground)]/50" />
          <span className="h-1 w-3/4 rounded-full bg-[var(--muted-foreground)]/35" />
        </span>
      </div>
    );
  }
  if (style === "rectangles") {
    return (
      <div className="flex h-8 w-12 items-center gap-1 rounded border border-[var(--border)]/70 bg-[var(--background)]/70 p-1">
        <span className="h-6 w-4 shrink-0 rounded-sm bg-[var(--primary)]/50 ring-1 ring-[var(--primary)]/60" />
        <span className="flex flex-1 flex-col gap-1">
          <span className="h-1 w-full rounded-full bg-[var(--muted-foreground)]/50" />
          <span className="h-1 w-3/4 rounded-full bg-[var(--muted-foreground)]/35" />
        </span>
      </div>
    );
  }
  return (
    <div className="flex h-8 w-12 overflow-hidden rounded border border-[var(--border)]/70 bg-[var(--background)]/70">
      <span className="h-full w-4 shrink-0 border-r border-[var(--primary)]/60 bg-[var(--primary)]/45" />
      <span className="flex flex-1 flex-col justify-center gap-1 p-1">
        <span className="h-1 w-full rounded-full bg-[var(--muted-foreground)]/50" />
        <span className="h-1 w-3/4 rounded-full bg-[var(--muted-foreground)]/35" />
      </span>
    </div>
  );
}

export function AppearanceSettings() {
  const qc = useQueryClient();
  const visualTheme = useUIStore((s) => s.visualTheme);
  const setVisualTheme = useUIStore((s) => s.setVisualTheme);
  const theme = useUIStore((s) => s.theme);
  const setTheme = useUIStore((s) => s.setTheme);
  const followSystemTheme = useUIStore((s) => s.followSystemTheme);
  const setFollowSystemTheme = useUIStore((s) => s.setFollowSystemTheme);
  const fontFamily = useUIStore((s) => s.fontFamily);
  const setFontFamily = useUIStore((s) => s.setFontFamily);
  const fontSize = useUIStore((s) => s.fontSize);
  const setFontSize = useUIStore((s) => s.setFontSize);
  const chatFontSize = useUIStore((s) => s.chatFontSize);
  const setChatFontSize = useUIStore((s) => s.setChatFontSize);
  const chatFontColor = useUIStore((s) => s.chatFontColor);
  const setChatFontColor = useUIStore((s) => s.setChatFontColor);
  const chatFontOpacity = useUIStore((s) => s.chatFontOpacity);
  const setChatFontOpacity = useUIStore((s) => s.setChatFontOpacity);
  const textStrokeWidth = useUIStore((s) => s.textStrokeWidth);
  const setTextStrokeWidth = useUIStore((s) => s.setTextStrokeWidth);
  const textStrokeColor = useUIStore((s) => s.textStrokeColor);
  const setTextStrokeColor = useUIStore((s) => s.setTextStrokeColor);

  const trackerPanelEnabled = useUIStore((s) => s.trackerPanelEnabled);
  const setTrackerPanelEnabled = useUIStore((s) => s.setTrackerPanelEnabled);
  const trackerPanelHideHudWidgets = useUIStore((s) => s.trackerPanelHideHudWidgets);
  const setTrackerPanelHideHudWidgets = useUIStore((s) => s.setTrackerPanelHideHudWidgets);
  const trackerPanelUseExpressionSprites = useUIStore((s) => s.trackerPanelUseExpressionSprites);
  const setTrackerPanelUseExpressionSprites = useUIStore((s) => s.setTrackerPanelUseExpressionSprites);
  const trackerPanelThoughtBubbleDisplay = useUIStore((s) => s.trackerPanelThoughtBubbleDisplay);
  const setTrackerPanelThoughtBubbleDisplay = useUIStore((s) => s.setTrackerPanelThoughtBubbleDisplay);
  const trackerPanelDockedThoughtsAlwaysVisible = useUIStore((s) => s.trackerPanelDockedThoughtsAlwaysVisible);
  const setTrackerPanelDockedThoughtsAlwaysVisible = useUIStore((s) => s.setTrackerPanelDockedThoughtsAlwaysVisible);
  const trackerPanelSizeProfile = useUIStore((s) => s.trackerPanelSizeProfile);
  const setTrackerPanelSizeProfile = useUIStore((s) => s.setTrackerPanelSizeProfile);
  const trackerTemperatureUnit = useUIStore((s) => s.trackerTemperatureUnit);
  const setTrackerTemperatureUnit = useUIStore((s) => s.setTrackerTemperatureUnit);

  const roleplayAvatarStyle = useUIStore((s) => s.roleplayAvatarStyle);
  const setRoleplayAvatarStyle = useUIStore((s) => s.setRoleplayAvatarStyle);
  const roleplayAvatarScale = useUIStore((s) => s.roleplayAvatarScale);
  const setRoleplayAvatarScale = useUIStore((s) => s.setRoleplayAvatarScale);
  const roleplaySpriteScale = useUIStore((s) => s.roleplaySpriteScale);
  const setRoleplaySpriteScale = useUIStore((s) => s.setRoleplaySpriteScale);
  const weatherEffects = useUIStore((s) => s.weatherEffects);
  const setWeatherEffects = useUIStore((s) => s.setWeatherEffects);

  const convoGradient = useUIStore((s) => s.convoGradient);
  const setConvoGradientField = useUIStore((s) => s.setConvoGradientField);
  const chatBackground = useUIStore((s) => s.chatBackground);
  const setChatBackgroundRaw = useUIStore((s) => s.setChatBackground);
  const chatBackgroundBlur = useUIStore((s) => s.chatBackgroundBlur);
  const setChatBackgroundBlur = useUIStore((s) => s.setChatBackgroundBlur);

  const activeChatId = useChatStore((s) => s.activeChatId);
  const updateMeta = useUpdateChatMetadata();

  const fontUploadInputRef = useRef<HTMLInputElement>(null);
  const [googleFontInput, setGoogleFontInput] = useState("");
  const [chatColorDraft, setChatColorDraft] = useState(chatFontColor || "#c3c2c2");
  const [activeGradientScheme, setActiveGradientScheme] = useState<"dark" | "light">(() => theme);
  const currentGradient = convoGradient[activeGradientScheme];
  const [gradientFromDraft, setGradientFromDraft] = useState(currentGradient.from);
  const [gradientToDraft, setGradientToDraft] = useState(currentGradient.to);

  useEffect(() => {
    setChatColorDraft(chatFontColor || "#c3c2c2");
  }, [chatFontColor]);

  useEffect(() => {
    setGradientFromDraft(currentGradient.from);
    setGradientToDraft(currentGradient.to);
  }, [currentGradient.from, currentGradient.to]);

  const { data: customFonts = [] } = useQuery({
    queryKey: ["custom-fonts"],
    queryFn: () => fontsApi.list<CustomFontFace[]>(),
    staleTime: Infinity,
  });

  const fontFamilies = useMemo(() => {
    const seen = new Set<string>();
    const families: string[] = [];
    for (const face of customFonts) {
      const family = face?.family?.trim();
      if (!family || seen.has(family)) continue;
      seen.add(family);
      families.push(family);
    }
    return families;
  }, [customFonts]);

  const fontMode = fontManagementMode(fontsApi.folderCapability());

  const uploadFontMutation = useMutation({
    meta: { handlesOwnErrors: true },
    mutationFn: (file: File) => fontsApi.upload<{ family?: string }>(file),
    onSuccess: (data) => {
      const uploadedFamily = data?.family?.trim();
      toast.success(uploadedFamily ? `Uploaded font "${uploadedFamily}"` : "Font uploaded.");
      if (uploadedFamily) setFontFamily(uploadedFamily);
      void qc.invalidateQueries({ queryKey: ["custom-fonts"] });
      window.dispatchEvent(new Event("marinara-fonts-updated"));
    },
    onError: (error) => {
      toast.error(toUserMessage(error, { fallback: "Couldn't upload that font file." }));
    },
  });

  const downloadGoogleFontMutation = useMutation({
    meta: { handlesOwnErrors: true },
    mutationFn: (family: string) => fontsApi.downloadGoogle<{ family?: string }>(family),
    onSuccess: (data, requestedFamily) => {
      const installed = data?.family?.trim() || requestedFamily;
      toast.success(`Added Google Font "${installed}"`);
      setGoogleFontInput("");
      void qc.invalidateQueries({ queryKey: ["custom-fonts"] });
      window.dispatchEvent(new Event("marinara-fonts-updated"));
    },
    onError: (error) => {
      toast.error(toUserMessage(error, { fallback: "Couldn't download that Google Font." }));
    },
  });

  const handleOpenFontsFolder = async () => {
    try {
      await fontsApi.openFolder();
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't open the fonts folder." }));
    }
  };

  const handleFontFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    uploadFontMutation.mutate(file);
  };

  const handleAddGoogleFont = () => {
    const trimmed = googleFontInput.trim();
    if (!trimmed || downloadGoogleFontMutation.isPending) return;
    downloadGoogleFontMutation.mutate(trimmed);
  };

  const handleSelectBackground = (url: string | null) => {
    setChatBackgroundRaw(url);
    if (activeChatId) {
      updateMeta.mutate({ id: activeChatId, background: chatBackgroundUrlToMetadata(url) });
    }
  };

  const colorSchemeValue = followSystemTheme ? "system" : theme;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ChatPresentationSettings />

      <section className="flex min-w-0 flex-col gap-2.5 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)]">
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-[var(--foreground)]">Visual Style</span>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {VISUAL_STYLE_OPTIONS.map((option) => {
              const selected = visualTheme === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setVisualTheme(option.id)}
                  className={cn(
                    "flex min-w-0 flex-col items-start gap-0.5 rounded-lg border px-2.5 py-2 text-left transition-colors",
                    selected
                      ? "border-[var(--primary)] bg-[var(--primary)]/12 text-[var(--foreground)]"
                      : "border-[var(--border)] bg-[var(--background)]/45 text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                  )}
                >
                  <span className="text-xs font-semibold">{option.label}</span>
                  <span className="text-[0.625rem] leading-snug text-[var(--muted-foreground)]">
                    {option.description}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex min-w-0 flex-col gap-1">
          <span className="text-xs font-medium text-[var(--foreground)]">Color Scheme</span>
          <select
            value={colorSchemeValue}
            onChange={(event) => {
              const next = event.target.value;
              if (next === "system") {
                setFollowSystemTheme(true);
              } else {
                setFollowSystemTheme(false);
                setTheme(next === "light" ? "light" : "dark");
              }
            }}
            className="w-full min-w-0 rounded-lg bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
          >
            <option value="system">Match system</option>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </select>
        </label>
      </section>

      <section
        id="settings-destination-fonts"
        className="scroll-mt-4 flex min-w-0 flex-col gap-2.5 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)] transition-shadow duration-700"
      >
        <div className="flex items-center gap-1.5">
          <Type size="0.875rem" className="shrink-0 text-[var(--primary)]" />
          <h3 className="text-xs font-semibold text-[var(--foreground)]">Font</h3>
        </div>

        <select
          aria-label="Font family"
          value={fontFamily}
          onChange={(event) => setFontFamily(event.target.value)}
          className="w-full min-w-0 rounded-lg bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
        >
          <option value="">Default (Inter)</option>
          {fontFamilies.map((family) => (
            <option key={family} value={family}>
              {family}
            </option>
          ))}
        </select>

        {fontFamilies.length === 0 && (
          <p className="text-[0.625rem] leading-relaxed text-[var(--muted-foreground)]">
            No custom fonts installed yet. Add font files to <code className="font-mono">data/fonts/</code> or download
            one from Google Fonts below.
          </p>
        )}

        {fontMode === "folder" ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleOpenFontsFolder()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)]"
            >
              <FolderOpen size="0.8125rem" />
              Open Fonts Folder
            </button>
          </div>
        ) : fontMode === "upload" ? (
          <div className="flex flex-col gap-1.5">
            <input
              ref={fontUploadInputRef}
              type="file"
              accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
              className="hidden"
              onChange={handleFontFileChange}
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={uploadFontMutation.isPending}
                onClick={() => fontUploadInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {uploadFontMutation.isPending ? (
                  <Loader2 size="0.8125rem" className="animate-spin" />
                ) : (
                  <Upload size="0.8125rem" />
                )}
                Upload Font
              </button>
              <span className="text-[0.625rem] text-[var(--muted-foreground)]">
                TTF, OTF, WOFF, or WOFF2 · 10 MiB maximum
              </span>
            </div>
          </div>
        ) : (
          <p role="alert" className="text-[0.6875rem] text-[var(--destructive)]">
            Unable to detect font storage availability for this runtime.
          </p>
        )}

        <div className="flex min-w-0 flex-col gap-1.5 border-t border-[var(--border)]/60 pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-xs font-medium text-[var(--foreground)]">Google Fonts</span>
            <a
              href="https://fonts.google.com"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[0.625rem] text-[var(--primary)] hover:underline"
            >
              Browse Google Fonts
              <ExternalLink size="0.625rem" />
            </a>
          </div>
          <div className="flex min-w-0 gap-2 max-sm:flex-col">
            <input
              type="text"
              value={googleFontInput}
              onChange={(event) => setGoogleFontInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  handleAddGoogleFont();
                }
              }}
              placeholder="e.g. Lora, Merriweather, JetBrains Mono"
              aria-label="Google Font family name"
              className="min-w-0 flex-1 rounded-lg bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
            />
            <button
              type="button"
              disabled={!googleFontInput.trim() || downloadGoogleFontMutation.isPending}
              onClick={handleAddGoogleFont}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {downloadGoogleFontMutation.isPending ? (
                <Loader2 size="0.75rem" className="animate-spin" />
              ) : (
                <Download size="0.75rem" />
              )}
              Add
            </button>
          </div>
        </div>
      </section>

      <section className="flex min-w-0 flex-col gap-3 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)]">
        <label className="flex min-w-0 flex-col gap-1">
          <span className="text-xs font-medium text-[var(--foreground)]">Display Size</span>
          <select
            value={fontSize}
            onChange={(event) => setFontSize(Number(event.target.value) as FontSize)}
            className="w-full min-w-0 rounded-lg bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
          >
            {DISPLAY_SIZE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-[var(--foreground)]">Chat Font Size</span>
            <span className="tabular-nums text-[var(--muted-foreground)]">{chatFontSize}px</span>
          </div>
          <input
            type="range"
            min={12}
            max={48}
            step={1}
            value={chatFontSize}
            aria-label="Chat Font Size"
            onChange={(event) => setChatFontSize(Number(event.target.value))}
            className="w-full min-w-0 accent-[var(--primary)]"
          />
        </div>

        <div className="flex min-w-0 flex-col gap-2.5 border-t border-[var(--border)]/60 pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--foreground)]">Text Appearance</span>
            <button
              type="button"
              onClick={() => {
                setChatFontColor("");
                setChatColorDraft("#c3c2c2");
                setChatFontOpacity(90);
              }}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--background)] px-2 py-1 text-[0.625rem] font-medium text-[var(--muted-foreground)] ring-1 ring-[var(--border)] hover:text-[var(--foreground)]"
            >
              <RotateCcw size="0.625rem" />
              Reset
            </button>
          </div>

          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[var(--foreground)]">Chat Text Color</span>
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label="Chat Text Color picker"
                value={isHexColor(chatFontColor) ? chatFontColor : "#c3c2c2"}
                onChange={(event) => {
                  setChatFontColor(event.target.value);
                  setChatColorDraft(event.target.value);
                }}
                className="h-7 w-9 cursor-pointer rounded border border-[var(--border)] bg-transparent p-0.5"
              />
              <input
                type="text"
                aria-label="Chat Text Color hex"
                value={chatColorDraft}
                onChange={(event) => {
                  const next = event.target.value;
                  setChatColorDraft(next);
                  if (isHexColor(next)) setChatFontColor(next.trim());
                }}
                onBlur={() => {
                  if (!isHexColor(chatColorDraft)) {
                    setChatColorDraft(chatFontColor || "#c3c2c2");
                  }
                }}
                className="w-24 rounded-lg bg-[var(--background)] px-2 py-1 font-mono text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
              />
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[var(--foreground)]">Roleplay Messages Background Opacity</span>
              <span className="tabular-nums text-[var(--muted-foreground)]">{chatFontOpacity}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={chatFontOpacity}
              aria-label="Roleplay Messages Background Opacity"
              onChange={(event) => setChatFontOpacity(Number(event.target.value))}
              className="w-full min-w-0 accent-[var(--primary)]"
            />
          </div>

          <div className="flex min-w-0 flex-col gap-2 border-t border-[var(--border)]/60 pt-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--foreground)]">Text Outline / Stroke</span>
              <button
                type="button"
                onClick={() => {
                  setTextStrokeWidth(0.5);
                  setTextStrokeColor("#000000");
                }}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--background)] px-2 py-1 text-[0.625rem] font-medium text-[var(--muted-foreground)] ring-1 ring-[var(--border)] hover:text-[var(--foreground)]"
              >
                <RotateCcw size="0.625rem" />
                Reset
              </button>
            </div>
            <div className="flex min-w-0 items-center gap-3">
              <input
                type="range"
                min={0}
                max={5}
                step={0.5}
                value={textStrokeWidth}
                aria-label="Text outline width"
                onChange={(event) => setTextStrokeWidth(Number(event.target.value))}
                className="min-w-0 flex-1 accent-[var(--primary)]"
              />
              <span className="w-10 shrink-0 text-right text-xs tabular-nums text-[var(--muted-foreground)]">
                {textStrokeWidth}px
              </span>
              <input
                type="color"
                aria-label="Text outline color"
                value={isHexColor(textStrokeColor) ? textStrokeColor : "#000000"}
                onChange={(event) => setTextStrokeColor(event.target.value)}
                className="h-7 w-9 shrink-0 cursor-pointer rounded border border-[var(--border)] bg-transparent p-0.5"
              />
            </div>
          </div>
        </div>
      </section>

      <TrackerPanelAppearanceDrawer
        trackerPanelEnabled={trackerPanelEnabled}
        setTrackerPanelEnabled={setTrackerPanelEnabled}
        trackerPanelHideHudWidgets={trackerPanelHideHudWidgets}
        setTrackerPanelHideHudWidgets={setTrackerPanelHideHudWidgets}
        trackerPanelUseExpressionSprites={trackerPanelUseExpressionSprites}
        setTrackerPanelUseExpressionSprites={setTrackerPanelUseExpressionSprites}
        trackerPanelThoughtBubbleDisplay={trackerPanelThoughtBubbleDisplay}
        setTrackerPanelThoughtBubbleDisplay={setTrackerPanelThoughtBubbleDisplay}
        trackerPanelDockedThoughtsAlwaysVisible={trackerPanelDockedThoughtsAlwaysVisible}
        setTrackerPanelDockedThoughtsAlwaysVisible={setTrackerPanelDockedThoughtsAlwaysVisible}
        trackerPanelSizeProfile={trackerPanelSizeProfile}
        setTrackerPanelSizeProfile={setTrackerPanelSizeProfile}
        trackerTemperatureUnit={trackerTemperatureUnit}
        setTrackerTemperatureUnit={setTrackerTemperatureUnit}
      />

      <TrackerCardColorSettings />

      <section className="flex min-w-0 flex-col gap-2.5 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)]">
        <span className="text-xs font-semibold text-[var(--foreground)]">Roleplay Avatars</span>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {ROLEPLAY_AVATAR_OPTIONS.map((option) => {
            const selected = roleplayAvatarStyle === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setRoleplayAvatarStyle(option.id)}
                className={cn(
                  "flex min-w-0 flex-col items-center gap-1.5 rounded-lg border p-2 text-center transition-colors",
                  selected
                    ? "border-[var(--primary)] bg-[var(--primary)]/12 text-[var(--foreground)]"
                    : "border-[var(--border)] bg-[var(--background)]/45 text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                )}
              >
                <RoleplayAvatarMiniPreview style={option.id} />
                <span className="text-[0.6875rem] font-semibold">{option.label}</span>
                <span className="text-[0.5625rem] leading-tight text-[var(--muted-foreground)]">
                  {option.description}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex min-w-0 flex-col gap-2 rounded-lg bg-[var(--background)]/45 p-2.5 ring-1 ring-[var(--border)]">
          <div className="flex h-20 items-center justify-around gap-4 overflow-hidden rounded-md border border-[var(--border)]/70 bg-[var(--secondary)]/35 px-3">
            <div className="flex flex-col items-center gap-1">
              <div
                className={cn(
                  "flex items-center justify-center bg-[var(--primary)]/25 text-[0.625rem] font-semibold text-[var(--primary)] ring-1 ring-[var(--primary)]/40 transition-all",
                  roleplayAvatarStyle === "circles" ? "rounded-full" : "rounded-md",
                  roleplayAvatarStyle === "none" && "opacity-35",
                )}
                style={{
                  width: `${Math.min(56, Math.round(28 * roleplayAvatarScale))}px`,
                  height: `${Math.min(56, Math.round(28 * roleplayAvatarScale))}px`,
                }}
              >
                {roleplayAvatarStyle === "none" ? "Off" : "RP"}
              </div>
              <span className="text-[0.5625rem] text-[var(--muted-foreground)]">Avatar</span>
            </div>
            <div className="flex flex-col items-center gap-1">
              <div
                className="flex items-end justify-center rounded-md bg-[var(--accent)]/60 ring-1 ring-[var(--border)] transition-all"
                style={{
                  width: `${Math.min(48, Math.round(22 * roleplaySpriteScale))}px`,
                  height: `${Math.min(58, Math.round(36 * roleplaySpriteScale))}px`,
                }}
              >
                <span className="mb-1 text-[0.5625rem] text-[var(--muted-foreground)]">Sprite</span>
              </div>
              <span className="text-[0.5625rem] text-[var(--muted-foreground)]">Sprite</span>
            </div>
          </div>

          <div className={cn("flex min-w-0 flex-col gap-1", roleplayAvatarStyle === "none" && "opacity-50")}>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[var(--foreground)]">Message avatar scale</span>
              <span className="tabular-nums text-[var(--muted-foreground)]">
                {Math.round(roleplayAvatarScale * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.75}
              max={2.5}
              step={0.05}
              value={roleplayAvatarScale}
              disabled={roleplayAvatarStyle === "none"}
              aria-label="Message avatar scale"
              onChange={(event) => setRoleplayAvatarScale(Number(event.target.value))}
              className="w-full min-w-0 accent-[var(--primary)]"
            />
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[var(--foreground)]">Default sprite scale</span>
              <span className="tabular-nums text-[var(--muted-foreground)]">
                {Math.round(roleplaySpriteScale * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.5}
              max={1.75}
              step={0.05}
              value={roleplaySpriteScale}
              aria-label="Default sprite scale"
              onChange={(event) => setRoleplaySpriteScale(Number(event.target.value))}
              className="w-full min-w-0 accent-[var(--primary)]"
            />
          </div>
        </div>
      </section>

      <section className="flex min-w-0 flex-col gap-2 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)]">
        <span className="text-xs font-semibold text-[var(--foreground)]">Effects</span>
        <ToggleSetting
          label="Weather effects"
          checked={weatherEffects}
          onChange={setWeatherEffects}
          help="Render animated weather particles (rain, snow, embers) in Roleplay scenes."
        />
        <RoleplaySceneSoundSettings />
      </section>

      <section className="flex min-w-0 flex-col gap-2.5 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--foreground)]">Conversation Theme (Gradient)</span>
          <div className="flex items-center gap-1.5">
            <div className="inline-flex rounded-lg bg-[var(--background)] p-0.5 ring-1 ring-[var(--border)]">
              {(["dark", "light"] as const).map((scheme) => (
                <button
                  key={scheme}
                  type="button"
                  aria-pressed={activeGradientScheme === scheme}
                  onClick={() => setActiveGradientScheme(scheme)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-[0.6875rem] font-medium capitalize transition-colors",
                    activeGradientScheme === scheme
                      ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                      : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                  )}
                >
                  {scheme}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                const defaults = DEFAULT_CONVO_GRADIENT[activeGradientScheme];
                setConvoGradientField(activeGradientScheme, "from", defaults.from);
                setConvoGradientField(activeGradientScheme, "to", defaults.to);
              }}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--background)] px-2 py-1 text-[0.625rem] font-medium text-[var(--muted-foreground)] ring-1 ring-[var(--border)] hover:text-[var(--foreground)]"
            >
              <RotateCcw size="0.625rem" />
              Reset
            </button>
          </div>
        </div>

        <div
          className="h-12 w-full rounded-lg ring-1 ring-[var(--border)]"
          style={{
            background: `linear-gradient(135deg, ${currentGradient.from}, ${currentGradient.to})`,
          }}
        />

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-[var(--background)]/45 px-2.5 py-1.5 ring-1 ring-[var(--border)]">
            <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">From</span>
            <div className="flex items-center gap-1.5">
              <input
                type="color"
                aria-label="Conversation gradient start color"
                value={
                  isHexColor(currentGradient.from)
                    ? currentGradient.from
                    : DEFAULT_CONVO_GRADIENT[activeGradientScheme].from
                }
                onChange={(event) => {
                  setConvoGradientField(activeGradientScheme, "from", event.target.value);
                  setGradientFromDraft(event.target.value);
                }}
                className="h-6 w-8 cursor-pointer rounded border border-[var(--border)] bg-transparent p-0.5"
              />
              <input
                type="text"
                aria-label="Conversation gradient start hex"
                value={gradientFromDraft}
                onChange={(event) => {
                  const next = event.target.value;
                  setGradientFromDraft(next);
                  if (isHexColor(next)) setConvoGradientField(activeGradientScheme, "from", next.trim());
                }}
                onBlur={() => {
                  if (!isHexColor(gradientFromDraft)) setGradientFromDraft(currentGradient.from);
                }}
                className="w-20 rounded bg-[var(--background)] px-2 py-1 font-mono text-[0.6875rem] text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
              />
            </div>
          </div>

          <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-[var(--background)]/45 px-2.5 py-1.5 ring-1 ring-[var(--border)]">
            <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">To</span>
            <div className="flex items-center gap-1.5">
              <input
                type="color"
                aria-label="Conversation gradient end color"
                value={
                  isHexColor(currentGradient.to) ? currentGradient.to : DEFAULT_CONVO_GRADIENT[activeGradientScheme].to
                }
                onChange={(event) => {
                  setConvoGradientField(activeGradientScheme, "to", event.target.value);
                  setGradientToDraft(event.target.value);
                }}
                className="h-6 w-8 cursor-pointer rounded border border-[var(--border)] bg-transparent p-0.5"
              />
              <input
                type="text"
                aria-label="Conversation gradient end hex"
                value={gradientToDraft}
                onChange={(event) => {
                  const next = event.target.value;
                  setGradientToDraft(next);
                  if (isHexColor(next)) setConvoGradientField(activeGradientScheme, "to", next.trim());
                }}
                onBlur={() => {
                  if (!isHexColor(gradientToDraft)) setGradientToDraft(currentGradient.to);
                }}
                className="w-20 rounded bg-[var(--background)] px-2 py-1 font-mono text-[0.6875rem] text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
              />
            </div>
          </div>
        </div>
      </section>

      <ConversationSoundSetting />

      <section className="flex min-w-0 flex-col gap-2.5 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--foreground)]">Chat Background</span>
          {chatBackground && (
            <button
              type="button"
              onClick={() => handleSelectBackground(null)}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--background)] px-2 py-1 text-[0.6875rem] font-medium text-[var(--destructive)] ring-1 ring-[var(--border)] hover:bg-[var(--destructive)]/10"
            >
              <X size="0.75rem" />
              Remove
            </button>
          )}
        </div>

        <BackgroundPicker selected={chatBackground} onSelect={handleSelectBackground} />

        <div className="flex min-w-0 flex-col gap-1 border-t border-[var(--border)]/60 pt-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-[var(--foreground)]">Background Blur</span>
            <span className="tabular-nums text-[var(--muted-foreground)]">{chatBackgroundBlur}px</span>
          </div>
          <input
            type="range"
            min={0}
            max={24}
            step={1}
            value={chatBackgroundBlur}
            aria-label="Background Blur"
            onChange={(event) => setChatBackgroundBlur(Number(event.target.value))}
            className="w-full min-w-0 accent-[var(--primary)]"
          />
        </div>
      </section>
    </div>
  );
}

export function ThemesSettings() {
  const { data: themes = [], isLoading } = useThemes();
  const createTheme = useCreateTheme();
  const updateTheme = useUpdateTheme();
  const deleteTheme = useDeleteTheme();
  const setActiveTheme = useSetActiveTheme();

  const importInputRef = useRef<HTMLInputElement>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingThemeId, setEditingThemeId] = useState<string | null>(null);
  const [themeName, setThemeName] = useState("");
  const [themeCss, setThemeCss] = useState(STARTER_THEME_CSS);
  const [previewEnabled, setPreviewEnabled] = useState(false);
  const [importing, setImporting] = useState(false);

  const activeCustomTheme = useMemo(
    () => themes.find((item) => (item.isActive || item.active) && isInjectableThemeCss(item.css)) ?? null,
    [themes],
  );

  const openCreateEditor = () => {
    setEditingThemeId(null);
    setThemeName("");
    setThemeCss(STARTER_THEME_CSS);
    setPreviewEnabled(false);
    setEditorOpen(true);
  };

  const openEditEditor = (themeItem: Theme) => {
    setEditingThemeId(themeItem.id);
    setThemeName(themeItem.name);
    setThemeCss(themeItem.css);
    setPreviewEnabled(false);
    setEditorOpen(true);
  };

  const handleSaveTheme = async () => {
    const input = buildThemeSaveInput(themeName, themeCss);
    try {
      if (editingThemeId) {
        await updateTheme.mutateAsync({ id: editingThemeId, name: input.name, css: input.css });
        toast.success(`Updated theme "${input.name}"`);
      } else {
        const created = await createTheme.mutateAsync(input);
        if (isInjectableThemeCss(created.css)) {
          await setActiveTheme.mutateAsync(created.id);
        }
        toast.success(`Created theme "${created.name}"`);
      }
      setEditorOpen(false);
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't save theme." }));
    }
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImporting(true);
    try {
      const text = await file.text();
      const draft = parseThemeImportText(file.name, text);
      const existing = await storageApi.list<Theme>("themes");
      const duplicate = findImportedThemeDuplicate(existing, draft);
      if (duplicate) {
        toast.info(`Theme "${duplicate.name}" is already installed.`);
        return;
      }
      const created = await createTheme.mutateAsync(buildThemeSaveInput(draft.name, draft.css));
      toast.success(`Imported theme "${created.name}"`);
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't import that theme file." }));
    } finally {
      setImporting(false);
    }
  };

  const handleExportTheme = async (themeItem: Theme) => {
    try {
      const result = await saveTextFileToUserSelectedLocation({
        filename: `${sanitizeExportFilename(themeItem.name, "theme")}.json`,
        content: JSON.stringify({ name: themeItem.name, css: themeItem.css }, null, 2),
        title: "Export theme",
        mimeType: "application/json",
        filters: [{ name: "JSON", extensions: ["json"], mimeType: "application/json" }],
      });
      if (result !== "cancelled") {
        toast.success(`Exported theme "${themeItem.name}"`);
      }
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't export theme." }));
    }
  };

  const handleDeleteTheme = async (themeItem: Theme) => {
    try {
      await deleteTheme.mutateAsync(themeItem.id);
      toast.success(`Deleted theme "${themeItem.name}"`);
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't delete theme." }));
    }
  };

  const saving = createTheme.isPending || updateTheme.isPending || setActiveTheme.isPending;

  return (
    <div
      id="settings-destination-themes"
      className="scroll-mt-4 flex min-w-0 flex-col gap-3 rounded-xl transition-shadow duration-700"
    >
      {editorOpen ? (
        <div className="flex min-w-0 flex-col gap-3 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)]/60 pb-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                aria-label="Close theme editor"
                onClick={() => setEditorOpen(false)}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground)] ring-1 ring-[var(--border)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
              >
                <X size="0.875rem" />
              </button>
              <h3 className="truncate text-xs font-semibold text-[var(--foreground)]">
                {editingThemeId ? "Edit Theme" : "New Theme"}
              </h3>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                aria-pressed={previewEnabled}
                onClick={() => setPreviewEnabled((prev) => !prev)}
                className={cn(
                  "rounded-lg px-2.5 py-1.5 text-xs font-medium ring-1 transition-colors",
                  previewEnabled
                    ? "bg-[var(--primary)]/15 text-[var(--primary)] ring-[var(--primary)]/40"
                    : "bg-[var(--background)] text-[var(--muted-foreground)] ring-[var(--border)] hover:text-[var(--foreground)]",
                )}
              >
                Preview
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveTheme()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {saving ? <Loader2 size="0.75rem" className="animate-spin" /> : <Save size="0.75rem" />}
                Save
              </button>
            </div>
          </div>

          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Theme Name</span>
            <input
              type="text"
              value={themeName}
              onChange={(event) => setThemeName(event.target.value)}
              placeholder="My Custom Theme"
              className="w-full min-w-0 rounded-lg bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
            />
          </label>

          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Theme CSS</span>
            <textarea
              rows={10}
              spellCheck={false}
              value={themeCss}
              onChange={(event) => setThemeCss(event.target.value)}
              className="min-h-48 w-full min-w-0 resize-y rounded-lg bg-[var(--background)] p-2.5 font-mono text-xs leading-relaxed text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
            />
          </label>

          <ThemePreview css={themeCss} enabled={previewEnabled} />

          <details className="rounded-lg bg-[var(--background)]/50 p-2.5 ring-1 ring-[var(--border)]">
            <summary className="cursor-pointer text-xs font-medium text-[var(--foreground)]">
              CSS Variable Reference
            </summary>
            <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {THEME_CSS_VARIABLES.map(([token, description]) => (
                <div key={token} className="min-w-0 rounded bg-[var(--secondary)]/45 px-2 py-1 text-[0.625rem]">
                  <code className="block truncate font-mono font-semibold text-[var(--primary)]">{token}</code>
                  <span className="text-[var(--muted-foreground)]">{description}</span>
                </div>
              ))}
            </div>
          </details>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openCreateEditor}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
              >
                <Plus size="0.8125rem" />
                Create Theme
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept=".css,.json"
                className="hidden"
                onChange={(event) => void handleImportFile(event)}
              />
              <button
                type="button"
                disabled={importing}
                onClick={() => importInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
              >
                {importing ? <Loader2 size="0.8125rem" className="animate-spin" /> : <Upload size="0.8125rem" />}
                Import File
              </button>
            </div>
            <a
              href="?safe-mode=customizations"
              className="text-[0.6875rem] font-medium text-[var(--primary)] hover:underline"
            >
              Open customization safe mode
            </a>
          </div>

          <button
            type="button"
            disabled={setActiveTheme.isPending}
            onClick={() => setActiveTheme.mutate(null)}
            className={cn(
              "flex min-w-0 items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors",
              !activeCustomTheme
                ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--foreground)]"
                : "border-[var(--border)] bg-[var(--secondary)]/35 text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
            )}
          >
            <div className="flex min-w-0 items-center gap-2">
              <Palette size="0.875rem" className="shrink-0 text-[var(--primary)]" />
              <div className="min-w-0">
                <span className="block truncate text-xs font-semibold">Default Theme</span>
                <span className="block text-[0.625rem] text-[var(--muted-foreground)]">
                  Built-in De-Koi colors and styling
                </span>
              </div>
            </div>
            {!activeCustomTheme && <Check size="0.875rem" className="shrink-0 text-[var(--primary)]" />}
          </button>

          {isLoading ? (
            <div className="flex items-center gap-2 rounded-xl bg-[var(--secondary)]/35 px-3 py-3 text-xs text-[var(--muted-foreground)] ring-1 ring-[var(--border)]">
              <Loader2 size="0.875rem" className="animate-spin" />
              Loading themes…
            </div>
          ) : themes.length === 0 ? (
            <div className="rounded-xl bg-[var(--secondary)]/35 px-3 py-4 text-center text-xs text-[var(--muted-foreground)] ring-1 ring-[var(--border)]">
              No custom themes installed yet. Create one or import a <code className="font-mono">.css</code> /{" "}
              <code className="font-mono">.json</code> file.
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {themes.map((themeItem) => {
                const validCss = isInjectableThemeCss(themeItem.css);
                const isActive = Boolean(themeItem.isActive || themeItem.active) && validCss;
                return (
                  <div
                    key={themeItem.id}
                    className={cn(
                      "flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border p-2.5",
                      isActive
                        ? "border-[var(--primary)] bg-[var(--primary)]/10"
                        : "border-[var(--border)] bg-[var(--secondary)]/35",
                    )}
                  >
                    <button
                      type="button"
                      disabled={!validCss || setActiveTheme.isPending}
                      onClick={() => setActiveTheme.mutate(themeItem.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-[var(--foreground)]">
                          {themeItem.name}
                        </span>
                        {!validCss && (
                          <span className="block text-[0.625rem] text-[var(--destructive)]">Invalid or empty CSS</span>
                        )}
                      </span>
                      {isActive && <Check size="0.875rem" className="shrink-0 text-[var(--primary)]" />}
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Edit ${themeItem.name}`}
                        title="Edit theme"
                        onClick={() => openEditEditor(themeItem)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]"
                      >
                        <Pencil size="0.75rem" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Export ${themeItem.name}`}
                        title="Export theme"
                        onClick={() => void handleExportTheme(themeItem)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--background)] hover:text-[var(--foreground)]"
                      >
                        <Download size="0.75rem" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${themeItem.name}`}
                        title="Delete theme"
                        disabled={deleteTheme.isPending}
                        onClick={() => void handleDeleteTheme(themeItem)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--destructive)]/10 hover:text-[var(--destructive)] disabled:opacity-50"
                      >
                        <Trash2 size="0.75rem" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="rounded-xl bg-[var(--secondary)]/25 p-3 text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)] ring-1 ring-[var(--border)]">
            <strong className="font-semibold text-[var(--foreground)]">Tip:</strong> If a custom theme makes the UI hard
            to read, use the customization safe mode link above to turn off custom themes and extensions cleanly.
          </div>
        </>
      )}
    </div>
  );
}

export function ExtensionsSettings() {
  const { data: extensions = [], isLoading } = useExtensions();
  const createExtension = useCreateExtension();
  const updateExtension = useUpdateExtension();
  const deleteExtension = useDeleteExtension();
  const { data: retainedData = [] } = useExtensionRetainedData();
  const reconnectData = useReconnectExtensionData();
  const purgeRetainedData = usePurgeRetainedExtensionData();

  const importInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [removingExtension, setRemovingExtension] = useState<InstalledExtension | null>(null);
  const [activatingExtension, setActivatingExtension] = useState<InstalledExtension | null>(null);

  const deviceActivation = useExtensionDeviceActivation(activatingExtension);

  const handleImportExtension = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImporting(true);
    try {
      const text = await file.text();
      const imported = buildImportedExtensionInput(file.name, text, new Date().toISOString());
      const created = await createExtension.mutateAsync(imported.input);

      if (!imported.hasRunnableJavaScript && isInjectableExtensionCss(created.css)) {
        let compatibility: "compatible" | "incompatible" | "not-declared" = "not-declared";
        try {
          compatibility = extensionCompatibilityStatus(created.compatibility?.deKoi);
        } catch {
          compatibility = "incompatible";
        }
        if (compatibility !== "incompatible") {
          const fingerprint = await extensionConsentFingerprint(created);
          extensionDeviceConsentStore.grant(currentRuntimeConsentScope(), created.id, fingerprint, {
            css: true,
            javascript: false,
          });
        }
      }

      if (imported.hasRunnableJavaScript) {
        toast.success(
          `Imported "${created.name}". JavaScript extensions install disabled until you review and activate device access.`,
        );
      } else {
        toast.success(`Imported extension "${created.name}".`);
      }
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't import that extension file." }));
    } finally {
      setImporting(false);
    }
  };

  const handleRemoveConfirm = async (policy: "retain" | "purge") => {
    if (!removingExtension) return;
    try {
      await deleteExtension.mutateAsync({ id: removingExtension.id, dataPolicy: policy });
      extensionDeviceConsentStore.revoke(currentRuntimeConsentScope(), removingExtension.id);
      toast.success(
        policy === "purge"
          ? `Removed "${removingExtension.name}" and its local data.`
          : `Removed "${removingExtension.name}".`,
      );
      setRemovingExtension(null);
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't remove extension." }));
    }
  };

  return (
    <div
      id="settings-destination-extensions"
      className="scroll-mt-4 flex min-w-0 flex-col gap-3 rounded-xl transition-shadow duration-700"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)]">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground)]">
            <Puzzle size="0.875rem" className="shrink-0 text-[var(--primary)]" />
            Installed Extensions
          </div>
          <p className="mt-0.5 text-[0.625rem] text-[var(--muted-foreground)]">
            Import <code className="font-mono">.json</code>, <code className="font-mono">.css</code>, or{" "}
            <code className="font-mono">.js</code> add-ons and control device-level access.
          </p>
        </div>
        <div className="shrink-0">
          <input
            ref={importInputRef}
            type="file"
            accept=".json,.css,.js"
            className="hidden"
            onChange={(event) => void handleImportExtension(event)}
          />
          <button
            type="button"
            disabled={importing}
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {importing ? <Loader2 size="0.8125rem" className="animate-spin" /> : <Upload size="0.8125rem" />}
            Import Extension
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 rounded-xl bg-[var(--secondary)]/35 px-3 py-3 text-xs text-[var(--muted-foreground)] ring-1 ring-[var(--border)]">
          <Loader2 size="0.875rem" className="animate-spin" />
          Loading extensions…
        </div>
      ) : extensions.length === 0 ? (
        <div className="rounded-xl bg-[var(--secondary)]/35 px-3 py-4 text-center text-xs text-[var(--muted-foreground)] ring-1 ring-[var(--border)]">
          No extensions installed yet.
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {extensions.map((ext) => {
            const hasValidCss = isInjectableExtensionCss(ext.css);
            const hasValidJavaScript = extensionHasRunnableJavaScript(ext);
            const hasRunnableContent = hasValidCss || hasValidJavaScript;
            const isEffectivelyEnabled = ext.enabled && hasRunnableContent;
            const hasInvalidCss = Boolean(ext.css?.trim()) && !hasValidCss;
            const permissionCount = ext.permissions?.length ?? 0;

            return (
              <div
                key={ext.id}
                className="flex min-w-0 flex-col gap-2 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)]"
              >
                <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <button
                      type="button"
                      disabled={!hasRunnableContent && !ext.enabled}
                      aria-label={ext.enabled ? `Disable ${ext.name}` : `Enable ${ext.name}`}
                      aria-pressed={isEffectivelyEnabled}
                      onClick={() => updateExtension.mutate({ id: ext.id, enabled: !ext.enabled })}
                      className={cn(
                        "mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                        isEffectivelyEnabled
                          ? "bg-emerald-500/15 text-emerald-500 ring-emerald-500/35"
                          : "bg-[var(--background)] text-[var(--muted-foreground)] ring-[var(--border)] hover:text-[var(--foreground)]",
                      )}
                    >
                      <Power size="0.8125rem" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-[var(--foreground)]">{ext.name}</div>
                      {ext.description && (
                        <p className="mt-0.5 break-words text-[0.6875rem] leading-snug text-[var(--muted-foreground)]">
                          {ext.description}
                        </p>
                      )}
                      {(ext.packageId || ext.packageVersion || permissionCount > 0) && (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[0.625rem] text-[var(--muted-foreground)]">
                          {ext.packageId && (
                            <span className="rounded bg-[var(--background)] px-1.5 py-0.5 font-mono ring-1 ring-[var(--border)]">
                              {ext.packageId}
                            </span>
                          )}
                          {ext.packageVersion && (
                            <span className="rounded bg-[var(--background)] px-1.5 py-0.5 font-mono ring-1 ring-[var(--border)]">
                              v{ext.packageVersion}
                            </span>
                          )}
                          {permissionCount > 0 && (
                            <span>
                              {permissionCount} permission{permissionCount === 1 ? "" : "s"}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!hasRunnableContent}
                      onClick={() => setActivatingExtension(ext)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--background)] px-2.5 py-1.5 text-[0.6875rem] font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Shield size="0.75rem" />
                      Device access
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${ext.name}`}
                      onClick={() => setRemovingExtension(ext)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--destructive)]/10 hover:text-[var(--destructive)]"
                    >
                      <Trash2 size="0.75rem" />
                    </button>
                  </div>
                </div>

                {(hasInvalidCss || !hasRunnableContent) && (
                  <div className="flex items-start gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[0.625rem] text-amber-500 ring-1 ring-amber-500/25">
                    <AlertTriangle size="0.75rem" className="mt-0.5 shrink-0" />
                    <span>
                      {hasInvalidCss
                        ? "This extension's CSS is invalid or exceeds the size limit and will not be injected."
                        : "This extension has no runnable CSS or JavaScript content and remains inactive."}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {retainedData.length > 0 && (
        <section className="flex min-w-0 flex-col gap-2 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)]">
          <h3 className="text-xs font-semibold text-[var(--foreground)]">Retained extension data</h3>
          <div className="flex flex-col gap-2">
            {retainedData.map((record) => {
              const matchingExtension = record.packageId
                ? extensions.find((ext) => ext.packageId === record.packageId)
                : undefined;
              return (
                <div
                  key={record.id}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--background)]/55 p-2.5 ring-1 ring-[var(--border)]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-[var(--foreground)]">
                      {record.name || record.packageId || record.originalExtensionId}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.625rem] text-[var(--muted-foreground)]">
                      {record.packageId && <span className="font-mono">{record.packageId}</span>}
                      {record.packageVersion && <span className="font-mono">v{record.packageVersion}</span>}
                      <span>
                        {record.rowCount} row{record.rowCount === 1 ? "" : "s"}
                      </span>
                      <span>Kept {new Date(record.retainedAt).toLocaleDateString()}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {matchingExtension && (
                      <button
                        type="button"
                        disabled={reconnectData.isPending}
                        onClick={() =>
                          reconnectData.mutate(
                            { extensionId: matchingExtension.id, retentionId: record.id },
                            {
                              onSuccess: () =>
                                toast.success(`Reconnected retained data to "${matchingExtension.name}".`),
                            },
                          )
                        }
                        className="rounded-md bg-[var(--primary)] px-2.5 py-1 text-[0.6875rem] font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
                      >
                        Reconnect
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={purgeRetainedData.isPending}
                      onClick={() =>
                        purgeRetainedData.mutate(record.id, {
                          onSuccess: () => toast.success("Deleted retained extension data."),
                        })
                      }
                      className="rounded-md bg-[var(--destructive)]/10 px-2.5 py-1 text-[0.6875rem] font-medium text-[var(--destructive)] ring-1 ring-[var(--destructive)]/30 hover:bg-[var(--destructive)]/20 disabled:opacity-50"
                    >
                      Delete data
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className="rounded-xl bg-[var(--secondary)]/25 p-3 text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)] ring-1 ring-[var(--border)]">
        <div className="mb-1 flex items-center gap-1.5 font-semibold text-[var(--foreground)]">
          <Code2 size="0.75rem" />
          Extension JSON format
        </div>
        <p>
          Import a package JSON with <code className="font-mono">manifestVersion: 1</code>,{" "}
          <code className="font-mono">id</code>, <code className="font-mono">version</code>,{" "}
          <code className="font-mono">compatibility.deKoi</code>, and <code className="font-mono">entrypoints</code> (
          <code className="font-mono">css</code> / <code className="font-mono">js</code>), or a legacy JSON object with{" "}
          <code className="font-mono">name</code>, <code className="font-mono">css</code>, and{" "}
          <code className="font-mono">js</code>.
        </p>
      </div>

      {removingExtension &&
        createPortal(
          <ExtensionRemovalDialog
            extension={removingExtension}
            pending={deleteExtension.isPending}
            onCancel={() => setRemovingExtension(null)}
            onRemove={(policy) => void handleRemoveConfirm(policy)}
          />,
          document.body,
        )}

      {activatingExtension &&
        createPortal(
          <ExtensionActivationDialog
            extension={activatingExtension}
            compatibility={deviceActivation.compatibility}
            canActivate={deviceActivation.canActivate}
            consent={deviceActivation.consent}
            onCancel={() => setActivatingExtension(null)}
            onActivate={(activation) => {
              if (!activatingExtension.enabled) {
                updateExtension.mutate({ id: activatingExtension.id, enabled: true });
              }
              if (deviceActivation.grant(activation)) {
                toast.success(`Activated "${activatingExtension.name}" on this device.`);
                setActivatingExtension(null);
              } else {
                toast.error("Couldn't activate this extension on this device.");
              }
            }}
            onRevoke={() => {
              deviceActivation.revoke();
              toast.success(`Deactivated "${activatingExtension.name}" on this device.`);
              setActivatingExtension(null);
            }}
          />,
          document.body,
        )}
    </div>
  );
}

export function ImportSettings() {
  const qc = useQueryClient();
  const openModal = useUIStore((s) => s.openModal);
  const setActiveChatId = useChatStore((s) => s.setActiveChatId);
  const legacyFileInputRef = useRef<HTMLInputElement>(null);
  const [importingLegacy, setImportingLegacy] = useState(false);

  const handleLegacyFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || importingLegacy) return;
    setImportingLegacy(true);
    try {
      const header = new Uint8Array(await file.slice(0, 4).arrayBuffer());
      const isZip = header.length >= 2 && header[0] === 0x50 && header[1] === 0x4b;
      let result: { success?: boolean; error?: string; name?: string; message?: string };

      if (isZip) {
        result = await importApi.marinaraFile({
          file,
          fields: {
            timestampOverrides: JSON.stringify({
              createdAt: file.lastModified,
              updatedAt: file.lastModified,
            }),
          },
        });
      } else {
        const parsed = JSON.parse(await file.text()) as Record<string, unknown>;
        result = await importApi.marinara({
          ...parsed,
          timestampOverrides: {
            createdAt: file.lastModified,
            updatedAt: file.lastModified,
          },
        });
      }

      if (result?.success === false) {
        throw new Error(result.error ?? result.message ?? "Import failed.");
      }

      void qc.invalidateQueries();
      toast.success(result?.name ? `Imported "${result.name}".` : `Imported "${file.name}".`);
    } catch (error) {
      toast.error(toUserMessage(error, "importSettings"));
    } finally {
      setImportingLegacy(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ProfileImportSection />

      <div className="flex min-w-0 flex-col gap-2 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)]">
        <span className="text-xs font-semibold text-[var(--foreground)]">De-Koi & SillyTavern Imports</span>

        <input
          ref={legacyFileInputRef}
          type="file"
          accept=".dekoi.json,.marinara,.json,.zip"
          className="hidden"
          onChange={(event) => void handleLegacyFileChange(event)}
        />
        <button
          type="button"
          disabled={importingLegacy}
          onClick={() => legacyFileInputRef.current?.click()}
          className="flex min-w-0 items-center justify-center gap-2 rounded-lg bg-[var(--background)] px-3 py-2.5 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
        >
          {importingLegacy ? <Loader2 size="0.875rem" className="animate-spin" /> : <Upload size="0.875rem" />}
          Import De-Koi/Legacy File (.dekoi.json / .marinara / .json)
        </button>

        <button
          type="button"
          onClick={() => openModal("st-bulk-import")}
          className="flex min-w-0 items-center justify-center gap-2 rounded-lg bg-[var(--primary)]/12 px-3 py-2.5 text-xs font-semibold text-[var(--primary)] ring-1 ring-[var(--primary)]/35 transition-colors hover:bg-[var(--primary)]/20"
        >
          <FolderOpen size="0.875rem" />
          Import from SillyTavern Folder
        </button>

        <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
          <ImportButton
            label="Import Character (JSON/PNG)"
            accept=".json,.png"
            endpoint="/import/st-character"
            mode="auto"
            onImported={(data) => {
              void offerCardLintReview(data);
            }}
          />
          <ImportButton
            label="Import Chat (JSONL)"
            accept=".jsonl"
            endpoint="/import/st-chat"
            mode="file"
            onImported={(data) => {
              void qc.invalidateQueries({ queryKey: chatKeys.list() });
              if (data.chatId) setActiveChatId(data.chatId);
            }}
          />
          <ImportButton label="Import Preset (JSON)" accept=".json" endpoint="/import/st-preset" mode="json" />
          <ImportButton label="Import Lorebook (JSON)" accept=".json" endpoint="/import/st-lorebook" mode="json" />
        </div>
      </div>
    </div>
  );
}

export function AdvancedSettings() {
  const qc = useQueryClient();
  const remoteRuntimeUrl = useUIStore((s) => s.remoteRuntimeUrl);
  const setRemoteRuntimeUrl = useUIStore((s) => s.setRemoteRuntimeUrl);
  const debugMode = useUIStore((s) => s.debugMode);
  const setDebugMode = useUIStore((s) => s.setDebugMode);
  const setupIntent = useSetupJourneyStore((s) => s.intent);

  const [adminSecret, setAdminSecret] = useState(() => readAdminSecretStorage());
  const [refreshingApp, setRefreshingApp] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [openingRelease, setOpeningRelease] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResponse | null>(null);

  const remoteRuntimeSectionRef = useRef<HTMLDivElement>(null);
  const [remoteRuntimeVisible, setRemoteRuntimeVisible] = useState(() => typeof IntersectionObserver === "undefined");
  const [remoteRuntimeHealth, setRemoteRuntimeHealth] = useState<RemoteRuntimeHealthView>(() =>
    initialRemoteRuntimeHealth(remoteRuntimeUrl),
  );

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") {
      setRemoteRuntimeVisible(true);
      return;
    }
    const node = remoteRuntimeSectionRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setRemoteRuntimeVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.25 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const trimmed = remoteRuntimeUrl.trim();
    if (!trimmed) {
      setRemoteRuntimeHealth(initialRemoteRuntimeHealth(""));
      return;
    }
    if (!remoteRuntimeVisible) {
      setRemoteRuntimeHealth(initialRemoteRuntimeHealth(trimmed));
      return;
    }

    const controller = new AbortController();
    setRemoteRuntimeHealth({ status: "checking", message: "Checking remote runtime…" });
    void checkRemoteRuntimeHealth(trimmed, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setRemoteRuntimeHealth(result);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setRemoteRuntimeHealth(remoteRuntimeHealthErrorView(error));
      });
    return () => controller.abort();
  }, [remoteRuntimeUrl, remoteRuntimeVisible]);

  useEffect(() => {
    if (
      setupIntent &&
      !setupIntent.completed &&
      remoteRuntimeHealth.status === "ok" &&
      remoteRuntimeHealth.health.writable !== false
    ) {
      useSetupJourneyStore.getState().resume();
      useUIStore.getState().closeRightPanel();
      restoreSetupJourneyFocus("runtime");
    }
  }, [remoteRuntimeHealth, setupIntent]);

  const handleSaveAdminSecret = () => {
    const trimmed = adminSecret.trim();
    writeAdminSecretStorage(trimmed);
    setAdminSecret(trimmed);
    if (trimmed) {
      void qc.invalidateQueries({ queryKey: ["backups"] });
      toast.success("Admin Access secret saved.");
    } else {
      toast.success("Admin Access secret cleared.");
    }
  };

  const handleRefreshApp = async () => {
    if (refreshingApp) return;
    setRefreshingApp(true);
    try {
      await forceRefreshSpa();
    } catch (error) {
      setRefreshingApp(false);
      toast.error(toUserMessage(error, "refreshApp"));
    }
  };

  const handleCheckUpdates = async () => {
    if (checkingUpdates) return;
    setCheckingUpdates(true);
    try {
      const result = await updatesApi.check();
      setUpdateInfo(result);
      if (result.updateAvailable) {
        toast.info(`Update available: ${result.latestVersion}`);
      } else {
        toast.success("De-Koi is up to date.");
      }
    } catch (error) {
      toast.error(toUserMessage(error, "checkUpdates"));
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleOpenRelease = async () => {
    if (!updateInfo || openingRelease) return;
    setOpeningRelease(true);
    try {
      await openUpdateRelease(updateInfo, openExternalUrl);
    } catch (error) {
      toast.error(toUserMessage(error, "openUpdate"));
    } finally {
      setOpeningRelease(false);
    }
  };

  const healthTone = remoteRuntimeHealthDotTone(remoteRuntimeHealth.status);
  const healthDotClass =
    healthTone === "ok"
      ? "bg-emerald-500"
      : healthTone === "checking"
        ? "animate-pulse bg-sky-400"
        : healthTone === "warning"
          ? "bg-amber-500"
          : healthTone === "error"
            ? "bg-rose-500"
            : "bg-[var(--muted-foreground)]";

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <section
        id="settings-destination-admin-access"
        className="scroll-mt-4 flex min-w-0 flex-col gap-2 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)] transition-shadow duration-700"
      >
        <div className="flex items-center gap-1.5">
          <KeyRound size="0.875rem" className="shrink-0 text-[var(--primary)]" />
          <h3 className="text-xs font-semibold text-[var(--foreground)]">Admin Access</h3>
          <HelpTooltip text="Optional ADMIN_SECRET sent with privileged remote runtime actions. Stored only in this browser's local storage." />
        </div>
        <p className="text-[0.625rem] leading-relaxed text-[var(--muted-foreground)]">
          Enter your De-Koi server&apos;s <code className="font-mono">ADMIN_SECRET</code> to unlock privileged remote
          operations. Leave blank and save to clear.
        </p>
        <div className="flex min-w-0 gap-2 max-sm:flex-col">
          <input
            type="password"
            value={adminSecret}
            onChange={(event) => setAdminSecret(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                handleSaveAdminSecret();
              }
            }}
            autoComplete="off"
            placeholder="Server ADMIN_SECRET"
            aria-label="Admin Access secret"
            className="min-w-0 flex-1 rounded-lg bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
          />
          <button
            type="button"
            onClick={handleSaveAdminSecret}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-2 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
          >
            <Save size="0.75rem" />
            Save
          </button>
        </div>
      </section>

      <section className="flex min-w-0 flex-col gap-3 rounded-xl bg-[var(--secondary)]/35 p-3 ring-1 ring-[var(--border)]">
        <h3 className="text-xs font-semibold text-[var(--foreground)]">Runtime</h3>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--background)]/45 p-2.5 ring-1 ring-[var(--border)]">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-[var(--foreground)]">Refresh App</span>
            <HelpTooltip text="Clears browser runtime caches and reloads the latest app shell without deleting your De-Koi data." />
          </div>
          <button
            type="button"
            disabled={refreshingApp}
            onClick={() => void handleRefreshApp()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
          >
            {refreshingApp ? <Loader2 size="0.75rem" className="animate-spin" /> : <RefreshCw size="0.75rem" />}
            Refresh App
          </button>
        </div>

        <div className="flex min-w-0 flex-col gap-2 rounded-lg bg-[var(--background)]/45 p-2.5 ring-1 ring-[var(--border)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--foreground)]">
              <Sparkles size="0.75rem" className="text-[var(--primary)]" />
              App Updates
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={checkingUpdates}
                onClick={() => void handleCheckUpdates()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--secondary)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
              >
                {checkingUpdates ? <Loader2 size="0.75rem" className="animate-spin" /> : <RefreshCw size="0.75rem" />}
                Check for Updates
              </button>
              {updateInfo && canOpenUpdateRelease(updateInfo) && (
                <button
                  type="button"
                  disabled={openingRelease}
                  onClick={() => void handleOpenRelease()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-2.5 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {openingRelease ? (
                    <Loader2 size="0.75rem" className="animate-spin" />
                  ) : (
                    <ExternalLink size="0.75rem" />
                  )}
                  Open Release
                </button>
              )}
            </div>
          </div>

          {updateInfo && (
            <div className="flex flex-col gap-1 rounded-md bg-[var(--secondary)]/45 px-2.5 py-2 text-[0.6875rem] text-[var(--muted-foreground)]">
              <div>
                <span className="font-medium text-[var(--foreground)]">Current build:</span>{" "}
                {formatUpdateIdentity(updateInfo.currentVersion, updateInfo.currentCommit)}
              </div>
              <div>
                <span className="font-medium text-[var(--foreground)]">Latest release:</span>{" "}
                {formatUpdateIdentity(updateInfo.latestVersion, updateInfo.targetCommit)}
              </div>
              {updateInfo.manualUpdateHint && <p className="mt-0.5 leading-relaxed">{updateInfo.manualUpdateHint}</p>}
            </div>
          )}
        </div>

        <div
          ref={remoteRuntimeSectionRef}
          className="flex min-w-0 flex-col gap-2 rounded-lg bg-[var(--background)]/45 p-2.5 ring-1 ring-[var(--border)]"
        >
          <label className="flex min-w-0 flex-col gap-1">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--foreground)]">
              Remote Runtime URL
              <HelpTooltip text="Point De-Koi at a remote server (e.g. http://pi:7860). Leave blank to use the embedded local runtime." />
            </span>
            <input
              type="url"
              value={remoteRuntimeUrl}
              onChange={(event) => setRemoteRuntimeUrl(event.target.value)}
              placeholder="http://pi:7860"
              className="w-full min-w-0 rounded-lg bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--primary)]"
            />
          </label>

          <div
            role="status"
            aria-live="polite"
            className="flex min-w-0 items-start gap-2 rounded-lg bg-[var(--secondary)]/55 px-2.5 py-1.5 text-[0.6875rem] text-[var(--muted-foreground)] ring-1 ring-[var(--border)]"
          >
            <span className={cn("mt-1 h-2 w-2 shrink-0 rounded-full", healthDotClass)} aria-hidden="true" />
            <span className="min-w-0 break-words leading-relaxed">{remoteRuntimeHealth.message}</span>
          </div>
        </div>
      </section>

      <PromptOverridesEditor />

      <div className="rounded-xl bg-[var(--secondary)]/35 p-2.5 ring-1 ring-[var(--border)]">
        <ToggleSetting
          label="Debug mode"
          checked={debugMode}
          onChange={setDebugMode}
          help="Show developer diagnostics and agent debug panels when available."
        />
      </div>
    </div>
  );
}
