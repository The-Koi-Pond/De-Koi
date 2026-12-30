import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { normalizeStringArray } from "../../../../shared/lib/tracker-metadata";
import { useUpdateChatMetadata } from "../../../catalog/chats/index";
import { TRACKER_FEATURED_CHARACTER_META_KEY } from "../components/tracker-data-sidebar.constants";

export interface UseFeaturedCharacterCardsOptions {
  activeChatId: string | null;
  chatMeta: Record<string, unknown>;
}

export function useFeaturedCharacterCards({ activeChatId, chatMeta }: UseFeaturedCharacterCardsOptions) {
  const updateChatMetadata = useUpdateChatMetadata();
  const serverKeys = useMemo(() => normalizeStringArray(chatMeta[TRACKER_FEATURED_CHARACTER_META_KEY]), [chatMeta]);
  const serverSignature = useMemo(() => serverKeys.join("\0"), [serverKeys]);

  const [featuredCharacterCards, setFeaturedCharacterCards] = useState<Set<string>>(() => new Set(serverKeys));
  const featuredRef = useRef<Set<string>>(featuredCharacterCards);
  featuredRef.current = featuredCharacterCards;

  const lastChatIdRef = useRef<string | null>(activeChatId);
  const pendingPersistRef = useRef<{ chatId: string; signature: string } | null>(null);
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (lastChatIdRef.current !== activeChatId) {
      lastChatIdRef.current = activeChatId;
      pendingPersistRef.current = null;
      const next = new Set(serverKeys);
      featuredRef.current = next;
      setFeaturedCharacterCards(next);
      return;
    }

    const pending = pendingPersistRef.current;
    if (pending) {
      if (pending.chatId === activeChatId && pending.signature === serverSignature) {
        pendingPersistRef.current = null;
      }
      return;
    }

    const next = new Set(serverKeys);
    featuredRef.current = next;
    setFeaturedCharacterCards(next);
  }, [activeChatId, serverKeys, serverSignature]);

  const persistFeaturedCards = useCallback(
    (chatId: string, values: string[]) => {
      const signature = values.join("\0");
      pendingPersistRef.current = { chatId, signature };

      persistQueueRef.current = persistQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          try {
            await updateChatMetadata.mutateAsync({
              id: chatId,
              [TRACKER_FEATURED_CHARACTER_META_KEY]: values,
            });
          } catch (error) {
            if (pendingPersistRef.current?.chatId === chatId && pendingPersistRef.current.signature === signature) {
              pendingPersistRef.current = null;
            }
            toast.error(toUserMessage(error, "featuredCardsSave"));
          }
        });
    },
    [updateChatMetadata],
  );

  const toggleFeaturedCharacterCard = useCallback(
    (key: string) => {
      if (!key) return;
      const next = new Set(featuredRef.current);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      featuredRef.current = next;
      setFeaturedCharacterCards(next);
      if (activeChatId) {
        persistFeaturedCards(activeChatId, Array.from(next));
      }
    },
    [activeChatId, persistFeaturedCards],
  );

  const removeFeaturedCharacterCard = useCallback(
    (key: string) => {
      if (!key || !featuredRef.current.has(key)) return;
      const next = new Set(featuredRef.current);
      next.delete(key);
      featuredRef.current = next;
      setFeaturedCharacterCards(next);
      if (activeChatId) {
        persistFeaturedCards(activeChatId, Array.from(next));
      }
    },
    [activeChatId, persistFeaturedCards],
  );

  return {
    featuredCharacterCards,
    removeFeaturedCharacterCard,
    toggleFeaturedCharacterCard,
  };
}
