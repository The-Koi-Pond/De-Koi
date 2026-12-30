import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { storageApi } from "../api/storage-api";
import { translationApi, type TranslateTextResponse } from "../api/translation-api";
import { toUserMessage } from "../lib/error-message";
import { createTranslationRequest, type TranslationRequest } from "../lib/translation-request";
import { useTranslationStore } from "../stores/translation.store";

const activeMessageTranslations = new Map<string, TranslationRequest<TranslateTextResponse>>();

function parseExtraObject(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  if (typeof value === "object" && !Array.isArray(value)) {
    return { ...(value as Record<string, unknown>) };
  }
  return {};
}

async function persistMessageTranslation(messageId: string, translation: string | null): Promise<void> {
  try {
    const existing = await storageApi.get<Record<string, unknown>>("messages", messageId);
    const extra = parseExtraObject(existing?.extra);
    if (translation === null) {
      const { translation: _removed, ...rest } = extra;
      await storageApi.update("messages", messageId, { extra: rest });
    } else {
      await storageApi.update("messages", messageId, { extra: { ...extra, translation } });
    }
  } catch {
    // Persistence failure should not break the in-memory translation state.
  }
}

export function useTranslate() {
  const translations = useTranslationStore((state) => state.translations);
  const translating = useTranslationStore((state) => state.translating);
  const ownedMessageIdsRef = useRef<Set<string>>(new Set());

  const cancelTranslation = useCallback((messageId: string, chatId?: string) => {
    const active = activeMessageTranslations.get(messageId);
    if (active) {
      active.cancel();
      activeMessageTranslations.delete(messageId);
    }
    ownedMessageIdsRef.current.delete(messageId);

    const store = useTranslationStore.getState();
    store.setTranslating(messageId, false);
    store.removeTranslation(messageId);

    if (chatId) {
      void persistMessageTranslation(messageId, null);
    }
  }, []);

  useEffect(() => {
    const ownedIds = ownedMessageIdsRef.current;
    return () => {
      for (const messageId of Array.from(ownedIds)) {
        const active = activeMessageTranslations.get(messageId);
        if (active) {
          active.cancel();
          activeMessageTranslations.delete(messageId);
        }
        useTranslationStore.getState().setTranslating(messageId, false);
      }
      ownedIds.clear();
    };
  }, []);

  const translate = useCallback(async (messageId: string, content: string, chatId?: string): Promise<void> => {
    const store = useTranslationStore.getState();

    if (store.translations[messageId]) {
      store.removeTranslation(messageId);
      if (chatId) {
        await persistMessageTranslation(messageId, null);
      }
      return;
    }

    const previous = activeMessageTranslations.get(messageId);
    if (previous) {
      previous.cancel();
      activeMessageTranslations.delete(messageId);
    }

    const { config } = store;
    const request = createTranslationRequest((signal) =>
      translationApi.translateText(
        {
          text: content,
          provider: config.provider,
          targetLanguage: config.targetLanguage,
          connectionId: config.connectionId,
          deeplApiKey: config.deeplApiKey,
          deeplxUrl: config.deeplxUrl,
        },
        { signal },
      ),
    );

    activeMessageTranslations.set(messageId, request);
    ownedMessageIdsRef.current.add(messageId);
    store.setTranslating(messageId, true);

    try {
      const result = await request.run();
      if (
        result.status === "cancelled" ||
        request.signal.aborted ||
        activeMessageTranslations.get(messageId) !== request
      ) {
        return;
      }

      const translatedText = result.value.translatedText;
      useTranslationStore.getState().setTranslation(messageId, translatedText);

      if (chatId) {
        await persistMessageTranslation(messageId, translatedText);
        if (request.signal.aborted || activeMessageTranslations.get(messageId) !== request) {
          useTranslationStore.getState().removeTranslation(messageId);
          await persistMessageTranslation(messageId, null);
        }
      }
    } catch (error) {
      if (!request.signal.aborted && activeMessageTranslations.get(messageId) === request) {
        toast.error(toUserMessage(error, "translateMessage"));
      }
    } finally {
      if (activeMessageTranslations.get(messageId) === request) {
        activeMessageTranslations.delete(messageId);
        ownedMessageIdsRef.current.delete(messageId);
        useTranslationStore.getState().setTranslating(messageId, false);
      }
    }
  }, []);

  return {
    translations,
    translating,
    translateMessage: translate,
    translate,
    cancelTranslation,
  };
}
