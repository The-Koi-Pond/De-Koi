export type PromptRole = "system" | "user" | "assistant";

export type InjectionPosition = "ordered" | "depth";

export type WrapFormat = "xml" | "markdown" | "none";

export type MarkerType =
  | "character"
  | "lorebook"
  | "persona"
  | "chat_history"
  | "chat_summary"
  | "world_info_before"
  | "world_info_after"
  | "dialogue_examples"
  | "agent_data";

export interface MarkerConfig {
  type: MarkerType;
  characterFields?: string[];
  lorebookFormat?: "full" | "worldbook_only" | "character_only";
  chatHistoryOptions?: {
    maxMessages?: number;
    includeSystemMessages?: boolean;
  };
  agentType?: string;
}

export interface CustomThinkingTagPair {
  open: string;
  close: string;
}

export interface PromptVariableOption {
  label: string;
  value: string;
}

export interface PromptVariableGroup {
  name: string;
  label: string;
  options: PromptVariableOption[];
}

export interface GenerationParameters {
  temperature: number;
  topP: number;
  topK: number;
  minP: number;
  maxTokens: number;
  maxContext: number;
  frequencyPenalty: number;
  presencePenalty: number;
  reasoningEffort: "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "maximum" | null;
  verbosity: "low" | "medium" | "high" | null;
  serviceTier: "auto" | "default" | "flex" | "scale" | "priority" | "standard_only" | null;
  assistantPrefill: string;
  customThinkingTags: CustomThinkingTagPair[];
  seed?: number;
  customParameters: Record<string, unknown>;
  custom_params?: Record<string, unknown>;
  squashSystemMessages: boolean;
  showThoughts: boolean;
  useMaxContext: boolean;
  stopSequences: string[];
  strictRoleFormatting: boolean;
  singleUserMessage: boolean;
}

export interface ChoiceVisibilityRule {
  variableName: string;
  values: string[];
}

export interface ChoiceOption {
  id: string;
  label: string;
  description?: string;
  value: string;
}

export interface ChoiceBlock {
  id: string;
  presetId: string;
  variableName: string;
  question: string;
  options: ChoiceOption[];
  visibilityRule?: ChoiceVisibilityRule | null;
  multiSelect: boolean;
  separator: string;
  randomPick: boolean;
  createdAt: string;
}

export interface PromptGroup {
  id: string;
  presetId: string;
  name: string;
  parentGroupId: string | null;
  order: number;
  enabled: boolean;
  createdAt: string;
}

export interface PromptSection {
  id: string;
  presetId: string;
  identifier: string;
  name: string;
  content: string;
  role: PromptRole;
  enabled: boolean;
  isMarker: boolean;
  groupId: string | null;
  markerConfig: MarkerConfig | null;
  injectionPosition: InjectionPosition;
  injectionDepth: number;
  injectionOrder: number;
  forbidOverrides: boolean;
}

export interface PromptPreset {
  id: string;
  name: string;
  description: string;
  sectionOrder: string[];
  groupOrder: string[];
  variableGroups: PromptVariableGroup[];
  variableValues: Record<string, string>;
  parameters: GenerationParameters;
  wrapFormat: WrapFormat;
  defaultChoices: Record<string, string | string[]>;
  isDefault: boolean;
  author: string;
  folderId: string | null;
  createdAt: string;
  updatedAt: string;
}

export const BUILTIN_MARKERS = {
  MAIN: "main",
  NSFW: "nsfw",
  JAILBREAK: "jailbreak",
  ENHANCE_DEFINITIONS: "enhanceDefinitions",
  CHAR_DESCRIPTION: "charDescription",
  CHAR_PERSONALITY: "charPersonality",
  SCENARIO: "scenario",
  PERSONA_DESCRIPTION: "personaDescription",
  DIALOGUE_EXAMPLES: "dialogueExamples",
  CHAT_HISTORY: "chatHistory",
  WORLD_INFO_BEFORE: "worldInfoBefore",
  WORLD_INFO_AFTER: "worldInfoAfter",
} as const;

export interface ChatMLMessage {
  role: PromptRole;
  content: string;
  contextKind?:
    | "prompt"
    | "history"
    | "injection"
    | "summary"
    | "canonical_memory"
    | "story_projection"
    | "continuity_director"
    | "campaign"
    | "memory"
    | "memory_recall"
    | "lorebook"
    | "character"
    | "agent"
    | "directive"
    | "optional";
  contextPriority?: number;
  contextSegments?: Array<{
    role?: PromptRole;
    content: string;
    images?: string[];
    contextKind?: ChatMLMessage["contextKind"];
    contextPriority?: number;
    displayName?: string;
  }>;
  displayName?: string;
  name?: string;
  characterId?: string;
  images?: string[];
  providerMetadata?: Record<string, unknown>;
}
