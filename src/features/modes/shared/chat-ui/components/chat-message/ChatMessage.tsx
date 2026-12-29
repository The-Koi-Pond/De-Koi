import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
import { useShallow } from "zustand/react/shallow";
import type { Message, MessageSwipe } from "../../../../../../engine/contracts/types/chat";
import { resolveAvatarFileUrl } from "../../../../../../shared/api/local-file-api";
import { useTranslate } from "../../../../../../shared/hooks/use-translate";
import { createMessageMacroResolver } from "../../../../../../shared/lib/chat-macros";
import { playTextBlip } from "../../../../../../shared/lib/text-blip-sound";
import { normalizeAvatarCropValue } from "../../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../../../shared/stores/ui.store";
import { readScopedRegexMode, useApplyRegex } from "../../../../../catalog/regex-scripts/regex-application";
import { useMessageSpeech } from "../../hooks/use-message-speech";
import { mergedGroupDisplayLabel, mergedGroupNames } from "../../lib/merged-group-label";
import { messageAttachmentsFromExtra } from "../../lib/message-attachments";
import { readStoredThinking } from "../../lib/message-thinking";
import { resolvePromptSnapshotFromExtra } from "../../lib/prompt-snapshot";
import { buildSaveMomentSource, type SaveMomentDestination, type SaveMomentSource } from "../../lib/save-moment";
import type {
  CharacterMap,
  ExpressionAvatarResolver,
  MessageSelectionToggle,
  PeekPromptOptions,
  PersonaInfo,
  RegenerateOptions,
} from "../../types";
import { hasGenerationReplayDetails } from "../GenerationReplayDetailsModal";
import { formatGenerationDuration, formatGenerationLabel, formatMessageTime } from "./chat-message-generation";
import { hasMeaningfulHtmlTag, renderMessageContent } from "./chat-message-html";
import { ConversationMessageView } from "./ConversationMessageView";
import {
  HiddenFromAIBadge,
  MERGED_FALLBACK_NAME_COLORS,
  useMergedIdentityCycle,
  type MergedAvatarEntry,
} from "./MessageAvatars";
import { MessageOverlays } from "./MessageOverlays";
import { RoleplayMessageView } from "./RoleplayMessageView";
import { RoleplayNarratorView, SystemMessageView } from "./SystemAndNarratorViews";

const INTERACTIVE_TARGET_SELECTOR =
  "button, a, textarea, input, select, label, [role='button'], [contenteditable='true'], .mari-message-actions";
const DOUBLE_TAP_WINDOW_MS = 350;

interface ChatMessageProps {
  message: Message & {
    swipes?: Array<{ id?: string; content: string; characterId?: string | null; extra?: MessageSwipe["extra"] }>;
  };
  isStreaming?: boolean;
  onDelete?: (messageId: string) => void;
  onRegenerate?: (messageId: string, options?: RegenerateOptions) => void | Promise<void>;
  onEdit?: (messageId: string, content: string) => void | Promise<void>;
  onSetActiveSwipe?: (messageId: string, index: number) => void;
  onToggleConversationStart?: (messageId: string, current: boolean) => void;
  onToggleHiddenFromAI?: (messageId: string, current: boolean) => void;
  onPeekPrompt?: (options?: PeekPromptOptions) => void;
  onBranch?: (messageId: string) => void | Promise<void>;
  onOpenCharacterProfile?: (characterId: string, anchorRect: DOMRect) => void;
  onSaveMomentSummary?: (source: SaveMomentSource) => void;
  onIllustrateMoment?: (source: SaveMomentSource) => void | Promise<void>;
  onCloneSceneFromHere?: (messageId: string) => void;
  saveMomentDestinations?: readonly SaveMomentDestination[];
  onSaveMomentDestination?: (destinationId: string, source: SaveMomentSource) => void | Promise<void>;
  isCloneSceneFromHereDisabled?: boolean;
  isLastAssistantMessage?: boolean;
  characterMap?: CharacterMap;
  chatMode?: string;
  isGrouped?: boolean;
  personaInfo?: PersonaInfo;
  groupChatMode?: string;
  chatCharacterIds?: string[];
  expressionAvatarResolver?: ExpressionAvatarResolver;
  messageDepth?: number;
  messageIndex?: number;
  messageOrderIndex?: number;
  multiSelectMode?: boolean;
  isSelected?: boolean;
  onToggleSelect?: (toggle: MessageSelectionToggle) => void;
  showInlineReasoning?: boolean;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(INTERACTIVE_TARGET_SELECTOR));
}

function isCoarsePointer(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
}

function ChatMessageInner({
  message,
  isStreaming = false,
  onDelete,
  onRegenerate,
  onEdit,
  onSetActiveSwipe,
  onToggleConversationStart,
  onToggleHiddenFromAI,
  onPeekPrompt,
  onBranch,
  onOpenCharacterProfile,
  onSaveMomentSummary,
  onIllustrateMoment,
  onCloneSceneFromHere,
  saveMomentDestinations,
  onSaveMomentDestination,
  isCloneSceneFromHereDisabled,
  characterMap,
  chatMode,
  isGrouped = false,
  personaInfo,
  groupChatMode,
  chatCharacterIds,
  expressionAvatarResolver,
  messageDepth,
  messageIndex,
  messageOrderIndex,
  multiSelectMode = false,
  isSelected = false,
  onToggleSelect,
  showInlineReasoning = false,
}: ChatMessageProps) {
  const ui = useUIStore(
    useShallow((s) => ({
      chatFontSize: s.chatFontSize,
      chatFontColor: s.chatFontColor,
      chatFontOpacity: s.chatFontOpacity,
      roleplayAvatarStyle: s.roleplayAvatarStyle,
      roleplayAvatarScale: s.roleplayAvatarScale,
      textStrokeWidth: s.textStrokeWidth,
      textStrokeColor: s.textStrokeColor,
      showModelName: s.showModelName,
      showTokenUsage: s.showTokenUsage,
      showMessageNumbers: s.showMessageNumbers,
      guideGenerations: s.guideGenerations,
      theme: s.theme,
      collapseHiddenMessages: s.summaryPopoverSettings.collapseHiddenMessages,
      editMessagesOnDoubleClick: s.editMessagesOnDoubleClick,
      quoteFormat: s.quoteFormat,
      textBlipMode: s.textBlipMode,
      customTextBlipSound: s.customTextBlipSound,
    })),
  );

  const scopedRegexMode = useChatStore((s) => readScopedRegexMode(s.activeChat?.metadata?.scopedRegexMode));
  const { applyToAIOutput, applyToUserDisplay } = useApplyRegex(chatCharacterIds);
  const { translations, translating, translate, cancelTranslation } = useTranslate();

  const msgRef = useRef<HTMLDivElement>(null);
  const savedScrollRef = useRef<{ container: HTMLElement; scrollTop: number } | null>(null);
  const lastTapAtRef = useRef(0);
  const resolvedAvatarUrlCacheRef = useRef<Map<string, string>>(new Map());
  const streamBlipStateRef = useRef<{ messageId: string; length: number }>({
    messageId: message.id,
    length: message.content.length,
  });

  const [editing, setEditing] = useState(false);
  const [showActions, setShowActions] = useState(false);
  const [showThinking, setShowThinking] = useState(false);
  const [showGenerationReplay, setShowGenerationReplay] = useState(false);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [lightboxPrompt, setLightboxPrompt] = useState<string | null>(null);
  const [manuallyExpandedHidden, setManuallyExpandedHidden] = useState(false);

  const isSystem = message.role === "system";
  const isUser = message.role === "user";
  const isNarrator = message.role === "narrator";
  const isRoleplay = chatMode === "roleplay";

  const extraRecord = (message.extra ?? {}) as unknown as Record<string, unknown>;
  const isHiddenFromAI = extraRecord.hiddenFromAI === true || extraRecord.hiddenFromAi === true;
  const isHiddenExpanded =
    isHiddenFromAI && (!ui.collapseHiddenMessages || manuallyExpandedHidden || editing || isStreaming);
  const isHiddenCollapsed = isHiddenFromAI && ui.collapseHiddenMessages && !isHiddenExpanded;
  const isConversationStart = message.extra?.isConversationStart === true;

  useEffect(() => {
    setManuallyExpandedHidden(false);
  }, [message.id, isHiddenFromAI, ui.collapseHiddenMessages]);

  const scopedCharacterMap = useMemo(() => {
    if (!characterMap) return new Map() as CharacterMap;
    if (!chatCharacterIds?.length) return characterMap;
    const filtered: CharacterMap = new Map();
    for (const id of chatCharacterIds) {
      const entry = characterMap.get(id);
      if (entry) filtered.set(id, entry);
    }
    return filtered;
  }, [characterMap, chatCharacterIds]);

  const charInfo = message.characterId ? scopedCharacterMap.get(message.characterId) : undefined;
  const primaryCharInfo = useMemo(() => {
    if (charInfo) return charInfo;
    for (const entry of scopedCharacterMap.values()) {
      if (entry) return entry;
    }
    return undefined;
  }, [charInfo, scopedCharacterMap]);

  const msgPersona = isUser ? (message.extra?.personaSnapshot ?? null) : null;
  const userName = msgPersona?.name ?? personaInfo?.name ?? "You";
  const charName = primaryCharInfo?.name ?? "Assistant";

  const isMerged = groupChatMode === "merged" && !isUser && (chatCharacterIds?.length ?? 0) > 1;
  const mergedNames = useMemo(
    () => (isMerged ? mergedGroupNames(chatCharacterIds, characterMap) : []),
    [characterMap, chatCharacterIds, isMerged],
  );
  const mergedDisplayName = useMemo(
    () => (isMerged ? mergedGroupDisplayLabel(mergedNames) : ""),
    [isMerged, mergedNames],
  );
  const mergedNameColors = useMemo(() => {
    if (!isMerged || !chatCharacterIds) return [];
    return chatCharacterIds.map((id, idx) => {
      const color = characterMap?.get(id)?.nameColor;
      return color || MERGED_FALLBACK_NAME_COLORS[idx % MERGED_FALLBACK_NAME_COLORS.length]!;
    });
  }, [characterMap, chatCharacterIds, isMerged]);

  const mergedAvatars = useMemo<MergedAvatarEntry[]>(() => {
    if (!isMerged || !chatCharacterIds || !characterMap) return [];
    const entries: MergedAvatarEntry[] = [];
    for (const id of chatCharacterIds) {
      const info = characterMap.get(id);
      if (!info) continue;
      const exprUrl = expressionAvatarResolver?.(message, id) ?? null;
      const resolvedUrl = exprUrl ?? info.avatarUrl;
      if (!resolvedUrl) continue;
      entries.push({
        characterId: id,
        name: info.name,
        avatarUrl: resolvedUrl,
        avatarFilePath: exprUrl ? null : (info.avatarFilePath ?? null),
        avatarFilename: exprUrl ? null : (info.avatarFilename ?? null),
        avatarCrop: exprUrl ? null : normalizeAvatarCropValue(info.avatarCrop),
      });
    }
    return entries;
  }, [characterMap, chatCharacterIds, expressionAvatarResolver, isMerged, message]);

  const { setIdentityBlockRef, setAvatarRef, setAvatarTailRef } = useMergedIdentityCycle({
    enabled: isMerged && !isGrouped,
    nameCount: mergedNames.length,
    avatarCount: mergedAvatars.length,
  });

  const personaExpressionId = msgPersona?.personaId ?? personaInfo?.id ?? null;
  const expressionTargetId = isUser
    ? personaExpressionId
      ? `persona:${personaExpressionId}`
      : null
    : message.characterId;
  const expressionAvatarUrl = expressionTargetId
    ? (expressionAvatarResolver?.(message, expressionTargetId) ?? null)
    : null;

  const baseAvatarUrl = isUser
    ? (msgPersona?.avatarUrl ?? personaInfo?.avatarUrl ?? null)
    : (primaryCharInfo?.avatarUrl ?? null);
  const avatarUrl = expressionAvatarUrl ?? baseAvatarUrl;
  const avatarFilePath = expressionAvatarUrl
    ? null
    : isUser
      ? (msgPersona?.avatarFilePath ?? personaInfo?.avatarFilePath ?? null)
      : (primaryCharInfo?.avatarFilePath ?? null);
  const avatarFilename = expressionAvatarUrl
    ? null
    : isUser
      ? (msgPersona?.avatarFilename ?? personaInfo?.avatarFilename ?? null)
      : (primaryCharInfo?.avatarFilename ?? null);
  const avatarCrop = expressionAvatarUrl
    ? null
    : normalizeAvatarCropValue(
        isUser ? (msgPersona?.avatarCrop ?? personaInfo?.avatarCrop ?? null) : (primaryCharInfo?.avatarCrop ?? null),
      );

  const displayName = isUser ? userName : isMerged ? mergedDisplayName : charName;
  const nameColor = isUser
    ? (msgPersona?.nameColor ?? personaInfo?.nameColor ?? null)
    : (primaryCharInfo?.nameColor ?? null);

  const resolveDisplayMacros = useMemo(() => {
    const characters = Array.from(scopedCharacterMap.values()).map((c) => ({
      name: c.name,
      description: c.description,
      personality: c.personality,
      backstory: c.backstory,
      appearance: c.appearance,
      scenario: c.scenario,
      example: c.example,
      systemPrompt: c.systemPrompt,
      postHistoryInstructions: c.postHistoryInstructions,
    }));

    return createMessageMacroResolver({
      persona: personaInfo
        ? {
            personaId: personaInfo.id,
            name: userName,
            description: personaInfo.description,
            personality: personaInfo.personality,
            backstory: personaInfo.backstory,
            appearance: personaInfo.appearance,
            scenario: personaInfo.scenario,
          }
        : { name: userName },
      primaryCharacter: primaryCharInfo
        ? {
            name: primaryCharInfo.name,
            description: primaryCharInfo.description,
            personality: primaryCharInfo.personality,
            backstory: primaryCharInfo.backstory,
            appearance: primaryCharInfo.appearance,
            scenario: primaryCharInfo.scenario,
            example: primaryCharInfo.example,
            systemPrompt: primaryCharInfo.systemPrompt,
            postHistoryInstructions: primaryCharInfo.postHistoryInstructions,
          }
        : null,
      characters,
      userName,
    });
  }, [personaInfo, primaryCharInfo, scopedCharacterMap, userName]);

  const processedText = useMemo(() => {
    if (isSystem) return message.content;
    const regexOptions = {
      depth: messageDepth,
      resolveMacros: resolveDisplayMacros,
      scopedMode: scopedRegexMode,
      characterId: message.characterId,
    };
    const afterRegex = isUser
      ? applyToUserDisplay(message.content, regexOptions)
      : applyToAIOutput(message.content, regexOptions);
    return resolveDisplayMacros(afterRegex);
  }, [
    applyToAIOutput,
    applyToUserDisplay,
    isSystem,
    isUser,
    message.characterId,
    message.content,
    messageDepth,
    resolveDisplayMacros,
    scopedRegexMode,
  ]);

  const isHtmlContent = useMemo(() => !isSystem && hasMeaningfulHtmlTag(processedText), [isSystem, processedText]);

  const renderedContent = useMemo(
    () => (isSystem ? null : renderMessageContent(processedText, message.id, ui.quoteFormat, isStreaming)),
    [isStreaming, isSystem, message.id, processedText, ui.quoteFormat],
  );

  const thinking = useMemo(() => readStoredThinking(message.extra), [message.extra]);
  const attachments = useMemo(() => messageAttachmentsFromExtra(message.extra), [message.extra]);
  const promptSnapshot = useMemo(
    () => resolvePromptSnapshotFromExtra(message.extra, message.activeSwipeIndex),
    [message.activeSwipeIndex, message.extra],
  );
  const generationReplay = useMemo(
    () => (hasGenerationReplayDetails(message.extra?.generationReplay) ? message.extra.generationReplay : null),
    [message.extra],
  );
  const genLabel = useMemo(
    () =>
      formatGenerationLabel(message, {
        showModelName: ui.showModelName,
        showTokenUsage: ui.showTokenUsage,
      }),
    [message, ui.showModelName, ui.showTokenUsage],
  );
  const generationDurationLabel = useMemo(() => formatGenerationDuration(message), [message]);
  const timeLabel = useMemo(() => formatMessageTime(message.createdAt), [message.createdAt]);

  const speech = useMessageSpeech({
    messageId: message.id,
    content: message.content,
    characterId: message.characterId,
    speakerName: message.characterId ? characterMap?.get(message.characterId)?.name : undefined,
  });

  const saveMomentSource = useMemo(
    () =>
      buildSaveMomentSource({
        chatId: message.chatId,
        messageId: message.id,
        role: message.role,
        speakerName: displayName,
        createdAt: message.createdAt,
        content: message.content,
      }),
    [displayName, message.chatId, message.content, message.createdAt, message.id, message.role],
  );

  const startEditing = useCallback(() => {
    if (!onEdit) return;
    const scrollParent = msgRef.current?.closest<HTMLElement>("[class*='overflow-y']");
    if (scrollParent) {
      savedScrollRef.current = { container: scrollParent, scrollTop: scrollParent.scrollTop };
    }
    setEditing(true);
  }, [onEdit]);

  useLayoutEffect(() => {
    const saved = savedScrollRef.current;
    if (!saved) return;
    saved.container.scrollTop = saved.scrollTop;
    savedScrollRef.current = null;
  }, [editing]);

  useEffect(() => {
    if (!onEdit) return;
    const handleStartEditEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ messageId?: string }>).detail;
      if (detail?.messageId === message.id) {
        startEditing();
      }
    };
    window.addEventListener("marinara:start-edit-message", handleStartEditEvent);
    return () => window.removeEventListener("marinara:start-edit-message", handleStartEditEvent);
  }, [message.id, onEdit, startEditing]);

  useEffect(() => {
    if (!showActions) return;
    const handleOutsideTouch = (event: TouchEvent) => {
      const target = event.target as Node | null;
      if (target && msgRef.current?.contains(target)) return;
      setShowActions(false);
    };
    document.addEventListener("touchstart", handleOutsideTouch, { passive: true });
    return () => document.removeEventListener("touchstart", handleOutsideTouch);
  }, [showActions]);

  useEffect(() => {
    const prev = streamBlipStateRef.current;
    if (isStreaming && !isUser && !isSystem && !editing) {
      if (prev.messageId === message.id && message.content.length > prev.length) {
        const delta = message.content.slice(prev.length);
        if (/\S/.test(delta)) {
          playTextBlip({ mode: ui.textBlipMode, customSound: ui.customTextBlipSound });
        }
      }
    }
    streamBlipStateRef.current = { messageId: message.id, length: message.content.length };
  }, [editing, isStreaming, isSystem, isUser, message.content, message.id, ui.customTextBlipSound, ui.textBlipMode]);

  const handleSaveEdit = useCallback(
    async (nextContent: string) => {
      const trimmed = nextContent.trim();
      if (onEdit && trimmed !== message.content.trim()) {
        await onEdit(message.id, trimmed);
      }
      setEditing(false);
    },
    [message.content, message.id, onEdit],
  );

  const handleSelectToggle = useCallback(
    (shiftKey: boolean) => {
      onToggleSelect?.({
        messageId: message.id,
        orderIndex: messageOrderIndex ?? 0,
        checked: !isSelected,
        shiftKey,
      });
    },
    [isSelected, message.id, messageOrderIndex, onToggleSelect],
  );

  const handleMessageClick = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      if (multiSelectMode) {
        handleSelectToggle(e.shiftKey);
        return;
      }
      if (!isCoarsePointer() || isInteractiveTarget(e.target)) return;

      const now = Date.now();
      if (ui.editMessagesOnDoubleClick && onEdit && !editing && now - lastTapAtRef.current <= DOUBLE_TAP_WINDOW_MS) {
        lastTapAtRef.current = 0;
        startEditing();
        return;
      }
      lastTapAtRef.current = now;
      setShowActions((prev) => !prev);
    },
    [editing, handleSelectToggle, multiSelectMode, onEdit, startEditing, ui.editMessagesOnDoubleClick],
  );

  const handleMessageDoubleClick = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      if (multiSelectMode || !ui.editMessagesOnDoubleClick || !onEdit || editing) return;
      if (isInteractiveTarget(e.target)) return;
      startEditing();
    },
    [editing, multiSelectMode, onEdit, startEditing, ui.editMessagesOnDoubleClick],
  );

  const handleToggleCheckbox = useCallback(
    (e: MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      handleSelectToggle(e.shiftKey);
    },
    [handleSelectToggle],
  );

  const handleAvatarClick = useCallback(() => {
    const primaryMerged = isMerged ? mergedAvatars[0] : null;
    const targetUrl = primaryMerged?.avatarUrl ?? avatarUrl;
    const targetFilePath = primaryMerged ? primaryMerged.avatarFilePath : avatarFilePath;
    const targetFilename = primaryMerged ? primaryMerged.avatarFilename : avatarFilename;

    if (!targetUrl && !targetFilePath && !targetFilename) return;

    const cacheKey = `${targetFilename ?? ""}|${targetFilePath ?? ""}`;
    if (targetFilename || targetFilePath) {
      const cached = resolvedAvatarUrlCacheRef.current.get(cacheKey);
      if (cached) {
        setLightboxSrc(cached);
        setLightboxPrompt(null);
        return;
      }
      if (targetUrl) {
        setLightboxSrc(targetUrl);
        setLightboxPrompt(null);
      }
      void resolveAvatarFileUrl(targetFilename, targetFilePath)
        .then((fullUrl) => {
          if (!fullUrl) return;
          resolvedAvatarUrlCacheRef.current.set(cacheKey, fullUrl);
          setLightboxSrc(fullUrl);
        })
        .catch(() => undefined);
      return;
    }

    if (targetUrl) {
      setLightboxSrc(targetUrl);
      setLightboxPrompt(null);
    }
  }, [avatarFilePath, avatarFilename, avatarUrl, isMerged, mergedAvatars]);

  const handleOpenLightbox = useCallback((src: string, prompt: string | null) => {
    setLightboxSrc(src);
    setLightboxPrompt(prompt);
  }, []);

  const handleCloseLightbox = useCallback(() => {
    setLightboxSrc(null);
    setLightboxPrompt(null);
  }, []);

  const contentStyle = useMemo<CSSProperties>(() => {
    const style: CSSProperties = {
      fontSize: `${ui.chatFontSize}px`,
      lineHeight: 1.5,
    };
    if (ui.chatFontColor) {
      style.color = ui.chatFontColor;
    }
    if (ui.textStrokeWidth > 0) {
      style.WebkitTextStroke = `${ui.textStrokeWidth}px ${ui.textStrokeColor || "#000000"}`;
      style.paintOrder = "stroke fill";
    }
    return style;
  }, [ui.chatFontColor, ui.chatFontSize, ui.textStrokeColor, ui.textStrokeWidth]);

  const roleplayBubbleBg = useMemo(() => {
    const explicitBoxColor = isUser ? (msgPersona?.boxColor ?? personaInfo?.boxColor) : primaryCharInfo?.boxColor;
    if (explicitBoxColor) return explicitBoxColor;

    const o = Math.max(0, ui.chatFontOpacity / 100);
    const isLight = ui.theme === "light";
    if (isLight) {
      return isUser
        ? `rgba(var(--rp-user-bubble-rgb, 234, 240, 235), ${Math.min(1, 0.94 * o).toFixed(3)})`
        : `rgba(var(--rp-assistant-bubble-rgb, 255, 253, 248), ${Math.min(1, 0.96 * o).toFixed(3)})`;
    }
    return isUser
      ? `rgba(var(--rp-user-bubble-rgb, 24, 44, 52), ${Math.min(1, 0.94 * o).toFixed(3)})`
      : `rgba(var(--rp-assistant-bubble-rgb, 16, 33, 41), ${Math.min(1, 0.92 * o).toFixed(3)})`;
  }, [isUser, msgPersona?.boxColor, personaInfo?.boxColor, primaryCharInfo?.boxColor, ui.chatFontOpacity, ui.theme]);

  const translationText =
    translations[message.id] ?? (typeof extraRecord.translation === "string" ? extraRecord.translation : null);
  const isTranslating = Boolean(translating[message.id]);

  const hiddenFromAIHeader = (
    <HiddenFromAIBadge
      isHiddenFromAI={isHiddenFromAI}
      collapseHiddenMessages={ui.collapseHiddenMessages}
      isHiddenCollapsed={isHiddenCollapsed}
      onToggleExpand={() => setManuallyExpandedHidden((prev) => !prev)}
    />
  );

  if (isSystem) {
    return (
      <SystemMessageView
        messageId={message.id}
        content={message.content}
        multiSelectMode={multiSelectMode}
        isSelected={isSelected}
        onSelectClick={(e) => handleSelectToggle(e.shiftKey)}
        onDelete={onDelete ? () => onDelete(message.id) : undefined}
      />
    );
  }

  if (isRoleplay && isNarrator) {
    return (
      <RoleplayNarratorView
        messageId={message.id}
        renderedContent={renderedContent}
        isHtmlContent={isHtmlContent}
        contentStyle={contentStyle}
        genLabel={genLabel}
        hiddenFromAIHeader={hiddenFromAIHeader}
        isHiddenCollapsed={isHiddenCollapsed}
        multiSelectMode={multiSelectMode}
        isSelected={isSelected}
        onSelectClick={(e) => handleSelectToggle(e.shiftKey)}
        onToggleCheckbox={handleToggleCheckbox}
        onDelete={onDelete ? () => onDelete(message.id) : undefined}
      />
    );
  }

  const sharedViewProps = {
    msgRef,
    message,
    isUser,
    isGrouped,
    isMerged,
    isStreaming,
    isConversationStart,
    isHiddenFromAI,
    isHiddenCollapsed,
    editing,
    showActions,
    showMessageNumbers: ui.showMessageNumbers,
    showInlineReasoning,
    multiSelectMode,
    isSelected,
    guideGenerations: ui.guideGenerations,
    messageIndex,
    displayName,
    nameColor,
    mergedNames,
    mergedDisplayName,
    mergedNameColors,
    mergedAvatars,
    setIdentityBlockRef,
    setAvatarRef,
    setAvatarTailRef,
    avatarUrl,
    avatarFilePath,
    avatarFilename,
    avatarCrop,
    timeLabel,
    genLabel,
    generationDurationLabel,
    hasGenerationReplay: Boolean(generationReplay),
    thinking,
    hiddenFromAIHeader,
    contentStyle,
    isHtmlContent,
    renderedContent,
    contentToCopy: message.content,
    quoteFormat: ui.quoteFormat,
    translationText,
    isTranslating,
    attachments,
    saveMomentSource,
    saveMomentDestinations,
    isCloneSceneFromHereDisabled,
    speech,
    onMessageClick: handleMessageClick,
    onMessageDoubleClick: handleMessageDoubleClick,
    onToggleCheckbox: handleToggleCheckbox,
    onAvatarClick: handleAvatarClick,
    onOpenProfile:
      onOpenCharacterProfile && message.characterId
        ? (anchorRect: DOMRect) => onOpenCharacterProfile(message.characterId!, anchorRect)
        : undefined,
    onOpenLightbox: handleOpenLightbox,
    onTranslate: () => void translate(message.id, message.content, message.chatId),
    onCancelTranslation: () => cancelTranslation(message.id, message.chatId),
    onEditStart: onEdit ? startEditing : undefined,
    onSaveEdit: handleSaveEdit,
    onCancelEdit: () => setEditing(false),
    onEdit,
    onRegenerate,
    onRegenerateClick: onRegenerate
      ? () => void onRegenerate(message.id, { forCharacterId: message.characterId ?? null })
      : undefined,
    onSetActiveSwipe,
    onCreateNextSwipe: onRegenerate
      ? () => void onRegenerate(message.id, { forCharacterId: message.characterId ?? null })
      : undefined,
    onToggleConversationStart: onToggleConversationStart
      ? () => onToggleConversationStart(message.id, isConversationStart)
      : undefined,
    onToggleHiddenFromAI: onToggleHiddenFromAI ? () => onToggleHiddenFromAI(message.id, isHiddenFromAI) : undefined,
    onPeekPrompt: onPeekPrompt
      ? () =>
          onPeekPrompt({
            forCharacterId: message.characterId,
            messageId: message.id,
            promptSnapshot,
          })
      : undefined,
    onOpenGenerationReplay: () => setShowGenerationReplay(true),
    onOpenThinking: () => setShowThinking(true),
    onBranch,
    onSaveMomentSummary,
    onIllustrateMoment,
    onCloneSceneFromHere,
    onSaveMomentDestination,
    onDelete: onDelete ? () => onDelete(message.id) : undefined,
  };

  return (
    <>
      {isRoleplay ? (
        <RoleplayMessageView
          {...sharedViewProps}
          roleplayAvatarStyle={ui.roleplayAvatarStyle}
          roleplayAvatarScale={ui.roleplayAvatarScale}
          roleplayBubbleBg={roleplayBubbleBg}
        />
      ) : (
        <ConversationMessageView {...sharedViewProps} />
      )}
      <MessageOverlays
        showThinking={showThinking}
        thinking={thinking}
        onCloseThinking={() => setShowThinking(false)}
        showGenerationReplay={showGenerationReplay}
        generationReplay={generationReplay}
        onCloseGenerationReplay={() => setShowGenerationReplay(false)}
        lightboxSrc={lightboxSrc}
        lightboxPrompt={lightboxPrompt}
        onCloseLightbox={handleCloseLightbox}
      />
    </>
  );
}

export const ChatMessage = memo(ChatMessageInner);
