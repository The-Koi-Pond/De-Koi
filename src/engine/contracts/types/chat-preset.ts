import type { ChatMetadata, ChatMode } from "./chat";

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

export const CHAT_PRESET_EXCLUDED_METADATA_KEYS = [
  "summary",
  "summaryEntries",
  "daySummaries",
  "weekSummaries",
  "tags",
  "presetChoices",
  "activeLorebookIds",
  "spriteCharacterIds",
  "spriteDisplayModes",
  "entryTimingStates",
  "entryStateOverrides",
  "agentExpressions",
  "agentEvents",
  "agentVariables",
  "agentGameStateUpdates",
  "characterWebResearchGrant",
  "appliedChatPresetId",
  "roleplayWorkflowApplication",
  "roleplayContinuityDirector",
  "roleplayCampaign",
  "roleplayWorldTick",
  "fanfic",
  "fanficQuality",
  "fanficLedger",
  "fanficComment",
  "fanficEditor",
  "trance",
  "background",
  "autonomousUnreadCount",
  "lastAutonomousMessageAt",
  "connectedChatId",
] as const;

export const CHAT_PRESET_INCLUDED_CHAT_KEYS = ["connectionId", "promptPresetId"] as const;
