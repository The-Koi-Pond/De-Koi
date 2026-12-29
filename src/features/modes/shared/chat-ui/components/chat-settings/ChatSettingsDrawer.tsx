import { useQuery } from "@tanstack/react-query";
import { Compass, Regex, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import type { CharacterGroup } from "../../../../../../engine/contracts/types/character";
import {
  getEffectiveMemoryRecallEnabled,
  type Chat,
  type ChatMode,
} from "../../../../../../engine/contracts/types/chat";
import type { ChatPreset, ChatPresetSettings } from "../../../../../../engine/contracts/types/chat-preset";
import type { StoryProjectionPayload } from "../../../../../../engine/contracts/types/memory";
import {
  activeLorebookScopeReasonLabels,
  lorebookCanBeSelectedForContext,
  resolveActiveLorebookScopeReasons,
} from "../../../../../../engine/generation-core/lorebooks/active-lorebook-scope";
import { boolish } from "../../../../../../engine/generation/runtime-records";
import { storageApi } from "../../../../../../shared/api/storage-api";
import { storyContinuityApi } from "../../../../../../shared/api/story-continuity-api";
import { useEscapeOverlay } from "../../../../../../shared/hooks/use-escape-overlay";
import { useTTSConfig } from "../../../../../../shared/hooks/use-tts";
import { showAlertDialog, showConfirmDialog, showPromptDialog } from "../../../../../../shared/lib/app-dialogs";
import { parseCharacterDisplayData } from "../../../../../../shared/lib/character-display";
import { normalizeChatCharacterIds } from "../../../../../../shared/lib/chat-display";
import { filterLanguageGenerationConnections } from "../../../../../../shared/lib/connection-filters";
import { extractCreatorNotesCss } from "../../../../../../shared/lib/creator-notes-css";
import { toUserMessage } from "../../../../../../shared/lib/error-message";
import { useCharacterGroups, useCharacterSummariesByIds } from "../../../../../catalog/characters/index";
import {
  createChatPresetExportEnvelope,
  RoleplayWorkflowProfileDrawerControl,
  sanitizeChatPresetSettings,
  useApplyChatPreset,
  useChatPresets,
  useCreateChatPreset,
  useDeleteChatPreset,
  useDuplicateChatPreset,
  useImportChatPreset,
  useSaveChatPresetSettings,
  useSetActiveChatPreset,
  useUpdateChatPreset,
} from "../../../../../catalog/chat-presets/index";
import { useChatSummaries, useUpdateChat, useUpdateChatMetadata } from "../../../../../catalog/chats/index";
import { useConnections } from "../../../../../catalog/connections/index";
import { useLorebooks } from "../../../../../catalog/lorebooks/index";
import { usePersonaSummaries } from "../../../../../catalog/personas/index";
import { ChoiceSelectionModal, usePresetFull, usePresetSummaries } from "../../../../../catalog/presets/index";
import { isRegexScriptScoped, useRegexScripts, useUpdateRegexScript } from "../../../../../catalog/regex-scripts/index";
import { toastExportError, triggerDownloadWithToast } from "../../../../../shared/lib/export-feedback";
import { mergeDrawerCharacters, type DrawerCharacter } from "../../lib/chat-settings-character-search";
import {
  metadataChoiceSelections,
  metadataScopedRegexMode,
  metadataString,
  metadataStringArray,
} from "../../lib/chat-settings-metadata";
import { buildContinuityOverviewViewModel } from "../../lib/continuity-overview";
import { AdvancedParametersSection } from "../settings/AdvancedParametersSection";
import { ChatBasicSettingsSections } from "../settings/ChatBasicSettingsSections";
import { ChatPresetBar } from "../settings/ChatPresetBar";
import { ChatSettingsSection as Section } from "../settings/ChatSettingsSections";
import { ChatSpotifySourceSection } from "../settings/ChatSpotifySourceSection";
import { ContinuityOverviewPanel } from "../settings/ContinuityOverviewPanel";
import { ConversationNotesSection } from "../settings/ConversationNotesSection";
import { ConversationPromptSection } from "../settings/ConversationPromptSection";
import { LinkedFicSection } from "../settings/LinkedFicSection";
import { MemoryRecallMemoriesModal } from "../settings/MemoryRecallMemoriesModal";
import { ModePromptSettingsSections } from "../settings/ModePromptSettingsSections";
import { ScopedRegexCharacterGroups, ScopedRegexModeSelector } from "../settings/ScopedRegexControls";
import { StoryContinuityModal, storyContinuityQueryKey } from "../settings/StoryContinuityModal";
import { SummariesEditorModal } from "../summaries-editor";
import { AgentsSection } from "./AgentsSection";
import { AutomaticSummarizationSection } from "./AutomaticSummarizationSection";
import { AutonomousMessagingSection } from "./AutonomousMessagingSection";
import {
  isLiteBuild,
  MODE_INTRO_COPY,
  normalizeDrawerMode,
  presetHasLorebookMarker,
  type FirstMessagePrompt,
} from "./chat-settings-helpers";
import {
  CardThemingSection,
  CharacterWebResearchSection,
  ContextLimitSection,
  CrossChatAwarenessSection,
  DiscordMirrorSection,
  ManualRepliesSection,
  QualityCorrectionSection,
  ReasoningSection,
  VoiceNotesSection,
} from "./ChatSafetyAndLimitsSections";
import { CharactersSection } from "./CharactersSection";
import { CommandsSection } from "./CommandsSection";
import { ConnectedChatSection, ConnectedConversationSection } from "./ConnectedChatsSection";
import { FirstMessageConfirmDialog } from "./FirstMessageConfirmDialog";
import { FunctionCallingSection } from "./FunctionCallingSection";
import { GroupChatSection } from "./GroupChatSection";
import { LorebooksSection, type ActiveLorebookItem } from "./LorebooksSection";
import { MemoryRecallSection } from "./MemoryRecallSection";
import { PersonaSection } from "./PersonaSection";
import { TranslationSection } from "./TranslationSection";

interface ChatSettingsDrawerProps {
  chat: Chat;
  open: boolean;
  onClose: () => void;
  spriteArrangeMode?: boolean;
  onToggleSpriteArrange?: () => void;
  onResetSpritePlacements?: () => void;
  onSpriteSideChange?: (side: "left" | "right") => void;
  onOpenContinuityDirector?: () => void;
  settingsDestination?: string | null;
}

export function ChatSettingsDrawer(props: ChatSettingsDrawerProps) {
  const { chat, open, onClose } = props;
  const [contentReadyKey, setContentReadyKey] = useState<string | null>(null);
  const currentKey = open ? `${chat.id}` : null;

  useEscapeOverlay(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    onClose();
    return true;
  }, open);

  useEffect(() => {
    if (!open || !currentKey) {
      setContentReadyKey(null);
      return;
    }

    let cancelled = false;
    let idleId: number | null = null;
    let timeoutId: number | null = null;

    const rafId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      const win = window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      };
      if (typeof win.requestIdleCallback === "function") {
        idleId = win.requestIdleCallback(
          () => {
            if (!cancelled) setContentReadyKey(currentKey);
          },
          { timeout: 120 },
        );
      } else {
        timeoutId = window.setTimeout(() => {
          if (!cancelled) setContentReadyKey(currentKey);
        }, 32);
      }
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      const win = window as Window & { cancelIdleCallback?: (id: number) => void };
      if (idleId !== null && typeof win.cancelIdleCallback === "function") {
        win.cancelIdleCallback(idleId);
      }
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [currentKey, open]);

  if (!open) return null;

  if (contentReadyKey !== currentKey) {
    return createPortal(
      <div className="fixed inset-0 z-50 flex justify-end">
        <div className="fixed inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
        <aside
          aria-label="Chat Settings"
          className="relative z-10 flex h-full w-80 max-md:w-full flex-col border-l border-[var(--border)] bg-[var(--card)] shadow-2xl max-md:pt-[env(safe-area-inset-top)]"
        >
          <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
            <h2 className="text-sm font-semibold text-[var(--foreground)]">Chat Settings</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close chat settings"
              className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            >
              <X size="0.875rem" />
            </button>
          </div>
          <div className="flex flex-1 items-center justify-center p-6 text-xs text-[var(--muted-foreground)]">
            Preparing settings...
          </div>
        </aside>
      </div>,
      document.body,
    );
  }

  return <ChatSettingsDrawerBody {...props} />;
}

function ChatSettingsDrawerBody({
  chat,
  onClose,
  spriteArrangeMode = false,
  onToggleSpriteArrange,
  onResetSpritePlacements,
  onSpriteSideChange,
  onOpenContinuityDirector,
  settingsDestination = null,
}: ChatSettingsDrawerProps) {
  const metadata = useMemo<Record<string, unknown>>(
    () => (chat.metadata && typeof chat.metadata === "object" && !Array.isArray(chat.metadata) ? chat.metadata : {}),
    [chat.metadata],
  );

  const chatMode: ChatMode = normalizeDrawerMode(chat.mode);
  const isConversation = chatMode === "conversation";
  const isRoleplayMode = chatMode === "roleplay";
  const isSceneChat = metadata.sceneStatus === "active" || typeof metadata.sceneOriginChatId === "string";
  const liteBuild = isLiteBuild();

  const updateChat = useUpdateChat();
  const updateMeta = useUpdateChatMetadata();
  const handleMetadataPatch = useCallback(
    (patch: Record<string, unknown>) => {
      updateMeta.mutate({ id: chat.id, ...patch });
    },
    [chat.id, updateMeta],
  );

  // ── Data queries ──
  const connectionsQuery = useConnections();
  const connections = useMemo(() => connectionsQuery.data ?? [], [connectionsQuery.data]);
  const textConnectionsList = useMemo(
    () =>
      filterLanguageGenerationConnections(connections).map((connection) => ({
        id: connection.id,
        name: connection.name,
        model: connection.model ?? undefined,
        capabilities: connection.capabilities ? { vision: connection.capabilities.vision === true } : undefined,
      })),
    [connections],
  );
  const imageConnectionsList = useMemo(
    () => connections.filter((c) => c.provider === "image_generation"),
    [connections],
  );

  const { data: promptPresets, isLoading: promptPresetsLoading } = usePresetSummaries();
  const { data: currentPromptPresetFull } = usePresetFull(isConversation ? null : (chat.promptPresetId ?? null));

  const chatCharIds = useMemo(() => normalizeChatCharacterIds(chat.characterIds), [chat.characterIds]);
  const selectedCharactersQuery = useCharacterSummariesByIds(chatCharIds, chatCharIds.length > 0);
  const selectedCharacters = useMemo<DrawerCharacter[]>(
    () => mergeDrawerCharacters(selectedCharactersQuery.data as DrawerCharacter[] | undefined),
    [selectedCharactersQuery.data],
  );
  const { data: characterGroups = [] } = useCharacterGroups();
  const { data: personas = [] } = usePersonaSummaries();
  const activePersona = useMemo(
    () => (chat.personaId ? (personas.find((p) => p.id === chat.personaId) ?? null) : null),
    [chat.personaId, personas],
  );

  const { data: allChats } = useChatSummaries();
  const { data: lorebooks = [] } = useLorebooks();
  const { data: regexScripts = [] } = useRegexScripts(chatCharIds);
  const updateRegexScript = useUpdateRegexScript();
  const ttsConfig = useTTSConfig();

  // ── Chat Preset Bar state & handlers ──
  const presetFileInputRef = useRef<HTMLInputElement | null>(null);
  const { data: presetList = [] } = useChatPresets(chatMode, !isSceneChat);
  const createChatPreset = useCreateChatPreset();
  const saveChatPreset = useSaveChatPresetSettings();
  const duplicateChatPreset = useDuplicateChatPreset();
  const renameChatPreset = useUpdateChatPreset();
  const deleteChatPreset = useDeleteChatPreset();
  const applyChatPreset = useApplyChatPreset();
  const importChatPreset = useImportChatPreset();
  const setActiveChatPreset = useSetActiveChatPreset();

  const [renamingPreset, setRenamingPreset] = useState(false);
  const [renamePresetVal, setRenamePresetVal] = useState("");

  const isPresetDefault = (preset: ChatPreset) =>
    boolish(preset.isDefault ?? (preset as { default?: unknown }).default, false);
  const isPresetActive = (preset: ChatPreset) =>
    boolish(preset.isActive ?? (preset as { active?: unknown }).active, false);

  const selectedChatPreset = useMemo(() => {
    const appliedId = metadataString(metadata.appliedChatPresetId);
    if (appliedId) {
      const matched = presetList.find((preset) => preset.id === appliedId);
      if (matched) return matched;
    }
    return presetList.find((preset) => isPresetDefault(preset)) ?? null;
  }, [metadata.appliedChatPresetId, presetList]);

  const selectedChatPresetIsDefault = selectedChatPreset ? isPresetDefault(selectedChatPreset) : false;
  const selectedChatPresetIsActive = selectedChatPreset ? isPresetActive(selectedChatPreset) : false;

  const snapshotCurrentPresetSettings = (): ChatPresetSettings =>
    sanitizeChatPresetSettings(
      {
        connectionId: chat.connectionId ?? null,
        promptPresetId: isConversation ? null : (chat.promptPresetId ?? null),
        metadata: { ...metadata },
      },
      chatMode,
    );

  const handleSelectChatPreset = (presetId: string) => {
    if (!presetId || presetId === selectedChatPreset?.id) return;
    applyChatPreset.mutate({ presetId, chatId: chat.id });
  };

  const handleToggleDefaultChatPreset = () => {
    if (!selectedChatPreset || selectedChatPresetIsActive) return;
    setActiveChatPreset.mutate(selectedChatPreset.id);
  };

  const handleSaveIntoChatPreset = () => {
    if (!selectedChatPreset || selectedChatPresetIsDefault) return;
    saveChatPreset.mutate({ id: selectedChatPreset.id, settings: snapshotCurrentPresetSettings() });
  };

  const handleStartRenamePreset = () => {
    if (!selectedChatPreset || selectedChatPresetIsDefault) return;
    setRenamePresetVal(selectedChatPreset.name);
    setRenamingPreset(true);
  };

  const handleCommitRenamePreset = () => {
    setRenamingPreset(false);
    if (!selectedChatPreset || selectedChatPresetIsDefault) return;
    const trimmed = renamePresetVal.trim();
    if (!trimmed || trimmed === selectedChatPreset.name) return;
    renameChatPreset.mutate({ id: selectedChatPreset.id, name: trimmed });
  };

  const handleSaveAsChatPreset = async () => {
    const entered = await showPromptDialog({
      title: "Duplicate Preset",
      message: "Name for the new preset:",
      defaultValue: selectedChatPreset ? `${selectedChatPreset.name} Copy` : "New Preset",
      confirmLabel: "Create",
    });
    const trimmed = entered?.trim().slice(0, 120) ?? "";
    if (!trimmed) return;

    const settings = snapshotCurrentPresetSettings();
    if (!selectedChatPreset) {
      createChatPreset.mutate(
        { name: trimmed, mode: chatMode, settings },
        {
          onSuccess: (created) => {
            if (created?.id) applyChatPreset.mutate({ presetId: created.id, chatId: chat.id });
          },
        },
      );
      return;
    }

    duplicateChatPreset.mutate(
      { id: selectedChatPreset.id, name: trimmed },
      {
        onSuccess: (duplicated) => {
          if (!duplicated?.id) return;
          saveChatPreset.mutate(
            { id: duplicated.id, settings },
            {
              onSuccess: () => {
                applyChatPreset.mutate({ presetId: duplicated.id, chatId: chat.id });
              },
            },
          );
        },
      },
    );
  };

  const handleDeleteChatPreset = async () => {
    if (!selectedChatPreset || selectedChatPresetIsDefault) return;
    const confirmed = await showConfirmDialog({
      title: "Delete Preset",
      message: `Delete preset "${selectedChatPreset.name}"? This cannot be undone.`,
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;

    const deletingId = selectedChatPreset.id;
    const appliedPresetId = metadataString(metadata.appliedChatPresetId);
    const defaultPreset = presetList.find((preset) => isPresetDefault(preset)) ?? null;
    deleteChatPreset.mutate(deletingId, {
      onSuccess: () => {
        if (appliedPresetId === deletingId && defaultPreset) {
          applyChatPreset.mutate({ presetId: defaultPreset.id, chatId: chat.id });
        }
      },
    });
  };

  const handleExportChatPreset = () => {
    if (!selectedChatPreset) return;
    try {
      const envelope = createChatPresetExportEnvelope(selectedChatPreset);
      triggerDownloadWithToast(
        {
          filename: `${selectedChatPreset.name}.marinara-chat-preset.json`,
          blob: new Blob([JSON.stringify(envelope, null, 2)], { type: "application/json" }),
        },
        "Chat preset exported.",
      );
    } catch (error) {
      toastExportError(error, "Failed to export chat preset.");
    }
  };

  const handleImportChatPresetFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const created = await importChatPreset.mutateAsync(parsed);
      if (created?.id) {
        applyChatPreset.mutate({ presetId: created.id, chatId: chat.id });
      }
    } catch (error) {
      await showAlertDialog({
        title: "Import Failed",
        message: toUserMessage(error, { fallback: "Could not import chat preset file." }),
        tone: "destructive",
      });
    }
  };

  // ── Basic settings & name draft ──
  const [editingName, setEditingName] = useState(false);
  const [nameVal, setNameVal] = useState(chat.name);

  useEffect(() => {
    setEditingName(false);
    setNameVal(chat.name);
  }, [chat.id, chat.name]);

  const handleSaveName = () => {
    const trimmed = nameVal.trim();
    setEditingName(false);
    if (trimmed && trimmed !== chat.name) {
      updateChat.mutate({ id: chat.id, name: trimmed });
    }
  };

  // ── Mode prompt drafts ──
  const sceneSystemPrompt = metadataString(metadata.sceneSystemPrompt);
  const narratorStyleInstructions = metadataString(metadata.narratorStyleInstructions);
  const [narratorStyleDraft, setNarratorStyleDraft] = useState(narratorStyleInstructions);
  const [narratorStyleExpanded, setNarratorStyleExpanded] = useState(false);
  const [scenePromptDraft, setScenePromptDraft] = useState(sceneSystemPrompt);
  const [scenePromptExpanded, setScenePromptExpanded] = useState(false);

  useEffect(() => {
    setNarratorStyleDraft(narratorStyleInstructions);
  }, [chat.id, narratorStyleInstructions]);

  useEffect(() => {
    setScenePromptDraft(sceneSystemPrompt);
  }, [chat.id, sceneSystemPrompt]);

  // ── Modals state ──
  const [choiceModalPresetId, setChoiceModalPresetId] = useState<string | null>(null);
  const [showSummariesModal, setShowSummariesModal] = useState(false);
  const [showMemoriesModal, setShowMemoriesModal] = useState(false);
  const [showStoryModal, setShowStoryModal] = useState(false);
  const [firstMessagePrompt, setFirstMessagePrompt] = useState<FirstMessagePrompt | null>(null);

  const handlePresetChange = (presetId: string | null) => {
    updateChat.mutate(
      { id: chat.id, promptPresetId: presetId },
      {
        onSuccess: () => {
          if (!presetId) {
            setChoiceModalPresetId(null);
            return;
          }
          void storageApi
            .list("prompt-variables", { filters: { presetId } })
            .then((variables) => {
              setChoiceModalPresetId(variables.length > 0 ? presetId : null);
            })
            .catch(() => setChoiceModalPresetId(null));
        },
      },
    );
  };

  // ── Character display maps ──
  const charInfoMap = useMemo(() => {
    const map = new Map<string, { name: string; comment?: string | null }>();
    for (const character of selectedCharacters) {
      const display = parseCharacterDisplayData({ data: character.data, comment: character.comment });
      map.set(character.id, { name: display.name || "Unknown", comment: display.comment });
    }
    return map;
  }, [selectedCharacters]);

  const charNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const [id, info] of charInfoMap.entries()) {
      map.set(id, info.name);
    }
    return map;
  }, [charInfoMap]);

  // ── Lorebooks derived state ──
  const activeLorebookIds = useMemo(
    () => metadataStringArray(metadata.activeLorebookIds),
    [metadata.activeLorebookIds],
  );
  const lorebookScopeContext = useMemo(
    () => ({
      chat: {
        id: chat.id,
        mode: chat.mode,
        metadata,
        activeLorebookIds,
        personaId: chat.personaId,
      },
      characters: chatCharIds.map((id) => ({ id })),
      persona: activePersona ? { id: activePersona.id, name: activePersona.name } : null,
    }),
    [activeLorebookIds, activePersona, chat.id, chat.mode, chat.personaId, chatCharIds, metadata],
  );

  const activeLorebooks = useMemo<ActiveLorebookItem[]>(() => {
    const items: ActiveLorebookItem[] = [];
    for (const lb of lorebooks) {
      const reasons = resolveActiveLorebookScopeReasons(lb, lorebookScopeContext);
      const isPinned = activeLorebookIds.includes(lb.id);
      if (reasons.length === 0 && !isPinned) continue;
      items.push({
        id: lb.id,
        name: lb.name,
        isPinned,
        reasons: activeLorebookScopeReasonLabels(reasons),
      });
    }
    return items;
  }, [activeLorebookIds, lorebookScopeContext, lorebooks]);

  const selectableLorebooks = useMemo(
    () => lorebooks.filter((lb) => lorebookCanBeSelectedForContext(lb, lorebookScopeContext)),
    [lorebookScopeContext, lorebooks],
  );

  const currentPromptPresetHasVariables = (currentPromptPresetFull?.choiceBlocks?.length ?? 0) > 0;
  const currentPromptPresetHasLorebookMarker = useMemo(
    () => presetHasLorebookMarker(currentPromptPresetFull?.sections),
    [currentPromptPresetFull?.sections],
  );
  const showLorebookMarkerWarning =
    !!chat.promptPresetId && activeLorebooks.length > 0 && !currentPromptPresetHasLorebookMarker;

  // ── Continuity overview ──
  const storyContinuityQuery = useQuery({
    queryKey: storyContinuityQueryKey(chat.id),
    queryFn: () => storyContinuityApi.getState(chat.id),
    enabled: isRoleplayMode,
  });

  const storyCounts = useMemo(() => {
    if (!isRoleplayMode || !storyContinuityQuery.data) return undefined;
    const { projections, jobs } = storyContinuityQuery.data;
    let episodes = 0;
    let arcs = 0;
    let stale = 0;
    for (const projection of projections) {
      const payload = projection.payload as Partial<StoryProjectionPayload> | null | undefined;
      if (projection.status === "stale") stale += 1;
      if (projection.status === "active" || projection.status === "pinned") {
        if (payload?.level === "arc") arcs += 1;
        else if (payload?.level === "episode") episodes += 1;
      }
    }
    const pending = jobs.filter(
      (job) => job.status === "pending" || job.status === "processing" || job.status === "retryable",
    ).length;
    return { episodes, arcs, stale, pending };
  }, [isRoleplayMode, storyContinuityQuery.data]);

  const continuityOverviewModel = useMemo(
    () =>
      buildContinuityOverviewViewModel({
        chatMode,
        metadata,
        activeLorebookCount: activeLorebooks.length,
        storyCounts,
      }),
    [activeLorebooks.length, chatMode, metadata, storyCounts],
  );
  const activeContinuityCount = useMemo(
    () => continuityOverviewModel.sections.filter((section) => section.status === "active").length,
    [continuityOverviewModel.sections],
  );

  // ── Scoped regex & card CSS ──
  const scopedRegexScripts = useMemo(
    () => regexScripts.filter((script) => isRegexScriptScoped(script)),
    [regexScripts],
  );

  const cardCssCharacters = useMemo(() => {
    const result: Array<{ id: string; name: string }> = [];
    const byId = new Map(selectedCharacters.map((c) => [c.id, c]));
    for (const charId of chatCharIds) {
      const character = byId.get(charId);
      if (!character) continue;
      try {
        const parsed = typeof character.data === "string" ? JSON.parse(character.data) : character.data;
        const notes =
          parsed && typeof parsed === "object" && typeof (parsed as Record<string, unknown>).creator_notes === "string"
            ? ((parsed as Record<string, unknown>).creator_notes as string)
            : "";
        if (!notes) continue;
        if (extractCreatorNotesCss(notes).css.trim()) {
          const display = parseCharacterDisplayData({ data: character.data, comment: character.comment });
          result.push({ id: charId, name: display.name || "Character" });
        }
      } catch {
        // Ignore malformed character data
      }
    }
    return result;
  }, [chatCharIds, selectedCharacters]);

  // ── Advanced parameters inherited prompt preset ──
  const chatPromptPresetId =
    typeof chat.promptPresetId === "string" && chat.promptPresetId.trim() ? chat.promptPresetId.trim() : null;
  const activeConnection = useMemo(
    () =>
      chat.connectionId && chat.connectionId !== "random"
        ? (connections.find((c) => c.id === chat.connectionId) ?? null)
        : null,
    [chat.connectionId, connections],
  );
  const defaultPromptPresetId = useMemo(() => {
    if (!isRoleplayMode) return null;
    const def = (promptPresets ?? []).find((p) =>
      boolish(
        (p as { isDefault?: unknown; default?: unknown }).isDefault ?? (p as { default?: unknown }).default,
        false,
      ),
    );
    return def?.id ?? null;
  }, [isRoleplayMode, promptPresets]);
  const connectionPromptPresetId =
    isRoleplayMode && typeof activeConnection?.promptPresetId === "string" && activeConnection.promptPresetId.trim()
      ? activeConnection.promptPresetId.trim()
      : null;
  const advancedPromptPresetId = isRoleplayMode
    ? (chatPromptPresetId ?? connectionPromptPresetId ?? defaultPromptPresetId)
    : null;
  const advancedPromptPresetQuery = usePresetFull(advancedPromptPresetId);
  const connectionInheritancePending =
    !isConversation && !!chat.connectionId && chat.connectionId !== "random" && connectionsQuery.isLoading;
  const defaultPromptPresetPending =
    isRoleplayMode && !connectionPromptPresetId && !chatPromptPresetId && promptPresetsLoading;
  const inheritedGenerationParametersPending =
    connectionInheritancePending ||
    defaultPromptPresetPending ||
    Boolean(isRoleplayMode && advancedPromptPresetId && advancedPromptPresetQuery.isLoading);

  const presetChoices = useMemo(() => metadataChoiceSelections(metadata.presetChoices), [metadata.presetChoices]);
  const visionConnectionId = metadataString(metadata.visionConnectionId) || null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <aside
        aria-label="Chat Settings"
        className="relative z-10 flex h-full w-80 max-md:w-full flex-col border-l border-[var(--border)] bg-[var(--card)] shadow-2xl max-md:pt-[env(safe-area-inset-top)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
          <h2 className="text-sm font-semibold text-[var(--foreground)]">Chat Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat settings"
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <X size="0.875rem" />
          </button>
        </div>

        {/* Preset bar */}
        {!isSceneChat && (
          <ChatPresetBar
            fileInputRef={presetFileInputRef}
            isConversation={isConversation}
            presetList={presetList}
            selectedChatPreset={selectedChatPreset}
            selectedChatPresetIsActive={selectedChatPresetIsActive}
            selectedChatPresetIsDefault={selectedChatPresetIsDefault}
            renamingPreset={renamingPreset}
            renamePresetVal={renamePresetVal}
            defaultTogglePending={setActiveChatPreset.isPending}
            onImportFile={(event) => void handleImportChatPresetFile(event)}
            onRenamePresetValChange={setRenamePresetVal}
            onCommitRenamePreset={handleCommitRenamePreset}
            onCancelRenamePreset={() => setRenamingPreset(false)}
            onSelectPreset={handleSelectChatPreset}
            onToggleDefaultPreset={handleToggleDefaultChatPreset}
            onSaveIntoPreset={handleSaveIntoChatPreset}
            onStartRenamePreset={handleStartRenamePreset}
            onSaveAsPreset={() => void handleSaveAsChatPreset()}
            onImportClick={() => presetFileInputRef.current?.click()}
            onExportPreset={handleExportChatPreset}
            onDeletePreset={() => void handleDeleteChatPreset()}
          />
        )}

        {/* Workflow profile control (roleplay mode) */}
        {isRoleplayMode && (
          <RoleplayWorkflowProfileDrawerControl
            chat={chat}
            revealFromDiscovery={settingsDestination === "chat-settings-workflow-profile"}
          />
        )}

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto overscroll-contain">
          {/* Mode intro */}
          <div className="border-b border-[var(--border)] px-4 py-3">
            <p className="text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
              {MODE_INTRO_COPY[chatMode]}
            </p>
          </div>

          {/* 1. Basic Settings */}
          <ChatBasicSettingsSections
            chat={chat}
            isConversation={isConversation}
            sceneSystemPrompt={sceneSystemPrompt}
            editingName={editingName}
            nameVal={nameVal}
            textConnectionsList={textConnectionsList}
            visionConnectionId={visionConnectionId}
            presets={promptPresets as ChatPreset[] | undefined}
            currentPromptPresetHasVariables={currentPromptPresetHasVariables}
            showLorebookMarkerWarning={showLorebookMarkerWarning}
            onNameValChange={setNameVal}
            onEditName={() => {
              setNameVal(chat.name);
              setEditingName(true);
            }}
            onSaveName={handleSaveName}
            onConnectionChange={(connectionId) => updateChat.mutate({ id: chat.id, connectionId })}
            onVisionConnectionChange={(connectionId) => handleMetadataPatch({ visionConnectionId: connectionId })}
            onPresetChange={handlePresetChange}
            onEditPresetChoices={() => {
              if (chat.promptPresetId) setChoiceModalPresetId(chat.promptPresetId);
            }}
          />

          {/* 2. Characters */}
          <CharactersSection
            chat={chat}
            metadata={metadata}
            isConversation={isConversation}
            chatCharIds={chatCharIds}
            selectedCharacters={selectedCharacters}
            characterGroups={characterGroups as CharacterGroup[]}
            onCloseDrawer={onClose}
            onPromptFirstMessage={setFirstMessagePrompt}
          />

          {/* 3. Persona */}
          <PersonaSection chat={chat} />

          {/* 4. Mode Prompt Settings */}
          <ModePromptSettingsSections
            isRoleplayMode={isRoleplayMode}
            sceneSystemPrompt={sceneSystemPrompt}
            narratorStyleDraft={narratorStyleDraft}
            narratorStyleInstructions={narratorStyleInstructions}
            narratorStyleExpanded={narratorStyleExpanded}
            scenePromptDraft={scenePromptDraft}
            scenePromptExpanded={scenePromptExpanded}
            onNarratorStyleDraftChange={setNarratorStyleDraft}
            onNarratorStyleExpandedChange={setNarratorStyleExpanded}
            onScenePromptDraftChange={setScenePromptDraft}
            onScenePromptExpandedChange={setScenePromptExpanded}
            onMetadataPatch={handleMetadataPatch}
          />

          {/* 5. Texting Quality / Roleplay Quality */}
          {(isRoleplayMode || isConversation) && (
            <QualityCorrectionSection
              isConversation={isConversation}
              metadata={metadata}
              onMetadataPatch={handleMetadataPatch}
            />
          )}

          {/* 6. Continuity */}
          <Section
            id="chat-settings-continuity"
            label="Continuity"
            icon={<Compass size="0.875rem" />}
            count={activeContinuityCount}
            help="Overview of active continuity sources for this chat."
          >
            <ContinuityOverviewPanel
              model={continuityOverviewModel}
              onOpenMemories={() => setShowMemoriesModal(true)}
              onOpenDirector={onOpenContinuityDirector}
              onOpenSummaries={() => setShowSummariesModal(true)}
              onOpenStory={() => setShowStoryModal(true)}
            />
          </Section>

          {/* 7. Conversation Prompt */}
          {isConversation && <ConversationPromptSection chat={chat} metadata={metadata} updateMeta={updateMeta} />}

          {/* 8. Manual Replies */}
          {isConversation && <ManualRepliesSection metadata={metadata} onMetadataPatch={handleMetadataPatch} />}

          {/* 9. Group Chat */}
          {chatCharIds.length > 1 && !isConversation && (
            <GroupChatSection chat={chat} metadata={metadata} onMetadataPatch={handleMetadataPatch} />
          )}

          {/* 10. Autonomous Messaging */}
          {isConversation && (
            <AutonomousMessagingSection
              chat={chat}
              metadata={metadata}
              chatCharIds={chatCharIds}
              charNameMap={charNameMap}
              onMetadataPatch={handleMetadataPatch}
            />
          )}

          {/* 11. Commands */}
          {isConversation && (
            <CommandsSection
              chat={chat}
              metadata={metadata}
              imageConnectionsList={imageConnectionsList}
              onMetadataPatch={handleMetadataPatch}
            />
          )}

          {/* 12. Voice Notes */}
          {isConversation && (
            <VoiceNotesSection
              metadata={metadata}
              ttsEnabled={ttsConfig.data?.enabled === true}
              chatCharIds={chatCharIds}
              charNameMap={charNameMap}
              onMetadataPatch={handleMetadataPatch}
            />
          )}

          {/* 13. Cross-Chat Awareness */}
          {isConversation && <CrossChatAwarenessSection metadata={metadata} onMetadataPatch={handleMetadataPatch} />}

          {/* 14. Connected Chat */}
          {isConversation && <ConnectedChatSection chat={chat} allChats={allChats} />}

          {/* 15. Connected Conversation */}
          {isRoleplayMode && (
            <ConnectedConversationSection
              chat={chat}
              metadata={metadata}
              allChats={allChats}
              onMetadataPatch={handleMetadataPatch}
            />
          )}

          {/* 16. Conversation Notes */}
          {!isConversation && !!chat.connectedChatId && <ConversationNotesSection chatId={chat.id} />}

          {/* 17. Linked Fic */}
          {(isRoleplayMode || isConversation) && <LinkedFicSection chat={chat} />}

          {/* 18. Lorebooks */}
          <LorebooksSection
            metadata={metadata}
            activeLorebookIds={activeLorebookIds}
            activeLorebooks={activeLorebooks}
            selectableLorebooks={selectableLorebooks}
            onMetadataPatch={handleMetadataPatch}
          />

          {/* 19. Scoped Regex Scripts */}
          <Section
            label="Scoped Regex Scripts"
            icon={<Regex size="0.875rem" />}
            count={scopedRegexScripts.length}
            help="Control how character-scoped regex scripts run alongside global regex scripts."
          >
            <ScopedRegexModeSelector
              mode={metadataScopedRegexMode(metadata.scopedRegexMode)}
              onChange={(mode) => handleMetadataPatch({ scopedRegexMode: mode })}
            />
            <ScopedRegexCharacterGroups
              scripts={scopedRegexScripts}
              charInfoMap={charInfoMap}
              onToggle={(id, enabled) => updateRegexScript.mutate({ id, enabled })}
            />
          </Section>

          {/* 20. Card Theming */}
          {cardCssCharacters.length > 0 && (
            <CardThemingSection
              metadata={metadata}
              cardCssCharacters={cardCssCharacters}
              onMetadataPatch={handleMetadataPatch}
            />
          )}

          {/* 21. Agents */}
          {!isConversation && (
            <AgentsSection
              chat={chat}
              chatMode={chatMode}
              isRoleplayMode={isRoleplayMode}
              metadata={metadata}
              lorebooks={lorebooks}
              chatCharacters={selectedCharacters}
              charactersLoading={selectedCharactersQuery.isLoading}
              activePersona={activePersona}
              spriteArrangeMode={spriteArrangeMode}
              onToggleSpriteArrange={onToggleSpriteArrange}
              onResetSpritePlacements={onResetSpritePlacements}
              onSpriteSideChange={onSpriteSideChange}
              onMetadataPatch={handleMetadataPatch}
              onCloseDrawer={onClose}
            />
          )}

          {/* 22. Memory Recall (conversation slot) */}
          {isConversation && !liteBuild && (
            <MemoryRecallSection
              chat={chat}
              metadata={metadata}
              isRoleplayMode={isRoleplayMode}
              connections={connections}
              connectionsLoading={connectionsQuery.isLoading}
              onMetadataPatch={handleMetadataPatch}
              onOpenMemories={() => setShowMemoriesModal(true)}
              onCloseDrawer={onClose}
            />
          )}

          {/* 23. Automatic Summarization */}
          {isConversation && (
            <AutomaticSummarizationSection
              chatId={chat.id}
              metadata={metadata}
              onMetadataPatch={handleMetadataPatch}
              onOpenSummaries={() => setShowSummariesModal(true)}
            />
          )}

          {/* 24. Spotify Source */}
          <ChatSpotifySourceSection metadata={metadata} onMetadataPatch={handleMetadataPatch} />

          {/* 25. Discord Mirror */}
          <DiscordMirrorSection metadata={metadata} onMetadataPatch={handleMetadataPatch} />

          {/* 26. Function Calling */}
          <FunctionCallingSection metadata={metadata} onMetadataPatch={handleMetadataPatch} />

          {/* 27. Memory Recall (non-conversation slot) */}
          {!isConversation && !liteBuild && (
            <MemoryRecallSection
              chat={chat}
              metadata={metadata}
              isRoleplayMode={isRoleplayMode}
              connections={connections}
              connectionsLoading={connectionsQuery.isLoading}
              onMetadataPatch={handleMetadataPatch}
              onOpenMemories={() => setShowMemoriesModal(true)}
              onCloseDrawer={onClose}
            />
          )}

          {/* 28. Translation */}
          <TranslationSection
            metadata={metadata}
            textConnectionsList={textConnectionsList}
            onMetadataPatch={handleMetadataPatch}
          />

          {/* 29. Advanced Parameters */}
          <AdvancedParametersSection
            chat={chat}
            metadata={metadata}
            updateMeta={updateMeta}
            mode={chat.mode}
            connectionId={chat.connectionId ?? null}
            connections={connections}
            promptPresetParameters={advancedPromptPresetQuery.data?.preset?.parameters}
            inheritedGenerationParametersPending={inheritedGenerationParametersPending}
          />

          {/* 30. Context Limit */}
          <ContextLimitSection metadata={metadata} onMetadataPatch={handleMetadataPatch} />

          {/* 31. Character Web Research */}
          {(isConversation || isRoleplayMode) && (
            <CharacterWebResearchSection metadata={metadata} onMetadataPatch={handleMetadataPatch} />
          )}

          {/* 32. Reasoning */}
          <ReasoningSection
            isConversation={isConversation}
            isRoleplayMode={isRoleplayMode}
            metadata={metadata}
            onMetadataPatch={handleMetadataPatch}
          />
        </div>
      </aside>

      {/* Modals */}
      <ChoiceSelectionModal
        open={!!choiceModalPresetId}
        onClose={() => setChoiceModalPresetId(null)}
        presetId={choiceModalPresetId}
        chatId={chat.id}
        existingChoices={presetChoices}
      />

      <SummariesEditorModal chat={chat} open={showSummariesModal} onClose={() => setShowSummariesModal(false)} />

      <MemoryRecallMemoriesModal
        chatId={chat.id}
        open={showMemoriesModal}
        onClose={() => setShowMemoriesModal(false)}
        memoryCaptureEnabled={getEffectiveMemoryRecallEnabled(chat.mode, metadata)}
      />

      <StoryContinuityModal chatId={chat.id} open={showStoryModal} onClose={() => setShowStoryModal(false)} />

      <FirstMessageConfirmDialog
        chatId={chat.id}
        prompt={firstMessagePrompt}
        onClose={() => setFirstMessagePrompt(null)}
      />
    </div>,
    document.body,
  );
}
