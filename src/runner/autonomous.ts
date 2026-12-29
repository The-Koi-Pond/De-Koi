// ──────────────────────────────────────────────
// Generation runner: characters who text first
// ──────────────────────────────────────────────
// Server-side version of the tab's background polling (use-background-autonomous.ts): every 30 seconds, for each
// Conversation chat with "characters can message you first" on, ask the engine whether a character should text
// now; if so, run that reply as a normal runner job (so an open tab streams it), mark the chat unread, and send a
// phone notification. Runs with no tab open at all.
import {
  checkConversationAutonomous,
  clearGenerationInProgress,
  getConversationBusyDelay,
  markGenerationInProgress,
  recordAssistantActivity,
} from "../engine/modes/chat/autonomous/autonomous.service";
import { sentMediaFromEvents, type SentMediaKind } from "../engine/modes/chat/core/sent-media";
import { chatCommandApi } from "../shared/api/chat-command-api";
import { storageApi } from "../shared/api/storage-api";
import type { RunnerJob } from "./jobs";

export type PresenceStatus = "active" | "idle" | "dnd";

export interface AutonomousSchedulerDeps {
  startJob: (input: Record<string, unknown>) => RunnerJob;
  runningForChat: (chatId: string) => RunnerJob | null;
  /** Resolves when the job ends, with whether it saved a reply. */
  waitForJob: (job: RunnerJob) => Promise<boolean>;
  /** The user's status as last reported by any open app ("idle" when none has reported recently). */
  presence: () => PresenceStatus;
  /** Called after a character texted first; `media` when that text was a voice note or carried a photo. */
  onTexted: (
    chat: { id: string; name: string },
    character: { id: string; name: string },
    sent: { media: SentMediaKind | null },
  ) => Promise<void>;
}

const POLL_INTERVAL_MS = 30_000;
const FIRST_POLL_DELAY_MS = 20_000;
const MAX_FAILURE_BACKOFF_MS = 30 * 60_000;

interface ChatRow {
  id?: unknown;
  name?: unknown;
  mode?: unknown;
  metadata?: unknown;
  updatedAt?: unknown;
  lastActivityAt?: unknown;
}

function metadataOf(chat: ChatRow): Record<string, unknown> {
  if (typeof chat.metadata === "string") {
    try {
      return JSON.parse(chat.metadata) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return chat.metadata && typeof chat.metadata === "object" ? (chat.metadata as Record<string, unknown>) : {};
}

function activityStampOf(chat: ChatRow): string {
  const value = chat.lastActivityAt ?? chat.updatedAt;
  return typeof value === "string" ? value : "";
}

async function characterName(characterId: string): Promise<string> {
  const row = await storageApi.get<{ name?: unknown; data?: { name?: unknown } }>("characters", characterId);
  const name = row?.data?.name ?? row?.name;
  return typeof name === "string" && name.trim() ? name.trim() : "A character";
}

export function startAutonomousScheduler(deps: AutonomousSchedulerDeps): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pending = new Set<string>();
  const failureBackoff = new Map<string, { failures: number; retryAfter: number; activityStamp: string }>();

  const recordFailure = (chatId: string, activityStamp: string) => {
    const previous = failureBackoff.get(chatId)?.failures ?? 0;
    const failures = Math.min(previous + 1, 10);
    const delayMs = Math.min(MAX_FAILURE_BACKOFF_MS, POLL_INTERVAL_MS * 2 ** failures);
    failureBackoff.set(chatId, { failures, retryAfter: Date.now() + delayMs, activityStamp });
  };

  const runFor = async (
    chat: { id: string; name: string },
    characterId: string,
    lockedAt: number,
    activityStamp: string,
  ) => {
    let attempted = false;
    let saved = false;
    try {
      if (stopped || deps.runningForChat(chat.id)) return;
      attempted = true;
      const job = deps.startJob({
        chatId: chat.id,
        connectionId: null,
        forCharacterId: characterId,
        textsFirst: true,
        streaming: true,
      });
      saved = await deps.waitForJob(job);
      if (saved) {
        failureBackoff.delete(chat.id);
        // Count the send so the next poll waits out the follow-up cooldown instead of texting again.
        recordAssistantActivity(chat.id, characterId);
        await chatCommandApi.markAutonomousUnread(chat.id, { characterId });
        await deps.onTexted(
          chat,
          { id: characterId, name: await characterName(characterId) },
          { media: sentMediaFromEvents(job.events) },
        );
      } else {
        recordFailure(chat.id, activityStamp);
      }
    } catch (error) {
      if (attempted) recordFailure(chat.id, activityStamp);
      console.warn(`[runner] texting first in chat ${chat.id} failed`, error);
    } finally {
      if (attempted && !saved) recordAssistantActivity(chat.id);
      clearGenerationInProgress(chat.id, lockedAt);
      pending.delete(chat.id);
    }
  };

  const poll = async () => {
    if (stopped) return;
    try {
      const userStatus = deps.presence();
      if (userStatus !== "dnd") {
        const chats = (await storageApi.list<ChatRow>("chats", { filters: { mode: "conversation" } })).filter(
          (chat) => typeof chat.id === "string" && metadataOf(chat).autonomousMessages === true,
        );
        const now = Date.now();
        for (const row of chats) {
          if (stopped) return;
          const chat = { id: row.id as string, name: typeof row.name === "string" ? row.name : "" };
          if (pending.has(chat.id) || deps.runningForChat(chat.id)) continue;
          const activityStamp = activityStampOf(row);
          const backoff = failureBackoff.get(chat.id);
          if (backoff) {
            if (activityStamp && backoff.activityStamp && activityStamp !== backoff.activityStamp) {
              failureBackoff.delete(chat.id);
            } else if (now < backoff.retryAfter) {
              continue;
            }
          }
          try {
            const result = await checkConversationAutonomous(storageApi, { chatId: chat.id, userStatus });
            const characterId = result.shouldTrigger ? result.characterIds[0] : undefined;
            if (!characterId) continue;
            const delay = await getConversationBusyDelay(storageApi, { chatId: chat.id, characterId });
            if (stopped || pending.has(chat.id) || deps.runningForChat(chat.id)) continue;
            const lockedAt = markGenerationInProgress(chat.id);
            pending.add(chat.id);
            setTimeout(() => void runFor(chat, characterId, lockedAt, activityStamp), Math.max(0, delay.delayMs));
          } catch (chatError) {
            recordFailure(chat.id, activityStamp);
            console.warn(`[runner] texting-first check failed for chat ${chat.id}; will retry`, chatError);
          }
        }
      }
    } catch (error) {
      console.warn("[runner] texting-first check failed; will retry", error);
    }
    if (!stopped) timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
  };

  timer = setTimeout(() => void poll(), FIRST_POLL_DELAY_MS);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
