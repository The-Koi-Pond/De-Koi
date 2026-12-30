import type { TrackerState } from "../../../../engine/contracts/types/tracker-state";
import { coerceTrackerStateTextFields } from "../../../../engine/shared/tracker-state/tracker-state-text";
import { storageApi } from "../../../../shared/api/storage-api";
import { trackerSnapshotApi } from "../../../../shared/api/tracker-snapshot-api";

export type WorldState = TrackerState;

export interface WorldStateTarget {
  messageId: string;
  swipeIndex?: number;
}

export type WorldStatePatch = Partial<WorldState> & {
  messageId?: string;
  swipeIndex?: number;
  manual?: boolean;
  clearOverrides?: boolean;
  targetVisible?: boolean;
};

interface WorldStateRequestInit {
  signal?: AbortSignal;
}

interface NormalizedTarget {
  messageId: string;
  swipeIndex: number;
}

interface VisibleMessageContext {
  target: NormalizedTarget | null;
  activeTargetKeys: Set<string>;
}

interface ChatTrackerRecord {
  id?: string;
  gameState?: WorldState | null;
}

interface MessageTargetRow {
  id?: unknown;
  role?: unknown;
  activeSwipeIndex?: unknown;
  swipeIndex?: unknown;
  createdAt?: unknown;
}

const MANUAL_OVERRIDE_FIELDS = ["date", "time", "location", "weather", "temperature"] as const;
const VISIBLE_MESSAGE_LIMIT = 200;
const VISIBLE_MESSAGE_FIELDS = ["id", "role", "activeSwipeIndex", "swipeIndex", "createdAt"];

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("The operation was aborted.", "AbortError");
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeSwipeIndex(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.floor(value));
  }
  return 0;
}

function readTarget(value: unknown): NormalizedTarget | null {
  if (!isPlainObject(value) || !Object.prototype.hasOwnProperty.call(value, "messageId")) {
    return null;
  }
  if (typeof value.messageId !== "string") {
    return null;
  }
  return {
    messageId: value.messageId.trim(),
    swipeIndex: normalizeSwipeIndex(value.swipeIndex),
  };
}

function targetKey(target: NormalizedTarget): string {
  return `${target.messageId}\0${target.swipeIndex}`;
}

function targetsEqual(a: NormalizedTarget, b: NormalizedTarget): boolean {
  return a.messageId === b.messageId && a.swipeIndex === b.swipeIndex;
}

function normalizeManualOverrides(raw: unknown): Record<string, string> | null {
  if (!isPlainObject(raw)) return null;
  const normalized: Record<string, string> = {};
  for (const field of MANUAL_OVERRIDE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(raw, field)) continue;
    const value = raw[field];
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed.length > 0) {
        normalized[field] = trimmed;
      }
    }
  }
  return Object.keys(normalized).length > 0 ? normalized : null;
}

function applyManualOverrides(state: WorldState): WorldState {
  const overrides = normalizeManualOverrides(state.manualOverrides);
  if (!overrides) {
    return state.manualOverrides === undefined || state.manualOverrides === null
      ? state
      : { ...state, manualOverrides: null };
  }
  return {
    ...state,
    ...overrides,
    manualOverrides: overrides,
  };
}

function withTarget(state: WorldState, chatId: string, target: NormalizedTarget | null): WorldState {
  return {
    ...state,
    chatId: state.chatId || chatId,
    ...(target ? { messageId: target.messageId, swipeIndex: target.swipeIndex } : {}),
  };
}

function createEmptyWorldState(chatId: string): WorldState {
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
    manualOverrides: null,
    createdAt: "",
  };
}

async function readVisibleMessageContext(chatId: string, signal?: AbortSignal): Promise<VisibleMessageContext> {
  throwIfAborted(signal);
  const messages = await storageApi.listChatMessages<MessageTargetRow>(chatId, {
    limit: VISIBLE_MESSAGE_LIMIT,
    fields: VISIBLE_MESSAGE_FIELDS,
  });
  throwIfAborted(signal);

  const activeTargetKeys = new Set<string>();
  let latestTarget: NormalizedTarget | null = null;
  let latestCreatedAt: string | null = null;

  for (const message of messages ?? []) {
    if (!isPlainObject(message) || message.role !== "assistant" || typeof message.id !== "string") {
      continue;
    }
    const messageId = message.id.trim();
    if (!messageId) continue;

    const swipeIndex = normalizeSwipeIndex(message.activeSwipeIndex ?? message.swipeIndex);
    const candidate: NormalizedTarget = { messageId, swipeIndex };
    activeTargetKeys.add(targetKey(candidate));

    const createdAt = typeof message.createdAt === "string" ? message.createdAt.trim() : "";
    if (!latestTarget) {
      latestTarget = candidate;
      latestCreatedAt = createdAt || null;
      continue;
    }

    if (createdAt && latestCreatedAt) {
      if (createdAt.localeCompare(latestCreatedAt) >= 0) {
        latestTarget = candidate;
        latestCreatedAt = createdAt;
      }
    } else {
      latestTarget = candidate;
      latestCreatedAt = createdAt || latestCreatedAt;
    }
  }

  return {
    target: latestTarget,
    activeTargetKeys,
  };
}

async function resolveVisibleTarget(
  chatId: string,
  chatGameState: WorldState | null | undefined,
  signal?: AbortSignal,
): Promise<NormalizedTarget | null> {
  const visibleContext = await readVisibleMessageContext(chatId, signal);
  return visibleContext.target ?? readTarget(chatGameState);
}

function canUseChatTrackerStateFallback(
  state: WorldState,
  target: NormalizedTarget | null,
  requestedTarget: NormalizedTarget | null,
  activeTargetKeys: ReadonlySet<string> | null,
): boolean {
  if (!target) return true;
  const stateTarget = readTarget(state);
  if (!stateTarget || !stateTarget.messageId) return true;
  if (requestedTarget) {
    return targetsEqual(stateTarget, requestedTarget);
  }
  if (targetsEqual(stateTarget, target)) return true;
  return activeTargetKeys?.has(targetKey(stateTarget)) ?? false;
}

async function canPersistChatTrackerState(
  chatId: string,
  requestedTarget: NormalizedTarget | null,
  signal?: AbortSignal,
): Promise<boolean> {
  if (!requestedTarget) return true;
  const visibleContext = await readVisibleMessageContext(chatId, signal);
  if (!visibleContext.target) return true;
  return targetsEqual(visibleContext.target, requestedTarget);
}

async function getWorldState(
  chatId: string,
  target: WorldStateTarget,
  init?: WorldStateRequestInit,
): Promise<WorldState | null>;
async function getWorldState(chatId: string, init?: WorldStateRequestInit): Promise<WorldState | null>;
async function getWorldState(
  chatId: string,
  targetOrInit?: WorldStateTarget | WorldStateRequestInit,
  maybeInit?: WorldStateRequestInit,
): Promise<WorldState | null> {
  const requestedTarget = readTarget(targetOrInit);
  const init = requestedTarget ? maybeInit : (targetOrInit as WorldStateRequestInit | undefined);
  const signal = init?.signal;

  throwIfAborted(signal);

  const chat = await storageApi.get<ChatTrackerRecord>("chats", chatId);
  throwIfAborted(signal);

  const visibleContext = requestedTarget ? null : await readVisibleMessageContext(chatId, signal);
  const chatGameState = isPlainObject(chat?.gameState) ? (chat.gameState as WorldState) : null;
  const target = requestedTarget ?? visibleContext?.target ?? readTarget(chatGameState);

  if (target) {
    const snapshot = await trackerSnapshotApi.get(chatId, target);
    throwIfAborted(signal);
    if (snapshot) {
      return applyManualOverrides(snapshot);
    }
  }

  if (
    chatGameState &&
    canUseChatTrackerStateFallback(chatGameState, target, requestedTarget, visibleContext?.activeTargetKeys ?? null)
  ) {
    return applyManualOverrides(withTarget(chatGameState, chatId, target));
  }

  if (!requestedTarget && target) {
    const latestSnapshot = await trackerSnapshotApi.latest(chatId);
    throwIfAborted(signal);
    if (latestSnapshot) {
      return applyManualOverrides(withTarget(latestSnapshot, chatId, target));
    }
  }

  return null;
}

async function patchWorldState(
  chatId: string,
  patch: WorldStatePatch,
  init?: WorldStateRequestInit,
): Promise<WorldState> {
  const signal = init?.signal;
  throwIfAborted(signal);

  const requestedTarget = readTarget(patch);
  const manual = patch.manual === true;
  const clearOverrides = patch.clearOverrides === true;
  const targetVisible = patch.targetVisible !== false;

  const cleanPatch: Partial<WorldState> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (
      value === undefined ||
      key === "messageId" ||
      key === "swipeIndex" ||
      key === "manual" ||
      key === "clearOverrides" ||
      key === "targetVisible"
    ) {
      continue;
    }
    (cleanPatch as Record<string, unknown>)[key] = value;
  }
  Object.assign(cleanPatch, coerceTrackerStateTextFields(cleanPatch));

  const chat = await storageApi.get<ChatTrackerRecord>("chats", chatId);
  throwIfAborted(signal);

  const chatGameState = isPlainObject(chat?.gameState) ? (chat.gameState as WorldState) : null;
  const target =
    requestedTarget ??
    (targetVisible ? await resolveVisibleTarget(chatId, chatGameState, signal) : null) ??
    (manual ? { messageId: "", swipeIndex: 0 } : null);

  let existingSnapshot: WorldState | null = null;
  if (target) {
    existingSnapshot = await trackerSnapshotApi.get(chatId, target);
    throwIfAborted(signal);
  }

  let latestSnapshot: WorldState | null = null;
  if (!existingSnapshot) {
    latestSnapshot = await trackerSnapshotApi.latest(chatId);
    throwIfAborted(signal);
  }

  const base = existingSnapshot ?? latestSnapshot ?? chatGameState ?? createEmptyWorldState(chatId);
  const existingOverrides = normalizeManualOverrides(base.manualOverrides);

  let nextManualOverrides: Record<string, string> | null;
  if (clearOverrides) {
    nextManualOverrides = null;
  } else if (manual) {
    const updatedOverrides: Record<string, string> = { ...(existingOverrides ?? {}) };
    for (const field of MANUAL_OVERRIDE_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(cleanPatch, field)) continue;
      const value = cleanPatch[field];
      if (typeof value === "string" && value.trim().length > 0) {
        updatedOverrides[field] = value.trim();
      } else {
        delete updatedOverrides[field];
      }
    }
    nextManualOverrides = Object.keys(updatedOverrides).length > 0 ? updatedOverrides : null;
  } else {
    nextManualOverrides = existingOverrides;
  }

  const next = applyManualOverrides({
    ...base,
    ...cleanPatch,
    chatId,
    ...(target ? { messageId: target.messageId, swipeIndex: target.swipeIndex } : {}),
    ...(target && !existingSnapshot ? { id: "", committed: false, createdAt: new Date().toISOString() } : {}),
    manualOverrides: nextManualOverrides,
  });

  let saved: WorldState | null = null;
  if (target) {
    saved = await trackerSnapshotApi.save(chatId, next);
    throwIfAborted(signal);
  }

  const finalState = applyManualOverrides(saved ?? next);
  if (await canPersistChatTrackerState(chatId, requestedTarget, signal)) {
    await storageApi.update("chats", chatId, { gameState: finalState });
    throwIfAborted(signal);
  }

  return finalState;
}

export const worldStateApi = {
  get: getWorldState,
  patch: patchWorldState,
};
