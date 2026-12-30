import type { IntegrationGateway } from "../capabilities/integrations";
import type { StorageGateway } from "../capabilities/storage";
import { BUILT_IN_TOOLS, type ToolDefinition } from "../contracts/types/agent";
import type { LLMToolCall, LLMToolDefinition } from "../generation-core/llm/base-provider";
import { appendChatSummaryEntryToMetadata } from "../shared/text/chat-summary-entries";
import {
  boolish,
  hiddenFromAi,
  isRecord,
  newId,
  nowIso,
  parseRecord,
  readNumber,
  readString,
  stringArray,
  type JsonRecord,
} from "./runtime-records";
import { characterWebResearchPresentation, type CharacterWebResearchPresentation } from "./web-research-presentation";

export const LOREBOOK_WRITE_TOOL_NAME = "save_lorebook_entry";
export const CHARACTER_WEB_RESEARCH_REQUEST_TOOL_NAME = "request_character_web_research";
export const CHARACTER_WEB_SEARCH_TOOL_NAME = "search_character_web";
export const CHARACTER_WEB_READ_TOOL_NAME = "read_character_web_page";

export const BUILT_IN_TOOL_MAP = new Map<string, ToolDefinition>(BUILT_IN_TOOLS.map((tool) => [tool.name, tool]));

export const AGENT_ONLY_TOOL_NAMES = new Set<string>([LOREBOOK_WRITE_TOOL_NAME]);

const MAX_LOREBOOK_ENTRY_CONTENT_BYTES = 64 * 1024;
const MAX_LOREBOOK_ENTRY_DESCRIPTION_BYTES = 4 * 1024;
const MAX_LOREBOOK_ENTRY_NAME_CHARS = 160;
const MAX_LOREBOOK_ENTRY_KEYS = 24;
const MAX_AGENT_STATE_UPDATES = 100;
const MAX_AGENT_EVENTS = 100;
const MAX_SUMMARY_HIDDEN_MESSAGES = 60;
const MAX_LOREBOOK_SEARCH_RESULTS = 8;

const chatMutationQueues = new Map<string, Promise<unknown>>();

export interface ToolRuntimeInput {
  chat: JsonRecord;
  storedMessages?: JsonRecord[];
  activatedLorebookEntries: ReadonlyArray<object>;
  characters: ReadonlyArray<object>;
  persona: object | null;
  chatSummary: string | null;
  hideAutomatedSummarySourceMessages?: boolean;
}

export interface CustomToolRecord {
  id: string;
  name: string;
  description: string;
  parametersSchema: unknown;
  executionType: string;
  staticResult?: unknown;
  enabled?: boolean;
  [key: string]: unknown;
}

export interface CharacterWebResearchGrant {
  id: string;
  query: string;
  allowedDomains: string[];
  requestMessageId: string;
  grantedAt: string;
  expiresAt: string;
}

type CharacterWebResearchGrantState = "active" | "expired" | "missing";

export interface BuildMainToolDefinitionsArgs {
  chat: JsonRecord;
  storage: StorageGateway;
  integrations: IntegrationGateway;
  now?: Date;
}

export interface MainToolDefinitions {
  toolDefs: LLMToolDefinition[];
  customTools: Map<string, CustomToolRecord>;
  allowedToolNames: Set<string>;
  characterWebResearchGrant: CharacterWebResearchGrant | null;
  characterWebResearchGrantState: CharacterWebResearchGrantState;
  characterWebResearchPolicy: "ask" | "always";
  characterWebResearchPresentation: CharacterWebResearchPresentation;
}

export interface ExecuteMainToolCallArgs {
  deps: { storage: StorageGateway; integrations: IntegrationGateway };
  input: ToolRuntimeInput;
  customTools: Map<string, CustomToolRecord>;
  allowedToolNames: Set<string>;
  characterWebResearchGrant: CharacterWebResearchGrant | null;
  characterWebResearchGrantState: CharacterWebResearchGrantState;
  call: LLMToolCall;
}

function enqueueChatMutation<T>(chatId: string, task: () => Promise<T>): Promise<T> {
  const key = chatId || "__default__";
  const previous = chatMutationQueues.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  const settled = next.finally(() => {
    if (chatMutationQueues.get(key) === settled) {
      chatMutationQueues.delete(key);
    }
  });
  chatMutationQueues.set(key, settled);
  return next;
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function truncateUtf8Bytes(value: string, maxBytes: number): string {
  if (utf8ByteLength(value) <= maxBytes) return value;
  const encoder = new TextEncoder();
  let low = 0;
  let high = value.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (encoder.encode(value.slice(0, mid)).length <= maxBytes) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  let end = low;
  if (end > 0 && end < value.length) {
    const code = value.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) {
      end -= 1;
    }
  }
  return value.slice(0, end);
}

function parseCallArguments(call: LLMToolCall): JsonRecord {
  const raw = call.function?.arguments ?? call.arguments;
  if (isRecord(raw)) return raw;
  return parseRecord(raw);
}

export function normalizeToolCall(value: unknown): LLMToolCall | null {
  if (!isRecord(value)) return null;
  const fn = isRecord(value.function) ? value.function : null;
  const name = readString(fn?.name ?? value.name).trim();
  if (!name) return null;

  const rawArgs = fn?.arguments ?? value.arguments;
  let argumentsText = "{}";
  if (typeof rawArgs === "string") {
    argumentsText = rawArgs;
  } else if (rawArgs !== undefined && rawArgs !== null) {
    try {
      argumentsText = JSON.stringify(rawArgs);
    } catch {
      argumentsText = "{}";
    }
  }

  const id = readString(value.id).trim() || newId("tool");
  return {
    id,
    name,
    arguments: argumentsText,
    function: {
      name,
      arguments: argumentsText,
    },
  };
}

export async function loadCustomTools(storage: StorageGateway): Promise<Map<string, CustomToolRecord>> {
  const rows = await storage.list<JsonRecord>("custom-tools");
  const tools = new Map<string, CustomToolRecord>();
  for (const row of rows) {
    if (!isRecord(row)) continue;
    if (!boolish(row.enabled, true)) continue;
    const name = readString(row.name).trim();
    if (!name || tools.has(name)) continue;
    tools.set(name, {
      ...row,
      id: readString(row.id).trim() || name,
      name,
      description: readString(row.description).trim(),
      parametersSchema: row.parametersSchema,
      executionType: readString(row.executionType, "static").trim() || "static",
      enabled: true,
    });
  }
  return tools;
}

export function customToolDefinition(tool: CustomToolRecord): LLMToolDefinition {
  const parsedSchema = parseRecord(tool.parametersSchema);
  const parameters = Object.keys(parsedSchema).length > 0 ? parsedSchema : { type: "object", properties: {} };
  return {
    name: tool.name,
    description: tool.description || `Run custom tool ${tool.name}.`,
    parameters,
  };
}

export function builtInToolDefinition(name: string): LLMToolDefinition | null {
  const def = BUILT_IN_TOOL_MAP.get(name);
  if (!def) return null;
  return {
    name: def.name,
    description: def.description,
    parameters: def.parameters,
  };
}

export function stringifyToolResult(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return String(value);
  }
}

function executeRollDice(args: JsonRecord): JsonRecord {
  const notation = readString(args.notation).trim();
  const reason = readString(args.reason).trim();
  const match = notation.match(/^(\d*)\s*d\s*(\d+)\s*([+-]\s*\d+)?$/i);
  if (!match) {
    return {
      success: false,
      error: `Invalid dice notation "${notation}". Use format like 1d20, 2d6+3, or 4d8-1.`,
    };
  }
  const count = match[1] ? Number.parseInt(match[1], 10) : 1;
  const sides = Number.parseInt(match[2]!, 10);
  const modifier = match[3] ? Number.parseInt(match[3].replace(/\s+/g, ""), 10) : 0;

  if (!Number.isInteger(count) || count < 1 || count > 100) {
    return { success: false, error: "Dice count must be between 1 and 100." };
  }
  if (!Number.isInteger(sides) || sides < 2 || sides > 1000) {
    return { success: false, error: "Dice sides must be between 2 and 1000." };
  }

  const rolls: number[] = [];
  let sum = 0;
  for (let index = 0; index < count; index += 1) {
    const roll = Math.floor(Math.random() * sides) + 1;
    rolls.push(roll);
    sum += roll;
  }

  return {
    success: true,
    notation,
    count,
    sides,
    modifier,
    rolls,
    total: sum + modifier,
    ...(reason ? { reason } : {}),
  };
}

async function executeUpdateGameState(
  storage: StorageGateway,
  input: ToolRuntimeInput,
  args: JsonRecord,
): Promise<JsonRecord> {
  const chatId = readString(input.chat.id).trim();
  const updateType = readString(args.type).trim();
  const target = readString(args.target).trim();
  const key = readString(args.key).trim();
  const value = readString(args.value).trim();
  const description = readString(args.description).trim();

  if (!updateType || !target || !key) {
    return { success: false, error: "type, target, and key are required." };
  }

  const update = {
    type: updateType,
    target,
    key,
    value,
    ...(description ? { description } : {}),
    timestamp: nowIso(),
  };

  if (!chatId) {
    return { success: true, applied: false, update };
  }

  return enqueueChatMutation(chatId, async () => {
    const latestChat = (await storage.get<JsonRecord>("chats", chatId).catch(() => null)) ?? input.chat;
    const metadata = parseRecord(latestChat.metadata);
    const existing = Array.isArray(metadata.agentGameStateUpdates) ? metadata.agentGameStateUpdates : [];
    const nextUpdates = [...existing, update].slice(-MAX_AGENT_STATE_UPDATES);

    const gameState = parseRecord(latestChat.gameState);
    let gameStateChanged = false;
    if (updateType === "location_change" && value) {
      gameState.location = value;
      gameStateChanged = true;
    } else if (updateType === "time_advance" && value) {
      gameState.time = value;
      gameStateChanged = true;
    }

    const nextMetadata = { ...metadata, agentGameStateUpdates: nextUpdates };
    if (gameStateChanged) {
      await storage.update("chats", chatId, {
        metadata: nextMetadata,
        gameState,
      });
      input.chat.gameState = gameState;
    } else {
      await storage.patchChatMetadata(chatId, { agentGameStateUpdates: nextUpdates });
    }
    input.chat.metadata = nextMetadata;

    return { success: true, applied: true, update };
  });
}

async function executeTriggerEvent(
  storage: StorageGateway,
  input: ToolRuntimeInput,
  args: JsonRecord,
): Promise<JsonRecord> {
  const chatId = readString(input.chat.id).trim();
  const eventType = readString(args.eventType).trim();
  const description = readString(args.description).trim();
  const involvedCharacters = stringArray(args.involvedCharacters);

  if (!eventType || !description) {
    return { success: false, error: "eventType and description are required." };
  }

  const event = {
    eventType,
    description,
    involvedCharacters,
    timestamp: nowIso(),
  };

  if (!chatId) {
    return { success: true, applied: false, event };
  }

  return enqueueChatMutation(chatId, async () => {
    const latestChat = (await storage.get<JsonRecord>("chats", chatId).catch(() => null)) ?? input.chat;
    const metadata = parseRecord(latestChat.metadata);
    const existing = Array.isArray(metadata.agentEvents) ? metadata.agentEvents : [];
    const nextEvents = [...existing, event].slice(-MAX_AGENT_EVENTS);
    await storage.patchChatMetadata(chatId, { agentEvents: nextEvents });
    input.chat.metadata = { ...metadata, agentEvents: nextEvents };
    return { success: true, applied: true, event };
  });
}

function lorebookAppliesToChat(
  lorebook: JsonRecord,
  chatId: string,
  characterIds: Set<string>,
  personaId: string,
): boolean {
  if (!boolish(lorebook.enabled, true)) return false;
  if (boolish(lorebook.isGlobal, false)) return true;

  const scope = parseRecord(lorebook.scope);
  const scopeMode = readString(scope.mode).trim().toLowerCase();
  const scopeChatIds = new Set(stringArray(scope.chatIds));
  if (scopeMode === "include" && chatId && !scopeChatIds.has(chatId)) return false;
  if (scopeMode === "exclude" && chatId && scopeChatIds.has(chatId)) return false;

  const lbChatId = readString(lorebook.chatId).trim();
  if (lbChatId && chatId && lbChatId !== chatId) return false;

  const lbCharIds = new Set([
    ...stringArray(lorebook.characterIds),
    ...(readString(lorebook.characterId).trim() ? [readString(lorebook.characterId).trim()] : []),
  ]);
  if (lbCharIds.size > 0 && ![...lbCharIds].some((id) => characterIds.has(id))) {
    return false;
  }

  const lbPersonaIds = new Set([
    ...stringArray(lorebook.personaIds),
    ...(readString(lorebook.personaId).trim() ? [readString(lorebook.personaId).trim()] : []),
  ]);
  if (lbPersonaIds.size > 0 && (!personaId || !lbPersonaIds.has(personaId))) {
    return false;
  }

  return true;
}

function scoreLorebookCandidate(entry: JsonRecord, queryLower: string, terms: string[]): number {
  const name = readString(entry.name).toLowerCase();
  const content = readString(entry.content).toLowerCase();
  const tag = readString(entry.tag).toLowerCase();
  const keys = stringArray(entry.keys).map((key) => key.toLowerCase());

  let score = 0;
  if (name === queryLower) score += 20;
  else if (name.includes(queryLower)) score += 10;
  if (keys.some((key) => key === queryLower)) score += 15;
  else if (keys.some((key) => key.includes(queryLower))) score += 8;
  if (content.includes(queryLower)) score += 6;
  if (tag && tag.includes(queryLower)) score += 4;

  for (const term of terms) {
    if (name.includes(term)) score += 4;
    if (keys.some((key) => key.includes(term))) score += 3;
    if (tag && tag.includes(term)) score += 2;
    if (content.includes(term)) score += 1;
  }
  return score;
}

async function executeSearchLorebook(
  storage: StorageGateway,
  input: ToolRuntimeInput,
  args: JsonRecord,
): Promise<JsonRecord> {
  const query = readString(args.query).trim();
  const categoryFilter = readString(args.category).trim().toLowerCase();
  if (!query) {
    return { success: false, error: "Search query is required." };
  }

  const queryLower = query.toLowerCase();
  const terms = Array.from(
    new Set(
      queryLower
        .split(/\W+/)
        .map((term) => term.trim())
        .filter((term) => term.length >= 2),
    ),
  );

  const chatId = readString(input.chat.id).trim();
  const characterIds = new Set(
    input.characters.map((character) => (isRecord(character) ? readString(character.id).trim() : "")).filter(Boolean),
  );
  const personaId = isRecord(input.persona) ? readString(input.persona.id).trim() : "";

  const candidates = new Map<string, JsonRecord>();
  const addCandidate = (entry: JsonRecord, fallbackCategory = "") => {
    if (!boolish(entry.enabled, true)) return;
    const id = readString(entry.id).trim();
    const name = readString(entry.name).trim();
    const content = readString(entry.content).trim();
    if (!name && !content) return;
    const dedupeKey = id || `${name.toLowerCase()}::${content.slice(0, 120)}`;
    if (candidates.has(dedupeKey)) return;
    candidates.set(dedupeKey, {
      ...entry,
      category: readString(entry.category).trim() || fallbackCategory,
    });
  };

  for (const activated of input.activatedLorebookEntries) {
    if (isRecord(activated)) addCandidate(activated);
  }

  const lorebooks = await storage.list<JsonRecord>("lorebooks").catch(() => []);
  const scopedLorebooks = lorebooks.filter((lb) => {
    if (!isRecord(lb)) return false;
    if (categoryFilter && readString(lb.category).trim().toLowerCase() !== categoryFilter) return false;
    return lorebookAppliesToChat(lb, chatId, characterIds, personaId);
  });

  if (scopedLorebooks.length > 0) {
    const categoryById = new Map<string, string>();
    const ids: string[] = [];
    for (const lb of scopedLorebooks) {
      const id = readString(lb.id).trim();
      if (!id) continue;
      ids.push(id);
      categoryById.set(id, readString(lb.category).trim());
    }

    let storedEntries: JsonRecord[] = [];
    if (storage.listLorebookEntriesByLorebookIds) {
      storedEntries = await storage.listLorebookEntriesByLorebookIds<JsonRecord>(ids).catch(() => []);
    } else {
      const lists = await Promise.all(ids.map((id) => storage.listLorebookEntries<JsonRecord>(id).catch(() => [])));
      storedEntries = lists.flat();
    }
    for (const entry of storedEntries) {
      if (!isRecord(entry)) continue;
      const lbId = readString(entry.lorebookId).trim();
      addCandidate(entry, categoryById.get(lbId) ?? "");
    }
  }

  const scored: Array<{ entry: JsonRecord; score: number }> = [];
  for (const entry of candidates.values()) {
    const entryCategory = readString(entry.category).trim().toLowerCase();
    const entryTag = readString(entry.tag).trim().toLowerCase();
    if (categoryFilter && entryCategory && entryCategory !== categoryFilter && entryTag !== categoryFilter) {
      continue;
    }
    const score = scoreLorebookCandidate(entry, queryLower, terms);
    if (score > 0) {
      scored.push({ entry, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, MAX_LOREBOOK_SEARCH_RESULTS).map(({ entry }) => ({
    id: readString(entry.id).trim() || undefined,
    name: readString(entry.name).trim(),
    content: readString(entry.content).trim(),
    keys: stringArray(entry.keys),
    tag: readString(entry.tag).trim() || undefined,
    lorebookId: readString(entry.lorebookId).trim() || undefined,
  }));

  return {
    success: true,
    query,
    total: scored.length,
    results: top,
  };
}

function normalizeLorebookKeys(rawKeys: unknown): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of stringArray(rawKeys)) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const lowered = trimmed.toLowerCase();
    if (seen.has(lowered)) continue;
    seen.add(lowered);
    normalized.push(trimmed);
    if (normalized.length >= MAX_LOREBOOK_ENTRY_KEYS) break;
  }
  return normalized;
}

function mergeLorebookKeys(existing: unknown, incoming: string[]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const key of [...normalizeLorebookKeys(existing), ...incoming]) {
    const lowered = key.toLowerCase();
    if (seen.has(lowered)) continue;
    seen.add(lowered);
    merged.push(key);
    if (merged.length >= MAX_LOREBOOK_ENTRY_KEYS) break;
  }
  return merged;
}

function appendLorebookParagraphs(existingContent: string, addition: string): string {
  const trimmedExisting = existingContent.trim();
  const trimmedAddition = addition.trim();
  if (!trimmedExisting) return truncateUtf8Bytes(trimmedAddition, MAX_LOREBOOK_ENTRY_CONTENT_BYTES);
  if (!trimmedAddition) return truncateUtf8Bytes(trimmedExisting, MAX_LOREBOOK_ENTRY_CONTENT_BYTES);

  const existingBlocks = new Set(
    trimmedExisting
      .split(/\n\s*\n/)
      .map((block) => block.trim())
      .filter(Boolean),
  );
  const newBlocks = trimmedAddition
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0 && !existingBlocks.has(block));

  if (newBlocks.length === 0) {
    return truncateUtf8Bytes(trimmedExisting, MAX_LOREBOOK_ENTRY_CONTENT_BYTES);
  }

  const combined = `${trimmedExisting}\n\n${newBlocks.join("\n\n")}`;
  return truncateUtf8Bytes(combined, MAX_LOREBOOK_ENTRY_CONTENT_BYTES);
}

function resolveWritableLorebookIds(agent: JsonRecord | null): string[] {
  if (!isRecord(agent)) return [];
  const settings = parseRecord(agent.settings);
  if (!boolish(settings.lorebookWriteEnabled, false)) return [];

  const candidates = [
    readString(settings.writableLorebookId).trim(),
    readString(settings.targetLorebookId).trim(),
    ...stringArray(settings.writableLorebookIds).map((id) => id.trim()),
  ].filter(Boolean);

  return Array.from(new Set(candidates));
}

async function executeSaveLorebookEntry(
  storage: StorageGateway,
  agent: JsonRecord | null,
  args: JsonRecord,
): Promise<JsonRecord> {
  const writableIds = resolveWritableLorebookIds(agent);
  if (writableIds.length === 0) {
    return { success: false, error: "Lorebook writing is not available in this context." };
  }

  const requestedLorebookId = readString(args.lorebookId).trim();
  const lorebookId =
    requestedLorebookId && writableIds.includes(requestedLorebookId) ? requestedLorebookId : writableIds[0]!;

  const lorebook = await storage.get<JsonRecord>("lorebooks", lorebookId);
  if (!isRecord(lorebook)) {
    return { success: false, error: "Target lorebook was not found." };
  }

  const name = readString(args.name).trim().slice(0, MAX_LOREBOOK_ENTRY_NAME_CHARS);
  const rawContent = readString(args.content).trim();
  if (!name) return { success: false, error: "Entry name is required." };
  if (!rawContent) return { success: false, error: "Entry content is required." };

  const content = truncateUtf8Bytes(rawContent, MAX_LOREBOOK_ENTRY_CONTENT_BYTES);
  const hasDescription = args.description !== undefined && args.description !== null;
  const incomingDescription = hasDescription
    ? truncateUtf8Bytes(readString(args.description).trim(), MAX_LOREBOOK_ENTRY_DESCRIPTION_BYTES)
    : undefined;
  const incomingKeys = normalizeLorebookKeys(args.keys);
  const hasTag = args.tag !== undefined && args.tag !== null;
  const incomingTag = hasTag ? readString(args.tag).trim() : undefined;

  const rawMode = readString(args.mode).trim().toLowerCase();
  const mode: "create" | "replace" | "append" =
    rawMode === "create" || rawMode === "append" || rawMode === "replace" ? rawMode : "replace";

  const sourceAgentId = readString(agent?.id).trim() || null;
  const lorebookName = readString(lorebook.name).trim();

  const existingEntries = await storage.listLorebookEntries<JsonRecord>(lorebookId);
  const matched = existingEntries.find(
    (entry) => isRecord(entry) && readString(entry.name).trim().toLowerCase() === name.toLowerCase(),
  );

  if (matched && mode === "create") {
    return {
      success: false,
      applied: false,
      error: "A lorebook entry with this name already exists.",
      lorebookId,
      entryId: readString(matched.id).trim(),
      name,
    };
  }

  if (!matched) {
    const created = await storage.create<JsonRecord>("lorebook-entries", {
      lorebookId,
      name,
      content,
      description: incomingDescription ?? "",
      keys: incomingKeys,
      tag: incomingTag ?? "",
      enabled: true,
      role: "system",
    });
    return {
      success: true,
      applied: true,
      action: "created",
      lorebookId,
      lorebookName,
      entryId: readString(created.id).trim(),
      name,
      sourceAgentId,
    };
  }

  const entryId = readString(matched.id).trim();
  const nextKeys = mergeLorebookKeys(matched.keys, incomingKeys);
  const nextDescription = incomingDescription !== undefined ? incomingDescription : readString(matched.description);

  if (mode === "append") {
    const nextContent = appendLorebookParagraphs(readString(matched.content), content);
    const patch: JsonRecord = {
      content: nextContent,
      description: nextDescription,
      keys: nextKeys,
      ...(incomingTag !== undefined ? { tag: incomingTag } : {}),
    };
    await storage.update("lorebook-entries", entryId, patch);
    return {
      success: true,
      applied: true,
      action: "appended",
      lorebookId,
      lorebookName,
      entryId,
      name,
      sourceAgentId,
    };
  }

  const patch: JsonRecord = {
    content,
    description: nextDescription,
    keys: nextKeys,
    ...(incomingTag !== undefined ? { tag: incomingTag } : {}),
  };
  await storage.update("lorebook-entries", entryId, patch);
  return {
    success: true,
    applied: true,
    action: "replaced",
    lorebookId,
    lorebookName,
    entryId,
    name,
    sourceAgentId,
  };
}

async function executeAppendChatSummary(
  storage: StorageGateway,
  input: ToolRuntimeInput,
  args: JsonRecord,
): Promise<JsonRecord> {
  const chatId = readString(input.chat.id).trim();
  const text = readString(args.text ?? args.summary).trim();
  if (!text) return { success: false, error: "Summary text is required." };
  if (!chatId) return { success: false, error: "Chat ID is required to append a summary." };

  return enqueueChatMutation(chatId, async () => {
    const latestChat = (await storage.get<JsonRecord>("chats", chatId).catch(() => null)) ?? input.chat;
    const metadata = parseRecord(latestChat.metadata);
    const appended = appendChatSummaryEntryToMetadata(metadata, { content: text });

    await storage.patchChatMetadata(chatId, {
      summary: appended.summary,
      summaryEntries: appended.entries,
    });
    input.chat.metadata = {
      ...metadata,
      summary: appended.summary,
      summaryEntries: appended.entries,
    };
    input.chatSummary = appended.summary;

    let hiddenCount = 0;
    if (input.hideAutomatedSummarySourceMessages === true) {
      const messages = input.storedMessages ?? (await storage.listChatMessages<JsonRecord>(chatId).catch(() => []));
      const visible = messages
        .filter((message) => isRecord(message) && !hiddenFromAi(message) && readString(message.id).trim())
        .slice(-MAX_SUMMARY_HIDDEN_MESSAGES);
      for (const message of visible) {
        const messageId = readString(message.id).trim();
        await storage.patchChatMessageExtra(messageId, { hiddenFromAI: true });
        hiddenCount += 1;
      }
    }

    return {
      success: true,
      entry: appended.entry,
      summary: appended.summary,
      hiddenCount,
    };
  });
}

async function executeWriteChatVariable(
  storage: StorageGateway,
  input: ToolRuntimeInput,
  args: JsonRecord,
): Promise<JsonRecord> {
  const chatId = readString(input.chat.id).trim();
  const key = readString(args.key).trim();
  const value = readString(args.value);
  if (!key) return { success: false, error: "Variable key is required." };
  if (!chatId) return { success: false, error: "Chat ID is required." };

  return enqueueChatMutation(chatId, async () => {
    const latestChat = (await storage.get<JsonRecord>("chats", chatId).catch(() => null)) ?? input.chat;
    const metadata = parseRecord(latestChat.metadata);
    const variables = { ...parseRecord(metadata.chatVariables), [key]: value };
    await storage.patchChatMetadata(chatId, { chatVariables: variables });
    input.chat.metadata = { ...metadata, chatVariables: variables };
    return { success: true, key, value };
  });
}

async function executeMusicTool(
  integrations: IntegrationGateway,
  toolName: string,
  args: JsonRecord,
): Promise<unknown> {
  const music = integrations.music;
  if (!music) {
    return { success: false, error: "Music integration is unavailable." };
  }
  switch (toolName) {
    case "music_get_current_playback":
      return music.status(args);
    case "music_resolve_candidates":
      return music.searchCandidates(args);
    case "music_play":
      return music.play(args);
    case "music_set_volume":
      return music.setVolume({ volume: readNumber(args.volume, 50) });
    case "music_feedback":
      return { success: true, recorded: true, action: readString(args.action), videoId: readString(args.videoId) };
    default:
      return { success: false, error: `Unknown music tool: ${toolName}` };
  }
}

export async function executeBuiltInTool(
  deps: { storage: StorageGateway; integrations: IntegrationGateway },
  input: ToolRuntimeInput,
  agent: JsonRecord | null,
  call: LLMToolCall,
): Promise<unknown> {
  const toolName = readString(call.function?.name || call.name).trim();
  const args = parseCallArguments(call);

  switch (toolName) {
    case "roll_dice":
      return executeRollDice(args);
    case "update_game_state":
      return executeUpdateGameState(deps.storage, input, args);
    case "set_expression":
      return {
        success: true,
        characterName: readString(args.characterName).trim(),
        expression: readString(args.expression).trim(),
      };
    case "trigger_event":
      return executeTriggerEvent(deps.storage, input, args);
    case "search_lorebook":
      return executeSearchLorebook(deps.storage, input, args);
    case LOREBOOK_WRITE_TOOL_NAME:
      return executeSaveLorebookEntry(deps.storage, agent, args);
    case "read_chat_summary": {
      const metadata = parseRecord(input.chat.metadata);
      return {
        success: true,
        summary: input.chatSummary ?? (readString(metadata.summary).trim() || ""),
      };
    }
    case "append_chat_summary":
      return executeAppendChatSummary(deps.storage, input, args);
    case "read_chat_variable": {
      const key = readString(args.key).trim();
      const metadata = parseRecord(input.chat.metadata);
      const variables = parseRecord(metadata.chatVariables ?? metadata.variables);
      const exists = Object.prototype.hasOwnProperty.call(variables, key);
      return {
        success: true,
        key,
        value: exists ? variables[key] : null,
        found: exists,
      };
    }
    case "write_chat_variable":
      return executeWriteChatVariable(deps.storage, input, args);
    case "music_get_current_playback":
    case "music_resolve_candidates":
    case "music_play":
    case "music_set_volume":
    case "music_feedback":
      return executeMusicTool(deps.integrations, toolName, args);
    default:
      return { success: false, error: `Unknown built-in tool: ${toolName}` };
  }
}

export async function customToolExecutor(
  integrations: IntegrationGateway,
  call: LLMToolCall,
  tool?: CustomToolRecord,
): Promise<unknown> {
  if (tool?.executionType === "static") {
    return tool.staticResult ?? "";
  }
  const toolName = readString(call.function?.name || call.name).trim();
  const args = parseCallArguments(call);
  return integrations.customTools.execute({
    toolName,
    arguments: args,
  });
}

function parseCharacterWebResearchGrant(
  rawGrant: unknown,
  now: Date,
): { grant: CharacterWebResearchGrant | null; state: CharacterWebResearchGrantState } {
  if (!isRecord(rawGrant)) {
    return { grant: null, state: "missing" };
  }
  const id = readString(rawGrant.id).trim();
  const query = readString(rawGrant.query).trim();
  const expiresAt = readString(rawGrant.expiresAt).trim();
  if (!id || !query || !expiresAt) {
    return { grant: null, state: "missing" };
  }
  const expiresMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= now.getTime()) {
    return { grant: null, state: "expired" };
  }
  return {
    grant: {
      id,
      query,
      allowedDomains: stringArray(rawGrant.allowedDomains)
        .map((domain) => domain.trim())
        .filter(Boolean),
      requestMessageId: readString(rawGrant.requestMessageId).trim(),
      grantedAt: readString(rawGrant.grantedAt).trim(),
      expiresAt,
    },
    state: "active",
  };
}

function buildCharacterWebResearchRequestToolDef(presentation: CharacterWebResearchPresentation): LLMToolDefinition {
  const presentationGuidance =
    presentation === "visible"
      ? "You may offer a brief natural in-character lead-in before requesting research. Never use canned permission boilerplate."
      : "Call this tool silently without announcing, telegraphing, or narrating the lookup in your reply.";

  return {
    name: CHARACTER_WEB_RESEARCH_REQUEST_TOOL_NAME,
    description:
      `Request permission to look up a real-world fact online when information is current or likely to have changed. ` +
      `Do not wait for the user to say to check the web when verifying a real-world detail would genuinely help, ` +
      `and do not use this for ordinary creative roleplay or details already established in the scene. ${presentationGuidance}`,
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Exact concise web search query to request approval for.",
        },
        reason: {
          type: "string",
          description: "Brief plain-language explanation of why this lookup is needed.",
        },
        allowedDomains: {
          type: "array",
          description: "Optional list of specific domains to restrict reading to.",
          items: { type: "string" },
        },
      },
      required: ["query", "reason"],
    },
  };
}

function buildCharacterWebSearchToolDef(grant: CharacterWebResearchGrant): LLMToolDefinition {
  return {
    name: CHARACTER_WEB_SEARCH_TOOL_NAME,
    description:
      `Search the public web for the approved exact query "${grant.query}". ` +
      `Do not invent facts, dates, or citations if results are empty or unavailable. ` +
      `Do not narrate tool calls, search steps, or lookup mechanics in your reply.`,
    parameters: {
      type: "object",
      properties: {
        maxResults: {
          type: "number",
          description: "Maximum number of search results to return (1 to 8, default 5).",
        },
      },
    },
  };
}

function buildCharacterWebReadToolDef(grant: CharacterWebResearchGrant): LLMToolDefinition {
  return {
    name: CHARACTER_WEB_READ_TOOL_NAME,
    description:
      `Read a web page returned for the approved exact query "${grant.query}". ` +
      `Do not invent page content if reading fails or returns empty text. ` +
      `Do not narrate tool calls, browsing steps, or lookup mechanics in your reply.`,
    parameters: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "URL of the page to read.",
        },
      },
      required: ["url"],
    },
  };
}

export async function buildMainToolDefinitions(
  args: BuildMainToolDefinitionsArgs,
): Promise<MainToolDefinitions | null> {
  const metadata = parseRecord(args.chat.metadata);
  const enableTools = boolish(metadata.enableTools, false);
  const webAccessEnabled = boolish(metadata.characterWebAccessEnabled, false);
  if (!enableTools && !webAccessEnabled) return null;

  const allCustomTools = await loadCustomTools(args.storage);
  const toolDefs: LLMToolDefinition[] = [];
  const customTools = new Map<string, CustomToolRecord>();
  const allowedToolNames = new Set<string>();

  if (enableTools) {
    const customById = new Map<string, CustomToolRecord>();
    for (const tool of allCustomTools.values()) {
      customById.set(tool.id, tool);
    }

    const rawSelectionMode = readString(metadata.toolSelectionMode).trim().toLowerCase();
    const activeToolIds = stringArray(metadata.activeToolIds)
      .map((id) => id.trim())
      .filter(Boolean);
    const selectionMode: "all" | "explicit" =
      rawSelectionMode === "explicit"
        ? "explicit"
        : rawSelectionMode === "all"
          ? "all"
          : activeToolIds.length > 0
            ? "explicit"
            : "all";

    if (selectionMode === "all") {
      for (const builtIn of BUILT_IN_TOOLS) {
        if (AGENT_ONLY_TOOL_NAMES.has(builtIn.name)) continue;
        if (allowedToolNames.has(builtIn.name)) continue;
        toolDefs.push({
          name: builtIn.name,
          description: builtIn.description,
          parameters: builtIn.parameters,
        });
        allowedToolNames.add(builtIn.name);
      }
      for (const custom of allCustomTools.values()) {
        if (AGENT_ONLY_TOOL_NAMES.has(custom.name) || allowedToolNames.has(custom.name)) continue;
        toolDefs.push(customToolDefinition(custom));
        customTools.set(custom.name, custom);
        allowedToolNames.add(custom.name);
      }
    } else {
      for (const id of activeToolIds) {
        if (AGENT_ONLY_TOOL_NAMES.has(id) || allowedToolNames.has(id)) continue;
        const builtIn = builtInToolDefinition(id);
        if (builtIn) {
          toolDefs.push(builtIn);
          allowedToolNames.add(builtIn.name);
          continue;
        }
        const custom = allCustomTools.get(id) ?? customById.get(id);
        if (custom && !AGENT_ONLY_TOOL_NAMES.has(custom.name) && !allowedToolNames.has(custom.name)) {
          toolDefs.push(customToolDefinition(custom));
          customTools.set(custom.name, custom);
          allowedToolNames.add(custom.name);
        }
      }
    }
  }

  const policy: "ask" | "always" = metadata.characterWebResearchPolicy === "always" ? "always" : "ask";
  const presentation = characterWebResearchPresentation(metadata);
  const { grant, state: grantState } = parseCharacterWebResearchGrant(
    metadata.characterWebResearchGrant,
    args.now ?? new Date(),
  );

  if (webAccessEnabled) {
    if (grant) {
      for (const webTool of [buildCharacterWebSearchToolDef(grant), buildCharacterWebReadToolDef(grant)]) {
        if (!allowedToolNames.has(webTool.name)) {
          toolDefs.push(webTool);
          allowedToolNames.add(webTool.name);
        }
      }
    } else {
      const requestTool = buildCharacterWebResearchRequestToolDef(presentation);
      if (!allowedToolNames.has(requestTool.name)) {
        toolDefs.push(requestTool);
        allowedToolNames.add(requestTool.name);
      }
    }
  }

  if (toolDefs.length === 0) return null;

  return {
    toolDefs,
    customTools,
    allowedToolNames,
    characterWebResearchGrant: grant,
    characterWebResearchGrantState: grantState,
    characterWebResearchPolicy: policy,
    characterWebResearchPresentation: presentation,
  };
}

function toolErrorJson(code: string, message: string): string {
  return JSON.stringify({ error: { code, message } });
}

export async function executeMainToolCall(args: ExecuteMainToolCallArgs): Promise<string> {
  const toolName = readString(args.call.function?.name || args.call.name).trim();
  const parsedArgs = parseCallArguments(args.call);

  if (!args.allowedToolNames.has(toolName)) {
    if (toolName === CHARACTER_WEB_SEARCH_TOOL_NAME || toolName === CHARACTER_WEB_READ_TOOL_NAME) {
      if (args.characterWebResearchGrantState === "expired") {
        return toolErrorJson(
          "character_web_grant_expired",
          "The approved web research grant has expired. Request permission again.",
        );
      }
      return toolErrorJson(
        "character_web_consent_required",
        "Web research requires user consent before searching or reading pages.",
      );
    }
    return toolErrorJson("tool_not_allowed", `Tool "${toolName}" is not enabled for this chat.`);
  }

  if (toolName === CHARACTER_WEB_RESEARCH_REQUEST_TOOL_NAME) {
    const query = readString(parsedArgs.query).trim();
    const reason = readString(parsedArgs.reason).trim();
    const allowedDomains = stringArray(parsedArgs.allowedDomains)
      .map((domain) => domain.trim())
      .filter(Boolean);
    if (!query || !reason) {
      return toolErrorJson("invalid_tool_arguments", "Both query and reason are required.");
    }
    return JSON.stringify({
      kind: "character_web_research_request",
      query,
      reason,
      allowedDomains,
    });
  }

  if (toolName === CHARACTER_WEB_SEARCH_TOOL_NAME) {
    const grant = args.characterWebResearchGrant;
    if (!grant) {
      return args.characterWebResearchGrantState === "expired"
        ? toolErrorJson("character_web_grant_expired", "The approved web research grant has expired.")
        : toolErrorJson("character_web_consent_required", "Web research requires user consent.");
    }
    const webResearch = args.deps.integrations.webResearch;
    if (!webResearch?.search) {
      return toolErrorJson(
        "character_web_integration_unavailable",
        "Web research search integration is unavailable in this runtime.",
      );
    }
    const rawMax = readNumber(parsedArgs.maxResults, 5);
    const maxResults = Math.max(1, Math.min(8, Math.trunc(rawMax)));
    const result = await webResearch.search({
      chatId: readString(args.input.chat.id).trim(),
      grantId: grant.id,
      query: grant.query,
      maxResults,
    });
    return stringifyToolResult(result);
  }

  if (toolName === CHARACTER_WEB_READ_TOOL_NAME) {
    const grant = args.characterWebResearchGrant;
    if (!grant) {
      return args.characterWebResearchGrantState === "expired"
        ? toolErrorJson("character_web_grant_expired", "The approved web research grant has expired.")
        : toolErrorJson("character_web_consent_required", "Web research requires user consent.");
    }
    const webResearch = args.deps.integrations.webResearch;
    if (!webResearch?.readPage) {
      return toolErrorJson(
        "character_web_integration_unavailable",
        "Web research page reader integration is unavailable in this runtime.",
      );
    }
    const url = readString(parsedArgs.url).trim();
    if (!url) {
      return toolErrorJson("invalid_tool_arguments", "A URL is required to read a web page.");
    }
    const result = await webResearch.readPage({
      chatId: readString(args.input.chat.id).trim(),
      grantId: grant.id,
      query: grant.query,
      url,
    });
    return stringifyToolResult(result);
  }

  if (BUILT_IN_TOOL_MAP.has(toolName) && !AGENT_ONLY_TOOL_NAMES.has(toolName)) {
    const result = await executeBuiltInTool(args.deps, args.input, null, args.call);
    return stringifyToolResult(result);
  }

  const customTool = args.customTools.get(toolName);
  if (customTool) {
    const result = await customToolExecutor(args.deps.integrations, args.call, customTool);
    return stringifyToolResult(result);
  }

  return toolErrorJson("tool_not_found", `Tool "${toolName}" was not found.`);
}
