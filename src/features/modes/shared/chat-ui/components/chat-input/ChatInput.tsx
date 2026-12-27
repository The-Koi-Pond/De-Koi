import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  ArrowUp,
  FileText,
  Languages,
  Loader2,
  Paperclip,
  RotateCw,
  Smile,
  Square,
  UserCheck,
  WandSparkles,
  X,
} from "lucide-react";
import { EmojiPicker } from "../../../../../../shared/components/ui/emoji-picker";
import { SpeechToTextButton } from "../../../../../../shared/components/ui/SpeechToTextButton";
import { UserQuickReplyIcon } from "../../../../../../shared/components/ui/UserQuickReplyIcon";
import {
  getDraftTranslationActionState,
  useDraftTranslation,
} from "../../../../../../shared/hooks/use-draft-translation";
import { parseChatMetadata } from "../../../../../../shared/lib/chat-display";
import { formatTextQuotes } from "../../../../../../shared/lib/dialogue-quotes";
import { isSendShortcut, sendShortcutHint } from "../../../../../../shared/lib/send-shortcuts";
import { getSlashCompletions, type SlashCommand } from "../../../../../../shared/lib/slash-commands";
import { cn } from "../../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../../../shared/stores/ui.store";
import { GenerationFailureNotice } from "../../../../../runtime/generation/index";
import { buildUserQuickReplyMenuEntries } from "../../lib/custom-quick-replies";
import {
  CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS,
  CHAT_INPUT_ICON_BUTTON_CLASS,
  CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS,
  CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
  CHAT_INPUT_ICON_BUTTON_READY_CLASS,
} from "../input-button-styles";
import { QuickConnectionSwitcher } from "../QuickConnectionSwitcher";
import { QuickPersonaSwitcher } from "../QuickPersonaSwitcher";
import { QuickReplyMenu, type QuickReplyAction } from "../QuickReplyMenu";
import { QuickSwitcherMobile } from "../quick-switcher-mobile";
import { SlashCommandFeedback } from "../SlashCommandFeedback";
import {
  CHAT_INPUT_FILE_ACCEPT,
  hasSeenRoleplayEnterTip,
  markRoleplayEnterTipSeen,
  type ChatInputProps,
} from "./chat-input-helpers";
import { ChatInputCharacterPicker } from "./ChatInputCharacterPicker";
import { useChatInputAttachments } from "./use-chat-input-attachments";
import { useChatInputDraft } from "./use-chat-input-draft";
import { useChatInputSend } from "./use-chat-input-send";

const EMPTY_CHARACTER_NAMES: string[] = [];

function ChatInputInner({
  mode = "conversation",
  characterNames = EMPTY_CHARACTER_NAMES,
  groupResponseOrder,
  chatCharacters,
  onExpressionChange,
  onPeekPrompt,
  renderAboveInput,
  renderInputAction,
}: ChatInputProps) {
  const activeChatId = useChatStore((s) => s.activeChatId);
  const streamingChatId = useChatStore((s) => s.streamingChatId);
  const isStreamingGlobal = useChatStore((s) => s.isStreaming);
  const activeChat = useChatStore((s) => s.activeChat);
  const currentInput = useChatStore((s) => s.currentInput);
  const setInputDraft = useChatStore((s) => s.setInputDraft);
  const clearInputDraft = useChatStore((s) => s.clearInputDraft);
  const setCurrentInput = useChatStore((s) => s.setCurrentInput);
  const isStreaming = isStreamingGlobal && streamingChatId === activeChatId;

  const enterToSend = useUIStore((s) => (mode === "conversation" ? s.enterToSendConvo : s.enterToSendRP));
  const guideGenerations = useUIStore((s) => s.guideGenerations);
  const showQuickRepliesMenu = useUIStore((s) => s.showQuickRepliesMenu);
  const showQuickReplyPostOnly = useUIStore((s) => s.showQuickReplyPostOnly);
  const showQuickReplyGuide = useUIStore((s) => s.showQuickReplyGuide);
  const showQuickReplyImpersonate = useUIStore((s) => s.showQuickReplyImpersonate);
  const userQuickReplyActions = useUIStore((s) => s.userQuickReplyActions);
  const speechToTextEnabled = useUIStore((s) => s.speechToTextEnabled);
  const quoteFormat = useUIStore((s) => s.quoteFormat);

  const chatMetadata = useMemo(() => parseChatMetadata(activeChat?.metadata), [activeChat?.metadata]);
  const showDraftTranslateButton = chatMetadata.showInputTranslateButton === true;
  const roomyInput = mode === "roleplay";
  const sendShortcut = sendShortcutHint(enterToSend);

  const inputBoxRef = useRef<HTMLDivElement>(null);
  const emojiBtnRef = useRef<HTMLButtonElement>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [showEnterTip, setShowEnterTip] = useState(false);

  const [slashCompletions, setSlashCompletions] = useState<SlashCommand[]>([]);
  const [selectedCompletionIdx, setSelectedCompletionIdx] = useState(0);
  const slashCompletionsRef = useRef<SlashCommand[]>(slashCompletions);
  slashCompletionsRef.current = slashCompletions;

  const handleSlashQueryChange = useCallback((trimmed: string) => {
    if (trimmed.startsWith("/") && !/\s/.test(trimmed)) {
      const matches = getSlashCompletions(trimmed);
      setSlashCompletions(matches);
      setSelectedCompletionIdx(0);
    } else {
      setSlashCompletions((prev) => (prev.length > 0 ? [] : prev));
    }
  }, []);

  const {
    attachments,
    isReadingAttachments,
    isDragging,
    fileInputRef,
    getAttachments,
    removeAttachment,
    replaceAttachments,
    clearAttachments,
    openFilePicker,
    handleFileInputChange,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handlePaste,
  } = useChatInputAttachments({ mode, activeChatId });

  const {
    textareaRef,
    hasInput,
    handleInput,
    getDraft,
    setDraft,
    clearDraft,
    restoreVisibleDraft,
    insertTextAtCursor,
  } = useChatInputDraft({
    activeChatId,
    quoteFormat,
    setInputDraft,
    clearInputDraft,
    setCurrentInput,
    onSlashQueryChange: handleSlashQueryChange,
  });

  const getTextareaHeight = useCallback(() => textareaRef.current?.style.height ?? "", [textareaRef]);
  const getCompletions = useCallback(() => [...slashCompletionsRef.current], []);

  const {
    lastMessageRole,
    slashFeedback,
    setSlashFeedback,
    handleSend,
    handlePostOnly,
    handleQuickReplyCommand,
    handleManualCharacterTrigger,
    handleRetryFromFailureNotice,
  } = useChatInputSend({
    mode,
    activeChatId,
    activeChat,
    chatMetadata,
    characterNames,
    chatCharacters,
    groupResponseOrder,
    isStreaming,
    isReadingAttachments,
    guideGenerations,
    quoteFormat,
    getDraft,
    getTextareaHeight,
    getAttachments,
    getCompletions,
    clearDraft,
    restoreVisibleDraft,
    replaceAttachments,
    clearAttachments,
    setSlashCompletions,
    setInputDraft,
    clearInputDraft,
    onExpressionChange,
    onPeekPrompt,
  });

  const { isTranslatingDraft, translateDraft, cancelDraftTranslation } = useDraftTranslation();

  useEffect(() => {
    cancelDraftTranslation();
  }, [activeChatId, cancelDraftTranslation]);

  useEffect(() => {
    if (hasInput && slashFeedback) {
      setSlashFeedback(null);
    }
  }, [hasInput, setSlashFeedback, slashFeedback]);

  useEffect(() => {
    if (enterToSend && showEnterTip) {
      setShowEnterTip(false);
    }
  }, [enterToSend, showEnterTip]);

  const applySlashCompletion = useCallback(
    (cmd: SlashCommand) => {
      const el = textareaRef.current;
      if (!el) return;
      el.value = `/${cmd.name} `;
      setSlashCompletions([]);
      handleInput();
      el.focus();
    },
    [handleInput, textareaRef],
  );

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
      if (slashCompletions.length > 0) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setSelectedCompletionIdx((prev) => (prev + 1) % slashCompletions.length);
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          setSelectedCompletionIdx((prev) => (prev - 1 + slashCompletions.length) % slashCompletions.length);
          return;
        }
        if (
          event.key === "Tab" ||
          (event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey)
        ) {
          event.preventDefault();
          const chosen = slashCompletions[selectedCompletionIdx] ?? slashCompletions[0];
          if (chosen) applySlashCompletion(chosen);
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          setSlashCompletions([]);
          return;
        }
      }

      if (isSendShortcut(event, enterToSend)) {
        event.preventDefault();
        void handleSend();
        return;
      }

      if (
        mode === "roleplay" &&
        sendShortcut &&
        event.key === "Enter" &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.nativeEvent.isComposing
      ) {
        const current = textareaRef.current?.value ?? "";
        if (current.trim().length > 0 && !current.includes("\n") && !hasSeenRoleplayEnterTip()) {
          setShowEnterTip(true);
        }
      }
    },
    [
      applySlashCompletion,
      enterToSend,
      handleSend,
      mode,
      selectedCompletionIdx,
      sendShortcut,
      slashCompletions,
      textareaRef,
    ],
  );

  const handleDismissEnterTip = useCallback(() => {
    markRoleplayEnterTipSeen();
    setShowEnterTip(false);
  }, []);

  const handleEnableEnterToSendRP = useCallback(() => {
    useUIStore.getState().setEnterToSendRP(true);
    markRoleplayEnterTipSeen();
    setShowEnterTip(false);
    textareaRef.current?.focus();
  }, [textareaRef]);

  const handleTranslateDraftClick = useCallback(async () => {
    const state = getDraftTranslationActionState({
      isTranslating: isTranslatingDraft,
      canStart: !isStreaming && hasInput,
    });
    if (state.action === "cancel") {
      cancelDraftTranslation();
      return;
    }
    if (state.disabled) return;
    const raw = getDraft().trim();
    if (!raw) return;
    const translated = await translateDraft(raw);
    if (translated && translated.trim()) {
      setDraft(translated);
    }
  }, [cancelDraftTranslation, getDraft, hasInput, isStreaming, isTranslatingDraft, setDraft, translateDraft]);

  const handleEmojiSelect = useCallback(
    (emoji: string) => {
      insertTextAtCursor(emoji);
    },
    [insertTextAtCursor],
  );

  const handleSpeechTranscript = useCallback(
    (transcript: string) => {
      insertTextAtCursor(transcript, { padWithSpace: true });
    },
    [insertTextAtCursor],
  );

  const hasPendingAttachments = attachments.length > 0 || isReadingAttachments;
  const requiresManualGuideTarget = groupResponseOrder === "manual" && characterNames.length > 1;

  const quickReplyActions = useMemo<QuickReplyAction[]>(() => {
    if (!showQuickRepliesMenu) return [];
    const actions: QuickReplyAction[] = [];

    if (showQuickReplyPostOnly) {
      const disabledReason = !activeChatId
        ? "Select or create a chat first."
        : isStreaming
          ? "Wait for the current stream to finish."
          : isReadingAttachments
            ? "Still reading attached files."
            : !hasInput && attachments.length === 0
              ? "Type a message or attach a file first."
              : undefined;
      actions.push({
        id: "post-only",
        label: "Post only",
        description: "Add your message without generating a reply",
        icon: <FileText size="0.875rem" />,
        disabled: !!disabledReason,
        disabledReason,
        onSelect: handlePostOnly,
      });
    }

    if (showQuickReplyGuide) {
      const disabledReason = !activeChatId
        ? "Select or create a chat first."
        : isStreaming
          ? "Wait for the current stream to finish."
          : requiresManualGuideTarget
            ? "Use the character picker to guide a specific character in manual mode."
            : hasPendingAttachments
              ? "Clear or post attachments first."
              : !hasInput
                ? "Type a direction first."
                : undefined;
      actions.push({
        id: "guide-reply",
        label: "Guide reply",
        description: "Steer the next AI response with your draft",
        icon: <WandSparkles size="0.875rem" />,
        disabled: !!disabledReason,
        disabledReason,
        onSelect: async () => {
          const text = formatTextQuotes(getDraft().trim(), quoteFormat);
          if (!text) return;
          await handleQuickReplyCommand(`/guided ${text}`, "Guide reply failed");
        },
      });
    }

    if (showQuickReplyImpersonate) {
      const disabledReason = !activeChatId
        ? "Select or create a chat first."
        : isStreaming
          ? "Wait for the current stream to finish."
          : hasPendingAttachments
            ? "Clear or post attachments first."
            : !hasInput
              ? "Type a direction first."
              : undefined;
      actions.push({
        id: "impersonate",
        label: "Impersonate",
        description: "Generate a reply written as your character",
        icon: <UserCheck size="0.875rem" />,
        disabled: !!disabledReason,
        disabledReason,
        onSelect: async () => {
          const text = formatTextQuotes(getDraft().trim(), quoteFormat);
          if (!text) return;
          await handleQuickReplyCommand(`/impersonate ${text}`, "Impersonate failed");
        },
      });
    }

    const customEntries = buildUserQuickReplyMenuEntries({
      mode,
      activeChatId,
      actions: userQuickReplyActions,
      draft: currentInput,
      quoteFormat,
      isStreaming,
      hasPendingAttachments,
      executeCommand: handleQuickReplyCommand,
    });

    for (const entry of customEntries) {
      actions.push({
        id: entry.id,
        label: entry.label,
        description: entry.description,
        icon: <UserQuickReplyIcon iconId={entry.iconId} />,
        disabled: entry.disabled,
        disabledReason: entry.disabledReason,
        onSelect: entry.onSelect,
      });
    }

    return actions;
  }, [
    activeChatId,
    attachments.length,
    currentInput,
    getDraft,
    handlePostOnly,
    handleQuickReplyCommand,
    hasInput,
    hasPendingAttachments,
    isReadingAttachments,
    isStreaming,
    mode,
    quoteFormat,
    requiresManualGuideTarget,
    showQuickRepliesMenu,
    showQuickReplyGuide,
    showQuickReplyImpersonate,
    showQuickReplyPostOnly,
    userQuickReplyActions,
  ]);

  const canRetry = !isStreaming && lastMessageRole === "user";
  const canContinue = !isStreaming && mode === "roleplay" && lastMessageRole === "assistant";
  const hasPayload = hasInput || attachments.length > 0;
  const canSend =
    isStreaming ||
    (!!activeChatId &&
      !isReadingAttachments &&
      (hasPayload || (groupResponseOrder !== "manual" && (canRetry || canContinue))));

  const sendButtonLabel = isStreaming
    ? "Stop generating"
    : hasPayload
      ? "Send message"
      : canRetry
        ? "Retry generation"
        : canContinue
          ? "Continue response"
          : "Send message";

  const sendButtonTitle =
    !isStreaming && hasPayload && sendShortcut ? `${sendButtonLabel} (${sendShortcut})` : sendButtonLabel;

  const showCharPicker = !!chatCharacters && chatCharacters.length > 1 && !!groupResponseOrder;
  const translateState = getDraftTranslationActionState({
    isTranslating: isTranslatingDraft,
    canStart: !isStreaming && hasInput,
  });

  return (
    <div
      className="mari-chat-input chat-input-container px-3 pb-3"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {renderAboveInput?.(getDraft)}

      <GenerationFailureNotice chatId={activeChatId} onRetry={handleRetryFromFailureNotice} />

      {slashCompletions.length > 0 && (
        <div
          role="listbox"
          aria-label="Slash command completions"
          className="mb-2 max-h-56 overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--card)] p-1 shadow-xl"
        >
          {slashCompletions.map((cmd, idx) => (
            <button
              key={cmd.name}
              type="button"
              role="option"
              aria-selected={idx === selectedCompletionIdx}
              onMouseDown={(event) => {
                event.preventDefault();
                applySlashCompletion(cmd);
              }}
              className={cn(
                "flex w-full items-baseline gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors",
                idx === selectedCompletionIdx
                  ? "bg-[var(--accent)] text-[var(--foreground)]"
                  : "text-[var(--foreground)]/80 hover:bg-[var(--accent)]/60",
              )}
            >
              <code className="shrink-0 font-mono font-semibold text-[var(--primary)]">/{cmd.name}</code>
              <span className="min-w-0 flex-1 truncate text-[var(--muted-foreground)]">{cmd.description}</span>
            </button>
          ))}
        </div>
      )}

      {slashFeedback && (
        <SlashCommandFeedback feedback={slashFeedback} onDismiss={() => setSlashFeedback(null)} className="mb-2" />
      )}

      {showEnterTip && sendShortcut && (
        <div
          role="status"
          className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-xs text-[var(--foreground)] shadow-sm"
        >
          <span className="min-w-0 flex-1">Enter adds a new line here. {sendShortcut} sends (or tap the arrow).</span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleEnableEnterToSendRP}
              className="rounded-lg bg-[var(--primary)] px-2.5 py-1 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
            >
              Send with Enter
            </button>
            <button
              type="button"
              onClick={handleDismissEnterTip}
              className="rounded-lg px-2 py-1 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            >
              Keep it
            </button>
          </div>
        </div>
      )}

      {(attachments.length > 0 || isReadingAttachments) && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {attachments.map((att, index) => (
            <div
              key={`${att.name}-${index}`}
              className="flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card)]/90 px-2 py-1 text-xs text-[var(--foreground)] shadow-sm"
            >
              {att.type.startsWith("image/") ? (
                <img src={att.data} alt={att.name} className="h-8 w-8 rounded object-cover" />
              ) : (
                <FileText size="1rem" className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
              )}
              <span className="max-w-[7.5rem] truncate">{att.name}</span>
              <button
                type="button"
                onClick={() => removeAttachment(index)}
                aria-label={`Remove ${att.name}`}
                className="rounded-md p-0.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
              >
                <X size="0.875rem" />
              </button>
            </div>
          ))}
          {isReadingAttachments && (
            <div className="flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card)]/90 px-2.5 py-1.5 text-xs text-[var(--muted-foreground)]">
              <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
              <span>Reading file...</span>
            </div>
          )}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={CHAT_INPUT_FILE_ACCEPT}
        onChange={handleFileInputChange}
        className="hidden"
      />

      <div
        ref={inputBoxRef}
        className={cn(
          "mari-chat-input-box flex items-end gap-1 rounded-2xl border-2 bg-[var(--card)]/95 px-2 py-1.5 shadow-lg backdrop-blur-md transition-colors",
          roomyInput && "flex-wrap",
          isDragging ? "border-[var(--primary)] bg-[var(--primary)]/5" : "border-[var(--border)]",
        )}
      >
        <button
          type="button"
          onClick={openFilePicker}
          disabled={!activeChatId || isStreaming}
          aria-label="Attach file"
          title="Attach image or text file"
          className={cn(
            CHAT_INPUT_ICON_BUTTON_CLASS,
            !activeChatId || isStreaming ? CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS : CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
          )}
        >
          <Paperclip size="1rem" />
        </button>

        <QuickConnectionSwitcher className="hidden sm:flex" />
        <QuickPersonaSwitcher className="hidden sm:flex" />
        <div className="sm:hidden">
          <QuickSwitcherMobile />
        </div>

        <textarea
          ref={textareaRef}
          rows={1}
          aria-label="Message"
          placeholder={
            activeChatId
              ? mode === "roleplay"
                ? sendShortcut
                  ? `Respond here, ${sendShortcut} to send, / for commands`
                  : "Respond here, / for commands"
                : characterNames.length > 0
                  ? characterNames.length > 1
                    ? `Message @${characterNames.join(", @")}, / for commands`
                    : `Message @${characterNames[0]}, / for commands`
                  : "Type here, / for commands."
              : "Select a chat first"
          }
          spellCheck
          autoCorrect="on"
          autoCapitalize="sentences"
          onInput={handleInput}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          disabled={!activeChatId}
          className={cn(
            "mari-chat-input-textarea flex-1 resize-none overflow-y-auto bg-transparent px-2 py-1.5 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50",
            roomyInput
              ? "order-first max-h-[min(24rem,45dvh)] min-h-[4.5rem] basis-full"
              : "max-h-[12.5rem] min-h-[2.5rem]",
          )}
        />

        <div className="hidden sm:block">
          <button
            ref={emojiBtnRef}
            type="button"
            disabled={!activeChatId || isStreaming}
            onClick={() => setEmojiOpen((open) => !open)}
            aria-label="Insert emoji"
            aria-expanded={emojiOpen}
            title="Insert emoji"
            className={cn(
              CHAT_INPUT_ICON_BUTTON_CLASS,
              emojiOpen
                ? CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS
                : !activeChatId || isStreaming
                  ? CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS
                  : CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
            )}
          >
            <Smile size="1rem" />
          </button>
          <EmojiPicker
            open={emojiOpen}
            onClose={() => setEmojiOpen(false)}
            onSelect={handleEmojiSelect}
            anchorRef={emojiBtnRef}
            containerRef={inputBoxRef}
            returnFocusRef={textareaRef}
          />
        </div>

        {showCharPicker && chatCharacters && (
          <ChatInputCharacterPicker
            characters={chatCharacters}
            disabled={!activeChatId || isStreaming}
            guidedMode={guideGenerations && hasInput}
            onSelect={(characterId) => void handleManualCharacterTrigger(characterId)}
          />
        )}

        {showDraftTranslateButton && (
          <button
            type="button"
            disabled={translateState.disabled}
            onClick={() => void handleTranslateDraftClick()}
            aria-label={translateState.action === "cancel" ? "Cancel translation" : "Translate draft"}
            title={translateState.action === "cancel" ? "Cancel translation" : "Translate draft"}
            className={cn(
              CHAT_INPUT_ICON_BUTTON_CLASS,
              translateState.action === "cancel"
                ? CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS
                : translateState.disabled
                  ? CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS
                  : CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
            )}
          >
            {isTranslatingDraft ? <Loader2 size="1rem" className="animate-spin" /> : <Languages size="1rem" />}
          </button>
        )}

        {speechToTextEnabled && (
          <SpeechToTextButton disabled={!activeChatId || isStreaming} onTranscript={handleSpeechTranscript} />
        )}

        {showQuickRepliesMenu && quickReplyActions.length > 0 && (
          <QuickReplyMenu actions={quickReplyActions} disabled={quickReplyActions.every((action) => action.disabled)} />
        )}

        {renderInputAction?.(getDraft, setDraft)}

        <button
          type="button"
          disabled={!canSend}
          onClick={() => {
            if (isStreaming) {
              useChatStore.getState().stopGeneration();
              return;
            }
            void handleSend();
          }}
          aria-label={sendButtonLabel}
          title={sendButtonTitle}
          className={cn(
            "mari-chat-send-btn",
            CHAT_INPUT_ICON_BUTTON_CLASS,
            roomyInput && "ml-auto",
            isStreaming
              ? "bg-red-500/20 text-red-400 hover:bg-red-500/30"
              : canSend
                ? CHAT_INPUT_ICON_BUTTON_READY_CLASS
                : CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS,
          )}
        >
          {isStreaming ? (
            <Square size="0.875rem" className="fill-current" />
          ) : !hasPayload && canRetry ? (
            <RotateCw size="1rem" />
          ) : (
            <ArrowUp size="1rem" />
          )}
        </button>
      </div>
    </div>
  );
}

export const ChatInput = memo(ChatInputInner);
