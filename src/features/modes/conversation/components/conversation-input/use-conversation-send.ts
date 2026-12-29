import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { toast } from "sonner";
import type { Chat, Message } from "../../../../../engine/contracts/types/chat";
import { buildGuidedGenerationInstructionMessage } from "../../../../../engine/shared/text/generation-guide";
import {
  deletePreparedManagedImageAttachments,
  prepareManagedImageAttachmentBatch,
  type PreparedManagedImageAttachments,
} from "../../../../../shared/api/message-attachment-api";
import {
  createInputMacroResolverForChat,
  getChatCharacterIds,
  isPromptPreviewMacro,
} from "../../../../../shared/lib/chat-macros";
import { requestChatScrollToBottom } from "../../../../../shared/lib/chat-scroll-events";
import type { EphemeralAttachmentDraft } from "../../../../../shared/lib/ephemeral-attachment-drafts";
import { matchSlashCommand, type SlashCommandContext } from "../../../../../shared/lib/slash-commands";
import { characterKeys } from "../../../../catalog/characters/index";
import { chatKeys, useCreateMessage, useDeleteMessage, useUpdateMessageExtra } from "../../../../catalog/chats/index";
import {
  invalidateGalleryImagesForChat,
  invalidateGalleryImagesForManagedAttachments,
} from "../../../../catalog/gallery/index";
import { personaKeys } from "../../../../catalog/personas/index";
import { readScopedRegexMode, useApplyRegex } from "../../../../catalog/regex-scripts/regex-application";
import {
  isReportedGenerationFailure,
  markMessageSentDuringReply,
  useGenerate,
} from "../../../../runtime/generation/index";
import {
  commandFailureMessage,
  sendFailureMessage,
  translationFallbackMessage,
  type PeekPromptOptions,
} from "../../../shared/chat-ui/index";
import {
  extractMentionedCharacterNames,
  getLatestAssistantMessage,
  getLatestMessageRole,
  isAbortError,
  type ConversationInputCharacter,
} from "./conversation-input-helpers";

interface UseConversationSendOptions {
  activeChatId: string | null;
  activeChat: Chat | null | undefined;
  chatMetadata: Record<string, unknown>;
  characterNames: readonly string[];
  chatCharacters?: readonly ConversationInputCharacter[];
  groupResponseOrder?: string;
  isStreaming: boolean;
  guideGenerations: boolean;
  attachments: readonly EphemeralAttachmentDraft[];
  getDraftValue: () => string;
  clearTextarea: (chatId?: string | null) => void;
  setTextareaValue: (value: string, options?: { cursor?: number; focus?: boolean; saveImmediate?: boolean }) => void;
  clearAttachments: (chatId?: string) => void;
  restoreAttachments: (chatId: string, saved: readonly EphemeralAttachmentDraft[]) => void;
  clearAutocomplete: () => void;
  onPeekPrompt?: (options?: PeekPromptOptions) => void;
}

export function useConversationSend({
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
}: UseConversationSendOptions) {
  const qc = useQueryClient();
  const { generate, retryAgents } = useGenerate();
  const createMessage = useCreateMessage(activeChatId);
  const deleteMessage = useDeleteMessage(activeChatId);
  const updateMessageExtra = useUpdateMessageExtra(activeChatId);

  const chatCharacterIds = useMemo(() => {
    const fromChat = getChatCharacterIds(activeChat);
    if (fromChat.length > 0) return fromChat;
    return chatCharacters?.map((c) => c.id) ?? [];
  }, [activeChat, chatCharacters]);

  const applyRegex = useApplyRegex(chatCharacterIds);
  const [slashFeedback, setSlashFeedback] = useState<string | null>(null);
  const [lastMessageRole, setLastMessageRole] = useState<"user" | "assistant" | null>(() => {
    if (!activeChatId) return null;
    return getLatestMessageRole(qc.getQueryData<InfiniteData<Message[]>>(chatKeys.messages(activeChatId)));
  });

  useEffect(() => {
    setSlashFeedback(null);
  }, [activeChatId]);

  // Subscribe to cached messages for activeChatId to track lastMessageRole.
  useEffect(() => {
    if (!activeChatId) {
      setLastMessageRole(null);
      return;
    }

    const messagesKey = chatKeys.messages(activeChatId);
    const readRole = () => {
      const cached = qc.getQueryData<InfiniteData<Message[]>>(messagesKey);
      setLastMessageRole(getLatestMessageRole(cached));
    };

    readRole();
    const unsubscribe = qc.getQueryCache().subscribe((event) => {
      const key = event?.query?.queryKey;
      if (
        Array.isArray(key) &&
        key.length === messagesKey.length &&
        key.every((segment, index) => segment === messagesKey[index])
      ) {
        readRole();
      }
    });
    return unsubscribe;
  }, [activeChatId, qc]);

  const preprocessUserText = useCallback(
    async (raw: string, action: "sent" | "posted"): Promise<string> => {
      const cachedCharacters =
        qc.getQueryData<Array<{ id: string; data: unknown }>>(characterKeys.list()) ??
        qc.getQueryData<Array<{ id: string; data: unknown }>>(characterKeys.summaries());
      const cachedPersonas =
        qc.getQueryData<Array<Record<string, unknown>>>(personaKeys.list) ??
        qc.getQueryData<Array<Record<string, unknown>>>(personaKeys.summaries);
      const resolveMacros = createInputMacroResolverForChat(activeChat, cachedCharacters, cachedPersonas, raw);

      let processed = applyRegex.applyToUserInput(raw, {
        scopedMode: readScopedRegexMode(chatMetadata.scopedRegexMode),
        resolveMacros,
      });

      if (chatMetadata.translateInput && processed.trim()) {
        try {
          const { translateText } = await import("../../../../../shared/lib/translate-text");
          const translated = await translateText(processed);
          if (translated.trim()) processed = translated;
        } catch {
          toast.error(translationFallbackMessage(action));
        }
      }

      return resolveMacros(processed);
    },
    [activeChat, applyRegex, chatMetadata.scopedRegexMode, chatMetadata.translateInput, qc],
  );

  const saveUserMessageDirectly = useCallback(
    async (
      chatId: string,
      content: string,
      attachmentsSnapshot: readonly EphemeralAttachmentDraft[],
      rawSnapshot: string,
    ): Promise<boolean> => {
      let prepared: PreparedManagedImageAttachments | null = null;
      let createdMessage: Message | null = null;

      try {
        if (attachmentsSnapshot.length > 0) {
          prepared = await prepareManagedImageAttachmentBatch(chatId, [...attachmentsSnapshot]);
        }

        createdMessage = await createMessage.mutateAsync({
          role: "user",
          content,
        });

        if (prepared && prepared.attachments.length > 0) {
          await updateMessageExtra.mutateAsync({
            messageId: createdMessage.id,
            extra: { attachments: prepared.attachments },
          });
        }

        if (prepared && prepared.attachments.length > 0) {
          invalidateGalleryImagesForManagedAttachments(qc, chatId, prepared.attachments);
        }
        requestChatScrollToBottom({ chatId });
        return true;
      } catch (error) {
        let savedDataMayRemain = false;
        if (createdMessage?.id) {
          try {
            await deleteMessage.mutateAsync(createdMessage.id);
          } catch {
            savedDataMayRemain = true;
          }
        }
        if (prepared && prepared.createdGalleryIds.length > 0) {
          try {
            await deletePreparedManagedImageAttachments(prepared);
          } catch {
            savedDataMayRemain = true;
          }
        }

        setTextareaValue(rawSnapshot, { focus: true });
        restoreAttachments(chatId, attachmentsSnapshot);
        toast.error(sendFailureMessage(error, { action: "post", restored: true, savedDataMayRemain }));
        return false;
      }
    },
    [createMessage, deleteMessage, qc, restoreAttachments, setTextareaValue, updateMessageExtra],
  );

  const buildSlashContext = useCallback(
    (chatId: string): SlashCommandContext => ({
      chatId,
      mode: "conversation",
      generate: (params) => generate({ ...params }),
      createMessage: (data) => {
        createMessage.mutate(data);
      },
      invalidate: () => {
        void qc.invalidateQueries({ queryKey: chatKeys.messages(chatId) });
        void qc.invalidateQueries({ queryKey: chatKeys.detail(chatId) });
        void qc.invalidateQueries({ queryKey: chatKeys.list() });
        void qc.invalidateQueries({ queryKey: characterKeys.all });
        void qc.invalidateQueries({ queryKey: personaKeys.list });
        invalidateGalleryImagesForChat(qc, chatId);
      },
      characterNames: [...characterNames],
      latestAssistantMessage: getLatestAssistantMessage(
        qc.getQueryData<InfiniteData<Message[]>>(chatKeys.messages(chatId)),
      ),
      illustrate: ({ forMessageId, guidance }) =>
        retryAgents(chatId, ["illustrator"], {
          forMessageId,
          illustratorManualRequest: true,
          ...(guidance ? { illustratorGuidance: guidance } : {}),
        }),
      characters: chatCharacters?.map((c) => ({ id: c.id, name: c.name })),
    }),
    [characterNames, chatCharacters, createMessage, generate, qc, retryAgents],
  );

  const executeSlashCommand = useCallback(
    async (
      commandLine: string,
      options?: {
        fallbackError?: string;
        restoreRaw?: string;
        restoreAttachments?: readonly EphemeralAttachmentDraft[];
      },
    ): Promise<boolean> => {
      if (!activeChatId) return false;
      const matched = matchSlashCommand(commandLine);
      if (!matched) return false;

      const chatId = activeChatId;
      try {
        const result = await matched.command.execute(matched.args, buildSlashContext(chatId));
        if (result.feedback) {
          setSlashFeedback(result.feedback);
        }
        return result.handled;
      } catch (error) {
        if (!isAbortError(error)) {
          if (options?.restoreRaw) {
            setTextareaValue(options.restoreRaw, { focus: true });
          }
          if (options?.restoreAttachments && options.restoreAttachments.length > 0) {
            restoreAttachments(chatId, options.restoreAttachments);
          }
          if (!isReportedGenerationFailure(error)) {
            toast.error(commandFailureMessage(error, options?.fallbackError));
          }
        }
        return true;
      }
    },
    [activeChatId, buildSlashContext, restoreAttachments, setTextareaValue],
  );

  const handleSend = useCallback(
    async (options?: { keepGoing?: boolean }) => {
      if (!activeChatId) return;
      const chatId = activeChatId;
      const raw = getDraftValue();
      const trimmed = raw.trim();
      const attachmentsSnapshot = [...attachments];

      clearAutocomplete();

      // 1. Empty input: retry trailing user message, or keep-going on trailing assistant message.
      if (!trimmed && attachmentsSnapshot.length === 0) {
        if (lastMessageRole === "user" || (options?.keepGoing && lastMessageRole === "assistant")) {
          try {
            await generate({ chatId, connectionId: null });
          } catch (error) {
            if (!isReportedGenerationFailure(error) && !isAbortError(error)) {
              toast.error(sendFailureMessage(error, { action: "send", restored: false, savedDataMayRemain: false }));
            }
          }
        }
        return;
      }

      // 2. Prompt preview macro.
      if (isPromptPreviewMacro(raw)) {
        clearTextarea(chatId);
        clearAttachments(chatId);
        onPeekPrompt?.({
          userMessage: raw,
          ...(attachmentsSnapshot.length > 0 ? { attachments: attachmentsSnapshot } : {}),
        });
        return;
      }

      // 3. Send while streaming (e.g. delayed reply or sending another message mid-reply).
      if (isStreaming) {
        clearTextarea(chatId);
        clearAttachments(chatId);
        const processed = await preprocessUserText(raw, "sent");
        const saved = await saveUserMessageDirectly(chatId, processed, attachmentsSnapshot, raw);
        if (saved && groupResponseOrder !== "manual") {
          markMessageSentDuringReply(chatId);
        }
        return;
      }

      // 4. Slash command.
      if (matchSlashCommand(trimmed)) {
        clearTextarea(chatId);
        clearAttachments(chatId);
        await executeSlashCommand(trimmed, {
          restoreRaw: raw,
          restoreAttachments: attachmentsSnapshot,
        });
        return;
      }

      // 5. Normal send.
      clearTextarea(chatId);
      clearAttachments(chatId);

      const processed = await preprocessUserText(raw, "sent");
      const mentioned = extractMentionedCharacterNames(raw, characterNames);

      if (groupResponseOrder === "manual" && mentioned.length === 0) {
        await saveUserMessageDirectly(chatId, processed, attachmentsSnapshot, raw);
        return;
      }

      let userMessageAccepted = false;
      try {
        const generated = await generate({
          chatId,
          connectionId: null,
          userMessage: processed,
          ...(attachmentsSnapshot.length > 0 ? { attachments: attachmentsSnapshot } : {}),
          ...(mentioned.length > 0 ? { mentionedCharacterNames: mentioned } : {}),
          onUserMessageAccepted: () => {
            userMessageAccepted = true;
          },
        });
        if (generated === false && !userMessageAccepted) {
          setTextareaValue(raw, { focus: true });
          restoreAttachments(chatId, attachmentsSnapshot);
        }
      } catch (error) {
        if (!userMessageAccepted) {
          setTextareaValue(raw, { focus: true });
          restoreAttachments(chatId, attachmentsSnapshot);
        }
        if (!isReportedGenerationFailure(error) && !isAbortError(error)) {
          toast.error(
            sendFailureMessage(error, {
              action: "send",
              restored: !userMessageAccepted,
              savedDataMayRemain: userMessageAccepted,
            }),
          );
        }
      }
    },
    [
      activeChatId,
      attachments,
      characterNames,
      clearAttachments,
      clearAutocomplete,
      clearTextarea,
      executeSlashCommand,
      generate,
      getDraftValue,
      groupResponseOrder,
      isStreaming,
      lastMessageRole,
      onPeekPrompt,
      preprocessUserText,
      restoreAttachments,
      saveUserMessageDirectly,
      setTextareaValue,
    ],
  );

  const handlePostOnly = useCallback(async () => {
    if (!activeChatId) return;
    const chatId = activeChatId;
    const raw = getDraftValue();
    const trimmed = raw.trim();
    const attachmentsSnapshot = [...attachments];
    if (!trimmed && attachmentsSnapshot.length === 0) return;

    clearAutocomplete();
    clearTextarea(chatId);
    clearAttachments(chatId);

    const processed = await preprocessUserText(raw, "posted");
    await saveUserMessageDirectly(chatId, processed, attachmentsSnapshot, raw);
  }, [
    activeChatId,
    attachments,
    clearAttachments,
    clearAutocomplete,
    clearTextarea,
    getDraftValue,
    preprocessUserText,
    saveUserMessageDirectly,
  ]);

  const handleGuideReply = useCallback(async () => {
    if (!activeChatId) return;
    const chatId = activeChatId;
    const raw = getDraftValue();
    const trimmed = raw.trim();
    if (!trimmed) return;

    clearAutocomplete();
    clearTextarea(chatId);

    try {
      await generate({
        chatId,
        connectionId: null,
        generationGuide: buildGuidedGenerationInstructionMessage(trimmed),
        generationGuideSource: "guide",
      });
    } catch (error) {
      setTextareaValue(raw, { focus: true });
      if (!isReportedGenerationFailure(error) && !isAbortError(error)) {
        toast.error(commandFailureMessage(error, "Guided reply failed"));
      }
    }
  }, [activeChatId, clearAutocomplete, clearTextarea, generate, getDraftValue, setTextareaValue]);

  const handleImpersonate = useCallback(async () => {
    if (!activeChatId) return;
    const chatId = activeChatId;
    const raw = getDraftValue();
    const trimmed = raw.trim();
    const commandLine = trimmed ? `/impersonate ${trimmed}` : "/impersonate";

    clearAutocomplete();
    if (trimmed) clearTextarea(chatId);

    await executeSlashCommand(commandLine, {
      fallbackError: "Impersonate failed",
      restoreRaw: trimmed ? raw : undefined,
    });
  }, [activeChatId, clearAutocomplete, clearTextarea, executeSlashCommand, getDraftValue]);

  const handleTriggerCharacter = useCallback(
    async (characterId: string) => {
      if (!activeChatId) return;
      const chatId = activeChatId;
      const raw = getDraftValue();
      const trimmed = raw.trim();
      const useGuided = guideGenerations && trimmed.length > 0;

      if (useGuided) {
        clearAutocomplete();
        clearTextarea(chatId);
      }

      try {
        await generate({
          chatId,
          connectionId: null,
          forCharacterId: characterId,
          ...(useGuided
            ? {
                generationGuide: buildGuidedGenerationInstructionMessage(trimmed),
                generationGuideSource: "guide" as const,
              }
            : {}),
        });
      } catch (error) {
        if (useGuided) {
          setTextareaValue(raw, { focus: true });
        }
        if (!isReportedGenerationFailure(error) && !isAbortError(error)) {
          toast.error(sendFailureMessage(error, { action: "send", restored: useGuided, savedDataMayRemain: false }));
        }
      }
    },
    [activeChatId, clearAutocomplete, clearTextarea, generate, getDraftValue, guideGenerations, setTextareaValue],
  );

  const handleRetryFailure = useCallback(
    (retryRequest: Readonly<Record<string, unknown>> | null) => {
      if (!activeChatId) return;
      if (!retryRequest) {
        void handleSend();
        return;
      }
      const chatId = activeChatId;
      void generate({ ...retryRequest, chatId }).catch((error) => {
        if (!isReportedGenerationFailure(error) && !isAbortError(error)) {
          toast.error(sendFailureMessage(error, { action: "send", restored: false, savedDataMayRemain: false }));
        }
      });
    },
    [activeChatId, generate, handleSend],
  );

  const runUserQuickReplyCommand = useCallback(
    async (commandLine: string, fallbackError: string) => {
      if (!activeChatId) return;
      clearAutocomplete();
      clearTextarea(activeChatId);
      await executeSlashCommand(commandLine, { fallbackError });
    },
    [activeChatId, clearAutocomplete, clearTextarea, executeSlashCommand],
  );

  return {
    lastMessageRole,
    slashFeedback,
    dismissSlashFeedback: () => setSlashFeedback(null),
    handleSend,
    handlePostOnly,
    handleGuideReply,
    handleImpersonate,
    handleTriggerCharacter,
    handleRetryFailure,
    runUserQuickReplyCommand,
  };
}
