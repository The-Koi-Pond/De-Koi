import type { StorageGateway, TrackerSnapshotSelectionQuery } from "../../capabilities/storage";
import type { AgentResult } from "../../contracts/types/agent";
import type {
  CharacterStat,
  CustomTrackerField,
  InventoryItem,
  TrackerState,
} from "../../contracts/types/tracker-state";
import {
  applyQuestUpdatesToPlayerStats,
  clonePlayerStats,
  mergeCustomTrackerFieldsFromAgent,
  parseCustomTrackerField,
  parseInventoryItem,
  parseStat,
} from "../../shared/tracker-state/player-stats";
import { preserveTrackerCharacterUiFields } from "../generate-route-utils";
import { loadPersonaSnapshotForChat } from "../persona-snapshot";
import {
  boolish,
  isRecord,
  nowIso,
  parseRecord,
  readNonNegativeInteger,
  readString,
  type JsonRecord,
} from "../runtime-records";
import { worldStatePatchFromAgentData } from "../world-state-agent-result";
import { normalizeTrackerSnapshot, parsePresentCharacters, WORLD_STATE_FIELDS } from "./normalize";

export interface TrackerSnapshotTurnTarget {
  messageId: string;
  swipeIndex: number;
}

export type TrackerSnapshotSelectionOptions = TrackerSnapshotSelectionQuery;

export interface TrackerSnapshotReadContext {
  chatId: string;
  rows: JsonRecord[];
}

export interface TrackerSnapshotMessageRebase {
  sourceMessageId: string;
  targetMessageId: string;
  role?: unknown;
  activeSwipeIndex?: unknown;
  swipeIndex?: unknown;
  swipeCount?: unknown;
}

export type TrackerSnapshotSavedHook = (payload: {
  chatId: string;
  chat: JsonRecord | null;
  snapshot: TrackerState;
}) => void | Promise<void>;

export interface PersistTrackerSnapshotOptions {
  baseSnapshot?: TrackerState | null;
  sourceText?: string | null;
  onSavedSnapshot?: TrackerSnapshotSavedHook;
  autoRemoveFullyCompletedQuests?: boolean;
}

function targetKey(target: TrackerSnapshotTurnTarget): string {
  return `${target.messageId}\u0000${target.swipeIndex}`;
}

function parseStrictTarget(target: unknown): TrackerSnapshotTurnTarget | null {
  if (!isRecord(target) || typeof target.messageId !== "string") return null;
  const trimmed = target.messageId.trim();
  if (target.messageId.length > 0 && trimmed.length === 0) return null;
  return {
    messageId: trimmed,
    swipeIndex: readNonNegativeInteger(target.swipeIndex, 0),
  };
}

function rowTarget(row: JsonRecord): TrackerSnapshotTurnTarget {
  return {
    messageId: readString(row.messageId).trim(),
    swipeIndex: readNonNegativeInteger(row.swipeIndex, 0),
  };
}

function newestFirstRows(rows: readonly JsonRecord[]): JsonRecord[] {
  return [...rows].sort((a, b) => readString(b.createdAt).localeCompare(readString(a.createdAt)));
}

export function trackerSnapshotTargetFromMessage(message: unknown): TrackerSnapshotTurnTarget | null {
  if (!isRecord(message)) return null;
  const messageId = readString(message.id).trim();
  if (!messageId) return null;
  const rawSwipeCount = Array.isArray(message.swipes) ? message.swipes.length : message.swipeCount;
  const swipeCount = readNonNegativeInteger(rawSwipeCount, 1);
  const fallbackSwipeIndex = Math.max(0, swipeCount - 1);
  const swipeIndex = readNonNegativeInteger(message.activeSwipeIndex, fallbackSwipeIndex);
  return { messageId, swipeIndex };
}

export function resolveVisibleTrackerStateFallbackMessageIds(
  messages: ReadonlyArray<{ role?: unknown; id?: unknown; activeSwipeIndex?: unknown; swipeIndex?: unknown }>,
): TrackerSnapshotTurnTarget[] {
  const targets = new Map<string, TrackerSnapshotTurnTarget>();
  const addTarget = (target: TrackerSnapshotTurnTarget) => {
    targets.set(targetKey(target), target);
  };
  addTarget({ messageId: "", swipeIndex: 0 });
  for (const message of messages) {
    if (!isRecord(message) || message.role !== "assistant" || typeof message.id !== "string") continue;
    const messageId = message.id.trim();
    if (!messageId) continue;
    addTarget({
      messageId,
      swipeIndex: readNonNegativeInteger(message.activeSwipeIndex ?? message.swipeIndex, 0),
    });
  }
  return Array.from(targets.values());
}

export async function createTrackerSnapshotReadContext(
  storage: StorageGateway,
  chatId: string,
): Promise<TrackerSnapshotReadContext> {
  const rows = await storage.list<unknown>("game-state-snapshots", {
    filters: { chatId, kind: "tracker" },
    orderBy: "createdAt",
    descending: true,
  });
  return {
    chatId,
    rows: rows.filter((row): row is JsonRecord => isRecord(row) && typeof row.messageId === "string"),
  };
}

export async function getTrackerSnapshotForTarget(
  storage: StorageGateway,
  chatId: string,
  target: TrackerSnapshotTurnTarget | null | undefined,
  context?: TrackerSnapshotReadContext,
): Promise<TrackerState | null> {
  const normalized = parseStrictTarget(target);
  if (!normalized) return null;
  if (!context && typeof storage.getTrackerSnapshot === "function") {
    const row = await storage.getTrackerSnapshot(chatId, normalized);
    return row ? normalizeTrackerSnapshot(row, chatId, normalized) : null;
  }

  const rows = newestFirstRows(context ? context.rows : (await createTrackerSnapshotReadContext(storage, chatId)).rows);
  const match = rows.find((row) => {
    const candidate = rowTarget(row);
    return candidate.messageId === normalized.messageId && candidate.swipeIndex === normalized.swipeIndex;
  });
  return match ? normalizeTrackerSnapshot(match, chatId, normalized) : null;
}

export async function selectTrackerSnapshotForGeneration(
  storage: StorageGateway,
  chatId: string,
  options?: TrackerSnapshotSelectionOptions,
  context?: TrackerSnapshotReadContext,
): Promise<TrackerState | null> {
  if (!context && typeof storage.selectTrackerSnapshot === "function") {
    const row = await storage.selectTrackerSnapshot(chatId, options ?? {});
    return row ? normalizeTrackerSnapshot(row, chatId) : null;
  }

  const rows = newestFirstRows(context ? context.rows : (await createTrackerSnapshotReadContext(storage, chatId)).rows);

  if (options?.preferLatestVisible) {
    const anchor = parseStrictTarget(options.visibleAnchor);
    if (anchor?.messageId) {
      const anchorMatch = rows.find((row) => {
        const candidate = rowTarget(row);
        return candidate.messageId === anchor.messageId && candidate.swipeIndex === anchor.swipeIndex;
      });
      if (anchorMatch) return normalizeTrackerSnapshot(anchorMatch, chatId, anchor);
    }
  }

  const rawFallbackTargets = Array.isArray(options?.fallbackTargets) ? options.fallbackTargets : [];
  const validFallbackTargets = rawFallbackTargets
    .map(parseStrictTarget)
    .filter((entry): entry is TrackerSnapshotTurnTarget => entry !== null);
  const fallbackTargetKeys =
    validFallbackTargets.length > 0 ? new Set(validFallbackTargets.map((target) => targetKey(target))) : null;
  const excludeMessageId = readString(options?.excludeMessageId).trim();

  const eligible = rows.filter((row) => {
    const candidate = rowTarget(row);
    if (excludeMessageId && candidate.messageId === excludeMessageId) return false;
    if (fallbackTargetKeys) {
      return fallbackTargetKeys.has(targetKey(candidate));
    }
    return true;
  });

  if (eligible.length === 0) return null;
  const committed = eligible.find((row) => boolish(row.committed, false));
  return normalizeTrackerSnapshot(committed ?? eligible[0], chatId);
}

export async function commitTrackerSnapshotForTarget(
  storage: StorageGateway,
  chatId: string,
  target: TrackerSnapshotTurnTarget | null | undefined,
): Promise<TrackerState | null> {
  const normalized = parseStrictTarget(target);
  if (!normalized) return null;
  const existing = await getTrackerSnapshotForTarget(storage, chatId, normalized);
  if (!existing) return null;
  if (existing.committed === true) return existing;

  const next: TrackerState = { ...existing, committed: true };
  const saved = await storage.saveTrackerSnapshot(chatId, next as unknown as Record<string, unknown>);
  return normalizeTrackerSnapshot(saved ?? next, chatId, normalized);
}

export async function copyTrackerSnapshotsForRebasedMessages(
  storage: StorageGateway,
  sourceChatId: string,
  targetChatId: string,
  messages: readonly TrackerSnapshotMessageRebase[],
): Promise<TrackerState | null> {
  const messageIdMap = new Map<string, string>();
  const activeAssistantTargetKeys = new Set<string>();

  for (const message of messages) {
    if (!isRecord(message)) continue;
    const sourceId = readString(message.sourceMessageId).trim();
    const targetId = readString(message.targetMessageId).trim();
    if (!sourceId || !targetId) continue;
    messageIdMap.set(sourceId, targetId);
    if (message.role === "assistant") {
      const activeTarget = trackerSnapshotTargetFromMessage({
        id: targetId,
        activeSwipeIndex: message.activeSwipeIndex ?? message.swipeIndex,
        swipeCount: message.swipeCount,
      });
      if (activeTarget) activeAssistantTargetKeys.add(targetKey(activeTarget));
    }
  }

  if (messageIdMap.size === 0) return null;

  const { rows } = await createTrackerSnapshotReadContext(storage, sourceChatId);
  const matchingRows = rows.filter((row) => messageIdMap.has(readString(row.messageId).trim()));
  if (matchingRows.length === 0) return null;

  const copiedRows: JsonRecord[] = [];
  for (const row of matchingRows) {
    const sourceMessageId = readString(row.messageId).trim();
    const rebasedMessageId = messageIdMap.get(sourceMessageId);
    if (!rebasedMessageId) continue;
    if (sourceChatId === targetChatId && sourceMessageId === rebasedMessageId) continue;

    const { id: _strippedId, ...rest } = row;
    const payload: JsonRecord = {
      ...rest,
      chatId: targetChatId,
      messageId: rebasedMessageId,
      kind: "tracker",
    };

    try {
      const created = await storage.create<unknown>("game-state-snapshots", payload);
      copiedRows.push(isRecord(created) ? { ...payload, ...created } : payload);
    } catch (error) {
      console.warn("[tracker-snapshots] failed to copy rebased tracker snapshot", error);
    }
  }

  if (copiedRows.length === 0) return null;

  const newestActiveAssistant = newestFirstRows(copiedRows).find((row) =>
    activeAssistantTargetKeys.has(targetKey(rowTarget(row))),
  );
  return newestActiveAssistant ? normalizeTrackerSnapshot(newestActiveAssistant, targetChatId) : null;
}

function isWorldStateResult(result: AgentResult): boolean {
  return result.agentType === "world-state" || result.type === "game_state_update";
}

function isCharacterTrackerResult(result: AgentResult): boolean {
  return result.agentType === "character-tracker" || result.type === "character_tracker_update";
}

function isPersonaStatsResult(result: AgentResult): boolean {
  return result.agentType === "persona-stats" || result.type === "persona_stats_update";
}

function isCustomTrackerResult(result: AgentResult): boolean {
  return result.agentType === "custom-tracker" || result.type === "custom_tracker_update";
}

function isQuestResult(result: AgentResult): boolean {
  return result.agentType === "quest" || result.type === "quest_update";
}

export async function persistTrackerSnapshotForTurn(
  storage: StorageGateway,
  chatId: string,
  target: TrackerSnapshotTurnTarget | null | undefined,
  results: readonly AgentResult[],
  options?: PersistTrackerSnapshotOptions,
): Promise<TrackerState | null> {
  const trimmedMessageId = readString(target?.messageId).trim();
  if (!trimmedMessageId || results.length === 0) return null;

  const normalizedTarget: TrackerSnapshotTurnTarget = {
    messageId: trimmedMessageId,
    swipeIndex: readNonNegativeInteger(target?.swipeIndex, 0),
  };

  const hasCharacterTracker = results.some(
    (result) => isRecord(result) && result.success && isCharacterTrackerResult(result),
  );
  const existing = await getTrackerSnapshotForTarget(storage, chatId, normalizedTarget);
  const needsChat = (!existing && !options?.baseSnapshot) || hasCharacterTracker || Boolean(options?.onSavedSnapshot);
  const rawChat = needsChat ? await storage.get<unknown>("chats", chatId).catch(() => null) : null;
  const chat = isRecord(rawChat) ? rawChat : null;
  const persona = hasCharacterTracker ? await loadPersonaSnapshotForChat(storage, chat) : null;

  const baseline = normalizeTrackerSnapshot(
    existing ?? options?.baseSnapshot ?? chat?.gameState ?? null,
    chatId,
    normalizedTarget,
  );
  const nextState: TrackerState = existing
    ? { ...baseline }
    : { ...baseline, id: "", committed: false, createdAt: nowIso() };

  let changed = false;

  for (const result of results) {
    if (!isRecord(result) || !result.success) continue;

    if (isWorldStateResult(result)) {
      const patch = worldStatePatchFromAgentData(result.data, {
        allowFreeform: result.agentType === "world-state",
        sourceText: options?.sourceText,
        previousWorldState: nextState,
      });
      if (patch && Object.keys(patch).length > 0) {
        for (const field of WORLD_STATE_FIELDS) {
          if (!Object.prototype.hasOwnProperty.call(patch, field)) continue;
          const override = nextState.manualOverrides?.[field]?.trim();
          nextState[field] = override || patch[field] || null;
        }
        changed = true;
      }
      continue;
    }

    if (isCharacterTrackerResult(result)) {
      const data = parseRecord(result.data);
      if (Array.isArray(data.presentCharacters)) {
        const parsedCharacters = parsePresentCharacters(data.presentCharacters, persona);
        preserveTrackerCharacterUiFields(
          parsedCharacters as unknown as Array<Record<string, unknown>>,
          nextState.presentCharacters as unknown as Array<Record<string, unknown>>,
        );
        nextState.presentCharacters = parsedCharacters;
        changed = true;
      }
      continue;
    }

    if (isPersonaStatsResult(result)) {
      const data = parseRecord(result.data);
      const status = readString(data.status).trim();
      const inventory = Array.isArray(data.inventory)
        ? data.inventory.map(parseInventoryItem).filter((item): item is InventoryItem => item !== null)
        : [];
      const personaStats = Array.isArray(data.personaStats)
        ? data.personaStats.map(parseStat).filter((stat): stat is CharacterStat => stat !== null)
        : [];

      if (status || inventory.length > 0) {
        const playerStats = clonePlayerStats(nextState.playerStats);
        if (status) playerStats.status = status;
        if (inventory.length > 0) playerStats.inventory = inventory;
        nextState.playerStats = playerStats;
        changed = true;
      }
      if (personaStats.length > 0) {
        nextState.personaStats = personaStats;
        changed = true;
      }
      continue;
    }

    if (isCustomTrackerResult(result)) {
      const data = parseRecord(result.data);
      if (Array.isArray(data.fields)) {
        const incomingFields = data.fields
          .map(parseCustomTrackerField)
          .filter((field): field is CustomTrackerField => field !== null);
        if (incomingFields.length > 0) {
          const playerStats = clonePlayerStats(nextState.playerStats);
          playerStats.customTrackerFields = mergeCustomTrackerFieldsFromAgent(
            playerStats.customTrackerFields,
            incomingFields,
          );
          nextState.playerStats = playerStats;
          changed = true;
        }
      }
      continue;
    }

    if (isQuestResult(result)) {
      const data = parseRecord(result.data);
      const rawUpdates = Array.isArray(data.updates) ? data.updates : Array.isArray(result.data) ? result.data : null;
      if (rawUpdates) {
        const questResult = applyQuestUpdatesToPlayerStats(nextState.playerStats, rawUpdates, {
          autoRemoveFullyCompleted: options?.autoRemoveFullyCompletedQuests === true,
        });
        if (questResult.changed) {
          nextState.playerStats = questResult.playerStats;
          changed = true;
        }
      }
    }
  }

  if (!changed) return null;

  const snapshotToSave = normalizeTrackerSnapshot(nextState, chatId, normalizedTarget);
  const savedRaw = await storage.saveTrackerSnapshot(chatId, snapshotToSave as unknown as Record<string, unknown>);
  const saved = normalizeTrackerSnapshot(savedRaw ?? snapshotToSave, chatId, normalizedTarget);
  await storage.update("chats", chatId, { gameState: saved });
  if (options?.onSavedSnapshot) {
    await options.onSavedSnapshot({ chatId, chat, snapshot: saved });
  }
  return saved;
}
