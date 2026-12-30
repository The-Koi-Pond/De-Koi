// Hosted runner scheduler for "characters text first" autonomous conversation messages.
import {
  checkConversationAutonomous,
  clearGenerationInProgress,
  getConversationBusyDelay,
  markGenerationInProgress,
  recordAssistantActivity,
} from "../engine/modes/chat/autonomous/autonomous.service";
import { sentMediaFromEvents, type SentMediaKind } from "../engine/modes/chat/core/sent-media";
import { isRecord } from "../engine/shared/value-readers";
import { chatCommandApi } from "../shared/api/chat-command-api";
import { storageApi } from "../shared/api/storage-api";
import type { RunnerJob } from "./jobs";

export type PresenceStatus = "active" | "idle" | "dnd";

export interface AutonomousSchedulerDeps {
  startJob: (input: Record<string, unknown>) => RunnerJob;
  runningForChat: (chatId: string) => RunnerJob | null;
  waitForJob: (job: RunnerJob) => Promise<boolean>;
  presence: () => PresenceStatus;
  onTexted: (
    chat: { id: string; name: string },
    character: { id: string; name: string },
    details: { media: SentMediaKind | null },
  ) => Promise<void>;
}

const FIRST_POLL_MS = 20_000;
const POLL_INTERVAL_MS = 30_000;
const BASE_BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 30 * 60_000;
const MAX_BACKOFF_FAILURES = 10;

interface ChatBackoff {
  failures: number;
  retryAt: number;
  activityStamp: string | null;
}

function parseMetadata(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return isRecord(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return isRecord(value) ? value : {};
}

function chatActivityStamp(chat: Record<string, unknown>): string | null {
  const stamp = chat.lastActivityAt ?? chat.updatedAt;
  return typeof stamp === "string" && stamp.length > 0 ? stamp : null;
}

async function resolveCharacterName(characterId: string): Promise<string> {
  try {
    const character = await storageApi.get<Record<string, unknown>>("characters", characterId);
    if (isRecord(character)) {
      const data = isRecord(character.data) ? character.data : null;
      const dataName = typeof data?.name === "string" ? data.name.trim() : "";
      if (dataName) return dataName;
      const rowName = typeof character.name === "string" ? character.name.trim() : "";
      if (rowName) return rowName;
    }
  } catch {
    // Fall back to generic label if character lookup fails.
  }
  return "Character";
}

export function startAutonomousScheduler(deps: AutonomousSchedulerDeps): () => void {
  let stopped = false;
  let polling = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const pending = new Set<string>();
  const backoffs = new Map<string, ChatBackoff>();
  const sleepCancels = new Set<() => void>();

  const recordFailure = (chatId: string, activityStamp: string | null) => {
    const previous = backoffs.get(chatId);
    const failures = Math.min(MAX_BACKOFF_FAILURES, (previous?.failures ?? 0) + 1);
    const delayMs = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** failures);
    backoffs.set(chatId, { failures, retryAt: Date.now() + delayMs, activityStamp });
  };

  const waitDelay = (ms: number): Promise<void> => {
    if (ms <= 0 || stopped) return Promise.resolve();
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(delayTimer);
        sleepCancels.delete(finish);
        resolve();
      };
      const delayTimer = setTimeout(finish, ms);
      delayTimer.unref?.();
      sleepCancels.add(finish);
    });
  };

  const runForChat = async (
    chat: Record<string, unknown>,
    chatId: string,
    characterId: string,
    activityStamp: string | null,
    lockedAt: number,
  ): Promise<void> => {
    let attempted = false;
    let saved = false;
    try {
      const delay = await getConversationBusyDelay(storageApi, { chatId, characterId });
      await waitDelay(Math.max(0, delay.delayMs));
      if (stopped || deps.presence() === "dnd" || deps.runningForChat(chatId) !== null) return;

      attempted = true;
      const job = deps.startJob({
        chatId,
        connectionId: null,
        forCharacterId: characterId,
        textsFirst: true,
        streaming: true,
      });
      saved = await deps.waitForJob(job);
      if (saved) {
        backoffs.delete(chatId);
        recordAssistantActivity(chatId, characterId);
        await chatCommandApi.markAutonomousUnread(chatId, { characterId }).catch((error: unknown) => {
          console.warn(`[runner] Failed to mark autonomous unread for chat ${chatId}:`, error);
        });
        const chatName = typeof chat.name === "string" && chat.name.trim() ? chat.name.trim() : "Chat";
        const characterName = await resolveCharacterName(characterId);
        const media = sentMediaFromEvents(Array.isArray(job.events) ? job.events : []);
        await deps
          .onTexted({ id: chatId, name: chatName }, { id: characterId, name: characterName }, { media })
          .catch((error: unknown) => {
            console.warn(`[runner] Autonomous onTexted failed for chat ${chatId}:`, error);
          });
      } else {
        recordFailure(chatId, activityStamp);
      }
    } catch (error) {
      recordFailure(chatId, activityStamp);
      console.warn(`[runner] Autonomous message failed for chat ${chatId}:`, error);
    } finally {
      if (attempted && !saved) recordAssistantActivity(chatId);
      clearGenerationInProgress(chatId, lockedAt);
      pending.delete(chatId);
    }
  };

  const poll = async (): Promise<void> => {
    if (stopped || deps.presence() === "dnd") return;
    let chats: unknown[];
    try {
      chats = await storageApi.list<Record<string, unknown>>("chats", {
        filters: { mode: "conversation" },
      });
    } catch (error) {
      console.warn("[runner] Autonomous poll failed to list chats:", error);
      return;
    }

    for (const rawChat of chats) {
      if (stopped) return;
      if (!isRecord(rawChat)) continue;
      const chatId = typeof rawChat.id === "string" ? rawChat.id.trim() : "";
      if (!chatId) continue;
      if (parseMetadata(rawChat.metadata).autonomousMessages !== true) continue;
      if (pending.has(chatId) || deps.runningForChat(chatId) !== null) continue;

      const activityStamp = chatActivityStamp(rawChat);
      const backoff = backoffs.get(chatId);
      if (backoff) {
        if (activityStamp !== backoff.activityStamp) {
          backoffs.delete(chatId);
        } else if (Date.now() < backoff.retryAt) {
          continue;
        }
      }

      const userStatus = deps.presence();
      if (userStatus === "dnd") return;

      let check: Awaited<ReturnType<typeof checkConversationAutonomous>>;
      try {
        check = await checkConversationAutonomous(storageApi, { chatId, userStatus });
      } catch (error) {
        recordFailure(chatId, activityStamp);
        console.warn(`[runner] Autonomous check failed for chat ${chatId}:`, error);
        continue;
      }

      const characterId = check.shouldTrigger ? check.characterIds[0] : undefined;
      if (!characterId) continue;

      pending.add(chatId);
      const lockedAt = markGenerationInProgress(chatId);
      void runForChat(rawChat, chatId, characterId, activityStamp, lockedAt);
    }
  };

  const tick = () => {
    if (stopped) return;
    timer = setTimeout(tick, POLL_INTERVAL_MS);
    timer.unref?.();
    if (polling) return;
    polling = true;
    void poll().finally(() => {
      polling = false;
    });
  };

  timer = setTimeout(tick, FIRST_POLL_MS);
  timer.unref?.();

  return () => {
    stopped = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    for (const cancel of [...sleepCancels]) cancel();
    sleepCancels.clear();
  };
}
