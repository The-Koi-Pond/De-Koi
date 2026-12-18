// ──────────────────────────────────────────────
// Chat: Input — mode-aware styling
// ──────────────────────────────────────────────
import { useState, useRef, useCallback, useEffect, useMemo, memo, type ReactNode } from "react";
import {
  Send,
  Paperclip,
  StopCircle,
  X,
  Smile,
  Users,
  UserCheck,
  Languages,
  Loader2,
  FileText,
  WandSparkles,
} from "lucide-react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import {
  deletePreparedManagedImageAttachments,
  prepareManagedImageAttachmentBatch,
  type PreparedManagedImageAttachments,
} from "../../../../../shared/api/message-attachment-api";
import {
  GenerationFailureNotice,
  isReportedGenerationFailure,
  useGenerate,
} from "../../../../runtime/generation/index";
import {
  attachmentTooLargeMessage,
  attachmentUnreadableMessage,
  commandFailureMessage,
  sendFailureMessage,
  translationFallbackMessage,
} from "../lib/chat-input-errors";
import { readScopedRegexMode, useApplyRegex } from "../../../../catalog/regex-scripts/regex-application";
import { useCreateMessage, useDeleteMessage, useUpdateMessageExtra, chatKeys } from "../../../../catalog/chats/index";
import { characterKeys } from "../../../../catalog/characters/index";
import {
  invalidateGalleryImagesForChat,
  invalidateGalleryImagesForManagedAttachments,
} from "../../../../catalog/gallery/index";
import { personaKeys } from "../../../../catalog/personas/index";
import type { Message } from "../../../../../engine/contracts/types/chat";
import { buildGuidedGenerationInstructionMessage } from "../../../../../engine/shared/text/generation-guide";
import {
  matchSlashCommand,
  getSlashCompletions,
  type SlashCommand,
  type SlashCommandContext,
} from "../../../../../shared/lib/slash-commands";
import { createInputMacroResolverForChat, isPromptPreviewMacro } from "../../../../../shared/lib/chat-macros";
import { parseChatMetadata } from "../../../../../shared/lib/chat-display";
import { formatTextQuotes } from "../../../../../shared/lib/dialogue-quotes";
import { isSendShortcut, sendShortcutHint } from "../../../../../shared/lib/send-shortcuts";
import { applyTextareaQuoteFormat } from "../../../../../shared/lib/textarea-quotes";
import { requestChatScrollToBottom } from "../../../../../shared/lib/chat-scroll-events";
import { DISCOVERY_APP_EVENT, type DiscoveryAppEventDetail } from "../../../../../shared/lib/discovery-navigation";
import { cn, type AvatarCropValue } from "../../../../../shared/lib/utils";
import { AvatarImage } from "../../../../../shared/components/ui/AvatarImage";
import { UserQuickReplyIcon } from "../../../../../shared/components/ui/UserQuickReplyIcon";
import { blobToDataUrl } from "../../../../../shared/lib/url-blob";
import { prepareImageAttachment } from "../../../../../shared/lib/chat-attachment-images";
import {
  ephemeralAttachmentDrafts,
  type EphemeralAttachmentDraft,
} from "../../../../../shared/lib/ephemeral-attachment-drafts";
import { getDraftTranslationActionState, useDraftTranslation } from "../../../../../shared/hooks/use-draft-translation";
import { EmojiPicker } from "../../../../../shared/components/ui/emoji-picker";
import { SpeechToTextButton } from "../../../../../shared/components/ui/SpeechToTextButton";
import { QuickConnectionSwitcher } from "./QuickConnectionSwitcher";
import { QuickPersonaSwitcher } from "./QuickPersonaSwitcher";
import { QuickSwitcherMobile } from "./QuickSwitcherMobile";
import { SlashCommandFeedback } from "./SlashCommandFeedback";
import { QuickReplyMenu, type QuickReplyAction } from "./QuickReplyMenu";
import { buildUserQuickReplyMenuEntries } from "../lib/custom-quick-replies";
import { MISSING_MODEL_RECOVERY_MESSAGE } from "../lib/missing-model-recovery";
import { GENERATION_GUIDE_USED_EVENT, type GenerationGuideUsedDetail } from "../lib/generation-guide-events";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { createSubmittedInputRecoveryHarness } from "./submitted-input-recovery";
import {
  CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS,
  CHAT_INPUT_ICON_BUTTON_CLASS,
  CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS,
  CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
  CHAT_INPUT_ICON_BUTTON_READY_CLASS,
} from "./input-button-styles";
import type { PeekPromptOptions } from "../types";

type ChatInputAttachment = EphemeralAttachmentDraft;

type Attachment = ChatInputAttachment;

const TEXT_ATTACHMENT_EXTENSIONS = new Set([
  "csv",
  "json",
  "jsonl",
  "log",
  "markdown",
  "md",
  "txt",
  "xml",
  "yaml",
  "yml",
]);

function getFileExtension(fileName: string): string {
  const match = fileName.toLowerCase().match(/\.([a-z0-9]+)$/);
  return match?.[1] ?? "";
}

function inferAttachmentType(file: File): string {
  if (file.type) return file.type;
  const extension = getFileExtension(file.name);
  if (extension === "json" || extension === "jsonl") return "application/json";
  if (extension === "csv") return "text/csv";
  if (extension === "md" || extension === "markdown") return "text/markdown";
  if (extension === "xml") return "application/xml";
  if (extension === "yaml" || extension === "yml") return "application/yaml";
  if (extension === "txt" || extension === "log") return "text/plain";
  return "application/octet-stream";
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function isSupportedChatAttachment(file: File): boolean {
  if (file.type.startsWith("image/")) return true;
  if (file.type.startsWith("text/")) return true;
  const type = inferAttachmentType(file);
  if (
    type === "application/json" ||
    type === "application/xml" ||
    type === "application/yaml" ||
    type === "application/x-yaml"
  ) {
    return true;
  }
  return TEXT_ATTACHMENT_EXTENSIONS.has(getFileExtension(file.name));
}

interface ChatInputProps {
  mode?: "conversation" | "roleplay";
  characterNames?: string[];
  groupResponseOrder?: string;
  chatCharacters?: Array<{
    id: string;
    name: string;
    avatarUrl: string | null;
    avatarCrop?: AvatarCropValue | null;
  }>;
  onExpressionChange?: (
    characterId: string,
    expression: string,
    options?: { immediate?: boolean },
  ) => void | Promise<void>;
  onPeekPrompt?: (options?: PeekPromptOptions) => void;
  /** Shown at the top of the input area, above the slash-command list (a mode's card, for example); it can read the unsent text. */
  renderAboveInput?: (getDraft: () => string) => ReactNode;
  /** A mode's own input buttons, placed just before Send; they can read and replace the unsent text. */
  renderInputAction?: (getDraft: () => string, setDraft: (text: string) => void) => ReactNode;
}

type SubmittedInputSnapshot = {
  chatId: string;
  text: string;
  height: string;
  attachments: readonly ChatInputAttachment[];
  completions: readonly SlashCommand[];
};

export const ChatInput = memo(function ChatInput({
  mode = "conversation",
  characterNames = [],
  groupResponseOrder,
  chatCharacters,
  onExpressionChange,
  onPeekPrompt,
  renderAboveInput,
  renderInputAction,
}: ChatInputProps) {
  const [hasInput, setHasInput] = useState(false);
  const [completions, setCompletions] = useState<SlashCommand[]>([]);
  const [selectedCompletion, setSelectedCompletion] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [, setAttachmentDraftRevision] = useState(0);
  const { isTranslatingDraft, translateDraft, cancelDraftTranslation } = useDraftTranslation();
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [charPickerOpen, setCharPickerOpen] = useState(false);
  const charPickerBtnRef = useRef<HTMLButtonElement>(null);
  const charPickerMenuRef = useRef<HTMLDivElement>(null);
  const manualCharacterResponseRef = useRef<{ chatId: string; characterId: string } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const emojiButtonRef = useRef<HTMLButtonElement>(null);
  const inputBarRef = useRef<HTMLDivElement>(null);

  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attachmentsRef = useRef<Attachment[]>([]);
  const activeChatId = useChatStore((s) => s.activeChatId);
  const streamingChatId = useChatStore((s) => s.streamingChatId);
  const isStreamingGlobal = useChatStore((s) => s.isStreaming);
  const isStreaming = isStreamingGlobal && streamingChatId === activeChatId;
  const setInputDraft = useChatStore((s) => s.setInputDraft);
  const clearInputDraft = useChatStore((s) => s.clearInputDraft);
  const setCurrentInput = useChatStore((s) => s.setCurrentInput);
  const currentInput = useChatStore((s) => s.currentInput);
  const activeChat = useChatStore((s) => s.activeChat);
  const { generate, retryAgents } = useGenerate();
  const chatCharacterIds = useMemo(() => chatCharacters?.map((c) => c.id), [chatCharacters]);
  const { applyToUserInput } = useApplyRegex(chatCharacterIds);
  const enterToSend = useUIStore((s) => (mode === "conversation" ? s.enterToSendConvo : s.enterToSendRP));
  // Roleplay defaults to Enter = new line; say how to send so a first message isn't stuck in the box.
  const sendShortcut = useMemo(() => sendShortcutHint(enterToSend), [enterToSend]);
  // The hint alone didn't land: first-timers pressed Enter on a one-line message and got a new line (#1780). The first
  // time that happens, say so once and offer to switch Enter to send.
  const [showEnterTip, setShowEnterTip] = useState(false);
  const dismissEnterTip = useCallback(() => {
    setShowEnterTip(false);
    try {
      window.localStorage.setItem(RP_ENTER_TIP_SEEN_KEY, "1");
    } catch {
      /* localStorage unavailable: the tip may show again next session, nothing else changes. */
    }
  }, []);
  const guideGenerations = useUIStore((s) => s.guideGenerations);
  const showQuickRepliesMenu = useUIStore((s) => s.showQuickRepliesMenu);
  const showQuickReplyPostOnly = useUIStore((s) => s.showQuickReplyPostOnly);
  const showQuickReplyGuide = useUIStore((s) => s.showQuickReplyGuide);
  const showQuickReplyImpersonate = useUIStore((s) => s.showQuickReplyImpersonate);
  const userQuickReplyActions = useUIStore((s) => s.userQuickReplyActions);
  const speechToTextEnabled = useUIStore((s) => s.speechToTextEnabled);
  const quoteFormat = useUIStore((s) => s.quoteFormat);
  const createMessage = useCreateMessage(activeChatId);
  const deleteMessage = useDeleteMessage(activeChatId);
  const updateMessageExtra = useUpdateMessageExtra(activeChatId);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const resizeRafRef = useRef<number>(0);
  const qc = useQueryClient();

  const syncInputState = useCallback(
    (value: string) => {
      setHasInput(value.trim().length > 0);
      setCurrentInput(value);
    },
    [setCurrentInput],
  );

  const replaceAttachments = useCallback(
    (next: Attachment[], chatId = useChatStore.getState().activeChatId) => {
      if (chatId) ephemeralAttachmentDrafts.replace(mode, chatId, next);
      attachmentsRef.current = next;
      setAttachments(next);
    },
    [mode],
  );

  const updateAttachments = useCallback(
    (updater: (current: Attachment[]) => Attachment[]) => {
      const next = updater(attachmentsRef.current);
      const chatId = useChatStore.getState().activeChatId;
      if (chatId) ephemeralAttachmentDrafts.replace(mode, chatId, next);
      attachmentsRef.current = next;
      setAttachments(next);
    },
    [mode],
  );

  const adjustPendingAttachmentReads = useCallback(
    (chatId: string, delta: number) => {
      ephemeralAttachmentDrafts.adjustPendingReads(mode, chatId, delta);
    },
    [mode],
  );

  const appendAttachmentForChat = useCallback(
    (chatId: string, attachment: Attachment) => {
      ephemeralAttachmentDrafts.append(mode, chatId, attachment);
    },
    [mode],
  );

  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  useEffect(() => {
    return ephemeralAttachmentDrafts.subscribe((changedMode, changedChatId) => {
      if (changedMode !== mode || useChatStore.getState().activeChatId !== changedChatId) return;
      const next = ephemeralAttachmentDrafts.read(mode, changedChatId);
      attachmentsRef.current = next;
      setAttachments(next);
      setAttachmentDraftRevision((revision) => revision + 1);
    });
  }, [mode]);

  // Restore draft when mounting or switching chats
  const prevChatIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevChatIdRef.current !== activeChatId) {
      // Save draft from the previous chat before switching
      if (prevChatIdRef.current && textareaRef.current) {
        const prevText = textareaRef.current.value;
        if (prevText.trim()) {
          setInputDraft(prevChatIdRef.current, prevText);
        } else {
          clearInputDraft(prevChatIdRef.current);
        }
        const prevAttachments = attachmentsRef.current;
        ephemeralAttachmentDrafts.replace(mode, prevChatIdRef.current, prevAttachments);
      }
      prevChatIdRef.current = activeChatId;
    }
    // Restore draft for the new active chat
    if (activeChatId && textareaRef.current) {
      const draft = useChatStore.getState().inputDrafts.get(activeChatId) ?? "";
      textareaRef.current.value = draft;
      syncInputState(draft);
      // Resize textarea to fit content
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = textareaRef.current.scrollHeight + "px";
      const restoredAttachments = ephemeralAttachmentDrafts.read(mode, activeChatId);
      replaceAttachments(restoredAttachments, activeChatId);
    } else if (!activeChatId) {
      replaceAttachments([]);
    }
  }, [activeChatId, mode, setInputDraft, clearInputDraft, syncInputState, replaceAttachments]);

  // Save draft when component unmounts (e.g. navigating to editor)
  useEffect(() => {
    const textarea = textareaRef.current;
    return () => {
      // Cancel pending debounce timers
      if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
      // Cancel pending resize rAF
      if (resizeRafRef.current) cancelAnimationFrame(resizeRafRef.current);
      // Flush draft synchronously
      const chatId = prevChatIdRef.current ?? useChatStore.getState().activeChatId;
      if (chatId && textarea) {
        const text = textarea.value;
        if (text.trim()) {
          useChatStore.getState().setInputDraft(chatId, text);
        } else {
          useChatStore.getState().clearInputDraft(chatId);
        }
        ephemeralAttachmentDrafts.replace(mode, chatId, attachmentsRef.current);
      }
    };
  }, [mode]);

  // Flush immediately when the page is being closed or discarded.
  useEffect(() => {
    const flushDraft = () => {
      if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
      const chatId = useChatStore.getState().activeChatId;
      const text = textareaRef.current?.value ?? "";
      if (!chatId) return;
      if (text.trim()) {
        useChatStore.getState().setInputDraft(chatId, text);
      } else {
        useChatStore.getState().clearInputDraft(chatId);
      }
    };
    window.addEventListener("pagehide", flushDraft);
    return () => window.removeEventListener("pagehide", flushDraft);
  }, []);

  // Reactively derive the last message's role from the query cache.
  // Read directly from the cache to avoid creating a useQuery observer that
  // conflicts with the useInfiniteQuery observer in useChatMessages (mixing
  // useQuery and useInfiniteQuery on the same query key corrupts query state).
  // Subscribe to cache updates for the active chat so the send button enables
  // as soon as messages land (e.g. right after branching) without needing the
  // user to type to trigger a re-render.
  const [, bumpMessagesTick] = useState(0);
  useEffect(() => {
    if (!activeChatId) return;
    const targetKey = JSON.stringify(chatKeys.messages(activeChatId));
    return qc.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && JSON.stringify(event.query.queryKey) === targetKey) {
        bumpMessagesTick((n) => n + 1);
      }
    });
  }, [activeChatId, qc]);
  const messagesData = qc.getQueryData<InfiniteData<Message[]>>(chatKeys.messages(activeChatId ?? ""));
  const lastMessageRole = useMemo(() => {
    const firstPage = messagesData?.pages?.[0];
    return firstPage?.[firstPage.length - 1]?.role ?? null;
  }, [messagesData]);
  const latestAssistantMessage = useMemo(() => {
    const allMessages = messagesData?.pages?.flat() ?? [];
    for (let index = allMessages.length - 1; index >= 0; index -= 1) {
      const message = allMessages[index];
      if (message?.role === "assistant" && message.id && message.content.trim()) {
        return { id: message.id, content: message.content };
      }
    }
    return null;
  }, [messagesData]);

  const canRetry = !isStreaming && lastMessageRole === "user";
  const canContinue = !isStreaming && mode === "roleplay" && lastMessageRole === "assistant";
  // An empty send retries after a user message, or continues after an assistant one.
  const sendButtonLabel = isStreaming
    ? "Stop generating"
    : hasInput || attachments.length > 0
      ? "Send message"
      : canRetry
        ? "Retry generation"
        : canContinue
          ? "Continue response"
          : "Send message";
  const pendingAttachmentReads = activeChatId ? ephemeralAttachmentDrafts.pendingReads(mode, activeChatId) : 0;
  const isReadingAttachments = pendingAttachmentReads > 0;
  const hasPendingAttachments = isReadingAttachments || attachments.length > 0;
  const requiresManualGuideTarget = groupResponseOrder === "manual" && characterNames.length > 1;

  const removeAttachment = (idx: number) => {
    updateAttachments((prev) => prev.filter((_, i) => i !== idx));
  };

  const addFiles = useCallback(
    async (files: FileList | File[]) => {
      const originChatId = useChatStore.getState().activeChatId;
      if (!originChatId) return;

      const acceptedFiles = Array.from(files).filter((file) => {
        if (file.size > 20 * 1024 * 1024) {
          toast.error(attachmentTooLargeMessage(file.name));
          return false;
        }
        if (!isSupportedChatAttachment(file)) {
          toast.error(
            `${file.name || "That file"} is not supported in chat. Attach images or text files like JSON, TXT, Markdown, or CSV.`,
          );
          return false;
        }
        return true;
      });

      if (acceptedFiles.length === 0) return;
      adjustPendingAttachmentReads(originChatId, acceptedFiles.length);

      for (const file of acceptedFiles) {
        const displayName = file.name || "pasted-file";
        if (file.type.startsWith("image/")) {
          try {
            const prepared = await prepareImageAttachment(file, displayName);
            appendAttachmentForChat(originChatId, {
              type: prepared.type,
              data: prepared.data,
              name: prepared.name,
            });
          } catch (error) {
            console.warn("[chat-attachment] Failed to prepare image attachment", { displayName, error });
            toast.error(attachmentUnreadableMessage(displayName));
          } finally {
            adjustPendingAttachmentReads(originChatId, -1);
          }
          continue;
        }

        try {
          const data = await blobToDataUrl(file, "Failed to read file");
          appendAttachmentForChat(originChatId, { type: inferAttachmentType(file), data, name: displayName });
        } catch {
          toast.error(attachmentUnreadableMessage(displayName));
        } finally {
          adjustPendingAttachmentReads(originChatId, -1);
        }
      }
    },
    [adjustPendingAttachmentReads, appendAttachmentForChat],
  );

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files?.length || !activeChatId) return;

    void addFiles(files);
    e.target.value = "";
  };

  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items || !activeChatId) return;
      const files: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === "file") {
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        void addFiles(files);
      }
    },
    [activeChatId, addFiles],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      if (!activeChatId) return;
      const files = Array.from(e.dataTransfer.files);
      if (files.length > 0) void addFiles(files);
    },
    [activeChatId, addFiles],
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    // Only leave if we exit the container (not just enter a child)
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDragging(false);
  }, []);

  // Get the current textarea value (always from the DOM directly)
  const getValue = () => textareaRef.current?.value ?? "";

  const buildContext = useCallback((): SlashCommandContext | null => {
    if (!activeChatId) return null;
    return {
      chatId: activeChatId,
      mode,
      generate,
      createMessage: (data) => createMessage.mutate(data),
      invalidate: () => qc.invalidateQueries({ queryKey: chatKeys.all }),
      characterNames,
      latestAssistantMessage,
      illustrate: ({ forMessageId, guidance }) =>
        retryAgents(activeChatId, ["illustrator"], {
          forMessageId,
          illustratorManualRequest: true,
          ...(guidance ? { illustratorGuidance: guidance } : {}),
        }),
      characters: chatCharacters,
      setSpriteExpression: onExpressionChange
        ? (characterId, expression) => onExpressionChange(characterId, expression, { immediate: true })
        : undefined,
    };
  }, [
    activeChatId,
    mode,
    generate,
    createMessage,
    characterNames,
    latestAssistantMessage,
    retryAgents,
    chatCharacters,
    onExpressionChange,
    qc,
  ]);

  const submittedInputRecovery = useMemo(
    () =>
      createSubmittedInputRecoveryHarness<SubmittedInputSnapshot>({
        readCurrent: (chatId) => {
          const visible = useChatStore.getState().activeChatId === chatId && textareaRef.current !== null;
          return {
            visible,
            draft: {
              text: visible
                ? (textareaRef.current?.value ?? "")
                : (useChatStore.getState().inputDrafts.get(chatId) ?? ""),
              attachments: visible ? attachmentsRef.current : ephemeralAttachmentDrafts.read(mode, chatId),
            },
          };
        },
        restoreVisible: (chatId, restored, submitted, current) => {
          if (!textareaRef.current) return;
          textareaRef.current.value = restored.text;
          textareaRef.current.style.height = current.text.length === 0 ? submitted.height : "auto";
          if (current.text.length > 0) {
            textareaRef.current.style.height = textareaRef.current.scrollHeight + "px";
          }
          syncInputState(restored.text);
          if (current.text.length === 0) setCompletions([...submitted.completions]);
          replaceAttachments([...restored.attachments], chatId);
          if (draftTimerRef.current) {
            clearTimeout(draftTimerRef.current);
            draftTimerRef.current = null;
          }
        },
        restoreInactive: (chatId, restored) => {
          ephemeralAttachmentDrafts.replace(mode, chatId, restored.attachments);
        },
        persistText: (chatId, text) => {
          if (text) setInputDraft(chatId, text);
          else clearInputDraft(chatId);
        },
      }),
    [clearInputDraft, mode, replaceAttachments, setInputDraft, syncInputState],
  );

  const handleSend = useCallback(async () => {
    const raw = getValue();
    if (!activeChatId || isStreaming) return;
    if (isReadingAttachments) {
      toast.info("Still reading attached files. Send will be ready in a moment.");
      return;
    }
    // Cancel pending draft debounce so clearInputDraft isn't overwritten
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);

    const hasText = raw.trim().length > 0;
    const hasFiles = attachments.length > 0;

    // If input is empty, check if we should retry or continue
    if (!hasText && !hasFiles) {
      // Manual mode: no auto-retry/continue — use the character picker instead
      if (groupResponseOrder === "manual") return;
      const cached = qc.getQueryData<InfiniteData<Message[]>>(chatKeys.messages(activeChatId));
      const firstPage = cached?.pages?.[0];
      const lastMsg = firstPage?.[firstPage.length - 1];
      if (lastMsg && (lastMsg.role === "user" || (lastMsg.role === "assistant" && mode === "roleplay"))) {
        // Retry (last msg is user) or Continue (last msg is assistant, roleplay mode)
        try {
          await generate({ chatId: activeChatId, connectionId: null });
        } catch {
          // Generation failures are reported by the generation hook; aborts are an expected Stop path.
        }
      }
      return;
    }

    const normalized = formatTextQuotes(raw.trim(), quoteFormat);

    if (isPromptPreviewMacro(normalized)) {
      if (textareaRef.current) {
        textareaRef.current.value = "";
        textareaRef.current.style.height = "auto";
      }
      syncInputState("");
      setCompletions([]);
      replaceAttachments([]);
      clearInputDraft(activeChatId);
      onPeekPrompt?.({ userMessage: raw.trim(), attachments });
      return;
    }

    // Check for slash command
    const match = matchSlashCommand(normalized);
    if (match) {
      const baseCtx = buildContext();
      if (!baseCtx) return;
      const submittedDraft = textareaRef.current?.value ?? "";
      const submitted: SubmittedInputSnapshot = {
        chatId: activeChatId,
        text: submittedDraft,
        height: textareaRef.current?.style.height ?? "auto",
        attachments,
        completions,
      };
      const submissionRecovery = submittedInputRecovery.generation(submitted);
      const generationStatus: { succeeded?: boolean } = {};
      const ctx: SlashCommandContext = {
        ...baseCtx,
        generate: async (params) => {
          const callerAccepted = params.onUserMessageAccepted;
          const succeeded = await baseCtx.generate({
            ...params,
            onUserMessageAccepted: () => {
              submissionRecovery.markUserMessageAccepted();
              callerAccepted?.();
            },
          });
          if (succeeded !== undefined) generationStatus.succeeded = succeeded;
          return succeeded;
        },
      };
      if (textareaRef.current) {
        textareaRef.current.value = "";
        textareaRef.current.style.height = "auto";
      }
      syncInputState("");
      setCompletions([]);
      replaceAttachments([]);
      clearInputDraft(activeChatId);

      try {
        const result = await match.command.execute(match.args, ctx);
        if (result.feedback) {
          setFeedback(result.feedback);
        }
        if (generationStatus.succeeded === false) submissionRecovery.unsuccessful();
      } catch (error) {
        const recovery = submissionRecovery.failure(error);
        if (!recovery.report) return;
        if (isReportedGenerationFailure(error)) return;
        toast.error(commandFailureMessage(error));
      }
      return;
    }

    // Check if the chat has a connection configured
    const chat = useChatStore.getState().activeChat;
    if (chat && !chat.connectionId) {
      toast.error(MISSING_MODEL_RECOVERY_MESSAGE);
      return;
    }

    const cachedCharacters = qc.getQueryData<Array<{ id: string; data: unknown }>>(characterKeys.list());
    const cachedPersonas = qc.getQueryData<Array<Record<string, unknown>>>(personaKeys.list);
    const resolveInputMacros = createInputMacroResolverForChat(chat, cachedCharacters, cachedPersonas, normalized);
    const chatMeta = parseChatMetadata(chat?.metadata);
    let message = applyToUserInput(normalized, {
      resolveMacros: resolveInputMacros,
      scopedMode: readScopedRegexMode(chatMeta.scopedRegexMode),
    });

    // Input translation: translate user's message before sending
    if (chatMeta.translateInput && message.trim()) {
      try {
        const { translateText } = await import("../../../../../shared/lib/translate-text");
        const translated = await translateText(message);
        if (translated.trim()) message = translated;
      } catch {
        toast.error(translationFallbackMessage("sent"));
      }
    }

    message = resolveInputMacros(message);

    const submittingChatId = activeChatId;
    const submitted: SubmittedInputSnapshot = {
      chatId: submittingChatId,
      text: raw,
      height: textareaRef.current?.style.height ?? "auto",
      attachments,
      completions,
    };
    const pendingAttachments = submitted.attachments.map((a) => ({
      type: a.type,
      data: a.data,
      filename: a.name,
      name: a.name,
    }));

    if (textareaRef.current) {
      textareaRef.current.value = "";
      textareaRef.current.style.height = "auto";
    }
    syncInputState("");
    setCompletions([]);
    replaceAttachments([]);
    clearInputDraft(activeChatId);

    // Manual mode: only create the user message, no auto-generation
    if (groupResponseOrder === "manual") {
      const submissionRecovery = submittedInputRecovery.postOnly(submitted);
      let createdMessageId: string | null = null;
      let preparedManagedAttachments: PreparedManagedImageAttachments | null = null;
      try {
        preparedManagedAttachments = pendingAttachments.length
          ? await prepareManagedImageAttachmentBatch(activeChatId, pendingAttachments)
          : null;
        const managedAttachments = preparedManagedAttachments?.attachments ?? [];
        const created = await createMessage.mutateAsync({
          role: "user",
          content: message,
          characterId: null,
        });
        createdMessageId = created.id;
        if (managedAttachments.length) {
          await updateMessageExtra.mutateAsync({
            messageId: created.id,
            extra: { attachments: managedAttachments },
          });
          invalidateGalleryImagesForManagedAttachments(qc, activeChatId, managedAttachments);
        }
        requestChatScrollToBottom({ chatId: submittingChatId, behavior: "auto" });
      } catch (error) {
        if (preparedManagedAttachments?.createdGalleryIds.length) {
          try {
            await deletePreparedManagedImageAttachments(preparedManagedAttachments);
          } catch {
            submissionRecovery.markAuxiliaryDataRollbackFailed();
          }
          invalidateGalleryImagesForManagedAttachments(qc, activeChatId, preparedManagedAttachments.attachments);
        }
        if (createdMessageId) {
          try {
            await deleteMessage.mutateAsync(createdMessageId);
          } catch {
            submissionRecovery.markSubmittedMessageRollbackFailed();
          }
        }
        const recovery = submissionRecovery.failure(error);
        if (!recovery.report) return;
        toast.error(
          sendFailureMessage(error, {
            action: "post",
            restored: recovery.restore,
            savedDataMayRemain: submissionRecovery.savedDataMayRemain,
          }),
        );
      }
      return;
    }

    const submissionRecovery = submittedInputRecovery.generation(submitted);
    try {
      const generated = await generate({
        chatId: submittingChatId,
        connectionId: null,
        userMessage: message,
        ...(pendingAttachments.length ? { attachments: pendingAttachments } : {}),
        onUserMessageAccepted: () => {
          submissionRecovery.markUserMessageAccepted();
        },
      });
      if (generated === false) submissionRecovery.unsuccessful();
    } catch (error) {
      const recovery = submissionRecovery.failure(error);
      if (!recovery.report) return;
      console.error("Send failed:", error);
    } finally {
      if (pendingAttachments.length) invalidateGalleryImagesForChat(qc, submittingChatId);
    }
  }, [
    activeChatId,
    isStreaming,
    generate,
    applyToUserInput,
    buildContext,
    qc,
    clearInputDraft,
    attachments,
    isReadingAttachments,
    mode,
    groupResponseOrder,
    createMessage,
    deleteMessage,
    updateMessageExtra,
    syncInputState,
    replaceAttachments,
    completions,
    onPeekPrompt,
    quoteFormat,
    submittedInputRecovery,
  ]);

  const runQuickSlashCommand = useCallback(
    async (commandLine: string, fallbackError: string) => {
      if (!activeChatId) return;
      const submittingChatId = activeChatId;
      const match = matchSlashCommand(commandLine);
      const baseCtx = buildContext();
      if (!match || !baseCtx) return;
      const submitted: SubmittedInputSnapshot = {
        chatId: submittingChatId,
        text: textareaRef.current?.value ?? "",
        height: textareaRef.current?.style.height ?? "auto",
        attachments: attachmentsRef.current,
        completions,
      };
      const submissionRecovery = submittedInputRecovery.generation(submitted);
      const generationStatus: { succeeded?: boolean } = {};
      const ctx: SlashCommandContext = {
        ...baseCtx,
        generate: async (params) => {
          const callerAccepted = params.onUserMessageAccepted;
          const succeeded = await baseCtx.generate({
            ...params,
            onUserMessageAccepted: () => {
              submissionRecovery.markUserMessageAccepted();
              callerAccepted?.();
            },
          });
          if (succeeded !== undefined) generationStatus.succeeded = succeeded;
          return succeeded;
        },
      };
      if (draftTimerRef.current) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
      if (textareaRef.current) {
        textareaRef.current.value = "";
        textareaRef.current.style.height = "auto";
      }
      syncInputState("");
      setCompletions([]);
      replaceAttachments([], submittingChatId);
      clearInputDraft(submittingChatId);

      try {
        const result = await match.command.execute(match.args, ctx);
        if (result.feedback) {
          setFeedback(result.feedback);
        }
        if (generationStatus.succeeded === false) submissionRecovery.unsuccessful();
      } catch (error) {
        const recovery = submissionRecovery.failure(error);
        if (!recovery.report) return;
        if (isReportedGenerationFailure(error)) return;
        toast.error(commandFailureMessage(error, fallbackError));
      }
    },
    [
      activeChatId,
      buildContext,
      clearInputDraft,
      completions,
      submittedInputRecovery,
      replaceAttachments,
      syncInputState,
    ],
  );

  const handleImpersonateQuickButton = useCallback(async () => {
    if (!activeChatId || isStreaming) return;
    if (hasPendingAttachments) {
      toast.info("Clear or send attachments before using quick impersonate.");
      return;
    }
    const text = formatTextQuotes(textareaRef.current?.value?.trim() ?? "", quoteFormat);
    if (!text) return;
    await runQuickSlashCommand(`/impersonate ${text}`, "Impersonate failed");
  }, [activeChatId, isStreaming, hasPendingAttachments, quoteFormat, runQuickSlashCommand]);

  const handlePostOnlyButton = useCallback(async () => {
    if (!activeChatId || isStreaming) return;
    const submittingChatId = activeChatId;
    if (isReadingAttachments) {
      toast.info("Still reading attached files. Post will be ready in a moment.");
      return;
    }
    const raw = textareaRef.current?.value ?? "";
    const hasText = raw.trim().length > 0;
    const hasFiles = attachments.length > 0;
    if (!hasText && !hasFiles) return;

    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }

    const normalized = formatTextQuotes(raw.trim(), quoteFormat);
    const chat = useChatStore.getState().activeChat;
    const cachedCharacters = qc.getQueryData<Array<{ id: string; data: unknown }>>(characterKeys.list());
    const cachedPersonas = qc.getQueryData<Array<Record<string, unknown>>>(personaKeys.list);
    const resolveInputMacros = createInputMacroResolverForChat(chat, cachedCharacters, cachedPersonas, normalized);
    const chatMeta2 = parseChatMetadata(chat?.metadata);
    let message = applyToUserInput(normalized, {
      resolveMacros: resolveInputMacros,
      scopedMode: readScopedRegexMode(chatMeta2.scopedRegexMode),
    });

    if (chatMeta2.translateInput && message.trim()) {
      try {
        const { translateText } = await import("../../../../../shared/lib/translate-text");
        const translated = await translateText(message);
        if (translated.trim()) message = translated;
      } catch {
        toast.error(translationFallbackMessage("posted"));
      }
    }

    message = resolveInputMacros(message);
    const submitted: SubmittedInputSnapshot = {
      chatId: submittingChatId,
      text: raw,
      height: textareaRef.current?.style.height ?? "auto",
      attachments,
      completions,
    };
    const pendingAttachments = submitted.attachments.map((a) => ({
      type: a.type,
      data: a.data,
      filename: a.name,
      name: a.name,
    }));

    if (textareaRef.current) {
      textareaRef.current.value = "";
      textareaRef.current.style.height = "auto";
    }
    syncInputState("");
    setCompletions([]);
    replaceAttachments([]);
    clearInputDraft(submittingChatId);

    const submissionRecovery = submittedInputRecovery.postOnly(submitted);
    let createdMessageId: string | null = null;
    let preparedManagedAttachments: PreparedManagedImageAttachments | null = null;
    try {
      const created = await createMessage.mutateAsync({
        role: "user",
        content: message,
        characterId: null,
      });
      createdMessageId = created.id;
      preparedManagedAttachments = pendingAttachments.length
        ? await prepareManagedImageAttachmentBatch(submittingChatId, pendingAttachments)
        : null;
      const managedAttachments = preparedManagedAttachments?.attachments ?? [];
      if (managedAttachments.length) {
        await updateMessageExtra.mutateAsync({
          messageId: created.id,
          extra: { attachments: managedAttachments },
        });
        invalidateGalleryImagesForManagedAttachments(qc, submittingChatId, managedAttachments);
      }
    } catch (error) {
      if (preparedManagedAttachments?.createdGalleryIds.length) {
        try {
          await deletePreparedManagedImageAttachments(preparedManagedAttachments);
        } catch {
          submissionRecovery.markAuxiliaryDataRollbackFailed();
        }
        invalidateGalleryImagesForManagedAttachments(qc, submittingChatId, preparedManagedAttachments.attachments);
      }
      if (createdMessageId) {
        try {
          await deleteMessage.mutateAsync(createdMessageId);
        } catch {
          submissionRecovery.markSubmittedMessageRollbackFailed();
        }
      }
      const recovery = submissionRecovery.failure(error);
      if (!recovery.report) return;
      toast.error(
        sendFailureMessage(error, {
          action: "post",
          restored: recovery.restore,
          savedDataMayRemain: submissionRecovery.savedDataMayRemain,
        }),
      );
    }
  }, [
    activeChatId,
    isStreaming,
    isReadingAttachments,
    attachments,
    completions,
    applyToUserInput,
    qc,
    syncInputState,
    clearInputDraft,
    replaceAttachments,
    createMessage,
    deleteMessage,
    updateMessageExtra,
    quoteFormat,
    submittedInputRecovery,
  ]);

  const handleGuidedGenerationButton = useCallback(async () => {
    if (!activeChatId || isStreaming) return;
    if (requiresManualGuideTarget) {
      toast.info("Choose a character from the reply picker to guide a specific reply.");
      return;
    }
    if (hasPendingAttachments) {
      toast.info("Clear or send attachments before using guided generation.");
      return;
    }
    const text = formatTextQuotes(textareaRef.current?.value?.trim() ?? "", quoteFormat);
    if (!text) return;
    await runQuickSlashCommand(`/guided ${text}`, "Guided generation failed");
  }, [activeChatId, isStreaming, requiresManualGuideTarget, hasPendingAttachments, quoteFormat, runQuickSlashCommand]);

  const quickReplyActions = useMemo<QuickReplyAction[]>(() => {
    const actions: QuickReplyAction[] = [];
    const getPostOnlyDisabledReason = () => {
      if (!activeChatId) return "Select or create a chat first.";
      if (isStreaming) return "Wait for the current stream to finish.";
      if (isReadingAttachments) return "Still reading attached files.";
      if (!hasInput && attachments.length === 0) return "Type a draft first.";
      return undefined;
    };
    const getGuideDisabledReason = () => {
      if (!activeChatId) return "Select or create a chat first.";
      if (isStreaming) return "Wait for the current stream to finish.";
      if (requiresManualGuideTarget) return "Choose a character from the reply picker.";
      if (hasPendingAttachments) return "Clear or post attachments first.";
      if (!hasInput) return "Type a direction first.";
      return undefined;
    };
    const getImpersonateDisabledReason = () => {
      if (!activeChatId) return "Select or create a chat first.";
      if (isStreaming) return "Wait for the current stream to finish.";
      if (hasPendingAttachments) return "Clear or post attachments first.";
      if (!hasInput) return "Type a direction first.";
      return undefined;
    };
    if (showQuickReplyPostOnly) {
      actions.push({
        id: "post-only",
        label: "Post only",
        description: "Add your message without a reply",
        icon: <FileText size="0.875rem" />,
        disabled: !activeChatId || isStreaming || isReadingAttachments || (!hasInput && attachments.length === 0),
        disabledReason: getPostOnlyDisabledReason(),
        onSelect: handlePostOnlyButton,
      });
    }
    if (showQuickReplyGuide) {
      actions.push({
        id: "guide-reply",
        label: "Guide reply",
        description: "Send as /guided direction",
        icon: <WandSparkles size="0.875rem" />,
        disabled: !activeChatId || isStreaming || requiresManualGuideTarget || !hasInput || hasPendingAttachments,
        disabledReason: getGuideDisabledReason(),
        onSelect: handleGuidedGenerationButton,
      });
    }
    if (showQuickReplyImpersonate) {
      actions.push({
        id: "impersonate",
        label: "Impersonate",
        description: "Generate as your persona",
        icon: <UserCheck size="0.875rem" />,
        disabled: !activeChatId || isStreaming || !hasInput || hasPendingAttachments,
        disabledReason: getImpersonateDisabledReason(),
        onSelect: handleImpersonateQuickButton,
      });
    }
    const customActions = buildUserQuickReplyMenuEntries({
      actions: userQuickReplyActions,
      mode,
      activeChatId,
      draft: currentInput,
      quoteFormat,
      isStreaming,
      hasPendingAttachments,
      executeCommand: runQuickSlashCommand,
    });
    actions.push(
      ...customActions.map((action) => ({
        id: action.id,
        label: action.label,
        description: action.description,
        icon: <UserQuickReplyIcon iconId={action.iconId} size="0.875rem" />,
        disabled: action.disabled,
        disabledReason: action.disabledReason,
        onSelect: action.onSelect,
      })),
    );
    return actions;
  }, [
    activeChatId,
    isStreaming,
    isReadingAttachments,
    hasInput,
    attachments.length,
    hasPendingAttachments,
    requiresManualGuideTarget,
    showQuickReplyPostOnly,
    showQuickReplyGuide,
    showQuickReplyImpersonate,
    userQuickReplyActions,
    currentInput,
    mode,
    quoteFormat,
    runQuickSlashCommand,
    handlePostOnlyButton,
    handleGuidedGenerationButton,
    handleImpersonateQuickButton,
  ]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Autocomplete navigation
    if (completions.length > 0) {
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        const cmd = completions[selectedCompletion];
        if (cmd && textareaRef.current) {
          textareaRef.current.value = `/${cmd.name} `;
          handleInput();
        }
        setCompletions([]);
        setSelectedCompletion(0);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedCompletion((prev) => (prev > 0 ? prev - 1 : completions.length - 1));
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedCompletion((prev) => (prev < completions.length - 1 ? prev + 1 : 0));
        return;
      }
      if (e.key === "Escape") {
        setCompletions([]);
        setSelectedCompletion(0);
        return;
      }
    }

    if (isSendShortcut(e, enterToSend)) {
      e.preventDefault();
      handleSend();
      return;
    }
    if (
      mode === "roleplay" &&
      sendShortcut &&
      e.key === "Enter" &&
      !e.shiftKey &&
      !e.altKey &&
      !showEnterTip &&
      textareaRef.current &&
      textareaRef.current.value.trim() &&
      !textareaRef.current.value.includes("\n") &&
      !rpEnterTipSeen()
    ) {
      setShowEnterTip(true);
    }
  };

  const handleInput = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const fixed = applyTextareaQuoteFormat(el, quoteFormat);
    const nowHasInput = fixed.trim().length > 0;
    setHasInput((prev) => (prev === nowHasInput ? prev : nowHasInput));

    // Keep draft in sync so it survives remounts (debounced to avoid store churn)
    if (activeChatId) {
      if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
      const chatId = activeChatId;
      const text = fixed;
      setCurrentInput(text);
      draftTimerRef.current = setTimeout(() => {
        if (text.trim()) {
          setInputDraft(chatId, text);
        } else {
          clearInputDraft(chatId);
        }
      }, 300);
    }

    // Auto-resize textarea — batched via rAF to avoid layout thrashing on
    // every keystroke while still responding within the same visual frame.
    if (resizeRafRef.current) cancelAnimationFrame(resizeRafRef.current);
    resizeRafRef.current = requestAnimationFrame(() => {
      if (!el) return;
      el.style.height = "auto";
      el.style.height = el.scrollHeight + "px";
    });

    // Slash command autocomplete
    const trimmed = fixed.trim();
    if (trimmed.startsWith("/") && !trimmed.includes(" ")) {
      const matches = getSlashCompletions(trimmed);
      setCompletions(matches);
      setSelectedCompletion(0);
    } else {
      setCompletions((prev) => (prev.length === 0 ? prev : []));
    }
  }, [activeChatId, clearInputDraft, quoteFormat, setCurrentInput, setInputDraft]);

  useEffect(() => {
    const handleDiscoveryAction = (event: Event) => {
      const detail = (event as CustomEvent<DiscoveryAppEventDetail>).detail;
      if (detail?.type !== "open-chat-destination" || detail.destination !== "slash-commands") return;
      const textarea = textareaRef.current;
      if (!textarea) return;
      if (!textarea.value.trim()) {
        textarea.value = "/";
        handleInput();
      }
      textarea.focus();
    };

    window.addEventListener(DISCOVERY_APP_EVENT, handleDiscoveryAction);
    return () => window.removeEventListener(DISCOVERY_APP_EVENT, handleDiscoveryAction);
  }, [handleInput]);

  // Dismiss feedback on new input
  useEffect(() => {
    if (hasInput && feedback) setFeedback(null);
  }, [hasInput, feedback]);

  // Roleplay replies run long: the box gets its own full-width row with the buttons below it, and grows taller.
  const roomyInput = mode === "roleplay";

  const handleEmojiSelect = useCallback(
    (emoji: string) => {
      if (!textareaRef.current) return;
      const el = textareaRef.current;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const value = el.value;
      el.value = value.slice(0, start) + emoji + value.slice(end);
      el.selectionStart = el.selectionEnd = start + emoji.length;
      syncInputState(el.value);
      el.focus();
    },
    [syncInputState],
  );

  // Character picker: trigger a response from a specific character (manual mode)
  const handleCharacterResponse = useCallback(
    async (characterId: string) => {
      if (!activeChatId || isStreaming) return;
      if (manualCharacterResponseRef.current?.chatId === activeChatId) return;
      manualCharacterResponseRef.current = { chatId: activeChatId, characterId };
      setCharPickerOpen(false);
      setCharPickerPos(null);
      try {
        await generate(
          guideGenerations && hasInput
            ? {
                chatId: activeChatId,
                connectionId: null,
                forCharacterId: characterId,
                generationGuide: buildGuidedGenerationInstructionMessage(textareaRef.current?.value ?? ""),
                generationGuideSource: "guide",
              }
            : { chatId: activeChatId, connectionId: null, forCharacterId: characterId },
        );
      } catch (error) {
        if (isAbortError(error)) return;
        console.error("Character response failed:", error);
      } finally {
        if (
          manualCharacterResponseRef.current?.chatId === activeChatId &&
          manualCharacterResponseRef.current.characterId === characterId
        ) {
          manualCharacterResponseRef.current = null;
        }
      }
    },
    [activeChatId, isStreaming, generate, hasInput, guideGenerations],
  );

  // Close character picker on outside click
  useEffect(() => {
    if (!charPickerOpen) return;
    const handler = (e: MouseEvent) => {
      if (
        charPickerMenuRef.current &&
        !charPickerMenuRef.current.contains(e.target as Node) &&
        charPickerBtnRef.current &&
        !charPickerBtnRef.current.contains(e.target as Node)
      ) {
        setCharPickerOpen(false);
        setCharPickerPos(null);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [charPickerOpen]);

  // Position character picker above button
  const [charPickerPos, setCharPickerPos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    if (!charPickerOpen || !charPickerBtnRef.current) return;
    const rect = charPickerBtnRef.current.getBoundingClientRect();
    const inputBox = charPickerBtnRef.current.closest(".rounded-2xl") as HTMLElement | null;
    const anchorTop = inputBox ? inputBox.getBoundingClientRect().top : rect.top;
    requestAnimationFrame(() => {
      const menuEl = charPickerMenuRef.current;
      const menuHeight = menuEl?.offsetHeight || 300;
      const menuWidth = menuEl?.offsetWidth || 220;
      // Right-align the dropdown with the right edge of the button
      let left = rect.right - menuWidth;
      if (left < 8) left = 8;
      setCharPickerPos({ left, top: Math.max(8, anchorTop - menuHeight - 4) });
    });
  }, [charPickerOpen]);

  const showCharPicker = !!chatCharacters && chatCharacters.length > 1 && !!groupResponseOrder;
  const chatMetadata = useMemo(() => {
    if (!activeChat?.metadata) return {};
    if (typeof activeChat.metadata !== "string") return activeChat.metadata as Record<string, unknown>;
    try {
      return JSON.parse(activeChat.metadata) as Record<string, unknown>;
    } catch {
      return {};
    }
  }, [activeChat?.metadata]);
  const showDraftTranslateButton = chatMetadata.showInputTranslateButton === true;
  const draftTranslationAction = getDraftTranslationActionState({
    isTranslating: isTranslatingDraft,
    canStart: Boolean(activeChatId && hasInput && !isStreaming),
  });

  const handleTranslateDraft = useCallback(async () => {
    if (!activeChatId || isTranslatingDraft) return;
    const raw = getValue();
    if (!raw.trim()) return;

    const translated = await translateDraft(raw);
    if (!translated || !textareaRef.current) return;
    const formatted = formatTextQuotes(translated, quoteFormat);
    textareaRef.current.value = formatted;
    textareaRef.current.style.height = "auto";
    textareaRef.current.style.height = textareaRef.current.scrollHeight + "px";
    syncInputState(formatted);
    setInputDraft(activeChatId, formatted);
    textareaRef.current.focus();
  }, [activeChatId, isTranslatingDraft, quoteFormat, setInputDraft, syncInputState, translateDraft]);

  const getDraft = useCallback(() => textareaRef.current?.value ?? "", []);
  /** Replaces the unsent text the way the draft translator does: quotes formatted, box resized, draft saved. */
  const setDraft = useCallback(
    (text: string) => {
      const el = textareaRef.current;
      if (!el) return;
      const formatted = formatTextQuotes(text, quoteFormat);
      el.value = formatted;
      el.style.height = "auto";
      el.style.height = el.scrollHeight + "px";
      syncInputState(formatted);
      if (activeChatId) setInputDraft(activeChatId, formatted);
      el.focus();
    },
    [activeChatId, quoteFormat, setInputDraft, syncInputState],
  );

  const handleSpeechTranscript = useCallback(
    (transcript: string) => {
      const el = textareaRef.current;
      if (!el) return;
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? start;
      const before = el.value.slice(0, start);
      const after = el.value.slice(end);
      const prefix = before && !/\s$/.test(before) ? " " : "";
      const suffix = after && !/^\s/.test(after) ? " " : "";
      const nextValue = formatTextQuotes(`${before}${prefix}${transcript}${suffix}${after}`, quoteFormat);
      const nextCursor = before.length + prefix.length + transcript.length;

      el.value = nextValue;
      el.setSelectionRange(nextCursor, nextCursor);
      el.style.height = "auto";
      el.style.height = el.scrollHeight + "px";
      syncInputState(nextValue);
      if (activeChatId) setInputDraft(activeChatId, nextValue);
      el.focus();
    },
    [activeChatId, quoteFormat, setInputDraft, syncInputState],
  );

  /** Retry on the failure notice: redo the request that failed, or send the box again when that message never saved. */
  const handleRetryFailure = useCallback(
    (retryRequest: Readonly<Record<string, unknown>> | null) => {
      if (!activeChatId) return;
      if (!retryRequest) {
        void handleSend();
        return;
      }
      void generate({ ...retryRequest, chatId: activeChatId }).catch((error: unknown) => {
        // useGenerate already showed what went wrong; only report what it didn't.
        if (!isReportedGenerationFailure(error) && !isAbortError(error)) {
          toast.error(toUserMessage(error, { fallback: "Couldn't retry the reply. Try again." }));
        }
      });
    },
    [activeChatId, generate, handleSend],
  );

  // A guided regenerate that started used the box's text as its guide: clear it, unless it was edited since.
  useEffect(() => {
    const onGuideUsed = (event: Event) => {
      const detail = (event as CustomEvent<GenerationGuideUsedDetail>).detail;
      const el = textareaRef.current;
      if (!el || !activeChatId || detail?.chatId !== activeChatId || el.value.trim() !== detail.text) return;
      el.value = "";
      el.style.height = "auto";
      syncInputState("");
      clearInputDraft(activeChatId);
    };
    window.addEventListener(GENERATION_GUIDE_USED_EVENT, onGuideUsed);
    return () => window.removeEventListener(GENERATION_GUIDE_USED_EVENT, onGuideUsed);
  }, [activeChatId, clearInputDraft, syncInputState]);

  return (
    <div className="mari-chat-input chat-input-container px-3 pb-3">
      {renderAboveInput?.(getDraft)}
      {/* Slash command autocomplete popup */}
      {completions.length > 0 && (
        <div className="mb-2 max-h-[min(18rem,45dvh)] overflow-y-auto rounded-xl border border-foreground/10 bg-[var(--card)] shadow-xl backdrop-blur-xl [-webkit-overflow-scrolling:touch]">
          {completions.map((cmd, i) => (
            <button
              key={cmd.name}
              onMouseDown={(e) => {
                e.preventDefault();
                if (textareaRef.current) {
                  textareaRef.current.value = `/${cmd.name} `;
                  handleInput();
                  textareaRef.current.focus();
                }
                setCompletions([]);
              }}
              className={cn(
                "flex w-full min-w-0 items-start gap-2 px-3 py-2.5 text-left text-sm transition-colors",
                i === selectedCompletion
                  ? "bg-foreground/10 text-foreground"
                  : "text-foreground/70 hover:bg-foreground/5",
              )}
            >
              <span className="shrink-0 whitespace-nowrap font-mono font-semibold text-blue-400">/{cmd.name}</span>
              <span className="min-w-0 flex-1 text-xs leading-snug opacity-60 [overflow-wrap:anywhere]">
                {cmd.description}
              </span>
            </button>
          ))}
        </div>
      )}

      <GenerationFailureNotice chatId={activeChatId} onRetry={handleRetryFailure} />

      {showEnterTip && sendShortcut && (
        <div
          role="status"
          className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-foreground/10 bg-[var(--card)] px-3 py-2 text-xs text-[var(--muted-foreground)] shadow-sm"
        >
          <span className="min-w-0 flex-1">Enter adds a new line here. {sendShortcut} sends (or tap the arrow).</span>
          <button
            type="button"
            onClick={() => {
              useUIStore.getState().setEnterToSendRP(true);
              dismissEnterTip();
              textareaRef.current?.focus();
            }}
            className="rounded-lg bg-[var(--primary)] px-2.5 py-1 font-medium text-[var(--primary-foreground)] hover:opacity-90"
          >
            Send with Enter
          </button>
          <button
            type="button"
            onClick={dismissEnterTip}
            className="rounded-lg px-2.5 py-1 font-medium text-[var(--foreground)] hover:bg-[var(--accent)]"
          >
            Keep it
          </button>
        </div>
      )}

      {/* Feedback toast */}
      {feedback && <SlashCommandFeedback feedback={feedback} onDismiss={() => setFeedback(null)} className="mb-2" />}

      {/* Attachment previews */}
      {(attachments.length > 0 || isReadingAttachments) && (
        <div className="mb-2 flex flex-wrap gap-2">
          {attachments.map((att, i) => (
            <div
              key={i}
              className="group relative flex items-center gap-1.5 rounded-lg bg-foreground/10 px-2 py-1 text-xs text-foreground/70"
            >
              {att.type.startsWith("image/") ? (
                <img src={att.data} alt={att.name} className="h-8 w-8 rounded object-cover" />
              ) : (
                <FileText size="1rem" className="shrink-0 text-foreground/50" />
              )}
              <span className="max-w-[7.5rem] truncate">{att.name}</span>
              <button
                onClick={() => removeAttachment(i)}
                className="ml-0.5 rounded-full p-0.5 opacity-60 transition-opacity hover:opacity-100"
              >
                <X size="0.75rem" />
              </button>
            </div>
          ))}
          {isReadingAttachments && (
            <div className="flex items-center gap-1.5 rounded-lg bg-foreground/10 px-2 py-1 text-xs text-foreground/60">
              <Loader2 size="0.875rem" className="animate-spin" />
              Reading file...
            </div>
          )}
        </div>
      )}

      {/* Mari capability + thinking indicators */}

      {/* Main input container */}
      <div
        ref={inputBarRef}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          "mari-chat-input-box relative flex items-center gap-1.5 rounded-2xl border-2 px-2.5 py-2.5 transition-all duration-200 sm:gap-2 sm:px-4",
          "bg-[var(--card)]",
          roomyInput && "flex-wrap",
          isDragging
            ? "border-blue-400/50 bg-blue-500/10 shadow-lg shadow-blue-500/10"
            : hasInput || attachments.length
              ? "border-blue-400/30 shadow-md shadow-blue-500/5"
              : "border-foreground/25",
        )}
      >
        {/* Attachment button */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,.txt,.md,.markdown,.json,.jsonl,.csv,.log,.xml,.yaml,.yml"
          multiple
          className="hidden"
          onChange={handleFileUpload}
        />
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={!activeChatId}
          className={cn(
            CHAT_INPUT_ICON_BUTTON_CLASS,
            !activeChatId
              ? CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS
              : attachments.length
                ? CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS
                : CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
          )}
          title="Attach files"
          aria-label="Attach files"
        >
          <Paperclip size="1rem" />
        </button>

        {/* Quick Switchers — desktop: inline, mobile: chevron */}
        <QuickConnectionSwitcher className="hidden sm:flex" />
        <QuickPersonaSwitcher className="hidden sm:flex" />
        <div className="sm:hidden">
          <QuickSwitcherMobile />
        </div>

        {/* Text input */}
        <textarea
          ref={textareaRef}
          aria-label="Message"
          onChange={handleInput}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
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
          disabled={!activeChatId}
          rows={1}
          spellCheck
          autoCorrect="on"
          autoCapitalize="sentences"
          className={cn(
            "mari-chat-input-textarea min-w-0 flex-1 resize-none bg-transparent py-2 text-sm leading-normal text-foreground/90 placeholder:text-foreground/30 outline-none disabled:cursor-not-allowed disabled:opacity-40",
            roomyInput
              ? "order-first max-h-[min(24rem,45dvh)] min-h-[4.5rem] basis-full"
              : "max-h-[12.5rem] min-h-[2.5rem]",
          )}
        />

        {/* Emoji picker */}
        <div className="relative hidden sm:block">
          <button
            ref={emojiButtonRef}
            onClick={() => setEmojiOpen((v) => !v)}
            className={cn(
              CHAT_INPUT_ICON_BUTTON_CLASS,
              emojiOpen ? CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS : CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
            )}
            title="Emoji"
            aria-label="Emoji"
          >
            <Smile size="1.125rem" />
          </button>
          <EmojiPicker
            open={emojiOpen}
            onClose={() => setEmojiOpen(false)}
            onSelect={handleEmojiSelect}
            anchorRef={emojiButtonRef}
            containerRef={inputBarRef}
            returnFocusRef={textareaRef}
          />
        </div>

        {/* Character picker — shown in group chats for manual response triggering */}
        {showCharPicker && (
          <button
            type="button"
            ref={charPickerBtnRef}
            onClick={() => setCharPickerOpen((v) => !v)}
            className={cn(
              CHAT_INPUT_ICON_BUTTON_CLASS,
              guideGenerations && hasInput
                ? `${CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS} ring-1 ring-foreground/20`
                : charPickerOpen
                  ? CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS
                  : CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
            )}
            title={guideGenerations && hasInput ? "Trigger character response (guided)" : "Trigger character response"}
          >
            <Users size="1rem" />
          </button>
        )}

        {showDraftTranslateButton && (
          <button
            type="button"
            onClick={() =>
              draftTranslationAction.action === "cancel" ? cancelDraftTranslation() : void handleTranslateDraft()
            }
            disabled={draftTranslationAction.disabled}
            className={cn(
              CHAT_INPUT_ICON_BUTTON_CLASS,
              isTranslatingDraft || (hasInput && !isStreaming)
                ? CHAT_INPUT_ICON_BUTTON_IDLE_CLASS
                : CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS,
            )}
            title={isTranslatingDraft ? "Cancel draft translation" : "Translate draft"}
          >
            {isTranslatingDraft ? <StopCircle size="0.9375rem" /> : <Languages size="1rem" />}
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
          <QuickReplyMenu actions={quickReplyActions} disabled={quickReplyActions.every((action) => action.disabled)} />
        )}

        {renderInputAction?.(getDraft, setDraft)}

        {/* Send / Stop button */}

        <button
          type="button"
          aria-label={sendButtonLabel}
          title={
            sendButtonLabel === "Send message" && sendShortcut ? `Send message (${sendShortcut})` : sendButtonLabel
          }
          onClick={isStreaming ? () => useChatStore.getState().stopGeneration() : handleSend}
          disabled={
            (!isStreaming && isReadingAttachments) ||
            (!hasInput && !attachments.length && !isStreaming && !canRetry && !canContinue) ||
            !activeChatId
          }
          className={cn(
            "mari-chat-send-btn",
            CHAT_INPUT_ICON_BUTTON_CLASS,
            roomyInput && "ml-auto",
            isStreaming
              ? CHAT_INPUT_ICON_BUTTON_READY_CLASS
              : (hasInput || attachments.length || canRetry || canContinue) && activeChatId && !isReadingAttachments
                ? CHAT_INPUT_ICON_BUTTON_READY_CLASS
                : CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS,
          )}
        >
          {isStreaming ? (
            <StopCircle size="1rem" />
          ) : (
            <Send size="0.9375rem" className={cn(hasInput && "translate-x-[1px]")} />
          )}
        </button>
      </div>

      {/* Character picker dropdown (portal) */}
      {charPickerOpen &&
        showCharPicker &&
        createPortal(
          <div
            ref={charPickerMenuRef}
            className="fixed z-[9999] flex min-w-[220px] max-w-[280px] max-h-[320px] flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-2xl"
            style={
              charPickerPos ? { left: charPickerPos.left, top: charPickerPos.top } : { visibility: "hidden" as const }
            }
          >
            <div className="flex items-center justify-center border-b border-[var(--border)] px-3 py-2 text-[0.6875rem] font-semibold">
              Trigger Response
            </div>
            <div className="overflow-y-auto p-1">
              {chatCharacters!.map((char) => (
                <button
                  type="button"
                  key={char.id}
                  onClick={() => handleCharacterResponse(char.id)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left transition-all hover:bg-[var(--accent)]"
                >
                  {char.avatarUrl ? (
                    <span className="relative h-7 w-7 shrink-0 overflow-hidden rounded-full">
                      <AvatarImage src={char.avatarUrl} alt={char.name} crop={char.avatarCrop} />
                    </span>
                  ) : (
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--secondary)] text-[0.6875rem] font-semibold text-[var(--muted-foreground)]">
                      {(char.name || "?")[0].toUpperCase()}
                    </div>
                  )}
                  <span className="truncate text-xs">{char.name}</span>
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
});

const RP_ENTER_TIP_SEEN_KEY = "de-koi:rp-enter-tip-seen";

function rpEnterTipSeen(): boolean {
  try {
    return window.localStorage.getItem(RP_ENTER_TIP_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}
