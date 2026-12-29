export type LorebookCategory = "world" | "character" | "npc" | "spellbook" | "uncategorized";

export type SelectiveLogic = "and" | "and_all" | "or" | "not" | "not_all";

export type LorebookRole = "system" | "user" | "assistant";

export type LorebookFilterMode = "any" | "include" | "exclude";

export type LorebookScopeMode = "all" | "disabled" | "specific";

export interface LorebookScope {
  mode: LorebookScopeMode;
  chatIds: string[];
}

export type LorebookMatchingSource =
  | "character_name"
  | "character_description"
  | "character_personality"
  | "character_scenario"
  | "character_tags"
  | "persona_description"
  | "persona_tags";

export interface Lorebook {
  id: string;
  name: string;
  description: string;
  category: LorebookCategory;
  imagePath: string | null;
  scanDepth: number;
  tokenBudget: number;
  recursiveScanning: boolean;
  maxRecursionDepth: number;
  characterId: string | null;
  characterIds: string[];
  personaId: string | null;
  personaIds: string[];
  chatId: string | null;
  scope: LorebookScope;
  isGlobal: boolean;
  enabled: boolean;
  excludeFromVectorization?: boolean;
  tags: string[];
  folderId: string | null;
  generatedBy: "user" | "agent" | "import" | "lorebook-maker" | "game-session" | null;
  sourceAgentId: string | null;
  entries?: LorebookEntry[];
  folders?: LorebookFolder[];
  createdAt: string;
  updatedAt: string;
}

export interface LorebookFolder {
  id: string;
  lorebookId: string;
  name: string;
  enabled: boolean;
  parentFolderId: string | null;
  order: number;
  sortOrder?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ActivationCondition {
  field: string;
  operator: "equals" | "not_equals" | "contains" | "not_contains" | "gt" | "lt";
  value: string;
}

export interface LorebookSchedule {
  activeTimes: string[];
  activeDates: string[];
  activeLocations: string[];
}

export interface LorebookEntry {
  id: string;
  lorebookId: string;
  name: string;
  content: string;
  description: string;
  sourceChatId?: string | null;
  sourceMessageId?: string | null;
  keys: string[];
  secondaryKeys: string[];
  enabled: boolean;
  constant: boolean;
  selective: boolean;
  selectiveLogic: SelectiveLogic;
  probability: number | null;
  scanDepth: number | null;
  matchWholeWords: boolean;
  caseSensitive: boolean;
  useRegex: boolean;
  characterFilterMode: LorebookFilterMode;
  characterFilterIds: string[];
  characterTagFilterMode: LorebookFilterMode;
  characterTagFilters: string[];
  generationTriggerFilterMode: LorebookFilterMode;
  generationTriggerFilters: string[];
  additionalMatchingSources: LorebookMatchingSource[];
  position: number;
  depth: number;
  order: number;
  sortOrder?: number;
  role: LorebookRole;
  sticky: number | null;
  cooldown: number | null;
  delay: number | null;
  ephemeral: number | null;
  preventRecursion: boolean;
  excludeRecursion: boolean;
  delayUntilRecursion: boolean;
  group: string;
  groupWeight: number | null;
  groupOverride: boolean;
  useGroupScoring: boolean;
  folderId: string | null;
  locked: boolean;
  excludeFromVectorization?: boolean;
  tag: string;
  relationships: Record<string, string>;
  dynamicState: Record<string, unknown>;
  activationConditions: ActivationCondition[];
  schedule: LorebookSchedule | null;
  embedding?: number[] | null;
  embeddingModel?: string | null;
  embeddingConnectionId?: string | null;
  embeddingUpdatedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LorebookEntryTimingState {
  lastActivatedAt: number | null;
  stickyCount: number;
  cooldownRemaining: number;
  delayRemaining: number;
}

export type LorebookActivationTraceStatus = "included" | "matched" | "skipped";

export type LorebookActivationTraceReason =
  | "keyword_match"
  | "constant"
  | "sticky"
  | "semantic_match"
  | "primary_key_miss"
  | "secondary_key_miss"
  | "disabled"
  | "scope_filter"
  | "condition_miss"
  | "schedule_miss"
  | "timing_blocked"
  | "probability_failed"
  | "group_loser"
  | "budget_lorebook"
  | "budget_chat"
  | "budget_both"
  | "folder_disabled"
  | "empty_content"
  | "position_disabled"
  | "recursion_blocked"
  | "recursion_excluded"
  | "recursion_delayed"
  | "unscanned";

export interface LorebookActivationTraceEntry {
  entryId: string;
  lorebookId: string;
  name: string;
  status: LorebookActivationTraceStatus;
  reason: LorebookActivationTraceReason;
  hint: string;
  matchedKeys: string[];
  tokenEstimate: number;
  injection: {
    position: number;
    role: LorebookRole;
    depth: number;
    order: number;
  };
  timing?: LorebookEntryTimingState;
  probability?: {
    configured: number;
    roll: number | null;
    passed: boolean;
  };
  semanticScore?: number;
  recursive?: {
    depth: number;
    preventedByEntry: boolean;
  };
}

export interface LorebookActivationTrace {
  entries: LorebookActivationTraceEntry[];
}

export interface QuestObjective {
  text: string;
  completed: boolean;
}

export interface QuestStage {
  name: string;
  description: string;
  objectives: QuestObjective[];
  completionTrigger: string;
}

export interface QuestData {
  stages: QuestStage[];
  currentStageIndex: number;
  completed: boolean;
  rewards: string[];
}
