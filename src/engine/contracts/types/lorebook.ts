export type LorebookCategory = "world" | "character" | "npc" | "spellbook" | "uncategorized";

export type SelectiveLogic = "and" | "and_all" | "not" | "not_all" | "or";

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
  characterId: string | null;
  characterIds?: string[];
  personaId: string | null;
  personaIds?: string[];
  isGlobal: boolean;
  enabled?: boolean;
  scope?: LorebookScope;
  scanDepth: number;
  tokenBudget: number;
  recursiveScanning: boolean;
  maxRecursionDepth: number;
  excludeFromVectorization?: boolean;
  tags?: string[];
  folderId?: string | null;
  chatId?: string | null;
  imagePath?: string | null;
  generatedBy?: string | null;
  sourceAgentId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LorebookFolder {
  id: string;
  lorebookId?: string;
  name: string;
  parentFolderId: string | null;
  enabled?: boolean;
  collapsed?: boolean;
  order: number;
  sortOrder?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface ActivationCondition {
  field: string;
  operator: "equals" | "not_equals" | "contains" | "not_contains" | "gt" | "lt";
  value: string;
}

export interface LorebookSchedule {
  activeTimes?: string[];
  activeDates?: string[];
  activeLocations?: string[];
}

export interface LorebookEntry {
  id: string;
  lorebookId: string;
  name: string;
  content: string;
  description: string;
  keys: string[];
  secondaryKeys: string[];
  selective: boolean;
  selectiveLogic: SelectiveLogic;
  constant: boolean;
  enabled: boolean;
  position: number;
  role: LorebookRole;
  depth: number;
  order: number;
  sortOrder?: number;
  probability: number | null;
  useRegex: boolean;
  matchWholeWords: boolean;
  caseSensitive: boolean;
  ephemeral: number | null;
  group: string;
  groupWeight: number | null;
  folderId: string | null;
  locked: boolean;
  preventRecursion: boolean;
  excludeRecursion: boolean;
  delayUntilRecursion: boolean;
  groupOverride: boolean;
  useGroupScoring: boolean;
  tag: string;
  relationships: Record<string, string>;
  dynamicState: Record<string, unknown>;
  scanDepth: number | null;
  sticky: number | null;
  cooldown: number | null;
  delay: number | null;
  activationConditions: ActivationCondition[];
  schedule: LorebookSchedule | null;
  excludeFromVectorization: boolean;
  embedding: number[] | null;
  embeddingModel?: string | null;
  embeddingConnectionId?: string | null;
  embeddingUpdatedAt?: string | null;
  additionalMatchingSources: LorebookMatchingSource[];
  characterFilterMode: LorebookFilterMode;
  characterFilterIds: string[];
  characterTagFilterMode: LorebookFilterMode;
  characterTagFilters: string[];
  generationTriggerFilterMode: LorebookFilterMode;
  generationTriggerFilters: string[];
  sourceChatId?: string | null;
  sourceMessageId?: string | null;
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
  semantic?: {
    similarity: number;
    threshold: number;
  };
  semanticScore?: number | null;
  recursive?: {
    depth: number;
    preventedByEntry: boolean;
  };
}

export interface LorebookActivationTrace {
  entries: LorebookActivationTraceEntry[];
}

export interface QuestObjective {
  id?: string;
  text: string;
  completed: boolean;
}

export interface QuestStage {
  index: number;
  title: string;
  description?: string;
  objectives: QuestObjective[];
}

export interface QuestData {
  id: string;
  name: string;
  description?: string;
  stages: QuestStage[];
  rewards?: string[];
  notes?: string;
}
