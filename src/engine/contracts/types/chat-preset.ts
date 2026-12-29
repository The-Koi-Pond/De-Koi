import type { ChatMetadata, ChatMode } from "./chat.js";

export interface ChatPresetSettings {
  connectionId?: string | null;
  promptPresetId?: string | null;
  metadata?: Partial<ChatMetadata>;
}

export interface ChatPreset {
  id: string;
  name: string;
  mode: ChatMode;
  isDefault: boolean;
  default?: boolean;
  isActive: boolean;
  active?: boolean;
  settings: ChatPresetSettings;
  createdAt: string;
  updatedAt: string;
}

export const CHAT_PRESET_EXCLUDED_METADATA_KEYS: readonly string[] = [
  "roleplayWorkflowApplication",
  "roleplayContinuityDirector",
  "summary",
  "summaryEntries",
  "summaryPromptTemplates",
  "activeSummaryPromptTemplateId",
  "conversationSummary",
  "daySummaries",
  "weekSummaries",
  "lastRoleplaySceneSummary",
  "chatSummaryFingerprint",
  "tags",
  "spriteCharacterIds",
  "spritePlacements",
  "entryStateOverrides",
  "groupScenarioOverride",
  "groupScenarioText",
  "sceneOriginChatId",
  "sceneInitiatorCharId",
  "sceneDescription",
  "sceneScenario",
  "sceneSystemPrompt",
  "sceneRating",
  "sceneStatus",
  "sceneConversationContext",
  "sceneRelationshipHistory",
  "sceneBackground",
  "activeSceneChatId",
  "sceneBusyCharIds",
  "scenePreviousConnectedChatId",
  "activeLorebookIds",
] as const;

export const CHAT_PRESET_INCLUDED_CHAT_KEYS: readonly string[] = ["connectionId", "promptPresetId"] as const;
