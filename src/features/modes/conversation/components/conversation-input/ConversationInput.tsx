import { useCallback, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  ChevronsRight,
  FileText,
  ImagePlus,
  Languages,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Smile,
  StopCircle,
  UserCheck,
  UserRoundPen,
  WandSparkles,
  X,
} from "lucide-react";
import { GifPicker } from "../../../../../shared/components/ui/GifPicker";
import { SpeechToTextButton } from "../../../../../shared/components/ui/SpeechToTextButton";
import { UserQuickReplyIcon } from "../../../../../shared/components/ui/UserQuickReplyIcon";
import { EmojiPicker } from "../../../../../shared/components/ui/emoji-picker";
import { getDraftTranslationActionState, useDraftTranslation } from "../../../../../shared/hooks/use-draft-translation";
import { parseChatMetadata } from "../../../../../shared/lib/chat-display";
import { formatTextQuotes } from "../../../../../shared/lib/dialogue-quotes";
import { isSendShortcut } from "../../../../../shared/lib/send-shortcuts";
import { cn } from "../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { useChat } from "../../../../catalog/chats/index";
import { GenerationFailureNotice } from "../../../../runtime/generation/index";
import {
  buildUserQuickReplyMenuEntries,
  CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS,
  CHAT_INPUT_ICON_BUTTON_CLASS,
  CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS,
  CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
  CHAT_INPUT_ICON_BUTTON_READY_CLASS,
  QuickConnectionSwitcher,
  QuickPersonaSwitcher,
  QuickReplyMenu,
  QuickSwitcherMobile,
  SlashCommandFeedback,
  type QuickReplyAction,
} from "../../../shared/chat-ui/index";
import {
  ACCEPTED_ATTACHMENT_ATTR,
  buildPlaceholderText,
  type ConversationInputProps,
} from "./conversation-input-helpers";
import { ManualCharacterPicker } from "./ManualCharacterPicker";
import { useConversationAttachments } from "./use-conversation-attachments";
import { useConversationAutocomplete } from "./use-conversation-autocomplete";
import { useConversationDraft } from "./use-conversation-draft";
import { useConversationSend } from "./use-conversation-send";

const EMPTY_CHARACTER_NAMES: string[] = [];

export function ConversationInput({
  characterNames = EMPTY_CHARACTER_NAMES,
  groupResponseOrder,
  chatCharacters,
  onPeekPrompt,
}: ConversationInputProps) {
  const activeChatId = useChatStore((s) => s.activeChatId);
  const isStreamingGlobal = useChatStore((s) => s.isStreaming);
  const streamingChatId = useChatStore((s) => s.streamingChatId);
  const hasAbortController = useChatStore((s) => (activeChatId ? s.abortControllers.has(activeChatId) : false));
  const delayedCharacterInfo = useChatStore((s) =>
    activeChatId
      ? (s.perChatDelayed.get(activeChatId) ?? (s.streamingChatId === activeChatId ? s.delayedCharacterInfo : null))
      : null,
  );
  const isStreaming = Boolean(
    activeChatId && ((isStreamingGlobal && streamingChatId === activeChatId) || hasAbortController),
  );
  const isActuallyGenerating = isStreaming && !delayedCharacterInfo;

  const enterToSendConvo = useUIStore((s) => s.enterToSendConvo);
  const quoteFormat = useUIStore((s) => s.quoteFormat);
  const guideGenerations = useUIStore((s) => s.guideGenerations);
  const speechToTextEnabled = useUIStore((s) => s.speechToTextEnabled);
  const showQuickRepliesMenu = useUIStore((s) => s.showQuickRepliesMenu);
  const showQuickReplyPostOnly = useUIStore((s) => s.showQuickReplyPostOnly);
  const showQuickReplyGuide = useUIStore((s) => s.showQuickReplyGuide);
  const showQuickReplyImpersonate = useUIStore((s) => s.showQuickReplyImpersonate);
  const userQuickReplyActions = useUIStore((s) => s.userQuickReplyActions);

  const { data: activeChat } = useChat(activeChatId);
  const chatMetadata = useMemo(() => parseChatMetadata(activeChat?.metadata), [activeChat?.metadata]);
  const chatName = activeChat?.name ?? "";

  const inputBarRef = useRef<HTMLDivElement>(null);
  const gifButtonRef = useRef<HTMLButtonElement>(null);
  const emojiButtonRef = useRef<HTMLButtonElement>(null);
  const [gifPickerOpen, setGifPickerOpen] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);

  const { isTranslatingDraft, translateDraft, cancelDraftTranslation } = useDraftTranslation();

  const {
    attachments,
    isReadingAttachments,
    isDragging,
    fileInputRef,
    addGifUrl,
    removeAttachment,
    clearAttachments,
    restoreAttachments,
    handleFileInputChange,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handlePaste,
  } = useConversationAttachments(activeChatId);

  const {
    textareaRef,
    hasInput,
    getDraftValue,
    clearTextarea,
    setTextareaValue,
    handleTextareaInput,
    insertAtSelection,
    insertTranscript,
  } = useConversationDraft({ activeChatId, quoteFormat });

  const {
    slashCompletions,
    selectedSlashIndex,
    mentionMatches,
    selectedMentionIndex,
    updateAutocomplete,
    clearAutocomplete,
    insertSlashCommand,
    insertMention,
    handleAutocompleteKeyDown,
  } = useConversationAutocomplete({
    characterNames,
    textareaRef,
    setTextareaValue,
  });

  const {
    lastMessageRole,
    slashFeedback,
    dismissSlashFeedback,
    handleSend,
    handlePostOnly,
    handleGuideReply,
    handleImpersonate,
    handleTriggerCharacter,
    handleRetryFailure,
    runUserQuickReplyCommand,
  } = useConversationSend({
    activeChatId,
    activeChat,
    chatMetadata,
    characterNames,
    chatCharacters,
    groupResponseOrder,
    isStreaming,
    guideGenerations,
    attachments,
    getDraftValue,
    clearTextarea,
    setTextareaValue,
    clearAttachments,
    restoreAttachments,
    clearAutocomplete,
    onPeekPrompt,
  });

  const hasContent = hasInput || attachments.length > 0;
  const canRetry = !hasContent && lastMessageRole === "user";
  const canKeepGoing = !hasContent && lastMessageRole === "assistant";
  const canSubmit = hasContent || canRetry || canKeepGoing;
  const showCharPicker = groupResponseOrder === "manual" && (chatCharacters?.length ?? 0) > 1;
  const showDraftTranslateButton = chatMetadata.showInputTranslateButton === true;

  const draftTranslationAction = getDraftTranslationActionState({
    isTranslating: isTranslatingDraft,
    canStart: Boolean(activeChatId && hasInput && !isActuallyGenerating),
  });

  const placeholder = useMemo(
    () => buildPlaceholderText({ groupResponseOrder, characterNames, chatName }),
    [characterNames, chatName, groupResponseOrder],
  );

  const handleInput = useCallback(() => {
    const { value, cursor } = handleTextareaInput();
    updateAutocomplete(value, cursor);
  }, [handleTextareaInput, updateAutocomplete]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (handleAutocompleteKeyDown(event)) return;
      if (isSendShortcut(event, enterToSendConvo)) {
        event.preventDefault();
        if (!isActuallyGenerating && !isReadingAttachments) {
          void handleSend();
        }
      }
    },
    [enterToSendConvo, handleAutocompleteKeyDown, handleSend, isActuallyGenerating, isReadingAttachments],
  );

  const handleTranslateDraftClick = useCallback(async () => {
    if (draftTranslationAction.action === "cancel") {
      cancelDraftTranslation();
      return;
    }
    const raw = getDraftValue();
    if (!raw.trim()) return;
    const translated = await translateDraft(raw);
    if (translated && translated.trim()) {
      const formatted = formatTextQuotes(translated, quoteFormat);
      setTextareaValue(formatted, { cursor: formatted.length, focus: true });
    }
  }, [
    cancelDraftTranslation,
    draftTranslationAction.action,
    getDraftValue,
    quoteFormat,
    setTextareaValue,
    translateDraft,
  ]);

  const handleSpeechTranscript = useCallback(
    (transcript: string) => {
      insertTranscript(transcript);
    },
    [insertTranscript],
  );

  const handleSelectGif = useCallback(
    (gifUrl: string) => {
      setGifPickerOpen(false);
      void addGifUrl(gifUrl);
    },
    [addGifUrl],
  );

  const handleSelectEmoji = useCallback(
    (emoji: string) => {
      insertAtSelection(emoji);
    },
    [insertAtSelection],
  );

  const quickReplyActions = useMemo<QuickReplyAction[]>(() => {
    const entries: QuickReplyAction[] = [];

    if (showQuickReplyPostOnly) {
      entries.push({
        id: "post-only",
        label: "Post only",
        description: "Save your message without triggering an AI reply",
        icon: <UserCheck size="0.875rem" />,
        disabled: !activeChatId || !hasContent || isReadingAttachments,
        disabledReason: !hasContent ? "Type a message or attach a file first." : undefined,
        onSelect: handlePostOnly,
      });
    }

    if (showQuickReplyGuide) {
      entries.push({
        id: "guide-reply",
        label: "Guide reply",
        description: "Steer the next AI reply using your draft",
        icon: <WandSparkles size="0.875rem" />,
        disabled: !activeChatId || !hasInput || isActuallyGenerating || isReadingAttachments,
        disabledReason: !hasInput ? "Type guidance in the message box first." : undefined,
        onSelect: handleGuideReply,
      });
    }

    if (showQuickReplyImpersonate) {
      entries.push({
        id: "impersonate",
        label: "Impersonate",
        description: "Generate a reply as your persona",
        icon: <UserRoundPen size="0.875rem" />,
        disabled: !activeChatId || isActuallyGenerating || isReadingAttachments,
        onSelect: handleImpersonate,
      });
    }

    const customEntries = buildUserQuickReplyMenuEntries({
      mode: "conversation",
      activeChatId,
      actions: userQuickReplyActions,
      draft: getDraftValue(),
      getDraft: getDraftValue,
      quoteFormat,
      isStreaming: isActuallyGenerating,
      hasPendingAttachments: attachments.length > 0 || isReadingAttachments,
      executeCommand: runUserQuickReplyCommand,
    });

    for (const entry of customEntries) {
      entries.push({
        id: entry.id,
        label: entry.label,
        description: entry.description,
        icon: <UserQuickReplyIcon iconId={entry.iconId} size="0.875rem" />,
        disabled: entry.disabled,
        disabledReason: entry.disabledReason,
        onSelect: entry.onSelect,
      });
    }

    return entries;
  }, [
    activeChatId,
    attachments.length,
    getDraftValue,
    handleGuideReply,
    handleImpersonate,
    handlePostOnly,
    hasContent,
    hasInput,
    isActuallyGenerating,
    isReadingAttachments,
    quoteFormat,
    runUserQuickReplyCommand,
    showQuickReplyGuide,
    showQuickReplyImpersonate,
    showQuickReplyPostOnly,
    userQuickReplyActions,
  ]);

  const sendButtonLabel = isActuallyGenerating
    ? "Stop generating"
    : canRetry
      ? "Retry"
      : canKeepGoing
        ? "Keep going"
        : "Send";

  const sendButtonDisabled = !isActuallyGenerating && (!activeChatId || !canSubmit || isReadingAttachments);

  const handleSendButtonClick = useCallback(() => {
    if (isActuallyGenerating) {
      useChatStore.getState().stopGeneration();
      return;
    }
    void handleSend({ keepGoing: true });
  }, [handleSend, isActuallyGenerating]);

  const openFilePicker = useCallback(() => {
    fileInputRef.current?.click();
  }, [fileInputRef]);

  return (
    <div className="relative z-10 mx-auto w-full max-w-4xl px-2 pb-2 pt-1 sm:px-4 sm:pb-3">
      <GenerationFailureNotice chatId={activeChatId} onRetry={handleRetryFailure} />

      {slashFeedback && (
        <SlashCommandFeedback feedback={slashFeedback} onDismiss={dismissSlashFeedback} className="mb-2" />
      )}

      {slashCompletions.length > 0 && (
        <div
          role="listbox"
          aria-label="Slash command suggestions"
          className="mb-2 max-h-[min(18rem,45dvh)] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--card)] p-1 shadow-xl"
        >
          {slashCompletions.map((cmd, index) => (
            <button
              key={cmd.name}
              type="button"
              role="option"
              aria-selected={index === selectedSlashIndex}
              onMouseDown={(event) => {
                event.preventDefault();
                insertSlashCommand(cmd);
              }}
              className={cn(
                "flex w-full items-baseline justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors",
                index === selectedSlashIndex
                  ? "bg-[var(--accent)] text-[var(--foreground)]"
                  : "text-[var(--foreground)]/80 hover:bg-[var(--secondary)]",
              )}
            >
              <span className="font-mono font-semibold text-[var(--primary)]">/{cmd.name}</span>
              <span className="min-w-0 flex-1 truncate text-[0.6875rem] text-[var(--muted-foreground)]">
                {cmd.description}
              </span>
            </button>
          ))}
        </div>
      )}

      {mentionMatches.length > 0 && (
        <div
          role="listbox"
          aria-label="Character mention suggestions"
          className="mb-2 max-h-[min(18rem,45dvh)] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--card)] p-1 shadow-xl"
        >
          {mentionMatches.map((name, index) => (
            <button
              key={name}
              type="button"
              role="option"
              aria-selected={index === selectedMentionIndex}
              onMouseDown={(event) => {
                event.preventDefault();
                insertMention(name);
              }}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors",
                index === selectedMentionIndex
                  ? "bg-[var(--accent)] text-[var(--foreground)]"
                  : "text-[var(--foreground)]/80 hover:bg-[var(--secondary)]",
              )}
            >
              <span className="font-medium">@{name}</span>
            </button>
          ))}
        </div>
      )}

      {(attachments.length > 0 || isReadingAttachments) && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {attachments.map((att, index) => {
            const isImage = att.type.startsWith("image/");
            return (
              <div
                key={`${att.name}-${index}`}
                className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)]/90 px-2 py-1 text-xs text-[var(--foreground)] shadow-sm"
              >
                {isImage ? (
                  <img src={att.data} alt={att.name} className="h-5 w-5 rounded object-cover" />
                ) : (
                  <FileText size="0.875rem" className="shrink-0 text-[var(--muted-foreground)]" />
                )}
                <span className="max-w-[120px] truncate">{att.name}</span>
                <button
                  type="button"
                  onClick={() => removeAttachment(index)}
                  aria-label={`Remove ${att.name}`}
                  className="rounded p-0.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  <X size="0.75rem" />
                </button>
              </div>
            );
          })}

          {isReadingAttachments && (
            <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)]/90 px-2.5 py-1 text-xs text-[var(--muted-foreground)]">
              <Loader2 size="0.75rem" className="animate-spin" />
              <span>Reading file...</span>
            </div>
          )}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ACCEPTED_ATTACHMENT_ATTR}
        onChange={handleFileInputChange}
        className="hidden"
      />

      <div
        ref={inputBarRef}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          "flex flex-wrap items-end gap-1 rounded-2xl border bg-[var(--card)]/85 px-2 py-1.5 backdrop-blur-md transition-all sm:flex-nowrap",
          isDragging
            ? "border-[var(--primary)] bg-[var(--primary)]/10 shadow-lg ring-2 ring-[var(--primary)]/25"
            : "border-[var(--border)] shadow-sm focus-within:border-[var(--foreground)]/25",
        )}
      >
        {/* Desktop left controls */}
        <div className="hidden shrink-0 items-center gap-0.5 sm:flex">
          <button
            type="button"
            disabled={!activeChatId}
            onClick={openFilePicker}
            aria-label="Attach file"
            title="Attach image or file"
            className={cn(CHAT_INPUT_ICON_BUTTON_CLASS, CHAT_INPUT_ICON_BUTTON_IDLE_CLASS)}
          >
            <Plus size="1rem" />
          </button>
          <QuickConnectionSwitcher />
          <QuickPersonaSwitcher />
        </div>

        {/* Textarea */}
        <textarea
          ref={textareaRef}
          aria-label="Message"
          rows={1}
          spellCheck
          autoCorrect="on"
          autoCapitalize="sentences"
          disabled={!activeChatId}
          placeholder={placeholder}
          onInput={handleInput}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          className="max-h-40 min-h-[2.25rem] min-w-0 flex-1 basis-full resize-none bg-transparent px-2 py-1.5 text-sm text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]/60 disabled:cursor-not-allowed disabled:opacity-50 sm:basis-auto sm:min-h-[2rem]"
        />

        {/* Mobile left controls */}
        <div className="flex shrink-0 items-center gap-0.5 sm:hidden">
          <button
            type="button"
            disabled={!activeChatId}
            onClick={openFilePicker}
            aria-label="Attach file"
            title="Attach image or file"
            className={cn(CHAT_INPUT_ICON_BUTTON_CLASS, CHAT_INPUT_ICON_BUTTON_IDLE_CLASS)}
          >
            <Plus size="1rem" />
          </button>
          <QuickSwitcherMobile />
        </div>

        {/* Right controls */}
        <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:ml-0">
          <button
            ref={gifButtonRef}
            type="button"
            disabled={!activeChatId}
            onClick={() => {
              setEmojiPickerOpen(false);
              setGifPickerOpen((open) => !open);
            }}
            aria-label="Attach GIF"
            title="Attach GIF"
            className={cn(
              CHAT_INPUT_ICON_BUTTON_CLASS,
              gifPickerOpen ? CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS : CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
            )}
          >
            <ImagePlus size="1rem" />
          </button>

          <div className="hidden sm:block">
            <button
              ref={emojiButtonRef}
              type="button"
              disabled={!activeChatId}
              onClick={() => {
                setGifPickerOpen(false);
                setEmojiPickerOpen((open) => !open);
              }}
              aria-label="Insert emoji"
              title="Insert emoji"
              className={cn(
                CHAT_INPUT_ICON_BUTTON_CLASS,
                emojiPickerOpen ? CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS : CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
              )}
            >
              <Smile size="1rem" />
            </button>
          </div>

          {showCharPicker && chatCharacters && (
            <ManualCharacterPicker
              characters={chatCharacters}
              disabled={!activeChatId || isActuallyGenerating}
              guidedMode={guideGenerations && hasInput}
              onSelect={(charId) => {
                void handleTriggerCharacter(charId);
              }}
            />
          )}

          {showDraftTranslateButton && (
            <button
              type="button"
              disabled={draftTranslationAction.disabled}
              onClick={() => void handleTranslateDraftClick()}
              aria-label={isTranslatingDraft ? "Cancel draft translation" : "Translate draft"}
              title={isTranslatingDraft ? "Cancel draft translation" : "Translate draft"}
              className={cn(
                CHAT_INPUT_ICON_BUTTON_CLASS,
                isTranslatingDraft
                  ? CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS
                  : draftTranslationAction.disabled
                    ? CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS
                    : CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
              )}
            >
              {isTranslatingDraft ? <StopCircle size="1rem" /> : <Languages size="1rem" />}
            </button>
          )}

          {speechToTextEnabled && (
            <SpeechToTextButton
              disabled={!activeChatId}
              onTranscript={handleSpeechTranscript}
              className={CHAT_INPUT_ICON_BUTTON_CLASS}
              iconSize={16}
            />
          )}

          {showQuickRepliesMenu && quickReplyActions.length > 0 && (
            <QuickReplyMenu
              actions={quickReplyActions}
              disabled={quickReplyActions.every((action) => action.disabled)}
            />
          )}

          <button
            type="button"
            disabled={sendButtonDisabled}
            onClick={handleSendButtonClick}
            aria-label={sendButtonLabel}
            title={sendButtonLabel}
            className={cn(
              CHAT_INPUT_ICON_BUTTON_CLASS,
              isActuallyGenerating
                ? "text-red-400 hover:bg-red-500/10 hover:text-red-300"
                : sendButtonDisabled
                  ? CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS
                  : CHAT_INPUT_ICON_BUTTON_READY_CLASS,
            )}
          >
            {isActuallyGenerating ? (
              <StopCircle size="1rem" />
            ) : canRetry ? (
              <RefreshCw size="1rem" />
            ) : canKeepGoing ? (
              <ChevronsRight size="1rem" />
            ) : (
              <Send size="1rem" />
            )}
          </button>
        </div>
      </div>

      <GifPicker
        open={gifPickerOpen}
        onClose={() => setGifPickerOpen(false)}
        onSelect={handleSelectGif}
        anchorRef={gifButtonRef}
        containerRef={inputBarRef}
      />

      <EmojiPicker
        open={emojiPickerOpen}
        onClose={() => setEmojiPickerOpen(false)}
        onSelect={handleSelectEmoji}
        anchorRef={emojiButtonRef}
        containerRef={inputBarRef}
        returnFocusRef={textareaRef}
      />
    </div>
  );
}
