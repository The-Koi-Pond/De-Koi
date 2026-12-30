import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useShallow } from "zustand/react/shallow";
import type { MessageAttachment } from "../../../../engine/contracts/types/chat";
import { USER_REACTOR } from "../../../../engine/modes/chat/core/message-reactions";
import { isSelfieAttachment } from "../../../../engine/modes/chat/selfies/selfie-attachment";
import { isVoiceNoteAttachment } from "../../../../engine/modes/chat/voice-notes/voice-notes";
import { useTranslate } from "../../../../shared/hooks/use-translate";
import { resolveMessageMacros } from "../../../../shared/lib/chat-macros";
import { formatTextQuotes } from "../../../../shared/lib/dialogue-quotes";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { copyToClipboard, normalizeAvatarCropValue } from "../../../../shared/lib/utils";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { chatKeys, useUpdateMessageExtra } from "../../../catalog/chats/index";
import {
  buildSaveMomentSource,
  hasGenerationReplayDetails,
  isImageMessageAttachment,
  messageAttachmentsFromExtra,
  readStoredThinking,
  resolvePromptSnapshotFromExtra,
  useMessageSpeech,
} from "../../shared/chat-ui";
import { ConversationMessageBubble } from "./ConversationMessageBubble";
import { ConversationMessageLine } from "./ConversationMessageLine";
import {
  ConversationMessageSystem,
  EMPTY_MESSAGE_EXTRA,
  HiddenFromAIConversationButton,
  MESSAGE_EDIT_GESTURE_IGNORE_SELECTOR,
  formatGenerationDuration,
  readGenerationDurationMs,
  resolveConversationAvatar,
  type ConversationMessageExtra,
  type ConversationMessageProps,
  type ConversationMessageRenderContext,
} from "./ConversationMessageShared";

const DOUBLE_TAP_WINDOW_MS = 350;

function isInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(MESSAGE_EDIT_GESTURE_IGNORE_SELECTOR));
}

function isCoarsePointer(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
}

function parseExtra(rawExtra: unknown): ConversationMessageExtra {
  if (!rawExtra) return EMPTY_MESSAGE_EXTRA;
  if (typeof rawExtra === "string") {
    try {
      const parsed: unknown = JSON.parse(rawExtra);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as ConversationMessageExtra;
      }
    } catch {
      return EMPTY_MESSAGE_EXTRA;
    }
    return EMPTY_MESSAGE_EXTRA;
  }
  if (typeof rawExtra === "object" && !Array.isArray(rawExtra)) {
    return rawExtra as ConversationMessageExtra;
  }
  return EMPTY_MESSAGE_EXTRA;
}

function formatMessageTime(isoDate: string): string {
  try {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function formatGenerationMetaLabel(
  generationInfo: unknown,
  options: { showModelName: boolean; showTokenUsage: boolean },
): string | null {
  if (!options.showModelName && !options.showTokenUsage) return null;
  if (!generationInfo || typeof generationInfo !== "object" || Array.isArray(generationInfo)) return null;
  const info = generationInfo as Record<string, unknown>;
  const parts: string[] = [];

  if (options.showModelName) {
    const model = typeof info.model === "string" ? info.model.trim() : "";
    if (model) parts.push(model);
  }

  if (options.showTokenUsage) {
    const promptTokens =
      typeof info.tokensPrompt === "number" && Number.isFinite(info.tokensPrompt) ? info.tokensPrompt : null;
    const completionTokens =
      typeof info.tokensCompletion === "number" && Number.isFinite(info.tokensCompletion)
        ? info.tokensCompletion
        : null;
    if (promptTokens !== null && completionTokens !== null) {
      parts.push(`${promptTokens} prompt + ${completionTokens} output tok`);
    } else if (promptTokens !== null) {
      parts.push(`${promptTokens} prompt tok`);
    } else if (completionTokens !== null) {
      parts.push(`${completionTokens} output tok`);
    }
    const durationMs = readGenerationDurationMs(info);
    if (durationMs !== null) {
      parts.push(formatGenerationDuration(durationMs));
    }
  }

  return parts.length > 0 ? parts.join(" · ") : null;
}

function areArraysShallowEqual<T>(a: readonly T[] | undefined, b: readonly T[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function areConversationMessagePropsEqual(
  prev: Readonly<ConversationMessageProps>,
  next: Readonly<ConversationMessageProps>,
): boolean {
  return (
    prev.message === next.message &&
    prev.originalContent === next.originalContent &&
    areArraysShallowEqual(prev.contentParts, next.contentParts) &&
    prev.visiblePartCount === next.visiblePartCount &&
    prev.isStreaming === next.isStreaming &&
    prev.isGrouped === next.isGrouped &&
    prev.bubbleGroupPosition === next.bubbleGroupPosition &&
    prev.actionsActive === next.actionsActive &&
    prev.onActiveActionMessageChange === next.onActiveActionMessageChange &&
    prev.isLastAssistantMessage === next.isLastAssistantMessage &&
    prev.characterMap === next.characterMap &&
    prev.personaInfo === next.personaInfo &&
    areArraysShallowEqual(prev.chatCharacterIds, next.chatCharacterIds) &&
    prev.messageIndex === next.messageIndex &&
    prev.messageOrderIndex === next.messageOrderIndex &&
    prev.multiSelectMode === next.multiSelectMode &&
    prev.isSelected === next.isSelected &&
    prev.onToggleSelect === next.onToggleSelect &&
    prev.messageStyle === next.messageStyle &&
    prev.typingLabel === next.typingLabel &&
    prev.hideActions === next.hideActions &&
    prev.forceShowActions === next.forceShowActions &&
    prev.noHoverGroup === next.noHoverGroup &&
    prev.forceCanRegenerate === next.forceCanRegenerate &&
    prev.regenerateButtonTitle === next.regenerateButtonTitle &&
    prev.blockExternalImages === next.blockExternalImages &&
    prev.showInlineReasoning === next.showInlineReasoning &&
    prev.onDelete === next.onDelete &&
    prev.onRegenerate === next.onRegenerate &&
    prev.onEdit === next.onEdit &&
    prev.onEditAndResend === next.onEditAndResend &&
    prev.onSetActiveSwipe === next.onSetActiveSwipe &&
    prev.onPeekPrompt === next.onPeekPrompt &&
    prev.onToggleHiddenFromAI === next.onToggleHiddenFromAI &&
    prev.onBranch === next.onBranch &&
    prev.onOpenCharacterProfile === next.onOpenCharacterProfile &&
    prev.onSaveMomentSummary === next.onSaveMomentSummary &&
    prev.onIllustrateMoment === next.onIllustrateMoment
  );
}

function ConversationMessageInner({
  message,
  originalContent,
  contentParts,
  visiblePartCount,
  isStreaming = false,
  isGrouped = false,
  bubbleGroupPosition = "single",
  actionsActive,
  onActiveActionMessageChange,
  characterMap,
  personaInfo,
  chatCharacterIds,
  messageIndex,
  messageOrderIndex,
  multiSelectMode = false,
  isSelected = false,
  onToggleSelect,
  messageStyle = "classic",
  typingLabel,
  hideActions = false,
  forceShowActions = false,
  noHoverGroup = false,
  forceCanRegenerate = false,
  regenerateButtonTitle: regenerateButtonTitleProp,
  blockExternalImages = false,
  showInlineReasoning = false,
  onDelete,
  onRegenerate,
  onEdit,
  onEditAndResend,
  onSetActiveSwipe,
  onPeekPrompt,
  onToggleHiddenFromAI,
  onBranch,
  onOpenCharacterProfile,
  onSaveMomentSummary,
  onIllustrateMoment,
}: ConversationMessageProps) {
  const ui = useUIStore(
    useShallow((state) => ({
      chatFontSize: state.chatFontSize,
      showTimestamps: state.showTimestamps,
      showModelName: state.showModelName,
      showTokenUsage: state.showTokenUsage,
      showMessageNumbers: state.showMessageNumbers,
      guideGenerations: state.guideGenerations,
      collapseHiddenMessages: state.summaryPopoverSettings.collapseHiddenMessages,
      editMessagesOnDoubleClick: state.editMessagesOnDoubleClick,
      quoteFormat: state.quoteFormat,
    })),
  );

  const queryClient = useQueryClient();
  const updateMessageExtra = useUpdateMessageExtra(message.chatId);
  const { translations, translating, translate, cancelTranslation } = useTranslate();

  const [editing, setEditing] = useState(false);
  const [localShowActions, setLocalShowActions] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showThinking, setShowThinking] = useState(false);
  const [showGenerationReplay, setShowGenerationReplay] = useState(false);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [lightboxPrompt, setLightboxPrompt] = useState<string | null>(null);
  const [manuallyExpandedHidden, setManuallyExpandedHidden] = useState(false);
  const [branchPending, setBranchPending] = useState(false);
  const [regeneratingAttachmentKey, setRegeneratingAttachmentKey] = useState<string | null>(null);

  const branchInFlightRef = useRef(false);
  const lastTapAtRef = useRef(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const extra = useMemo(() => parseExtra(message.extra), [message.extra]);
  const isSystem = message.role === "system";
  const isUser = message.role === "user";
  const isBubbleStyle = messageStyle === "bubble";
  const isHiddenFromAI = extra.hiddenFromAI === true || extra.hiddenFromAi === true;
  const isHiddenExpanded =
    isHiddenFromAI && (!ui.collapseHiddenMessages || manuallyExpandedHidden || editing || isStreaming);
  const isHiddenCollapsed = isHiddenFromAI && ui.collapseHiddenMessages && !isHiddenExpanded;

  useEffect(() => {
    setManuallyExpandedHidden(false);
  }, [message.id, isHiddenFromAI, ui.collapseHiddenMessages]);

  useEffect(
    () => () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const charInfo = useMemo(
    () => (!isUser && message.characterId ? characterMap?.get(message.characterId) : undefined),
    [characterMap, isUser, message.characterId],
  );

  const personaSnapshot = isUser ? (extra.personaSnapshot ?? null) : null;
  const userName = personaSnapshot?.name ?? personaInfo?.name ?? "You";
  const displayName = isUser ? userName : (charInfo?.name ?? "Assistant");
  const nameColor = isUser
    ? (personaSnapshot?.nameColor ?? personaInfo?.nameColor ?? null)
    : (charInfo?.nameColor ?? null);
  const canOpenCharacterProfile = Boolean(!isUser && message.characterId && charInfo && onOpenCharacterProfile);
  const cardCssId = !isUser && message.characterId && charInfo ? message.characterId : undefined;

  const fallbackAvatarUrl = isUser
    ? (personaSnapshot?.avatarUrl ?? personaInfo?.avatarUrl ?? null)
    : (charInfo?.avatarUrl ?? null);
  const avatarRender = useMemo(
    () =>
      isUser
        ? { mode: "default" as const, src: fallbackAvatarUrl }
        : resolveConversationAvatar(charInfo, fallbackAvatarUrl),
    [charInfo, fallbackAvatarUrl, isUser],
  );
  const avatarFilePath = isUser
    ? (personaSnapshot?.avatarFilePath ?? personaInfo?.avatarFilePath ?? null)
    : (charInfo?.avatarFilePath ?? null);
  const avatarFilename = isUser
    ? (personaSnapshot?.avatarFilename ?? personaInfo?.avatarFilename ?? null)
    : (charInfo?.avatarFilename ?? null);
  const avatarCrop = useMemo(
    () =>
      normalizeAvatarCropValue(
        isUser ? (personaSnapshot?.avatarCrop ?? personaInfo?.avatarCrop ?? null) : (charInfo?.avatarCrop ?? null),
      ),
    [charInfo?.avatarCrop, isUser, personaInfo?.avatarCrop, personaSnapshot?.avatarCrop],
  );

  const macroCharacters = useMemo(() => {
    if (!characterMap) return [];
    const ids = chatCharacterIds?.length ? chatCharacterIds : Array.from(characterMap.keys());
    const result: Array<{
      name: string;
      description?: string;
      personality?: string;
      backstory?: string;
      appearance?: string;
      scenario?: string;
      example?: string;
      systemPrompt?: string;
      postHistoryInstructions?: string;
    }> = [];
    for (const id of ids) {
      const entry = characterMap.get(id);
      if (!entry) continue;
      result.push({
        name: entry.name,
        description: entry.description,
        personality: entry.personality,
        backstory: entry.backstory,
        appearance: entry.appearance,
        scenario: entry.scenario,
        example: entry.example,
        systemPrompt: entry.systemPrompt,
        postHistoryInstructions: entry.postHistoryInstructions,
      });
    }
    return result;
  }, [characterMap, chatCharacterIds]);

  const formatDisplayText = useCallback(
    (rawText: string) => {
      if (isSystem) return rawText;
      const resolved = resolveMessageMacros(rawText, {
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
        primaryCharacter: charInfo
          ? {
              name: charInfo.name,
              description: charInfo.description,
              personality: charInfo.personality,
              backstory: charInfo.backstory,
              appearance: charInfo.appearance,
              scenario: charInfo.scenario,
              example: charInfo.example,
              systemPrompt: charInfo.systemPrompt,
              postHistoryInstructions: charInfo.postHistoryInstructions,
            }
          : null,
        characters: macroCharacters,
        userName,
      });
      return formatTextQuotes(resolved, ui.quoteFormat);
    },
    [charInfo, isSystem, macroCharacters, personaInfo, ui.quoteFormat, userName],
  );

  const renderedContent = useMemo(() => formatDisplayText(message.content), [formatDisplayText, message.content]);

  const visibleParts = useMemo(() => {
    if (!contentParts || contentParts.length <= 1) return undefined;
    const sliced = visiblePartCount != null ? contentParts.slice(0, visiblePartCount) : contentParts;
    return sliced.map((part) => formatDisplayText(part));
  }, [contentParts, formatDisplayText, visiblePartCount]);

  const editInitialContent = originalContent ?? message.content;

  const attachments = useMemo(() => messageAttachmentsFromExtra(extra), [extra]);
  const voiceNoteAttachment = useMemo(
    () => attachments.find((attachment) => isVoiceNoteAttachment(attachment)) ?? null,
    [attachments],
  );
  const imageAttachments = useMemo(
    () =>
      attachments
        .map((attachment, index) => ({ attachment, index }))
        .filter(({ attachment }) => !isVoiceNoteAttachment(attachment) && isImageMessageAttachment(attachment)),
    [attachments],
  );

  const thinking = useMemo(() => readStoredThinking(extra), [extra]);
  const activePromptSnapshot = useMemo(
    () => resolvePromptSnapshotFromExtra(extra, message.activeSwipeIndex),
    [extra, message.activeSwipeIndex],
  );
  const generationReplay = useMemo(
    () => (hasGenerationReplayDetails(extra.generationReplay) ? extra.generationReplay : null),
    [extra.generationReplay],
  );

  const generationDurationMs = useMemo(
    () => (isUser ? null : readGenerationDurationMs(extra.generationInfo)),
    [extra.generationInfo, isUser],
  );
  const generationDurationLabel = useMemo(
    () => (generationDurationMs !== null ? formatGenerationDuration(generationDurationMs) : null),
    [generationDurationMs],
  );
  const generationDurationTitle = generationDurationLabel ? `Generated in ${generationDurationLabel}` : "";
  const genLabel = useMemo(
    () =>
      isUser
        ? null
        : formatGenerationMetaLabel(extra.generationInfo, {
            showModelName: ui.showModelName,
            showTokenUsage: ui.showTokenUsage,
          }),
    [extra.generationInfo, isUser, ui.showModelName, ui.showTokenUsage],
  );
  const timeLabel = useMemo(
    () => (ui.showTimestamps ? formatMessageTime(message.createdAt) : ""),
    [message.createdAt, ui.showTimestamps],
  );

  const speech = useMessageSpeech({
    messageId: message.id,
    content: renderedContent,
    characterId: message.characterId,
    speakerName: charInfo?.name,
  });

  const showActions = onActiveActionMessageChange ? Boolean(actionsActive) : localShowActions;
  const setActionsVisible = useCallback(
    (nextVisible: boolean) => {
      if (onActiveActionMessageChange) {
        onActiveActionMessageChange(nextVisible ? message.id : null);
      } else {
        setLocalShowActions(nextVisible);
      }
    },
    [message.id, onActiveActionMessageChange],
  );

  const startEditing = useCallback(() => {
    if (!onEdit) return;
    setEditing(true);
    setActionsVisible(false);
  }, [onEdit, setActionsVisible]);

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

  const handleSaveEdit = useCallback(
    async (nextContent: string) => {
      const trimmed = nextContent.trim();
      if (onEdit && trimmed !== editInitialContent.trim()) {
        await onEdit(message.id, trimmed);
      }
      setEditing(false);
    },
    [editInitialContent, message.id, onEdit],
  );

  const handleSaveEditAndResend = useCallback(
    async (nextContent: string) => {
      if (!onEditAndResend) return;
      const trimmed = nextContent.trim();
      if (!trimmed) return;
      await onEditAndResend(message.id, trimmed);
      setEditing(false);
    },
    [message.id, onEditAndResend],
  );

  const handleCopy = useCallback(() => {
    void copyToClipboard(originalContent ?? renderedContent).then((ok) => {
      if (!ok) return;
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1500);
    });
  }, [originalContent, renderedContent]);

  const handleBranch = useCallback(
    async (targetMessageId: string) => {
      if (!onBranch || branchInFlightRef.current) return;
      branchInFlightRef.current = true;
      setBranchPending(true);
      try {
        await onBranch(targetMessageId);
      } finally {
        branchInFlightRef.current = false;
        setBranchPending(false);
      }
    },
    [onBranch],
  );

  const handleToggleSelect = useCallback(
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
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (multiSelectMode) {
        handleToggleSelect(event.shiftKey);
        return;
      }
      if (editing || hideActions || isInteractiveTarget(event.target)) return;

      const selectedText = typeof window !== "undefined" ? window.getSelection()?.toString() : "";
      if (selectedText) return;

      if (isCoarsePointer()) {
        const now = Date.now();
        if (ui.editMessagesOnDoubleClick && onEdit && now - lastTapAtRef.current <= DOUBLE_TAP_WINDOW_MS) {
          lastTapAtRef.current = 0;
          startEditing();
          return;
        }
        lastTapAtRef.current = now;
      }

      setActionsVisible(!showActions);
    },
    [
      editing,
      handleToggleSelect,
      hideActions,
      multiSelectMode,
      onEdit,
      setActionsVisible,
      showActions,
      startEditing,
      ui.editMessagesOnDoubleClick,
    ],
  );

  const handleMessageDoubleClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (multiSelectMode || !ui.editMessagesOnDoubleClick || !onEdit || editing) return;
      if (isInteractiveTarget(event.target)) return;
      startEditing();
    },
    [editing, multiSelectMode, onEdit, startEditing, ui.editMessagesOnDoubleClick],
  );

  const handleMessageKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      if (event.target !== event.currentTarget || isInteractiveTarget(event.target)) return;
      if (editing) return;

      event.preventDefault();
      if (multiSelectMode) {
        handleToggleSelect(event.shiftKey);
        return;
      }
      if (!hideActions) {
        setActionsVisible(!showActions);
      }
    },
    [editing, handleToggleSelect, hideActions, multiSelectMode, setActionsVisible, showActions],
  );

  const removeAttachmentAt = useCallback(
    async (removeIndex: number) => {
      const remaining = attachments.filter((_, idx) => idx !== removeIndex);
      await updateMessageExtra.mutateAsync({
        messageId: message.id,
        extra: { attachments: remaining },
      });
    },
    [attachments, message.id, updateMessageExtra],
  );

  const canRegenerateAttachment = useCallback(
    (attachment: MessageAttachment) => isSelfieAttachment(attachment) || Boolean(onIllustrateMoment),
    [onIllustrateMoment],
  );

  const handleRegenerateAttachment = useCallback(
    (attachment: MessageAttachment, removeIndex: number) => {
      const attachmentKey = `${attachment.galleryId ?? attachment.filename ?? attachment.url ?? "img"}-${removeIndex}`;
      if (regeneratingAttachmentKey) return;

      if (isSelfieAttachment(attachment)) {
        setRegeneratingAttachmentKey(attachmentKey);
        const toastId = toast.loading("Making a new selfie...");
        void (async () => {
          try {
            const { selfieApi } = await import("../../../../shared/api/selfie-api");
            await selfieApi.regenerate({
              chatId: message.chatId,
              messageId: message.id,
              attachment: {
                galleryId: attachment.galleryId ?? null,
                url: attachment.url ?? null,
              },
            });
            await queryClient.invalidateQueries({ queryKey: chatKeys.messages(message.chatId) });
            toast.dismiss(toastId);
          } catch (cause) {
            toast.error(toUserMessage(cause, { fallback: "Couldn't make a new selfie." }), { id: toastId });
          } finally {
            setRegeneratingAttachmentKey(null);
          }
        })();
        return;
      }

      if (!onIllustrateMoment) return;
      setRegeneratingAttachmentKey(attachmentKey);
      const source = buildSaveMomentSource({
        chatId: message.chatId,
        messageId: message.id,
        role: message.role,
        speakerName: displayName,
        createdAt: message.createdAt,
        content: renderedContent,
      });
      void (async () => {
        try {
          await removeAttachmentAt(removeIndex);
          await onIllustrateMoment(source);
        } finally {
          setRegeneratingAttachmentKey(null);
        }
      })();
    },
    [
      displayName,
      message.chatId,
      message.createdAt,
      message.id,
      message.role,
      onIllustrateMoment,
      queryClient,
      regeneratingAttachmentKey,
      removeAttachmentAt,
      renderedContent,
    ],
  );

  const handleRemoveAttachment = useCallback(
    (removeIndex: number) => {
      void removeAttachmentAt(removeIndex);
    },
    [removeAttachmentAt],
  );

  const reactorName = useCallback(
    (by: string) => {
      if (by === USER_REACTOR) return userName;
      return characterMap?.get(by)?.name ?? "Character";
    },
    [characterMap, userName],
  );

  const translatedText = translations[message.id] ?? (typeof extra.translation === "string" ? extra.translation : null);
  const isTranslating = Boolean(translating[message.id]);

  const canRegenerate = Boolean(onRegenerate && !isStreaming && (!isUser || forceCanRegenerate));
  const regenerateButtonTitle =
    regenerateButtonTitleProp ?? (ui.guideGenerations ? "Regenerate (guided)" : "Regenerate");
  const regenerateGuidedClass = ui.guideGenerations && !regenerateButtonTitleProp ? "text-amber-400" : undefined;
  const hasSwipes = (message.swipeCount ?? 1) > 1;

  const context: ConversationMessageRenderContext = {
    message,
    extra,
    isUser,
    isGrouped,
    bubbleGroupPosition,
    isStreaming,
    messageStyle,
    isBubbleStyle,
    cardCssId,
    displayName,
    nameColor,
    avatarRender,
    avatarFilePath,
    avatarFilename,
    avatarCrop,
    canOpenCharacterProfile,
    onOpenCharacterProfile,
    timeLabel,
    genLabel,
    generationDurationLabel,
    generationDurationTitle,
    messageIndex,
    showMessageNumbers: ui.showMessageNumbers,
    chatFontSize: ui.chatFontSize,
    quoteFormat: ui.quoteFormat,
    blockExternalImages,
    renderedContent,
    editInitialContent,
    visibleParts,
    typingLabel,
    voiceNoteAttachment,
    imageAttachments,
    canRegenerateAttachment,
    onRegenerateAttachment: handleRegenerateAttachment,
    onRemoveAttachment: handleRemoveAttachment,
    regeneratingAttachmentKey,
    editing,
    onStartEdit: startEditing,
    onCancelEdit: () => setEditing(false),
    onSaveEdit: handleSaveEdit,
    onEditAndResend: onEditAndResend ? handleSaveEditAndResend : undefined,
    isHiddenFromAI,
    isHiddenCollapsed,
    hiddenFromAIHeader: (
      <HiddenFromAIConversationButton
        isHiddenFromAI={isHiddenFromAI}
        collapseHiddenMessages={ui.collapseHiddenMessages}
        isHiddenCollapsed={isHiddenCollapsed}
        onToggleExpand={() => setManuallyExpandedHidden((prev) => !prev)}
      />
    ),
    onToggleHiddenFromAI,
    hideActions,
    showActions,
    forceShowActions,
    noHoverGroup,
    copied,
    handleCopy,
    speech,
    translatedText,
    isTranslating,
    onTranslate: (content) => {
      void translate(message.id, content, message.chatId);
    },
    onCancelTranslation: () => cancelTranslation(message.id, message.chatId),
    canRegenerate,
    onRegenerate,
    regenerateButtonTitle,
    regenerateGuidedClass,
    hasSwipes,
    onSetActiveSwipe,
    onCreateNextSwipe:
      !isUser && onRegenerate
        ? () => {
            void onRegenerate(message.id, { forCharacterId: message.characterId ?? null });
          }
        : undefined,
    onPeekPrompt,
    activePromptSnapshot,
    generationReplay,
    showGenerationReplay,
    onShowGenerationReplay: () => setShowGenerationReplay(true),
    onCloseGenerationReplay: () => setShowGenerationReplay(false),
    thinking,
    showInlineReasoning,
    showThinking,
    onShowThinking: () => setShowThinking(true),
    onCloseThinking: () => setShowThinking(false),
    webResearchRequest: extra.characterWebResearchRequest ?? null,
    webResearchSources: extra.characterWebResearchSources ?? null,
    generationInterrupted: extra.generationInterrupted ?? null,
    lightboxSrc,
    lightboxPrompt,
    onOpenLightbox: (src, prompt) => {
      setLightboxSrc(src);
      setLightboxPrompt(prompt);
    },
    onCloseLightbox: () => {
      setLightboxSrc(null);
      setLightboxPrompt(null);
    },
    onBranch: onBranch ? handleBranch : undefined,
    branchPending,
    onSaveMomentSummary,
    onIllustrateMoment,
    onDelete,
    multiSelectMode,
    isSelected,
    onToggleSelect: onToggleSelect ? handleToggleSelect : undefined,
    reactorName,
    handleMessageClick,
    handleMessageKeyDown,
    handleMessageDoubleClick,
  };

  if (isSystem) {
    return <ConversationMessageSystem context={context} />;
  }

  if (isBubbleStyle) {
    return <ConversationMessageBubble context={context} />;
  }

  return <ConversationMessageLine context={context} />;
}

export const ConversationMessage = memo(ConversationMessageInner, areConversationMessagePropsEqual);
