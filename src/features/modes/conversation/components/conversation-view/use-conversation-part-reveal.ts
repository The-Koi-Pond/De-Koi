import { useEffect, useMemo, useRef, useState } from "react";
import { sentMediaFromExtra } from "../../../../../engine/modes/chat/core/sent-media";
import { showLocalChatNotification } from "../../../../../shared/lib/local-notifications";
import { playNotificationPing } from "../../../../../shared/lib/notification-sound";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import type { CharacterMap } from "../../../shared/chat-ui/types";
import {
  clearConversationRevealGeneration,
  collectFreshAssistantPartRevealStarts,
  findFreshAssistantNotificationMessage,
  isCurrentConversationRevealGeneration,
  resolveConversationVisiblePartCount,
  startConversationRevealGeneration,
  type ConversationRevealGenerationMap,
} from "../../lib/conversation-part-reveal";
import type { PreparedConversationItem } from "./types";

const PART_REVEAL_INTERVAL_MS = 1500;

/**
 * Module-level seen keys prevent replaying stagger timers or notification sounds
 * when ConversationView remounts for the same chat.
 */
const globalSeenKeys = new Set<string>();

interface UseConversationPartRevealOptions {
  chatId: string;
  items: readonly PreparedConversationItem[];
  isLoading: boolean;
  characterMap: CharacterMap;
  onPartRevealed: () => void;
}

export function useConversationPartReveal({
  chatId,
  items,
  isLoading,
  characterMap,
  onPartRevealed,
}: UseConversationPartRevealOptions) {
  const [visiblePartCounts, setVisiblePartCounts] = useState<Record<string, number>>({});
  const revealGenerationsRef = useRef<ConversationRevealGenerationMap>({});
  const revealTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>[]>>(new Map());
  const prevKeysRef = useRef<Set<string>>(new Set());
  const prevPartCountsRef = useRef<Map<string, number>>(new Map());
  const initialLoadSettledRef = useRef(false);
  const onPartRevealedRef = useRef(onPartRevealed);
  onPartRevealedRef.current = onPartRevealed;

  const clearAllTimers = () => {
    for (const timers of revealTimersRef.current.values()) {
      for (const timer of timers) {
        clearTimeout(timer);
      }
    }
    revealTimersRef.current.clear();
  };

  // Reset per-chat state on chatId change and clean up timers on unmount.
  useEffect(() => {
    clearAllTimers();
    revealGenerationsRef.current = {};
    prevKeysRef.current = new Set();
    prevPartCountsRef.current = new Map();
    initialLoadSettledRef.current = false;
    setVisiblePartCounts({});

    return () => {
      clearAllTimers();
      revealGenerationsRef.current = {};
    };
  }, [chatId]);

  const freshRevealStarts = useMemo(() => {
    const now = Date.now();
    const candidates = items.map((item) => ({
      key: item.message.id,
      role: item.message.role,
      createdAtMs: new Date(item.message.createdAt).getTime(),
      partCount: item.contentParts?.length ?? 1,
    }));

    return collectFreshAssistantPartRevealStarts({
      initialLoadSettled: initialLoadSettledRef.current,
      candidates,
      prevKeys: prevKeysRef.current,
      prevPartCounts: prevPartCountsRef.current,
      seenKeys: globalSeenKeys,
      now,
    });
  }, [items]);

  useEffect(() => {
    if (isLoading) return;

    const now = Date.now();
    const notificationCandidates = items.map((item) => ({
      key: item.message.id,
      role: item.message.role,
      createdAtMs: new Date(item.message.createdAt).getTime(),
      message: item.message,
    }));

    if (initialLoadSettledRef.current) {
      const newAssistantMessage = findFreshAssistantNotificationMessage({
        initialLoadSettled: true,
        candidates: notificationCandidates,
        previousMessageKeys: prevKeysRef.current,
        now,
      });

      if (newAssistantMessage && !globalSeenKeys.has(newAssistantMessage.id)) {
        const uiState = useUIStore.getState();
        if (uiState.convoNotificationSound) {
          playNotificationPing(uiState.notificationSound, uiState.customNotificationSound);
        }
        const charInfo = newAssistantMessage.characterId
          ? characterMap.get(newAssistantMessage.characterId)
          : undefined;
        void showLocalChatNotification({
          enabled: uiState.conversationBrowserNotifications,
          chatId,
          characterName: charInfo?.name ?? null,
          tag: `marinara-conversation-${chatId}`,
          media: sentMediaFromExtra(newAssistantMessage.extra),
        });
      }
    }

    // Start staggered reveal timers for newly arrived multi-part assistant messages.
    for (const start of freshRevealStarts) {
      const existingTimers = revealTimersRef.current.get(start.key);
      if (existingTimers) {
        for (const timer of existingTimers) clearTimeout(timer);
      }

      const generation = startConversationRevealGeneration(revealGenerationsRef.current, start.key);
      setVisiblePartCounts((prev) => ({
        ...prev,
        [start.key]: Math.max(prev[start.key] ?? 0, start.initialVisiblePartCount),
      }));

      const scheduled: ReturnType<typeof setTimeout>[] = [];
      let stepIndex = 0;
      for (let part = start.initialVisiblePartCount + 1; part <= start.count; part += 1) {
        stepIndex += 1;
        const targetPart = part;
        const isFinal = targetPart === start.count;
        const timer = setTimeout(() => {
          if (!isCurrentConversationRevealGeneration(revealGenerationsRef.current, start.key, generation)) {
            return;
          }
          setVisiblePartCounts((prev) => ({ ...prev, [start.key]: targetPart }));
          onPartRevealedRef.current();
          if (isFinal) {
            clearConversationRevealGeneration(revealGenerationsRef.current, start.key, generation);
            revealTimersRef.current.delete(start.key);
          }
        }, stepIndex * PART_REVEAL_INTERVAL_MS);
        scheduled.push(timer);
      }

      if (scheduled.length > 0) {
        revealTimersRef.current.set(start.key, scheduled);
      }
    }

    // Record seen keys and current part counts for the next pass.
    const nextPrevKeys = new Set<string>(prevKeysRef.current);
    const nextPrevPartCounts = new Map<string, number>(prevPartCountsRef.current);
    for (const item of items) {
      const key = item.message.id;
      nextPrevKeys.add(key);
      globalSeenKeys.add(key);
      nextPrevPartCounts.set(key, item.contentParts?.length ?? 1);
    }
    prevKeysRef.current = nextPrevKeys;
    prevPartCountsRef.current = nextPrevPartCounts;
    initialLoadSettledRef.current = true;
  }, [characterMap, chatId, freshRevealStarts, isLoading, items]);

  const getVisiblePartCount = (key: string, partCount: number): number | undefined => {
    if (partCount <= 1) return undefined;
    return resolveConversationVisiblePartCount({
      key,
      partCount,
      currentVisiblePartCount: visiblePartCounts[key],
      freshRevealStarts,
    });
  };

  return { getVisiblePartCount };
}
