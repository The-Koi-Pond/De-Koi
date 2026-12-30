import type { StorageGateway } from "../capabilities/storage";
import { LIMITS } from "../contracts/constants/defaults";
import type {
  ActivationCondition,
  LorebookActivationTrace,
  LorebookActivationTraceEntry,
  LorebookActivationTraceReason,
  LorebookEntry,
  LorebookEntryTimingState,
  LorebookFilterMode,
  LorebookMatchingSource,
  LorebookRole,
  LorebookSchedule,
  SelectiveLogic,
} from "../contracts/types/lorebook";
import {
  lorebookAppliesToContext as lorebookAppliesToActiveScopeContext,
  resolveActiveLorebookScopeReason,
  type ActiveLorebookScopeLorebook,
} from "../generation-core/lorebooks/active-lorebook-scope";
import {
  entryInclusionGroups,
  hintForTraceReason,
  scanForActivatedEntriesWithTrace,
  updateTimingStatesForScan,
  type ActivatedEntry,
  type EntryTimingState,
  type ScanMessage,
  type TrackerStateForScanning,
} from "../generation-core/lorebooks/keyword-scanner";
import { processActivatedEntries, type LorebookContentResolver } from "../generation-core/lorebooks/prompt-injector";
import {
  boolish,
  hiddenFromAi,
  isRecord,
  parseArray,
  parseRecord,
  readNonNegativeInteger,
  readNumber,
  readString,
  stringArray,
  type JsonRecord,
} from "./runtime-records";

export interface LorebookActivationCharacterContext {
  id: string;
  name?: string;
  description?: string;
  personality?: string;
  scenario?: string;
  tags?: string[];
}

export interface LorebookActivationPersonaContext {
  id?: string;
  name?: string;
  description?: string;
  tags?: string[];
}

export interface BudgetSkippedLorebookEntry {
  id: string;
  lorebookId: string;
  name: string;
  matchedKeys: string[];
  order: number;
  constant: boolean;
  estimatedTokens: number;
  budgetScope: "lorebook" | "chat" | "both";
}

export interface LorebookSemanticScanStatus {
  status: "not_applicable" | "missing_embedding_source" | "unavailable" | "empty_query" | "ready" | "failed";
  eligibleEntries: number;
  connectionId: string | null;
  model: string | null;
  reason?: string;
}

export interface ActiveLorebookIncludedPositions {
  worldInfoBefore: boolean;
  worldInfoAfter: boolean;
  depth?: boolean;
}

export interface ActiveLorebookScannerInput {
  storage: StorageGateway;
  chat: JsonRecord;
  characters: LorebookActivationCharacterContext[];
  persona: LorebookActivationPersonaContext | null;
  storedMessages: JsonRecord[];
  request?: JsonRecord;
  latestUserInput?: string;
  embeddingSource?: {
    embed(
      texts: string[],
      request?: { connectionId?: string | null; model?: string | null },
    ): Promise<number[][] | null>;
  } | null;
  includedPositions?: ActiveLorebookIncludedPositions;
  generationTriggers?: string[];
  ignoreTiming?: boolean;
  contentResolver?: LorebookContentResolver;
  random?: () => number;
}

export interface ActiveLorebookScannerResult {
  activatedEntries: ActivatedEntry[];
  entriesForTiming: LorebookEntry[];
  processedLore: ReturnType<typeof processActivatedEntries>;
  lorebookTimingStates: Record<string, LorebookEntryTimingState> | null;
  lorebookEntryStateOverrides: Record<string, { ephemeral?: number | null; enabled?: boolean }> | null;
  budgetSkippedLorebookEntries: BudgetSkippedLorebookEntry[];
  activationTrace: LorebookActivationTrace;
  semanticStatus: LorebookSemanticScanStatus;
}

interface MaterializedEntryRecord {
  entry: LorebookEntry;
  folderDisabled: boolean;
}

interface MaterializedLorebookBatch {
  records: MaterializedEntryRecord[];
}

const BATCH_CACHE_MAX_SIZE = 8;
const batchCacheByStorage = new WeakMap<StorageGateway, Map<string, MaterializedLorebookBatch>>();

const VALID_SELECTIVE_LOGICS = new Set<SelectiveLogic>(["and", "and_all", "or", "not", "not_all"]);
const VALID_FILTER_MODES = new Set<LorebookFilterMode>(["any", "include", "exclude"]);
const VALID_ROLES = new Set<LorebookRole>(["system", "user", "assistant"]);
const VALID_CONDITION_OPERATORS = new Set<ActivationCondition["operator"]>([
  "equals",
  "not_equals",
  "contains",
  "not_contains",
  "gt",
  "lt",
]);

function fnv1a32(input: string, seed: number): number {
  let hash = seed >>> 0;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function stableJsonStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "undefined";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJsonStringify(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableJsonStringify(record[key])}`).join(",")}}`;
}

function computeBatchCacheKey(lorebooks: JsonRecord[], rows: JsonRecord[], folders: JsonRecord[]): string {
  const serialized = stableJsonStringify({ lorebooks, rows, folders });
  const h1 = fnv1a32(serialized, 0x811c9dc5).toString(16).padStart(8, "0");
  const h2 = fnv1a32(serialized, 0x9e3779b9).toString(16).padStart(8, "0");
  return `${serialized.length}:${h1}:${h2}`;
}

function getCachedBatch(storage: StorageGateway, key: string): MaterializedLorebookBatch | null {
  const cache = batchCacheByStorage.get(storage);
  if (!cache) return null;
  const hit = cache.get(key);
  if (!hit) return null;
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

function setCachedBatch(storage: StorageGateway, key: string, value: MaterializedLorebookBatch): void {
  let cache = batchCacheByStorage.get(storage);
  if (!cache) {
    cache = new Map<string, MaterializedLorebookBatch>();
    batchCacheByStorage.set(storage, cache);
  }
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= BATCH_CACHE_MAX_SIZE) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, value);
}

function normalizeSelectiveLogic(value: unknown): SelectiveLogic {
  const text = readString(value).trim().toLowerCase() as SelectiveLogic;
  return VALID_SELECTIVE_LOGICS.has(text) ? text : "and";
}

function normalizeFilterMode(value: unknown): LorebookFilterMode {
  const text = readString(value).trim().toLowerCase() as LorebookFilterMode;
  return VALID_FILTER_MODES.has(text) ? text : "any";
}

function normalizeRole(value: unknown): LorebookRole {
  const text = readString(value).trim().toLowerCase() as LorebookRole;
  return VALID_ROLES.has(text) ? text : "system";
}

function readNullableNonNegativeInteger(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = readNumber(value, NaN);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

function readNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = readNumber(value, NaN);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseActivationConditions(value: unknown): ActivationCondition[] {
  const items = parseArray(value);
  const conditions: ActivationCondition[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const field = readString(item.field).trim();
    const operator = readString(item.operator).trim() as ActivationCondition["operator"];
    const condValue = readString(item.value);
    if (!field || !VALID_CONDITION_OPERATORS.has(operator)) continue;
    conditions.push({ field, operator, value: condValue });
  }
  return conditions;
}

function parseSchedule(value: unknown): LorebookSchedule | null {
  if (!value) return null;
  const record = parseRecord(value);
  const activeTimes = stringArray(record.activeTimes);
  const activeDates = stringArray(record.activeDates);
  const activeLocations = stringArray(record.activeLocations);
  if (activeTimes.length === 0 && activeDates.length === 0 && activeLocations.length === 0) {
    return null;
  }
  return { activeTimes, activeDates, activeLocations };
}

function parseEmbeddingVector(value: unknown): number[] | null {
  const raw = Array.isArray(value) ? value : typeof value === "string" && value.trim() ? parseArray(value) : null;
  if (!raw || raw.length === 0) return null;
  const vector = raw.filter((item): item is number => typeof item === "number" && Number.isFinite(item));
  return vector.length > 0 ? vector : null;
}

function resolveLorebookScanDepth(book: JsonRecord | undefined): number {
  const explicit = readNullableNonNegativeInteger(book?.scanDepth);
  return explicit !== null ? explicit : LIMITS.LOREBOOK_DEFAULT_SCAN_DEPTH;
}

function normalizeLorebookEntry(row: JsonRecord, book: JsonRecord | undefined): LorebookEntry {
  const lorebookId = readString(row.lorebookId, readString(book?.id));
  const entryScanDepth = readNullableNonNegativeInteger(row.scanDepth);
  const inheritedScanDepth = resolveLorebookScanDepth(book);
  const rawSortOrder = readNullableNumber(row.sortOrder);

  return {
    id: readString(row.id),
    lorebookId,
    name: readString(row.name),
    content: readString(row.content),
    description: readString(row.description),
    sourceChatId: readString(row.sourceChatId).trim() || null,
    sourceMessageId: readString(row.sourceMessageId).trim() || null,
    keys: stringArray(row.keys),
    secondaryKeys: stringArray(row.secondaryKeys),
    enabled: boolish(row.enabled, true),
    constant: boolish(row.constant, false),
    selective: boolish(row.selective, false),
    selectiveLogic: normalizeSelectiveLogic(row.selectiveLogic),
    probability: readNullableNumber(row.probability),
    scanDepth: entryScanDepth !== null ? entryScanDepth : inheritedScanDepth,
    matchWholeWords: boolish(row.matchWholeWords, false),
    caseSensitive: boolish(row.caseSensitive, false),
    useRegex: boolish(row.useRegex, false),
    characterFilterMode: normalizeFilterMode(row.characterFilterMode),
    characterFilterIds: stringArray(row.characterFilterIds),
    characterTagFilterMode: normalizeFilterMode(row.characterTagFilterMode),
    characterTagFilters: stringArray(row.characterTagFilters),
    generationTriggerFilterMode: normalizeFilterMode(row.generationTriggerFilterMode),
    generationTriggerFilters: stringArray(row.generationTriggerFilters),
    additionalMatchingSources: stringArray(row.additionalMatchingSources) as LorebookMatchingSource[],
    position: readNumber(row.position, 0),
    depth: readNonNegativeInteger(row.depth, 4),
    order: readNumber(row.order ?? row.sortOrder ?? row.injectionOrder, 100),
    ...(rawSortOrder !== null ? { sortOrder: rawSortOrder } : {}),
    role: normalizeRole(row.role),
    sticky: readNullableNonNegativeInteger(row.sticky),
    cooldown: readNullableNonNegativeInteger(row.cooldown),
    delay: readNullableNonNegativeInteger(row.delay),
    ephemeral: readNullableNonNegativeInteger(row.ephemeral),
    preventRecursion: boolish(row.preventRecursion, false),
    excludeRecursion: boolish(row.excludeRecursion, false),
    delayUntilRecursion: boolish(row.delayUntilRecursion, false),
    group: readString(row.group),
    groupWeight: readNullableNumber(row.groupWeight),
    groupOverride: boolish(row.groupOverride, false),
    useGroupScoring: boolish(row.useGroupScoring, false),
    folderId: readString(row.folderId).trim() || null,
    locked: boolish(row.locked, false),
    excludeFromVectorization:
      boolish(row.excludeFromVectorization, false) || boolish(book?.excludeFromVectorization, false),
    tag: readString(row.tag),
    relationships: parseRecord(row.relationships) as Record<string, string>,
    dynamicState: parseRecord(row.dynamicState),
    activationConditions: parseActivationConditions(row.activationConditions),
    schedule: parseSchedule(row.schedule),
    embedding: parseEmbeddingVector(row.embedding),
    embeddingModel: readString(row.embeddingModel).trim() || null,
    embeddingConnectionId: readString(row.embeddingConnectionId).trim() || null,
    embeddingUpdatedAt: readString(row.embeddingUpdatedAt).trim() || null,
    createdAt: readString(row.createdAt),
    updatedAt: readString(row.updatedAt),
  };
}

function isFolderDisabled(folderId: string | null, folderById: Map<string, JsonRecord>): boolean {
  let currentId = folderId;
  const visited = new Set<string>();
  while (currentId) {
    if (visited.has(currentId)) break;
    visited.add(currentId);
    const folder = folderById.get(currentId);
    if (!folder) break;
    if (!boolish(folder.enabled, true)) return true;
    currentId = readString(folder.parentFolderId).trim() || null;
  }
  return false;
}

async function fetchLorebookRows(storage: StorageGateway, lorebookIds: string[]): Promise<JsonRecord[]> {
  if (lorebookIds.length === 0) return [];
  if (typeof storage.listLorebookEntriesByLorebookIds === "function") {
    const raw = await storage.listLorebookEntriesByLorebookIds<unknown>(lorebookIds);
    return Array.isArray(raw) ? raw.filter(isRecord) : [];
  }
  const perBook = await Promise.all(
    lorebookIds.map(async (lorebookId) => {
      if (typeof storage.listLorebookEntries === "function") {
        const rows = await storage.listLorebookEntries<unknown>(lorebookId);
        return Array.isArray(rows) ? rows.filter(isRecord) : [];
      }
      const rows = await storage.list<unknown>("lorebook-entries", { filters: { lorebookId } });
      return Array.isArray(rows) ? rows.filter(isRecord) : [];
    }),
  );
  return perBook.flat();
}

async function fetchLorebookFolders(storage: StorageGateway): Promise<JsonRecord[]> {
  try {
    const raw = await storage.list<unknown>("lorebook-folders");
    return Array.isArray(raw) ? raw.filter(isRecord) : [];
  } catch {
    return [];
  }
}

function materializeLorebookBatch(
  lorebooks: JsonRecord[],
  rows: JsonRecord[],
  folders: JsonRecord[],
): MaterializedLorebookBatch {
  const bookById = new Map<string, JsonRecord>();
  for (const book of lorebooks) {
    const id = readString(book.id).trim();
    if (id) bookById.set(id, book);
  }

  const folderById = new Map<string, JsonRecord>();
  for (const folder of folders) {
    const id = readString(folder.id).trim();
    if (id) folderById.set(id, folder);
  }

  const records: MaterializedEntryRecord[] = [];
  for (const row of rows) {
    const lorebookId = readString(row.lorebookId).trim();
    const book = bookById.get(lorebookId);
    if (!book) continue;
    const entry = normalizeLorebookEntry(row, book);
    const folderDisabled = isFolderDisabled(entry.folderId, folderById);
    records.push({ entry, folderDisabled });
  }

  return { records };
}

export function lorebookAppliesToContext(
  lorebook: ActiveLorebookScopeLorebook,
  chat: JsonRecord | null | undefined,
  characters: LorebookActivationCharacterContext[],
  persona: LorebookActivationPersonaContext | null | undefined,
): boolean {
  return lorebookAppliesToActiveScopeContext(lorebook, { chat, characters, persona });
}

export async function loadLorebookEntriesForActivationBatch(
  storage: StorageGateway,
  lorebooks: JsonRecord[],
): Promise<Map<string, LorebookEntry[]>> {
  const result = new Map<string, LorebookEntry[]>();
  const lorebookIds: string[] = [];
  const seenIds = new Set<string>();

  for (const book of lorebooks) {
    const id = readString(book.id).trim();
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    lorebookIds.push(id);
    result.set(id, []);
  }

  if (lorebookIds.length === 0) return result;

  const [rows, folders] = await Promise.all([fetchLorebookRows(storage, lorebookIds), fetchLorebookFolders(storage)]);
  const batch = materializeLorebookBatch(lorebooks, rows, folders);

  for (const { entry, folderDisabled } of batch.records) {
    if (folderDisabled || !entry.enabled || !entry.content.trim()) continue;
    const list = result.get(entry.lorebookId);
    if (list) list.push(entry);
  }

  return result;
}

export function lorebookActivatedEntryForEvent(entry: ActivatedEntry): {
  id: string;
  lorebookId: string;
  name: string;
  content: string;
  tag: string;
  matchedKeys: string[];
  order: number;
  constant: boolean;
} {
  return {
    id: entry.entry.id,
    lorebookId: entry.entry.lorebookId,
    name: entry.entry.name,
    content: entry.entry.content,
    tag: entry.matchedKeys.join(", "),
    matchedKeys: entry.matchedKeys,
    order: entry.entry.order,
    constant: entry.entry.constant,
  };
}

function positionAllowed(position: number, includedPositions?: ActiveLorebookIncludedPositions): boolean {
  if (!includedPositions) return true;
  if (position <= 0) return includedPositions.worldInfoBefore;
  if (position === 1) return includedPositions.worldInfoAfter;
  return includedPositions.depth !== false;
}

function buildPreScanTraceEntry(
  entry: LorebookEntry,
  reason: LorebookActivationTraceReason,
): LorebookActivationTraceEntry {
  return {
    entryId: entry.id,
    lorebookId: entry.lorebookId,
    name: entry.name,
    status: "skipped",
    reason,
    hint: hintForTraceReason(reason),
    matchedKeys: [],
    tokenEstimate: Math.ceil(entry.content.length / 4),
    injection: {
      position: entry.position,
      role: entry.role,
      depth: entry.depth,
      order: entry.order,
    },
  };
}

function parseEntryStateOverrides(value: unknown): Record<string, { ephemeral?: number | null; enabled?: boolean }> {
  const raw = parseRecord(value);
  const overrides: Record<string, { ephemeral?: number | null; enabled?: boolean }> = {};
  for (const [entryId, entryValue] of Object.entries(raw)) {
    if (!isRecord(entryValue)) continue;
    const next: { ephemeral?: number | null; enabled?: boolean } = {};
    if (typeof entryValue.enabled === "boolean") {
      next.enabled = entryValue.enabled;
    }
    if (entryValue.ephemeral === null) {
      next.ephemeral = null;
    } else if (typeof entryValue.ephemeral === "number" && Number.isInteger(entryValue.ephemeral)) {
      next.ephemeral = Math.max(0, entryValue.ephemeral);
    }
    if (next.enabled !== undefined || next.ephemeral !== undefined) {
      overrides[entryId] = next;
    }
  }
  return overrides;
}

function parseTimingStatesMap(value: unknown): Map<string, EntryTimingState> {
  const raw = parseRecord(value);
  const states = new Map<string, EntryTimingState>();
  for (const [entryId, stateValue] of Object.entries(raw)) {
    if (!isRecord(stateValue)) continue;
    states.set(entryId, {
      lastActivatedAt: readNullableNonNegativeInteger(stateValue.lastActivatedAt),
      stickyCount: readNonNegativeInteger(stateValue.stickyCount, 0),
      cooldownRemaining: readNonNegativeInteger(stateValue.cooldownRemaining, 0),
      delayRemaining: readNonNegativeInteger(stateValue.delayRemaining, 0),
    });
  }
  return states;
}

function serializeTimingStatesMap(states: Map<string, EntryTimingState>): Record<string, LorebookEntryTimingState> {
  const out: Record<string, LorebookEntryTimingState> = {};
  for (const [entryId, state] of states.entries()) {
    out[entryId] = {
      lastActivatedAt: state.lastActivatedAt,
      stickyCount: state.stickyCount,
      cooldownRemaining: state.cooldownRemaining,
      delayRemaining: state.delayRemaining,
    };
  }
  return out;
}

function buildScanMessages(storedMessages: JsonRecord[], latestUserInput?: string): ScanMessage[] {
  const messages: ScanMessage[] = [];
  for (const raw of storedMessages) {
    if (!isRecord(raw) || hiddenFromAi(raw)) continue;
    messages.push({
      role: readString(raw.role, "user"),
      content: readString(raw.content),
    });
  }
  const latest = readString(latestUserInput).trim();
  if (latest) {
    const last = messages[messages.length - 1];
    if (!last || last.role !== "user" || last.content.trim() !== latest) {
      messages.push({ role: "user", content: latest });
    }
  }
  return messages;
}

function buildAdditionalMatchingSourceText(
  characters: LorebookActivationCharacterContext[],
  persona: LorebookActivationPersonaContext | null,
): Partial<Record<LorebookMatchingSource, string>> {
  const characterName = characters
    .map((character) => readString(character.name).trim())
    .filter(Boolean)
    .join("\n");
  const characterDescription = characters
    .map((character) => readString(character.description).trim())
    .filter(Boolean)
    .join("\n");
  const characterPersonality = characters
    .map((character) => readString(character.personality).trim())
    .filter(Boolean)
    .join("\n");
  const characterScenario = characters
    .map((character) => readString(character.scenario).trim())
    .filter(Boolean)
    .join("\n");
  const characterTags = characters
    .flatMap((character) => character.tags ?? [])
    .map((tag) => tag.trim())
    .filter(Boolean)
    .join(", ");
  const personaDescription = readString(persona?.description).trim();
  const personaTags = (persona?.tags ?? [])
    .map((tag) => tag.trim())
    .filter(Boolean)
    .join(", ");

  return {
    ...(characterName ? { character_name: characterName } : {}),
    ...(characterDescription ? { character_description: characterDescription } : {}),
    ...(characterPersonality ? { character_personality: characterPersonality } : {}),
    ...(characterScenario ? { character_scenario: characterScenario } : {}),
    ...(characterTags ? { character_tags: characterTags } : {}),
    ...(personaDescription ? { persona_description: personaDescription } : {}),
    ...(personaTags ? { persona_tags: personaTags } : {}),
  };
}

function compareActivatedForBudget(a: ActivatedEntry, b: ActivatedEntry): number {
  if (a.entry.constant && !b.entry.constant) return -1;
  if (!a.entry.constant && b.entry.constant) return 1;
  if (a.matchedLatestUserMessage && !b.matchedLatestUserMessage) return -1;
  if (!a.matchedLatestUserMessage && b.matchedLatestUserMessage) return 1;
  if (a.injectionOrder !== b.injectionOrder) return a.injectionOrder - b.injectionOrder;
  return a.entry.order - b.entry.order;
}

async function resolveSemanticEmbedding(
  entries: LorebookEntry[],
  scanMessages: ScanMessage[],
  embeddingSource: ActiveLorebookScannerInput["embeddingSource"],
): Promise<{ chatEmbedding: number[] | null; semanticStatus: LorebookSemanticScanStatus }> {
  const eligible = entries.filter(
    (entry) =>
      entry.enabled &&
      !entry.constant &&
      !entry.excludeFromVectorization &&
      Array.isArray(entry.embedding) &&
      entry.embedding.length > 0,
  );

  if (eligible.length === 0) {
    return {
      chatEmbedding: null,
      semanticStatus: {
        status: "not_applicable",
        eligibleEntries: 0,
        connectionId: null,
        model: null,
      },
    };
  }

  if (!embeddingSource) {
    return {
      chatEmbedding: null,
      semanticStatus: {
        status: "missing_embedding_source",
        eligibleEntries: eligible.length,
        connectionId: null,
        model: null,
      },
    };
  }

  const connectionIds = new Set<string>();
  const models = new Set<string>();
  for (const entry of eligible) {
    if (entry.embeddingConnectionId) connectionIds.add(entry.embeddingConnectionId);
    if (entry.embeddingModel) models.add(entry.embeddingModel);
  }

  if (connectionIds.size > 1 || models.size > 1) {
    return {
      chatEmbedding: null,
      semanticStatus: {
        status: "unavailable",
        eligibleEntries: eligible.length,
        connectionId: null,
        model: null,
        reason: "ambiguous_embedding_configuration",
      },
    };
  }

  const connectionId = connectionIds.size === 1 ? [...connectionIds][0]! : null;
  const model = models.size === 1 ? [...models][0]! : null;
  const queryText = scanMessages
    .slice(-LIMITS.LOREBOOK_DEFAULT_SCAN_DEPTH)
    .map((message) => message.content.trim())
    .filter(Boolean)
    .join("\n")
    .trim();

  if (!queryText) {
    return {
      chatEmbedding: null,
      semanticStatus: {
        status: "empty_query",
        eligibleEntries: eligible.length,
        connectionId,
        model,
      },
    };
  }

  try {
    const vectors = await embeddingSource.embed([queryText], { connectionId, model });
    const vector = vectors?.[0];
    if (!vector || vector.length === 0) {
      return {
        chatEmbedding: null,
        semanticStatus: {
          status: "unavailable",
          eligibleEntries: eligible.length,
          connectionId,
          model,
          reason: "empty_embedding_vector",
        },
      };
    }

    return {
      chatEmbedding: vector,
      semanticStatus: {
        status: "ready",
        eligibleEntries: eligible.length,
        connectionId,
        model,
      },
    };
  } catch (error) {
    return {
      chatEmbedding: null,
      semanticStatus: {
        status: "failed",
        eligibleEntries: eligible.length,
        connectionId,
        model,
        reason: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

export async function scanActiveLorebooks(input: ActiveLorebookScannerInput): Promise<ActiveLorebookScannerResult> {
  const { storage, chat, characters, persona, storedMessages } = input;
  const allLorebooks = (await storage.list<unknown>("lorebooks")).filter(isRecord);
  const scopedLorebooks = allLorebooks.filter((book) =>
    Boolean(resolveActiveLorebookScopeReason(book, { chat, characters, persona })),
  );

  if (scopedLorebooks.length === 0) {
    return {
      activatedEntries: [],
      entriesForTiming: [],
      processedLore: processActivatedEntries([], 0),
      lorebookTimingStates: null,
      lorebookEntryStateOverrides: null,
      budgetSkippedLorebookEntries: [],
      activationTrace: { entries: [] },
      semanticStatus: {
        status: "not_applicable",
        eligibleEntries: 0,
        connectionId: null,
        model: null,
      },
    };
  }

  const lorebookIds = scopedLorebooks.map((book) => readString(book.id).trim()).filter(Boolean);
  const [rows, folders] = await Promise.all([fetchLorebookRows(storage, lorebookIds), fetchLorebookFolders(storage)]);

  const cacheKey = computeBatchCacheKey(scopedLorebooks, rows, folders);
  let batch = getCachedBatch(storage, cacheKey);
  if (!batch) {
    batch = materializeLorebookBatch(scopedLorebooks, rows, folders);
    setCachedBatch(storage, cacheKey, batch);
  }

  const chatMeta = parseRecord(chat.metadata);
  const entryStateOverrides = parseEntryStateOverrides(chatMeta.entryStateOverrides);
  const orderedEntryIds: string[] = [];
  const traceById = new Map<string, LorebookActivationTraceEntry>();
  const scannableEntries: LorebookEntry[] = [];
  const entryById = new Map<string, LorebookEntry>();

  for (const record of batch.records) {
    const baseEntry = record.entry;
    const override = entryStateOverrides[baseEntry.id];
    let effectiveEntry = baseEntry;
    if (override) {
      const nextEnabled = override.enabled !== undefined ? override.enabled : baseEntry.enabled;
      const nextEphemeral = override.ephemeral !== undefined ? override.ephemeral : baseEntry.ephemeral;
      if (nextEnabled !== baseEntry.enabled || nextEphemeral !== baseEntry.ephemeral) {
        effectiveEntry = {
          ...baseEntry,
          enabled: nextEnabled,
          ephemeral: nextEphemeral,
        };
      }
    }

    orderedEntryIds.push(effectiveEntry.id);
    entryById.set(effectiveEntry.id, effectiveEntry);

    if (record.folderDisabled) {
      traceById.set(effectiveEntry.id, buildPreScanTraceEntry(effectiveEntry, "folder_disabled"));
      continue;
    }
    if (!effectiveEntry.enabled) {
      traceById.set(effectiveEntry.id, buildPreScanTraceEntry(effectiveEntry, "disabled"));
      continue;
    }
    if (!effectiveEntry.content.trim()) {
      traceById.set(effectiveEntry.id, buildPreScanTraceEntry(effectiveEntry, "empty_content"));
      continue;
    }
    if (!positionAllowed(effectiveEntry.position, input.includedPositions)) {
      traceById.set(effectiveEntry.id, buildPreScanTraceEntry(effectiveEntry, "position_disabled"));
      continue;
    }

    scannableEntries.push(effectiveEntry);
  }

  const scanMessages = buildScanMessages(storedMessages, input.latestUserInput);
  const previousTimingStates = parseTimingStatesMap(chatMeta.entryTimingStates);
  const gameState = isRecord(chat.gameState) ? (chat.gameState as TrackerStateForScanning) : null;
  const activeCharacterIds = characters.map((character) => character.id).filter(Boolean);
  const activeCharacterTags = characters.flatMap((character) => character.tags ?? []).filter(Boolean);
  const mode = readString(chat.mode || chat.chatMode, "roleplay");
  const generationTriggers =
    input.generationTriggers && input.generationTriggers.length > 0 ? input.generationTriggers : [mode, "chat"];
  const additionalMatchingSourceText = buildAdditionalMatchingSourceText(characters, persona);

  const { chatEmbedding, semanticStatus } = await resolveSemanticEmbedding(
    scannableEntries,
    scanMessages,
    input.embeddingSource,
  );

  const pass0 = await scanForActivatedEntriesWithTrace(scanMessages, scannableEntries, {
    scanDepth: LIMITS.LOREBOOK_DEFAULT_SCAN_DEPTH,
    gameState,
    timingStates: previousTimingStates,
    currentMessageIndex: scanMessages.length,
    chatEmbedding,
    activeCharacterIds,
    activeCharacterTags,
    generationTriggers,
    additionalMatchingSourceText,
    ignoreTiming: input.ignoreTiming === true,
    random: input.random,
    recursionPass: 0,
  });

  for (const row of pass0.trace.entries) {
    traceById.set(row.entryId, row);
  }

  const allActivated: ActivatedEntry[] = [...pass0.activatedEntries];
  const activatedIds = new Set<string>(allActivated.map((item) => item.entry.id));
  const takenGroups = new Set<string>();
  for (const item of allActivated) {
    for (const group of entryInclusionGroups(item.entry)) {
      takenGroups.add(group);
    }
  }

  const recursiveBooks = scopedLorebooks.filter((book) => boolish(book.recursiveScanning, false));
  if (recursiveBooks.length > 0 && allActivated.length > 0) {
    const maxRecursionDepth = recursiveBooks.reduce((best, book) => {
      const configured = readNumber(book.maxRecursionDepth, 3);
      const bounded = Math.max(1, Math.min(10, Math.floor(configured > 0 ? configured : 3)));
      return Math.max(best, bounded);
    }, 1);

    const recursionChunks = allActivated
      .filter((item) => !item.entry.preventRecursion)
      .map((item) => item.entry.content)
      .filter((content) => content.trim().length > 0);
    let hasNewlyActivated = allActivated.length > 0;

    for (let depth = 1; depth <= maxRecursionDepth && hasNewlyActivated; depth += 1) {
      const recursionText = recursionChunks.join("\n");
      const remainingEntries = scannableEntries.filter((entry) => !activatedIds.has(entry.id));
      if (remainingEntries.length === 0) break;

      const passResult = await scanForActivatedEntriesWithTrace(scanMessages, remainingEntries, {
        scanDepth: LIMITS.LOREBOOK_DEFAULT_SCAN_DEPTH,
        gameState,
        timingStates: previousTimingStates,
        currentMessageIndex: scanMessages.length,
        chatEmbedding: null,
        activeCharacterIds,
        activeCharacterTags,
        generationTriggers,
        additionalMatchingSourceText,
        ignoreTiming: input.ignoreTiming === true,
        random: input.random,
        recursionPass: depth,
        recursionText,
        takenGroups,
      });

      for (const row of passResult.trace.entries) {
        if (row.status === "included") {
          traceById.set(row.entryId, {
            ...row,
            recursive: {
              depth,
              preventedByEntry: Boolean(entryById.get(row.entryId)?.preventRecursion),
            },
          });
        } else if (row.reason === "recursion_excluded" || row.reason === "group_loser") {
          traceById.set(row.entryId, row);
        }
      }

      if (passResult.activatedEntries.length === 0) {
        hasNewlyActivated = false;
        break;
      }

      for (const item of passResult.activatedEntries) {
        allActivated.push(item);
        activatedIds.add(item.entry.id);
        for (const group of entryInclusionGroups(item.entry)) {
          takenGroups.add(group);
        }
        if (!item.entry.preventRecursion && item.entry.content.trim().length > 0) {
          recursionChunks.push(item.entry.content);
        }
      }
    }
  }

  const lorebookBudgetById = new Map<string, number>();
  for (const book of scopedLorebooks) {
    const id = readString(book.id).trim();
    if (id) lorebookBudgetById.set(id, Math.max(0, Math.floor(readNumber(book.tokenBudget, 0))));
  }

  const rawChatBudget = chatMeta.lorebookTokenBudget ?? input.request?.lorebookTokenBudget;
  const parsedChatBudget = readNullableNumber(rawChatBudget);
  const chatTokenBudget =
    parsedChatBudget !== null ? Math.max(0, Math.floor(parsedChatBudget)) : LIMITS.DEFAULT_LOREBOOK_TOKEN_BUDGET;

  const sortedForBudget = [...allActivated].sort(compareActivatedForBudget);
  const selectedEntries: ActivatedEntry[] = [];
  const budgetSkippedLorebookEntries: BudgetSkippedLorebookEntry[] = [];
  const usedByLorebook = new Map<string, number>();
  let usedChatTokens = 0;

  for (const candidate of sortedForBudget) {
    const rollback = input.contentResolver?.snapshotVariables?.();
    const rawContent = candidate.rawContent ?? candidate.entry.content;
    const resolvedContent = input.contentResolver ? input.contentResolver.resolve(rawContent) : rawContent;
    const estimatedTokens = Math.ceil(resolvedContent.length / 4);

    const bookBudget = lorebookBudgetById.get(candidate.entry.lorebookId) ?? 0;
    const usedBookTokens = usedByLorebook.get(candidate.entry.lorebookId) ?? 0;
    const exceedsEntryCap = selectedEntries.length >= LIMITS.MAX_LOREBOOK_ENTRIES;
    const exceedsLorebook = bookBudget > 0 && usedBookTokens + estimatedTokens > bookBudget;
    const exceedsChat = chatTokenBudget > 0 && usedChatTokens + estimatedTokens > chatTokenBudget;

    if (exceedsEntryCap || exceedsLorebook || exceedsChat) {
      rollback?.();

      const budgetScope: BudgetSkippedLorebookEntry["budgetScope"] =
        exceedsLorebook && exceedsChat ? "both" : exceedsLorebook ? "lorebook" : "chat";
      const traceReason: LorebookActivationTraceReason =
        budgetScope === "both" ? "budget_both" : budgetScope === "lorebook" ? "budget_lorebook" : "budget_chat";

      budgetSkippedLorebookEntries.push({
        id: candidate.entry.id,
        lorebookId: candidate.entry.lorebookId,
        name: candidate.entry.name,
        matchedKeys: candidate.matchedKeys,
        order: candidate.entry.order,
        constant: candidate.entry.constant,
        estimatedTokens,
        budgetScope,
      });

      const existingTrace = traceById.get(candidate.entry.id);
      traceById.set(candidate.entry.id, {
        ...(existingTrace ?? buildPreScanTraceEntry(candidate.entry, traceReason)),
        status: "matched",
        reason: traceReason,
        hint: hintForTraceReason(traceReason),
        matchedKeys: candidate.matchedKeys,
        tokenEstimate: estimatedTokens,
      });
      continue;
    }

    usedChatTokens += estimatedTokens;
    usedByLorebook.set(candidate.entry.lorebookId, usedBookTokens + estimatedTokens);
    const resolvedActivated: ActivatedEntry =
      resolvedContent === candidate.entry.content && candidate.rawContent === undefined
        ? candidate
        : {
            ...candidate,
            rawContent,
            entry: {
              ...candidate.entry,
              content: resolvedContent,
            },
          };
    selectedEntries.push(resolvedActivated);

    const existingTrace = traceById.get(candidate.entry.id);
    if (existingTrace) {
      traceById.set(candidate.entry.id, {
        ...existingTrace,
        tokenEstimate: estimatedTokens,
      });
    }
  }

  const processedLore = processActivatedEntries(selectedEntries, 0);

  let lorebookTimingStates: Record<string, LorebookEntryTimingState> | null = null;
  let lorebookEntryStateOverrides: Record<string, { ephemeral?: number | null; enabled?: boolean }> | null = null;

  if (!input.ignoreTiming) {
    const nextTimingMap = updateTimingStatesForScan(
      scannableEntries,
      processedLore.includedEntries,
      previousTimingStates,
      scanMessages.length,
    );
    const prevSerializedTiming = serializeTimingStatesMap(previousTimingStates);
    const nextSerializedTiming = serializeTimingStatesMap(nextTimingMap);
    if (stableJsonStringify(prevSerializedTiming) !== stableJsonStringify(nextSerializedTiming)) {
      lorebookTimingStates = nextSerializedTiming;
    }

    const nextOverrides: Record<string, { ephemeral?: number | null; enabled?: boolean }> = {};
    for (const [id, override] of Object.entries(entryStateOverrides)) {
      nextOverrides[id] = { ...override };
    }
    for (const activated of processedLore.includedEntries) {
      if (activated.sticky) continue;
      const entryId = activated.entry.id;
      const currentOverride = nextOverrides[entryId];
      const currentEphemeral =
        currentOverride?.ephemeral !== undefined ? currentOverride.ephemeral : activated.entry.ephemeral;
      if (typeof currentEphemeral === "number" && currentEphemeral > 0) {
        const remaining = currentEphemeral - 1;
        nextOverrides[entryId] =
          remaining <= 0
            ? { ...currentOverride, ephemeral: 0, enabled: false }
            : { ...currentOverride, ephemeral: remaining };
      }
    }
    if (stableJsonStringify(entryStateOverrides) !== stableJsonStringify(nextOverrides)) {
      lorebookEntryStateOverrides = nextOverrides;
    }
  }

  const activationTrace: LorebookActivationTrace = {
    entries: orderedEntryIds
      .map((entryId) => traceById.get(entryId))
      .filter((entry): entry is LorebookActivationTraceEntry => Boolean(entry)),
  };

  return {
    activatedEntries: processedLore.includedEntries,
    entriesForTiming: scannableEntries,
    processedLore,
    lorebookTimingStates,
    lorebookEntryStateOverrides,
    budgetSkippedLorebookEntries,
    activationTrace,
    semanticStatus,
  };
}
