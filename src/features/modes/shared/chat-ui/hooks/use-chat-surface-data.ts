import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type {
  ConversationAvatarMode,
  ConversationAvatarOverride,
} from "../../../../../engine/contracts/types/character";
import type { Chat, ChatMode } from "../../../../../engine/contracts/types/chat";
import { boolish } from "../../../../../engine/generation/runtime-records";
import { isRecord } from "../../../../../engine/shared/value-readers";
import { ApiError } from "../../../../../shared/api/api-errors";
import { conversationSettingsApi, conversationSettingsKeys } from "../../../../../shared/api/conversation-settings-api";
import {
  getConnectedChatDisplayName,
  normalizeChatCharacterIds,
  parseChatMetadata,
} from "../../../../../shared/lib/chat-display";
import { normalizeAvatarCropValue } from "../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import {
  characterAvatarUrl,
  useChatSurfaceCharacterSummariesByIds,
  type ChatSurfaceCharacterSummary,
} from "../../../../catalog/characters/index";
import { useChat, useChatMessageCount, useChatMessages } from "../../../../catalog/chats/index";
import {
  personaAvatarUrl,
  useActivePersonaSummary,
  usePersonaSummary,
  type PersonaSummary,
} from "../../../../catalog/personas/index";
import { resolveConversationStatusDisplay } from "../status-display";
import type { CharacterMap, MessageWithSwipes, PersonaInfo } from "../types";

const DEFAULT_MESSAGE_PAGE_SIZE = 20;
const MESSAGE_COUNT_DELAY_MS = 350;

const VALID_PRESENCE_STATUSES = new Set(["online", "idle", "dnd", "offline"] as const);
const VALID_CONVERSATION_AVATAR_MODES = new Set<ConversationAvatarMode>([
  "default",
  "hide",
  "emoji",
  "sprite",
  "gallery",
]);

type PresenceStatus = "online" | "idle" | "dnd" | "offline";

type PersonaFallbackMode = "active-persona" | "none";

interface UseChatSurfaceDataOptions {
  activeChatId: string | null;
  messagePageSize: number;
  fallbackChatMode?: ChatMode;
  personaFallback?: PersonaFallbackMode;
}

type SurfaceCharacterRow = {
  id: string;
  data: Record<string, unknown>;
  comment?: string | null;
  avatarPath: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
};

function readOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function toPresenceStatus(value: unknown): PresenceStatus | undefined {
  if (typeof value !== "string") return undefined;
  return VALID_PRESENCE_STATUSES.has(value as PresenceStatus) ? (value as PresenceStatus) : undefined;
}

function parseConversationAvatarOverride(value: unknown): ConversationAvatarOverride | undefined {
  if (!isRecord(value)) return undefined;
  const mode = value.mode;
  if (typeof mode !== "string" || !VALID_CONVERSATION_AVATAR_MODES.has(mode as ConversationAvatarMode)) {
    return undefined;
  }
  const overrideValue = typeof value.value === "string" ? value.value : value.value === null ? null : undefined;
  return {
    mode: mode as ConversationAvatarMode,
    ...(overrideValue !== undefined ? { value: overrideValue } : {}),
  };
}

function parseSpeakerAliases(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const aliases = value
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return aliases.length > 0 ? aliases : undefined;
}

function collectIdValues(source: unknown, into: Set<string>): void {
  if (!Array.isArray(source)) return;
  for (const item of source) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed) into.add(trimmed);
      continue;
    }
    if (isRecord(item)) {
      const id = readOptionalString(item.characterId) ?? readOptionalString(item.id);
      if (id) into.add(id);
    }
  }
}

function extractGameCharacterIds(chatMeta: Record<string, unknown>): string[] {
  const ids = new Set<string>();
  const setupConfig = chatMeta.gameSetupConfig;
  if (isRecord(setupConfig)) {
    collectIdValues(setupConfig.partyCharacterIds, ids);
    collectIdValues(setupConfig.characterIds, ids);
    collectIdValues(setupConfig.characters, ids);
  }
  collectIdValues(chatMeta.gamePartyCharacterIds, ids);
  collectIdValues(chatMeta.gameCharacterCards, ids);
  return Array.from(ids);
}

function buildPersonaDescription(persona: PersonaSummary): string | undefined {
  const base = readOptionalString(persona.description);
  const record = persona as Record<string, unknown>;
  const rawAlts = record.altDescriptions;
  const activeAlts: string[] = [];
  if (Array.isArray(rawAlts)) {
    for (const item of rawAlts) {
      if (!isRecord(item)) continue;
      if (!boolish(item.active, false)) continue;
      const content = readOptionalString(item.content);
      if (content) activeAlts.push(content);
    }
  }
  const combined = [base, ...activeAlts].filter((part): part is string => Boolean(part)).join("\n");
  return combined || undefined;
}

function buildPersonaInfo(persona: PersonaSummary | null): PersonaInfo | undefined {
  if (!persona) return undefined;
  return {
    id: persona.id,
    name: readOptionalString(persona.name) ?? "User",
    description: buildPersonaDescription(persona),
    personality: readOptionalString(persona.personality),
    backstory: readOptionalString(persona.backstory),
    appearance: readOptionalString(persona.appearance),
    scenario: readOptionalString(persona.scenario),
    avatarUrl: personaAvatarUrl(persona) ?? undefined,
    avatarFilePath: persona.avatarFilePath ?? null,
    avatarFilename: persona.avatarFilename ?? null,
    avatarCrop: normalizeAvatarCropValue(persona.avatarCrop),
    nameColor: readOptionalString(persona.nameColor),
    dialogueColor: readOptionalString(persona.dialogueColor),
    boxColor: readOptionalString(persona.boxColor),
  };
}

function toSurfaceCharacterRow(char: ChatSurfaceCharacterSummary): SurfaceCharacterRow {
  return {
    id: char.id,
    data: isRecord(char.data) ? char.data : {},
    comment: char.comment ?? null,
    avatarPath: char.avatarPath ?? null,
    avatarFilePath: char.avatarFilePath ?? null,
    avatarFilename: char.avatarFilename ?? null,
  };
}

function isLegacyGenerationFailureNotice(message: MessageWithSwipes): boolean {
  return message.role === "system" && isRecord(message.extra) && message.extra.generationError === true;
}

export function useChatSurfaceData({
  activeChatId,
  messagePageSize,
  fallbackChatMode = "conversation",
  personaFallback = "active-persona",
}: UseChatSurfaceDataOptions) {
  const effectivePageSize =
    Number.isFinite(messagePageSize) && messagePageSize >= 1 ? Math.floor(messagePageSize) : DEFAULT_MESSAGE_PAGE_SIZE;

  const { data: chat, error: chatError } = useChat(activeChatId);
  const {
    data: msgData,
    isLoading,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    dataUpdatedAt,
  } = useChatMessages(activeChatId, effectivePageSize, !!activeChatId);

  const [countReadyChatId, setCountReadyChatId] = useState<string | null>(null);
  const firstPageLoaded = msgData !== undefined;

  useEffect(() => {
    if (!activeChatId || !chat || !firstPageLoaded) {
      setCountReadyChatId(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setCountReadyChatId(activeChatId);
    }, MESSAGE_COUNT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [activeChatId, chat, firstPageLoaded]);

  const { data: messageCountData } = useChatMessageCount(countReadyChatId === activeChatId ? activeChatId : null);

  // Clear deleted or missing chats from active selection when the server reports 404.
  useEffect(() => {
    if (activeChatId && chatError instanceof ApiError && chatError.status === 404) {
      useChatStore.getState().setActiveChatId(null);
    }
  }, [activeChatId, chatError]);

  // Keep the ambient activeChat store snapshot synchronized with the loaded chat record.
  useEffect(() => {
    if (chat && activeChatId && chat.id === activeChatId) {
      useChatStore.getState().setActiveChat(chat);
    }
  }, [activeChatId, chat]);

  const chatMeta = useMemo(() => parseChatMetadata(chat?.metadata), [chat?.metadata]);
  const chatMode: ChatMode = chat?.mode ?? fallbackChatMode;
  const chatCharIds = useMemo(() => normalizeChatCharacterIds(chat?.characterIds), [chat?.characterIds]);

  const { data: conversationSettings } = useQuery({
    queryKey: conversationSettingsKeys.settings,
    queryFn: conversationSettingsApi.settings.get,
    enabled: chatMode === "conversation",
  });
  const statusMessagesEnabledByDefault = conversationSettings?.statusMessagesEnabledByDefault === true;

  const connectedChatId = readOptionalString(chat?.connectedChatId) ?? null;
  const activeSceneChatId = readOptionalString(chatMeta.activeSceneChatId) ?? null;
  const { data: connectedChat } = useChat(connectedChatId);
  const { data: activeSceneChat } = useChat(
    activeSceneChatId && activeSceneChatId !== connectedChatId ? activeSceneChatId : null,
  );

  const chatList = useMemo(() => {
    const items: Chat[] = [];
    const seen = new Set<string>();
    for (const candidate of [connectedChat, activeSceneChat]) {
      if (!candidate || seen.has(candidate.id)) continue;
      seen.add(candidate.id);
      items.push(candidate);
    }
    return items;
  }, [activeSceneChat, connectedChat]);

  const connectedChatName = useMemo(() => {
    if (!connectedChat) return undefined;
    const display = getConnectedChatDisplayName(connectedChat);
    return display || undefined;
  }, [connectedChat]);

  const messages = useMemo<MessageWithSwipes[] | undefined>(() => {
    if (!msgData) return undefined;
    const ordered = [...msgData.pages].reverse().flat() as MessageWithSwipes[];
    return ordered.filter((message) => !isLegacyGenerationFailureNotice(message));
  }, [msgData]);

  const gameCharacterIds = useMemo(() => extractGameCharacterIds(chatMeta), [chatMeta]);

  const requestedCharacterIds = useMemo(() => {
    const ids = new Set<string>(chatCharIds);
    for (const id of gameCharacterIds) {
      ids.add(id);
    }
    if (messages) {
      for (const message of messages) {
        const charId = readOptionalString(message.characterId);
        if (charId) ids.add(charId);
      }
    }
    return Array.from(ids);
  }, [chatCharIds, gameCharacterIds, messages]);

  const { data: characterSummaries } = useChatSurfaceCharacterSummariesByIds(
    requestedCharacterIds,
    requestedCharacterIds.length > 0,
  );

  const chatPersonaId = readOptionalString(chat?.personaId) ?? null;
  const shouldLoadActivePersona = !chatPersonaId && personaFallback === "active-persona";
  const { data: chatPersona } = usePersonaSummary(chatPersonaId, !!chatPersonaId);
  const { data: activePersona } = useActivePersonaSummary(shouldLoadActivePersona);

  const personaInfo = useMemo(() => {
    const resolved = chatPersonaId ? (chatPersona ?? null) : shouldLoadActivePersona ? (activePersona ?? null) : null;
    return buildPersonaInfo(resolved);
  }, [activePersona, chatPersona, chatPersonaId, shouldLoadActivePersona]);

  const allCharacters = useMemo<SurfaceCharacterRow[]>(
    () => characterSummaries.map(toSurfaceCharacterRow),
    [characterSummaries],
  );

  const characterMap = useMemo<CharacterMap>(() => {
    const map: CharacterMap = new Map();
    for (const char of characterSummaries) {
      const data = isRecord(char.data) ? char.data : {};
      const extensions = isRecord(data.extensions) ? data.extensions : {};
      const statusDisplay = resolveConversationStatusDisplay(extensions, chatMeta, statusMessagesEnabledByDefault);

      map.set(char.id, {
        name: readOptionalString(data.name) ?? "Character",
        description: readOptionalString(data.description),
        personality: readOptionalString(data.personality),
        backstory: readOptionalString(extensions.backstory) ?? readOptionalString(data.backstory),
        appearance: readOptionalString(extensions.appearance) ?? readOptionalString(data.appearance),
        scenario: readOptionalString(data.scenario),
        example: readOptionalString(data.mes_example),
        systemPrompt: readOptionalString(data.system_prompt),
        postHistoryInstructions: readOptionalString(data.post_history_instructions),
        avatarUrl: characterAvatarUrl(char),
        avatarFilePath: char.avatarFilePath ?? null,
        avatarFilename: char.avatarFilename ?? null,
        nameColor: readOptionalString(extensions.nameColor),
        dialogueColor: readOptionalString(extensions.dialogueColor),
        speakerAliases: parseSpeakerAliases(extensions.speakerAliases),
        boxColor: readOptionalString(extensions.boxColor),
        avatarCrop: normalizeAvatarCropValue(extensions.avatarCrop),
        conversationStatus: toPresenceStatus(extensions.conversationStatus),
        conversationStatusMessage: statusDisplay.conversationStatusMessage,
        conversationActivity: statusDisplay.conversationActivity,
        conversationAvailabilityExplanation: readOptionalString(extensions.conversationAvailabilityExplanation),
        conversationAvatar: parseConversationAvatarOverride(extensions.conversationAvatar),
      });
    }
    return map;
  }, [characterSummaries, chatMeta, statusMessagesEnabledByDefault]);

  const characterNames = useMemo(
    () =>
      chatCharIds
        .map((id) => characterMap.get(id)?.name)
        .filter((name): name is string => typeof name === "string" && name.length > 0),
    [characterMap, chatCharIds],
  );

  const gameCharacters = useMemo(() => {
    const byId = new Map(allCharacters.map((character) => [character.id, character]));
    const sourceIds = gameCharacterIds.length > 0 ? gameCharacterIds : chatCharIds;
    return sourceIds.flatMap((id) => {
      const match = byId.get(id);
      return match ? [match] : [];
    });
  }, [allCharacters, chatCharIds, gameCharacterIds]);

  const pageCount = msgData?.pages.length ?? 0;
  const loadedMessageCount = messages?.length ?? 0;
  const totalMessageCount = Math.max(messageCountData?.count ?? 0, loadedMessageCount);
  const messageOffset = Math.max(0, totalMessageCount - loadedMessageCount);

  const messageIdByOrderIndex = useMemo(() => {
    const map = new Map<number, string>();
    if (!messages) return map;
    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index];
      if (message) {
        map.set(messageOffset + index, message.id);
      }
    }
    return map;
  }, [messageOffset, messages]);

  return {
    chat,
    chatMeta,
    chatMode,
    chatCharIds,
    messages,
    isLoading,
    hasNextPage: Boolean(hasNextPage),
    isFetchingNextPage,
    fetchNextPage,
    pageCount,
    dataUpdatedAt,
    totalMessageCount,
    loadedMessageCount,
    messageOffset,
    messageIdByOrderIndex,
    characterMap,
    characterNames,
    personaInfo,
    chatList,
    connectedChatName,
    gameCharacters,
    allCharacters,
  };
}
