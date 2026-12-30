import { useEffect, useMemo, useRef } from "react";
import type { Chat, Message } from "../../../../../engine/contracts/types/chat";
import { chatBackgroundMetadataToUrl, chatBackgroundUrlToMetadata } from "../../../../../shared/lib/backgrounds";
import { useTranslationStore } from "../../../../../shared/stores/translation.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { useUpdateChatMetadata } from "../../../../catalog/chats/index";
import { metadataTranslationProvider } from "../lib/chat-settings-metadata";

const BACKGROUND_PERSIST_DEBOUNCE_MS = 500;

interface UseChatMetadataSyncOptions {
  chat: Pick<Chat, "id"> | null | undefined;
  chatMeta: Record<string, unknown>;
  messages: readonly Pick<Message, "id" | "extra">[] | undefined;
  messagePageCount: number;
}

export function useChatMetadataSync({ chat, chatMeta, messages, messagePageCount }: UseChatMetadataSyncOptions) {
  const chatId = chat?.id ?? null;
  const updateMeta = useUpdateChatMetadata();
  const updateMetaRef = useRef(updateMeta);
  updateMetaRef.current = updateMeta;

  const storeChatBackground = useUIStore((state) => state.chatBackground);
  const metaBackgroundUrl = useMemo(() => chatBackgroundMetadataToUrl(chatMeta.background), [chatMeta.background]);

  const syncedChatIdRef = useRef<string | null>(null);
  const lastMetaBackgroundRef = useRef<string | null>(null);
  const pendingLocalBackgroundRef = useRef<{ chatId: string; url: string | null } | null>(null);
  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const translationProvider = metadataTranslationProvider(chatMeta.translationProvider);
  const translationTargetLang =
    typeof chatMeta.translationTargetLang === "string" && chatMeta.translationTargetLang.trim()
      ? chatMeta.translationTargetLang.trim()
      : "en";
  const translationConnectionId =
    typeof chatMeta.translationConnectionId === "string" && chatMeta.translationConnectionId
      ? chatMeta.translationConnectionId
      : undefined;
  const translationDeeplApiKey =
    typeof chatMeta.translationDeeplApiKey === "string" && chatMeta.translationDeeplApiKey
      ? chatMeta.translationDeeplApiKey
      : undefined;
  const translationDeeplxUrl =
    typeof chatMeta.translationDeeplxUrl === "string" && chatMeta.translationDeeplxUrl
      ? chatMeta.translationDeeplxUrl
      : undefined;

  useEffect(() => {
    useTranslationStore.getState().setConfig({
      provider: translationProvider,
      targetLanguage: translationTargetLang,
      connectionId: translationConnectionId,
      deeplApiKey: translationDeeplApiKey,
      deeplxUrl: translationDeeplxUrl,
    });
  }, [
    translationConnectionId,
    translationDeeplApiKey,
    translationDeeplxUrl,
    translationProvider,
    translationTargetLang,
  ]);

  useEffect(() => {
    useTranslationStore.getState().clearAll();
  }, [chatId]);

  useEffect(() => {
    if (!chatId || !messages || messages.length === 0) return;
    useTranslationStore.getState().seedFromMessages(
      messages.map((message) => ({
        id: message.id,
        extra: message.extra as string | Record<string, unknown> | null | undefined,
      })),
    );
  }, [chatId, messagePageCount, messages]);

  useEffect(() => {
    if (!chatId) {
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      pendingLocalBackgroundRef.current = null;
      syncedChatIdRef.current = null;
      lastMetaBackgroundRef.current = null;
      return;
    }

    if (syncedChatIdRef.current !== chatId) {
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      pendingLocalBackgroundRef.current = null;
      syncedChatIdRef.current = chatId;
      lastMetaBackgroundRef.current = metaBackgroundUrl;
      if (useUIStore.getState().chatBackground !== metaBackgroundUrl) {
        useUIStore.getState().setChatBackground(metaBackgroundUrl);
      }
      return;
    }

    const pendingLocal = pendingLocalBackgroundRef.current;
    if (pendingLocal && pendingLocal.chatId === chatId) {
      if (metaBackgroundUrl === pendingLocal.url) {
        pendingLocalBackgroundRef.current = null;
        lastMetaBackgroundRef.current = metaBackgroundUrl;
      }
      return;
    }

    if (metaBackgroundUrl !== lastMetaBackgroundRef.current) {
      lastMetaBackgroundRef.current = metaBackgroundUrl;
      if (useUIStore.getState().chatBackground !== metaBackgroundUrl) {
        useUIStore.getState().setChatBackground(metaBackgroundUrl);
      }
    }
  }, [chatId, metaBackgroundUrl]);

  useEffect(() => {
    if (!chatId || syncedChatIdRef.current !== chatId) return;

    if (storeChatBackground === metaBackgroundUrl) {
      if (
        pendingLocalBackgroundRef.current?.chatId === chatId &&
        pendingLocalBackgroundRef.current.url === storeChatBackground
      ) {
        pendingLocalBackgroundRef.current = null;
      }
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      return;
    }

    pendingLocalBackgroundRef.current = { chatId, url: storeChatBackground };

    if (persistTimerRef.current !== null) {
      clearTimeout(persistTimerRef.current);
    }

    persistTimerRef.current = setTimeout(() => {
      persistTimerRef.current = null;
      updateMetaRef.current.mutate({
        id: chatId,
        background: chatBackgroundUrlToMetadata(storeChatBackground),
      });
    }, BACKGROUND_PERSIST_DEBOUNCE_MS);

    return () => {
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
    };
  }, [chatId, metaBackgroundUrl, storeChatBackground]);

  useEffect(() => {
    return () => {
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
    };
  }, []);

  const chatBackground = syncedChatIdRef.current === chatId ? storeChatBackground : metaBackgroundUrl;

  return {
    chatBackground,
    updateMeta,
  };
}
