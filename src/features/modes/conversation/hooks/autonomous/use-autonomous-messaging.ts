import { useCallback, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";

import {
  checkConversationAutonomous,
  checkConversationCharacterExchange,
  clearGenerationInProgress,
  getConversationBusyDelay,
  markGenerationInProgress,
  recordAssistantActivity as recordEngineAssistantActivity,
  recordAutonomousClientPresence,
  recordUserActivity as recordEngineUserActivity,
} from "../../../../../engine/modes/chat/autonomous/autonomous.service";
import { generateConversationSchedules } from "../../../../../engine/modes/chat/schedules/schedule.service";
import { maybeRefreshConversationStatusMessages } from "../../../../../engine/modes/chat/status/status-message.service";
import { generationRunnerHealth } from "../../../../../shared/api/generation-runner-api";
import { llmApi } from "../../../../../shared/api/llm-api";
import { storageApi } from "../../../../../shared/api/storage-api";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { invalidateCharacterCollectionQueries } from "../../../../catalog/characters/index";
import { chatKeys } from "../../../../catalog/chats/index";
import { useGenerate } from "../../../../runtime/generation/index";

const INITIAL_POLL_DELAY_MS = 10_000;
const POLL_INTERVAL_MS = 30_000;
const EXCHANGE_MIN_DELAY_MS = 2_000;
const EXCHANGE_MAX_DELAY_MS = 5_000;

export function useAutonomousMessaging(
  chatId: string | null,
  autonomousEnabled: boolean,
  exchangesEnabled: boolean,
  conversationStatusMessagesEnabled: boolean,
  onAutonomousMessage?: (characterId: string, reason: string) => void,
) {
  const queryClient = useQueryClient();
  const { generate } = useGenerate();

  const pollEpochRef = useRef(0);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDelayTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const activeLocksRef = useRef<Map<string, number>>(new Map());

  const onAutonomousMessageRef = useRef(onAutonomousMessage);
  onAutonomousMessageRef.current = onAutonomousMessage;

  const exchangesEnabledRef = useRef(exchangesEnabled);
  exchangesEnabledRef.current = exchangesEnabled;

  const statusMessagesEnabledRef = useRef(conversationStatusMessagesEnabled);
  statusMessagesEnabledRef.current = conversationStatusMessagesEnabled;

  const recordUserActivity = useCallback(() => {
    if (!chatId) return;
    recordEngineUserActivity(chatId);
  }, [chatId]);

  const recordAssistantActivity = useCallback(
    (characterId?: string) => {
      if (!chatId) return;
      recordEngineAssistantActivity(chatId, characterId);
    },
    [chatId],
  );

  const ensureSchedules = useCallback(
    async (forceRefresh = false) => {
      if (!chatId) return;
      try {
        await generateConversationSchedules({ storage: storageApi, llm: llmApi }, { chatId, forceRefresh });
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: chatKeys.detail(chatId) }),
          queryClient.invalidateQueries({ queryKey: chatKeys.list() }),
        ]);
      } catch (error) {
        console.warn("[autonomous] Failed to ensure conversation schedules:", error);
      }
    },
    [chatId, queryClient],
  );

  useEffect(() => {
    const clearPendingWork = () => {
      if (pollTimerRef.current !== null) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      for (const timer of pendingDelayTimersRef.current) {
        clearTimeout(timer);
      }
      pendingDelayTimersRef.current.clear();
      for (const [lockedChatId, lockedAt] of activeLocksRef.current.entries()) {
        clearGenerationInProgress(lockedChatId, lockedAt);
      }
      activeLocksRef.current.clear();
    };

    const epoch = ++pollEpochRef.current;
    clearPendingWork();

    if (!chatId || (!autonomousEnabled && !conversationStatusMessagesEnabled)) {
      return () => {
        pollEpochRef.current += 1;
        clearPendingWork();
      };
    }

    const releaseLock = (targetChatId: string, lockToken: number) => {
      clearGenerationInProgress(targetChatId, lockToken);
      if (activeLocksRef.current.get(targetChatId) === lockToken) {
        activeLocksRef.current.delete(targetChatId);
      }
    };

    const scheduleCharacterExchange = async (targetChatId: string, lastSpeakerCharId: string, runEpoch: number) => {
      if (pollEpochRef.current !== runEpoch || !exchangesEnabledRef.current) return;
      try {
        const exchange = await checkConversationCharacterExchange(storageApi, {
          chatId: targetChatId,
          lastSpeakerCharId,
        });
        if (pollEpochRef.current !== runEpoch || !exchangesEnabledRef.current) return;
        const nextCharId = exchange.shouldTrigger ? exchange.characterIds[0] : undefined;
        if (!nextCharId) return;

        const lockToken = markGenerationInProgress(targetChatId);
        activeLocksRef.current.set(targetChatId, lockToken);

        const delayMs =
          EXCHANGE_MIN_DELAY_MS + Math.floor(Math.random() * (EXCHANGE_MAX_DELAY_MS - EXCHANGE_MIN_DELAY_MS));

        const timer = setTimeout(() => {
          pendingDelayTimersRef.current.delete(timer);
          void (async () => {
            try {
              if (pollEpochRef.current !== runEpoch || !exchangesEnabledRef.current) return;
              if (useUIStore.getState().userStatus === "dnd") return;
              if (useChatStore.getState().abortControllers.has(targetChatId)) return;

              const succeeded = await generate({
                chatId: targetChatId,
                connectionId: null,
                forCharacterId: nextCharId,
                textsFirst: true,
              });
              if (succeeded) {
                recordEngineAssistantActivity(targetChatId, nextCharId);
                onAutonomousMessageRef.current?.(nextCharId, exchange.reason);
              }
            } catch (error) {
              console.warn("[autonomous] Character exchange failed:", error);
            } finally {
              releaseLock(targetChatId, lockToken);
            }
          })();
        }, delayMs);

        pendingDelayTimersRef.current.add(timer);
      } catch (error) {
        console.warn("[autonomous] Character exchange check failed:", error);
      }
    };

    const runAutonomousReply = async (
      targetChatId: string,
      characterId: string,
      reason: string,
      lockToken: number,
      runEpoch: number,
    ) => {
      try {
        if (pollEpochRef.current !== runEpoch) return;
        if (useUIStore.getState().userStatus === "dnd") return;
        if (useChatStore.getState().abortControllers.has(targetChatId)) return;

        const succeeded = await generate({
          chatId: targetChatId,
          connectionId: null,
          forCharacterId: characterId,
          textsFirst: true,
        });
        if (succeeded) {
          recordEngineAssistantActivity(targetChatId, characterId);
          onAutonomousMessageRef.current?.(characterId, reason);
          if (pollEpochRef.current === runEpoch && exchangesEnabledRef.current) {
            void scheduleCharacterExchange(targetChatId, characterId, runEpoch);
          }
        }
      } catch (error) {
        console.warn("[autonomous] Autonomous reply failed:", error);
      } finally {
        releaseLock(targetChatId, lockToken);
      }
    };

    const poll = async (runEpoch: number) => {
      pollTimerRef.current = null;
      if (pollEpochRef.current !== runEpoch) return;

      try {
        const userStatus = useUIStore.getState().userStatus;
        recordAutonomousClientPresence(chatId, userStatus);

        if (statusMessagesEnabledRef.current) {
          try {
            const refreshResult = await maybeRefreshConversationStatusMessages(
              { storage: storageApi, llm: llmApi },
              { chatId },
            );
            if (pollEpochRef.current !== runEpoch) return;
            if (refreshResult.refreshed.length > 0) {
              invalidateCharacterCollectionQueries(queryClient);
            }
          } catch (error) {
            console.warn("[autonomous] Status message refresh failed:", error);
          }
        }

        if (autonomousEnabled && userStatus !== "dnd" && !useChatStore.getState().abortControllers.has(chatId)) {
          const runner = await generationRunnerHealth().catch(() => ({ ok: false, push: false, textingFirst: false }));
          if (pollEpochRef.current !== runEpoch) return;

          if (!runner.textingFirst) {
            const result = await checkConversationAutonomous(storageApi, { chatId, userStatus });
            if (pollEpochRef.current !== runEpoch) return;

            const forCharacterId = result.shouldTrigger ? result.characterIds[0] : undefined;
            if (forCharacterId && !useChatStore.getState().abortControllers.has(chatId)) {
              const lockToken = markGenerationInProgress(chatId);
              activeLocksRef.current.set(chatId, lockToken);

              let delayMs = 0;
              try {
                const busy = await getConversationBusyDelay(storageApi, { chatId, characterId: forCharacterId });
                delayMs = Math.max(0, busy.delayMs ?? 0);
              } catch (error) {
                releaseLock(chatId, lockToken);
                throw error;
              }

              if (pollEpochRef.current !== runEpoch) {
                releaseLock(chatId, lockToken);
                return;
              }

              if (delayMs > 0) {
                const timer = setTimeout(() => {
                  pendingDelayTimersRef.current.delete(timer);
                  void runAutonomousReply(chatId, forCharacterId, result.reason, lockToken, runEpoch);
                }, delayMs);
                pendingDelayTimersRef.current.add(timer);
              } else {
                await runAutonomousReply(chatId, forCharacterId, result.reason, lockToken, runEpoch);
              }
            }
          }
        }
      } catch (error) {
        console.warn("[autonomous] Active chat autonomous poll failed:", error);
      } finally {
        if (pollEpochRef.current === runEpoch) {
          pollTimerRef.current = setTimeout(() => void poll(runEpoch), POLL_INTERVAL_MS);
        }
      }
    };

    pollTimerRef.current = setTimeout(() => void poll(epoch), INITIAL_POLL_DELAY_MS);

    return () => {
      pollEpochRef.current += 1;
      clearPendingWork();
    };
  }, [autonomousEnabled, chatId, conversationStatusMessagesEnabled, generate, queryClient]);

  return {
    recordUserActivity,
    recordAssistantActivity,
    ensureSchedules,
  };
}
