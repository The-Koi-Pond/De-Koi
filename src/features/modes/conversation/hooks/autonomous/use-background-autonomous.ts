import { useEffect, useMemo, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  checkConversationAutonomous,
  clearGenerationInProgress,
  getConversationBusyDelay,
  markGenerationInProgress,
  recordAssistantActivity,
} from "../../../../../engine/modes/chat/autonomous/autonomous.service";
import { sentMediaFromEvents, sentMediaTitle } from "../../../../../engine/modes/chat/core/sent-media";
import { chatCommandApi } from "../../../../../shared/api/chat-command-api";
import { generationRunnerHealth } from "../../../../../shared/api/generation-runner-api";
import { integrationGateway } from "../../../../../shared/api/integration-gateway";
import { llmApi } from "../../../../../shared/api/llm-api";
import { storageApi } from "../../../../../shared/api/storage-api";
import { visualAssetsApi } from "../../../../../shared/api/visual-assets-api";
import { showLocalChatNotification } from "../../../../../shared/lib/local-notifications";
import { playNotificationPing } from "../../../../../shared/lib/notification-sound";
import { normalizeAvatarCropValue, type AvatarCropValue } from "../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { characterAvatarUrl } from "../../../../catalog/characters/index";
import { chatKeys, useChatSummaries } from "../../../../catalog/chats/index";
import { acquireChatGenerationController, releaseChatGenerationController } from "../../../../runtime/generation/index";

const INITIAL_POLL_DELAY_MS = 20_000;
const POLL_INTERVAL_MS = 30_000;

interface StoredCharacterSummaryRow {
  name?: unknown;
  avatarPath?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  data?: {
    name?: unknown;
    extensions?: {
      avatarCrop?: unknown;
    };
  };
}

interface ResolvedNotificationCharacter {
  name: string;
  avatarUrl: string | null;
  avatarCrop: AvatarCropValue | null;
}

function readCharacterName(row: StoredCharacterSummaryRow | null | undefined): string {
  const fromData = typeof row?.data?.name === "string" ? row.data.name.trim() : "";
  if (fromData) return fromData;
  const fromRow = typeof row?.name === "string" ? row.name.trim() : "";
  return fromRow || "Character";
}

async function resolveNotificationCharacter(characterId: string): Promise<ResolvedNotificationCharacter> {
  try {
    const row = await storageApi.get<StoredCharacterSummaryRow>("characters", characterId);
    return {
      name: readCharacterName(row),
      avatarUrl: characterAvatarUrl(row),
      avatarCrop: normalizeAvatarCropValue(row?.data?.extensions?.avatarCrop),
    };
  } catch {
    return { name: "Character", avatarUrl: null, avatarCrop: null };
  }
}

function eventHasReplyContent(event: { type?: unknown; data?: unknown }): boolean {
  if (
    event.type === "token" ||
    event.type === "voice_note" ||
    event.type === "selfie" ||
    event.type === "message_saved"
  ) {
    return true;
  }
  if (event.type === "done" && event.data && typeof event.data === "object") {
    const content = (event.data as { content?: unknown }).content;
    return typeof content === "string" && content.trim().length > 0;
  }
  return false;
}

/**
 * Polls eligible inactive conversation chats in the background and runs autonomous
 * replies through the shared per-chat generation controller when the hosted runner
 * is not already handling texting-first scheduling.
 */
export function useBackgroundAutonomousPolling(): void {
  const queryClient = useQueryClient();
  const activeChatId = useChatStore((state) => state.activeChatId);
  const { data: chatSummaries } = useChatSummaries();

  const eligibleChatIds = useMemo(() => {
    if (!Array.isArray(chatSummaries)) return [] as string[];
    return chatSummaries
      .filter(
        (chat) =>
          chat.id !== activeChatId && chat.mode === "conversation" && chat.metadata?.autonomousMessages === true,
      )
      .map((chat) => chat.id);
  }, [activeChatId, chatSummaries]);

  const eligibleKey = eligibleChatIds.join("\0");
  const eligibleChatIdsRef = useRef<string[]>(eligibleChatIds);
  eligibleChatIdsRef.current = eligibleChatIds;

  const pollEpochRef = useRef(0);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDelayTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pendingLocksRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const cancelPendingWork = () => {
      if (pollTimerRef.current !== null) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      for (const timer of pendingDelayTimersRef.current.values()) {
        clearTimeout(timer);
      }
      pendingDelayTimersRef.current.clear();
      for (const [chatId, lockedAt] of pendingLocksRef.current.entries()) {
        clearGenerationInProgress(chatId, lockedAt);
      }
      pendingLocksRef.current.clear();
    };

    const epoch = ++pollEpochRef.current;
    cancelPendingWork();

    if (eligibleChatIdsRef.current.length === 0) {
      return () => {
        pollEpochRef.current += 1;
        cancelPendingWork();
      };
    }

    const releaseGuard = (chatId: string, lockedAt: number) => {
      clearGenerationInProgress(chatId, lockedAt);
      if (pendingLocksRef.current.get(chatId) === lockedAt) {
        pendingLocksRef.current.delete(chatId);
      }
    };

    const runBackgroundGeneration = async (chatId: string, characterId: string, lockedAt: number, runEpoch: number) => {
      let controller: AbortController | null = null;
      try {
        if (pollEpochRef.current !== runEpoch) return;
        if (useUIStore.getState().userStatus === "dnd") return;
        if (useChatStore.getState().activeChatId === chatId) return;

        controller = acquireChatGenerationController(chatId);
        if (!controller) return;

        const { startGeneration } = await import("../../../../../engine/generation/start-generation");
        if (pollEpochRef.current !== runEpoch) return;

        const receivedEvents: Array<{ type: string }> = [];
        let gotContent = false;

        const stream = startGeneration(
          {
            storage: storageApi,
            llm: llmApi,
            integrations: integrationGateway,
            visuals: visualAssetsApi,
          },
          {
            chatId,
            connectionId: null,
            forCharacterId: characterId,
            textsFirst: true,
            streaming: true,
          },
          controller.signal,
        );

        for await (const event of stream) {
          if (typeof event?.type === "string") {
            receivedEvents.push({ type: event.type });
          }
          if (eventHasReplyContent(event)) {
            gotContent = true;
          }
        }

        if (!gotContent) return;

        recordAssistantActivity(chatId, characterId);
        const isChatNowActive = useChatStore.getState().activeChatId === chatId;

        if (!isChatNowActive) {
          void queryClient.resetQueries({ queryKey: chatKeys.messages(chatId) });
          void queryClient.invalidateQueries({ queryKey: chatKeys.list() });
          void chatCommandApi.markAutonomousUnread(chatId, { characterId }).catch(() => {});

          const character = await resolveNotificationCharacter(characterId);
          const sentMedia = sentMediaFromEvents(receivedEvents);
          const uiState = useUIStore.getState();

          if (uiState.convoNotificationSound) {
            playNotificationPing(uiState.notificationSound, uiState.customNotificationSound);
          }

          const chatState = useChatStore.getState();
          chatState.incrementUnread(chatId);
          chatState.addNotification(chatId, character.name, character.avatarUrl, character.avatarCrop);

          void showLocalChatNotification({
            enabled: uiState.conversationBrowserNotifications,
            chatId,
            characterName: character.name,
            tag: `marinara-conversation-${chatId}`,
            media: sentMedia,
          });

          const messageTitle = sentMediaTitle(character.name, sentMedia) ?? `${character.name} sent a message`;
          toast(messageTitle, {
            icon: "💬",
            action: {
              label: "Open",
              onClick: () => useChatStore.getState().setActiveChatId(chatId),
            },
          });
        } else {
          void queryClient.invalidateQueries({ queryKey: chatKeys.messages(chatId) });
          void queryClient.invalidateQueries({ queryKey: chatKeys.list() });
        }
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          console.warn(`[autonomous] Background autonomous reply failed for chat ${chatId}:`, error);
        }
      } finally {
        if (controller) {
          releaseChatGenerationController(chatId, controller);
        }
        releaseGuard(chatId, lockedAt);
      }
    };

    const poll = async (runEpoch: number) => {
      pollTimerRef.current = null;
      if (pollEpochRef.current !== runEpoch) return;

      try {
        const userStatus = useUIStore.getState().userStatus;
        if (userStatus !== "dnd") {
          const runner = await generationRunnerHealth().catch(() => ({ ok: false, push: false, textingFirst: false }));
          if (pollEpochRef.current !== runEpoch) return;

          if (!runner.textingFirst) {
            const candidateIds = [...eligibleChatIdsRef.current];
            for (const chatId of candidateIds) {
              if (pollEpochRef.current !== runEpoch) return;
              if (pendingLocksRef.current.has(chatId)) continue;
              const chatStore = useChatStore.getState();
              if (chatStore.activeChatId === chatId || chatStore.abortControllers.has(chatId)) continue;

              try {
                const check = await checkConversationAutonomous(storageApi, { chatId, userStatus });
                if (pollEpochRef.current !== runEpoch) return;

                const characterId = check.shouldTrigger ? check.characterIds[0] : undefined;
                if (!characterId) continue;

                const currentChatStore = useChatStore.getState();
                if (
                  pendingLocksRef.current.has(chatId) ||
                  currentChatStore.activeChatId === chatId ||
                  currentChatStore.abortControllers.has(chatId)
                ) {
                  continue;
                }

                const lockedAt = markGenerationInProgress(chatId);
                pendingLocksRef.current.set(chatId, lockedAt);

                let delayMs = 0;
                try {
                  const busyDelay = await getConversationBusyDelay(storageApi, { chatId, characterId });
                  delayMs = Math.max(0, busyDelay.delayMs ?? 0);
                } catch (delayError) {
                  releaseGuard(chatId, lockedAt);
                  throw delayError;
                }

                if (pollEpochRef.current !== runEpoch) {
                  releaseGuard(chatId, lockedAt);
                  return;
                }

                if (delayMs > 0) {
                  const timer = setTimeout(() => {
                    pendingDelayTimersRef.current.delete(chatId);
                    void runBackgroundGeneration(chatId, characterId, lockedAt, runEpoch);
                  }, delayMs);
                  pendingDelayTimersRef.current.set(chatId, timer);
                } else {
                  await runBackgroundGeneration(chatId, characterId, lockedAt, runEpoch);
                }
              } catch (chatError) {
                console.warn(`[autonomous] Background autonomous check failed for chat ${chatId}:`, chatError);
              }
            }
          }
        }
      } catch (error) {
        console.warn("[autonomous] Background autonomous poll failed:", error);
      } finally {
        if (pollEpochRef.current === runEpoch) {
          pollTimerRef.current = setTimeout(() => void poll(runEpoch), POLL_INTERVAL_MS);
        }
      }
    };

    pollTimerRef.current = setTimeout(() => void poll(epoch), INITIAL_POLL_DELAY_MS);

    return () => {
      pollEpochRef.current += 1;
      cancelPendingWork();
    };
  }, [eligibleKey, queryClient]);
}
