import { stripConversationPromptTimestamps } from "../core/summaries/transcript-sanitize.js";

export interface DirectMessageCommand {
  type: "dm";
  character: string;
  message: string;
  raw?: string;
  resolvedCharacterId?: string;
  resolvedCharacterName?: string;
}

export interface CreatePersonaCommand {
  type: "create_persona";
  name: string;
  description?: string;
  personality?: string;
  appearance?: string;
  scenario?: string;
  backstory?: string;
}

export interface UpdatePersonaCommand {
  type: "update_persona";
  name: string;
  description?: string;
  personality?: string;
  appearance?: string;
  scenario?: string;
  backstory?: string;
}

export interface CreateCharacterCommand {
  type: "create_character";
  name: string;
  description?: string;
  personality?: string;
  firstMessage?: string;
  scenario?: string;
  mesExample?: string;
  creatorNotes?: string;
  systemPrompt?: string;
  postHistoryInstructions?: string;
  creator?: string;
  characterVersion?: string;
  tags?: string[];
  alternateGreetings?: string[];
  talkativeness?: number;
  backstory?: string;
  appearance?: string;
  fav?: boolean;
  world?: string;
  depthPrompt?: string;
  depthPromptDepth?: number;
  depthPromptRole?: "system" | "user" | "assistant";
}

export interface UpdateCharacterCommand {
  type: "update_character";
  name: string;
  description?: string;
  personality?: string;
  firstMessage?: string;
  scenario?: string;
  mesExample?: string;
  creatorNotes?: string;
  systemPrompt?: string;
  postHistoryInstructions?: string;
  creator?: string;
  characterVersion?: string;
  tags?: string[];
  alternateGreetings?: string[];
  talkativeness?: number;
  backstory?: string;
  appearance?: string;
  fav?: boolean;
  world?: string;
  depthPrompt?: string;
  depthPromptDepth?: number;
  depthPromptRole?: "system" | "user" | "assistant";
}

interface LorebookEntryPayload {
  name: string;
  keys?: string[];
  secondaryKeys?: string[];
  content?: string;
  description?: string;
  constant?: boolean;
  selective?: boolean;
  tag?: string;
}

interface UpdateLorebookEntryPayload extends LorebookEntryPayload {
  matchName?: string;
}

export interface CreateLorebookCommand {
  type: "create_lorebook";
  name: string;
  description?: string;
  category?: string;
  tags?: string[];
  entries?: LorebookEntryPayload[];
}

export interface UpdateLorebookCommand {
  type: "update_lorebook";
  name: string;
  newName?: string;
  description?: string;
  category?: string;
  tags?: string[];
  entries?: UpdateLorebookEntryPayload[];
}

export interface CreatePresetCommand {
  type: "create_preset";
  name: string;
  description?: string;
  variableGroups?: unknown[];
  variableValues?: Record<string, unknown>;
  parameters?: Record<string, unknown>;
  wrapFormat?: string;
  author?: string;
  defaultChoices?: Record<string, unknown>;
  groups?: Array<{
    id?: string;
    name: string;
    parentGroupId?: string | null;
    order?: number;
    enabled?: boolean;
  }>;
  sections?: Array<{
    identifier?: string;
    name: string;
    content?: string;
    role?: string;
    enabled?: boolean;
    isMarker?: boolean;
    groupId?: string | null;
    markerConfig?: Record<string, unknown> | null;
    injectionPosition?: string;
    injectionDepth?: number;
    injectionOrder?: number;
    order?: number;
    forbidOverrides?: boolean;
  }>;
  choiceBlocks?: Array<{
    variableName: string;
    question: string;
    options: Array<{
      id?: string;
      label: string;
      value: string;
    }>;
    multiSelect?: boolean;
    separator?: string;
    randomPick?: boolean;
    sortOrder?: number;
  }>;
}

export type CharacterCommand =
  | { type: "schedule_update"; status?: "online" | "idle" | "dnd" | "offline"; activity?: string; duration?: string }
  | { type: "cross_post"; target: string }
  | { type: "selfie"; context?: string }
  | { type: "memory"; target: string; summary: string }
  | { type: "influence"; content: string }
  | { type: "note"; content: string }
  | { type: "react"; emoji: string }
  | { type: "scene"; scenario: string; background?: string; plan?: string }
  | { type: "spotify"; title: string; artist: string }
  | CreatePersonaCommand
  | CreateCharacterCommand
  | UpdateCharacterCommand
  | UpdatePersonaCommand
  | CreateLorebookCommand
  | UpdateLorebookCommand
  | CreatePresetCommand
  | { type: "create_chat"; character: string; mode?: "conversation" | "roleplay" }
  | { type: "navigate"; panel: string; tab?: string }
  | { type: "fetch"; fetchType: "character" | "persona" | "lorebook" | "chat" | "preset"; name: string }
  | DirectMessageCommand;

const QUOTED_PARAM_BLOCK =
  '[^\\]"\\u201c]*(?:(?:"(?:[^"\\\\]|\\\\[\\s\\S])*"|\\u201c(?:[^\\u201d\\\\]|\\\\[\\s\\S])*\\u201d)[^\\]"\\u201c]*)*';
const ANGLE_QUOTED_PARAM_BLOCK =
  '[^>"\\u201c]*(?:(?:"(?:[^"\\\\]|\\\\[\\s\\S])*"|\\u201c(?:[^\\u201d\\\\]|\\\\[\\s\\S])*\\u201d)[^>"\\u201c]*)*';

const SCHEDULE_UPDATE_RE = new RegExp(`\\[schedule_update:\\s*(${QUOTED_PARAM_BLOCK})\\]`, "gi");
const CROSS_POST_RE = new RegExp(`\\[cross_post:\\s*(${QUOTED_PARAM_BLOCK})\\]`, "gi");
const SELFIE_RE = new RegExp(`\\[selfie(?::\\s*(${QUOTED_PARAM_BLOCK}))?\\]`, "gi");
const MEMORY_BRACKET_RE = new RegExp(`\\[memory:\\s*(${QUOTED_PARAM_BLOCK})\\]`, "gi");
const MEMORY_ANGLE_RE = new RegExp(`<memory:\\s*(${ANGLE_QUOTED_PARAM_BLOCK})>`, "gi");
const INFLUENCE_RE = /<influence>([\s\S]*?)<\/influence>/gi;
const NOTE_RE = /<note>([\s\S]*?)<\/note>/gi;
const REACT_RE = new RegExp(`\\[react:\\s*(${QUOTED_PARAM_BLOCK})\\]`, "gi");
const SCENE_RE = new RegExp(`\\[scene:\\s*(${QUOTED_PARAM_BLOCK})\\]`, "gi");
const SPOTIFY_RE = new RegExp(`\\[spotify:\\s*(${QUOTED_PARAM_BLOCK})\\]`, "gi");
const CREATE_PERSONA_RE = new RegExp(`\\[create_persona:\\s*(${QUOTED_PARAM_BLOCK})\\]`, "gi");
const CREATE_CHARACTER_RE = new RegExp(`\\[create_character:\\s*(${QUOTED_PARAM_BLOCK})\\]`, "gi");
const UPDATE_CHARACTER_RE = new RegExp(`\\[update_character:\\s*(${QUOTED_PARAM_BLOCK})\\]`, "gi");
const UPDATE_PERSONA_RE = new RegExp(`\\[update_persona:\\s*(${QUOTED_PARAM_BLOCK})\\]`, "gi");
const CREATE_LOREBOOK_XML_RE = /<create_lorebook>([\s\S]*?)<\/create_lorebook>/gi;
const UPDATE_LOREBOOK_XML_RE = /<update_lorebook>([\s\S]*?)<\/update_lorebook>/gi;
const CREATE_PRESET_XML_RE = /<create_preset>([\s\S]*?)<\/create_preset>/gi;
const CREATE_LOREBOOK_INLINE_RE = new RegExp(`\\[create_lorebook:\\s*(${QUOTED_PARAM_BLOCK})\\]`, "gi");
const CREATE_CHAT_RE = new RegExp(`\\[create_chat:\\s*(${QUOTED_PARAM_BLOCK})\\]`, "gi");
const NAVIGATE_RE = new RegExp(`\\[navigate:\\s*(${QUOTED_PARAM_BLOCK})\\]`, "gi");
const FETCH_RE = new RegExp(`\\[fetch:\\s*(${QUOTED_PARAM_BLOCK})\\]`, "gi");
const DM_RE = new RegExp(`\\[dm:\\s*(${QUOTED_PARAM_BLOCK})\\]`, "gi");

const SINGLE_EMOJI_RE =
  /^(?:(?:\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)|(?:\p{Regional_Indicator}{2})|(?:[0-9#*]\uFE0F?\u20E3))$/u;

const BARE_MEMORY_RE =
  /^\s*([^,"\u201c\]]+?)\s*,\s*(?:"((?:[^"\\]|\\[\s\S])*)"|\u201c((?:[^\u201d\\]|\\[\s\S])*)\u201d)\s*$/;

const VALID_SCHEDULE_STATUSES = new Set(["online", "idle", "dnd", "offline"]);
const VALID_DEPTH_PROMPT_ROLES = new Set(["system", "user", "assistant"]);
const VALID_FETCH_TYPES = new Set(["character", "persona", "lorebook", "chat", "preset"]);

interface ParsedParamValue {
  value: string;
  quoted: boolean;
}

function unescapeQuotedValue(raw: string): string {
  return raw.replace(/\\(["\\nrt\u201c\u201d])/g, (_match, ch: string) => {
    switch (ch) {
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      default:
        return ch;
    }
  });
}

function unwrapSingleQuotedString(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length < 2) return null;
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return unescapeQuotedValue(trimmed.slice(1, -1));
  }
  if (trimmed.startsWith("\u201c") && trimmed.endsWith("\u201d")) {
    return unescapeQuotedValue(trimmed.slice(1, -1));
  }
  return null;
}

function scanParams(params: string): Map<string, ParsedParamValue> {
  const result = new Map<string, ParsedParamValue>();
  let index = 0;
  const length = params.length;

  while (index < length) {
    while (index < length && /[\s,]/.test(params[index]!)) index += 1;
    if (index >= length) break;

    const keyStart = index;
    while (index < length && /[a-zA-Z0-9_-]/.test(params[index]!)) index += 1;
    const key = params.slice(keyStart, index).toLowerCase();
    while (index < length && /\s/.test(params[index]!)) index += 1;

    if (!key || params[index] !== "=") {
      // Skip until next separator or quoted string to avoid stalling.
      if (params[index] === '"' || params[index] === "\u201c") {
        const closing = params[index] === '"' ? '"' : "\u201d";
        index += 1;
        while (index < length && params[index] !== closing) {
          index += params[index] === "\\" ? 2 : 1;
        }
        if (index < length) index += 1;
      } else {
        index += 1;
      }
      continue;
    }

    index += 1; // consume '='
    while (index < length && /\s/.test(params[index]!)) index += 1;
    if (index >= length) break;

    const quoteChar = params[index];
    if (quoteChar === '"' || quoteChar === "\u201c") {
      const closing = quoteChar === '"' ? '"' : "\u201d";
      index += 1;
      const valueStart = index;
      while (index < length && params[index] !== closing) {
        if (params[index] === "\\" && index + 1 < length) {
          index += 2;
        } else {
          index += 1;
        }
      }
      const rawValue = params.slice(valueStart, index);
      if (index < length && params[index] === closing) index += 1;
      if (!result.has(key)) {
        result.set(key, { value: unescapeQuotedValue(rawValue), quoted: true });
      }
    } else {
      const valueStart = index;
      while (index < length && !/[\s,]/.test(params[index]!)) index += 1;
      const rawValue = params.slice(valueStart, index);
      if (!result.has(key)) {
        result.set(key, { value: rawValue, quoted: false });
      }
    }
  }

  return result;
}

function parseQuotedParam(params: string, key: string, options?: { allowEmpty?: boolean }): string | undefined {
  const entry = scanParams(params).get(key.toLowerCase());
  if (!entry || !entry.quoted) return undefined;
  if (!options?.allowEmpty && entry.value.trim() === "") return undefined;
  return entry.value;
}

function parseScalarParam(params: string, key: string, options?: { allowEmpty?: boolean }): string | undefined {
  const entry = scanParams(params).get(key.toLowerCase());
  if (!entry) return undefined;
  if (!options?.allowEmpty && entry.value.trim() === "") return undefined;
  return entry.value;
}

function parseListValue(raw: string): string[] {
  const separator = raw.includes("||") ? "||" : ",";
  return raw
    .split(separator)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseCharacterCardFields(params: string, allowEmpty: boolean): Omit<CreateCharacterCommand, "type" | "name"> {
  const parsed = scanParams(params);
  const readStr = (key: string): string | undefined => {
    const entry = parsed.get(key);
    if (!entry || !entry.quoted) return undefined;
    if (!allowEmpty && entry.value.trim() === "") return undefined;
    return entry.value;
  };
  const readScalar = (key: string): string | undefined => {
    const entry = parsed.get(key);
    if (!entry) return undefined;
    if (entry.value.trim() === "") return undefined;
    return entry.value.trim();
  };

  const fields: Omit<CreateCharacterCommand, "type" | "name"> = {};

  const description = readStr("description");
  if (description !== undefined) fields.description = description;
  const personality = readStr("personality");
  if (personality !== undefined) fields.personality = personality;
  const firstMessage = readStr("first_mes") ?? readStr("first_message");
  if (firstMessage !== undefined) fields.firstMessage = firstMessage;
  const scenario = readStr("scenario");
  if (scenario !== undefined) fields.scenario = scenario;
  const mesExample = readStr("mes_example");
  if (mesExample !== undefined) fields.mesExample = mesExample;
  const creatorNotes = readStr("creator_notes");
  if (creatorNotes !== undefined) fields.creatorNotes = creatorNotes;
  const systemPrompt = readStr("system_prompt");
  if (systemPrompt !== undefined) fields.systemPrompt = systemPrompt;
  const postHistoryInstructions = readStr("post_history_instructions");
  if (postHistoryInstructions !== undefined) fields.postHistoryInstructions = postHistoryInstructions;
  const creator = readStr("creator");
  if (creator !== undefined) fields.creator = creator;
  const characterVersion = readStr("character_version");
  if (characterVersion !== undefined) fields.characterVersion = characterVersion;
  const backstory = readStr("backstory");
  if (backstory !== undefined) fields.backstory = backstory;
  const appearance = readStr("appearance");
  if (appearance !== undefined) fields.appearance = appearance;
  const world = readStr("world");
  if (world !== undefined) fields.world = world;
  const depthPrompt = readStr("depth_prompt");
  if (depthPrompt !== undefined) fields.depthPrompt = depthPrompt;

  const tagsRaw = readStr("tags");
  if (tagsRaw !== undefined) {
    const tags = parseListValue(tagsRaw);
    if (allowEmpty || tags.length > 0) fields.tags = tags;
  }

  const alternateGreetingsRaw = readStr("alternate_greetings");
  if (alternateGreetingsRaw !== undefined) {
    const alternateGreetings = parseListValue(alternateGreetingsRaw);
    if (allowEmpty || alternateGreetings.length > 0) fields.alternateGreetings = alternateGreetings;
  }

  const talkativenessRaw = readScalar("talkativeness");
  if (talkativenessRaw !== undefined) {
    const parsedNum = Number(talkativenessRaw);
    if (Number.isFinite(parsedNum)) {
      fields.talkativeness = Math.max(0, Math.min(1, parsedNum));
    }
  }

  const favRaw = readScalar("fav")?.toLowerCase();
  if (favRaw === "true") fields.fav = true;
  else if (favRaw === "false") fields.fav = false;

  const depthPromptDepthRaw = readScalar("depth_prompt_depth");
  if (depthPromptDepthRaw !== undefined) {
    const parsedDepth = Number(depthPromptDepthRaw);
    if (Number.isFinite(parsedDepth)) {
      fields.depthPromptDepth = Math.max(0, Math.floor(parsedDepth));
    }
  }

  const depthPromptRoleRaw = readScalar("depth_prompt_role")?.toLowerCase();
  if (depthPromptRoleRaw && VALID_DEPTH_PROMPT_ROLES.has(depthPromptRoleRaw)) {
    fields.depthPromptRole = depthPromptRoleRaw as "system" | "user" | "assistant";
  }

  return fields;
}

function parsePersonaFields(params: string, allowEmpty: boolean): Omit<CreatePersonaCommand, "type" | "name"> {
  const fields: Omit<CreatePersonaCommand, "type" | "name"> = {};
  const description = parseQuotedParam(params, "description", { allowEmpty });
  if (description !== undefined) fields.description = description;
  const personality = parseQuotedParam(params, "personality", { allowEmpty });
  if (personality !== undefined) fields.personality = personality;
  const appearance = parseQuotedParam(params, "appearance", { allowEmpty });
  if (appearance !== undefined) fields.appearance = appearance;
  const scenario = parseQuotedParam(params, "scenario", { allowEmpty });
  if (scenario !== undefined) fields.scenario = scenario;
  const backstory = parseQuotedParam(params, "backstory", { allowEmpty });
  if (backstory !== undefined) fields.backstory = backstory;
  return fields;
}

const SCENE_KEY_NAMES = ["scenario", "description", "prompt", "background", "plan"] as const;
const SCENE_KEY_RE = /\b(?:scenario|description|prompt|background|plan)\s*=/i;

function parseSceneKeyValue(params: string, key: string): string | undefined {
  const quoted = parseQuotedParam(params, key);
  if (quoted !== undefined) return quoted.trim() || undefined;

  const keyPattern = new RegExp(
    `(?:^|[\\s,])${key}\\s*=\\s*(?!["\\u201c])([\\s\\S]*?)(?=(?:,\\s*|\\s+)(?:${SCENE_KEY_NAMES.join("|")})\\s*=|$)`,
    "i",
  );
  const match = keyPattern.exec(params);
  if (!match) return undefined;
  const cleaned = match[1]!.replace(/,\s*$/, "").trim();
  return cleaned || undefined;
}

function parseSceneCommand(
  params: string,
): { type: "scene"; scenario: string; background?: string; plan?: string } | null {
  const trimmed = params.trim();
  if (!trimmed) return null;

  if (!SCENE_KEY_RE.test(trimmed)) {
    const bare = (unwrapSingleQuotedString(trimmed) ?? trimmed).trim();
    return bare ? { type: "scene", scenario: bare } : null;
  }

  const scenario =
    parseSceneKeyValue(trimmed, "scenario") ??
    parseSceneKeyValue(trimmed, "description") ??
    parseSceneKeyValue(trimmed, "prompt");
  if (!scenario) return null;

  const background = parseSceneKeyValue(trimmed, "background");
  const plan = parseSceneKeyValue(trimmed, "plan");
  return {
    type: "scene",
    scenario,
    ...(background ? { background } : {}),
    ...(plan ? { plan } : {}),
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readOptionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function readStringArrayField(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((s) => s.trim());
  }
  if (typeof value === "string" && value.trim()) {
    return parseListValue(value);
  }
  return undefined;
}

function parseLorebookEntriesJson(raw: unknown): UpdateLorebookEntryPayload[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const entries: UpdateLorebookEntryPayload[] = [];
  for (const item of raw) {
    if (!isPlainRecord(item)) continue;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!name) continue;
    const entry: UpdateLorebookEntryPayload = { name };
    if (typeof item.matchName === "string" && item.matchName.trim()) entry.matchName = item.matchName.trim();
    const keys = readStringArrayField(item.keys);
    if (keys !== undefined) entry.keys = keys;
    const secondaryKeys = readStringArrayField(item.secondaryKeys);
    if (secondaryKeys !== undefined) entry.secondaryKeys = secondaryKeys;
    if (typeof item.content === "string") entry.content = item.content;
    if (typeof item.description === "string") entry.description = item.description;
    if (typeof item.constant === "boolean") entry.constant = item.constant;
    if (typeof item.selective === "boolean") entry.selective = item.selective;
    if (typeof item.tag === "string") entry.tag = item.tag;
    entries.push(entry);
  }
  return entries;
}

function parseCreateLorebookJson(raw: string): CreateLorebookCommand | null {
  try {
    const parsed: unknown = JSON.parse(raw.trim());
    if (!isPlainRecord(parsed)) return null;
    const name = typeof parsed.name === "string" ? parsed.name.trim() : "";
    if (!name) return null;
    const entries = parseLorebookEntriesJson(parsed.entries);
    return {
      type: "create_lorebook",
      name,
      ...(typeof parsed.description === "string" ? { description: parsed.description } : {}),
      ...(typeof parsed.category === "string" ? { category: parsed.category } : {}),
      ...(readStringArrayField(parsed.tags) !== undefined ? { tags: readStringArrayField(parsed.tags) } : {}),
      ...(entries ? { entries } : {}),
    };
  } catch {
    return null;
  }
}

function parseUpdateLorebookJson(raw: string): UpdateLorebookCommand | null {
  try {
    const parsed: unknown = JSON.parse(raw.trim());
    if (!isPlainRecord(parsed)) return null;
    const name = typeof parsed.name === "string" ? parsed.name.trim() : "";
    if (!name) return null;
    const entries = parseLorebookEntriesJson(parsed.entries);
    return {
      type: "update_lorebook",
      name,
      ...(typeof parsed.newName === "string" && parsed.newName.trim() ? { newName: parsed.newName.trim() } : {}),
      ...(typeof parsed.description === "string" ? { description: parsed.description } : {}),
      ...(typeof parsed.category === "string" ? { category: parsed.category } : {}),
      ...(readStringArrayField(parsed.tags) !== undefined ? { tags: readStringArrayField(parsed.tags) } : {}),
      ...(entries ? { entries } : {}),
    };
  } catch {
    return null;
  }
}

function parseCreatePresetJson(raw: string): CreatePresetCommand | null {
  try {
    const parsed: unknown = JSON.parse(raw.trim());
    if (!isPlainRecord(parsed)) return null;
    const name = typeof parsed.name === "string" ? parsed.name.trim() : "";
    if (!name) return null;

    const command: CreatePresetCommand = {
      type: "create_preset",
      name,
    };

    if (typeof parsed.description === "string") command.description = parsed.description;
    if (Array.isArray(parsed.variableGroups)) command.variableGroups = parsed.variableGroups;
    if (isPlainRecord(parsed.variableValues)) command.variableValues = parsed.variableValues;
    if (isPlainRecord(parsed.parameters)) command.parameters = parsed.parameters;
    if (typeof parsed.wrapFormat === "string") command.wrapFormat = parsed.wrapFormat;
    if (typeof parsed.author === "string") command.author = parsed.author;
    if (isPlainRecord(parsed.defaultChoices)) command.defaultChoices = parsed.defaultChoices;

    if (Array.isArray(parsed.groups)) {
      const groups: NonNullable<CreatePresetCommand["groups"]> = [];
      for (const item of parsed.groups) {
        if (!isPlainRecord(item)) continue;
        const groupName = typeof item.name === "string" ? item.name.trim() : "";
        if (!groupName) continue;
        groups.push({
          ...(typeof item.id === "string" ? { id: item.id } : {}),
          name: groupName,
          ...(typeof item.parentGroupId === "string" || item.parentGroupId === null
            ? { parentGroupId: item.parentGroupId }
            : {}),
          ...(typeof item.order === "number" && Number.isFinite(item.order) ? { order: item.order } : {}),
          ...(typeof item.enabled === "boolean" ? { enabled: item.enabled } : {}),
        });
      }
      command.groups = groups;
    }

    if (Array.isArray(parsed.sections)) {
      const sections: NonNullable<CreatePresetCommand["sections"]> = [];
      for (const item of parsed.sections) {
        if (!isPlainRecord(item)) continue;
        const sectionName = typeof item.name === "string" ? item.name.trim() : "";
        if (!sectionName) continue;
        sections.push({
          ...(typeof item.identifier === "string" ? { identifier: item.identifier } : {}),
          name: sectionName,
          ...(typeof item.content === "string" ? { content: item.content } : {}),
          ...(typeof item.role === "string" ? { role: item.role } : {}),
          ...(typeof item.enabled === "boolean" ? { enabled: item.enabled } : {}),
          ...(typeof item.isMarker === "boolean" ? { isMarker: item.isMarker } : {}),
          ...(typeof item.groupId === "string" || item.groupId === null ? { groupId: item.groupId } : {}),
          ...(isPlainRecord(item.markerConfig) || item.markerConfig === null
            ? { markerConfig: item.markerConfig }
            : {}),
          ...(typeof item.injectionPosition === "string" ? { injectionPosition: item.injectionPosition } : {}),
          ...(typeof item.injectionDepth === "number" && Number.isFinite(item.injectionDepth)
            ? { injectionDepth: item.injectionDepth }
            : {}),
          ...(typeof item.injectionOrder === "number" && Number.isFinite(item.injectionOrder)
            ? { injectionOrder: item.injectionOrder }
            : {}),
          ...(typeof item.order === "number" && Number.isFinite(item.order) ? { order: item.order } : {}),
          ...(typeof item.forbidOverrides === "boolean" ? { forbidOverrides: item.forbidOverrides } : {}),
        });
      }
      command.sections = sections;
    }

    if (Array.isArray(parsed.choiceBlocks)) {
      const choiceBlocks: NonNullable<CreatePresetCommand["choiceBlocks"]> = [];
      for (const item of parsed.choiceBlocks) {
        if (!isPlainRecord(item)) continue;
        const variableName = typeof item.variableName === "string" ? item.variableName.trim() : "";
        const question = typeof item.question === "string" ? item.question.trim() : "";
        if (!variableName || !question || !Array.isArray(item.options)) continue;
        const options: Array<{ id?: string; label: string; value: string }> = [];
        for (const option of item.options) {
          if (!isPlainRecord(option)) continue;
          const label = readOptionalString(option.label);
          const value = readOptionalString(option.value);
          if (label === undefined || value === undefined) continue;
          options.push({
            ...(typeof option.id === "string" ? { id: option.id } : {}),
            label,
            value,
          });
        }
        choiceBlocks.push({
          variableName,
          question,
          options,
          ...(typeof item.multiSelect === "boolean" ? { multiSelect: item.multiSelect } : {}),
          ...(typeof item.separator === "string" ? { separator: item.separator } : {}),
          ...(typeof item.randomPick === "boolean" ? { randomPick: item.randomPick } : {}),
          ...(typeof item.sortOrder === "number" && Number.isFinite(item.sortOrder)
            ? { sortOrder: item.sortOrder }
            : {}),
        });
      }
      command.choiceBlocks = choiceBlocks;
    }

    return command;
  } catch {
    return null;
  }
}

function parseInlineLorebookEntries(raw: string): LorebookEntryPayload[] {
  const entries: LorebookEntryPayload[] = [];
  for (const chunk of raw.split("||")) {
    const parts = chunk.split("|").map((part) => part.trim());
    const name = parts[0] ?? "";
    if (!name) continue;
    const keys = (parts[1] ?? "")
      .split(",")
      .map((key) => key.trim())
      .filter(Boolean);
    const content = parts[2] ?? "";
    const description = parts[3] ?? "";
    entries.push({
      name,
      ...(keys.length > 0 ? { keys } : {}),
      ...(content ? { content } : {}),
      ...(description ? { description } : {}),
    });
  }
  return entries;
}

function parseMemoryParams(
  params: string,
  allowBare: boolean,
): { type: "memory"; target: string; summary: string } | null {
  if (allowBare && !/^\s*target\s*=/i.test(params)) {
    const bareMatch = BARE_MEMORY_RE.exec(params);
    if (bareMatch) {
      const target = bareMatch[1]!.trim();
      const summary = unescapeQuotedValue(bareMatch[2] ?? bareMatch[3] ?? "").trim();
      if (target && summary) return { type: "memory", target, summary };
    }
  }
  const target = parseQuotedParam(params, "target")?.trim();
  const summary = parseQuotedParam(params, "summary")?.trim();
  if (!target || !summary) return null;
  return { type: "memory", target, summary };
}

export function parseReactionEmoji(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return SINGLE_EMOJI_RE.test(trimmed) ? trimmed : null;
}

export function parseCharacterCommands(
  content: string,
  options?: { allowAngleMemoryCommands?: boolean },
): { cleanContent: string; commands: CharacterCommand[] } {
  const commands: CharacterCommand[] = [];
  const allowAngleMemoryCommands = options?.allowAngleMemoryCommands === true;

  for (const match of content.matchAll(SCHEDULE_UPDATE_RE)) {
    const params = match[1] ?? "";
    const rawStatus = parseScalarParam(params, "status")?.trim().toLowerCase();
    const status =
      rawStatus && VALID_SCHEDULE_STATUSES.has(rawStatus)
        ? (rawStatus as "online" | "idle" | "dnd" | "offline")
        : undefined;
    const activity = parseQuotedParam(params, "activity", { allowEmpty: true });
    const duration = parseScalarParam(params, "duration")?.trim();
    if (status || activity !== undefined || duration) {
      commands.push({
        type: "schedule_update",
        ...(status ? { status } : {}),
        ...(activity !== undefined ? { activity } : {}),
        ...(duration ? { duration } : {}),
      });
    }
  }

  for (const match of content.matchAll(CROSS_POST_RE)) {
    const params = match[1] ?? "";
    const target = parseQuotedParam(params, "target")?.trim();
    if (target) commands.push({ type: "cross_post", target });
  }

  for (const match of content.matchAll(SELFIE_RE)) {
    const body = (match[1] ?? "").trim();
    if (!body) {
      commands.push({ type: "selfie" });
      continue;
    }
    const keyed = parseQuotedParam(body, "context")?.trim();
    const context = keyed ?? unwrapSingleQuotedString(body)?.trim() ?? body;
    commands.push(context ? { type: "selfie", context } : { type: "selfie" });
  }

  for (const match of content.matchAll(MEMORY_BRACKET_RE)) {
    const memory = parseMemoryParams(match[1] ?? "", true);
    if (memory) commands.push(memory);
  }

  if (allowAngleMemoryCommands) {
    for (const match of content.matchAll(MEMORY_ANGLE_RE)) {
      const memory = parseMemoryParams(match[1] ?? "", false);
      if (memory) commands.push(memory);
    }
  }

  for (const match of content.matchAll(INFLUENCE_RE)) {
    const sanitized = stripConversationPromptTimestamps(match[1] ?? "");
    if (sanitized) commands.push({ type: "influence", content: sanitized });
  }

  for (const match of content.matchAll(NOTE_RE)) {
    const sanitized = stripConversationPromptTimestamps(match[1] ?? "");
    if (sanitized) commands.push({ type: "note", content: sanitized });
  }

  for (const match of content.matchAll(REACT_RE)) {
    const body = (match[1] ?? "").trim();
    const rawEmoji = parseScalarParam(body, "emoji") ?? unwrapSingleQuotedString(body) ?? body;
    const emoji = parseReactionEmoji(rawEmoji);
    if (emoji) commands.push({ type: "react", emoji });
  }

  for (const match of content.matchAll(SCENE_RE)) {
    const scene = parseSceneCommand(match[1] ?? "");
    if (scene) commands.push(scene);
  }

  for (const match of content.matchAll(SPOTIFY_RE)) {
    const params = match[1] ?? "";
    const title = parseQuotedParam(params, "title", { allowEmpty: true })?.trim() ?? "";
    const artist = parseQuotedParam(params, "artist", { allowEmpty: true })?.trim() ?? "";
    commands.push({ type: "spotify", title, artist });
  }

  for (const match of content.matchAll(CREATE_PERSONA_RE)) {
    const params = match[1] ?? "";
    const name = parseQuotedParam(params, "name")?.trim();
    if (!name) continue;
    commands.push({ type: "create_persona", name, ...parsePersonaFields(params, false) });
  }

  for (const match of content.matchAll(CREATE_CHARACTER_RE)) {
    const params = match[1] ?? "";
    const name = parseQuotedParam(params, "name")?.trim();
    if (!name) continue;
    commands.push({ type: "create_character", name, ...parseCharacterCardFields(params, false) });
  }

  for (const match of content.matchAll(UPDATE_CHARACTER_RE)) {
    const params = match[1] ?? "";
    const name = parseQuotedParam(params, "name")?.trim();
    if (!name) continue;
    commands.push({ type: "update_character", name, ...parseCharacterCardFields(params, true) });
  }

  for (const match of content.matchAll(UPDATE_PERSONA_RE)) {
    const params = match[1] ?? "";
    const name = parseQuotedParam(params, "name")?.trim();
    if (!name) continue;
    commands.push({ type: "update_persona", name, ...parsePersonaFields(params, true) });
  }

  for (const match of content.matchAll(CREATE_LOREBOOK_XML_RE)) {
    const lorebook = parseCreateLorebookJson(match[1] ?? "");
    if (lorebook) commands.push(lorebook);
  }

  for (const match of content.matchAll(UPDATE_LOREBOOK_XML_RE)) {
    const lorebook = parseUpdateLorebookJson(match[1] ?? "");
    if (lorebook) commands.push(lorebook);
  }

  for (const match of content.matchAll(CREATE_PRESET_XML_RE)) {
    const preset = parseCreatePresetJson(match[1] ?? "");
    if (preset) commands.push(preset);
  }

  for (const match of content.matchAll(CREATE_LOREBOOK_INLINE_RE)) {
    const params = match[1] ?? "";
    const name = parseQuotedParam(params, "name")?.trim();
    if (!name) continue;
    const description = parseQuotedParam(params, "description");
    const category = parseQuotedParam(params, "category");
    const tagsRaw = parseQuotedParam(params, "tags");
    const entriesRaw = parseQuotedParam(params, "entries");
    const entries = entriesRaw ? parseInlineLorebookEntries(entriesRaw) : undefined;
    commands.push({
      type: "create_lorebook",
      name,
      ...(description !== undefined ? { description } : {}),
      ...(category !== undefined ? { category } : {}),
      ...(tagsRaw !== undefined ? { tags: parseListValue(tagsRaw) } : {}),
      ...(entries && entries.length > 0 ? { entries } : {}),
    });
  }

  for (const match of content.matchAll(CREATE_CHAT_RE)) {
    const params = match[1] ?? "";
    const character = (parseQuotedParam(params, "character") ?? parseQuotedParam(params, "name"))?.trim();
    if (!character) continue;
    const rawMode = parseScalarParam(params, "mode")?.trim().toLowerCase();
    const mode = rawMode === "conversation" || rawMode === "roleplay" ? rawMode : undefined;
    commands.push({ type: "create_chat", character, ...(mode ? { mode } : {}) });
  }

  for (const match of content.matchAll(NAVIGATE_RE)) {
    const params = match[1] ?? "";
    const panel = parseScalarParam(params, "panel")?.trim();
    if (!panel) continue;
    const tab = parseScalarParam(params, "tab")?.trim();
    commands.push({ type: "navigate", panel, ...(tab ? { tab } : {}) });
  }

  for (const match of content.matchAll(FETCH_RE)) {
    const params = match[1] ?? "";
    const name = parseQuotedParam(params, "name")?.trim();
    if (!name) continue;
    const rawType = parseScalarParam(params, "type")?.trim().toLowerCase();
    const fetchType =
      rawType && VALID_FETCH_TYPES.has(rawType)
        ? (rawType as "character" | "persona" | "lorebook" | "chat" | "preset")
        : "character";
    commands.push({ type: "fetch", fetchType, name });
  }

  if (commands.length === 0) {
    return { cleanContent: content, commands };
  }

  let cleanContent = content
    .replace(SCHEDULE_UPDATE_RE, "")
    .replace(CROSS_POST_RE, "")
    .replace(SELFIE_RE, "")
    .replace(MEMORY_BRACKET_RE, "")
    .replace(INFLUENCE_RE, "")
    .replace(NOTE_RE, "")
    .replace(REACT_RE, "")
    .replace(SCENE_RE, "")
    .replace(SPOTIFY_RE, "")
    .replace(CREATE_PERSONA_RE, "")
    .replace(CREATE_CHARACTER_RE, "")
    .replace(UPDATE_CHARACTER_RE, "")
    .replace(UPDATE_PERSONA_RE, "")
    .replace(CREATE_LOREBOOK_XML_RE, "")
    .replace(UPDATE_LOREBOOK_XML_RE, "")
    .replace(CREATE_PRESET_XML_RE, "")
    .replace(CREATE_LOREBOOK_INLINE_RE, "")
    .replace(CREATE_CHAT_RE, "")
    .replace(NAVIGATE_RE, "")
    .replace(FETCH_RE, "");

  if (allowAngleMemoryCommands) {
    cleanContent = cleanContent.replace(MEMORY_ANGLE_RE, "");
  }

  cleanContent = cleanContent.replace(/\n{3,}/g, "\n\n").trim();

  return { cleanContent, commands };
}

export function parseDirectMessageCommands(content: string): {
  cleanContent: string;
  commands: DirectMessageCommand[];
  invalidCommands: number;
  invalidCommandRaws: string[];
} {
  const commands: DirectMessageCommand[] = [];
  const invalidCommandRaws: string[] = [];
  let invalidCommands = 0;
  let matchedAny = false;

  for (const match of content.matchAll(DM_RE)) {
    matchedAny = true;
    const raw = match[0];
    const params = match[1] ?? "";
    const character = parseQuotedParam(params, "character")?.trim() ?? "";
    const rawMessage = parseQuotedParam(params, "message") ?? "";
    const message = stripConversationPromptTimestamps(rawMessage);
    if (!character || !message) {
      invalidCommands += 1;
      invalidCommandRaws.push(raw);
      continue;
    }
    commands.push({ type: "dm", character, message, raw });
  }

  const cleanContent = matchedAny
    ? content
        .replace(DM_RE, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
    : content;

  return {
    cleanContent,
    commands,
    invalidCommands,
    invalidCommandRaws,
  };
}
