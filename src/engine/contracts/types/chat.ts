import type { AgentResult } from "./agent";
import type { FanficState } from "./fanfic";
import type { GenerationEvent, LegacyStreamProtocolEvent } from "./generation";
import type { LorebookActivationTrace } from "./lorebook";
import type { PersonaAvatarCropValue } from "./persona";
import type { RoleplayContinuityDirectorState } from "./roleplay-continuity-director";
import type { RoleplayWorldTickState } from "./roleplay-world-tick";
import type { TrackerState } from "./tracker-state";
import type { TranceState } from "./trance";

export type ChatMode = "conversation" | "roleplay" | "fanfic" | "trance";

export type LegacyChatMode = "visual_novel";

export type SpriteSide = "left" | "right";

export interface SpritePlacement {
  x: number;
  y: number;
  scale?: number;
  side?: SpriteSide;
  flipX?: boolean;
  visible?: boolean;
  zIndex?: number;
  [key: string]: unknown;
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
  tokenEstimate: number;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
  rangeStartIndex?: number;
  rangeEndIndex?: number;
  messageIds?: string[];
  promptTemplateId?: string | null;
}

export interface ChatSummaryPromptTemplate {
  id: string;
  name: string;
  prompt: string;
  description?: string;
  isDefault?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface DaySummaryEntry {
  summary: string;
  keyDetails: string[];
  messageCount?: number;
  generatedAt?: string;
  mood?: string;
  topics?: string[];
  [key: string]: unknown;
}

export interface WeekSummaryEntry {
  summary: string;
  keyDetails: string[];
  days?: string[];
  messageCount?: number;
  generatedAt?: string;
  [key: string]: unknown;
}

export interface RoleplayWorkflowApplicationChange {
  itemIds: string[];
  field: string;
  before: unknown;
  after: unknown;
  label?: string;
  summary?: string;
}

export interface RoleplayWorkflowApplicationReceipt {
  profileId: string;
  profileVersion: number;
  appliedAt: string;
  selectedItemIds: string[];
  changes: RoleplayWorkflowApplicationChange[];
}

export type ChatMemoryStatus = "active" | "deleted" | "wrong" | "superseded";

export type ChatMemoryKind =
  | "transcript"
  | "manual"
  | "imported"
  | "command"
  | "correction"
  | "character"
  | "scene_summary"
  | "summary"
  | "episode"
  | "scene_event";

export interface ChatMemoryChunk {
  id: string;
  chatId: string;
  characterId?: string | null;
  sourceMessageId?: string | null;
  content: string;
  kind?: ChatMemoryKind | string;
  memoryKind?: ChatMemoryKind;
  status?: ChatMemoryStatus;
  confidence?: number | null;
  importance?: number;
  source?: string;
  sourceChatId?: string | null;
  scopeType?: "chat" | "scene" | "character" | string;
  scopeId?: string | null;
  messageIds?: string[];
  messageCount: number;
  firstMessageId?: string | null;
  lastMessageId?: string | null;
  firstMessageAt?: string | null;
  lastMessageAt?: string | null;
  hasEmbedding?: boolean;
  embedding?: number[] | null;
  embeddingStatus?: string | null;
  embeddingModel?: string | null;
  embeddingConnectionId?: string | null;
  embeddingSource?: string | null;
  pinned?: boolean;
  archived?: boolean;
  userEdited?: boolean;
  automaticLineage?: boolean;
  supersededById?: string | null;
  supersedesId?: string | null;
  supersededAt?: string | null;
  correctionOfMemoryId?: string | null;
  correctedByMemoryId?: string | null;
  correctedAt?: string | null;
  commandMemoryKey?: string | null;
  creationReason?: string | null;
  deletedAt?: string | null;
  legacySourceId?: string | null;
  legacySourceLane?: string | null;
  canonicalMemoryVersion?: number | null;
  target?: string | null;
  targetCharacterId?: string | null;
  targetCharacterName?: string | null;
  lastRecalledAt?: string | null;
  lastUsedAt?: string | null;
  recallCount?: number;
  evidenceMessageIds?: string[];
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt?: string;
}

export interface ChatFolder {
  id: string;
  name: string;
  mode?: ChatMode;
  color: string | null;
  collapsed?: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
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
  id?: string;
  query: string;
  reason: string;
  allowedDomains: string[];
  presentation?: "visible" | "quiet";
  status?: "pending" | "approved" | "declined" | "denied" | "researching" | "completed" | "failed" | "expired";
  failureMessage?: string | null;
  characterId?: string | null;
  characterName?: string | null;
  requestedAt?: string;
}

export interface OocInfluence {
  id: string;
  content: string;
  characterId?: string | null;
  characterName?: string | null;
  sourceChatId?: string | null;
  createdAt: string;
  consumedAt?: string | null;
  [key: string]: unknown;
}

export interface ConversationNote {
  id: string;
  chatId?: string;
  characterId?: string | null;
  content: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ChatMetadata {
  enableAgents?: boolean;
  activeAgentIds?: string[];
  agentConnectionOverrides?: Record<string, string | null>;
  agentRunIntervalOverrides?: Record<string, number>;
  enableMemoryRecall?: boolean;
  memoryRecallTopK?: number;
  memoryRecallMinScore?: number;
  enableAutoMemoryCapture?: boolean;
  memoryCaptureConnectionId?: string | null;
  sceneStatus?: "setup" | "active" | "paused" | "ended" | string;
  summary?: string | null;
  summaryEntries?: ChatSummaryEntry[];
  summaryPromptTemplateId?: string | null;
  daySummaries?: Record<string, DaySummaryEntry>;
  weekSummaries?: Record<string, WeekSummaryEntry>;
  activeLorebookIds?: string[];
  disabledLorebookIds?: string[];
  backgroundUrl?: string | null;
  backgroundFilePath?: string | null;
  backgroundLabel?: string | null;
  sceneBackgrounds?: unknown[];
  spriteCharacterIds?: string[];
  spriteSide?: SpriteSide;
  spritePlacements?: Record<string, SpritePlacement>;
  activeExpressions?: Record<string, string>;
  chatVariables?: Record<string, string>;
  authorNote?: string;
  authorNoteDepth?: number;
  authorNoteRole?: "system" | "user" | "assistant";
  scenarioOverride?: string | null;
  systemPromptOverride?: string | null;
  connectedChatId?: string | null;
  connectedRoleplayChatId?: string | null;
  connectedConversationChatId?: string | null;
  pendingOocInfluences?: OocInfluence[];
  characterWebResearchPolicy?: "ask" | "always";
  characterWebResearchGrant?: CharacterWebResearchGrant | null;
  illustratorUseAvatarReferences?: boolean;
  tags?: string[];
  pinned?: boolean;
  branchName?: string | null;
  autonomousMessages?: boolean;
  autonomousUnreadAt?: string | null;
  autonomousUnreadCharacterIds?: string[];
  autonomousUnreadCount?: number;
  groupChatMode?: string;
  gameId?: string | null;
  fanfic?: FanficState;
  trance?: TranceState;
  roleplayContinuityDirector?: RoleplayContinuityDirectorState;
  roleplayWorldTick?: RoleplayWorldTickState;
  roleplayWorkflowApplication?: RoleplayWorkflowApplicationReceipt | null;
  roleplayWorkflowReceipts?: RoleplayWorkflowApplicationReceipt[];
  starterStagingApplied?: boolean;
  chatPresetId?: string | null;
  impersonate?: boolean;
  impersonateBlockAgents?: boolean;
  impersonateConnectionId?: string | null;
  impersonatePresetId?: string | null;
  impersonatePromptTemplate?: string | null;
  [key: string]: unknown;
}

export interface Chat {
  id: string;
  name: string;
  title?: string;
  mode: ChatMode;
  chatMode?: ChatMode;
  characterIds: string[];
  groupId: string | null;
  personaId: string | null;
  connectionId: string | null;
  promptPresetId: string | null;
  connectedChatId?: string | null;
  folderId?: string | null;
  sortOrder?: number;
  pinned?: boolean;
  archived?: boolean;
  isGroup?: boolean;
  gameState?: TrackerState | null;
  metadata: ChatMetadata;
  lastMessageAt?: string | null;
  messageCount?: number;
  createdAt: string;
  updatedAt: string;
}

export type MessageRole = "system" | "user" | "assistant" | "narrator";

export type MessageAttachmentExtraValue = string | number | boolean | null | undefined;

export interface MessageAttachment {
  id?: string;
  type: "image" | "audio" | "file" | string;
  name?: string;
  data?: string;
  url?: string;
  imageUrl?: string;
  dataUrl?: string;
  filePath?: string;
  filename?: string;
  mimeType?: string;
  contentType?: string;
  size?: number;
  width?: number;
  height?: number;
  alt?: string;
  caption?: string;
  prompt?: string;
  galleryId?: string | null;
  voiceNote?: boolean;
  extra?: Record<string, MessageAttachmentExtraValue>;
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

export interface MemoryCaptureSkip {
  reason: MemoryCaptureSkipReason;
  kind?: string;
  content?: string;
  afterCorrection?: boolean;
  detail?: string;
}

export interface MemoryCaptureReport {
  version: number;
  proposed: number;
  saved: number;
  savedInactive: number;
  corrected: number;
  skippedTotal: number;
  skipped: MemoryCaptureSkip[];
  transcript: "none" | "saved" | "low_value" | string;
}

export interface MessageMemoryCaptureExtra {
  status: MessageMemoryCaptureStatus;
  savedCount?: number;
  skippedCount?: number;
  savedIds?: string[];
  skips?: MemoryCaptureSkip[];
  notCheckedReason?: MemoryCaptureNotCheckedReason;
  error?: string | null;
  checkedAt?: string;
  updatedAt?: string;
  durationMs?: number;
  capture?: {
    operation?: string;
    memory: {
      id: string;
      kind?: string;
      status?: string;
      content: string;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  } | null;
  consequences?: {
    status?: string;
    affected: Array<{
      operation: string;
      memory: {
        id: string;
        kind: string;
        status: string;
        content: string;
        [key: string]: unknown;
      };
    }>;
    [key: string]: unknown;
  } | null;
  report?: MemoryCaptureReport | null;
  [key: string]: unknown;
}

export type RoleplayQualityCorrectionReason = "agency" | "repetition" | "continuity" | "pacing" | "malformed";

export interface RoleplayQualityCorrectionExtra {
  source: string;
  reasons: RoleplayQualityCorrectionReason[];
  evidence: string[];
  durationMs?: number;
  originalContent?: string;
  correctedContent?: string;
  edits?: Array<{
    before: string;
    after: string;
    reason?: RoleplayQualityCorrectionReason | string;
  }>;
  [key: string]: unknown;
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

export interface GenerationInfo {
  connectionId?: string | null;
  model?: string | null;
  provider?: string | null;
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
  firstTokenMs?: number | null;
  finishReason?: string | null;
  usage?: Record<string, unknown> | null;
  turnUsage?: GenerationTurnUsage | null;
  agentResults?: number;
  notes?: number;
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

export interface GenerationPromptSnapshotMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  name?: string;
  images?: string[];
  toolCallId?: string;
  tool_call_id?: string;
  toolCalls?: unknown[];
  tool_calls?: unknown[];
  providerMetadata?: unknown;
  contextKind?: string;
  displayName?: string;
}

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

export type GenerationContextAttributionStatus = "injected" | "skipped" | "redacted" | "truncated" | "considered";

export interface GenerationContextAttributionItem {
  kind: GenerationContextAttributionKind;
  label: string;
  status: GenerationContextAttributionStatus;
  sourceId?: string | null;
  sourceCollection?: string | null;
  parentSourceId?: string | null;
  snippet?: string | null;
  metadata?: Record<string, unknown>;
}

export interface GenerationContextAttribution {
  source: "saved_snapshot" | "preview" | string;
  items: GenerationContextAttributionItem[];
}

export interface GenerationPromptSnapshot {
  messages: GenerationPromptSnapshotMessage[];
  previewMessages?: GenerationPromptSnapshotMessage[];
  previewMessageRefs?: Array<
    number | { messageIndex: number } | { message: GenerationPromptSnapshotMessage } | GenerationPromptSnapshotMessage
  >;
  parameters: Record<string, unknown>;
  generationProfile?: Record<string, unknown> | null;
  tools?: unknown[] | null;
  promptPresetId?: string | null;
  lorebookActivationTrace?: LorebookActivationTrace | null;
  contextAttribution?: GenerationContextAttribution | null;
  contextFitDecision?: unknown;
  generationInfo?: GenerationPromptSnapshotInfo | null;
  createdAt?: string;
}

export interface MessageExtra {
  thinking?: string | null;
  reasoning?: string | null;
  reasoning_content?: string | null;
  attachments?: MessageAttachment[] | null;
  images?: string[];
  hiddenFromAi?: boolean;
  hiddenFromAI?: boolean;
  hiddenFromUser?: boolean;
  isHidden?: boolean;
  isGreeting?: boolean;
  isOoc?: boolean;
  isAutoMessage?: boolean;
  isProactive?: boolean;
  isGenerated?: boolean;
  isConversationStart?: boolean;
  displayText?: string | null;
  tokenCount?: number | null;
  generationInfo?: GenerationInfo | null;
  promptSnapshot?: GenerationPromptSnapshot | null;
  generationPromptSnapshot?: GenerationPromptSnapshot | null;
  generationReplay?: {
    impersonate?: boolean;
    userMessage?: string | null;
    generationGuide?: string | null;
    generationGuideSource?: "narrator" | "guide" | "amend" | "fanfic_chapter" | "fanfic_revise" | null;
    impersonatePresetId?: string | null;
    impersonateConnectionId?: string | null;
    impersonateBlockAgents?: boolean;
    impersonatePromptTemplate?: string | null;
  } | null;
  agentResults?: AgentResult[];
  contextInjections?: unknown[];
  chatSummaryFingerprint?: string | null;
  expression?: string | null;
  spriteExpressions?: Record<string, string>;
  backgroundUrl?: string | null;
  cyoaChoices?: string[];
  reactions?: unknown[];
  personaSnapshot?: {
    personaId?: string;
    name?: string;
    description?: string;
    personality?: string;
    backstory?: string;
    appearance?: string;
    scenario?: string;
    avatarUrl?: string | null;
    avatarFilePath?: string | null;
    avatarFilename?: string | null;
    avatarCrop?: PersonaAvatarCropValue | string | null;
    nameColor?: string | null;
    dialogueColor?: string | null;
    boxColor?: string | null;
  } | null;
  translation?: Record<string, unknown> | null;
  generationError?: boolean | string | Record<string, unknown> | null;
  fanficVersion?: unknown;
  fanficExtra?: Record<string, unknown> | null;
  fanficPolish?: Record<string, unknown> | null;
  echoMessages?: Array<{
    characterId?: string | null;
    characterName?: string;
    content: string;
    [key: string]: unknown;
  }>;
  memoryCapture?: MessageMemoryCaptureExtra | null;
  roleplayQualityCorrection?: RoleplayQualityCorrectionExtra | null;
  characterWebResearchRequest?: CharacterWebResearchRequest | null;
  characterWebResearchSources?: Array<{ title: string; url: string }>;
  generationInterrupted?: {
    reason?: string;
    phase?: string;
    recoverable?: boolean;
    interruptedAt?: string;
    message?: string;
    [key: string]: unknown;
  } | null;
  ttsAudioUrl?: string | null;
  editedAt?: string | null;
  [key: string]: unknown;
}

export interface MessageSwipe {
  id?: string;
  content: string;
  extra?: MessageExtra | null;
  characterId?: string | null;
  createdAt?: string;
  generationInfo?: GenerationInfo | null;
}

export interface Message {
  id: string;
  chatId: string;
  role: MessageRole;
  content: string;
  characterId?: string | null;
  personaId?: string | null;
  name?: string;
  displayName?: string;
  characterName?: string;
  swipeExtras?: Array<MessageExtra | null>;
  swipePreviews?: Array<Pick<MessageSwipe, "content" | "characterId"> & { id?: string; extra?: MessageExtra | null }>;
  activeSwipe?: number;
  activeSwipeIndex: number;
  swipeCount?: number;
  rowid?: number;
  extra: MessageExtra;
  generationInfo?: GenerationInfo | null;
  hiddenFromAi?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface GenerateRequest {
  chatId: string;
  message?: string;
  attachments?: MessageAttachment[];
  regenerateMessageId?: string;
  continueMessageId?: string;
  forCharacterId?: string | null;
  connectionId?: string | null;
  promptPresetId?: string | null;
  agentTypes?: string[];
  debugMode?: boolean;
  dryRun?: boolean;
  isImpersonate?: boolean;
  [key: string]: unknown;
}

export type StreamEvent = GenerationEvent | LegacyStreamProtocolEvent;

export function getEffectiveMemoryRecallEnabled(
  chatMode: string | null | undefined,
  metadata?: Partial<ChatMetadata> | Record<string, unknown> | null,
): boolean {
  if (chatMode === "fanfic" || chatMode === "trance") {
    return false;
  }

  if (metadata && typeof metadata.enableMemoryRecall === "boolean") {
    return metadata.enableMemoryRecall;
  }

  if (chatMode === "conversation" || chatMode === "roleplay" || chatMode === "visual_novel") {
    return true;
  }

  return metadata?.sceneStatus === "active";
}
