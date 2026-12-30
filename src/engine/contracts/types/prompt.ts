export type PromptRole = "system" | "user" | "assistant";

export type InjectionPosition = "relative" | "in_chat";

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
  agentType?: string | null;
  characterFields?: string[];
  [key: string]: unknown;
}

export interface CustomThinkingTagPair {
  open: string;
  close: string;
}

export interface PromptVariableOption {
  id: string;
  label: string;
  value: string;
  description?: string;
  isDefault?: boolean;
}

export interface PromptVariableGroup {
  id: string;
  name: string;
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
  seed?: number | null;
  reasoningEffort: "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "maximum" | null;
  verbosity: "low" | "medium" | "high" | null;
  serviceTier: "auto" | "default" | "flex" | "scale" | "priority" | "standard_only" | null;
  assistantPrefill: string;
  customThinkingTags: CustomThinkingTagPair[];
  customParameters: Record<string, unknown>;
  custom_params?: Record<string, unknown>;
  squashSystemMessages: boolean;
  showThoughts: boolean;
  useMaxContext: boolean;
  stopSequences: string[];
  strictRoleFormatting: boolean;
  singleUserMessage: boolean;
  responseFormat?: string | Record<string, unknown>;
}

export interface ChoiceVisibilityRule {
  variableName: string;
  values: string[];
}

export interface ChoiceOption {
  id: string;
  label: string;
  value: string;
  description?: string;
  isDefault?: boolean;
}

export interface ChoiceBlock {
  id: string;
  presetId: string;
  variableName: string;
  question: string;
  options: ChoiceOption[];
  multiSelect: boolean;
  randomPick?: boolean;
  separator?: string;
  visibilityRule?: ChoiceVisibilityRule | null;
  sortOrder?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface PromptGroup {
  id: string;
  presetId: string;
  name: string;
  description?: string;
  collapsed?: boolean;
  enabled?: boolean;
  color?: string | null;
  sortOrder?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface PromptSection {
  id: string;
  presetId: string;
  identifier?: string;
  name: string;
  content: string;
  role: PromptRole;
  enabled: boolean;
  isMarker: boolean;
  forbidOverrides?: boolean;
  groupId: string | null;
  markerConfig: MarkerConfig | null;
  injectionPosition: InjectionPosition;
  injectionDepth: number;
  injectionOrder: number;
  sortOrder?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface PromptPreset {
  id: string;
  name: string;
  description: string;
  wrapFormat: WrapFormat;
  isDefault: boolean;
  default?: boolean;
  author?: string;
  folderId?: string | null;
  parameters: Partial<GenerationParameters>;
  sectionOrder: string[];
  groupOrder?: string[];
  variableOrder?: string[];
  createdAt: string;
  updatedAt: string;
}

export const BUILTIN_MARKERS: ReadonlyArray<{ type: MarkerType; name: string }> = [
  { type: "character", name: "Character Info" },
  { type: "lorebook", name: "Lorebook Marker (All)" },
  { type: "persona", name: "Persona" },
  { type: "chat_history", name: "Chat History" },
  { type: "chat_summary", name: "Chat Summary" },
  { type: "world_info_before", name: "Lorebook Marker (Before)" },
  { type: "world_info_after", name: "Lorebook Marker (After)" },
  { type: "dialogue_examples", name: "Dialogue Examples" },
  { type: "agent_data", name: "Agent Data" },
];

export interface ChatMLMessage {
  role: PromptRole;
  content: string;
  name?: string;
  characterId?: string;
  images?: string[];
  providerMetadata?: Record<string, unknown>;
  contextKind?: "prompt" | "history" | "injection" | string;
  contextPriority?: number;
  displayName?: string;
  contextSegments?: Array<{
    role?: PromptRole;
    content: string;
    images?: string[];
    contextKind?: "prompt" | "history" | "injection" | string;
    contextPriority?: number;
    displayName?: string;
  }>;
}
