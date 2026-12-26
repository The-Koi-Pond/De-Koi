import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { toast } from "sonner";
import type { Chat, Message } from "../../../../../../engine/contracts/types/chat";
import { buildGuidedGenerationInstructionMessage } from "../../../../../../engine/shared/text/generation-guide";
import {
  deletePreparedManagedImageAttachments,
  prepareManagedImageAttachmentBatch,
  type PreparedManagedImageAttachments,
} from "../../../../../../shared/api/message-attachment-api";
import {
  createInputMacroResolverForChat,
  getChatCharacterIds,
  isPromptPreviewMacro,
} from "../../../../../../shared/lib/chat-macros";
import { requestChatScrollToBottom } from "../../../../../../shared/lib/chat-scroll-events";
import { formatTextQuotes } from "../../../../../../shared/lib/dialogue-quotes";
import {
  ephemeralAttachmentDrafts,
  type EphemeralAttachmentDraft,
} from "../../../../../../shared/lib/ephemeral-attachment-drafts";
import {
  matchSlashCommand,
  type SlashCommand,
  type SlashCommandContext,
} from "../../../../../../shared/lib/slash-commands";
import { useChatStore } from "../../../../../../shared/stores/chat.store";
import type { QuoteFormat } from "../../../../../../shared/stores/ui.store";
import { characterKeys } from "../../../../../catalog/characters/index";
import {
  chatKeys,
  useCreateMessage,
  useDeleteMessage,
  useUpdateMessageExtra,
} from "../../../../../catalog/chats/index";
import {
  invalidateGalleryImagesForChat,
  invalidateGalleryImagesForManagedAttachments,
} from "../../../../../catalog/gallery/index";
import { personaKeys } from "../../../../../catalog/personas/index";
import { readScopedRegexMode, useApplyRegex } from "../../../../../catalog/regex-scripts/regex-application";
import { isReportedGenerationFailure, useGenerate } from "../../../../../runtime/generation/index";
import { commandFailureMessage, sendFailureMessage, translationFallbackMessage } from "../../lib/chat-input-errors";
import { MISSING_MODEL_RECOVERY_MESSAGE } from "../../lib/missing-model-recovery";
import type { PeekPromptOptions } from "../../types";
import { createSubmittedInputRecoveryHarness } from "../submitted-input-recovery";
import {
  getLatestAssistantMessage,
  getLatestMessageRole,
  matchesQueryKey,
  type ChatInputCharacter,
  type ChatInputMode,
  type SubmittedChatSnapshot,
} from "./chat-input-helpers";

interface UseChatInputSendOptions {
  mode: ChatInputMode;
  activeChatId: string | null;
  activeChat: Chat | null | undefined;
  chatMetadata: Record<string, unknown>;
  characterNames: readonly string[];
  chatCharacters?: readonly ChatInputCharacter[];
  groupResponseOrder?: string;
  isStreaming: boolean;
  isReadingAttachments: boolean;
  guideGenerations: boolean;
  quoteFormat: QuoteFormat;
  getDraft: () => string;
  getTextareaHeight: () => string;
  getAttachments: () => EphemeralAttachmentDraft[];
  getCompletions: () => SlashCommand[];
  clearDraft: (chatId?: string | null) => void;
  restoreVisibleDraft: (text: string, height?: string) => void;
  replaceAttachments: (chatId: string, next: readonly EphemeralAttachmentDraft[]) => void;
  clearAttachments: (chatId?: string | null) => void;
  setSlashCompletions: (next: SlashCommand[]) => void;
  setInputDraft: (chatId: string, text: string) => void;
  clearInputDraft: (chatId: string) => void;
  onExpressionChange?: (
    characterId: string,
    expression: string,
    options?: { immediate?: boolean },
  ) => void | Promise<void>;
  onPeekPrompt?: (options?: PeekPromptOptions) => void;
}

export function useChatInputSend({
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
}: UseChatInputSendOptions) {
  const qc = useQueryClient();
  const { generate, retryAgents } = useGenerate();
  const createMessage = useCreateMessage(activeChatId);
  const deleteMessage = useDeleteMessage(activeChatId);
  const updateMessageExtra = useUpdateMessageExtra(activeChatId);

  const manualTriggerChatsRef = useRef<Set<string>>(new Set());

  const chatCharacterIds = useMemo(() => {
    const fromChat = getChatCharacterIds(activeChat);
    if (fromChat.length > 0) return fromChat;
    return chatCharacters?.map((c) => c.id) ?? [];
  }, [activeChat, chatCharacters]);

  const { applyToUserInput } = useApplyRegex(chatCharacterIds);
  const [slashFeedback, setSlashFeedback] = useState<string | null>(null);
  const [messageSummary, setMessageSummary] = useState<{
    lastMessageRole: "user" | "assistant" | null;
    latestAssistantMessage: { id: string; content: string } | null;
  }>(() => {
    if (!activeChatId) return { lastMessageRole: null, latestAssistantMessage: null };
    const cached = qc.getQueryData<InfiniteData<Message[]>>(chatKeys.messages(activeChatId));
    return {
      lastMessageRole: getLatestMessageRole(cached),
      latestAssistantMessage: getLatestAssistantMessage(cached),
    };
  });

  useEffect(() => {
    setSlashFeedback(null);
  }, [activeChatId]);

  useEffect(() => {
    if (!activeChatId) {
      setMessageSummary({ lastMessageRole: null, latestAssistantMessage: null });
      return;
    }

    const messagesKey = chatKeys.messages(activeChatId);
    const readSummary = () => {
      const cached = qc.getQueryData<InfiniteData<Message[]>>(messagesKey);
      const nextRole = getLatestMessageRole(cached);
      const nextAssistant = getLatestAssistantMessage(cached);
      setMessageSummary((prev) => {
        if (
          prev.lastMessageRole === nextRole &&
          prev.latestAssistantMessage?.id === nextAssistant?.id &&
          prev.latestAssistantMessage?.content === nextAssistant?.content
        ) {
          return prev;
        }
        return { lastMessageRole: nextRole, latestAssistantMessage: nextAssistant };
      });
    };

    readSummary();
    return qc.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && matchesQueryKey(event.query?.queryKey, messagesKey)) {
        readSummary();
      }
    });
  }, [activeChatId, qc]);

  const submittedInputRecovery = useMemo(
    () =>
      createSubmittedInputRecoveryHarness<SubmittedChatSnapshot>({
        readCurrent: (chatId) => {
          const visible = useChatStore.getState().activeChatId === chatId;
          if (visible) {
            return {
              visible: true,
              draft: { text: getDraft(), attachments: getAttachments() },
            };
          }
          return {
            visible: false,
            draft: {
              text: useChatStore.getState().inputDrafts.get(chatId) ?? "",
              attachments: ephemeralAttachmentDrafts.read(mode, chatId),
            },
          };
        },
        restoreVisible: (chatId, restored, submitted, current) => {
          restoreVisibleDraft(restored.text, current.text ? undefined : submitted.height);
          replaceAttachments(chatId, restored.attachments);
          if (!current.text && submitted.completions.length > 0) {
            setSlashCompletions(submitted.completions);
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
    [
      clearInputDraft,
      getAttachments,
      getDraft,
      mode,
      replaceAttachments,
      restoreVisibleDraft,
      setInputDraft,
      setSlashCompletions,
    ],
  );

  const captureSnapshot = useCallback(
    (chatId: string, overrideText?: string): SubmittedChatSnapshot => ({
      chatId,
      text: overrideText ?? getDraft(),
      height: getTextareaHeight(),
      attachments: getAttachments(),
      completions: getCompletions(),
    }),
    [getAttachments, getCompletions, getDraft, getTextareaHeight],
  );

  const preprocessUserText = useCallback(
    async (raw: string, action: "sent" | "posted"): Promise<string> => {
      const cachedCharacters =
        qc.getQueryData<Array<{ id: string; data: unknown }>>(characterKeys.list()) ??
        qc.getQueryData<Array<{ id: string; data: unknown }>>(characterKeys.summaries());
      const cachedPersonas =
        qc.getQueryData<Array<Record<string, unknown>>>(personaKeys.list) ??
        qc.getQueryData<Array<Record<string, unknown>>>(personaKeys.summaries);
      const resolveInputMacros = createInputMacroResolverForChat(activeChat, cachedCharacters, cachedPersonas, raw);

      let processed = applyToUserInput(raw, {
        scopedMode: readScopedRegexMode(chatMetadata.scopedRegexMode),
        resolveMacros: resolveInputMacros,
      });

      if (chatMetadata.translateInput && processed.trim()) {
        try {
          const { translateText } = await import("../../../../../../shared/lib/translate-text");
          const translated = await translateText(processed);
          if (translated.trim()) processed = translated;
        } catch {
          toast.error(translationFallbackMessage(action));
        }
      }

      return resolveInputMacros(processed);
    },
    [activeChat, applyToUserInput, chatMetadata.scopedRegexMode, chatMetadata.translateInput, qc],
  );

  const postUserMessageOnly = useCallback(
    async (submitted: SubmittedChatSnapshot, normalizedText: string, action: "send" | "post"): Promise<boolean> => {
      const submissionRecovery = submittedInputRecovery.postOnly(submitted);
      let prepared: PreparedManagedImageAttachments | null = null;
      let createdMessage: Message | null = null;

      try {
        const message = await preprocessUserText(normalizedText, action === "post" ? "posted" : "sent");
        if (submitted.attachments.length > 0) {
          prepared = await prepareManagedImageAttachmentBatch(submitted.chatId, [...submitted.attachments]);
        }

        createdMessage = await createMessage.mutateAsync({
          role: "user",
          content: message,
          characterId: null,
        });

        if (prepared && prepared.attachments.length > 0) {
          await updateMessageExtra.mutateAsync({
            messageId: createdMessage.id,
            extra: { attachments: prepared.attachments },
          });
          invalidateGalleryImagesForManagedAttachments(qc, submitted.chatId, prepared.attachments);
        }

        requestChatScrollToBottom({ chatId: submitted.chatId, behavior: "auto" });
        return true;
      } catch (error) {
        if (createdMessage?.id) {
          try {
            await deleteMessage.mutateAsync(createdMessage.id);
          } catch {
            submissionRecovery.markSubmittedMessageRollbackFailed();
          }
        }
        if (prepared && prepared.createdGalleryIds.length > 0) {
          try {
            await deletePreparedManagedImageAttachments(prepared);
          } catch {
            submissionRecovery.markAuxiliaryDataRollbackFailed();
          }
        }

        const recovery = submissionRecovery.failure(error);
        if (recovery.report) {
          toast.error(
            sendFailureMessage(error, {
              action,
              restored: recovery.restore,
              savedDataMayRemain: submissionRecovery.savedDataMayRemain,
            }),
          );
        }
        return false;
      }
    },
    [createMessage, deleteMessage, preprocessUserText, qc, submittedInputRecovery, updateMessageExtra],
  );

  const executeSlashCommand = useCallback(
    async (commandLine: string, submitted: SubmittedChatSnapshot, fallbackError: string): Promise<boolean> => {
      const matched = matchSlashCommand(commandLine);
      if (!matched) return false;

      const recovery = submittedInputRecovery.generation(submitted);
      const ctx: SlashCommandContext = {
        chatId: submitted.chatId,
        mode,
        generate: async (params) => {
          const result = await generate({
            ...params,
            onUserMessageAccepted: () => {
              params.onUserMessageAccepted?.();
              recovery.markUserMessageAccepted();
            },
          });
          if (result === false) {
            recovery.unsuccessful();
          }
          return result;
        },
        createMessage: (data) => {
          createMessage.mutate(data);
        },
        invalidate: () => {
          void qc.invalidateQueries({ queryKey: chatKeys.messages(submitted.chatId) });
          void qc.invalidateQueries({ queryKey: chatKeys.detail(submitted.chatId) });
          void qc.invalidateQueries({ queryKey: chatKeys.list() });
          void qc.invalidateQueries({ queryKey: characterKeys.all });
          void qc.invalidateQueries({ queryKey: personaKeys.list });
          invalidateGalleryImagesForChat(qc, submitted.chatId);
        },
        characterNames: [...characterNames],
        latestAssistantMessage: messageSummary.latestAssistantMessage,
        illustrate: ({ forMessageId, guidance }) =>
          retryAgents(submitted.chatId, ["illustrator"], {
            forMessageId,
            illustratorManualRequest: true,
            ...(guidance ? { illustratorGuidance: guidance } : {}),
          }),
        characters: chatCharacters?.map((c) => ({ id: c.id, name: c.name })),
        setSpriteExpression: onExpressionChange
          ? (characterId, expression) => onExpressionChange(characterId, expression, { immediate: true })
          : undefined,
      };

      try {
        const result = await matched.command.execute(matched.args, ctx);
        if (result.feedback) {
          setSlashFeedback(result.feedback);
        }
        return true;
      } catch (error) {
        const outcome = recovery.failure(error);
        if (outcome.report && !isReportedGenerationFailure(error)) {
          toast.error(commandFailureMessage(error, fallbackError));
        }
        return false;
      }
    },
    [
      characterNames,
      chatCharacters,
      createMessage,
      generate,
      messageSummary.latestAssistantMessage,
      mode,
      onExpressionChange,
      qc,
      retryAgents,
      submittedInputRecovery,
    ],
  );

  const handleSend = useCallback(async () => {
    if (!activeChatId || isStreaming) return;
    if (isReadingAttachments) {
      toast.info("Still reading attached files. Send will be ready in a moment.");
      return;
    }

    const raw = getDraft();
    const pendingAttachments = getAttachments();

    if (!raw.trim() && pendingAttachments.length === 0) {
      if (groupResponseOrder === "manual") return;
      if (
        messageSummary.lastMessageRole === "user" ||
        (mode === "roleplay" && messageSummary.lastMessageRole === "assistant")
      ) {
        await generate({ chatId: activeChatId, connectionId: null });
      }
      return;
    }

    const normalized = formatTextQuotes(raw.trim(), quoteFormat);

    if (isPromptPreviewMacro(normalized)) {
      clearDraft(activeChatId);
      clearAttachments(activeChatId);
      setSlashCompletions([]);
      onPeekPrompt?.({ userMessage: raw.trim(), attachments: pendingAttachments });
      return;
    }

    if (matchSlashCommand(normalized)) {
      const submitted = captureSnapshot(activeChatId, raw);
      clearDraft(activeChatId);
      clearAttachments(activeChatId);
      setSlashCompletions([]);
      await executeSlashCommand(normalized, submitted, "That command didn't work");
      return;
    }

    if (activeChat && !activeChat.connectionId) {
      toast.error(MISSING_MODEL_RECOVERY_MESSAGE);
      return;
    }

    const submitted = captureSnapshot(activeChatId, raw);
    clearDraft(activeChatId);
    clearAttachments(activeChatId);
    setSlashCompletions([]);

    if (groupResponseOrder === "manual") {
      await postUserMessageOnly(submitted, normalized, "post");
      return;
    }

    const recovery = submittedInputRecovery.generation(submitted);
    try {
      const message = await preprocessUserText(normalized, "sent");
      const uploadAttachments = pendingAttachments.map((a) => ({
        type: a.type,
        data: a.data,
        filename: a.name,
        name: a.name,
      }));
      const started = await generate({
        chatId: activeChatId,
        connectionId: null,
        userMessage: message,
        ...(uploadAttachments.length > 0 ? { attachments: uploadAttachments } : {}),
        onUserMessageAccepted: () => recovery.markUserMessageAccepted(),
      });
      if (started === false) {
        recovery.unsuccessful();
      }
    } catch (error) {
      const outcome = recovery.failure(error);
      if (outcome.report && !isReportedGenerationFailure(error)) {
        toast.error(
          sendFailureMessage(error, {
            action: "send",
            restored: outcome.restore,
            savedDataMayRemain: false,
          }),
        );
      }
    } finally {
      if (pendingAttachments.length > 0) {
        invalidateGalleryImagesForChat(qc, activeChatId);
      }
    }
  }, [
    activeChat,
    activeChatId,
    captureSnapshot,
    clearAttachments,
    clearDraft,
    executeSlashCommand,
    generate,
    getAttachments,
    getDraft,
    groupResponseOrder,
    isReadingAttachments,
    isStreaming,
    messageSummary.lastMessageRole,
    mode,
    onPeekPrompt,
    postUserMessageOnly,
    preprocessUserText,
    qc,
    quoteFormat,
    setSlashCompletions,
    submittedInputRecovery,
  ]);

  const handlePostOnly = useCallback(async () => {
    if (!activeChatId || isStreaming) return;
    if (isReadingAttachments) {
      toast.info("Still reading attached files. Send will be ready in a moment.");
      return;
    }

    const raw = getDraft();
    const pendingAttachments = getAttachments();
    if (!raw.trim() && pendingAttachments.length === 0) return;

    const normalized = formatTextQuotes(raw.trim(), quoteFormat);
    const submitted = captureSnapshot(activeChatId, raw);
    clearDraft(activeChatId);
    clearAttachments(activeChatId);
    setSlashCompletions([]);

    await postUserMessageOnly(submitted, normalized, "post");
  }, [
    activeChatId,
    captureSnapshot,
    clearAttachments,
    clearDraft,
    getAttachments,
    getDraft,
    isReadingAttachments,
    isStreaming,
    postUserMessageOnly,
    quoteFormat,
    setSlashCompletions,
  ]);

  const handleQuickReplyCommand = useCallback(
    async (commandLine: string, fallbackError: string) => {
      if (!activeChatId || isStreaming) return;
      const submitted = captureSnapshot(activeChatId);
      clearDraft(activeChatId);
      clearAttachments(activeChatId);
      setSlashCompletions([]);
      await executeSlashCommand(commandLine, submitted, fallbackError);
    },
    [
      activeChatId,
      captureSnapshot,
      clearAttachments,
      clearDraft,
      executeSlashCommand,
      isStreaming,
      setSlashCompletions,
    ],
  );

  const handleManualCharacterTrigger = useCallback(
    async (characterId: string) => {
      if (!activeChatId || isStreaming) return;
      if (manualTriggerChatsRef.current.has(activeChatId)) return;
      if (activeChat && !activeChat.connectionId) {
        toast.error(MISSING_MODEL_RECOVERY_MESSAGE);
        return;
      }

      manualTriggerChatsRef.current.add(activeChatId);
      const raw = getDraft();
      const trimmedGuide = guideGenerations ? formatTextQuotes(raw.trim(), quoteFormat) : "";

      try {
        if (trimmedGuide) {
          const submitted = captureSnapshot(activeChatId, raw);
          clearDraft(activeChatId);
          setSlashCompletions([]);
          const recovery = submittedInputRecovery.generation(submitted);
          try {
            const started = await generate({
              chatId: activeChatId,
              connectionId: null,
              forCharacterId: characterId,
              generationGuide: buildGuidedGenerationInstructionMessage(trimmedGuide),
              generationGuideSource: "guide",
              onUserMessageAccepted: () => recovery.markUserMessageAccepted(),
            });
            if (started === false) {
              recovery.unsuccessful();
            }
          } catch (error) {
            const outcome = recovery.failure(error);
            if (outcome.report && !isReportedGenerationFailure(error)) {
              toast.error(
                sendFailureMessage(error, {
                  action: "send",
                  restored: outcome.restore,
                  savedDataMayRemain: false,
                }),
              );
            }
          }
          return;
        }

        await generate({
          chatId: activeChatId,
          connectionId: null,
          forCharacterId: characterId,
        });
      } finally {
        manualTriggerChatsRef.current.delete(activeChatId);
      }
    },
    [
      activeChat,
      activeChatId,
      captureSnapshot,
      clearDraft,
      generate,
      getDraft,
      guideGenerations,
      isStreaming,
      quoteFormat,
      setSlashCompletions,
      submittedInputRecovery,
    ],
  );

  const handleRetryFromFailureNotice = useCallback(
    (retryRequest: Readonly<Record<string, unknown>> | null) => {
      if (!activeChatId || isStreaming) return;
      if (retryRequest) {
        void generate({ ...retryRequest, chatId: activeChatId });
        return;
      }
      void handleSend();
    },
    [activeChatId, generate, handleSend, isStreaming],
  );

  return {
    lastMessageRole: messageSummary.lastMessageRole,
    slashFeedback,
    setSlashFeedback,
    handleSend,
    handlePostOnly,
    handleQuickReplyCommand,
    handleManualCharacterTrigger,
    handleRetryFromFailureNotice,
  };
}
