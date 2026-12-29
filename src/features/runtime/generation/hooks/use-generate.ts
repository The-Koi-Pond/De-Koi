import { useCallback } from "react";
import { useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { toast } from "sonner";
import { retryGenerationAgents, startGeneration } from "../../../../engine/generation/start-generation";
import type { AgentResult, CharacterCardFieldUpdate } from "../../../../engine/contracts/types/agent";
import { generateBackgroundForAgentResult } from "../../../../engine/generation/background-generation";
import { parseCharacterCardFieldUpdate } from "../../../../engine/generation/card-evolution-reviews";
import type { Chat, Message, StreamEvent } from "../../../../engine/contracts/types/chat";
import type {
  CharacterStat,
  CustomTrackerField,
  TrackerState,
  InventoryItem,
  PlayerStats,
  PresentCharacter,
} from "../../../../engine/contracts/types/tracker-state";
import { chatBackgroundMetadataToUrl } from "../../../../shared/lib/backgrounds";
import { chatCommandApi } from "../../../../shared/api/chat-command-api";
import { llmApi } from "../../../../shared/api/llm-api";
import { generationRunnerApi, generationRunnerAvailable } from "../../../../shared/api/generation-runner-api";
import { storageApi } from "../../../../shared/api/storage-api";
import { backgroundsApi } from "../../../../shared/api/settings-assets-api";
import { integrationGateway } from "../../../../shared/api/integration-gateway";
import {
  abortGenerationDryRun,
  streamGenerationDryRun,
  type GenerationDryRunEvent,
} from "../../../../shared/api/generation-dry-run-api";
import { ApiError } from "../../../../shared/api/api-errors";
import { visualAssetsApi } from "../../../../shared/api/visual-assets-api";
import { urlBinaryApi } from "../../../../shared/api/url-binary-api";
import { requestImagePromptReview } from "../../../../shared/components/ui/ImagePromptReviewHost";
import { recordClientDiagnostic } from "../../../../shared/lib/client-diagnostics";
import { requestChatScrollToBottom } from "../../../../shared/lib/chat-scroll-events";
import { reportPerformanceStageTiming } from "../../../../shared/lib/performance-diagnostics";
import { showLocalChatNotification } from "../../../../shared/lib/local-notifications";
import { playNotificationPing } from "../../../../shared/lib/notification-sound";
import type { MusicCandidate } from "../../../../shared/api/music-api";
import { dispatchMusicPlaybackEvent } from "../../../../shared/lib/music-playback-events";
import type { MusicDjIntent } from "../../../../shared/lib/music-dj-intent";
import { useAgentStore, type PendingCardUpdate } from "../../../../shared/stores/agent.store";
import { formatAgentFailuresToast, toAgentFailure, type AgentFailure } from "../../../../shared/lib/agent-failures";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { isProviderFailure, openConnectionsPanel } from "../lib/generation-failure";
import type { AvatarCropValue } from "../../../../shared/lib/utils";
import { useTrackerStateStore } from "../../world-state/index";
import { worldStateApi, type WorldStateTarget } from "../../world-state/index";
import { chatKeys, sanitizeTimelineMessageRecord } from "../../../catalog/chats/index";
import { roleplayWorldTickKeys } from "../../../../shared/api/roleplay-world-tick-query-keys";
import { characterKeys } from "../../../catalog/characters/index";
import { personaKeys } from "../../../catalog/personas/index";
import type { GenerationReplayInput } from "../../../../engine/generation/generation-replay";
import { findPersonaSnapshotForChat } from "../../../../engine/generation/persona-snapshot";
import { readNonNegativeInteger } from "../../../../engine/generation/runtime-records";
import { latestMessageSentDuringReply } from "../../../../engine/modes/chat/core/sent-during-reply";
import { assertSceneAcceptsMessages } from "../../../../engine/modes/roleplay/scene/scene-status";
import { worldStatePatchFromAgentData } from "../../../../engine/generation/world-state-agent-result";
import {
  applyQuestUpdatesToPlayerStats,
  mergeCustomTrackerFieldsFromAgent,
  parseCustomTrackerField,
  parseInventoryItem,
  parseStat,
} from "../../../../engine/shared/tracker-state/player-stats";
import { filterPlayerPersonaPresentCharacters } from "../../../../engine/shared/tracker-state/present-character-filter";
import type { AgentDebugEntry } from "../../../../engine/contracts/types/agent";
import type { GenerationDiagnosticEventData } from "../../../../engine/contracts/types/generation";
import {
  MEMORY_EMBEDDING_UNAVAILABLE_DESCRIPTION,
  MEMORY_EMBEDDING_UNAVAILABLE_TITLE,
} from "../lib/memory-embedding-guidance";
import { acquireChatGenerationController, releaseChatGenerationController } from "../lib/chat-generation-controller";
import { takeMessageSentDuringReply } from "../lib/sent-during-reply";
import type { IntegrationGateway } from "../../../../engine/capabilities/integrations";
import { isRecord, readString } from "../../../../engine/shared/value-readers";

export type GenerateArgs = GenerationReplayInput & {
  chatId: string;
  connectionId?: string | null;
  message?: string;
  onUserMessageAccepted?: () => void;
  /** Called once the request is accepted and starts (not when it is refused because another one is running). */
  onStarted?: () => void;
  [key: string]: unknown;
};

/** The request fields Retry may replay; the message, attachments and callbacks never go with it. */
const RETRY_REQUEST_KEYS = [
  "connectionId",
  "regenerateMessageId",
  "forCharacterId",
  "generationGuide",
  "generationGuideSource",
  "impersonate",
  "impersonatePresetId",
  "impersonateConnectionId",
  "impersonateBlockAgents",
  "impersonatePromptTemplate",
] as const;

function argsHaveUserMessage(args: GenerateArgs): boolean {
  return (
    readString(args.userMessage).trim().length > 0 ||
    readString(args.message).trim().length > 0 ||
    (Array.isArray(args.attachments) && args.attachments.length > 0)
  );
}

/**
 * What Retry should redo after `args` failed: its own request fields, once nothing of the user's is left to send (no
 * message went with it, or the message was already saved). Null when the user's message never got saved: it is back
 * in the message box and Retry sends it again.
 */
function generationRetryRequest(args: GenerateArgs, userMessageSaved: boolean): Record<string, unknown> | null {
  if (argsHaveUserMessage(args) && !userMessageSaved) return null;
  const request: Record<string, unknown> = {};
  for (const key of RETRY_REQUEST_KEYS) {
    if (args[key] !== undefined) request[key] = args[key];
  }
  return request;
}

type QueryClient = ReturnType<typeof useQueryClient>;
type GenerationStreamFactory = (args: GenerateArgs, signal: AbortSignal) => AsyncGenerator<StreamEvent>;
type AgentResultEffectOptions = {
  skipTrackerSync?: boolean;
  cacheBackgroundResults?: boolean;
  showTrackerBubbles?: boolean;
  // Per-turn quest updates remove fully-completed quests; the single-tracker
  // re-run path leaves them visible (mirrors the engine persist split).
  autoRemoveFullyCompletedQuests?: boolean;
};
const TYPEWRITER_MAX_FRAME_MS = 120;
const TYPEWRITER_BACKLOG_CATCHUP_THRESHOLD = 240;
const TYPEWRITER_MAX_CATCHUP_CHARS_PER_SECOND = 2_400;
const STREAM_BUFFER_COMMIT_INTERVAL_MS = 45;
const AGENT_DEBUG_FLUSH_DELAY_MS = 80;
const AGENT_DEBUG_FLUSH_CHUNK_SIZE = 8;
const AGENT_DEBUG_FLUSH_CONTINUE_DELAY_MS = 16;
const MANUAL_WORLD_STATE_FIELDS = ["date", "time", "location", "weather", "temperature"] as const;
const TRACKER_PATCH_AGENT_IDS = new Set(["world-state", "character-tracker", "persona-stats", "custom-tracker"]);
const scheduledChatRefreshTimers = new Map<string, number>();
const shownMemoryEmbeddingWarningKeys = new Set<string>();
const queuedAgentDebugEntries: Array<Omit<AgentDebugEntry, "timestamp"> & { timestamp?: number }> = [];
const activeGenerateLocks = new Set<string>();
/** Failures this hook already showed the user, so callers that catch them don't show them twice. */
const reportedGenerationFailures = new WeakSet<object>();

/** True when useGenerate already told the user about this failure (toast + notice). */
export function isReportedGenerationFailure(error: unknown): boolean {
  return typeof error === "object" && error !== null && reportedGenerationFailures.has(error);
}
const AGENT_WARNING_DISMISSAL_STORAGE_PREFIX = "de-koi:agent-warning-dismissed:";
let agentDebugFlushTimer: number | null = null;

function eventCharacters(event: StreamEvent): string[] {
  const value = parseMaybeRecord(event.data).characters;
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string" && !!entry.trim())
    : [];
}

function characterLabel(names: string[], fallback = "Character"): string {
  if (names.length === 1) return names[0]!;
  return names.length > 1 ? names.join(", ") : fallback;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error ?? "Generation failed");
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/** The toast's second line: what happened to the user's message, if one went with the request. */
function generationFailureDescription(userMessage: boolean, userMessageSaved: boolean): string {
  if (!userMessage) return "Use Retry to try again.";
  return userMessageSaved
    ? "Your message was saved. Use Retry to ask for the reply again."
    : "Your message was kept. Use Retry to send it again.";
}

function showGenerationFailureToast(message: string, providerIssue: boolean, description: string): void {
  toast.error(message || "Generation failed", {
    description,
    duration: 10_000,
    ...(providerIssue ? { action: { label: "Open Connections", onClick: openConnectionsPanel } } : {}),
  });
}

function argsHaveImageAttachments(args: GenerateArgs): boolean {
  return (Array.isArray(args.attachments) ? args.attachments : []).some((attachment) => {
    if (!isRecord(attachment)) return false;
    const type = readString(attachment.type).toLowerCase();
    return type === "image" || type.startsWith("image/");
  });
}

function isImageDeliveryFailureMessage(message: string): boolean {
  return /\b(image|vision|attachment|unsupported_capability)\b/i.test(message);
}

function generationFailureToastMessage(args: GenerateArgs, message: string): string {
  if (!argsHaveImageAttachments(args) || !isImageDeliveryFailureMessage(message)) return message;
  return `Image attachment could not be delivered: ${message}`;
}

function dispatchGenerationFailureEvent(chatId: string, message: string): void {
  window.dispatchEvent(
    new CustomEvent("marinara:generation-error", {
      detail: { chatId, message },
    }),
  );
}

function readPositiveNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((entry) => readString(entry).trim()).filter((entry) => entry.length > 0) : [];
}

function readMusicDjIntent(data: Record<string, unknown>): MusicDjIntent {
  return {
    mood: readString(data.mood).trim() || null,
    setting: readString(data.setting).trim() || null,
    intensity: readString(data.intensity).trim() || null,
    constraints: readStringArray(data.constraints),
    reason: readString(data.reason).trim() || null,
  };
}

function musicDjSearchQuery(data: Record<string, unknown>, intent: MusicDjIntent): string | null {
  const direct = readString(data.searchQuery).trim();
  if (direct) return direct;
  const pieces = [intent.mood, intent.setting, intent.intensity, ...(intent.constraints ?? [])]
    .map((entry) => entry?.trim())
    .filter((entry): entry is string => !!entry);
  return pieces.length > 0 ? `${pieces.join(" ")} instrumental ambience`.trim() : null;
}

async function dataUrlToFile(dataUrl: string, filename: string, fallbackMimeType = "image/png"): Promise<File> {
  const blob = dataUrl.startsWith("data:")
    ? await fetch(dataUrl).then((response) => response.blob())
    : await urlBinaryApi.load(dataUrl, fallbackMimeType);
  return new File([blob], filename, { type: blob.type || fallbackMimeType });
}

function toolEventName(data: unknown): string {
  return readString(parseMaybeRecord(data).name).trim();
}

function resolveUserTimeZone(): string {
  // Engine has its own live-host fallback in resolvePromptTimeZone, so this is
  // explicit-intent plumbing rather than a load-bearing source of truth.
  // Kept so non-default callers (e.g. remote runtime in future) can override
  // via the `userTimeZone` input field.
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function sortMessagesByCreatedAt(messages: Message[]): Message[] {
  return [...messages].sort((a, b) => {
    const createdAtOrder = String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? ""));
    if (createdAtOrder !== 0) return createdAtOrder;
    return String(a.id ?? "").localeCompare(String(b.id ?? ""));
  });
}

function addPersonaRows(target: unknown[], rows: unknown): void {
  if (Array.isArray(rows)) {
    target.push(...rows.filter(isRecord));
  } else if (isRecord(rows)) {
    target.push(rows);
  }
}

function cachedChatForPersonaSnapshot(queryClient: QueryClient, chatId: string): unknown {
  const detail = queryClient.getQueryData<Chat>(chatKeys.detail(chatId));
  if (detail) return detail;
  const list = queryClient.getQueryData<Chat[]>(chatKeys.list());
  return Array.isArray(list) ? list.find((chat) => readString(chat.id).trim() === chatId) : null;
}

function cachedPersonaSnapshot(queryClient: QueryClient, chatId: string) {
  const chat = cachedChatForPersonaSnapshot(queryClient, chatId);
  const chatRecord = isRecord(chat) ? chat : {};
  const personaId = readString(chatRecord.personaId).trim();
  const personas: unknown[] = [];
  addPersonaRows(personas, queryClient.getQueryData(personaKeys.list));
  addPersonaRows(personas, queryClient.getQueryData(personaKeys.summaries));
  addPersonaRows(personas, queryClient.getQueryData(personaKeys.activeSummary));
  if (personaId) {
    addPersonaRows(personas, queryClient.getQueryData(personaKeys.detail(personaId)));
    addPersonaRows(personas, queryClient.getQueryData(personaKeys.summaryDetail(personaId)));
  }
  return findPersonaSnapshotForChat(personas, chat);
}

function optimisticUserMessage(queryClient: QueryClient, args: GenerateArgs): Message | null {
  if (args.impersonate === true || readString(args.regenerateMessageId).trim()) return null;
  const content = readString(args.userMessage).trim() || readString(args.message).trim();
  const attachments = Array.isArray(args.attachments) ? args.attachments : [];
  if (!content && attachments.length === 0) return null;
  const personaSnapshot = cachedPersonaSnapshot(queryClient, args.chatId);
  const createdAt = new Date().toISOString();
  return {
    id: `__optimistic_${Date.now()}`,
    chatId: args.chatId,
    role: "user",
    characterId: null,
    content,
    activeSwipeIndex: 0,
    extra: {
      displayText: null,
      isGenerated: false,
      tokenCount: null,
      generationInfo: null,
      personaSnapshot,
      ...(attachments.length ? { attachments } : {}),
    },
    createdAt,
  };
}

async function assertChatCanGenerate(queryClient: QueryClient, chatId: string) {
  let chat = queryClient.getQueryData<Chat>(chatKeys.detail(chatId));
  if (!chat) {
    chat = (await storageApi.get("chats", chatId)) as Chat;
  }
  assertSceneAcceptsMessages(parseMaybeRecord(chat));
}

async function insertOptimisticUserMessage(queryClient: QueryClient, args: GenerateArgs) {
  const optimistic = optimisticUserMessage(queryClient, args);
  if (!optimistic) return;
  await queryClient.cancelQueries({ queryKey: chatKeys.messages(args.chatId), exact: true });
  queryClient.setQueryData<InfiniteData<Message[]>>(chatKeys.messages(args.chatId), (old) => {
    if (!old?.pages?.length) return old;
    const pages = [...old.pages];
    pages[0] = sortMessagesByCreatedAt([...(pages[0] ?? []), optimistic]);
    return { ...old, pages };
  });
}

function savedMessagePayload(value: unknown, chatId: string): Message | null {
  const record = parseMaybeRecord(value);
  const id = readString(record.id).trim();
  const role = readString(record.role).trim();
  const content = readString(record.content);
  const messageChatId = readString(record.chatId).trim() || chatId;
  if (!id || messageChatId !== chatId || !role) return null;
  const timelineRecord = sanitizeTimelineMessageRecord(record);
  return {
    ...(timelineRecord as unknown as Message),
    id,
    chatId: messageChatId,
    role: role as Message["role"],
    content,
    characterId: readString(timelineRecord.characterId).trim() || null,
    activeSwipeIndex:
      typeof timelineRecord.activeSwipeIndex === "number" && Number.isFinite(timelineRecord.activeSwipeIndex)
        ? timelineRecord.activeSwipeIndex
        : 0,
    createdAt: readString(timelineRecord.createdAt).trim() || new Date().toISOString(),
    extra: (timelineRecord.extra ?? {}) as Message["extra"],
  };
}

function isOptimisticMatch(message: Message, saved: Message): boolean {
  return (
    readString(message.id).startsWith("__optimistic_") &&
    message.role === saved.role &&
    readString(message.content).trim() === readString(saved.content).trim()
  );
}

function upsertCachedMessage(
  queryClient: QueryClient,
  chatId: string,
  value: unknown,
  options: { replaceMessageId?: string | null } = {},
): boolean {
  const saved = savedMessagePayload(value, chatId);
  if (!saved) return false;
  const replaceMessageId = readString(options.replaceMessageId).trim();
  queryClient.setQueryData<InfiniteData<Message[]>>(chatKeys.messages(chatId), (old) => {
    if (!old?.pages?.length) return old;
    let found = false;
    const pages = old.pages.map((page) =>
      page.map((message) => {
        const shouldReplace =
          message.id === saved.id ||
          (replaceMessageId && message.id === replaceMessageId) ||
          isOptimisticMatch(message, saved);
        if (shouldReplace) {
          found = true;
          // Merge extra fields from cached message to preserve expression avatars,
          // illustration attachments, and other agent-set extras that may predate
          // the saved snapshot. Saved snapshot values take priority for overlapping fields.
          const mergedExtra = { ...(message.extra ?? {}), ...(saved.extra ?? {}) };
          return { ...message, ...saved, extra: mergedExtra };
        }
        return message;
      }),
    );
    if (!found) {
      pages[0] = sortMessagesByCreatedAt([...(pages[0] ?? []), saved]);
    }
    return { ...old, pages };
  });
  return true;
}

function runDeferredGenerationWork(label: string, task: () => Promise<void> | void): Promise<void> {
  return new Promise((resolve) => {
    const run = () => {
      void Promise.resolve()
        .then(task)
        .catch((error) => console.warn(`[generation] ${label} failed`, error))
        .finally(resolve);
    };
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
    };
    if (typeof idleWindow.requestIdleCallback === "function") {
      idleWindow.requestIdleCallback(run, { timeout: 1_500 });
    } else {
      window.setTimeout(run, 16);
    }
  });
}

function flushQueuedAgentDebugEntries(): void {
  agentDebugFlushTimer = null;
  if (queuedAgentDebugEntries.length === 0) return;
  const entries = queuedAgentDebugEntries.splice(0, AGENT_DEBUG_FLUSH_CHUNK_SIZE);
  useAgentStore.getState().addDebugEntries(entries);
  if (queuedAgentDebugEntries.length > 0) scheduleAgentDebugFlush(AGENT_DEBUG_FLUSH_CONTINUE_DELAY_MS);
}

function scheduleAgentDebugFlush(delayMs = AGENT_DEBUG_FLUSH_DELAY_MS): void {
  if (agentDebugFlushTimer !== null) return;
  agentDebugFlushTimer = window.setTimeout(flushQueuedAgentDebugEntries, delayMs);
}

function enqueueAgentDebugEntry(entry: Omit<AgentDebugEntry, "timestamp"> & { timestamp?: number }): void {
  queuedAgentDebugEntries.push(entry);
  scheduleAgentDebugFlush();
}

function scheduleChatQueryRefresh(queryClient: QueryClient, chatId: string): void {
  const previous = scheduledChatRefreshTimers.get(chatId);
  if (previous) window.clearTimeout(previous);
  const timer = window.setTimeout(() => {
    scheduledChatRefreshTimers.delete(chatId);
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: chatKeys.messages(chatId) }),
      queryClient.invalidateQueries({ queryKey: chatKeys.messageCount(chatId) }),
      queryClient.invalidateQueries({ queryKey: chatKeys.detail(chatId) }),
      queryClient.invalidateQueries({ queryKey: chatKeys.list() }),
    ]).catch((error) => console.warn("[generation] chat cache refresh failed", error));
  }, 75);
  scheduledChatRefreshTimers.set(chatId, timer);
}

/** A character's reply started a scene: say so with a way there, and refresh both chats. The user stays where they are. */
export function handleSceneCreatedGenerationEvent(
  queryClient: QueryClient,
  originChatId: string,
  rawData: unknown,
): void {
  const data = parseMaybeRecord(rawData);
  const sceneChatId = readString(data.chatId).trim();
  const sceneName = readString(data.chatName).trim();
  const goToScene = sceneChatId
    ? { action: { label: "Go to scene", onClick: () => useChatStore.getState().setActiveChatId(sceneChatId) } }
    : undefined;
  toast(sceneName ? `Scene created: ${sceneName}` : "Scene created.", goToScene);
  if (sceneChatId) scheduleChatQueryRefresh(queryClient, sceneChatId);
  scheduleChatQueryRefresh(queryClient, originChatId);
}

/** Streams a character-created scene's opening reply in the scene chat, through the normal Roleplay pipeline. */
async function startCreatedSceneOpening(
  queryClient: QueryClient,
  rawData: unknown,
  streamFactory: GenerationStreamFactory,
): Promise<void> {
  const data = parseMaybeRecord(rawData);
  const sceneChatId = readString(data.chatId).trim();
  const generationGuide = readString(data.openingGenerationGuide).trim();
  if (!sceneChatId || !generationGuide) return;
  let started = false;
  try {
    started = await runGenerationWithUi(
      queryClient,
      { chatId: sceneChatId, connectionId: null, generationGuide, generationGuideSource: "narrator" },
      streamFactory,
    );
  } catch (error) {
    console.warn("[generation] A character-created scene's opening reply failed", error);
  }
  if (!started) {
    toast.warning("Scene created, but its opening could not start. Send a message in the scene to continue.");
  }
}

async function chatForNotification(queryClient: QueryClient, chatId: string): Promise<Chat | null> {
  const cached = queryClient.getQueryData<Chat>(chatKeys.detail(chatId));
  if (cached) return cached;
  return storageApi.get<Chat>("chats", chatId).catch(() => null);
}

async function characterNotificationInfo(characterId: string | null): Promise<{
  characterName: string;
  avatarUrl: string | null;
  avatarCrop: AvatarCropValue | null;
}> {
  if (!characterId) return { characterName: "Someone", avatarUrl: null, avatarCrop: null };

  try {
    const row = await storageApi.get<Record<string, unknown>>("characters", characterId);
    if (!row) return { characterName: "Someone", avatarUrl: null, avatarCrop: null };
    const data = parseMaybeRecord(row.data);
    const extensions = parseMaybeRecord(data.extensions);
    return {
      characterName: readString(data.name).trim() || readString(row.name).trim() || "Someone",
      avatarUrl: readString(row.avatarPath).trim() || null,
      avatarCrop: (extensions.avatarCrop ?? null) as AvatarCropValue | null,
    };
  } catch {
    return { characterName: "Someone", avatarUrl: null, avatarCrop: null };
  }
}

export async function notifyOffChatAssistantMessage(
  queryClient: QueryClient,
  chatId: string,
  rawMessage: unknown,
): Promise<void> {
  const state = useChatStore.getState();
  if (state.activeChatId === chatId) return;

  const savedMessage = savedMessagePayload(rawMessage, chatId);
  if (!savedMessage || savedMessage.role !== "assistant") return;

  const chat = await chatForNotification(queryClient, chatId);
  if (chat?.mode !== "conversation" && chat?.mode !== "roleplay") return;

  const characterId = readString(savedMessage.characterId).trim() || null;
  const { characterName, avatarUrl, avatarCrop } = await characterNotificationInfo(characterId);
  if (useChatStore.getState().activeChatId === chatId) return;

  void chatCommandApi
    .markAutonomousUnread<Chat>(chatId, { characterId })
    .then((updatedChat) => {
      queryClient.setQueryData(chatKeys.detail(chatId), updatedChat);
      void queryClient.invalidateQueries({ queryKey: chatKeys.list() });
    })
    .catch(() => {
      /* persistence is best-effort; keep the local notification */
    });

  const latestState = useChatStore.getState();
  latestState.incrementUnread(chatId);
  latestState.addNotification(chatId, characterName, avatarUrl, avatarCrop);

  const uiState = useUIStore.getState();
  if (chat.mode === "conversation") {
    if (uiState.convoNotificationSound) {
      playNotificationPing(uiState.notificationSound, uiState.customNotificationSound);
    }
  } else if (uiState.rpNotificationSound) {
    playNotificationPing(uiState.notificationSound, uiState.customNotificationSound);
  }
  void showLocalChatNotification({
    enabled: uiState.conversationBrowserNotifications,
    chatId,
    characterName,
    tag: `marinara-${chat.mode}-${chatId}`,
  });
}

function parseMaybeRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return isRecord(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return isRecord(value) ? value : {};
}
function isGenerationDiagnosticEventData(value: unknown): value is GenerationDiagnosticEventData {
  const data = parseMaybeRecord(value);
  return (
    data.kind === "timing" &&
    typeof data.name === "string" &&
    typeof data.durationMs === "number" &&
    Number.isFinite(data.durationMs)
  );
}

export function handleGenerationDiagnosticEvent(data: unknown): void {
  if (!isGenerationDiagnosticEventData(data)) return;
  recordClientDiagnostic({
    level: "info",
    source: "generation-timing",
    message: `${data.name} completed in ${Math.round(data.durationMs)}ms`,
    details: data,
  });
}

function agentWarningDismissalStorageKey(data: Record<string, unknown>): string | null {
  const dismissalKey = readString(data.dismissalKey).trim();
  if (!dismissalKey) return null;
  return `${AGENT_WARNING_DISMISSAL_STORAGE_PREFIX}${dismissalKey}`;
}

function isAgentWarningDismissed(data: Record<string, unknown>): boolean {
  const storageKey = agentWarningDismissalStorageKey(data);
  if (!storageKey) return false;
  try {
    return window.localStorage.getItem(storageKey) === "1";
  } catch {
    return false;
  }
}

function dismissAgentWarning(data: Record<string, unknown>): void {
  const storageKey = agentWarningDismissalStorageKey(data);
  if (!storageKey) return;
  try {
    window.localStorage.setItem(storageKey, "1");
  } catch {
    /* localStorage unavailable or full: keep warning behavior unchanged. */
  }
}

export function showAgentWarningToast(
  rawData: unknown,
  shownKeys: Set<string>,
  context: { chatId?: string | null } = {},
): void {
  const data = parseMaybeRecord(rawData);
  const message = readString(data.message).trim();
  if (!message || isAgentWarningDismissed(data)) return;
  if (data.code === "memory_embedding_unavailable") {
    const connectionId = readString(data.connectionId).trim();
    const sessionKey = [context.chatId ?? "", connectionId, readString(data.reason).trim()].join("\0");
    if (shownMemoryEmbeddingWarningKeys.has(sessionKey)) return;
    shownMemoryEmbeddingWarningKeys.add(sessionKey);
    // Nothing is wrong, so an info notice, not a warning triangle (#1783).
    toast.info(MEMORY_EMBEDDING_UNAVAILABLE_TITLE, {
      description: MEMORY_EMBEDDING_UNAVAILABLE_DESCRIPTION,
      duration: 12_000,
      action: {
        label: "Open Connections",
        onClick: () => {
          const ui = useUIStore.getState();
          ui.openRightPanel("connections");
          if (connectionId) ui.openConnectionDetail(connectionId);
        },
      },
    });
    return;
  }
  const dismissalStorageKey = agentWarningDismissalStorageKey(data);
  const key = dismissalStorageKey || `${readString(data.code).trim()}\0${message}`;
  if (shownKeys.has(key)) return;
  shownKeys.add(key);
  toast.warning(message, {
    duration: 10_000,
    ...(dismissalStorageKey
      ? {
          action: {
            label: "Don't warn again",
            onClick: () => dismissAgentWarning(data),
          },
        }
      : {}),
  });
}

function normalizeIdList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string" && item.length > 0);
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    return normalizeIdList(parsed);
  } catch {
    return [];
  }
}

function parseAgentResult(raw: unknown): AgentResult | null {
  if (!isRecord(raw)) return null;
  const agentType = readString(raw.agentType) || readString(raw.agentId) || "agent";
  const type = (readString(raw.type) || readString(raw.resultType) || agentType) as AgentResult["type"];
  return {
    agentId: readString(raw.agentId) || agentType,
    agentType,
    type,
    data: raw.data,
    tokensUsed: typeof raw.tokensUsed === "number" ? raw.tokensUsed : 0,
    durationMs: typeof raw.durationMs === "number" ? raw.durationMs : 0,
    success: raw.success !== false,
    error: typeof raw.error === "string" ? raw.error : null,
  };
}

function characterNameFromRow(row: Record<string, unknown> | undefined, fallback = "Character"): string {
  const data = parseMaybeRecord(row?.data);
  return readString(data.name).trim() || readString(row?.name).trim() || fallback;
}

function addCharacterRowsById(target: Map<string, Record<string, unknown>>, rows: unknown): void {
  if (!Array.isArray(rows)) return;
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const id = readString(row.id).trim();
    if (id && !target.has(id)) target.set(id, row);
  }
}

async function characterNameRowsById(queryClient: QueryClient, characterIds: string[]) {
  const rowsById = new Map<string, Record<string, unknown>>();
  addCharacterRowsById(rowsById, queryClient.getQueryData(characterKeys.list()));
  addCharacterRowsById(rowsById, queryClient.getQueryData(characterKeys.summaries()));

  const missingIds = characterIds.filter((id) => !rowsById.has(id));
  if (missingIds.length === 0) return rowsById;

  const fetchedRows = await Promise.all(
    missingIds.map((id) =>
      storageApi
        .get<Record<string, unknown>>("characters", id, {
          fields: ["id", "data"],
          fieldSelections: { data: ["name"] },
        })
        .catch((error) => {
          console.warn("[generation] character name lookup failed", error);
          return null;
        }),
    ),
  );
  addCharacterRowsById(rowsById, fetchedRows);
  return rowsById;
}

async function buildPendingCardUpdates(
  queryClient: ReturnType<typeof useQueryClient>,
  chatId: string,
  agentName: string,
  rawData: unknown,
): Promise<PendingCardUpdate[]> {
  const data = parseMaybeRecord(rawData);
  const rawUpdates = Array.isArray(data.updates) ? data.updates : [];
  const updates = rawUpdates
    .map(parseCharacterCardFieldUpdate)
    .filter((update): update is CharacterCardFieldUpdate => !!update);
  if (updates.length === 0) return [];

  let chat = queryClient.getQueryData<Chat>(chatKeys.detail(chatId));
  if (!chat) {
    try {
      chat = (await storageApi.get("chats", chatId)) as Chat;
    } catch {
      return [];
    }
  }

  const chatCharacterIds = normalizeIdList((chat as unknown as Record<string, unknown>).characterIds);
  if (chatCharacterIds.length === 0) return [];
  const chatCharacterIdSet = new Set(chatCharacterIds);

  const groupedUpdates = new Map<string, CharacterCardFieldUpdate[]>();
  for (const update of updates) {
    if (!chatCharacterIdSet.has(update.characterId)) continue;
    groupedUpdates.set(update.characterId, [...(groupedUpdates.get(update.characterId) ?? []), update]);
  }
  if (groupedUpdates.size === 0) return [];

  const charactersById = await characterNameRowsById(queryClient, chatCharacterIds);
  const timestamp = Date.now();
  return chatCharacterIds.flatMap((characterId, index) => {
    const grouped = groupedUpdates.get(characterId);
    if (!grouped?.length) return [];
    const row = charactersById.get(characterId);
    return [
      {
        id: `card-update-${characterId}-${timestamp}-${index}`,
        characterId,
        characterName: characterNameFromRow(row),
        updates: grouped,
        agentName,
        timestamp: timestamp + index,
      },
    ];
  });
}

function formatAgentBubble(result: AgentResult, agentName: string): string | null {
  if (result.agentType === "world-state" || result.type === "game_state_update") {
    const patch = worldStatePatchFromAgentData(result.data, {
      allowFreeform: result.agentType === "world-state",
    });
    if (!patch) return null;
    const parts = [patch.location, patch.time, patch.weather].map((part) => readString(part).trim()).filter(Boolean);
    return parts.length ? parts.join(" - ") : null;
  }

  const data = parseMaybeRecord(result.data);
  if (!Object.keys(data).length) return null;

  switch (result.agentType) {
    case "continuity": {
      const issues = Array.isArray(data.issues) ? data.issues : [];
      return (
        issues
          .map((issue) => parseMaybeRecord(issue).description)
          .filter(
            (description): description is string => typeof description === "string" && description.trim().length > 0,
          )
          .join("\n") || null
      );
    }
    case "prompt-reviewer": {
      const issues = Array.isArray(data.issues) ? data.issues : [];
      if (issues.length === 0) return readString(data.summary, "Prompt looks good");
      return (
        issues
          .map((issue) => parseMaybeRecord(issue).description)
          .filter(
            (description): description is string => typeof description === "string" && description.trim().length > 0,
          )
          .join("\n") || null
      );
    }
    case "director":
    case "prose-guardian":
    case "chat-summary":
    case "secret-plot-driver":
      return (
        readString(data.text).trim() || (result.agentType === "secret-plot-driver" ? "Secret plotline active." : null)
      );
    case "quest": {
      const updates = Array.isArray(data.updates) ? data.updates : [];
      return (
        updates
          .map((update) => readString(parseMaybeRecord(update).questName).trim())
          .filter(Boolean)
          .join("\n") || null
      );
    }
    case "expression": {
      const expressions = Array.isArray(data.expressions) ? data.expressions : [];
      return (
        expressions
          .map((entry) => {
            const record = parseMaybeRecord(entry);
            const name = readString(record.characterName).trim();
            const expression = readString(record.expression).trim();
            return name && expression ? `${name}: ${expression}` : "";
          })
          .filter(Boolean)
          .join("\n") || null
      );
    }
    case "character-tracker": {
      const present = Array.isArray(data.presentCharacters) ? data.presentCharacters : [];
      return (
        present
          .map((entry) => readString(parseMaybeRecord(entry).name).trim())
          .filter(Boolean)
          .join(", ") || null
      );
    }
    case "background": {
      const chosen = readString(data.chosen).trim();
      return chosen ? `Background: ${chosen}` : null;
    }
    case "echo-chamber": {
      const reactions = Array.isArray(data.reactions) ? data.reactions : [];
      return (
        reactions
          .map((entry) => {
            const record = parseMaybeRecord(entry);
            const name = readString(record.characterName).trim();
            const reaction = readString(record.reaction).trim();
            return name && reaction ? `${name}: ${reaction}` : "";
          })
          .filter(Boolean)
          .join("\n") || null
      );
    }
    case "persona-stats": {
      const status = readString(data.status).trim();
      const stats = Array.isArray(data.stats) ? data.stats : [];
      const statLines = stats
        .map((entry) => {
          const record = parseMaybeRecord(entry);
          const name = readString(record.name).trim();
          return name ? `${name}: ${record.value ?? ""}/${record.max ?? 100}` : "";
        })
        .filter(Boolean);
      return [status, ...statLines].filter(Boolean).join(" - ") || null;
    }
    case "illustrator":
      return data.shouldGenerate === true ? readString(data.reason, "Generating scene illustration") : null;
    case "lorebook-keeper": {
      const updates = Array.isArray(data.updates) ? data.updates : [];
      return (
        updates
          .map((entry) => readString(parseMaybeRecord(entry).entryName).trim())
          .filter(Boolean)
          .join("\n") || null
      );
    }
    case "editor": {
      const changes = Array.isArray(data.changes) ? data.changes : [];
      if (changes.length === 0) return "No edits needed";
      return (
        changes
          .map((entry) => readString(parseMaybeRecord(entry).description).trim())
          .filter(Boolean)
          .join("\n") || null
      );
    }
    case "html":
      return readString(data.text, "HTML formatting active");
    default:
      return agentName ? null : null;
  }
}

function formatAgentActivityFallback(result: AgentResult): string {
  if (result.agentType === "world-state" || result.type === "game_state_update") return "Updated world state.";
  if (result.agentType === "character-tracker" || result.type === "character_tracker_update")
    return "Updated character tracker.";
  if (result.agentType === "persona-stats" || result.type === "persona_stats_update") return "Updated persona stats.";
  if (result.agentType === "custom-tracker" || result.type === "custom_tracker_update")
    return "Updated custom tracker.";
  if (result.type === "background_change" || result.agentType === "background") return "Background checked.";
  if (result.agentType === "echo-chamber") return "Echo chamber checked.";
  if (result.type === "sprite_change" || result.agentType === "expression") return "Expression checked.";
  return "Triggered.";
}

function isTrackerStyleAgentResult(result: AgentResult): boolean {
  return (
    result.agentType === "world-state" ||
    result.agentType === "character-tracker" ||
    result.agentType === "persona-stats" ||
    result.agentType === "custom-tracker" ||
    result.type === "game_state_update" ||
    result.type === "character_tracker_update" ||
    result.type === "persona_stats_update" ||
    result.type === "custom_tracker_update"
  );
}

export function isTrackerPatchRetryRequest(agentTypes: string[] | undefined): boolean {
  const requested = (agentTypes ?? []).map((type) => type.trim()).filter(Boolean);
  return requested.length > 0 && requested.every((type) => TRACKER_PATCH_AGENT_IDS.has(type));
}

function retryReturnedTrackerPatch(queryClient: QueryClient, chatId: string, results: unknown[]): boolean {
  const store = useTrackerStateStore.getState();
  const previous = store.current?.chatId === chatId ? store.current : createEmptyTrackerState(chatId);
  const persona = cachedPersonaSnapshot(queryClient, chatId);
  return results.some((rawResult) => {
    const result = parseAgentResult(rawResult);
    if (!result || !result.success || !isTrackerStyleAgentResult(result)) return false;
    const patch = gameStatePatchFromAgentResult(result, chatId, persona, previous);
    return !!patch && Object.keys(patch).length > 0;
  });
}

function shouldCacheLiveAgentResult(result: AgentResult, options: AgentResultEffectOptions): boolean {
  if (options.cacheBackgroundResults !== false) return true;
  if (useUIStore.getState().debugMode) return true;
  return result.agentType === "expression" || result.type === "sprite_change";
}

// The engine already saved it as the chat's background (only if the chat had none); show it here too.
function showBackgroundChoice(chatId: string, chosen: string) {
  if (useChatStore.getState().activeChatId !== chatId) return;
  const url = chatBackgroundMetadataToUrl(chosen);
  if (url) useUIStore.getState().setChatBackground(url);
}

type BackgroundGenerationDeps = {
  storage: Pick<typeof storageApi, "get" | "list" | "updateChatIfUnchanged">;
  backgrounds: Pick<typeof backgroundsApi, "upload"> & Partial<Pick<typeof backgroundsApi, "delete">>;
  image: NonNullable<IntegrationGateway["image"]>;
  showChoice: (chatId: string, chosen: string) => void;
};

export async function generateAndApplyBackgroundRequest(
  chatId: string,
  result: AgentResult,
  deps: BackgroundGenerationDeps = {
    storage: storageApi,
    backgrounds: backgroundsApi,
    image: integrationGateway.image!,
    showChoice: showBackgroundChoice,
  },
): Promise<string | null> {
  return generateBackgroundForAgentResult(chatId, result, {
    storage: deps.storage,
    image: deps.image,
    upload: async (image) =>
      deps.backgrounds.upload(await dataUrlToFile(image.dataUrl, image.filename, image.mimeType)),
    onApplied: deps.showChoice,
    discard: deps.backgrounds.delete ? (chosen) => deps.backgrounds.delete!(chosen) : undefined,
  });
}

function applyQuestUpdates(chatId: string, rawData: unknown, autoRemoveFullyCompleted: boolean) {
  if (useChatStore.getState().activeChatId !== chatId) return;
  const current = useTrackerStateStore.getState().current;
  if (!current || current.chatId !== chatId) return;
  const { playerStats, changed } = applyQuestUpdatesToPlayerStats(
    current.playerStats,
    parseMaybeRecord(rawData).updates,
    { autoRemoveFullyCompleted },
  );
  if (!changed) return;

  useTrackerStateStore.getState().setTrackerState({
    ...current,
    playerStats,
  });
}

function createEmptyPlayerStats(): PlayerStats {
  return {
    stats: [],
    attributes: null,
    skills: {},
    inventory: [],
    activeQuests: [],
    status: "",
  };
}

function createEmptyTrackerState(chatId: string): TrackerState {
  return {
    id: "",
    chatId,
    messageId: "",
    swipeIndex: 0,
    date: null,
    time: null,
    location: null,
    weather: null,
    temperature: null,
    presentCharacters: [],
    recentEvents: [],
    playerStats: null,
    personaStats: null,
    createdAt: "",
  };
}

function readNullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const text = value.trim();
    return text.length ? text : null;
  }
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  return null;
}

function parseManualOverrides(value: unknown): Record<string, string> | null {
  if (!isRecord(value)) return null;
  const overrides = Object.fromEntries(
    Object.entries(value)
      .map(([key, overrideValue]) => [key.trim(), readNullableString(overrideValue)] as const)
      .filter((entry): entry is readonly [string, string] => entry[0].length > 0 && entry[1] !== null),
  );
  return Object.keys(overrides).length ? overrides : null;
}

function preserveManualWorldStatePatch(
  previous: TrackerState,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const manualOverrides = parseManualOverrides(previous.manualOverrides);
  if (!manualOverrides) return patch;

  const nextPatch: Record<string, unknown> = { ...patch };
  for (const field of MANUAL_WORLD_STATE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(patch, field)) continue;
    const override = readNullableString(manualOverrides[field]);
    if (override) nextPatch[field] = override;
  }
  return nextPatch;
}

function trackerTargetFromMessagePayload(value: unknown): WorldStateTarget | null {
  const record = parseMaybeRecord(value);
  const messageId = readString(record.id).trim();
  if (!messageId) return null;
  const fallbackSwipeIndex = Math.max(0, readNonNegativeInteger(record.swipeCount, 1) - 1);
  return {
    messageId,
    swipeIndex: readNonNegativeInteger(record.activeSwipeIndex, fallbackSwipeIndex),
  };
}

function retryRefreshTargetFromCache(
  queryClient: QueryClient,
  chatId: string,
  options?: Record<string, unknown>,
): WorldStateTarget | null {
  if (options?.lorebookKeeperBackfill === true) return null;
  const cached = queryClient.getQueryData<InfiniteData<Message[]>>(chatKeys.messages(chatId));
  const messages = cached?.pages.flat() ?? [];
  if (messages.length === 0) return null;
  const requestedId = readString(options?.forMessageId).trim();
  const target = requestedId
    ? messages.find((message) => readString(message.id).trim() === requestedId)
    : [...messages].reverse().find((message) => readString(message.role).trim() === "assistant");
  return target ? trackerTargetFromMessagePayload(target) : null;
}

async function refreshTrackerStateFromStorage(chatId: string, target?: WorldStateTarget | null) {
  try {
    const state = target
      ? ((await worldStateApi.get(chatId, target)) ?? (await worldStateApi.get(chatId)))
      : await worldStateApi.get(chatId);
    if (useChatStore.getState().activeChatId === chatId) {
      useTrackerStateStore.getState().setTrackerState(state ?? null);
    }
  } catch (error) {
    console.warn("Failed to refresh tracker game state", error);
  }
}

function parsePresentCharacter(value: unknown): PresentCharacter | null {
  const record = parseMaybeRecord(value);
  const name = readString(record.name).trim();
  const characterId = readString(record.characterId).trim() || name;
  if (!name || !characterId) return null;
  const customFields = isRecord(record.customFields)
    ? Object.fromEntries(
        Object.entries(record.customFields)
          .map(([key, fieldValue]) => [key, readString(fieldValue).trim()])
          .filter(([key]) => key.length > 0),
      )
    : {};
  return {
    characterId,
    name,
    emoji: readString(record.emoji).trim() || "*",
    mood: readString(record.mood).trim() || "neutral",
    appearance: readNullableString(record.appearance),
    outfit: readNullableString(record.outfit),
    avatarPath: readNullableString(record.avatarPath),
    customFields,
    stats: Array.isArray(record.stats)
      ? record.stats.map(parseStat).filter((stat): stat is CharacterStat => !!stat)
      : [],
    thoughts: readNullableString(record.thoughts),
  };
}

function parsePresentCharacters(
  value: unknown,
  persona?: ReturnType<typeof cachedPersonaSnapshot>,
): PresentCharacter[] {
  if (!Array.isArray(value)) return [];
  return filterPlayerPersonaPresentCharacters(value.map(parseMaybeRecord), persona)
    .map(parsePresentCharacter)
    .filter((character): character is PresentCharacter => !!character);
}

function resolveBasePlayerStats(chatId: string, previousWorldState?: TrackerState | null): PlayerStats {
  const current = useTrackerStateStore.getState().current;
  const existing = previousWorldState?.playerStats ?? (current?.chatId === chatId ? current.playerStats : null);
  return { ...(existing ?? createEmptyPlayerStats()) };
}

function gameStatePatchFromAgentResult(
  result: AgentResult,
  chatId: string,
  persona?: ReturnType<typeof cachedPersonaSnapshot>,
  previousWorldState?: TrackerState | null,
): Record<string, unknown> | null {
  if (result.agentType === "world-state" || result.type === "game_state_update") {
    return worldStatePatchFromAgentData(result.data, {
      allowFreeform: result.agentType === "world-state",
      previousWorldState,
    });
  }

  const data = parseMaybeRecord(result.data);
  if (!Object.keys(data).length) return null;

  if (result.agentType === "character-tracker" || result.type === "character_tracker_update") {
    const presentCharacters = parsePresentCharacters(data.presentCharacters, persona);
    return { presentCharacters };
  }

  if (result.agentType === "persona-stats" || result.type === "persona_stats_update") {
    const playerStats = resolveBasePlayerStats(chatId, previousWorldState);
    if (Object.prototype.hasOwnProperty.call(data, "status")) playerStats.status = readString(data.status).trim();
    if (Array.isArray(data.inventory)) {
      playerStats.inventory = data.inventory.map(parseInventoryItem).filter((item): item is InventoryItem => !!item);
    }
    const patch: Record<string, unknown> = { playerStats };
    if (Array.isArray(data.stats)) {
      patch.personaStats = data.stats.map(parseStat).filter((stat): stat is CharacterStat => !!stat);
    }
    return patch;
  }

  if (result.agentType === "custom-tracker" || result.type === "custom_tracker_update") {
    const playerStats = resolveBasePlayerStats(chatId, previousWorldState);
    if (Array.isArray(data.fields)) {
      const agentFields = data.fields
        .map(parseCustomTrackerField)
        .filter((field): field is CustomTrackerField => !!field);
      playerStats.customTrackerFields = mergeCustomTrackerFieldsFromAgent(playerStats.customTrackerFields, agentFields);
      return { playerStats };
    }
  }

  return null;
}

async function applyTrackerResultToTrackerState(queryClient: QueryClient, chatId: string, result: AgentResult) {
  const store = useTrackerStateStore.getState();
  const needsExistingPlayerStats =
    result.agentType === "persona-stats" ||
    result.type === "persona_stats_update" ||
    result.agentType === "custom-tracker" ||
    result.type === "custom_tracker_update";
  let previous: TrackerState;
  if (store.current?.chatId === chatId) {
    previous = store.current;
  } else if (needsExistingPlayerStats) {
    previous = (await worldStateApi.get(chatId).catch(() => null)) ?? createEmptyTrackerState(chatId);
  } else {
    previous = createEmptyTrackerState(chatId);
  }
  const patch = gameStatePatchFromAgentResult(result, chatId, cachedPersonaSnapshot(queryClient, chatId), previous);
  if (!patch) return;

  if (useChatStore.getState().activeChatId === chatId) {
    const visiblePatch = preserveManualWorldStatePatch(previous, patch);
    useTrackerStateStore.getState().setTrackerState({ ...previous, ...visiblePatch } as TrackerState);
  }

  try {
    const saved = await worldStateApi.patch(chatId, { ...patch, targetVisible: false });
    if (useChatStore.getState().activeChatId === chatId) {
      useTrackerStateStore.getState().setTrackerState(saved);
    }
  } catch (error) {
    console.warn("Failed to sync tracker result to game state", error);
  }
}

function applyAssistantAction(rawData: unknown) {
  const data = parseMaybeRecord(rawData);
  const action = readString(data.action);
  if (action === "navigate") {
    const panel = readString(data.panel).trim();
    if (panel) {
      useUIStore.getState().openRightPanel(panel as never);
      const tab = readString(data.tab).trim();
      if (panel === "settings" && tab) useUIStore.getState().setSettingsTab(tab);
      toast(`Opening ${panel}.`);
    }
    return;
  }
  if (action === "data_fetched") {
    const label = readString(data.label).trim();
    toast(label ? `Fetched ${label}.` : "Fetched requested data.");
  }
}

async function applyAgentResultEffects(
  queryClient: ReturnType<typeof useQueryClient>,
  chatId: string,
  rawResult: unknown,
  options: AgentResultEffectOptions = {},
) {
  const result = parseAgentResult(rawResult);
  if (!result) return;
  const agentName =
    readString((rawResult as Record<string, unknown>).agentName).trim() ||
    readString((rawResult as Record<string, unknown>).name).trim() ||
    result.agentType;
  const agentStore = useAgentStore.getState();
  if (shouldCacheLiveAgentResult(result, options)) {
    agentStore.addResult(result.agentId || result.agentType, result);
  }

  if (!result.success) {
    agentStore.addFailedAgentFailure(toAgentFailure({ agentType: result.agentType, agentName, error: result.error }));
    return;
  }
  const bubble =
    options.showTrackerBubbles === false && isTrackerStyleAgentResult(result)
      ? null
      : formatAgentBubble(result, agentName);
  agentStore.addThoughtBubble(result.agentType, agentName, bubble ?? formatAgentActivityFallback(result));

  const data = parseMaybeRecord(result.data);
  if (result.type === "music_control" || result.agentType === "music-dj") {
    const action = readString(data.action).trim().toLowerCase();
    const volume =
      typeof data.volume === "number" && Number.isFinite(data.volume)
        ? Math.max(0, Math.min(100, Math.trunc(data.volume)))
        : null;
    const intent = readMusicDjIntent(data);
    if (action === "play") {
      dispatchMusicPlaybackEvent({
        type: "cue",
        query: musicDjSearchQuery(data, intent),
        volume,
        intent,
        fresh: false,
      });
    } else if (action === "volume" && volume !== null) {
      dispatchMusicPlaybackEvent({ type: "volume", volume, intent });
    } else if (action === "pause") {
      dispatchMusicPlaybackEvent({ type: "pause" });
    } else if (action === "stop") {
      dispatchMusicPlaybackEvent({ type: "stop" });
    }
  }

  if (result.agentType === "echo-chamber") {
    const reactions = Array.isArray(data.reactions) ? data.reactions : [];
    for (const reaction of reactions) {
      const record = parseMaybeRecord(reaction);
      const characterName = readString(record.characterName).trim();
      const text = readString(record.reaction).trim();
      if (characterName && text) agentStore.addEchoMessage(characterName, text);
    }
  }

  if (result.agentType === "cyoa" || result.type === "cyoa_choices") {
    const rawChoices = Array.isArray(data.choices) ? data.choices : [];
    const choices = rawChoices
      .map((choice) => {
        const record = parseMaybeRecord(choice);
        const label = readString(record.label).trim();
        const text = readString(record.text).trim();
        return label && text ? { label, text } : null;
      })
      .filter((choice): choice is { label: string; text: string } => !!choice);
    if (choices.length) agentStore.setCyoaChoices(choices, chatId);
  }

  if (result.type === "character_card_update") {
    const pending = await buildPendingCardUpdates(queryClient, chatId, agentName, result.data);
    for (const entry of pending) agentStore.enqueuePendingCardUpdate(entry);
    if (pending.length) useUIStore.getState().openModal("character-card-update");
  }

  // Keeper proposals are applied or left for review by the engine before their run is stored;
  // the app shell's Keeper settlement listener refreshes lorebooks and opens the review dialog.

  if (result.type === "background_change" || result.agentType === "background") {
    await generateAndApplyBackgroundRequest(chatId, result).catch((error) => {
      console.warn("Failed to generate background agent image", error);
      toast.error(errorMessage(error));
    });
  }
  if (result.agentType === "quest")
    applyQuestUpdates(chatId, result.data, options.autoRemoveFullyCompletedQuests === true);
  if (!options.skipTrackerSync) await applyTrackerResultToTrackerState(queryClient, chatId, result);
}

/**
 * Follows a reply running on the hosted runner (replays what it produced so far, then live). Stopping the
 * reply here cancels it on the runner; closing the tab does not, so the reply still finishes and saves.
 */
export async function* followRunnerReply(jobId: string, signal: AbortSignal): AsyncGenerator<StreamEvent> {
  const cancel = () => {
    generationRunnerApi.cancel(jobId).catch((error: unknown) => {
      console.warn("[generation] could not cancel the reply on the runner", error);
    });
  };
  if (signal.aborted) {
    cancel();
    return;
  }
  signal.addEventListener("abort", cancel, { once: true });
  try {
    yield* generationRunnerApi.follow(jobId, signal) as AsyncGenerator<StreamEvent>;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

/**
 * Starts a reply (or a fanfic chapter write) on the hosted runner and follows it. When the chat already has a reply
 * running there (another tab or device), follows that one; a typed message is then sent once it ends.
 */
export async function* runReplyOnRunner(
  input: Record<string, unknown>,
  signal: AbortSignal,
): AsyncGenerator<StreamEvent> {
  const started = await generationRunnerApi.start(input);
  if (!started.alreadyRunning) {
    yield* followRunnerReply(started.jobId, signal);
    return;
  }
  const sendsMessage =
    readString(input.userMessage).trim() !== "" ||
    readString(input.message).trim() !== "" ||
    (Array.isArray(input.attachments) && input.attachments.length > 0);
  if (!sendsMessage) {
    yield* followRunnerReply(started.jobId, signal);
    return;
  }
  // The running reply's user message isn't this send's, so it must not count as this message being accepted.
  for await (const event of followRunnerReply(started.jobId, signal)) {
    if (event.type !== "user_message") yield event;
  }
  if (signal.aborted) return;
  const next = await generationRunnerApi.start(input);
  if (next.alreadyRunning) {
    throw new ApiError(
      "Another reply is still being written for this chat. Send your message again when it ends.",
      409,
    );
  }
  yield* followRunnerReply(next.jobId, signal);
}

export async function runGenerationWithUi(
  queryClient: QueryClient,
  args: GenerateArgs,
  streamFactory: GenerationStreamFactory,
  options: {
    beforeStart?: (args: GenerateArgs, signal: AbortSignal) => Promise<void>;
    /**
     * Runs the turns this one starts (an answer to messages sent during it, a created scene's opening). Defaults to
     * `streamFactory`; a factory that follows one existing job must pass one that writes a new reply.
     */
    nextTurnStreamFactory?: GenerationStreamFactory;
  } = {},
): Promise<boolean> {
  const chatId = args.chatId;
  const nextTurnStreamFactory = options.nextTurnStreamFactory ?? streamFactory;
  const { onUserMessageAccepted, onStarted, ...streamArgs } = args;
  const regenerateMessageId = readString(args.regenerateMessageId).trim() || null;
  const requestedCharacterId = readString(args.forCharacterId).trim() || null;
  if (activeGenerateLocks.has(chatId)) {
    console.warn("[generation] Generation already in progress for chat", chatId);
    return false;
  }
  activeGenerateLocks.add(chatId);
  let controller: AbortController | null = null;
  try {
    try {
      await assertChatCanGenerate(queryClient, chatId);
    } catch (error) {
      // The chat can't take a reply (a concluded scene): say so here, since callers leave feedback to this hook.
      toast.error(errorMessage(error));
      if (typeof error === "object" && error !== null) reportedGenerationFailures.add(error);
      throw error;
    }
    const chatStore = useChatStore.getState();
    if (chatStore.abortControllers.has(chatId)) {
      console.warn("[generation] Generation already in progress for chat", chatId);
      return false;
    }

    controller = acquireChatGenerationController(chatId);
    if (!controller) {
      console.warn("[generation] Generation already in progress for chat", chatId);
      return false;
    }
    chatStore.setGenerationFailure(chatId, null);
    chatStore.setStreaming(true, chatId);
    chatStore.setRegenerateMessageId(regenerateMessageId, chatId);
    chatStore.setStreamingCharacterId(requestedCharacterId, chatId);
    chatStore.setGenerationPhase(chatId, "Starting generation...");
    chatStore.setStreamBuffer("", chatId);
    chatStore.setThinkingBuffer("", chatId);
    useAgentStore.getState().clearFailedAgentTypes();
    useAgentStore.getState().setProcessing(true);
  } finally {
    activeGenerateLocks.delete(chatId);
  }
  if (!controller) return false;
  onStarted?.();

  let received = "";
  let turnFinished = false;
  let receivedAnyContent = false;
  let userMessageSaved = false;
  let receivedTurnContent = false;
  let receivedThinking = false;
  let visibleStreamText = "";
  let committedStreamText = "";
  let lastStreamBufferCommitAt = 0;
  let thinkingText = "";
  let committedThinkingText = "";
  let lastThinkingBufferCommitAt: number | null = null;
  let pendingReveal = "";
  let typewriterFrame: number | null = null;
  let typewriterActive = false;
  let lastTypewriterPaintAt = 0;
  let typewriterRemainder = 0;
  const canInspectPageFocus = typeof document !== "undefined";
  const revealWaiters = new Set<() => void>();
  const pendingAgentResultEffects: unknown[] = [];
  let agentResultEffectsDrainScheduled = false;

  const cancelTypewriterFrame = () => {
    if (typewriterFrame === null) return;
    window.cancelAnimationFrame(typewriterFrame);
    typewriterFrame = null;
  };

  const resolveRevealWaiters = () => {
    if (pendingReveal.length > 0 || typewriterActive) return;
    for (const resolve of revealWaiters) resolve();
    revealWaiters.clear();
  };

  const resolveAllRevealWaiters = () => {
    for (const resolve of revealWaiters) resolve();
    revealWaiters.clear();
  };

  const commitVisibleStreamBuffer = (force = false, now = performance.now()) => {
    if (visibleStreamText === committedStreamText) return;
    if (!force && lastStreamBufferCommitAt > 0 && now - lastStreamBufferCommitAt < STREAM_BUFFER_COMMIT_INTERVAL_MS) {
      return;
    }
    committedStreamText = visibleStreamText;
    lastStreamBufferCommitAt = now;
    useChatStore.getState().setStreamBuffer(visibleStreamText, chatId);
  };

  const appendVisibleStreamText = (text: string) => {
    if (!text) return;
    visibleStreamText += text;
    commitVisibleStreamBuffer();
    useChatStore.getState().setAssistantPhase(chatId, "thinking");
  };

  const shouldFlushTypewriterForBackground = () => canInspectPageFocus && document.visibilityState !== "visible";

  const commitThinkingBuffer = (force = false, now = performance.now()) => {
    if (thinkingText === committedThinkingText) return;
    if (
      !force &&
      lastThinkingBufferCommitAt !== null &&
      now - lastThinkingBufferCommitAt < STREAM_BUFFER_COMMIT_INTERVAL_MS
    ) {
      return;
    }
    committedThinkingText = thinkingText;
    lastThinkingBufferCommitAt = now;
    useChatStore.getState().setThinkingBuffer(thinkingText, chatId);
  };

  const appendThinkingText = (text: string) => {
    if (!text) return;
    thinkingText += text;
    commitThinkingBuffer();
  };

  const typewriterCharsPerSecond = () => {
    const speed = useUIStore.getState().streamingSpeed;
    if (speed >= 100) return Infinity;
    const normalized = Math.max(0, Math.min(1, (speed - 1) / 98));
    const selectedSpeed = 12 + Math.pow(normalized, 1.65) * 248;
    if (pendingReveal.length <= TYPEWRITER_BACKLOG_CATCHUP_THRESHOLD) return selectedSpeed;

    // Preserve the selected reading pace for normal streaming, but catch up when
    // the model produces text much faster than the animation can reveal it.
    return Math.max(selectedSpeed, Math.min(TYPEWRITER_MAX_CATCHUP_CHARS_PER_SECOND, pendingReveal.length * 4));
  };

  const revealNextStreamSlice = (now = performance.now()) => {
    typewriterFrame = null;
    if (shouldFlushTypewriterForBackground()) {
      flushBackgroundedVisibleStreamText();
      return;
    }
    if (pendingReveal.length === 0) {
      typewriterActive = false;
      lastTypewriterPaintAt = 0;
      typewriterRemainder = 0;
      resolveRevealWaiters();
      return;
    }

    if (!lastTypewriterPaintAt) lastTypewriterPaintAt = now;
    const elapsedMs = Math.min(TYPEWRITER_MAX_FRAME_MS, Math.max(0, now - lastTypewriterPaintAt));
    lastTypewriterPaintAt = now;

    const charsPerSecond = typewriterCharsPerSecond();
    const size =
      charsPerSecond === Infinity
        ? pendingReveal.length
        : (() => {
            typewriterRemainder += (charsPerSecond * elapsedMs) / 1000;
            const count = Math.min(Math.floor(typewriterRemainder), pendingReveal.length);
            if (count < 1) return 0;
            typewriterRemainder -= count;
            return count;
          })();

    if (size < 1) {
      typewriterFrame = window.requestAnimationFrame(revealNextStreamSlice);
      return;
    }

    const next = pendingReveal.slice(0, size);
    pendingReveal = pendingReveal.slice(size);
    appendVisibleStreamText(next);
    if (pendingReveal.length > 0) {
      typewriterFrame = window.requestAnimationFrame(revealNextStreamSlice);
      return;
    }
    typewriterActive = false;
    lastTypewriterPaintAt = 0;
    typewriterRemainder = 0;
    commitVisibleStreamBuffer(true, now);
    resolveRevealWaiters();
  };

  const scheduleStreamReveal = () => {
    if (typewriterActive || pendingReveal.length === 0) return;
    if (shouldFlushTypewriterForBackground()) {
      flushBackgroundedVisibleStreamText();
      return;
    }
    typewriterActive = true;
    typewriterFrame = window.requestAnimationFrame(revealNextStreamSlice);
  };

  function flushBackgroundedVisibleStreamText() {
    if (!shouldFlushTypewriterForBackground()) return;
    if (pendingReveal.length === 0 && !typewriterActive) return;
    cancelTypewriterFrame();
    const text = pendingReveal;
    pendingReveal = "";
    typewriterActive = false;
    lastTypewriterPaintAt = 0;
    typewriterRemainder = 0;
    appendVisibleStreamText(text);
    commitVisibleStreamBuffer(true);
    resolveAllRevealWaiters();
  }

  const enqueueVisibleStreamText = (text: string) => {
    if (!text) return;
    received += text;
    if (!useUIStore.getState().enableStreaming) return;
    pendingReveal += text;
    scheduleStreamReveal();
  };

  const replaceVisibleStreamText = (text: string) => {
    cancelTypewriterFrame();
    pendingReveal = "";
    typewriterActive = false;
    lastTypewriterPaintAt = 0;
    typewriterRemainder = 0;
    visibleStreamText = text;
    commitVisibleStreamBuffer(true);
    if (text) useChatStore.getState().setAssistantPhase(chatId, "thinking");
    resolveAllRevealWaiters();
  };

  const flushVisibleStreamText = async (immediate = false) => {
    if (controller.signal.aborted) {
      cancelTypewriterFrame();
      pendingReveal = "";
      typewriterActive = false;
      resolveAllRevealWaiters();
      return;
    }
    if (!useUIStore.getState().enableStreaming || immediate) {
      cancelTypewriterFrame();
      pendingReveal = "";
      typewriterActive = false;
      visibleStreamText = received;
      commitVisibleStreamBuffer(true);
      if (visibleStreamText) useChatStore.getState().setAssistantPhase(chatId, "thinking");
      resolveAllRevealWaiters();
      return;
    }
    if (pendingReveal.length === 0 && !typewriterActive) return;
    await new Promise<void>((resolve) => {
      revealWaiters.add(resolve);
      scheduleStreamReveal();
    });
  };

  const flushLiveGenerationBuffers = async (immediate = false) => {
    commitThinkingBuffer(true);
    await flushVisibleStreamText(immediate);
  };

  const resetLiveGenerationBuffers = () => {
    cancelTypewriterFrame();
    received = "";
    receivedTurnContent = false;
    receivedThinking = false;
    visibleStreamText = "";
    committedStreamText = "";
    lastStreamBufferCommitAt = 0;
    thinkingText = "";
    committedThinkingText = "";
    lastThinkingBufferCommitAt = null;
    pendingReveal = "";
    typewriterActive = false;
    lastTypewriterPaintAt = 0;
    typewriterRemainder = 0;
    resolveAllRevealWaiters();
    useChatStore.getState().setStreamBuffer("", chatId);
    useChatStore.getState().setThinkingBuffer("", chatId);
  };

  const ownsChatController = () => useChatStore.getState().abortControllers.get(chatId) === controller;

  const clearChatAvailabilityState = () => {
    const state = useChatStore.getState();
    state.setPerChatTyping(chatId, null);
    state.setPerChatDelayed(chatId, null);
    if (state.activeChatId === chatId) {
      state.setTypingCharacterName(null);
      state.setDelayedCharacterInfo(null);
    }
  };

  const queueAgentResultEffect = (rawResult: unknown) => {
    pendingAgentResultEffects.push(rawResult);
  };

  const drainAgentResultEffects = () => {
    if (pendingAgentResultEffects.length === 0 || agentResultEffectsDrainScheduled) return;
    agentResultEffectsDrainScheduled = true;
    runDeferredGenerationWork("agent result effect", async () => {
      agentResultEffectsDrainScheduled = false;
      if (controller.signal.aborted) {
        pendingAgentResultEffects.length = 0;
        return;
      }
      const rawResult = pendingAgentResultEffects.shift();
      if (rawResult !== undefined) {
        await applyAgentResultEffects(queryClient, chatId, rawResult, {
          cacheBackgroundResults: false,
          showTrackerBubbles: false,
          autoRemoveFullyCompletedQuests: true,
        });
      }
      if (pendingAgentResultEffects.length > 0) drainAgentResultEffects();
    });
  };

  let foregroundGenerationReleased = false;
  let groupTurnActive = false;
  let groupTurnIndex = -1;
  let groupTurnTotal = 0;
  const shownAgentWarningKeys = new Set<string>();

  const releaseForegroundGenerationUi = () => {
    if (foregroundGenerationReleased) return;
    const state = useChatStore.getState();
    if (!ownsChatController()) return;
    foregroundGenerationReleased = true;
    releaseChatGenerationController(chatId, controller);
    state.setAssistantPhase(chatId, "idle");
    clearChatAvailabilityState();
    state.setVoiceNoteRecording(chatId, false);
    // Clear this chat's own regenerate/streaming-character ids regardless of
    // whether it's the foreground chat, so a background chat's generation
    // doesn't leave stale per-chat ids that leak when it's next opened.
    state.setRegenerateMessageId(null, chatId);
    state.setStreamingCharacterId(null, chatId);
    state.setGenerationPhase(chatId, null);
    if (state.streamingChatId === chatId) {
      state.setStreaming(false, chatId);
    }
    if (useChatStore.getState().abortControllers.size === 0) {
      useAgentStore.getState().setProcessing(false);
    }
  };

  const stopGenerationUi = () => {
    cancelTypewriterFrame();
    pendingReveal = "";
    typewriterActive = false;
    commitThinkingBuffer(true);
    resolveAllRevealWaiters();
    releaseForegroundGenerationUi();
  };

  controller.signal.addEventListener("abort", stopGenerationUi, { once: true });
  if (canInspectPageFocus) {
    document.addEventListener("visibilitychange", flushBackgroundedVisibleStreamText);
  }

  try {
    await insertOptimisticUserMessage(queryClient, args);
    await options.beforeStart?.(streamArgs, controller.signal);
    if (controller.signal.aborted) throw new DOMException("The operation was aborted.", "AbortError");
    for await (const event of streamFactory(streamArgs, controller.signal)) {
      if (!foregroundGenerationReleased && !ownsChatController()) break;
      switch (event.type) {
        case "diagnostic":
          handleGenerationDiagnosticEvent(event.data);
          break;
        case "phase":
          if (!foregroundGenerationReleased && typeof event.data === "string") {
            useChatStore.getState().setGenerationPhase(chatId, event.data);
          }
          break;
        case "thinking":
          if (!foregroundGenerationReleased && typeof event.data === "string") {
            if (!receivedThinking) {
              receivedThinking = true;
              clearChatAvailabilityState();
              const state = useChatStore.getState();
              state.setGenerationPhase(chatId, "Thinking...");
              state.setAssistantPhase(chatId, "thinking");
            }
            appendThinkingText(event.data);
          }
          break;
        case "token":
        case "delta":
          if (!foregroundGenerationReleased && typeof event.data === "string") {
            const firstVisibleToken = !receivedTurnContent;
            receivedTurnContent = true;
            receivedAnyContent = true;
            if (firstVisibleToken) {
              clearChatAvailabilityState();
            }
            enqueueVisibleStreamText(event.data);
          }
          break;
        case "content_replace":
          if (!foregroundGenerationReleased && typeof event.data === "string") {
            received = event.data;
            receivedAnyContent = receivedAnyContent || event.data.trim().length > 0;
            replaceVisibleStreamText(event.data);
          }
          break;
        case "message":
        case "user_message":
          if (event.data && typeof event.data === "object") {
            if (event.type === "user_message") await flushLiveGenerationBuffers();
            upsertCachedMessage(queryClient, chatId, event.data);
            scheduleChatQueryRefresh(queryClient, chatId);
            if (event.type === "user_message") {
              userMessageSaved = true;
              onUserMessageAccepted?.();
            }
            if (event.type !== "user_message") releaseForegroundGenerationUi();
            drainAgentResultEffects();
          }
          break;
        case "assistant_message":
          if (event.data && typeof event.data === "object") {
            await flushLiveGenerationBuffers(true);
            await queryClient.cancelQueries({ queryKey: chatKeys.messages(chatId), exact: true });
            upsertCachedMessage(queryClient, chatId, event.data, { replaceMessageId: regenerateMessageId });
            if (useChatStore.getState().activeChatId === chatId) {
              requestChatScrollToBottom({ chatId, behavior: "auto" });
            }
            scheduleChatQueryRefresh(queryClient, chatId);
            await notifyOffChatAssistantMessage(queryClient, chatId, event.data);
            const trackerTarget = trackerTargetFromMessagePayload(event.data);
            runDeferredGenerationWork("game state refresh", () =>
              refreshTrackerStateFromStorage(chatId, trackerTarget),
            );
            const hasPendingGroupTurn = groupTurnActive && groupTurnIndex + 1 < groupTurnTotal;
            if (hasPendingGroupTurn) {
              resetLiveGenerationBuffers();
              useChatStore.getState().setStreamingCharacterId(null, chatId);
              clearChatAvailabilityState();
            } else {
              releaseForegroundGenerationUi();
            }
            drainAgentResultEffects();
          }
          break;
        case "group_turn": {
          groupTurnActive = true;
          await flushLiveGenerationBuffers();
          resetLiveGenerationBuffers();
          useChatStore.getState().setVoiceNoteRecording(chatId, false);
          const data = parseMaybeRecord(event.data);
          const characterId = readString(data.characterId).trim();
          const characterName = readString(data.characterName).trim();
          groupTurnIndex = typeof data.index === "number" && Number.isFinite(data.index) ? data.index : 0;
          groupTurnTotal = typeof data.total === "number" && Number.isFinite(data.total) ? Math.max(1, data.total) : 1;
          useChatStore.getState().setStreamingCharacterId(characterId || null, chatId);
          if (characterName) {
            const state = useChatStore.getState();
            state.setPerChatTyping(chatId, characterName);
            if (state.activeChatId === chatId) state.setTypingCharacterName(characterName);
          }
          break;
        }
        case "typing": {
          const label = characterLabel(eventCharacters(event));
          const state = useChatStore.getState();
          state.setPerChatTyping(chatId, label);
          state.setVoiceNoteRecording(chatId, parseMaybeRecord(event.data).voiceNote === true);
          state.setPerChatDelayed(chatId, null);
          if (state.activeChatId === chatId) {
            state.setDelayedCharacterInfo(null);
            state.setTypingCharacterName(label);
          }
          break;
        }
        case "delayed": {
          const label = characterLabel(eventCharacters(event));
          const status = readString(parseMaybeRecord(event.data).status, "idle");
          const info = { name: label, status };
          const state = useChatStore.getState();
          state.setPerChatDelayed(chatId, info);
          // The character is deliberately away; that wait is not the model being slow, so no phase clock runs.
          state.setGenerationPhase(chatId, null);
          if (state.activeChatId === chatId) state.setDelayedCharacterInfo(info);
          runDeferredGenerationWork("character status refresh", () =>
            queryClient.invalidateQueries({ queryKey: characterKeys.list() }),
          );
          break;
        }
        case "offline": {
          const label = characterLabel(eventCharacters(event), "Characters");
          const verb = label === "Characters" || label.includes(",") ? "are" : "is";
          toast(`${label} ${verb} offline. They'll respond when they're back online.`);
          clearChatAvailabilityState();
          break;
        }
        case "agent_result":
          queueAgentResultEffect(event.data);
          break;
        case "agent_warning": {
          showAgentWarningToast(event.data, shownAgentWarningKeys, { chatId });
          break;
        }
        case "tool_call": {
          const name = toolEventName(event.data);
          useChatStore.getState().setGenerationPhase(chatId, name ? `Running tool: ${name}...` : "Running tool...");
          break;
        }
        case "tool_result": {
          const data = parseMaybeRecord(event.data);
          const name = toolEventName(data);
          const success = data.success !== false;
          useChatStore
            .getState()
            .setGenerationPhase(
              chatId,
              name ? `Tool ${success ? "finished" : "failed"}: ${name}.` : `Tool ${success ? "finished" : "failed"}.`,
            );
          break;
        }
        case "agent_injection_review": {
          const data = parseMaybeRecord(event.data);
          const reviewChatId = readString(data.chatId).trim();
          const injections = Array.isArray(data.injections) ? data.injections : [];
          if (reviewChatId && injections.length > 0) {
            window.dispatchEvent(
              new CustomEvent("marinara:agent-injection-review", {
                detail: { chatId: reviewChatId, injections },
              }),
            );
          }
          break;
        }
        case "cross_post": {
          const data = parseMaybeRecord(event.data);
          const target = readString(data.targetChatName).trim();
          toast(target ? `Message moved to ${target}.` : "Message moved to another chat.");
          scheduleChatQueryRefresh(queryClient, chatId);
          break;
        }
        case "assistant_action":
          applyAssistantAction(event.data);
          scheduleChatQueryRefresh(queryClient, chatId);
          break;
        case "ooc_posted": {
          const data = parseMaybeRecord(event.data);
          const count = typeof data.count === "number" ? data.count : 1;
          const targetChatId = readString(data.chatId).trim();
          const target = readString(data.chatName).trim();
          toast(`${count} message${count === 1 ? "" : "s"} posted${target ? ` to ${target}` : ""}.`);
          scheduleChatQueryRefresh(queryClient, chatId);
          if (targetChatId && targetChatId !== chatId) scheduleChatQueryRefresh(queryClient, targetChatId);
          break;
        }
        case "selfie": {
          toast("Selfie generated.");
          scheduleChatQueryRefresh(queryClient, chatId);
          runDeferredGenerationWork("gallery refresh", () =>
            queryClient.invalidateQueries({ queryKey: ["gallery", "images", chatId] }),
          );
          break;
        }
        case "selfie_error": {
          const data = parseMaybeRecord(event.data);
          toast.error(readString(data.error, "Selfie generation failed."));
          break;
        }
        case "command_error": {
          const data = parseMaybeRecord(event.data);
          const command = readString(data.command).trim();
          toast.error(readString(data.error, command ? `Command "${command}" failed.` : "Command failed."));
          break;
        }
        case "illustration": {
          toast("Illustration generated.");
          scheduleChatQueryRefresh(queryClient, chatId);
          runDeferredGenerationWork("gallery refresh", () =>
            queryClient.invalidateQueries({ queryKey: ["gallery", "images", chatId] }),
          );
          break;
        }
        case "message_reaction":
          scheduleChatQueryRefresh(queryClient, chatId);
          break;
        case "music_now_playing": {
          const data = parseMaybeRecord(event.data);
          const track = parseMaybeRecord(data.track);
          if (readString(track.id).trim() && readString(track.title).trim()) {
            dispatchMusicPlaybackEvent({
              type: "now_playing",
              track: track as unknown as MusicCandidate,
              message: readString(data.message).trim() || null,
            });
          }
          // The command saved the track in this chat's recent history.
          scheduleChatQueryRefresh(queryClient, chatId);
          break;
        }
        case "illustration_error": {
          const data = parseMaybeRecord(event.data);
          toast.error(readString(data.error, "Illustration generation failed."));
          break;
        }
        case "world_tick_offer": {
          const offerChatId = readString(event.data.chatId).trim() || chatId;
          if (event.data.error) {
            toast.warning("Couldn't offer to let time pass", {
              description: `${event.data.error} Your reply is unaffected; use Let time pass in the toolbar instead.`,
            });
            break;
          }
          void queryClient.invalidateQueries({ queryKey: chatKeys.detail(offerChatId) });
          void queryClient.invalidateQueries({ queryKey: roleplayWorldTickKeys.state(offerChatId) });
          break;
        }
        case "scene_created":
          handleSceneCreatedGenerationEvent(queryClient, chatId, event.data);
          await startCreatedSceneOpening(queryClient, event.data, nextTurnStreamFactory);
          break;
        case "done":
          await flushLiveGenerationBuffers();
          break;
      }
    }
    await flushLiveGenerationBuffers();
    scheduleChatQueryRefresh(queryClient, chatId);
    turnFinished = true;
    return receivedAnyContent;
  } catch (error) {
    if (!isAbortError(error)) {
      // Text streamed before a failure is not a reply. A partial reply the engine saved arrives as a
      // message event first, which releases the UI, so its buffers are left alone here.
      if (!foregroundGenerationReleased && ownsChatController()) resetLiveGenerationBuffers();
      const message = errorMessage(error);
      const toastMessage = generationFailureToastMessage(args, message);
      const providerIssue = isProviderFailure(error);
      useChatStore.getState().setGenerationFailure(chatId, {
        message: toastMessage,
        failedAt: Date.now(),
        providerIssue,
        retryRequest: generationRetryRequest(args, userMessageSaved),
      });
      dispatchGenerationFailureEvent(chatId, toastMessage);
      showGenerationFailureToast(
        toastMessage,
        providerIssue,
        generationFailureDescription(argsHaveUserMessage(args), userMessageSaved),
      );
      if (typeof error === "object" && error !== null) reportedGenerationFailures.add(error);
    }
    throw error;
  } finally {
    controller.signal.removeEventListener("abort", stopGenerationUi);
    if (canInspectPageFocus) {
      document.removeEventListener("visibilitychange", flushBackgroundedVisibleStreamText);
    }
    const wasAborted = controller.signal.aborted;
    stopGenerationUi();
    scheduleChatQueryRefresh(queryClient, chatId);
    if (wasAborted) {
      pendingAgentResultEffects.length = 0;
    } else {
      drainAgentResultEffects();
    }
    // A failed or stopped turn leaves the messages for the Retry button; a finished one answers them now.
    if (takeMessageSentDuringReply(chatId) && turnFinished && !wasAborted) {
      setTimeout(() => void answerMessagesSentDuringReply(queryClient, chatId, nextTurnStreamFactory), 0);
    }
  }
}

/** One more reply for messages the user sent while the last one was being written, if they are still unanswered. */
async function answerMessagesSentDuringReply(
  queryClient: QueryClient,
  chatId: string,
  streamFactory: GenerationStreamFactory,
): Promise<void> {
  try {
    const messages = await storageApi.listChatMessages<Record<string, unknown>>(chatId);
    if (!latestMessageSentDuringReply(messages)) return;
    await runGenerationWithUi(queryClient, { chatId, connectionId: null }, streamFactory);
  } catch (error) {
    if (isReportedGenerationFailure(error) || isAbortError(error)) return;
    toast.error(errorMessage(error));
  }
}

const reviewedIntegrationGateway: IntegrationGateway = {
  ...integrationGateway,
  image: {
    generate: async (input: Record<string, unknown>) => {
      const kind = readString(input.kind).trim();
      const reviewKind = kind === "selfie" || kind === "illustration" ? kind : null;
      if (!reviewKind || !useUIStore.getState().reviewImagePromptsBeforeSend) {
        return integrationGateway.image.generate(input);
      }

      const prompt = readString(input.prompt).trim();
      if (!prompt) return integrationGateway.image.generate(input);

      const id = readString(input.reviewId).trim() || `${reviewKind}-${Date.now()}`;
      const overrides = await requestImagePromptReview([
        {
          id,
          kind: reviewKind,
          title:
            readString(input.reviewTitle).trim() ||
            (reviewKind === "illustration" ? "Scene illustration" : "Conversation selfie"),
          prompt,
          negativePrompt: readString(input.negativePrompt).trim(),
          width: readPositiveNumber(input.width, 512),
          height: readPositiveNumber(input.height, 768),
        },
      ]);
      if (!overrides) {
        throw new Error(
          reviewKind === "illustration" ? "Illustration generation cancelled." : "Selfie generation cancelled.",
        );
      }

      const override = overrides.find((item) => item.id === id) ?? overrides[0];
      return integrationGateway.image.generate({
        ...input,
        prompt: override?.prompt ?? prompt,
        negativePrompt: override?.negativePrompt ?? input.negativePrompt,
      });
    },
  },
};

/** A new reply: on the hosted runner when there is one, else in this tab. */
export async function* streamNewReply(streamArgs: GenerateArgs, signal: AbortSignal): AsyncGenerator<StreamEvent> {
  const ui = useUIStore.getState();
  const input = {
    ...streamArgs,
    userStatus: ui.userStatus,
    userActivity: ui.userActivity,
    userTimeZone: resolveUserTimeZone(),
    imagePromptSettings: {
      includeAppearances: ui.imagePromptIncludeAppearances,
      format: ui.imagePromptFormat,
      styleProfileId: ui.imageStyleProfiles.defaultProfileId,
      styleProfiles: ui.imageStyleProfiles,
    },
    hideAutomatedSummarySourceMessages: ui.summaryPopoverSettings.hideSummarizedMessages,
    trimIncompleteModelOutput: ui.trimIncompleteModelOutput,
    debugMode: ui.debugMode,
  };
  // Hosted installs run the reply on the server so it survives a closed tab. Image prompt review and the
  // debug log need this tab, so those keep running here.
  if (!ui.reviewImagePromptsBeforeSend && !ui.debugMode && (await generationRunnerAvailable())) {
    yield* runReplyOnRunner(input, signal);
    return;
  }
  yield* startGeneration(
    {
      storage: storageApi,
      llm: llmApi,
      integrations: reviewedIntegrationGateway,
      visuals: visualAssetsApi,
      onPerformanceTiming: reportPerformanceStageTiming,
    },
    { ...input, debugSink: enqueueAgentDebugEntry },
    signal,
  ) as AsyncGenerator<StreamEvent>;
}

export function useGenerate() {
  const queryClient = useQueryClient();

  const generate = useCallback(
    async (args: GenerateArgs): Promise<boolean> => runGenerationWithUi(queryClient, args, streamNewReply),
    [queryClient],
  );

  const retryAgents = useCallback(
    async (chatId: string, agentTypes?: string[], options?: Record<string, unknown>) => {
      const runInBackground = options?.runInBackground === true;
      const engineOptions = { ...(options ?? {}) };
      delete engineOptions.runInBackground;
      try {
        await assertChatCanGenerate(queryClient, chatId);
        const agentStore = useAgentStore.getState();
        if (!runInBackground) agentStore.setProcessing(true);
        // Flush any pending debounced game-state edits before the engine re-reads
        // storage; otherwise retryGenerationAgents reads a stale snapshot and the
        // regenerated agent result clobbers the user's just-made manual HUD edit.
        const flushPatch = useTrackerStateStore.getState().flushPatch;
        if (flushPatch) {
          try {
            await flushPatch();
          } catch (cause) {
            throw new Error("Failed to flush pending game-state edits", { cause });
          }
        }
        if (agentTypes && agentTypes.length > 0) {
          // Targeted retry: clear only the entries for agents we're about to re-run, so
          // prior-turn failures for agents that aren't being retried stay visible. If any
          // of the retried agents fail again, addFailedAgentFailure in applyAgentResultEffects
          // will repopulate them via the result loop below.
          const retrySet = new Set(agentTypes);
          const remaining = agentStore.failedAgentFailures.filter((failure) => !retrySet.has(failure.agentType));
          agentStore.setFailedAgentFailures(remaining);
        } else {
          // Full retry: clear everything; the result loop repopulates anything still failing.
          agentStore.clearFailedAgentTypes();
        }
        const refreshTarget = retryRefreshTargetFromCache(queryClient, chatId, engineOptions);
        const { results, events } = await retryGenerationAgents(
          { storage: storageApi, llm: llmApi, integrations: integrationGateway, visuals: visualAssetsApi },
          {
            chatId,
            agentTypes,
            hideAutomatedSummarySourceMessages: useUIStore.getState().summaryPopoverSettings.hideSummarizedMessages,
            imagePromptSettings: {
              includeAppearances: useUIStore.getState().imagePromptIncludeAppearances,
              format: useUIStore.getState().imagePromptFormat,
              styleProfileId: useUIStore.getState().imageStyleProfiles.defaultProfileId,
              styleProfiles: useUIStore.getState().imageStyleProfiles,
            },
            options: { ...engineOptions, bypassActivation: engineOptions.bypassActivation ?? true },
          },
        );
        const failedRetries: AgentFailure[] = [];
        const shownAgentWarningKeys = new Set<string>();
        for (const rawResult of results) {
          const result = parseAgentResult(rawResult);
          if (!result || result.success) continue;
          const raw = isRecord(rawResult) ? rawResult : null;
          const data = parseMaybeRecord(result.data);
          const agentName =
            (raw ? readString(raw.agentName).trim() || readString(raw.name).trim() : "") ||
            readString(data.agentName).trim() ||
            result.agentType;
          failedRetries.push(toAgentFailure({ agentType: result.agentType, agentName, error: result.error }));
        }
        if (failedRetries.length > 0) {
          toast.error(formatAgentFailuresToast(failedRetries), { duration: 10_000 });
        }
        if (results.length === 0) {
          toast.warning("No agents ran for this retry.", { duration: 8_000 });
        } else if (
          failedRetries.length === 0 &&
          isTrackerPatchRetryRequest(agentTypes) &&
          !retryReturnedTrackerPatch(queryClient, chatId, results)
        ) {
          toast.warning("Tracker retry finished, but no tracker changes were returned.", { duration: 8_000 });
        }
        for (const event of events) {
          if (event.type === "agent_warning") {
            showAgentWarningToast(event.data, shownAgentWarningKeys, { chatId });
          } else if (event.type === "message" || event.type === "assistant_message" || event.type === "user_message") {
            if (event.data && typeof event.data === "object") {
              upsertCachedMessage(queryClient, chatId, event.data);
              scheduleChatQueryRefresh(queryClient, chatId);
            }
          } else if (event.type === "illustration") {
            toast("Illustration generated.");
            // The chat-query refresh is fired unconditionally after this loop;
            // here we only need the illustration-specific gallery invalidate.
            runDeferredGenerationWork("gallery refresh", () =>
              queryClient.invalidateQueries({ queryKey: ["gallery", "images", chatId] }),
            );
          } else if (event.type === "illustration_error") {
            const data = parseMaybeRecord(event.data);
            toast.error(readString(data.error, "Illustration generation failed."));
          }
        }
        scheduleChatQueryRefresh(queryClient, chatId);
        for (const result of results) {
          await runDeferredGenerationWork("agent retry result effects", () =>
            applyAgentResultEffects(queryClient, chatId, result),
          );
        }
        await runDeferredGenerationWork("agent retry refresh", async () => {
          await refreshTrackerStateFromStorage(chatId, refreshTarget);
          await queryClient.invalidateQueries({ queryKey: ["agents"] });
        });
      } catch (error) {
        toast.error(errorMessage(error));
        throw error;
      } finally {
        // A background retry deliberately borrows the foreground generation's busy period.
        // It never acquires this flag, so clearing it here would falsely mark that foreground response idle.
        if (!runInBackground) useAgentStore.getState().setProcessing(false);
      }
    },
    [queryClient],
  );

  const dryRun = useCallback(async function* (
    args: GenerateArgs & { runId?: string | null },
  ): AsyncGenerator<GenerationDryRunEvent> {
    yield* streamGenerationDryRun({
      ...args,
      userStatus: useUIStore.getState().userStatus,
      userActivity: useUIStore.getState().userActivity,
      userTimeZone: resolveUserTimeZone(),
      imagePromptSettings: {
        includeAppearances: useUIStore.getState().imagePromptIncludeAppearances,
        format: useUIStore.getState().imagePromptFormat,
        styleProfileId: useUIStore.getState().imageStyleProfiles.defaultProfileId,
        styleProfiles: useUIStore.getState().imageStyleProfiles,
      },
      hideAutomatedSummarySourceMessages: useUIStore.getState().summaryPopoverSettings.hideSummarizedMessages,
      trimIncompleteModelOutput: useUIStore.getState().trimIncompleteModelOutput,
      debugMode: useUIStore.getState().debugMode,
      debugSink: enqueueAgentDebugEntry,
    });
  }, []);

  return { generate, retryAgents, dryRun, abortDryRun: abortGenerationDryRun };
}
