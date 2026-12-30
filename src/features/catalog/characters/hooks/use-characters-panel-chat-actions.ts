import { useCallback, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { storageApi } from "../../../../shared/api/storage-api";
import { parseCharacterDisplayData } from "../../../../shared/lib/character-display";
import { normalizeChatCharacterIds } from "../../../../shared/lib/chat-display";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { chatKeys, useChat, useCreateMessage, useUpdateChat } from "../../chats/index";
import type { CharacterFirstMessageConfirmation } from "../components/CharacterFirstMessageDialog";
import { useStartChatFromCharacter } from "./use-start-chat-from-character";

function readCardFirstMessage(raw: unknown): {
  charName: string;
  message: string;
  alternateGreetings: string[];
} | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as { data?: unknown; comment?: string | null };
  const data =
    record.data && typeof record.data === "object" && !Array.isArray(record.data)
      ? (record.data as Record<string, unknown>)
      : {};
  const firstMes = typeof data.first_mes === "string" ? data.first_mes : "";
  if (!firstMes.trim()) return null;

  const alternateGreetings = Array.isArray(data.alternate_greetings)
    ? data.alternate_greetings.filter(
        (greeting): greeting is string => typeof greeting === "string" && greeting.trim().length > 0,
      )
    : [];
  const display = parseCharacterDisplayData({ data, comment: record.comment });
  return {
    charName: display.name || "Character",
    message: firstMes,
    alternateGreetings,
  };
}

export function useCharactersPanelChatActions() {
  const qc = useQueryClient();
  const activeChatId = useChatStore((state) => state.activeChatId);
  const activeChatFromStore = useChatStore((state) => state.activeChat);
  const { data: activeChatQueryData } = useChat(activeChatId);
  const activeChat = activeChatFromStore?.id === activeChatId ? activeChatFromStore : (activeChatQueryData ?? null);
  const hasActiveChat = Boolean(activeChatId && activeChat?.id === activeChatId);
  const chatCharacterIds = useMemo(
    () => normalizeChatCharacterIds(activeChat?.characterIds),
    [activeChat?.characterIds],
  );

  const updateChat = useUpdateChat();
  const createMessage = useCreateMessage(activeChatId);
  const { startChatFromCharacter, isStartingChat } = useStartChatFromCharacter();

  const [firstMesConfirm, setFirstMesConfirm] = useState<CharacterFirstMessageConfirmation | null>(null);
  const [pendingStartCharacterId, setPendingStartCharacterId] = useState<string | null>(null);

  const activeChatIdRef = useRef(activeChatId);
  activeChatIdRef.current = activeChatId;
  const activeChatModeRef = useRef(activeChat?.mode);
  activeChatModeRef.current = activeChat?.mode;
  const chatCharacterIdsRef = useRef(chatCharacterIds);
  chatCharacterIdsRef.current = chatCharacterIds;

  const closeFirstMessageConfirm = useCallback(() => {
    setFirstMesConfirm(null);
  }, []);

  const offerFirstMessageForCharacter = useCallback(async (chatId: string, charId: string) => {
    try {
      const fullCharacter = await storageApi.get<unknown>("characters", charId);
      if (activeChatIdRef.current !== chatId) return;
      if (activeChatModeRef.current === "conversation") return;
      const latestStoreChat = useChatStore.getState().activeChat;
      const currentIds =
        latestStoreChat?.id === chatId
          ? normalizeChatCharacterIds(latestStoreChat.characterIds)
          : chatCharacterIdsRef.current;
      if (!currentIds.includes(charId)) return;

      const cardGreeting = readCardFirstMessage(fullCharacter);
      if (!cardGreeting) return;

      setFirstMesConfirm({
        chatId,
        charId,
        charName: cardGreeting.charName,
        message: cardGreeting.message,
        alternateGreetings: cardGreeting.alternateGreetings,
      });
    } catch {
      // Failing to load an optional first-message prompt should not interrupt adding the character.
    }
  }, []);

  const toggleCharacter = useCallback(
    (charId: string) => {
      if (!hasActiveChat || !activeChat) return;
      const isInChat = chatCharacterIds.includes(charId);
      if (isInChat) {
        if (chatCharacterIds.length <= 1) {
          toast.info("A chat must have at least one character.");
          return;
        }
        updateChat.mutate({
          id: activeChat.id,
          characterIds: chatCharacterIds.filter((id) => id !== charId),
        });
        return;
      }

      const chatId = activeChat.id;
      const isConversation = activeChat.mode === "conversation";
      updateChat.mutate(
        { id: chatId, characterIds: [...chatCharacterIds, charId] },
        {
          onSuccess: () => {
            if (!isConversation) {
              void offerFirstMessageForCharacter(chatId, charId);
            }
          },
        },
      );
    },
    [activeChat, chatCharacterIds, hasActiveChat, offerFirstMessageForCharacter, updateChat],
  );

  const addGroupToChat = useCallback(
    (memberIds: string[]) => {
      if (!hasActiveChat || !activeChat) return;
      const newIds = memberIds.filter((id) => !chatCharacterIds.includes(id));
      if (newIds.length === 0) return;

      const chatId = activeChat.id;
      const isConversation = activeChat.mode === "conversation";
      updateChat.mutate(
        { id: chatId, characterIds: [...chatCharacterIds, ...newIds] },
        {
          onSuccess: () => {
            if (!isConversation && newIds.length === 1) {
              void offerFirstMessageForCharacter(chatId, newIds[0]!);
            }
          },
        },
      );
    },
    [activeChat, chatCharacterIds, hasActiveChat, offerFirstMessageForCharacter, updateChat],
  );

  const handleStartRoleplay = useCallback(
    async (charId: string, charName: string, firstMes?: string, altGreetings?: string[]) => {
      if (pendingStartCharacterId) return;
      setPendingStartCharacterId(charId);
      try {
        startChatFromCharacter({
          characterId: charId,
          characterName: charName,
          mode: "roleplay",
          firstMessage: firstMes,
          alternateGreetings: altGreetings,
        });
      } finally {
        setPendingStartCharacterId(null);
      }
    },
    [pendingStartCharacterId, startChatFromCharacter],
  );

  const handleStartConversation = useCallback(
    (charId: string, charName: string) => {
      startChatFromCharacter({
        characterId: charId,
        characterName: charName,
        mode: "conversation",
      });
    },
    [startChatFromCharacter],
  );

  const handleStartFanfic = useCallback(
    (charId: string, charName: string) => {
      startChatFromCharacter({
        characterId: charId,
        characterName: charName,
        mode: "fanfic",
      });
    },
    [startChatFromCharacter],
  );

  const handleStartTrance = useCallback(
    (charId: string, charName: string) => {
      startChatFromCharacter({
        characterId: charId,
        characterName: charName,
        mode: "trance",
      });
    },
    [startChatFromCharacter],
  );

  const handleStartNewChat = useCallback(
    (charId: string, charName: string) => {
      handleStartConversation(charId, charName);
    },
    [handleStartConversation],
  );

  const handleAddFirstMessage = useCallback(
    async (confirmation: CharacterFirstMessageConfirmation) => {
      setFirstMesConfirm(null);

      const storeState = useChatStore.getState();
      if (storeState.activeChatId !== confirmation.chatId) return;
      if (
        storeState.activeChat?.id === confirmation.chatId &&
        !normalizeChatCharacterIds(storeState.activeChat.characterIds).includes(confirmation.charId)
      ) {
        return;
      }

      try {
        const created = await createMessage.mutateAsync({
          role: "assistant",
          content: confirmation.message,
          characterId: confirmation.charId,
        });
        const messageId = (created as { id?: string } | null | undefined)?.id;
        if (messageId) {
          for (const alternate of confirmation.alternateGreetings) {
            if (!alternate.trim()) continue;
            await storageApi.addChatMessageSwipe(confirmation.chatId, messageId, alternate, { activate: false });
          }
        }
        void qc.invalidateQueries({ queryKey: chatKeys.messages(confirmation.chatId) });
      } catch (error) {
        toast.error(toUserMessage(error, { fallback: "Couldn't add the character's first message. Try again." }));
      }
    },
    [createMessage, qc],
  );

  return {
    addGroupToChat,
    chatCharacterIds,
    closeFirstMessageConfirm,
    firstMesConfirm,
    handleAddFirstMessage,
    handleStartConversation,
    handleStartFanfic,
    handleStartNewChat,
    handleStartRoleplay,
    handleStartTrance,
    hasActiveChat,
    isStartingChat,
    pendingStartCharacterId,
    toggleCharacter,
  };
}
