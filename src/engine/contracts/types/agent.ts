import type { RPGStatsConfig } from "./character";
import type { PersonaStatsConfig } from "./persona";
import type { TrackerState } from "./tracker-state";

export type AgentPhase = "pre_generation" | "parallel" | "post_processing";

export type AgentCategory = "writer" | "tracker" | "misc";

export type AgentChatMode = "conversation" | "roleplay" | "fanfic" | "trance" | "visual_novel" | "game";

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
  type: "string" | "number" | "integer" | "boolean" | "array" | "object";
  description?: string;
  enum?: string[];
  items?: ToolParameterProperty;
  properties?: Record<string, ToolParameterProperty>;
  required?: string[];
  default?: unknown;
}

export type ToolParameterSchema = {
  type: "object";
  properties: Record<string, ToolParameterProperty>;
  required?: string[];
};

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: ToolParameterSchema;
}

export interface ToolCall {
  id?: string;
  name: string;
  arguments: string;
  allowed?: boolean;
}

export interface ToolResult {
  toolCallId?: string;
  name: string;
  result: string;
  success?: boolean;
  error?: string;
}

export interface CustomTool {
  id: string;
  name: string;
  description: string;
  parameters: ToolParameterSchema;
  handlerType?: "javascript" | "http" | "prompt" | string;
  handlerCode?: string;
  endpointUrl?: string;
  method?: string;
  headers?: Record<string, string>;
  enabled?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface AgentToolConfig {
  enabledTools?: string[];
  maxToolCalls?: number;
  allowCustomTools?: boolean;
}

export interface AgentConfig {
  id: string;
  name: string;
  type: string;
  description?: string;
  phase: AgentPhase;
  enabled: boolean;
  isBuiltIn?: boolean;
  connectionId?: string | null;
  model?: string | null;
  systemPrompt?: string;
  contextSize?: number;
  maxTokens?: number;
  temperature?: number | null;
  runInterval?: number;
  tools?: string[];
  toolConfig?: AgentToolConfig;
  settings?: Record<string, unknown>;
  sortOrder?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface AgentResult {
  agentId: string;
  agentType: string;
  agentName?: string;
  type: AgentResultType;
  data: unknown;
  tokensUsed: number;
  durationMs: number;
  success: boolean;
  error?: string | null;
  skipped?: boolean;
  skipReason?: string;
  toolCalls?: ToolCall[];
  toolResults?: ToolResult[];
}

export interface AgentDebugEntry {
  timestamp: number;
  level: "debug" | "info" | "warn" | "error";
  phase?: string;
  agentId?: string;
  agentType?: string;
  agentName?: string;
  event?: string;
  message?: string;
  args?: unknown[];
  agents?: Array<{
    id?: string;
    name?: string;
    type?: string;
    phase?: string;
    model?: string;
    maxTokens?: number;
  }>;
  results?: AgentResult[];
  toolCall?: ToolCall;
  toolResult?: ToolResult;
  durationMs?: number;
  tokensUsed?: number;
  batchMaxTokens?: number;
}

export interface AgentContext {
  chatId: string;
  chatMode: string;
  recentMessages: Array<{
    role: string;
    content: string;
    characterId?: string;
    name?: string;
    createdAt?: string;
    gameState?: TrackerState | null;
  }>;
  mainResponse: string | null;
  mainResponseCharacterId?: string | null;
  gameState: TrackerState | null;
  characters: Array<{
    id: string;
    name: string;
    description?: string;
    avatarUrl?: string | null;
    avatarFilePath?: string | null;
    avatarFilename?: string | null;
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
  persona?: {
    id?: string;
    name: string;
    description?: string;
    personality?: string;
    scenario?: string;
    backstory?: string;
    appearance?: string;
    avatarUrl?: string | null;
    avatarFilePath?: string | null;
    avatarFilename?: string | null;
    personaStats?: PersonaStatsConfig | null;
    rpgStats?: RPGStatsConfig | null;
  } | null;
  memory: Record<string, unknown>;
  activatedLorebookEntries?: Array<{
    id?: string;
    name: string;
    content: string;
    keys?: string[];
    tag?: string;
  }> | null;
  writableLorebookIds?: string[] | null;
  chatSummary?: string | null;
  preGenInjections?: Array<{ agentType: string; agentName?: string; text: string } | string>;
  parallelResults?: AgentResult[];
  availableSprites?: Array<{
    characterId: string;
    characterName: string;
    expressions: string[];
  }>;
  availableBackgrounds?: Array<{
    id?: string;
    label: string;
    url?: string;
    filePath?: string;
    tags?: string[];
  }>;
  currentBackground?: string | null;
  debugMode?: boolean;
  debugSink?: (entry: AgentDebugEntry) => void;
  streaming?: boolean;
  signal?: AbortSignal;
}

export interface BuiltInAgentMeta {
  id: string;
  name: string;
  description: string;
  phase: AgentPhase;
  category: AgentCategory;
  credit: string;
  enabledByDefault: boolean;
  modeAllowlist?: AgentChatMode[];
}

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
  characterName?: string;
  action: "update";
  field: EditableCharacterCardField;
  oldText: string;
  newText: string;
  reason: string;
  reviewStatus?: "pending" | "applying" | "applied" | "rejected";
}

export interface CharacterCardUpdateResult {
  updates: CharacterCardFieldUpdate[];
  summary?: string;
}

export interface LorebookUpdateResult {
  lorebookId?: string | null;
  entries: Array<{
    id?: string;
    name: string;
    content: string;
    keys?: string[];
    tag?: string;
    mode?: "create" | "update" | "append";
    reason?: string;
  }>;
  summary?: string;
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

export const BUILT_IN_AGENTS: BuiltInAgentMeta[] = [
  {
    id: BUILT_IN_AGENT_IDS.CONTINUITY,
    name: "Continuity Checker",
    description: "Checks replies against established canon, lore, and recent scene details.",
    phase: "post_processing",
    category: "writer",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.ECHO_CHAMBER,
    name: "Echo Chamber",
    description: "Produces in-world echo commentary or parallel side reactions.",
    phase: "parallel",
    category: "misc",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.PROMPT_REVIEWER,
    name: "Prompt Reviewer",
    description: "Reviews assembled prompt context before generation.",
    phase: "pre_generation",
    category: "writer",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.WORLD_STATE,
    name: "World State",
    description: "Tracks date, time, location, weather, temperature, and recent scene events.",
    phase: "post_processing",
    category: "tracker",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.EXPRESSION,
    name: "Expression Engine",
    description: "Selects character sprite expressions matching each reply.",
    phase: "post_processing",
    category: "tracker",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.QUEST,
    name: "Quest Tracker",
    description: "Tracks active quests, stage progression, objectives, and rewards.",
    phase: "post_processing",
    category: "tracker",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.BACKGROUND,
    name: "Background",
    description: "Selects matching scene backgrounds based on narrative location changes.",
    phase: "post_processing",
    category: "tracker",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.CHARACTER_TRACKER,
    name: "Character Tracker",
    description: "Tracks present characters, moods, outfits, stats, and inner thoughts.",
    phase: "post_processing",
    category: "tracker",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.PERSONA_STATS,
    name: "Persona Stats",
    description: "Tracks persona stat bars and status changes over time.",
    phase: "post_processing",
    category: "tracker",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.CUSTOM_TRACKER,
    name: "Custom Tracker",
    description: "Tracks user-defined custom tracker fields and values.",
    phase: "post_processing",
    category: "tracker",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.ILLUSTRATOR,
    name: "Illustrator",
    description: "Generates scene illustrations and visual prompts from the narrative.",
    phase: "post_processing",
    category: "misc",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.LOREBOOK_KEEPER,
    name: "Lorebook Keeper",
    description: "Extracts new world facts and updates lorebook entries from the story.",
    phase: "post_processing",
    category: "misc",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.CARD_EVOLUTION_AUDITOR,
    name: "Card Evolution Auditor",
    description: "Suggests updates to character card fields as relationships and events evolve.",
    phase: "post_processing",
    category: "misc",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.COMBAT,
    name: "Combat",
    description: "Resolves combat mechanics, dice rolls, and HP/stat changes.",
    phase: "parallel",
    category: "tracker",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.HTML,
    name: "Immersive HTML",
    description: "Injects formatting guidance for rich interactive HTML elements in replies.",
    phase: "pre_generation",
    category: "writer",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.CHAT_SUMMARY,
    name: "Automated Chat Summary",
    description: "Maintains rolling summaries of the conversation for long-term context.",
    phase: "post_processing",
    category: "misc",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.MUSIC_DJ,
    name: "Music Player",
    description: "Selects and controls background music tracks matching the scene mood.",
    phase: "post_processing",
    category: "misc",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.EDITOR,
    name: "Consistency Editor",
    description: "Revises generated replies to fix consistency and prose issues.",
    phase: "post_processing",
    category: "writer",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.KNOWLEDGE_RETRIEVAL,
    name: "Knowledge Retrieval",
    description: "Retrieves relevant lorebook entries and canon context before generation.",
    phase: "pre_generation",
    category: "writer",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.KNOWLEDGE_ROUTER,
    name: "Knowledge Router",
    description: "Selects and routes relevant lorebook context for the current turn.",
    phase: "pre_generation",
    category: "writer",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
  {
    id: BUILT_IN_AGENT_IDS.SCHEDULE_PLANNER,
    name: "Schedule Planner",
    description: "Plans character daily schedules and availability in Conversation mode.",
    phase: "pre_generation",
    category: "tracker",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
    modeAllowlist: ["conversation"],
  },
  {
    id: BUILT_IN_AGENT_IDS.RESPONSE_ORCHESTRATOR,
    name: "Response Orchestrator",
    description: "Coordinates typing cadence, delays, and multi-character replies in Conversation mode.",
    phase: "pre_generation",
    category: "tracker",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
    modeAllowlist: ["conversation"],
  },
  {
    id: BUILT_IN_AGENT_IDS.AUTONOMOUS_MESSENGER,
    name: "Autonomous Messenger",
    description: "Generates unprompted follow-up messages from characters in Conversation mode.",
    phase: "parallel",
    category: "tracker",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
    modeAllowlist: ["conversation"],
  },
  {
    id: BUILT_IN_AGENT_IDS.CYOA,
    name: "CYOA Choices",
    description: "Generates suggested next-action choices for roleplay turns.",
    phase: "post_processing",
    category: "misc",
    credit: "Marinara Dev Team",
    enabledByDefault: false,
  },
];

export const BUILT_IN_AGENT_RUN_INTERVAL_DEFAULTS: Record<string, number> = {
  [BUILT_IN_AGENT_IDS.ILLUSTRATOR]: 5,
  [BUILT_IN_AGENT_IDS.LOREBOOK_KEEPER]: 8,
  [BUILT_IN_AGENT_IDS.CARD_EVOLUTION_AUDITOR]: 8,
  [BUILT_IN_AGENT_IDS.CHAT_SUMMARY]: 5,
};

export const DEFAULT_AGENT_CONTEXT_SIZE = 5;
export const DEFAULT_AGENT_MAX_TOKENS = 4096;
export const MIN_AGENT_MAX_TOKENS = 128;
export const MAX_AGENT_MAX_TOKENS = 32768;

export const DEFAULT_AGENT_TOOLS: Record<string, string[]> = {
  [BUILT_IN_AGENT_IDS.CONTINUITY]: ["search_lorebook"],
  [BUILT_IN_AGENT_IDS.WORLD_STATE]: ["update_game_state"],
  [BUILT_IN_AGENT_IDS.EXPRESSION]: ["set_expression"],
  [BUILT_IN_AGENT_IDS.QUEST]: ["update_game_state"],
  [BUILT_IN_AGENT_IDS.CHARACTER_TRACKER]: ["update_game_state"],
  [BUILT_IN_AGENT_IDS.PERSONA_STATS]: ["update_game_state"],
  [BUILT_IN_AGENT_IDS.CUSTOM_TRACKER]: ["update_game_state"],
  [BUILT_IN_AGENT_IDS.LOREBOOK_KEEPER]: ["search_lorebook"],
  [BUILT_IN_AGENT_IDS.COMBAT]: ["roll_dice", "update_game_state"],
  [BUILT_IN_AGENT_IDS.MUSIC_DJ]: [
    "music_get_current_playback",
    "music_resolve_candidates",
    "music_play",
    "music_set_volume",
    "music_feedback",
  ],
  [BUILT_IN_AGENT_IDS.KNOWLEDGE_RETRIEVAL]: ["search_lorebook"],
};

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
    description: "Create or update an entry in the configured writable lorebook.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Title of the lorebook entry." },
        content: { type: "string", description: "Body text of the lorebook entry." },
        description: { type: "string", description: "Optional brief summary of the entry." },
        keys: {
          type: "array",
          description: "Trigger keywords for the entry.",
          items: { type: "string" },
        },
        tag: { type: "string", description: "Optional category tag." },
        mode: {
          type: "string",
          description: "Write mode: create, update, or append.",
          enum: ["create", "update", "append"],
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

const RETIRED_AGENT_IDS = new Set(["narrative-craft", "prose-guardian", "director", "secret-plot-driver"]);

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

const INJECT_AS_SECTION_AGENT_IDS = new Set<string>([
  BUILT_IN_AGENT_IDS.WORLD_STATE,
  BUILT_IN_AGENT_IDS.QUEST,
  BUILT_IN_AGENT_IDS.CHARACTER_TRACKER,
  BUILT_IN_AGENT_IDS.PERSONA_STATS,
  BUILT_IN_AGENT_IDS.CUSTOM_TRACKER,
]);

const ACTIVE_LOREBOOK_AGENT_IDS = new Set<string>([
  BUILT_IN_AGENT_IDS.KNOWLEDGE_RETRIEVAL,
  BUILT_IN_AGENT_IDS.KNOWLEDGE_ROUTER,
]);

const BUILT_IN_AGENT_BY_ID = new Map<string, BuiltInAgentMeta>(BUILT_IN_AGENTS.map((agent) => [agent.id, agent]));

function normalizeAgentId(agentId: string): string {
  const trimmed = agentId.trim();
  const stripped = trimmed.startsWith("builtin:") ? trimmed.slice("builtin:".length) : trimmed;
  if (stripped === "spotify") return BUILT_IN_AGENT_IDS.MUSIC_DJ;
  return stripped;
}

function normalizeAgentChatMode(mode: unknown): string {
  const normalized = typeof mode === "string" ? mode.trim().toLowerCase() : "";
  if (normalized === "visual_novel") return "roleplay";
  return normalized || "roleplay";
}

export function chatAgentsEnabled(metadata?: { enableAgents?: unknown } | Record<string, unknown> | null): boolean {
  const raw = metadata?.enableAgents;
  if (raw === false) return false;
  if (typeof raw === "string" && raw.trim().toLowerCase() === "false") return false;
  return true;
}

export function isBuiltInAgentAvailableInChatMode(chatMode: unknown, agentId: string): boolean {
  const normalizedId = normalizeAgentId(agentId);
  if (!normalizedId || RETIRED_AGENT_IDS.has(normalizedId)) return false;

  const mode = normalizeAgentChatMode(chatMode);
  if (mode === "fanfic" || mode === "trance") return false;

  if (mode === "conversation") {
    return CONVERSATION_ALLOWED_BUILT_IN_AGENT_IDS.has(normalizedId);
  }

  const meta = BUILT_IN_AGENT_BY_ID.get(normalizedId);
  if (!meta) return false;

  if (meta.modeAllowlist && meta.modeAllowlist.length > 0) {
    return meta.modeAllowlist.includes(mode as AgentChatMode);
  }

  return true;
}

export function isBuiltInAgentHiddenFromChatSettingsPicker(chatMode: unknown, agentId: string): boolean {
  const normalizedId = normalizeAgentId(agentId);
  if (!isBuiltInAgentAvailableInChatMode(chatMode, normalizedId)) return true;

  const mode = normalizeAgentChatMode(chatMode);
  if (mode === "roleplay" && ROLEPLAY_PICKER_HIDDEN_BUILT_IN_AGENT_IDS.has(normalizedId)) {
    return true;
  }

  return false;
}

export function filterAgentIdsForChatMode(
  agentIds: Iterable<string> | null | undefined,
  chatMode: unknown,
): Set<string> {
  const result = new Set<string>();
  if (!agentIds) return result;

  const mode = normalizeAgentChatMode(chatMode);
  if (mode === "fanfic" || mode === "trance") return result;

  for (const rawId of agentIds) {
    if (typeof rawId !== "string") continue;
    const normalizedId = normalizeAgentId(rawId);
    if (!normalizedId || RETIRED_AGENT_IDS.has(normalizedId)) continue;

    const isBuiltIn = BUILT_IN_AGENT_BY_ID.has(normalizedId);
    if (isBuiltIn) {
      if (!isBuiltInAgentAvailableInChatMode(mode, normalizedId)) continue;
    } else if (mode === "conversation") {
      // Only conversation-allowed built-in agents are permitted in Conversation mode.
      continue;
    }

    result.add(normalizedId);
  }

  return result;
}

export function enabledChatAgentIds(
  metadata: { enableAgents?: unknown; activeAgentIds?: unknown } | Record<string, unknown> | null | undefined,
  chatMode?: unknown,
): string[] {
  if (!chatAgentsEnabled(metadata)) return [];
  const rawIds = metadata?.activeAgentIds;
  if (!Array.isArray(rawIds)) return [];
  const stringIds = rawIds.filter((id): id is string => typeof id === "string");
  return Array.from(filterAgentIdsForChatMode(stringIds, chatMode));
}

export function enabledChatAgentIdSet(
  metadata: { enableAgents?: unknown; activeAgentIds?: unknown } | Record<string, unknown> | null | undefined,
  chatMode?: unknown,
): Set<string> {
  return new Set(enabledChatAgentIds(metadata, chatMode));
}

export function getDefaultBuiltInAgentSettings(agentType: string): Record<string, unknown> {
  const normalizedType = normalizeAgentId(agentType);
  const settings: Record<string, unknown> = {
    maxTokens: DEFAULT_AGENT_MAX_TOKENS,
  };

  const runInterval = BUILT_IN_AGENT_RUN_INTERVAL_DEFAULTS[normalizedType];
  if (runInterval !== undefined) {
    settings.runInterval = runInterval;
  }

  if (INJECT_AS_SECTION_AGENT_IDS.has(normalizedType)) {
    settings.injectAsSection = true;
  }

  if (ACTIVE_LOREBOOK_AGENT_IDS.has(normalizedType)) {
    settings.useChatActiveLorebooks = true;
  }

  return settings;
}
