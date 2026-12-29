import type { GenerationParameters } from "../types/prompt.js";

export const APP_VERSION = "1.15.0";

export const DEFAULT_CONNECTION_ID = "__default_openrouter__";

export const DEFAULT_GENERATION_PARAMS: GenerationParameters = {
  temperature: 1,
  topP: 1,
  topK: 0,
  minP: 0,
  maxTokens: 4096,
  maxContext: 128000,
  frequencyPenalty: 0,
  presencePenalty: 0,
  reasoningEffort: null,
  verbosity: null,
  serviceTier: null,
  assistantPrefill: "",
  customThinkingTags: [],
  customParameters: {},
  squashSystemMessages: true,
  showThoughts: true,
  useMaxContext: false,
  stopSequences: [],
  strictRoleFormatting: true,
  singleUserMessage: false,
};

export const MAX_FILE_SIZES = {
  AVATAR: 10 * 1024 * 1024,
  BACKGROUND: 20 * 1024 * 1024,
  IMAGE_UPLOAD: 20 * 1024 * 1024,
  SPRITE: 10 * 1024 * 1024,
  CHARACTER_JSON: 5 * 1024 * 1024,
  CHARACTER_IMPORT: 75 * 1024 * 1024,
  LOREBOOK_JSON: 10 * 1024 * 1024,
  PRESET_JSON: 2 * 1024 * 1024,
  CHAT_JSONL: 50 * 1024 * 1024,
  KNOWLEDGE_SOURCE: 50 * 1024 * 1024,
  FONT_UPLOAD: 10 * 1024 * 1024,
} as const;

export const LIMITS = {
  AGENT_CONTEXT_MESSAGES: 20,
  MAX_LOREBOOK_ENTRIES: 100,
  LOREBOOK_DEFAULT_SCAN_DEPTH: 10,
  DEFAULT_LOREBOOK_TOKEN_BUDGET: 8192,
  SUMMARY_INTERVAL: 50,
  VECTOR_TOP_K: 10,
  ECHO_CHAMBER_MESSAGES: 5,
} as const;
