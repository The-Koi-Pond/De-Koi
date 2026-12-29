import type { GenerationGuideSource } from "../../shared/text/generation-guide.js";
import type { FanficCommentThread, FanficState } from "./fanfic.js";
import type { GenerationEvent, LegacyStreamProtocolEvent } from "./generation.js";
import type { LorebookActivationTrace, LorebookEntryTimingState } from "./lorebook.js";
import type { MemoryKind, MemoryStatus } from "./memory.js";
import type { RoleplayCampaignState } from "./roleplay-campaign.js";
import type { RoleplayContinuityDirectorState } from "./roleplay-continuity-director.js";
import type { RoleplayWorldTickState } from "./roleplay-world-tick.js";
import type { TranceState } from "./trance.js";

export type ChatMode = "conversation" | "roleplay" | "fanfic" | "trance";

export type LegacyChatMode = "visual_novel";

export type GroupChatMode = "merged" | "individual";

export type GroupResponseOrder = "sequential" | "smart" | "manual";

export type MessageRole = "user" | "assistant" | "system" | "narrator";

export type SpriteSide = "left" | "right";

export interface SpritePlacement {
  x: number;
  y: number;
}

export interface Chat {
  id: string;
  name: string;
  mode: ChatMode;
  characterIds: string[];
  groupId: string | null;
  personaId: string | null;
  promptPresetId: string | null;
  connectionId: string | null;
  connectedChatId: string | null;
  ownerChatId?: string | null;
  folderId: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  metadata: ChatMetadata;
  memories?: ChatMemoryChunk[];
}

export interface ChatFolder {
  id: string;
  name: string;
  mode: ChatMode;
  color: string;
  sortOrder: number;
  collapsed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DaySummaryEntry {
  summary: string;
  keyDetails: string[];
}

export interface WeekSummaryEntry {
  summary: string;
  keyDetails: string[];
}

export interface ChatSummaryPromptTemplate {
  id: string;
  name: string;
  prompt: string;
}

export type ChatSummaryEntryKind = "rolling";

export type ChatSummaryEntryOrigin = "manual" | "automated" | "legacy";

export type ChatSummaryEntrySource = "all" | "last" | "range" | "agent";

export interface ChatSummaryEntry {
  id: string;
  kind: ChatSummaryEntryKind;
  origin: ChatSummaryEntryOrigin;
  title: string;
  content: string;
  enabled: boolean;
  sourceMode: ChatSummaryEntrySource;
  messageCount?: number;
  rangeStartIndex?: number;
  rangeEndIndex?: number;
  messageIds?: string[];
  promptTemplateId?: string | null;
  tokenEstimate: number;
  createdAt: string;
  updatedAt: string;
}

export type RoleplayWorkflowApplicationFieldValue =
  string | number | boolean | null | undefined | string[] | Record<string, string | null> | Record<string, number>;

export interface RoleplayWorkflowApplicationChange {
  itemIds: string[];
  field:
    | "promptPresetId"
    | "metadata.enableMemoryRecall"
    | "metadata.enableAgents"
    | "metadata.activeAgentIds"
    | "metadata.agentConnectionOverrides"
    | "metadata.agentRunIntervalOverrides"
    | "metadata.roleplayContinuityDirector.enabled"
    | "metadata.roleplayContinuityDirector.refreshMode"
    | "metadata.roleplayContinuityDirector.refreshEveryAssistantTurns";
  before: RoleplayWorkflowApplicationFieldValue;
  after: RoleplayWorkflowApplicationFieldValue;
}

export interface RoleplayWorkflowApplicationReceipt {
  profileId: string;
  profileVersion: number;
  appliedAt: string;
  selectedItemIds: string[];
  changes: RoleplayWorkflowApplicationChange[];
}

export type ChatMemoryKind =
  | "episode"
  | "transcript"
  | "manual"
  | "imported"
  | "command"
  | "character"
  | "scene_event"
  | "scene_summary"
  | "summary"
  | "correction";

export type ChatMemoryScopeType = "chat" | "character" | "scene";

export type ChatMemoryStatus = "active" | "deleted" | "wrong" | "superseded";

export interface ChatMemoryChunk {
  id: string;
  chatId: string;
  content: string;
  messageCount: number;
  firstMessageAt: string;
  lastMessageAt: string;
  createdAt: string;
  hasEmbedding: boolean;
  canonicalMemoryVersion?: number;
  memoryKind?: ChatMemoryKind;
  scopeType?: ChatMemoryScopeType;
  scopeId?: string | null;
  legacySourceLane?: string | null;
  legacySourceId?: string | null;
  migratedAt?: string | null;
  sceneChatId?: string | null;
  status?: ChatMemoryStatus;
  pinned?: boolean;
  userEdited?: boolean;
  correctedByMemoryId?: string | null;
  correctionOfMemoryId?: string | null;
  deletedAt?: string | null;
  restoredAt?: string | null;
  correctedAt?: string | null;
  supersededAt?: string | null;
  supersededByMemoryId?: string | null;
  lastRecalledAt?: string | null;
  lastUsedAt?: string | null;
  recallCount?: number;
  confidence?: number | null;
  creationReason?: string | null;
  messageIds?: string[];
  firstMessageId?: string | null;
  lastMessageId?: string | null;
  updatedAt?: string | null;
  cleanupBatchId?: string | null;
  cleanupSourceIds?: string[];
  cleanupAppliedAt?: string | null;
  automaticLineage?: boolean;
  cleanupPreviousStatus?: ChatMemoryStatus | null;
  cleanupPreviousUpdatedAt?: string | null;
  cleanupSupersededByBatchId?: string | null;
  source?: string;
  sourceChatId?: string | null;
  commandMemoryKey?: string;
  target?: string;
  targetCharacterName?: string;
  targetCharacterId?: string | null;
  embedding?: number[] | null;
  embeddingStatus?: "vectorized" | "pending" | "missing" | "unavailable";
  embeddingSource?: "provider" | "lexical" | string;
  embeddingConnectionId?: string | null;
  embeddingModel?: string | null;
}

export interface ChatMetadata {
  summary: string | null;
  tags: string[];
  agentOverrides: Record<string, boolean>;
  activeAgentIds: string[];
  activeToolIds: string[];
  presetChoices: Record<string, string | string[]>;
  characterWebAccessEnabled?: boolean;
  characterWebResearchPolicy?: "ask" | "always";
  characterWebResearchPresentation?: "quiet" | "visible";
  characterWebResearchGrant?: CharacterWebResearchGrant | null;
  visionConnectionId?: string | null;
  summaryEntries?: ChatSummaryEntry[];
  summaryContextSize?: number;
  summaryPromptTemplates?: ChatSummaryPromptTemplate[];
  activeSummaryPromptTemplateId?: string | null;
  generationProfileMode?: "recommended" | "custom";
  pinned?: boolean;
  agentConnectionOverrides?: Record<string, string | null>;
  agentRunIntervalOverrides?: Record<string, number>;
  roleplayWorkflowApplication?: RoleplayWorkflowApplicationReceipt | null;
  enableAgents?: boolean;
  lorebookKeeperTargetLorebookId?: string | null;
  lorebookKeeperReadBehindMessages?: number;
  lorebookKeeperReviewRequired?: boolean;
  toolSelectionMode?: "explicit" | "all";
  agentVariables?: Record<string, string>;
  groupChatMode?: GroupChatMode;
  groupSpeakerNamesInHistory?: boolean;
  groupResponseOrder?: GroupResponseOrder;
  inactiveCharacterIds?: string[];
  groupTurnPromptEnabled?: boolean;
  spriteCharacterIds?: string[];
  spriteDisplayModes?: Array<"expressions" | "full-body">;
  expressionAvatarsEnabled?: boolean;
  spritePosition?: SpriteSide;
  spriteScale?: number;
  spriteOpacity?: number;
  spritePlacements?: Record<string, SpritePlacement>;
  groupScenarioOverride?: boolean;
  groupScenarioText?: string;
  showInjectionsPanel?: boolean;
  manualTrackers?: boolean;
  enableMemoryRecall?: boolean;
  enableCanonicalMemoryRecall?: boolean;
  enableStoryConsolidation?: boolean;
  automaticRoleplayQualityCorrection?: boolean;
  roleplayContinuityDirector?: RoleplayContinuityDirectorState;
  roleplayCampaign?: RoleplayCampaignState;
  roleplayWorldTick?: RoleplayWorldTickState;
  canonicalMemoryRecallTokenBudget?: number | null;
  memoryRecallTokenBudget?: number | null;
  memoryRecallReadBehindMessages?: number;
  discordWebhookUrl?: string;
  entryStateOverrides?: Record<string, { ephemeral?: number | null; enabled?: boolean }>;
  entryTimingStates?: Record<string, LorebookEntryTimingState>;
  lorebookTokenBudget?: number | null;
  excludePastReasoning?: boolean;
  showInlineReasoning?: boolean;
  appliedChatPresetId?: string | null;
  impersonatePrompt?: string | null;
  showInputTranslateButton?: boolean;
  roleplayDmCommandsEnabled?: boolean;
  roleplayDmThread?: boolean;
  dmOriginChatId?: string | null;
  dmTargetCharacterId?: string | null;
  narratorStyleInstructions?: string | null;
  autonomousUnreadCount?: number;
  autonomousUnreadCharacterIds?: string[];
  autonomousUnreadAt?: string | null;
  conversationSchedulesEnabled?: boolean;
  characterCommands?: boolean;
  characterSchedules?: Record<string, unknown>;
  scheduleWeekStart?: string;
  customSystemPrompt?: string | null;
  selfiePrompt?: string | null;
  selfiePositivePrompt?: string;
  selfieNegativePrompt?: string;
  selfieUseAvatarReferences?: boolean;
  unpromptedPhotoFrequency?: Record<string, "never" | "rare" | "sometimes">;
  voiceNoteFrequency?: Record<string, "never" | "rare" | "sometimes">;
  fanfic?: FanficState | null;
  fanficComment?: FanficCommentThread;
  trance?: TranceState | null;
  daySummaries?: Record<string, DaySummaryEntry>;
  weekSummaries?: Record<string, WeekSummaryEntry>;
  dayRolloverHour?: number;
  summaryTailMessages?: number;
  scopedRegexMode?: "disabled" | "exclusive" | "chat";
  cardCssMode?: "disabled" | "exclusive" | "chat";
  [key: string]: unknown;
}

export interface Message {
  id: string;
  chatId: string;
  role: MessageRole;
  characterId: string | null;
  content: string;
  activeSwipeIndex: number;
  swipeCount?: number;
  rowid?: number;
  createdAt: string;
  extra: MessageExtra;
}

export type MessageAttachmentExtraValue = string | number | boolean | null | undefined;

export interface MessageAttachment {
  type?: string | null;
  url?: string | null;
  data?: string | null;
  imageUrl?: string | null;
  filePath?: string | null;
  filename?: string | null;
  name?: string | null;
  prompt?: string | null;
  galleryId?: string | null;
  [key: string]: MessageAttachmentExtraValue;
}

export type MessageMemoryCaptureStatus = "processing" | "retryable" | "failed" | "completed" | "skipped";

export type MemoryCaptureSkipReason =
  | "malformed_response"
  | "malformed_candidate"
  | "over_limit"
  | "unknown_kind"
  | "empty_content"
  | "too_long"
  | "unknown_evidence"
  | "no_source_rows"
  | "unknown_source_row"
  | "unknown_reference_row"
  | "evidence_mismatch"
  | "not_in_cited_rows"
  | "unknown_supersedes"
  | "wording_uncorrected"
  | "verifier_rejected"
  | "verifier_unusable"
  | "low_value"
  | "duplicate";

export interface MemoryCaptureSkip {
  reason: MemoryCaptureSkipReason;
  kind?: string;
  content?: string;
  afterCorrection?: boolean;
}

export type MemoryCaptureNotCheckedReason =
  | "no_reply_text"
  | "enqueue_failed"
  | "missing_source_snapshot"
  | "source_message_deleted"
  | "source_chat_changed"
  | "source_role_changed"
  | "source_content_changed"
  | "source_character_changed"
  | "transcript_changed"
  | "configuration_error"
  | "out_of_credit"
  | "route_unavailable"
  | "provider_error";

export interface MemoryCaptureReport {
  version: 1;
  proposed: number;
  saved: number;
  savedInactive: number;
  corrected: number;
  skippedTotal: number;
  skipped: MemoryCaptureSkip[];
  transcript: "saved" | "low_value" | "none";
}

export interface MessageMemoryCaptureExtra {
  status: MessageMemoryCaptureStatus;
  jobId: string;
  sourceMessageIds: string[];
  attempts?: number;
  nextAttemptAt?: string | null;
  failureCategory?: "capture_unavailable";
  notCheckedReason?: MemoryCaptureNotCheckedReason | null;
  report?: MemoryCaptureReport | null;
  updatedAt?: string;
  completedAt?: string;
  capture?: {
    operation: "created" | "updated";
    memory: {
      id: string;
      content: string;
    };
  };
  consequences?: {
    status?: "completed" | "skipped";
    skipReason?: "llm_gateway_unavailable";
    affected: Array<{
      operation: "created" | "updated" | "superseded";
      memory: {
        id: string;
        kind: MemoryKind;
        status: MemoryStatus;
        content: string;
      };
    }>;
  };
}

export interface RoleplayQualityCorrectionExtra {
  source: "focused_editor_audit" | "deterministic_craft_repair";
  reasons: Array<"agency" | "continuity" | "repetition" | "pacing" | "malformed">;
  evidence: string[];
  durationMs: number;
  originalContent?: string;
  correctedContent?: string;
  edits?: Array<{
    before: string;
    after: string;
    reason: "agency" | "continuity" | "repetition" | "pacing" | "malformed";
  }>;
}

export interface MessageExtra {
  displayText: string | null;
  isGenerated: boolean;
  tokenCount: number | null;
  generationInfo: GenerationInfo | null;
  generationInterrupted?: {
    reason: "idle_timeout" | "incomplete_stream" | "length" | "transport";
    message: string;
  } | null;
  characterWebResearchRequest?: CharacterWebResearchRequest | null;
  characterWebResearchSources?: Array<{ title: string; url: string }> | null;
  isConversationStart?: boolean;
  thinking?: string | null;
  reasoning?: string | null;
  reasoning_content?: string | null;
  attachments?: MessageAttachment[] | null;
  memoryCapture?: MessageMemoryCaptureExtra | null;
  roleplayQualityCorrection?: RoleplayQualityCorrectionExtra | null;
  spriteExpressions?: Record<string, string> | null;
  cyoaChoices?: Array<{ label: string; text: string }> | null;
  personaSnapshot?: {
    personaId: string;
    name: string;
    avatarUrl?: string | null;
    avatarFilePath?: string | null;
    avatarFilename?: string | null;
    avatarCrop?: string | null;
    nameColor?: string | null;
    dialogueColor?: string | null;
    boxColor?: string | null;
  } | null;
  hiddenFromUser?: boolean;
  hiddenFromAI?: boolean;
  contextInjections?: Array<{ agentType: string; agentName?: string; text: string }> | null;
  chatSummaryFingerprint?: string | null;
  generationReplay?: {
    impersonate?: true;
    userMessage?: string | null;
    generationGuide?: string | null;
    generationGuideSource?: GenerationGuideSource | null;
    impersonatePresetId?: string | null;
    impersonateConnectionId?: string | null;
    impersonateBlockAgents?: boolean;
    impersonatePromptTemplate?: string | null;
  } | null;
  generationPromptSnapshot?: GenerationPromptSnapshot | null;
  generationPromptSnapshotsBySwipe?: Record<string, GenerationPromptSnapshot>;
  [key: string]: unknown;
}

export interface CharacterWebResearchGrant {
  id: string;
  query: string;
  allowedDomains: string[];
  requestMessageId: string;
  grantedAt: string;
  expiresAt: string;
}

export interface CharacterWebResearchRequest {
  query: string;
  reason: string;
  allowedDomains: string[];
  status?: "pending" | "approved" | "researching" | "completed" | "failed" | "declined";
  failureMessage?: string | null;
}

export interface GenerationInfo {
  model: string;
  provider: string;
  temperature: number | null;
  tokensPrompt: number | null;
  tokensCompletion: number | null;
  tokensCachedPrompt?: number | null;
  tokensCacheWritePrompt?: number | null;
  durationMs: number | null;
  finishReason: string | null;
  turnUsage?: GenerationTurnUsage | null;
}

export interface NormalizedTokenUsage {
  promptTokens: number | null;
  completionTokens: number | null;
  cachedPromptTokens: number | null;
  cacheWritePromptTokens: number | null;
  totalTokens: number | null;
}

export interface GenerationTurnUsage {
  main: NormalizedTokenUsage;
  agents: {
    totalTokens: number;
    resultCount: number;
  };
  totalTokens: number | null;
}

export interface GenerationPromptSnapshotMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  name?: string;
  images?: string[];
  tool_call_id?: string;
  tool_calls?: unknown;
  [key: string]: unknown;
}

export interface GenerationPromptSnapshotInfo {
  model?: string;
  provider?: string;
  temperature?: number | null;
  maxTokens?: number | null;
  topP?: number | null;
  topK?: number | null;
  frequencyPenalty?: number | null;
  presencePenalty?: number | null;
  showThoughts?: boolean | null;
  reasoningEffort?: string | null;
  verbosity?: string | null;
  serviceTier?: string | null;
  assistantPrefill?: string | null;
  tokensPrompt?: number | null;
  tokensCompletion?: number | null;
  tokensCachedPrompt?: number | null;
  tokensCacheWritePrompt?: number | null;
  durationMs?: number | null;
  finishReason?: string | null;
}

export type GenerationContextAttributionSource = "saved_snapshot" | "best_effort_reconstruction";

export type GenerationContextAttributionKind =
  | "chat_history"
  | "chat_summary"
  | "memory_recall"
  | "story_projection"
  | "continuity_director"
  | "campaign"
  | "behavioral_example"
  | "lorebook"
  | "knowledge_retrieval"
  | "knowledge_router"
  | "agent_injection";

export type GenerationContextAttributionStatus = "considered" | "injected" | "redacted" | "skipped";

export interface GenerationContextAttributionItem {
  kind: GenerationContextAttributionKind;
  label: string;
  status: GenerationContextAttributionStatus;
  sourceId?: string | null;
  sourceCollection?: string | null;
  parentSourceId?: string | null;
  snippet?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface GenerationContextAttribution {
  source: GenerationContextAttributionSource;
  items: GenerationContextAttributionItem[];
}

export interface GenerationPromptSnapshot {
  messages: GenerationPromptSnapshotMessage[];
  previewMessages?: GenerationPromptSnapshotMessage[];
  previewMessageRefs?: Array<{ messageIndex: number } | { message: GenerationPromptSnapshotMessage }>;
  parameters: Record<string, unknown>;
  generationProfile?: {
    profileId: string;
    profileVersion: number;
    source: "recommended" | "provider-neutral-fallback";
    rationale: string;
    effectiveValues: Record<string, unknown>;
  } | null;
  tools?: unknown[] | null;
  generationInfo?: GenerationPromptSnapshotInfo | null;
  promptPresetId?: string | null;
  lorebookActivationTrace?: LorebookActivationTrace;
  contextAttribution?: GenerationContextAttribution | null;
  contextFitDecision?: {
    removedMessages: Array<{ contextKind: string; displayName?: string; estimatedTokens: number }>;
    truncatedMessages: Array<{ contextKind: string; removedEstimatedTokens: number }>;
    originalEstimatedTokens: number;
    fittedEstimatedTokens: number;
    inputBudgetTokens: number;
    softLimitTokens?: number;
    softLimitFallbackUsed?: boolean;
  } | null;
  createdAt?: string;
}

export type MessageSwipeExtra = Partial<MessageExtra> & Record<string, unknown>;

export interface MessageSwipe {
  id: string;
  messageId: string;
  index: number;
  content: string;
  characterId?: string | null;
  createdAt: string;
  extra?: MessageSwipeExtra;
}

export interface GenerateRequest {
  chatId: string;
  userMessage: string | null;
  regenerateMessageId: string | null;
  connectionId: string | null;
}

export type StreamEvent = GenerationEvent | LegacyStreamProtocolEvent;

export interface OocInfluence {
  id: string;
  sourceChatId: string;
  targetChatId: string;
  content: string;
  anchorMessageId: string;
  consumed: boolean;
  createdAt: string;
}

export interface ConversationNote {
  id: string;
  sourceChatId: string;
  targetChatId: string;
  content: string;
  anchorMessageId: string;
  createdAt: string;
}

export function getEffectiveMemoryRecallEnabled(
  chatMode: ChatMode | LegacyChatMode | string | null | undefined,
  metadata?: Partial<ChatMetadata> | Record<string, unknown> | null,
): boolean {
  if (chatMode === "fanfic" || chatMode === "trance") {
    return false;
  }
  if (typeof metadata?.enableMemoryRecall === "boolean") {
    return metadata.enableMemoryRecall;
  }
  if (chatMode === "conversation" || chatMode === "roleplay" || chatMode === "visual_novel") {
    return true;
  }
  return metadata?.sceneStatus === "active";
}
