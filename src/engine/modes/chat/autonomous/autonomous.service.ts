import type { StorageGateway } from "../../../capabilities/storage";
import { parseJsonArray, parseJsonObject } from "../../../core/json";
import { characterExtensionsPatch } from "../../../entities/character-extensions-patch";
import { isRecord, oldestFirst, readString, type JsonRecord } from "../../../generation/runtime-records";
import {
  getAvailabilityAutonomousPolicy,
  getAvailabilityDecision,
  getAvailabilityExplanation,
  getAvailabilityResponseDelay,
  getEnabledConversationRoutines,
  getEnabledConversationSchedules,
  getMonday,
  scheduleNeedsRefresh,
  type ConversationAvailabilityDecision,
  type ConversationAvailabilityExplanation,
  type ConversationRoutine,
  type WeekSchedule,
} from "../schedules/schedule.service.js";
import {
  getChatActivityState,
  setChatActivityState,
  type AutonomousClientPresenceStatus,
  type ChatActivityState,
} from "./activity-state.js";

export interface AutonomousCheckResult {
  shouldTrigger: boolean;
  characterIds: string[];
  reason: string;
  inactivityMs: number;
}

export interface ConversationStatusResult {
  statuses: Record<
    string,
    {
      name?: string | null;
      status: "online" | "idle" | "dnd" | "offline";
      activity: string;
      schedule?: WeekSchedule;
      routine?: ConversationRoutine;
      availability: ConversationAvailabilityDecision;
      availabilityExplanation: ConversationAvailabilityExplanation;
    }
  >;
  needsRefresh: boolean;
  persistedCharacterIds: string[];
}

export interface BusyDelayResult {
  delayMs: number;
  status: "online" | "idle" | "dnd" | "offline";
  activity: string;
}

const GENERATION_TIMEOUT_MS = 5 * 60 * 1000;
const FALLBACK_UNANSWERED_USER_MIN_MS = 2 * 60 * 1000;
const CHARACTER_EXCHANGE_MIN_INACTIVITY_MS = 30 * 1000;

const inFlightStatusRequests = new WeakMap<StorageGateway, Map<string, Promise<ConversationStatusResult>>>();

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function createEmptyActivityState(): ChatActivityState {
  return {
    lastUserMessageAt: 0,
    lastAssistantMessageAt: 0,
    autonomousMessages: new Map(),
    generationInProgressSince: null,
  };
}

function parseTimestampMs(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const text = readString(value).trim();
  if (!text) return 0;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

function readTalkativeness(character: JsonRecord | undefined): number {
  const data = parseJsonObject(character?.data);
  const extensions = parseJsonObject(data.extensions);
  const raw = extensions.talkativeness;
  let parsed: number | undefined;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    parsed = raw;
  } else if (typeof raw === "string" && raw.trim().length > 0) {
    const num = Number(raw);
    if (Number.isFinite(num)) parsed = num;
  }
  if (parsed === undefined) return 50;
  const scaled = parsed <= 1 ? parsed * 100 : parsed;
  return clamp(scaled, 0, 100);
}

function schedulelessThresholdMinutes(talkativeness: number, userStatus: AutonomousClientPresenceStatus): number {
  const ratio = clamp(talkativeness, 0, 100) / 100;
  if (userStatus === "idle") {
    return Math.round(180 - ratio * (180 - 10));
  }
  return Math.round(360 - ratio * (360 - 30));
}

function nullableEqual(a: unknown, b: unknown): boolean {
  return (a ?? null) === (b ?? null);
}

async function syncActivityFromTranscript(
  storage: StorageGateway,
  chatId: string,
): Promise<{ state: ChatActivityState; lastMessage: JsonRecord | null }> {
  const rawMessages = await storage.listChatMessages<JsonRecord>(chatId, {
    limit: 80,
    descending: true,
    fields: ["role", "createdAt", "characterId", "extra"],
    fieldSelections: { extra: ["answersUserVersion"] },
  });
  const messages = oldestFirst(rawMessages);

  let lastUserIdx = -1;
  let transcriptLastUserAt = 0;
  let transcriptLastAssistantAt = 0;

  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i]!;
    const ts = parseTimestampMs(msg.createdAt);
    if (msg.role === "user") {
      lastUserIdx = i;
      if (ts > transcriptLastUserAt) transcriptLastUserAt = ts;
    } else if (msg.role === "assistant") {
      if (ts > transcriptLastAssistantAt) transcriptLastAssistantAt = ts;
    }
  }

  const transcriptAutonomous = new Map<string, { count: number; lastSentAt: number }>();
  if (lastUserIdx >= 0) {
    for (let i = lastUserIdx + 1; i < messages.length; i += 1) {
      const msg = messages[i]!;
      if (msg.role !== "assistant") continue;
      const extra = parseJsonObject(msg.extra);
      if (extra.answersUserVersion !== undefined && extra.answersUserVersion !== null) continue;
      const charId = readString(msg.characterId).trim();
      if (!charId) continue;
      const ts = parseTimestampMs(msg.createdAt);
      const prev = transcriptAutonomous.get(charId);
      transcriptAutonomous.set(charId, {
        count: (prev?.count ?? 0) + 1,
        lastSentAt: Math.max(prev?.lastSentAt ?? 0, ts),
      });
    }
  }

  const existing = getChatActivityState(chatId);
  const state: ChatActivityState = existing ?? createEmptyActivityState();

  if (transcriptLastUserAt > state.lastUserMessageAt) {
    state.lastUserMessageAt = transcriptLastUserAt;
    state.autonomousMessages = new Map(transcriptAutonomous);
  } else if (transcriptLastUserAt > 0 && transcriptLastUserAt === state.lastUserMessageAt) {
    for (const [charId, entry] of transcriptAutonomous) {
      const prev = state.autonomousMessages.get(charId);
      if (!prev || entry.count > prev.count || entry.lastSentAt > prev.lastSentAt) {
        state.autonomousMessages.set(charId, {
          count: Math.max(prev?.count ?? 0, entry.count),
          lastSentAt: Math.max(prev?.lastSentAt ?? 0, entry.lastSentAt),
        });
      }
    }
  }

  if (transcriptLastAssistantAt > state.lastAssistantMessageAt) {
    state.lastAssistantMessageAt = transcriptLastAssistantAt;
  }

  if (!existing) {
    setChatActivityState(chatId, state);
  }

  return {
    state,
    lastMessage: messages.length > 0 ? messages[messages.length - 1]! : null,
  };
}

async function runGetConversationStatus(storage: StorageGateway, chatId: string): Promise<ConversationStatusResult> {
  const chat = await storage.get<JsonRecord>("chats", chatId);
  if (!chat) {
    throw new Error("Chat was not found");
  }

  const meta = parseJsonObject(chat.metadata);
  const characterIds = [...new Set(parseJsonArray<string>(chat.characterIds).filter(Boolean))];

  const characterRows =
    characterIds.length > 0
      ? await storage.list<JsonRecord>("characters", {
          whereIn: { field: "id", values: characterIds },
        })
      : [];
  const characterById = new Map<string, JsonRecord>();
  for (const row of characterRows) {
    const id = readString(row.id).trim();
    if (id) characterById.set(id, row);
  }

  const routines: Record<string, ConversationRoutine> = { ...getEnabledConversationRoutines(meta) };
  const schedules: Record<string, WeekSchedule> = { ...getEnabledConversationSchedules(meta) };
  const hadLegacySchedules = isRecord(meta.characterSchedules) && Object.keys(meta.characterSchedules).length > 0;

  const now = new Date();
  let needsRefresh = false;
  let inheritedAny = false;

  let otherChatsCache: JsonRecord[] | null = null;
  const getOtherConversationChats = async (): Promise<JsonRecord[]> => {
    if (!otherChatsCache) {
      const allChats = await storage.list<JsonRecord>("chats");
      otherChatsCache = allChats.filter((row) => row.id !== chatId && row.mode === "conversation");
    }
    return otherChatsCache;
  };

  for (const charId of characterIds) {
    const routine = routines[charId];
    const schedule = schedules[charId];

    if (routine && scheduleNeedsRefresh(routine, now)) {
      const otherChats = await getOtherConversationChats();
      let inheritedRoutine: ConversationRoutine | null = null;
      for (const otherChat of otherChats) {
        const otherRoutines = getEnabledConversationRoutines(parseJsonObject(otherChat.metadata));
        const candidate = otherRoutines[charId];
        if (candidate && !scheduleNeedsRefresh(candidate, now)) {
          inheritedRoutine = candidate;
          break;
        }
      }
      if (inheritedRoutine) {
        routines[charId] = inheritedRoutine;
        delete schedules[charId];
        inheritedAny = true;
      } else {
        needsRefresh = true;
      }
    } else if (!routine && schedule && scheduleNeedsRefresh(schedule, now)) {
      const otherChats = await getOtherConversationChats();
      let inheritedRoutine: ConversationRoutine | null = null;
      let inheritedSchedule: WeekSchedule | null = null;
      for (const otherChat of otherChats) {
        const otherMeta = parseJsonObject(otherChat.metadata);
        const otherRoutines = getEnabledConversationRoutines(otherMeta);
        const candidateRoutine = otherRoutines[charId];
        if (candidateRoutine && !scheduleNeedsRefresh(candidateRoutine, now)) {
          inheritedRoutine = candidateRoutine;
          break;
        }
        if (!inheritedSchedule) {
          const otherSchedules = getEnabledConversationSchedules(otherMeta);
          const candidateSchedule = otherSchedules[charId];
          if (candidateSchedule && !scheduleNeedsRefresh(candidateSchedule, now)) {
            inheritedSchedule = candidateSchedule;
          }
        }
      }
      if (inheritedRoutine) {
        routines[charId] = inheritedRoutine;
        delete schedules[charId];
        inheritedAny = true;
      } else if (inheritedSchedule) {
        schedules[charId] = inheritedSchedule;
        inheritedAny = true;
      } else {
        needsRefresh = true;
      }
    }
  }

  const statuses: ConversationStatusResult["statuses"] = {};
  const persistedCharacterIds: string[] = [];

  for (const charId of characterIds) {
    const routine = routines[charId];
    const schedule = schedules[charId];
    const profile = routine ?? schedule ?? null;
    const fallbackActivity = profile ? "scheduled" : "unknown (no schedule)";
    const availability = getAvailabilityDecision(profile, now, fallbackActivity);
    const availabilityExplanation = getAvailabilityExplanation(availability);

    const charRow = characterById.get(charId);
    const charData = parseJsonObject(charRow?.data);
    const charName = readString(charData.name).trim() || readString(charRow?.name).trim() || null;

    statuses[charId] = {
      name: charName,
      status: availability.status,
      activity: availability.activity,
      ...(schedule ? { schedule } : {}),
      ...(routine ? { routine } : {}),
      availability,
      availabilityExplanation,
    };

    if (!charRow) continue;

    const extensions = parseJsonObject(charData.extensions);
    const desired =
      availability.source === "fallback"
        ? {
            conversationStatus: undefined,
            conversationActivity: undefined,
            conversationStatusSource: undefined,
            conversationAvailabilityExplanation: undefined,
          }
        : {
            conversationStatus: availability.status,
            conversationActivity: availability.activity,
            conversationStatusSource: availability.source,
            conversationAvailabilityExplanation: availabilityExplanation.message,
          };

    const changed =
      !nullableEqual(extensions.conversationStatus, desired.conversationStatus) ||
      !nullableEqual(extensions.conversationActivity, desired.conversationActivity) ||
      !nullableEqual(extensions.conversationStatusSource, desired.conversationStatusSource) ||
      !nullableEqual(extensions.conversationAvailabilityExplanation, desired.conversationAvailabilityExplanation);

    if (changed) {
      await storage.update("characters", charId, characterExtensionsPatch(desired));
      persistedCharacterIds.push(charId);
    }
  }

  if (inheritedAny) {
    const nextMeta: Record<string, unknown> = {
      ...meta,
      conversationSchedulesEnabled: true,
      scheduleWeekStart: getMonday(now).toISOString(),
    };
    if (Object.keys(routines).length > 0) {
      nextMeta.characterRoutines = routines;
    }
    if (Object.keys(schedules).length > 0) {
      nextMeta.characterSchedules = schedules;
    } else if (hadLegacySchedules) {
      nextMeta.characterSchedules = null;
    } else {
      delete nextMeta.characterSchedules;
    }
    await storage.patchChatMetadata(chatId, nextMeta);
  }

  return { statuses, needsRefresh, persistedCharacterIds };
}

export function getConversationStatus(storage: StorageGateway, chatId: string): Promise<ConversationStatusResult> {
  let byChat = inFlightStatusRequests.get(storage);
  if (!byChat) {
    byChat = new Map();
    inFlightStatusRequests.set(storage, byChat);
  }

  const existing = byChat.get(chatId);
  if (existing) return existing;

  const promise = runGetConversationStatus(storage, chatId).finally(() => {
    if (byChat?.get(chatId) === promise) {
      byChat.delete(chatId);
    }
  });
  byChat.set(chatId, promise);
  return promise;
}

export async function checkConversationAutonomous(
  storage: StorageGateway,
  input: {
    chatId: string;
    userStatus?: AutonomousClientPresenceStatus;
    maxFollowups?: number;
  },
): Promise<AutonomousCheckResult> {
  const chat = await storage.get<JsonRecord>("chats", input.chatId);
  if (!chat) {
    return { shouldTrigger: false, characterIds: [], reason: "chat_not_found", inactivityMs: 0 };
  }

  const meta = parseJsonObject(chat.metadata);
  if (meta.autonomousMessages !== true) {
    return { shouldTrigger: false, characterIds: [], reason: "disabled", inactivityMs: 0 };
  }
  if (input.userStatus === "dnd") {
    return { shouldTrigger: false, characterIds: [], reason: "user_dnd", inactivityMs: 0 };
  }
  if (meta.sceneStatus === "active") {
    return { shouldTrigger: false, characterIds: [], reason: "scene_active", inactivityMs: 0 };
  }

  const { state, lastMessage } = await syncActivityFromTranscript(storage, input.chatId);
  const now = Date.now();

  if (state.generationInProgressSince !== null) {
    if (now - state.generationInProgressSince >= GENERATION_TIMEOUT_MS) {
      state.generationInProgressSince = null;
    } else {
      return { shouldTrigger: false, characterIds: [], reason: "generation_in_progress", inactivityMs: 0 };
    }
  }

  if (state.lastUserMessageAt === 0) {
    return { shouldTrigger: false, characterIds: [], reason: "waiting", inactivityMs: 0 };
  }

  const characterIds = [...new Set(parseJsonArray<string>(chat.characterIds).filter(Boolean))];
  const sceneBusySet = new Set(parseJsonArray<string>(meta.sceneBusyCharIds).filter(Boolean));
  const eligibleIds = characterIds.filter((id) => !sceneBusySet.has(id));
  if (eligibleIds.length === 0) {
    return { shouldTrigger: false, characterIds: [], reason: "waiting", inactivityMs: 0 };
  }

  const routines = getEnabledConversationRoutines(meta);
  const schedules = getEnabledConversationSchedules(meta);
  const hasSchedulesOrRoutines = Object.keys(routines).length > 0 || Object.keys(schedules).length > 0;

  const schedulelessIds = eligibleIds.filter((id) => !routines[id] && !schedules[id]);
  const characterById = new Map<string, JsonRecord>();
  if (schedulelessIds.length > 0) {
    const rows = await Promise.all(
      schedulelessIds.map((id) => storage.get<JsonRecord>("characters", id).catch(() => null)),
    );
    for (let i = 0; i < schedulelessIds.length; i += 1) {
      const row = rows[i];
      if (isRecord(row)) {
        characterById.set(schedulelessIds[i]!, row);
      }
    }
  }

  const nowDate = new Date(now);
  const effectiveUserStatus: AutonomousClientPresenceStatus =
    input.userStatus ?? state.clientPresence?.status ?? "active";
  const maxFollowups = clamp(Math.floor(input.maxFollowups ?? 3), 1, 3);
  const lastActivityAt = Math.max(state.lastUserMessageAt, state.lastAssistantMessageAt);
  const inactivityMs = Math.max(0, now - lastActivityAt);

  const candidates: Array<{
    id: string;
    decision: ConversationAvailabilityDecision;
    inactivityThresholdMinutes: number;
    talkativeness: number;
  }> = [];

  for (const id of eligibleIds) {
    const profile = routines[id] ?? schedules[id] ?? null;
    if (profile) {
      candidates.push({
        id,
        decision: getAvailabilityDecision(profile, nowDate),
        inactivityThresholdMinutes: profile.inactivityThresholdMinutes,
        talkativeness: profile.talkativeness,
      });
    } else {
      const talkativeness = readTalkativeness(characterById.get(id));
      candidates.push({
        id,
        decision: getAvailabilityDecision(null, nowDate),
        inactivityThresholdMinutes: schedulelessThresholdMinutes(talkativeness, effectiveUserStatus),
        talkativeness,
      });
    }
  }

  const ready: Array<{ id: string; score: number }> = [];
  for (const candidate of candidates) {
    const policy = getAvailabilityAutonomousPolicy(candidate.decision);
    if (!policy.canMessageFirst) continue;

    const autoEntry = state.autonomousMessages.get(candidate.id);
    const sentCount = autoEntry?.count ?? 0;
    if (sentCount >= maxFollowups) continue;

    const baseThresholdMs = candidate.inactivityThresholdMinutes * 60_000 * policy.inactivityThresholdMultiplier;
    const requiredMs = baseThresholdMs * 2 ** sentCount;
    const elapsedMs = Math.max(0, now - Math.max(lastActivityAt, autoEntry?.lastSentAt ?? 0));
    if (elapsedMs < requiredMs) continue;

    const score = candidate.talkativeness + (candidate.decision.status === "online" ? 20 : 0) - sentCount * 10;
    ready.push({ id: candidate.id, score });
  }

  if (ready.length > 0) {
    ready.sort((a, b) => b.score - a.score);
    return {
      shouldTrigger: true,
      characterIds: [ready[0]!.id],
      reason: "user_inactivity",
      inactivityMs,
    };
  }

  if (
    hasSchedulesOrRoutines &&
    lastMessage?.role === "user" &&
    state.generationInProgressSince === null &&
    inactivityMs >= FALLBACK_UNANSWERED_USER_MIN_MS
  ) {
    const fallbackCandidate = candidates.find((candidate) => {
      const policy = getAvailabilityAutonomousPolicy(candidate.decision);
      return policy.canMessageFirst;
    });
    if (fallbackCandidate) {
      return {
        shouldTrigger: true,
        characterIds: [fallbackCandidate.id],
        reason: "user_inactivity",
        inactivityMs,
      };
    }
  }

  return { shouldTrigger: false, characterIds: [], reason: "waiting", inactivityMs: 0 };
}

export async function getConversationBusyDelay(
  storage: StorageGateway,
  input: { chatId: string; characterId: string },
): Promise<BusyDelayResult> {
  const chat = await storage.get<JsonRecord>("chats", input.chatId);
  if (!chat) {
    return { delayMs: 0, status: "online", activity: "unknown" };
  }

  const meta = parseJsonObject(chat.metadata);
  const routines = getEnabledConversationRoutines(meta);
  const schedules = getEnabledConversationSchedules(meta);
  const profile = routines[input.characterId] ?? schedules[input.characterId] ?? null;
  const decision = getAvailabilityDecision(profile, new Date(), "unknown");

  return {
    delayMs: getAvailabilityResponseDelay(decision, profile),
    status: decision.status,
    activity: decision.activity,
  };
}

export async function checkConversationCharacterExchange(
  storage: StorageGateway,
  input: { chatId: string; lastSpeakerCharId: string },
): Promise<AutonomousCheckResult> {
  const chat = await storage.get<JsonRecord>("chats", input.chatId);
  if (!chat) {
    return { shouldTrigger: false, characterIds: [], reason: "chat_not_found", inactivityMs: 0 };
  }

  const meta = parseJsonObject(chat.metadata);
  if (meta.characterExchanges !== true) {
    return { shouldTrigger: false, characterIds: [], reason: "disabled", inactivityMs: 0 };
  }
  if (meta.sceneStatus === "active") {
    return { shouldTrigger: false, characterIds: [], reason: "scene_active", inactivityMs: 0 };
  }

  let state = getChatActivityState(input.chatId);
  if (!state) {
    state = (await syncActivityFromTranscript(storage, input.chatId)).state;
  }

  const now = Date.now();
  if (state.generationInProgressSince !== null) {
    if (now - state.generationInProgressSince >= GENERATION_TIMEOUT_MS) {
      state.generationInProgressSince = null;
    } else {
      return { shouldTrigger: false, characterIds: [], reason: "generation_in_progress", inactivityMs: 0 };
    }
  }

  const inactivityMs = state.lastUserMessageAt > 0 ? Math.max(0, now - state.lastUserMessageAt) : 0;
  if (state.lastUserMessageAt === 0 || inactivityMs < CHARACTER_EXCHANGE_MIN_INACTIVITY_MS) {
    return { shouldTrigger: false, characterIds: [], reason: "none", inactivityMs };
  }

  const characterIds = [...new Set(parseJsonArray<string>(chat.characterIds).filter(Boolean))];
  const sceneBusySet = new Set(parseJsonArray<string>(meta.sceneBusyCharIds).filter(Boolean));
  const eligibleIds = characterIds.filter((id) => id !== input.lastSpeakerCharId && !sceneBusySet.has(id));
  if (eligibleIds.length === 0) {
    return { shouldTrigger: false, characterIds: [], reason: "none", inactivityMs };
  }

  const routines = getEnabledConversationRoutines(meta);
  const schedules = getEnabledConversationSchedules(meta);

  const schedulelessIds = eligibleIds.filter((id) => !routines[id] && !schedules[id]);
  const characterById = new Map<string, JsonRecord>();
  if (schedulelessIds.length > 0) {
    const rows = await Promise.all(
      schedulelessIds.map((id) => storage.get<JsonRecord>("characters", id).catch(() => null)),
    );
    for (let i = 0; i < schedulelessIds.length; i += 1) {
      const row = rows[i];
      if (isRecord(row)) {
        characterById.set(schedulelessIds[i]!, row);
      }
    }
  }

  const nowDate = new Date(now);
  const candidates: Array<{ id: string; weight: number }> = [];

  for (const id of eligibleIds) {
    const profile = routines[id] ?? schedules[id] ?? null;
    const decision = getAvailabilityDecision(profile, nowDate);
    const policy = getAvailabilityAutonomousPolicy(decision);
    if (!policy.canJoinCharacterExchange) continue;
    const weight = profile ? profile.talkativeness : readTalkativeness(characterById.get(id));
    candidates.push({ id, weight });
  }

  if (candidates.length === 0) {
    return { shouldTrigger: false, characterIds: [], reason: "none", inactivityMs };
  }

  const picked = candidates[Math.floor(Math.random() * candidates.length)]!;
  if (Math.random() * 100 <= picked.weight) {
    return {
      shouldTrigger: true,
      characterIds: [picked.id],
      reason: "character_exchange",
      inactivityMs,
    };
  }

  return { shouldTrigger: false, characterIds: [], reason: "none", inactivityMs };
}

export function recordUserActivity(chatId: string, options?: { preserveGenerationInProgress?: boolean }): void {
  const now = Date.now();
  const existing = getChatActivityState(chatId);
  const state: ChatActivityState = existing ?? createEmptyActivityState();
  state.lastUserMessageAt = now;
  state.autonomousMessages.clear();
  if (!options?.preserveGenerationInProgress) {
    state.generationInProgressSince = null;
  }
  if (!existing) setChatActivityState(chatId, state);
}

export function recordAssistantActivity(chatId: string, characterId?: string): void {
  const state = getChatActivityState(chatId);
  if (!state) return;
  const now = Date.now();
  state.lastAssistantMessageAt = now;
  if (characterId) {
    const prev = state.autonomousMessages.get(characterId);
    state.autonomousMessages.set(characterId, {
      count: (prev?.count ?? 0) + 1,
      lastSentAt: now,
    });
  }
  state.generationInProgressSince = null;
}

export function markGenerationInProgress(chatId: string): number {
  const now = Date.now();
  const existing = getChatActivityState(chatId);
  const state: ChatActivityState = existing ?? createEmptyActivityState();
  state.generationInProgressSince = now;
  if (!existing) setChatActivityState(chatId, state);
  return now;
}

export function clearGenerationInProgress(chatId: string, startedAt?: number): void {
  const state = getChatActivityState(chatId);
  if (!state) return;
  if (startedAt == null || state.generationInProgressSince === startedAt) {
    state.generationInProgressSince = null;
  }
}

export function recordAutonomousClientPresence(
  chatId: string,
  status: AutonomousClientPresenceStatus = "active",
): void {
  const now = Date.now();
  const existing = getChatActivityState(chatId);
  const state: ChatActivityState = existing ?? createEmptyActivityState();
  state.clientPresence = { status, updatedAt: now };
  if (!existing) setChatActivityState(chatId, state);
}
