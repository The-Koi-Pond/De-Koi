import type { TrackerState } from "./tracker-state.js";

export type AgentPhase = "pre_generation" | "parallel" | "post_processing";

export type AgentResultType =
  | "game_state_update"
  | "text_rewrite"
  | "sprite_change"
  | "echo_message"
  | "quest_update"
  | "image_prompt"
  | "context_injection"
  | "continuity_check"
  | "director_event"
  | "lorebook_update"
  | "character_card_update"
  | "prompt_review"
  | "background_change"
  | "character_tracker_update"
  | "persona_stats_update"
  | "custom_tracker_update"
  | "chat_summary"
  | "music_control"
  | "cyoa_choices"
  | "secret_plot";

export interface ToolParameterProperty {
  type: "string" | "number" | "boolean" | "array" | "object";
  description?: string;
  enum?: string[];
  items?: ToolParameterProperty;
  default?: unknown;
}

export interface ToolParameterSchema {
  type: "object" | "string" | "number" | "boolean" | "array";
  description?: string;
  properties?: Record<string, ToolParameterProperty>;
  required?: string[];
  items?: ToolParameterProperty;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: ToolParameterSchema;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ToolResult {
  toolCallId: string;
  name: string;
  result: string;
  success: boolean;
}

export interface CustomTool {
  id: string;
  name: string;
  description: string;
  parametersSchema: ToolParameterSchema;
  executionType: "webhook" | "static";
  webhookUrl: string | null;
  staticResult: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AgentToolConfig {
  tools: ToolDefinition[];
  maxCallsPerTurn: number;
  parallelCalls: boolean;
}

export interface AgentConfig {
  id: string;
  type: string;
  name: string;
  description: string;
  credit: string;
  imagePath?: string | null;
  phase: AgentPhase;
  enabled: boolean;
  connectionId: string | null;
  resultType?: AgentResultType;
  promptTemplate: string;
  settings: Record<string, unknown>;
  tools: ToolDefinition[];
  toolConfig: AgentToolConfig | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentResult {
  agentId: string;
  agentType: string;
  type: AgentResultType;
  data: unknown;
  tokensUsed: number;
  durationMs: number;
  success: boolean;
  error: string | null;
}

export interface AgentDebugEntry {
  level?: "debug" | "info" | "warn" | "error";
  phase: string;
  message?: string;
  args?: unknown[];
  agents?: Array<{ type: string; name: string; model: string; maxTokens: number }>;
  results?: AgentResult[];
  toolCall?: { name: string; arguments: string; allowed: boolean };
  toolResult?: { name: string; result: string; success: boolean };
  batchMaxTokens?: number;
  timestamp: number;
}

export interface AgentContext {
  chatId: string;
  chatMode: string;
  recentMessages: Array<{
    role: string;
    content: string;
    characterId?: string;
    gameState?: TrackerState | null;
  }>;
  mainResponse: string | null;
  mainResponseCharacterId?: string | null;
  gameState: TrackerState | null;
  characters: Array<{
    id: string;
    name: string;
    description: string;
    avatarUrl?: string;
    avatarFilePath?: string;
    avatarFilename?: string;
    personality?: string;
    scenario?: string;
    creatorNotes?: string;
    systemPrompt?: string;
    backstory?: string;
    appearance?: string;
    mesExample?: string;
    firstMes?: string;
    postHistoryInstructions?: string;
  }>;
  persona: {
    name: string;
    description: string;
    avatarUrl?: string;
    avatarFilePath?: string;
    avatarFilename?: string;
    personality?: string;
    backstory?: string;
    appearance?: string;
    scenario?: string;
    personaStats?: {
      enabled: boolean;
      bars: Array<{ name: string; value: number; max: number; color: string }>;
    };
    rpgStats?: {
      enabled: boolean;
      attributes: Array<{ name: string; value: number }>;
      hp: { value: number; max: number };
    };
  } | null;
  memory: Record<string, unknown>;
  debugSink?: (entry: Omit<AgentDebugEntry, "timestamp"> & { timestamp?: number }) => void;
  activatedLorebookEntries: Array<{
    id: string;
    name: string;
    content: string;
    tag: string;
    matchedKeys?: string[];
    keys?: string[];
    secondaryKeys?: string[];
  }> | null;
  writableLorebookIds: string[] | null;
  chatSummary: string | null;
  preGenInjections?: Array<{ agentType: string; agentName?: string; text: string }>;
  parallelResults?: AgentResult[];
  streaming?: boolean;
  debugMode?: boolean;
  signal?: AbortSignal;
}

export const BUILT_IN_AGENT_IDS = {
  WORLD_STATE: "world-state",
  CONTINUITY: "continuity",
  EXPRESSION: "expression",
  ECHO_CHAMBER: "echo-chamber",
  QUEST: "quest",
  ILLUSTRATOR: "illustrator",
  LOREBOOK_KEEPER: "lorebook-keeper",
  CARD_EVOLUTION_AUDITOR: "card-evolution-auditor",
  PROMPT_REVIEWER: "prompt-reviewer",
  COMBAT: "combat",
  BACKGROUND: "background",
  CHARACTER_TRACKER: "character-tracker",
  PERSONA_STATS: "persona-stats",
  HTML: "html",
  CHAT_SUMMARY: "chat-summary",
  MUSIC_DJ: "music-dj",
  EDITOR: "editor",
  KNOWLEDGE_RETRIEVAL: "knowledge-retrieval",
  KNOWLEDGE_ROUTER: "knowledge-router",
  SCHEDULE_PLANNER: "schedule-planner",
  RESPONSE_ORCHESTRATOR: "response-orchestrator",
  AUTONOMOUS_MESSENGER: "autonomous-messenger",
  CUSTOM_TRACKER: "custom-tracker",
  CYOA: "cyoa",
} as const;

export type AgentCategory = "writer" | "tracker" | "misc";

export type AgentChatMode = "conversation" | "roleplay" | "visual_novel";

export interface BuiltInAgentMeta {
  id: string;
  name: string;
  description: string;
  credit: string;
  phase: AgentPhase;
  category: AgentCategory;
  enabledByDefault: boolean;
  defaultInjectAsSection?: boolean;
  modeAllowlist?: AgentChatMode[];
}

export const BUILT_IN_AGENTS: BuiltInAgentMeta[] = [
  {
    id: BUILT_IN_AGENT_IDS.CONTINUITY,
    name: "Continuity Checker",
    description: "Checks replies against established canon, lore, and recent scene details.",
    credit: "Marinara Dev Team",
    phase: "post_processing",
    category: "writer",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.ECHO_CHAMBER,
    name: "Echo Chamber",
    description: "Produces in-world echo commentary or parallel side reactions.",
    credit: "Marinara Dev Team",
    phase: "parallel",
    category: "misc",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.PROMPT_REVIEWER,
    name: "Prompt Reviewer",
    description: "Reviews assembled prompt context before generation.",
    credit: "Marinara Dev Team",
    phase: "pre_generation",
    category: "writer",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.WORLD_STATE,
    name: "World State",
    description: "Tracks date, time, location, weather, temperature, and recent scene events.",
    credit: "Marinara Dev Team",
    phase: "post_processing",
    category: "tracker",
    enabledByDefault: false,
    defaultInjectAsSection: true,
  },
  {
    id: BUILT_IN_AGENT_IDS.EXPRESSION,
    name: "Expression Engine",
    description: "Selects character sprite expressions matching each reply.",
    credit: "Marinara Dev Team",
    phase: "post_processing",
    category: "tracker",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.QUEST,
    name: "Quest Tracker",
    description: "Tracks active quests, stage progression, objectives, and rewards.",
    credit: "Marinara Dev Team",
    phase: "post_processing",
    category: "tracker",
    enabledByDefault: false,
    defaultInjectAsSection: true,
  },
  {
    id: BUILT_IN_AGENT_IDS.BACKGROUND,
    name: "Background",
    description: "Selects matching scene backgrounds based on narrative location changes.",
    credit: "Marinara Dev Team",
    phase: "post_processing",
    category: "tracker",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.CHARACTER_TRACKER,
    name: "Character Tracker",
    description: "Tracks present characters, moods, outfits, stats, and inner thoughts.",
    credit: "Marinara Dev Team",
    phase: "post_processing",
    category: "tracker",
    enabledByDefault: false,
    defaultInjectAsSection: true,
  },
  {
    id: BUILT_IN_AGENT_IDS.PERSONA_STATS,
    name: "Persona Stats",
    description: "Tracks persona stat bars and status changes over time.",
    credit: "Marinara Dev Team",
    phase: "post_processing",
    category: "tracker",
    enabledByDefault: false,
    defaultInjectAsSection: true,
  },
  {
    id: BUILT_IN_AGENT_IDS.CUSTOM_TRACKER,
    name: "Custom Tracker",
    description: "Tracks user-defined custom tracker fields and values.",
    credit: "Marinara Dev Team",
    phase: "post_processing",
    category: "tracker",
    enabledByDefault: false,
    defaultInjectAsSection: true,
  },
  {
    id: BUILT_IN_AGENT_IDS.ILLUSTRATOR,
    name: "Illustrator",
    description: "Generates scene illustrations and visual prompts from the narrative.",
    credit: "Marinara Dev Team",
    phase: "post_processing",
    category: "misc",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.LOREBOOK_KEEPER,
    name: "Lorebook Keeper",
    description: "Extracts new world facts and updates lorebook entries from the story.",
    credit: "Marinara Dev Team",
    phase: "post_processing",
    category: "misc",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.CARD_EVOLUTION_AUDITOR,
    name: "Card Evolution Auditor",
    description: "Suggests updates to character card fields as relationships and events evolve.",
    credit: "Marinara Dev Team",
    phase: "post_processing",
    category: "tracker",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.COMBAT,
    name: "Combat",
    description: "Resolves combat mechanics, dice rolls, and HP/stat changes.",
    credit: "Marinara Dev Team",
    phase: "parallel",
    category: "misc",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.HTML,
    name: "Immersive HTML",
    description: "Injects formatting guidance for rich interactive HTML elements in replies.",
    credit: "Marinara Dev Team",
    phase: "pre_generation",
    category: "misc",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.CHAT_SUMMARY,
    name: "Automated Chat Summary",
    description: "Maintains rolling summaries of the conversation for long-term context.",
    credit: "Marinara Dev Team",
    phase: "post_processing",
    category: "misc",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.MUSIC_DJ,
    name: "Music Player",
    description: "Selects and controls background music tracks matching the scene mood.",
    credit: "Marinara Dev Team",
    phase: "post_processing",
    category: "misc",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.EDITOR,
    name: "Consistency Editor",
    description: "Revises generated replies to fix consistency and prose issues.",
    credit: "Marinara Dev Team",
    phase: "post_processing",
    category: "writer",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.KNOWLEDGE_RETRIEVAL,
    name: "Knowledge Retrieval",
    description: "Retrieves relevant lorebook entries and canon context before generation.",
    credit: "Marinara Dev Team",
    phase: "pre_generation",
    category: "writer",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.KNOWLEDGE_ROUTER,
    name: "Knowledge Router",
    description: "Selects and routes relevant lorebook context for the current turn.",
    credit: "Marinara Dev Team",
    phase: "pre_generation",
    category: "writer",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.SCHEDULE_PLANNER,
    name: "Schedule Planner",
    description: "Plans character daily schedules and availability in Conversation mode.",
    credit: "Marinara Dev Team",
    phase: "pre_generation",
    category: "tracker",
    enabledByDefault: false,
    modeAllowlist: ["conversation"],
  },
  {
    id: BUILT_IN_AGENT_IDS.RESPONSE_ORCHESTRATOR,
    name: "Response Orchestrator",
    description: "Coordinates typing cadence, delays, and multi-character replies in Conversation mode.",
    credit: "Marinara Dev Team",
    phase: "pre_generation",
    category: "misc",
    enabledByDefault: false,
    modeAllowlist: ["conversation"],
  },
  {
    id: BUILT_IN_AGENT_IDS.AUTONOMOUS_MESSENGER,
    name: "Autonomous Messenger",
    description: "Generates unprompted follow-up messages from characters in Conversation mode.",
    credit: "Marinara Dev Team",
    phase: "parallel",
    category: "misc",
    enabledByDefault: false,
    modeAllowlist: ["conversation"],
  },
  {
    id: BUILT_IN_AGENT_IDS.CYOA,
    name: "CYOA Choices",
    description: "Generates suggested next-action choices for roleplay turns.",
    credit: "Marinara Dev Team",
    phase: "post_processing",
    category: "misc",
    enabledByDefault: false,
    modeAllowlist: ["roleplay", "visual_novel"],
  },
];

const RETIRED_NARRATIVE_AGENT_IDS = new Set(["narrative-craft", "prose-guardian", "director", "secret-plot-driver"]);

const AGENT_FREE_CHAT_MODES = new Set(["fanfic", "trance"]);

const CONVERSATION_ALLOWED_BUILT_IN_AGENT_IDS = new Set<string>([
  BUILT_IN_AGENT_IDS.SCHEDULE_PLANNER,
  BUILT_IN_AGENT_IDS.RESPONSE_ORCHESTRATOR,
  BUILT_IN_AGENT_IDS.AUTONOMOUS_MESSENGER,
  BUILT_IN_AGENT_IDS.ILLUSTRATOR,
  BUILT_IN_AGENT_IDS.MUSIC_DJ,
]);

const ROLEPLAY_PICKER_HIDDEN_BUILT_IN_AGENT_IDS = new Set<string>([
  BUILT_IN_AGENT_IDS.PROMPT_REVIEWER,
  BUILT_IN_AGENT_IDS.SCHEDULE_PLANNER,
  BUILT_IN_AGENT_IDS.RESPONSE_ORCHESTRATOR,
  BUILT_IN_AGENT_IDS.AUTONOMOUS_MESSENGER,
]);

const BUILT_IN_AGENT_META_BY_ID = new Map<string, BuiltInAgentMeta>(BUILT_IN_AGENTS.map((agent) => [agent.id, agent]));

function stripBuiltInPrefix(agentId: string): string {
  const trimmed = agentId.trim();
  return trimmed.startsWith("builtin:") ? trimmed.slice("builtin:".length) : trimmed;
}

function canonicalizeActiveAgentId(agentId: string): string {
  const stripped = stripBuiltInPrefix(agentId);
  if (stripped === "spotify") {
    return BUILT_IN_AGENT_IDS.MUSIC_DJ;
  }
  return stripped;
}

function parseChatMetadataObject(metadata: unknown): Record<string, unknown> | null {
  if (!metadata) return null;
  if (typeof metadata === "string") {
    try {
      const parsed: unknown = JSON.parse(metadata);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  if (typeof metadata === "object" && !Array.isArray(metadata)) {
    return metadata as Record<string, unknown>;
  }
  return null;
}

export function chatAgentsEnabled(metadata: Record<string, unknown> | string | null | undefined): boolean {
  const parsed = parseChatMetadataObject(metadata);
  if (!parsed) return true;
  const flag = parsed.enableAgents;
  if (flag === false) return false;
  if (typeof flag === "string") {
    const normalized = flag.trim().toLowerCase();
    if (normalized === "false" || normalized === "0" || normalized === "no" || normalized === "off") {
      return false;
    }
  }
  return true;
}

function normalizeChatMode(mode: unknown): string | null {
  if (typeof mode !== "string") return null;
  const trimmed = mode.trim();
  if (!trimmed) return null;
  return trimmed === "visual_novel" ? "roleplay" : trimmed;
}

export function isBuiltInAgentAvailableInChatMode(mode: unknown, agentId: string): boolean {
  const id = stripBuiltInPrefix(agentId);
  if (!id || RETIRED_NARRATIVE_AGENT_IDS.has(id)) {
    return false;
  }
  const normalizedMode = normalizeChatMode(mode);
  if (normalizedMode && AGENT_FREE_CHAT_MODES.has(normalizedMode)) {
    return false;
  }

  const meta = BUILT_IN_AGENT_META_BY_ID.get(id);
  if (!meta) {
    return true;
  }

  if (normalizedMode === "conversation") {
    return CONVERSATION_ALLOWED_BUILT_IN_AGENT_IDS.has(id);
  }

  if (meta.modeAllowlist && normalizedMode) {
    return meta.modeAllowlist.includes(normalizedMode as AgentChatMode);
  }

  return true;
}

export function isBuiltInAgentHiddenFromChatSettingsPicker(mode: unknown, agentId: string): boolean {
  if (!isBuiltInAgentAvailableInChatMode(mode, agentId)) {
    return true;
  }
  const id = stripBuiltInPrefix(agentId);
  const normalizedMode = normalizeChatMode(mode);
  if (normalizedMode === "roleplay" && ROLEPLAY_PICKER_HIDDEN_BUILT_IN_AGENT_IDS.has(id)) {
    return true;
  }
  return false;
}

export function filterAgentIdsForChatMode(agentIds: Iterable<string> | null | undefined, mode?: unknown): Set<string> {
  const result = new Set<string>();
  if (!agentIds) return result;
  const normalizedMode = normalizeChatMode(mode);
  if (normalizedMode && AGENT_FREE_CHAT_MODES.has(normalizedMode)) {
    return result;
  }
  for (const rawId of agentIds) {
    if (typeof rawId !== "string") continue;
    const id = canonicalizeActiveAgentId(rawId);
    if (!id) continue;
    if (isBuiltInAgentAvailableInChatMode(mode, id)) {
      result.add(id);
    }
  }
  return result;
}

export function enabledChatAgentIds(
  metadata: Record<string, unknown> | string | null | undefined,
  mode?: unknown,
): string[] {
  const normalizedMode = normalizeChatMode(mode);
  if (normalizedMode && AGENT_FREE_CHAT_MODES.has(normalizedMode)) {
    return [];
  }
  const parsed = parseChatMetadataObject(metadata);
  if (!chatAgentsEnabled(parsed)) {
    return [];
  }
  const rawActiveIds = parsed?.activeAgentIds;
  if (!Array.isArray(rawActiveIds)) {
    return [];
  }
  return [
    ...filterAgentIdsForChatMode(
      rawActiveIds.filter((item): item is string => typeof item === "string"),
      mode,
    ),
  ];
}

export function enabledChatAgentIdSet(
  metadata: Record<string, unknown> | string | null | undefined,
  mode?: unknown,
): Set<string> {
  return new Set(enabledChatAgentIds(metadata, mode));
}

export const BUILT_IN_AGENT_RUN_INTERVAL_DEFAULTS: Record<string, number> = {
  illustrator: 5,
  "lorebook-keeper": 8,
  "card-evolution-auditor": 8,
  "chat-summary": 5,
};

export const DEFAULT_AGENT_CONTEXT_SIZE = 5;
export const DEFAULT_AGENT_MAX_TOKENS = 4096;
export const MIN_AGENT_MAX_TOKENS = 128;
export const MAX_AGENT_MAX_TOKENS = 32768;

export function getDefaultBuiltInAgentSettings(agentType: string): Record<string, unknown> {
  const id = stripBuiltInPrefix(agentType);
  const settings: Record<string, unknown> = {
    maxTokens: DEFAULT_AGENT_MAX_TOKENS,
  };
  const meta = BUILT_IN_AGENT_META_BY_ID.get(id);
  if (meta?.defaultInjectAsSection) {
    settings.injectAsSection = true;
  }
  if (id in BUILT_IN_AGENT_RUN_INTERVAL_DEFAULTS) {
    settings.runInterval = BUILT_IN_AGENT_RUN_INTERVAL_DEFAULTS[id];
  }
  if (id === BUILT_IN_AGENT_IDS.KNOWLEDGE_RETRIEVAL || id === BUILT_IN_AGENT_IDS.KNOWLEDGE_ROUTER) {
    settings.useChatActiveLorebooks = true;
  }
  return settings;
}

export const DEFAULT_AGENT_TOOLS: Record<string, string[]> = {
  [BUILT_IN_AGENT_IDS.WORLD_STATE]: ["update_game_state"],
  [BUILT_IN_AGENT_IDS.CONTINUITY]: ["search_lorebook"],
  [BUILT_IN_AGENT_IDS.EXPRESSION]: ["set_expression"],
  [BUILT_IN_AGENT_IDS.ECHO_CHAMBER]: [],
  [BUILT_IN_AGENT_IDS.QUEST]: ["update_game_state"],
  [BUILT_IN_AGENT_IDS.ILLUSTRATOR]: [],
  [BUILT_IN_AGENT_IDS.LOREBOOK_KEEPER]: ["search_lorebook"],
  [BUILT_IN_AGENT_IDS.CARD_EVOLUTION_AUDITOR]: [],
  [BUILT_IN_AGENT_IDS.PROMPT_REVIEWER]: [],
  [BUILT_IN_AGENT_IDS.COMBAT]: ["roll_dice", "update_game_state"],
  [BUILT_IN_AGENT_IDS.BACKGROUND]: [],
  [BUILT_IN_AGENT_IDS.CHARACTER_TRACKER]: ["update_game_state"],
  [BUILT_IN_AGENT_IDS.PERSONA_STATS]: ["update_game_state"],
  [BUILT_IN_AGENT_IDS.HTML]: [],
  [BUILT_IN_AGENT_IDS.CHAT_SUMMARY]: [],
  [BUILT_IN_AGENT_IDS.MUSIC_DJ]: [
    "music_get_current_playback",
    "music_resolve_candidates",
    "music_play",
    "music_set_volume",
    "music_feedback",
  ],
  [BUILT_IN_AGENT_IDS.EDITOR]: [],
  [BUILT_IN_AGENT_IDS.KNOWLEDGE_RETRIEVAL]: ["search_lorebook"],
  [BUILT_IN_AGENT_IDS.KNOWLEDGE_ROUTER]: [],
  [BUILT_IN_AGENT_IDS.SCHEDULE_PLANNER]: [],
  [BUILT_IN_AGENT_IDS.RESPONSE_ORCHESTRATOR]: [],
  [BUILT_IN_AGENT_IDS.AUTONOMOUS_MESSENGER]: [],
  [BUILT_IN_AGENT_IDS.CUSTOM_TRACKER]: ["update_game_state"],
  [BUILT_IN_AGENT_IDS.CYOA]: [],
};

export const EDITABLE_CHARACTER_CARD_FIELDS = [
  "description",
  "personality",
  "scenario",
  "first_mes",
  "mes_example",
  "creator_notes",
  "system_prompt",
  "post_history_instructions",
  "backstory",
  "appearance",
] as const;

export type EditableCharacterCardField = (typeof EDITABLE_CHARACTER_CARD_FIELDS)[number];

export interface CharacterCardFieldUpdate {
  characterId: string;
  action: "update";
  field: EditableCharacterCardField;
  oldText: string;
  newText: string;
  reason: string;
}

export interface CharacterCardUpdateResult {
  updates: CharacterCardFieldUpdate[];
}

export interface LorebookUpdateResult {
  action: "create" | "update" | "delete";
  lorebookId: string;
  entryId?: string;
  entry?: {
    name: string;
    content: string;
    keys: string[];
    tag?: string;
  };
}

export const BUILT_IN_TOOLS: ToolDefinition[] = [
  {
    name: "roll_dice",
    description: "Roll tabletop dice using standard dice notation (e.g. 1d20+5).",
    parameters: {
      type: "object",
      properties: {
        notation: { type: "string", description: "Dice notation to roll (e.g. 1d20, 2d6+3)." },
        reason: { type: "string", description: "Optional reason for the roll." },
      },
      required: ["notation"],
    },
  },
  {
    name: "update_game_state",
    description: "Update tracked world, character, inventory, or quest state.",
    parameters: {
      type: "object",
      properties: {
        type: {
          type: "string",
          description: "Kind of state update to apply.",
          enum: ["stat_change", "inventory_add", "inventory_remove", "quest_update", "location_change", "time_advance"],
        },
        target: { type: "string", description: "Target character, player, or world scope." },
        key: { type: "string", description: "Field, stat, item, or quest key to update." },
        value: { type: "string", description: "New value or delta for the target key." },
        description: { type: "string", description: "Optional human-readable note for the change." },
      },
      required: ["type", "target", "key", "value"],
    },
  },
  {
    name: "set_expression",
    description: "Set a character's active sprite expression.",
    parameters: {
      type: "object",
      properties: {
        characterName: { type: "string", description: "Name of the character whose expression should change." },
        expression: { type: "string", description: "Expression label to display." },
      },
      required: ["characterName", "expression"],
    },
  },
  {
    name: "trigger_event",
    description: "Trigger a notable story or scene event.",
    parameters: {
      type: "object",
      properties: {
        eventType: {
          type: "string",
          description: "Category of event to trigger.",
          enum: [
            "npc_entrance",
            "npc_exit",
            "quest_start",
            "quest_complete",
            "scene_change",
            "combat_start",
            "combat_end",
            "revelation",
            "custom",
          ],
        },
        description: { type: "string", description: "Summary of the event that occurred." },
        involvedCharacters: {
          type: "array",
          description: "Characters involved in the event.",
          items: { type: "string" },
        },
      },
      required: ["eventType", "description"],
    },
  },
  {
    name: "search_lorebook",
    description: "Search active lorebooks for relevant world or character entries.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query text." },
        category: { type: "string", description: "Optional lorebook category filter." },
      },
      required: ["query"],
    },
  },
  {
    name: "save_lorebook_entry",
    description: "Create, replace, or append to a lorebook entry.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Entry name." },
        content: { type: "string", description: "Entry content body." },
        description: { type: "string", description: "Optional short description of the entry." },
        keys: {
          type: "array",
          description: "Activation keywords for the entry.",
          items: { type: "string" },
        },
        tag: { type: "string", description: "Optional tag for categorizing the entry." },
        mode: {
          type: "string",
          description: "How to apply the update when an entry already exists.",
          enum: ["create", "replace", "append"],
        },
      },
      required: ["name", "content"],
    },
  },
  {
    name: "read_chat_summary",
    description: "Read the current rolling chat summary.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "append_chat_summary",
    description: "Append a new summary note to the current chat summary.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "Summary text to append." },
      },
      required: ["text"],
    },
  },
  {
    name: "read_chat_variable",
    description: "Read a named variable stored on the current chat.",
    parameters: {
      type: "object",
      properties: {
        key: { type: "string", description: "Variable key to read." },
      },
      required: ["key"],
    },
  },
  {
    name: "write_chat_variable",
    description: "Write a named variable stored on the current chat.",
    parameters: {
      type: "object",
      properties: {
        key: { type: "string", description: "Variable key to write." },
        value: { type: "string", description: "Variable value to store." },
      },
      required: ["key", "value"],
    },
  },
  {
    name: "music_get_current_playback",
    description: "Inspect the currently playing background music track and playback state.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "music_resolve_candidates",
    description: "Search for candidate background music tracks matching a mood or query.",
    parameters: {
      type: "object",
      properties: {
        mood: { type: "string", description: "Target scene mood or atmosphere." },
        query: { type: "string", description: "Search query for music candidates." },
        energy: {
          type: "string",
          description: "Desired track energy level.",
          enum: ["low", "medium", "high"],
        },
        vocals: {
          type: "string",
          description: "Preference for instrumental or vocal tracks.",
          enum: ["instrumental", "vocals", "either"],
        },
      },
    },
  },
  {
    name: "music_play",
    description: "Start playing a selected music track.",
    parameters: {
      type: "object",
      properties: {
        videoId: { type: "string", description: "Track video identifier to play." },
        title: { type: "string", description: "Track title." },
        channel: { type: "string", description: "Track artist or channel name." },
        durationSeconds: { type: "number", description: "Track duration in seconds." },
        thumbnailUrl: { type: "string", description: "Thumbnail image URL." },
        score: { type: "number", description: "Candidate relevance score." },
        reason: { type: "string", description: "Reason this track fits the scene." },
      },
      required: ["videoId"],
    },
  },
  {
    name: "music_set_volume",
    description: "Adjust background music playback volume.",
    parameters: {
      type: "object",
      properties: {
        volume: { type: "number", description: "Target playback volume." },
        reason: { type: "string", description: "Optional reason for changing volume." },
      },
      required: ["volume"],
    },
  },
  {
    name: "music_feedback",
    description: "Record playback feedback for a music track.",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          description: "Feedback action to record.",
          enum: ["play", "skip", "like", "dislike"],
        },
        videoId: { type: "string", description: "Track video identifier." },
      },
      required: ["action", "videoId"],
    },
  },
];
