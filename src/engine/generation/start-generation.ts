import {
  BUILT_IN_AGENTS,
  BUILT_IN_AGENT_RUN_INTERVAL_DEFAULTS,
  enabledChatAgentIdSet,
  type AgentResult,
} from "../contracts/types/agent";
import {
  getEffectiveMemoryRecallEnabled,
  type GenerationContextAttribution,
  type GenerationPromptSnapshot,
  type GenerationPromptSnapshotMessage,
  type RoleplayQualityCorrectionExtra,
} from "../contracts/types/chat";
import type { TrackerState } from "../contracts/types/tracker-state";
import { normalizeGeneratedImageResult } from "../contracts/generated-image";
import type { EventGateway } from "../capabilities/events";
import type { IntegrationGateway } from "../capabilities/integrations";
import type { LlmChunk, LlmGateway, LlmMessage } from "../capabilities/llm";
import type { AddChatMessageSwipeOptions, ChatMessageListOptions, StorageGateway } from "../capabilities/storage";
import type { BackgroundJobOutcome, ClaimedBackgroundJob } from "../capabilities/background-jobs";
import type { VisualAssetGateway } from "../capabilities/visual-assets";
import { buildGenerationGuideMessages } from "../shared/text/generation-guide";
import { chatSummaryFingerprintMatches, fingerprintChatSummary } from "../shared/text/chat-summary-fingerprint";
import { collapseExcessBlankLines } from "../shared/text/newlines";
import { joinContinuation } from "../shared/text/continuation";
import { normalizeUserTimeZone } from "../shared/time/timezone";
import { compactPromptSnapshotPreview } from "../shared/prompt-snapshot-preview";
import { buildImpersonateInstruction } from "../modes/chat/commands/impersonate-prompt";
import { detectConversationSelfieRequestIntent } from "../modes/chat/commands/selfie-intent";
import { getConversationStatus } from "../modes/chat/autonomous/autonomous.service";
import { burstAlreadyHasMedia, decideTextsFirstPhoto } from "../modes/chat/autonomous/unprompted-photos";
import {
  buildVoiceNoteAttachment,
  decideVoiceNote,
  voiceNoteFrequency,
  voiceNoteText,
} from "../modes/chat/voice-notes/voice-notes";
import { stripDeliveryTags } from "../modes/chat/voice-call/delivery-tags";
import { chatHasPlayingCampaign, scheduleCampaignTick } from "../modes/roleplay/campaign/campaign-runner";
import {
  assistantRepliesRefreshContinuityDirector,
  queueContinuityDirectorRefresh,
  scheduleContinuityDirectorRefresh,
} from "../modes/roleplay/continuity-director/continuity-director-scheduler";
import { offerWorldTickForUserMessage } from "../modes/roleplay/world-tick/world-tick-offers";
import { assertSceneAcceptsMessages } from "../modes/roleplay/scene/scene-status";
import {
  cancelConversationSummaryBackfill,
  queueConversationSummaryBackfill,
  scheduleConversationSummaryBackfill,
} from "../modes/chat/core/summaries/conversation-summary-background";
import {
  getAvailabilityDecision,
  getAvailabilityResponseDelay,
  type ConversationAvailabilityDecision,
  type WeekSchedule,
} from "../modes/chat/schedules/schedule.service";
import {
  activeCharacterIds,
  assertChatHasActiveCharacters,
  assertRequestedCharacterIsActive,
} from "./active-characters";
import {
  createGenerationAgentRuntime,
  runFocusedRoleplayQualityAudit,
  type GenerationAgentRuntimeInput,
} from "./agent-runner";
import { publishLorebookKeeperSettlement } from "./lorebook-keeper-settlements";
import { generateBackgroundForAgentResult, isBackgroundAgentResult } from "./background-generation";
import {
  cardEvolutionRawUpdates,
  cardEvolutionReviewStatus,
  isCardEvolutionResult,
  markCardEvolutionProposalsPending,
} from "./card-evolution-reviews";
import { publishPostReplyRecovery } from "./post-reply-recoveries";
import { postReplyWorkRunning, trackPostReplyWork, waitForPostReplyWork } from "./post-reply-work";
import { settleLorebookKeeperResults, type LorebookEntryVectorizer } from "./lorebook-keeper-updates";
import { buildBuiltInAgentFallback } from "./built-in-agent-fallback";
import { generationContextAttribution } from "./context-attribution";
import {
  consumePendingConnectedInfluences,
  persistConnectedCommandTags,
  spotifyCommandAvailable,
  type ConnectedCommandResult,
} from "./connected-commands";
import { fitGenerationRequestToContextWindow } from "./generation-context-fit";
import type { LLMToolCall } from "../generation-core/llm/base-provider";
import { createInlineThinkingStreamParser, extractLeadingThinkingBlocks } from "../generation-core/llm/inline-thinking";
import {
  buildMainToolDefinitions,
  CHARACTER_WEB_RESEARCH_REQUEST_TOOL_NAME,
  executeMainToolCall,
  normalizeToolCall,
  type MainToolDefinitions,
  type ToolRuntimeInput,
} from "./tools-runtime";
import {
  activateAlwaysAllowedCharacterWebResearch,
  characterWebResearchRequestContent,
} from "./character-web-research";
import { isCharacterWebToolName } from "./web-research-presentation";
import {
  llmParameters,
  loadChatMessage,
  loadChatMessages,
  requireRecord,
  resolveGenerationConnection,
} from "./context";
import {
  appendReadableAttachmentsToContent,
  buildUserMessageRegenerationPromptFromSource,
  buildUserMessageRegenerationSourceMessage,
  promptAttachmentsFromExtra,
  resolveRegenerationTrackerStateAnchor,
  resolveRegenerationTrackerStateFallbackMessageIds,
  resolveVisibleTrackerStateAnchor,
  recommendedGenerationProfileForRequest,
  shouldPreferLatestVisibleTrackerState,
  type PromptAttachment,
  type SimplePromptMessage,
} from "./generate-route-utils";
import {
  deletePreparedManagedImageAttachments,
  isImageAttachment,
  prepareManagedImageAttachmentBatch,
  resolveImageAttachmentDeliveries,
  resolveImageAttachmentDelivery,
  type ImageAttachmentDeliveryWarning,
  type PreparedManagedImageAttachments,
} from "../shared/attachments/image-attachments";
import type { GenerationEvent } from "./generation-events";
import type { GenerationMemoryEmbeddingUnavailableWarning } from "../contracts/types/generation";
import {
  enqueueAndScheduleAutomaticMemoryCapture,
  scheduleAutomaticMemoryCaptureQueueProcessing,
} from "./automatic-memory-capture-queue";
import { enqueueAndScheduleStoryEpisode } from "./story-consolidation-queue";
import { getEffectiveStoryConsolidationEnabled } from "./story-projections";
import { beginForegroundGeneration } from "./background-generation-coordinator";
import {
  queueSparseCharacterInterpretations,
  scheduleSparseCharacterInterpretations,
} from "./behavioral-interpretation-background";
import { scheduleLorebookKeeperBackfill } from "./lorebook-keeper-background";
import { scheduleHabitScan, type HabitScanMode } from "./habit-scan";
import { noteHelperRun, resolveHelperRoute } from "./helper-runs";
import { memorySearchWordsWithin, startMemorySearchWords, type PendingMemorySearchWords } from "./memory-search-words";
import { SEMANTIC_RECALL_WAIT_MS } from "./semantic-recall-deadline";
import { createBackgroundJobQueue } from "./background-job-queue";
import {
  applyCachedContextInjectionsToRegenerateInput,
  applyGenerationReplayToRegenerateInput,
  buildGenerationReplay,
  normalizeGenerationReplay,
  type GenerationReplay,
} from "./generation-replay";
import { loadPersonaSnapshotForChat } from "./persona-snapshot";
import { assembleGenerationPrompt, chatSummaryForGeneration } from "./prompt-assembly";
import { withModeProseShapeGuidance } from "./prose-shape-guidance";
import type { GenerationCharacterContext, GenerationPersonaContext } from "./prompt-assembly";
import {
  resolveEffectiveEmbeddingConfiguration,
  type EffectiveEmbeddingConfiguration,
} from "./effective-embedding-configuration";
import { generationInfoFromVisibleParameters, providerVisibleLlmParameters } from "./provider-visible-parameters";
import { buildGenerationTurnUsage } from "./usage-ledger";
import { applyRuntimeRegexScriptSnapshot, loadRuntimeRegexScripts } from "./regex-runtime";
import { roleplayQualityReasonsForSignals, validateRoleplayQualityAudit } from "./roleplay-quality-audit";
import { analyzeRoleplayResponse, type RoleplayQualitySignal } from "./roleplay-quality-signals";
import { illustratorAvatarReferencesEnabled } from "./illustrator-settings";
import { illustrationSubjectMatches } from "../generation-core/images/illustration-reference-matching";
import {
  illustrationImageRequestWireBytes,
  illustrationReferencesForRequest,
  type IllustrationReferenceData,
} from "../generation-core/images/illustration-reference-selection";
import {
  appendReferenceGuidance,
  avatarReferenceImage,
  characterImageReferenceSubject,
  fullBodySpriteReferenceImage,
  type CharacterImageReferenceSubject,
} from "./character-image-references";
export {
  illustrationImageRequestWireBytes,
  illustrationReferenceImagesForRequest,
  illustrationReferencesForRequest,
} from "../generation-core/images/illustration-reference-selection";
import {
  normalizeStartGenerationInput,
  type AgentInjectionOverride,
  type StartGenerationInput,
} from "./start-generation-input";
import {
  completeRequiredSpriteExpressionEntries,
  type AvailableSpriteCharacter,
  type SpriteExpressionCompletionOptions,
  type SpriteExpressionEntry,
} from "./sprite-expression-validation";
import {
  boolish,
  hiddenFromAi,
  isRecord,
  nowIso,
  parseArray,
  parseRecord,
  readNumber,
  readString,
  stringArray,
  type JsonRecord,
} from "./runtime-records";
import {
  commitTrackerSnapshotForTarget,
  createTrackerSnapshotReadContext,
  getTrackerSnapshotForTarget,
  persistTrackerSnapshotForTurn,
  resolveVisibleTrackerStateFallbackMessageIds,
  selectTrackerSnapshotForGeneration,
  trackerSnapshotTargetFromMessage,
  type TrackerSnapshotSavedHook,
} from "./tracker-snapshots";

export type { StartGenerationInput } from "./start-generation-input";

type GenerationPerformanceTiming = {
  name:
    | "generation.prompt_assembly"
    | "generation.first_token"
    | "generation.post_save"
    | "generation.lorebook_keeper_backfill"
    | "generation.background_maintenance";
  elapsedMs: number;
  status: "ok" | "error";
  metadata?: {
    messageCount?: number;
    promptMessageCount?: number;
    scheduledTaskCount?: number;
    runCount?: number;
  };
};

export interface GenerationEngineDeps {
  storage: StorageGateway;
  llm: LlmGateway;
  integrations: IntegrationGateway;
  visuals?: VisualAssetGateway;
  events?: EventGateway;
  onTrackerSnapshotSaved?: TrackerSnapshotSavedHook;
  onPerformanceTiming?: (timing: GenerationPerformanceTiming) => void;
}

export interface RetryAgentsInput extends JsonRecord {
  chatId: string;
  connectionId?: string | null;
  agentTypes?: string[];
  hideAutomatedSummarySourceMessages?: boolean;
  imagePromptSettings?: StartGenerationInput["imagePromptSettings"];
  options?: Record<string, unknown>;
}

interface PreparedUserInput {
  content: string;
  attachments: PromptAttachment[];
  preparedAttachments: PreparedManagedImageAttachments;
  images: string[];
  imageWarnings: ImageAttachmentDeliveryWarning[];
  mentionedCharacterNames: string[];
}

interface StoredImageAttachmentDelivery {
  messages: JsonRecord[];
  warnings: ImageAttachmentDeliveryWarning[];
}

interface CyoaChoice {
  label: string;
  text: string;
}

const DEFAULT_GENERATION_HISTORY_LIMIT = 300;
const GENERATION_MESSAGE_LOAD_MARGIN = 20;
const MIN_GENERATION_MESSAGE_LOAD_LIMIT = 40;
const MAX_GENERATION_MESSAGE_LOAD_LIMIT = DEFAULT_GENERATION_HISTORY_LIMIT + GENERATION_MESSAGE_LOAD_MARGIN;
const LOREBOOK_KEEPER_BACKFILL_TARGET_SCAN_FIELDS = ["id", "chatId", "role", "extra", "createdAt"];
const LOREBOOK_KEEPER_RUN_SCAN_FIELDS = ["chatId", "messageId", "agentType", "agentConfigId", "success"];
const MAX_LOREBOOK_KEEPER_BACKFILL_RUNS = 4;
const MAX_LOREBOOK_KEEPER_BACKFILL_CANDIDATES = 16;

const LOREBOOK_KEEPER_AGENT_TYPE = "lorebook-keeper";
const DEFAULT_LOREBOOK_KEEPER_RUN_INTERVAL = BUILT_IN_AGENT_RUN_INTERVAL_DEFAULTS[LOREBOOK_KEEPER_AGENT_TYPE] ?? 8;

const CONTINUE_ASSISTANT_RESPONSE_INSTRUCTION =
  "[Generation instruction: continue from the latest assistant message. Do not repeat or summarize the previous response; pick up naturally from where it stopped.]";
const MAX_RANDOM_LLM_SEED_EXCLUSIVE = 4_294_967_295;
const MAX_SAME_SEND_PEER_CONTEXT_CHARS = 4_000;

type SameSendPeerContribution = {
  characterName: string;
  content: string;
};

function boundedSameSendPeerContext(contributions: SameSendPeerContribution[]): string {
  if (contributions.length === 0) return "";
  const labels = contributions.map(({ characterName }) => `${characterName}: `);
  const fixedChars = labels.reduce((total, label) => total + label.length, contributions.length - 1);
  const excerptBudget = Math.max(0, Math.floor((MAX_SAME_SEND_PEER_CONTEXT_CHARS - fixedChars) / contributions.length));
  const context = contributions
    .map(({ content }, index) => {
      const label = labels[index]!;
      const excerpt =
        excerptBudget === 0
          ? ""
          : content.length <= excerptBudget
            ? content
            : `${content.slice(0, excerptBudget - 1)}…`;
      return `${label}${excerpt}`;
    })
    .join("\n");
  return context.slice(0, MAX_SAME_SEND_PEER_CONTEXT_CHARS);
}

type InternalStartGenerationOptions = {
  groupTurnChild?: boolean;
  memoryCaptureUserMessage?: unknown;
  latestUserInput?: string | null;
  sameSendPeerContext?: string;
  skipUserMessageSave?: boolean;
};

const internalStartGenerationOptions = new WeakMap<StartGenerationInput, InternalStartGenerationOptions>();

type MainGenerationPromptSnapshot = Pick<
  GenerationPromptSnapshot,
  | "messages"
  | "previewMessages"
  | "parameters"
  | "generationProfile"
  | "tools"
  | "promptPresetId"
  | "lorebookActivationTrace"
  | "contextAttribution"
  | "contextFitDecision"
>;

interface MainGenerationLoopResult {
  content: string;
  thinking: string;
  usage: unknown;
  providerMetadata: unknown;
  promptSnapshot: MainGenerationPromptSnapshot | null;
  webResearchRequest: Record<string, unknown> | null;
  webResearchSources: Array<{ title: string; url: string }>;
}

type GenerationDryRunPromptSnapshot = MainGenerationPromptSnapshot;
type SavedGenerationPromptSnapshot = Omit<GenerationPromptSnapshot, "previewMessages"> & {
  previewMessages?: never;
};

export interface GenerationDryRunInput extends StartGenerationInput {
  runId?: string | null;
}

interface GenerationDryRunResult {
  runId: string | null;
  content: string;
  roleplayQualityCorrection: RoleplayQualityCorrectionExtra | null;
  thinking: string;
  usage: unknown;
  providerMetadata: unknown;
  promptSnapshot: GenerationDryRunPromptSnapshot | null;
  promptPresetId: string | null;
  messageCount: number;
}

export type GenerationDryRunEvent =
  | GenerationEvent
  | {
      type: "dry_run_start";
      data: { runId: string | null };
    }
  | {
      type: "dry_run_result";
      data: GenerationDryRunResult;
    };

const REVIEWABLE_WRITER_AGENT_TYPES = new Set(
  BUILT_IN_AGENTS.filter(
    (agent) =>
      agent.category === "writer" &&
      agent.phase === "pre_generation" &&
      agent.id !== "knowledge-retrieval" &&
      agent.id !== "knowledge-router",
  ).map((agent) => agent.id),
);
const AGENT_INJECTION_REVIEW_CHAT_MODES = new Set(["roleplay", "visual_novel"]);

function abortGenerationError(): Error {
  return Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortGenerationError();
}

function inputUserMessage(input: StartGenerationInput): string {
  return collapseExcessBlankLines(readString(input.message) || readString(input.userMessage));
}

function normalizedAgentInjectionOverrides(input: StartGenerationInput): AgentInjectionOverride[] {
  if (!Array.isArray(input.agentInjectionOverrides)) return [];
  const retiredAgentTypes = new Set(["narrative-craft", "prose-guardian", "director", "secret-plot-driver"]);
  const overrides: AgentInjectionOverride[] = [];
  for (const entry of input.agentInjectionOverrides) {
    if (!isRecord(entry)) continue;
    const agentType = readString(entry.agentType).trim();
    const text = readString(entry.text).trim();
    if (!agentType || retiredAgentTypes.has(agentType) || !text) continue;
    const agentName = readString(entry.agentName).trim();
    overrides.push({ agentType, ...(agentName ? { agentName } : {}), text });
  }
  return overrides;
}

function shouldPauseForAgentInjectionReview(
  chat: JsonRecord,
  input: StartGenerationInput,
  injections: AgentInjectionOverride[],
): boolean {
  if (normalizedAgentInjectionOverrides(input).length > 0) return false;
  if (readString(input.regenerateMessageId).trim()) return false;
  if (!AGENT_INJECTION_REVIEW_CHAT_MODES.has(readString(chat.mode || chat.chatMode).trim())) return false;
  if (injections.length === 0) return false;
  return parseRecord(chat.metadata).reviewWriterAgentOutputs === true;
}

function reviewableAgentInjections(injections: AgentInjectionOverride[]): AgentInjectionOverride[] {
  return injections.filter((injection) => REVIEWABLE_WRITER_AGENT_TYPES.has(injection.agentType));
}

function generationEmbeddingSource(llm: LlmGateway, configuration: EffectiveEmbeddingConfiguration) {
  if (!llm.embed || !configuration.available) return null;
  const connectionId = configuration.connectionId;
  const model = configuration.model;
  const cache = new Map<string, Promise<number[][] | null>>();
  return {
    embed: (texts: string[], request?: { connectionId?: string | null; model?: string | null }) => {
      const payload = {
        texts,
        connectionId: request?.connectionId !== undefined ? request.connectionId : connectionId,
        model: request?.model !== undefined ? request.model : model,
      };
      const key = JSON.stringify(payload);
      const existing = cache.get(key);
      if (existing) return existing;
      const embedding = llm.embed!(payload);
      cache.set(key, embedding);
      return embedding;
    },
  };
}

type GenerationEmbeddingSource = NonNullable<ReturnType<typeof generationEmbeddingSource>>;

interface EarlyRecallEmbedding {
  configuration: EffectiveEmbeddingConfiguration;
  source: GenerationEmbeddingSource;
}

/**
 * Memory Recall embeds the user's message once prompt assembly reaches it, after the message is saved and the
 * history is loaded. Start that call as the turn starts instead, so the wait overlaps that work, and let the turn
 * reuse the source (its cache holds the call) when the turn ends up on the same embedding setup. Only for a plain
 * send to one character, where the recall query is exactly the prepared message; anything else embeds as before.
 */
function startEarlyRecallEmbedding(
  deps: GenerationEngineDeps,
  chat: JsonRecord,
  input: StartGenerationInput,
  internalOptions: InternalStartGenerationOptions,
  prepared: PreparedUserInput,
): Promise<EarlyRecallEmbedding | null> | null {
  const text = prepared.content;
  if (!deps.llm.embed || !text.trim() || prepared.images.length > 0) return null;
  if (readString(internalOptions.latestUserInput).trim() || internalOptions.groupTurnChild === true) return null;
  if (input.impersonate === true || input.textsFirst === true) return null;
  if (readString(input.regenerateMessageId).trim() || readString(input.continueMessageId).trim()) return null;
  if (activeCharacterIds(chat).length > 1 || !shouldRefreshMemoryRecall(chat)) return null;
  return (async () => {
    const [connection, memories] = await Promise.all([
      resolveGenerationConnection(deps.storage, chat, input),
      deps.storage.listChatMemories<unknown>(readString(chat.id), { limit: 1 }),
    ]);
    const configuration = await resolveEffectiveEmbeddingConfiguration(deps.storage, chat, connection);
    const source = generationEmbeddingSource(deps.llm, configuration);
    if (!source) return null;
    // A chat with no memories yet skips the recall embedding, so it doesn't get one early either. Recall awaits this
    // same promise and handles its failure; the catch only keeps an early failure from going unhandled.
    if (memories.length > 0) source.embed([text]).catch(() => undefined);
    return { configuration, source };
  })().catch(() => null);
}

/**
 * Memory search words (memory-search-words.ts), started as the turn starts so the helper call overlaps saving the
 * message and loading history. Same cases as the early recall embedding: a plain send to one character, where the
 * memory query is exactly the prepared message. Anything else searches with the message alone.
 */
function startTurnMemorySearchWords(
  deps: GenerationEngineDeps,
  chat: JsonRecord,
  input: StartGenerationInput,
  internalOptions: InternalStartGenerationOptions,
  prepared: PreparedUserInput,
  signal?: AbortSignal,
): PendingMemorySearchWords | null {
  const text = prepared.content;
  const chatId = readString(chat.id).trim();
  if (!chatId || !text.trim()) return null;
  if (readString(internalOptions.latestUserInput).trim() || internalOptions.groupTurnChild === true) return null;
  if (input.impersonate === true || input.textsFirst === true) return null;
  if (readString(input.regenerateMessageId).trim() || readString(input.continueMessageId).trim()) return null;
  if (activeCharacterIds(chat).length > 1 || !shouldRefreshMemoryRecall(chat)) return null;
  return startMemorySearchWords({
    storage: deps.storage,
    llm: deps.llm,
    chatId,
    text,
    hasMemories: async () => (await deps.storage.listChatMemories<unknown>(chatId, { limit: 1 })).length > 0,
    signal,
  });
}

async function turnEmbeddingSourceFor(
  llm: LlmGateway,
  configuration: EffectiveEmbeddingConfiguration,
  early: Promise<EarlyRecallEmbedding | null> | null,
): Promise<GenerationEmbeddingSource | null> {
  const started = early ? await early : null;
  if (started && JSON.stringify(started.configuration) === JSON.stringify(configuration)) return started.source;
  return generationEmbeddingSource(llm, configuration);
}

function memoryEmbeddingUnavailableWarning(
  configuration: Extract<EffectiveEmbeddingConfiguration, { available: false }>,
): GenerationMemoryEmbeddingUnavailableWarning {
  return {
    code: "memory_embedding_unavailable",
    severity: "warning",
    message:
      "Memory is matching by keywords: no usable Embedding Model is set. Characters still remember things; set one in Connections to match by meaning.",
    agentNames: [],
    connectionId: configuration.connectionId,
    connectionName: configuration.connectionName,
    reason: configuration.reason,
  };
}

// The opening turn has no earlier conversation to recall, so the local-matching notice waits for the next one.
function hasEarlierUserTurn(messages: readonly JsonRecord[]): boolean {
  return messages.filter((message) => readString(message.role) === "user").length > 1;
}

function hasPromptAgentData(agentData: Record<string, string> | null | undefined): agentData is Record<string, string> {
  return Object.values(agentData ?? {}).some((value) => readString(value).trim().length > 0);
}

function inputAttachments(input: StartGenerationInput): PromptAttachment[] {
  return Array.isArray(input.attachments)
    ? input.attachments.filter(isRecord).map((attachment) => attachment as PromptAttachment)
    : [];
}

function assertChatCanGenerate(chat: JsonRecord, input?: { forCharacterId?: unknown }) {
  assertSceneAcceptsMessages(chat);
  assertChatHasActiveCharacters(chat);
  assertRequestedCharacterIsActive(chat, input?.forCharacterId);
}

async function prepareUserInput(
  storage: StorageGateway,
  input: StartGenerationInput,
  chat: JsonRecord,
  loadRegexScripts: () => Promise<JsonRecord[]>,
): Promise<PreparedUserInput> {
  const raw = inputUserMessage(input).trim();
  const attachments = inputAttachments(input);
  const imageDelivery = await resolveImageAttachmentDelivery(storage, attachments);
  const preparedAttachments = await prepareManagedImageAttachmentBatch(storage, input.chatId, attachments);
  try {
    const managedAttachments = preparedAttachments.attachments;
    const mentionedCharacterNames = stringArray(input.mentionedCharacterNames).filter((name) => name.trim().length > 0);
    const regexed = raw
      ? applyRuntimeRegexScriptSnapshot(await loadRegexScripts(), "user_input", raw, {
          chatCharacterIds: activeCharacterIds(chat),
        })
      : "";
    const withReadableAttachments = appendReadableAttachmentsToContent(regexed, managedAttachments);
    return {
      content: collapseExcessBlankLines(withReadableAttachments),
      attachments: managedAttachments,
      preparedAttachments,
      images: imageDelivery.images,
      imageWarnings: imageDelivery.warnings,
      mentionedCharacterNames,
    };
  } catch (error) {
    if (preparedAttachments.createdGalleryIds.length > 0) {
      await deletePreparedManagedImageAttachments(storage, preparedAttachments).catch((rollbackError) => {
        console.warn(
          "[generation] Failed to roll back prepared image attachments after input preparation failure",
          rollbackError,
        );
      });
    }
    throw error;
  }
}

async function prepareDryRunUserInput(
  storage: StorageGateway,
  input: StartGenerationInput,
  loadRegexScripts: () => Promise<JsonRecord[]>,
): Promise<PreparedUserInput> {
  const raw = inputUserMessage(input).trim();
  const attachments = inputAttachments(input);
  const imageDelivery = await resolveImageAttachmentDelivery(storage, attachments);
  const mentionedCharacterNames = stringArray(input.mentionedCharacterNames).filter((name) => name.trim().length > 0);
  const regexed = raw ? applyRuntimeRegexScriptSnapshot(await loadRegexScripts(), "user_input", raw) : "";
  const withReadableAttachments = appendReadableAttachmentsToContent(regexed, attachments);
  return {
    content: collapseExcessBlankLines(withReadableAttachments),
    attachments,
    preparedAttachments: { attachments, createdGalleryIds: [] },
    images: imageDelivery.images,
    imageWarnings: imageDelivery.warnings,
    mentionedCharacterNames,
  };
}

async function deletePreparedUserInputAttachmentsSafely(
  storage: StorageGateway,
  prepared: PreparedUserInput,
  reason: string,
): Promise<void> {
  if (prepared.preparedAttachments.createdGalleryIds.length === 0) return;
  try {
    await deletePreparedManagedImageAttachments(storage, prepared.preparedAttachments);
  } catch (error) {
    console.warn(`[generation] Failed to roll back prepared image attachments after ${reason}`, error);
  }
}

function shouldSaveUserMessage(
  input: StartGenerationInput,
  prepared: PreparedUserInput,
  internalOptions: InternalStartGenerationOptions = {},
): boolean {
  if (internalOptions.skipUserMessageSave === true) return false;
  return (
    (!!prepared.content.trim() || prepared.attachments.length > 0) &&
    input.impersonate !== true &&
    !readString(input.regenerateMessageId).trim()
  );
}

async function saveUserMessage(
  storage: StorageGateway,
  chat: JsonRecord,
  input: StartGenerationInput,
  prepared: PreparedUserInput,
  internalOptions: InternalStartGenerationOptions = {},
): Promise<unknown | null> {
  if (!shouldSaveUserMessage(input, prepared, internalOptions)) return null;
  const extra: Record<string, unknown> = {};
  if (prepared.attachments.length) extra.attachments = prepared.attachments;
  if (prepared.mentionedCharacterNames.length) extra.mentionedCharacterNames = prepared.mentionedCharacterNames;
  const personaSnapshot = await loadPersonaSnapshotForChat(storage, chat);
  if (personaSnapshot) extra.personaSnapshot = personaSnapshot;
  const generationReplay = buildGenerationReplay({
    userMessage: inputUserMessage(input) || null,
    impersonate: false,
    generationGuide: input.generationGuide,
    generationGuideSource: input.generationGuideSource,
    impersonatePresetId: readString(input.impersonatePresetId) || null,
    impersonateConnectionId: readString(input.impersonateConnectionId) || null,
    impersonateBlockAgents: input.impersonateBlockAgents === true,
    impersonatePromptTemplate: input.impersonatePromptTemplate,
  });
  if (generationReplay) extra.generationReplay = generationReplay;
  return storage.createChatMessage(input.chatId, {
    role: "user",
    content: prepared.content,
    extra,
  });
}

function savedUserMessageForTimeline(saved: unknown, chatId: string): JsonRecord | null {
  if (!isRecord(saved)) return null;
  if (!readString(saved.id).trim()) return null;
  if (readString(saved.chatId).trim() !== chatId) return null;
  if (readString(saved.role).trim() !== "user") return null;
  if (!readString(saved.content).trim()) return null;
  return saved;
}

/**
 * A Roleplay message that jumps ahead in time ("*Three days later*") gets an offer to let time pass.
 * The offer is only a note on the chat; it never holds up or changes this reply. If recording it
 * fails, the event carries the error so the app can say so instead of the reply failing.
 */
async function offerWorldTickForSavedUserMessage(
  storage: StorageGateway,
  chat: JsonRecord,
  savedUserMessage: unknown,
  messagesBeforeSave: JsonRecord[] | null,
): Promise<GenerationEvent | null> {
  if (readString(chat.mode).trim() !== "roleplay" || !isRecord(savedUserMessage)) return null;
  const chatId = readString(chat.id).trim();
  const content = readString(savedUserMessage.content);
  if (!chatId || !content.trim()) return null;
  try {
    const outcome = await offerWorldTickForUserMessage(storage, {
      chatId,
      content,
      previousMessageId: readString(messagesBeforeSave?.at(-1)?.id).trim() || null,
    });
    if (!outcome?.offered) return null;
    return { type: "world_tick_offer", data: { chatId, offerId: outcome.offer.id } };
  } catch (error) {
    return {
      type: "world_tick_offer",
      data: { chatId, offerId: null, error: error instanceof Error ? error.message : String(error) },
    };
  }
}

function discordWebhookUrl(chat: JsonRecord): string {
  return readString(parseRecord(chat.metadata).discordWebhookUrl).trim();
}

function limitedDiscordName(value: string | null | undefined, fallback: string): string {
  const trimmed = readString(value).trim() || fallback;
  return [...trimmed].slice(0, 80).join("");
}

async function characterNameById(
  storage: StorageGateway,
  characters: GenerationCharacterContext[],
  characterId: string,
): Promise<string | null> {
  const known = characters.find((character) => character.id === characterId);
  if (known?.name) return known.name;
  const row = await storage.get<JsonRecord>("characters", characterId).catch(() => null);
  if (!isRecord(row)) return null;
  return readString(parseRecord(row.data).name).trim() || readString(row.name).trim() || null;
}

async function assistantDiscordName(args: {
  storage: StorageGateway;
  chat: JsonRecord;
  saved: unknown;
  characters: GenerationCharacterContext[];
}): Promise<string> {
  const characterId = isRecord(args.saved) ? readString(args.saved.characterId).trim() : "";
  if (characterId) {
    return limitedDiscordName(await characterNameById(args.storage, args.characters, characterId), "Character");
  }
  return limitedDiscordName(args.characters.length === 1 ? args.characters[0]?.name : null, "Assistant");
}

function mirrorDiscordMessage(args: {
  integrations: IntegrationGateway;
  chat: JsonRecord;
  content: string;
  username: string;
  avatarUrl?: string | null;
}): void {
  const webhookUrl = discordWebhookUrl(args.chat);
  const content = args.content.trim();
  if (!webhookUrl || !content) return;
  if (!args.integrations.discord) {
    console.warn("[generation] Discord mirror skipped: integration gateway unavailable");
    return;
  }
  const payload: {
    webhookUrl: string;
    content: string;
    username: string;
    avatarUrl?: string;
  } = {
    webhookUrl,
    content,
    username: limitedDiscordName(args.username, "De-Koi"),
  };
  if (args.avatarUrl) payload.avatarUrl = args.avatarUrl;
  void args.integrations.discord.mirrorMessage(payload).catch((error) => {
    console.warn("[generation] Discord mirror failed", error);
  });
}

function mirrorSavedUserMessageToDiscord(args: {
  deps: GenerationEngineDeps;
  chat: JsonRecord;
  characters?: GenerationCharacterContext[];
  input: StartGenerationInput;
  prepared: PreparedUserInput;
  personaName: string | null | undefined;
}): void {
  if (!shouldSaveUserMessage(args.input, args.prepared)) return;
  mirrorDiscordMessage({
    integrations: args.deps.integrations,
    chat: args.chat,
    content: args.prepared.content || inputUserMessage(args.input),
    username: limitedDiscordName(args.personaName, "User"),
  });
}

function savedUserPersonaName(saved: unknown): string | null {
  if (!isRecord(saved)) return null;
  return readString(parseRecord(parseRecord(saved.extra).personaSnapshot).name).trim() || null;
}

function illustrationSize(value: unknown): { width: number; height: number } {
  const text = readString(value).trim();
  const match = text.match(/^(\d{2,5})\s*x\s*(\d{2,5})$/i);
  const width = match ? readNumber(match[1], 1024) : 1024;
  const height = match ? readNumber(match[2], 768) : 768;
  return {
    width: Math.max(256, Math.min(2048, Math.trunc(width))),
    height: Math.max(256, Math.min(2048, Math.trunc(height))),
  };
}

type IllustrationPromptData = {
  agentId: string;
  prompt: string;
  reason: string;
  negativePrompt: string;
  characterNames: string[];
};

type IllustrationImageSettings = {
  connectionId: string;
  positivePrompt: string;
  negativePrompt: string;
  useAvatarReferences: boolean;
};

export const ILLUSTRATOR_TEXT_NEGATIVE_PROMPT =
  "dialogue boxes, speech bubbles, word balloons, captions, narration boxes, text boxes, manga sound effect text, SFX lettering, readable text, letters, subtitles, watermark, logo, signature";

function promptContainsTag(prompt: string, tag: string): boolean {
  const normalizedPrompt = prompt.toLowerCase();
  const normalizedTag = tag.toLowerCase();
  if (!normalizedTag) return true;
  if (normalizedPrompt.includes(normalizedTag)) return true;
  const compactTag = normalizedTag.replace(/\s+/g, " ");
  const compactPrompt = normalizedPrompt.replace(/[{}()[\]"']/g, " ").replace(/\s+/g, " ");
  return compactPrompt.includes(compactTag);
}

function appendMissingPositiveTags(prompt: string, positive: string): string {
  const basePrompt = prompt.trim();
  const tags = positive
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
  if (!basePrompt || tags.length === 0) return basePrompt;

  const missing = tags.filter((tag) => !promptContainsTag(basePrompt, tag));
  return missing.length > 0 ? `${basePrompt}, ${missing.join(", ")}` : basePrompt;
}

function combinedPromptParts(parts: string[]): string {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of parts) {
    const text = part.trim();
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(text);
  }
  return result.join(", ");
}

export function buildIllustrationNegativePrompt(args: {
  itemNegativePrompt?: unknown;
  agentNegativePrompt?: unknown;
  chatIllustrationNegativePrompt?: unknown;
  chatSelfieNegativePrompt?: unknown;
}): string {
  return combinedPromptParts([
    readString(args.itemNegativePrompt).trim(),
    readString(args.agentNegativePrompt).trim(),
    readString(args.chatIllustrationNegativePrompt).trim(),
    readString(args.chatSelfieNegativePrompt).trim(),
    ILLUSTRATOR_TEXT_NEGATIVE_PROMPT,
  ]);
}

function matchesIllustrationSubject(subject: CharacterImageReferenceSubject, item: IllustrationPromptData): boolean {
  return illustrationSubjectMatches(subject, {
    requestedNames: item.characterNames,
    prompt: item.prompt,
  });
}

async function defaultAgentImageConnectionId(storage: StorageGateway): Promise<string> {
  const connections = await storage.list<JsonRecord>("connections").catch(() => []);
  const connection = connections.find(
    (item) => readString(item.provider).trim() === "image_generation" && boolish(item.defaultForAgents, false),
  );
  return readString(connection?.id).trim();
}

async function illustratorAgentSettings(storage: StorageGateway, agentId: string): Promise<JsonRecord> {
  const direct = agentId ? await storage.get<JsonRecord>("agents", agentId).catch(() => null) : null;
  if (isRecord(direct)) return parseRecord(direct.settings);
  const agents = await storage.list<JsonRecord>("agents").catch(() => []);
  const agent = agents.find(
    (item) => readString(item.id).trim() === agentId || readString(item.type).trim() === "illustrator",
  );
  return isRecord(agent) ? parseRecord(agent.settings) : {};
}

export async function resolveIllustrationImageConnectionId(args: {
  storage: StorageGateway;
  chat: JsonRecord;
  agentId: string;
}): Promise<string> {
  const meta = parseRecord(args.chat.metadata);
  const settings = await illustratorAgentSettings(args.storage, args.agentId);
  return (
    readString(settings.imageConnectionId).trim() ||
    readString(meta.illustrationImageConnectionId).trim() ||
    (await defaultAgentImageConnectionId(args.storage))
  );
}

async function illustrationImageSettings(args: {
  storage: StorageGateway;
  chat: JsonRecord;
  item: IllustrationPromptData;
}): Promise<IllustrationImageSettings> {
  const meta = parseRecord(args.chat.metadata);
  const settings = await illustratorAgentSettings(args.storage, args.item.agentId);
  const connectionId = await resolveIllustrationImageConnectionId({
    storage: args.storage,
    chat: args.chat,
    agentId: args.item.agentId,
  });
  return {
    connectionId,
    positivePrompt:
      readString(settings.imagePositivePrompt).trim() || readString(meta.illustrationPositivePrompt).trim(),
    negativePrompt: buildIllustrationNegativePrompt({
      itemNegativePrompt: args.item.negativePrompt,
      agentNegativePrompt: settings.imageNegativePrompt,
      chatIllustrationNegativePrompt: meta.illustrationNegativePrompt,
      chatSelfieNegativePrompt: meta.selfieNegativePrompt,
    }),
    useAvatarReferences: illustratorAvatarReferencesEnabled(settings, meta),
  };
}

async function loadIllustrationReferenceSubjects(
  storage: StorageGateway,
  chat: JsonRecord,
): Promise<CharacterImageReferenceSubject[]> {
  const characterRows = await Promise.all(
    activeCharacterIds(chat).map((id) => storage.get<JsonRecord>("characters", id).catch(() => null)),
  );
  const subjects = characterRows.filter(isRecord).map((row) => characterImageReferenceSubject(row, "character"));
  const personaId = readString(chat.personaId).trim();
  const persona = personaId ? await storage.get<JsonRecord>("personas", personaId).catch(() => null) : null;
  if (isRecord(persona)) {
    subjects.push({
      ...characterImageReferenceSubject(persona, "persona"),
      id: personaId || readString(persona.id).trim(),
    });
  }
  return subjects.filter((subject) => subject.id && subject.name);
}

async function illustrationReferenceData(args: {
  storage: StorageGateway;
  visuals?: VisualAssetGateway;
  chat: JsonRecord;
  item: IllustrationPromptData;
  useAvatarReferences: boolean;
}): Promise<IllustrationReferenceData> {
  const subjects = await loadIllustrationReferenceSubjects(args.storage, args.chat);
  const referenceCandidates: Array<{ image: string; subjectName: string }> = [];
  const referenceSubjects = subjects.filter((subject) => matchesIllustrationSubject(subject, args.item));
  for (const subject of referenceSubjects) {
    if (!args.useAvatarReferences) continue;
    const reference =
      (await fullBodySpriteReferenceImage(args.visuals, subject)) ||
      (await avatarReferenceImage(args.visuals, subject));
    if (reference) referenceCandidates.push({ image: reference, subjectName: subject.name });
  }
  return illustrationReferencesForRequest(referenceCandidates);
}

function illustrationPromptText(data: JsonRecord): string {
  return readString(
    data.prompt ??
      data.imagePrompt ??
      data.image_prompt ??
      data.positivePrompt ??
      data.positive_prompt ??
      data.promptText ??
      data.prompt_text,
  ).trim();
}

function illustrationShouldGenerate(data: JsonRecord): boolean {
  const flag =
    data.shouldGenerate ??
    data.should_generate ??
    data.generateImage ??
    data.generate_image ??
    data.createImage ??
    data.create_image ??
    data.generate;
  if (flag === undefined || flag === null) return false;
  if (typeof flag === "string" && flag.trim() === "") return false;
  return boolish(flag, false);
}

export function illustratorPromptData(result: AgentResult): IllustrationPromptData | null {
  if (result.agentType !== "illustrator" && result.type !== "image_prompt") return null;
  if (!result.success) return null;
  const data = parseRecord(result.data);
  const prompt = illustrationPromptText(data);
  if (!prompt || !illustrationShouldGenerate(data)) return null;
  return {
    agentId: result.agentId,
    prompt,
    reason: readString(data.reason ?? data.rationale ?? data.why).trim(),
    negativePrompt: readString(data.negativePrompt ?? data.negative_prompt ?? data.negative).trim(),
    characterNames: stringArray(
      data.characters ??
        data.characterNames ??
        data.character_names ??
        data.visibleCharacters ??
        data.visible_characters,
    ),
  };
}

function isIllustratorResult(result: AgentResult): boolean {
  return result.agentType === "illustrator" || result.type === "image_prompt";
}

function manualIllustratorFallbackPrompt(target: JsonRecord | null, guidance: string): string {
  const content = readString(target?.content).replace(/\s+/g, " ").trim();
  if (!content) return "";
  return [
    "Illustrate the selected roleplay message as a visual scene.",
    `Selected message: ${content}`,
    ...(guidance ? [`User art direction: ${guidance}`] : []),
  ].join("\n\n");
}

function manualIllustratorFallbackResult(args: {
  target: JsonRecord | null;
  illustratorManualRequest: boolean;
  illustratorGuidance: string;
  agentTypes: ReadonlySet<string>;
  results: readonly AgentResult[];
}): AgentResult | null {
  if (!args.target || !args.illustratorManualRequest || !args.agentTypes.has("illustrator")) return null;
  if (args.results.some((result) => illustratorPromptData(result) !== null)) return null;
  const illustratorResults = args.results.filter(isIllustratorResult);
  if (illustratorResults.length === 0 || illustratorResults.some((result) => !result.success)) return null;
  const prompt = manualIllustratorFallbackPrompt(args.target, args.illustratorGuidance);
  if (!prompt) return null;
  const source = illustratorResults[0];
  return {
    agentId: source?.agentId || "illustrator",
    agentType: "illustrator",
    type: "image_prompt",
    data: {
      shouldGenerate: true,
      reason: "Manual paintbrush fallback from the selected message.",
      prompt,
    },
    tokensUsed: 0,
    durationMs: 0,
    success: true,
    error: null,
  };
}

export function shouldReturnManualIllustratorRetryWithoutCommit(args: {
  hasTarget: boolean;
  illustratorManualRequest: boolean;
  agentTypes: ReadonlySet<string>;
  results: readonly AgentResult[];
}): boolean {
  if (!args.hasTarget || !args.illustratorManualRequest || !args.agentTypes.has("illustrator")) return false;
  if (args.results.some((result) => illustratorPromptData(result) !== null)) return false;
  return args.results.every((result) => result.agentType === "illustrator");
}

export async function generateIllustrationAttachments(args: {
  deps: GenerationEngineDeps;
  chat: JsonRecord;
  results: AgentResult[];
  reportUnavailable: boolean;
  signal?: AbortSignal;
}): Promise<{ attachments: JsonRecord[]; events: GenerationEvent[] }> {
  const attachments: JsonRecord[] = [];
  const events: GenerationEvent[] = [];
  const meta = parseRecord(args.chat.metadata);
  const prompts = args.results.map(illustratorPromptData).filter((value): value is IllustrationPromptData => !!value);
  if (prompts.length === 0) return { attachments, events };

  if (!args.deps.integrations?.image) {
    if (args.reportUnavailable) {
      events.push({ type: "illustration_error", data: { error: "Image generation is not available." } });
    }
    return { attachments, events };
  }

  const size = illustrationSize(meta.illustrationResolution ?? meta.selfieResolution);
  for (let index = 0; index < prompts.length; index += 1) {
    throwIfAborted(args.signal);
    const item = prompts[index]!;
    try {
      const settings = await illustrationImageSettings({ storage: args.deps.storage, chat: args.chat, item });
      if (!settings.connectionId) {
        if (args.reportUnavailable) {
          events.push({
            type: "illustration_error",
            data: { error: "No image generation connection configured for the Illustrator agent." },
          });
        }
        continue;
      }
      const referenceData = await illustrationReferenceData({
        storage: args.deps.storage,
        visuals: args.deps.visuals,
        chat: args.chat,
        item,
        useAvatarReferences: settings.useAvatarReferences,
      });
      const prompt = appendReferenceGuidance(
        appendMissingPositiveTags(item.prompt, settings.positivePrompt),
        referenceData.referenceSubjectNames,
      );
      const imageRequest = {
        connectionId: settings.connectionId,
        kind: "illustration",
        reviewId: `illustration:${readString(args.chat.id)}:${index}`,
        reviewTitle: "Scene illustration",
        prompt,
        negativePrompt: settings.negativePrompt || undefined,
        width: size.width,
        height: size.height,
        ...(referenceData.referenceImages.length > 0 ? { referenceImages: referenceData.referenceImages } : {}),
      };
      if (illustrationImageRequestWireBytes(imageRequest) > 16 * 1024 * 1024) {
        throw new Error("Illustration reference payload is too large for the remote runtime request.");
      }
      const image = await args.deps.integrations.image.generate(imageRequest);
      throwIfAborted(args.signal);
      const normalizedImage = normalizeGeneratedImageResult(image);
      const imageUrl = normalizedImage.dataUrl;
      if (!imageUrl) throw new Error("Image provider returned no image data.");

      const filename = `illustration_${Date.now()}_${index + 1}.${normalizedImage.ext}`;
      const gallery = await args.deps.storage.create<JsonRecord>("gallery", {
        chatId: readString(args.chat.id),
        filePath: filename,
        filename,
        url: imageUrl,
        prompt,
        provider: image.provider ?? "image_generation",
        model: image.model ?? null,
        width: size.width,
        height: size.height,
        kind: "illustration",
        characters:
          referenceData.referenceSubjectNames.length > 0 ? referenceData.referenceSubjectNames : item.characterNames,
        referenceImageCount: referenceData.referenceImages.length,
      });
      const storedImageUrl = readString(gallery.url).trim() || imageUrl;
      // The gallery may store the file under a cleaned-up, de-duplicated name; the chat finds the picture by it.
      const storedFilename = readString(gallery.filename).trim() || filename;
      const attachment = {
        type: "image",
        url: storedImageUrl,
        filename: storedFilename,
        prompt,
        galleryId: readString(gallery.id) || null,
      };
      attachments.push(attachment);
      events.push({
        type: "illustration",
        data: {
          imageUrl: storedImageUrl,
          prompt,
          reason: item.reason,
          galleryId: readString(gallery.id) || null,
        },
      });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;
      events.push({
        type: "illustration_error",
        data: { error: error instanceof Error ? error.message : "Illustration generation failed." },
      });
    }
  }

  return { attachments, events };
}

interface TrackerAvatarImageSettings {
  connectionId: string;
  positivePrompt: string;
  negativePrompt: string;
}

function isCharacterTrackerResult(result: AgentResult): boolean {
  return result.agentType === "character-tracker" || result.type === "character_tracker_update";
}

async function agentSettingsByType(storage: StorageGateway, agentId: string, agentType: string): Promise<JsonRecord> {
  const direct = agentId ? await storage.get<JsonRecord>("agents", agentId).catch(() => null) : null;
  if (isRecord(direct)) return parseRecord(direct.settings);
  const fallback = await storage.get<JsonRecord>("agents", agentType).catch(() => null);
  if (isRecord(fallback)) return parseRecord(fallback.settings);
  const agents = await storage.list<JsonRecord>("agents").catch(() => []);
  const agent = agents.find(
    (item) => readString(item.id).trim() === agentType || readString(item.type).trim() === agentType,
  );
  return isRecord(agent) ? parseRecord(agent.settings) : {};
}

async function trackerAvatarImageSettings(args: {
  storage: StorageGateway;
  chat: JsonRecord;
  result: AgentResult;
}): Promise<TrackerAvatarImageSettings | null> {
  const settings = await agentSettingsByType(args.storage, args.result.agentId, "character-tracker");
  if (!boolish(settings.autoGenerateAvatars, false)) return null;
  const meta = parseRecord(args.chat.metadata);
  const connectionId =
    readString(settings.imageConnectionId).trim() ||
    readString(meta.characterTrackerImageConnectionId).trim() ||
    readString(meta.imageGenConnectionId).trim() ||
    (await defaultAgentImageConnectionId(args.storage));
  return {
    connectionId,
    positivePrompt: readString(settings.imagePositivePrompt).trim(),
    negativePrompt: combinedPromptParts([
      readString(settings.imageNegativePrompt).trim(),
      readString(meta.selfieNegativePrompt).trim(),
    ]),
  };
}

function trackerAvatarLookupKey(kind: "id" | "name", value: unknown): string {
  const text = readString(value).trim().toLowerCase();
  return text ? `${kind}:${text}` : "";
}

function addTrackerAvatarLookupEntry(lookup: Map<string, string>, character: JsonRecord, avatarPath: string): void {
  const avatar = avatarPath.trim();
  if (!avatar) return;
  const idKey = trackerAvatarLookupKey("id", character.characterId ?? character.id);
  const nameKey = trackerAvatarLookupKey("name", character.name);
  if (idKey) lookup.set(idKey, avatar);
  if (nameKey) lookup.set(nameKey, avatar);
}

function trackerAvatarLookup(snapshot?: TrackerState | null): Map<string, string> {
  const lookup = new Map<string, string>();
  for (const character of snapshot?.presentCharacters ?? []) {
    const record = character as unknown as JsonRecord;
    const avatarPath = readString(record.avatarPath).trim();
    addTrackerAvatarLookupEntry(lookup, record, avatarPath);
  }
  return lookup;
}

function existingTrackerAvatarPath(lookup: Map<string, string>, character: JsonRecord): string {
  const idKey = trackerAvatarLookupKey("id", character.characterId ?? character.id);
  if (idKey && lookup.has(idKey)) return lookup.get(idKey) ?? "";
  const nameKey = trackerAvatarLookupKey("name", character.name);
  return nameKey ? (lookup.get(nameKey) ?? "") : "";
}

function trackerAvatarPrompt(character: JsonRecord, positivePrompt: string): string {
  const name = readString(character.name).trim();
  const appearance = readString(character.appearance).trim();
  const outfit = readString(character.outfit).trim();
  const mood = readString(character.mood ?? character.expression).trim();
  return [
    `Portrait avatar of ${name}.`,
    `Appearance: ${appearance}.`,
    outfit ? `Outfit: ${outfit}.` : "",
    mood ? `Expression or mood: ${mood}.` : "",
    "Centered bust portrait, expressive face, clean background, high detail, polished character art.",
    positivePrompt,
  ]
    .filter((part) => part.trim().length > 0)
    .join(" ");
}

function shouldGenerateTrackerAvatar(character: JsonRecord): boolean {
  if (readString(character.avatarPath).trim()) return false;
  if (!readString(character.name).trim()) return false;
  if (!readString(character.appearance).trim()) return false;
  const characterId = readString(character.characterId ?? character.id).trim();
  return !characterId.startsWith("manual-");
}

async function generatedTrackerAvatarPath(args: {
  deps: GenerationEngineDeps;
  chatId: string;
  character: JsonRecord;
  settings: TrackerAvatarImageSettings;
  index: number;
  signal?: AbortSignal;
}): Promise<string> {
  if (!args.deps.visuals?.uploadNpcAvatar) return "";
  const name = readString(args.character.name).trim();
  const prompt = trackerAvatarPrompt(args.character, args.settings.positivePrompt);
  const image = await args.deps.integrations.image.generate({
    connectionId: args.settings.connectionId,
    kind: "avatar",
    reviewId: `tracker-avatar:${args.chatId}:${args.index}:${name}`,
    reviewTitle: `NPC avatar: ${name}`,
    prompt,
    negativePrompt: args.settings.negativePrompt || undefined,
    width: 768,
    height: 1024,
  });
  throwIfAborted(args.signal);
  const imageUrl = normalizeGeneratedImageResult(image).dataUrl;
  if (!imageUrl) throw new Error("Image provider returned no avatar image data.");
  const upload = await args.deps.visuals.uploadNpcAvatar(args.chatId, name, imageUrl);
  return readString(upload.avatarPath).trim();
}

async function generateTrackerAvatarsForResults(args: {
  deps: GenerationEngineDeps;
  chat: JsonRecord;
  results: AgentResult[];
  baseline?: TrackerState | null;
  signal?: AbortSignal;
}): Promise<AgentResult[]> {
  if (!args.deps.integrations?.image || !args.deps.visuals?.uploadNpcAvatar) return args.results;
  if (!args.results.some(isCharacterTrackerResult)) return args.results;
  const chatId = readString(args.chat.id).trim();
  if (!chatId) return args.results;
  const lookup = trackerAvatarLookup(args.baseline);
  const settingsCache = new Map<string, TrackerAvatarImageSettings | null>();
  let changedAny = false;

  const nextResults: AgentResult[] = [];
  for (const result of args.results) {
    if (!result.success || !isCharacterTrackerResult(result)) {
      nextResults.push(result);
      continue;
    }
    const data = parseRecord(result.data);
    if (!Array.isArray(data.presentCharacters)) {
      nextResults.push(result);
      continue;
    }

    const settingsKey = readString(result.agentId).trim() || result.agentType;
    if (!settingsCache.has(settingsKey)) {
      settingsCache.set(
        settingsKey,
        await trackerAvatarImageSettings({ storage: args.deps.storage, chat: args.chat, result }),
      );
    }
    const settings = settingsCache.get(settingsKey) ?? null;
    if (!settings?.connectionId) {
      nextResults.push(result);
      continue;
    }

    let changedResult = false;
    const presentCharacters = data.presentCharacters.map((value) => {
      const character = parseRecord(value);
      const preservedAvatar = existingTrackerAvatarPath(lookup, character);
      if (preservedAvatar && !readString(character.avatarPath).trim()) {
        changedResult = true;
        return { ...character, avatarPath: preservedAvatar };
      }
      if (readString(character.avatarPath).trim()) {
        addTrackerAvatarLookupEntry(lookup, character, readString(character.avatarPath).trim());
      }
      return value;
    });

    for (let index = 0; index < presentCharacters.length; index += 1) {
      throwIfAborted(args.signal);
      const character = parseRecord(presentCharacters[index]);
      if (!shouldGenerateTrackerAvatar(character)) continue;
      const existingAvatar = existingTrackerAvatarPath(lookup, character);
      if (existingAvatar) {
        presentCharacters[index] = { ...character, avatarPath: existingAvatar };
        changedResult = true;
        continue;
      }
      try {
        const avatarPath = await generatedTrackerAvatarPath({
          deps: args.deps,
          chatId,
          character,
          settings,
          index,
          signal: args.signal,
        });
        if (!avatarPath) continue;
        const nextCharacter = { ...character, avatarPath };
        presentCharacters[index] = nextCharacter;
        addTrackerAvatarLookupEntry(lookup, nextCharacter, avatarPath);
        changedResult = true;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") throw error;
        console.warn("[generation] tracker avatar generation failed", error);
      }
    }

    if (changedResult) {
      changedAny = true;
      nextResults.push({ ...result, data: { ...data, presentCharacters } });
    } else {
      nextResults.push(result);
    }
  }

  return changedAny ? nextResults : args.results;
}

async function mirrorSavedAssistantMessageToDiscord(args: {
  deps: GenerationEngineDeps;
  chat: JsonRecord;
  characters: GenerationCharacterContext[];
  input: StartGenerationInput;
  saved: unknown;
  content: string;
}): Promise<void> {
  if (args.input.impersonate === true || readString(args.input.regenerateMessageId).trim()) return;
  const username = await assistantDiscordName({
    storage: args.deps.storage,
    chat: args.chat,
    saved: args.saved,
    characters: args.characters,
  });
  mirrorDiscordMessage({
    integrations: args.deps.integrations,
    chat: args.chat,
    content: args.content,
    username,
  });
}

async function inputWithStoredGenerationReplay(
  storage: StorageGateway,
  chat: JsonRecord,
  chatId: string,
  input: StartGenerationInput,
): Promise<StartGenerationInput> {
  const regenerateMessageId = readString(input.regenerateMessageId).trim();
  if (!regenerateMessageId) return input;

  const target = await storage.get("messages", regenerateMessageId).catch(() => null);
  if (!isRecord(target) || readString(target.chatId).trim() !== chatId) return input;

  const targetExtra = parseRecord(target.extra);
  const nextInput = { ...input };
  let applied = applyCachedContextInjectionsToRegenerateInput(nextInput, targetExtra.contextInjections);

  const replay = normalizeGenerationReplay(targetExtra.generationReplay);
  if (replay) {
    const currentFingerprint = fingerprintChatSummary(chatSummaryForGeneration(chat));
    if (chatSummaryFingerprintMatches(targetExtra, currentFingerprint)) {
      applied = applyGenerationReplayToRegenerateInput(nextInput, replay) || applied;
    }
  }

  return applied ? nextInput : input;
}

function requestMessages(input: StartGenerationInput): LlmMessage[] | null {
  if (!Array.isArray(input.messages) || input.messages.length === 0) return null;
  return input.messages
    .map((message): LlmMessage => ({
      role: message.role === "system" || message.role === "assistant" ? message.role : "user",
      content: readString(message.content).trim(),
    }))
    .filter((message) => message.content.length > 0);
}

function resolveGenerationPromptTimeZone(chat: JsonRecord, input: StartGenerationInput): string | undefined {
  const persisted = normalizeUserTimeZone(parseRecord(chat.metadata).promptTimeZone);
  if (persisted) return persisted;
  const fromInput = normalizeUserTimeZone(input.userTimeZone);
  if (fromInput) return fromInput;
  try {
    return normalizeUserTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return undefined;
  }
}

function isConversationGenerationChat(chat: JsonRecord): boolean {
  return readString(chat.mode || chat.chatMode, "conversation") === "conversation";
}

function cancelConversationSummaryBackgroundForForeground(storage: StorageGateway, chat: JsonRecord): void {
  if (!isConversationGenerationChat(chat)) return;
  cancelConversationSummaryBackfill(storage, readString(chat.id).trim());
}

function conversationSummaryBackfillInput(chat: JsonRecord, input: StartGenerationInput, connection: JsonRecord) {
  return {
    chatId: readString(chat.id).trim() || readString(input.chatId).trim(),
    connectionId: readString(connection.id).trim() || readString(input.connectionId).trim() || null,
    timeZone: resolveGenerationPromptTimeZone(chat, input) ?? null,
  };
}

// Awaited before the reply is saved, so a tab closed the moment the reply lands still gets its
// summary pass: it summarizes past days only, never the reply being saved. Resolves false when it
// could not be stored; it then runs in this tab after done.
async function queueConversationSummaryForReply(
  deps: GenerationEngineDeps,
  chat: JsonRecord,
  input: StartGenerationInput,
  connection: JsonRecord,
): Promise<boolean> {
  if (!isConversationGenerationChat(chat)) return true;
  return queueConversationSummaryBackfill(
    { storage: deps.storage, llm: deps.llm },
    conversationSummaryBackfillInput(chat, input, connection),
  );
}

function scheduleConversationSummaryBackgroundAfterSavedAssistant(
  deps: GenerationEngineDeps,
  chat: JsonRecord,
  input: StartGenerationInput,
  connection: JsonRecord,
): void {
  if (!isConversationGenerationChat(chat)) return;
  scheduleConversationSummaryBackfill(
    { storage: deps.storage, llm: deps.llm },
    conversationSummaryBackfillInput(chat, input, connection),
  );
}

function generationMessageLoadOptions(chat: JsonRecord, input: StartGenerationInput): ChatMessageListOptions {
  const chatLimit = readNumber(parseRecord(chat.metadata).contextMessageLimit, 0);
  const requestedLimit = readNumber(input.historyLimit, DEFAULT_GENERATION_HISTORY_LIMIT);
  const historyLimit = Math.max(
    1,
    Math.min(DEFAULT_GENERATION_HISTORY_LIMIT, chatLimit || requestedLimit || DEFAULT_GENERATION_HISTORY_LIMIT),
  );
  return {
    limit: Math.max(
      MIN_GENERATION_MESSAGE_LOAD_LIMIT,
      Math.min(MAX_GENERATION_MESSAGE_LOAD_LIMIT, historyLimit + GENERATION_MESSAGE_LOAD_MARGIN),
    ),
  };
}

function messageCursor(message: JsonRecord): string | null {
  const createdAt = readString(message.createdAt).trim();
  const id = readString(message.id).trim();
  return createdAt && id ? `${createdAt}|${id}` : null;
}

function targetBelongsToChat(target: JsonRecord | null, chatId: string): target is JsonRecord {
  return !!target && readString(target.chatId).trim() === chatId;
}

export async function loadMessagesForGenerationTarget(args: {
  storage: StorageGateway;
  chatId: string;
  chat: JsonRecord;
  characters?: GenerationCharacterContext[];
  input: StartGenerationInput;
  targetMessageId?: string | null;
}): Promise<JsonRecord[]> {
  const options = generationMessageLoadOptions(args.chat, args.input);
  const targetId = readString(args.targetMessageId ?? generationTargetMessageId(args.input)).trim();
  if (!targetId) return loadChatMessages(args.storage, args.chatId, options);

  const target = await loadChatMessage(args.storage, targetId).catch(() => null);
  if (!targetBelongsToChat(target, args.chatId)) return loadChatMessages(args.storage, args.chatId, options);

  const before = messageCursor(target);
  if (!before) return loadChatMessages(args.storage, args.chatId, options);

  const previousMessages = await loadChatMessages(args.storage, args.chatId, { ...options, before });
  return [...previousMessages, target];
}

function storedMessageImageDataUrls(message: JsonRecord): string[] {
  return Array.isArray(message.images)
    ? message.images.filter((image): image is string => typeof image === "string" && image.trim().length > 0)
    : [];
}

function hasStoredPromptImages(messages: JsonRecord[]): boolean {
  return messages.some((message) => storedMessageImageDataUrls(message).length > 0);
}

async function resolveStoredImageAttachmentsForPrompt(
  storage: StorageGateway,
  messages: JsonRecord[],
  skipMessageIds: Set<string> = new Set(),
): Promise<StoredImageAttachmentDelivery> {
  const warnings: ImageAttachmentDeliveryWarning[] = [];
  let changed = false;
  const resolvedMessages: JsonRecord[] = [];
  const eligibleAttachments: PromptAttachment[][] = [];
  const deliveryIndexByMessage = new Map<number, number>();

  for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
    const message = messages[messageIndex]!;
    const messageId = readString(message.id).trim();
    const role = readString(message.role).trim();
    const attachments = promptAttachmentsFromExtra(message.extra);
    if (role !== "user" || (messageId && skipMessageIds.has(messageId)) || !attachments?.some(isImageAttachment)) {
      continue;
    }
    deliveryIndexByMessage.set(messageIndex, eligibleAttachments.length);
    eligibleAttachments.push(attachments);
  }
  const deliveries = await resolveImageAttachmentDeliveries(storage, eligibleAttachments);

  for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
    const message = messages[messageIndex]!;
    const messageId = readString(message.id).trim();
    const role = readString(message.role).trim();
    const attachments = promptAttachmentsFromExtra(message.extra);
    if (role !== "user" || (messageId && skipMessageIds.has(messageId)) || !attachments?.some(isImageAttachment)) {
      resolvedMessages.push(message);
      continue;
    }

    const delivery = deliveries[deliveryIndexByMessage.get(messageIndex) ?? -1] ?? { images: [], warnings: [] };
    warnings.push(...delivery.warnings);
    if (delivery.images.length === 0) {
      resolvedMessages.push(message);
      continue;
    }

    changed = true;
    resolvedMessages.push({
      ...message,
      images: [...storedMessageImageDataUrls(message), ...delivery.images],
    });
  }

  return { messages: changed ? resolvedMessages : messages, warnings };
}

function imageAttachmentConnectionWarnings(connection: JsonRecord): ImageAttachmentDeliveryWarning[] {
  const provider = readString(connection.provider).trim();
  if (provider === "claude_subscription") {
    return [
      imageAttachmentConnectionWarning(
        "Image attachments could not be delivered through the Claude subscription path. Use an image-capable API provider or remove the attachment.",
      ),
    ];
  }

  const capabilities = parseRecord(connection.capabilities);
  if (capabilities.vision === false) {
    const model = readString(connection.model).trim() || readString(connection.name).trim() || "The selected model";
    return [
      imageAttachmentConnectionWarning(
        `${model} is marked as not vision-capable, so image attachments were not delivered to the character.`,
      ),
    ];
  }

  return [];
}

function applyStoredImageAttachmentConnectionSupport(
  messages: JsonRecord[],
  connection: JsonRecord,
): StoredImageAttachmentDelivery {
  if (!hasStoredPromptImages(messages)) return { messages, warnings: [] };
  const warnings = imageAttachmentConnectionWarnings(connection);
  if (warnings.length === 0) return { messages, warnings };
  return {
    messages: messages.map((message) =>
      storedMessageImageDataUrls(message).length > 0 ? { ...message, images: [] } : message,
    ),
    warnings,
  };
}
function imageAttachmentConnectionWarning(message: string): ImageAttachmentDeliveryWarning {
  return {
    code: "image_attachment_delivery",
    severity: "warning",
    agentNames: [],
    message,
  };
}

function applyImageAttachmentConnectionSupport(
  prepared: PreparedUserInput,
  connection: JsonRecord,
): ImageAttachmentDeliveryWarning[] {
  if (prepared.images.length === 0) return [];
  const warnings = imageAttachmentConnectionWarnings(connection);
  if (warnings.length > 0) prepared.images = [];
  return warnings;
}

function withImageAttachments(messages: LlmMessage[], images: string[]): LlmMessage[] {
  if (images.length === 0 || messages.length === 0) return messages;
  const next = messages.map((message) => ({ ...message }));
  let targetIndex = -1;
  for (let index = next.length - 1; index >= 0; index -= 1) {
    if (next[index]?.role === "user") {
      targetIndex = index;
      break;
    }
  }
  if (targetIndex < 0) {
    next.push({ role: "user", content: "", images });
  } else {
    next[targetIndex] = {
      ...next[targetIndex]!,
      images: [...(next[targetIndex]!.images ?? []), ...images],
    };
  }
  return next;
}

function impersonatePromptTemplate(input: StartGenerationInput, chat: JsonRecord): string | null {
  const requestPrompt = readString(input.impersonatePromptTemplate).trim();
  if (requestPrompt) return requestPrompt;
  const chatPrompt = readString(parseRecord(chat.metadata).impersonatePrompt).trim();
  return chatPrompt || null;
}

function directiveMessages(
  input: StartGenerationInput,
  chat: JsonRecord,
  characters: GenerationCharacterContext[],
  persona: GenerationPersonaContext | null,
  prepared: PreparedUserInput,
  options: { continueAssistantResponse?: boolean } = {},
): LlmMessage[] {
  const messages: LlmMessage[] = [];
  if (input.impersonate === true) {
    const personaName = readString(persona?.name).trim() || "User";
    messages.push({
      role: "user",
      content: buildImpersonateInstruction({
        customPrompt: impersonatePromptTemplate(input, chat),
        direction: prepared.content,
        personaName,
        personaDescription: persona?.description,
      }),
    });
    return messages;
  }

  const forCharacterId = readString(input.forCharacterId).trim();
  const chatMode = readString(chat.mode || chat.chatMode);
  if (forCharacterId && chatMode === "conversation") {
    const character = characters.find((candidate) => candidate.id === forCharacterId);
    messages.push({
      role: "user",
      content: character?.name
        ? `[Generation instruction: respond as ${character.name}.]`
        : `[Generation instruction: respond as the requested character.]`,
    });
  }

  if (prepared.mentionedCharacterNames.length) {
    messages.push({
      role: "user",
      content: `[Generation instruction: the user's latest message explicitly mentioned ${prepared.mentionedCharacterNames.join(", ")}. Prioritize those character voices when selecting who responds.]`,
    });
  }
  if (options.continueAssistantResponse === true) {
    messages.push({
      role: "user",
      content: CONTINUE_ASSISTANT_RESPONSE_INSTRUCTION,
    });
  }
  return messages;
}

function visibleTranscript(messages: JsonRecord[]): string {
  return messages
    .filter((message) => !hiddenFromAi(message))
    .slice(-24)
    .map((message) => `${readString(message.role, "message")}: ${readString(message.content)}`)
    .join("\n");
}

/** The message a regenerate or a continue writes into; the prompt's history stops before it. */
function generationTargetMessageId(input: StartGenerationInput): string {
  return readString(input.regenerateMessageId).trim() || readString(input.continueMessageId).trim();
}

function messagesBeforeRegenerationTarget(
  storedMessages: JsonRecord[],
  regenerateMessageId: string | null | undefined,
): JsonRecord[] {
  const targetId = readString(regenerateMessageId).trim();
  if (!targetId) return storedMessages;
  const targetIndex = storedMessages.findIndex((message) => readString(message.id) === targetId);
  return targetIndex >= 0 ? storedMessages.slice(0, targetIndex) : storedMessages;
}

/**
 * The history the prompt is built from: the caller's `historyMessageIds` in their order when given, else the stored
 * messages before the target. A named message outside the loaded window is read on its own; one that is gone means
 * the request is stale, so it fails instead of writing from a different history.
 */
async function generationHistoryMessages(
  storage: StorageGateway,
  chatId: string,
  storedMessages: JsonRecord[],
  input: StartGenerationInput,
): Promise<JsonRecord[]> {
  if (!input.historyMessageIds) {
    return messagesBeforeRegenerationTarget(storedMessages, generationTargetMessageId(input));
  }
  const loaded = new Map(storedMessages.map((message) => [readString(message.id), message]));
  return Promise.all(
    input.historyMessageIds.map(async (id) => {
      const listed = loaded.get(id);
      if (listed) return listed;
      const message = await loadChatMessage(storage, id);
      if (!targetBelongsToChat(message, chatId)) {
        throw new Error(`The generation history names a message that is no longer in this chat (${id}).`);
      }
      return message;
    }),
  );
}

function regenerationTargetFromMessages(
  storedMessages: JsonRecord[],
  regenerateMessageId: string | null | undefined,
): JsonRecord | null {
  const targetId = readString(regenerateMessageId).trim();
  if (!targetId) return null;
  return storedMessages.find((message) => readString(message.id) === targetId) ?? null;
}

function isUserRegenerationTarget(target: JsonRecord | null): target is JsonRecord {
  return readString(target?.role).trim() === "user";
}

function connectedCommandPassthrough(content: string): ConnectedCommandResult {
  return {
    displayContent: content,
    createdNotes: [],
    executedCommands: [],
    events: [],
    assistantAttachments: [],
    suppressAssistantMessage: false,
  };
}

async function loadFullRegenerationTarget(
  storage: StorageGateway,
  chatId: string,
  target: JsonRecord | null,
): Promise<JsonRecord | null> {
  const targetId = readString(target?.id).trim();
  if (!targetId) return null;
  const loaded = await storage.get<unknown>("messages", targetId);
  if (!isRecord(loaded)) {
    throw new Error("Cannot regenerate user message because its full source record was not found");
  }
  if (!targetBelongsToChat(loaded, chatId)) {
    throw new Error("Cannot regenerate user message because its full source record belongs to another chat");
  }
  return loaded;
}

async function userMessageRegenerationSourceMessage(
  storage: StorageGateway,
  chatId: string,
  target: JsonRecord | null,
): Promise<SimplePromptMessage | null> {
  if (!isUserRegenerationTarget(target)) return null;
  if (hiddenFromAi(target)) throw new Error("Cannot regenerate a message hidden from AI");

  const fullTarget = await loadFullRegenerationTarget(storage, chatId, target);
  if (!fullTarget) return null;
  if (hiddenFromAi(fullTarget)) throw new Error("Cannot regenerate a message hidden from AI");

  const attachments = promptAttachmentsFromExtra(fullTarget.extra);
  const imageDelivery = await resolveImageAttachmentDelivery(storage, attachments);
  const source = buildUserMessageRegenerationSourceMessage(fullTarget, imageDelivery.images);
  return source.content.trim() || source.images?.length ? source : null;
}

function withUserMessageRegenerationRewritePrompt(
  messages: LlmMessage[],
  source: SimplePromptMessage | null,
): LlmMessage[] {
  if (!source) return messages;
  return [...messages, buildUserMessageRegenerationPromptFromSource(source)];
}

async function regenerationTargetExtra(
  storage: StorageGateway,
  chatId: string,
  storedMessages: JsonRecord[],
  regenerateMessageId: string | null | undefined,
): Promise<unknown> {
  const targetId = readString(regenerateMessageId).trim();
  if (!targetId) return undefined;
  const loadedTarget = storedMessages.find((message) => readString(message.id) === targetId);
  if (loadedTarget) return loadedTarget.extra;
  const target = await loadChatMessage(storage, targetId);
  return targetBelongsToChat(target, chatId) ? target.extra : undefined;
}

function roleplayIndividualGroupCharacterIds(chat: JsonRecord): string[] {
  if (readString(chat.mode || chat.chatMode) !== "roleplay") return [];
  const ids = activeCharacterIds(chat);
  if (ids.length <= 1) return [];
  return readString(parseRecord(chat.metadata).groupChatMode, "merged") === "individual" ? ids : [];
}

function conversationGroupCharacterIds(chat: JsonRecord): string[] {
  if (readString(chat.mode || chat.chatMode) !== "conversation") return [];
  const ids = activeCharacterIds(chat);
  return ids.length > 1 ? ids : [];
}

function targetedGroupCharacterIds(chat: JsonRecord): string[] {
  const roleplayIds = roleplayIndividualGroupCharacterIds(chat);
  return roleplayIds.length > 0 ? roleplayIds : conversationGroupCharacterIds(chat);
}

function lastVisibleAssistantCharacterId(messages: JsonRecord[], activeIds: string[]): string | null {
  const active = new Set(activeIds);
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || hiddenFromAi(message)) continue;
    if (readString(message.role) !== "assistant") continue;
    const characterId = readString(message.characterId).trim();
    if (active.has(characterId)) return characterId;
  }
  return null;
}

function sequentialGroupTarget(messages: JsonRecord[], activeIds: string[]): string | null {
  if (activeIds.length === 0) return null;
  const lastCharacterId = lastVisibleAssistantCharacterId(messages, activeIds);
  if (!lastCharacterId) return activeIds[0] ?? null;
  const index = activeIds.indexOf(lastCharacterId);
  return activeIds[(index + 1) % activeIds.length] ?? activeIds[0] ?? null;
}

function sequentialGroupTurnOrder(messages: JsonRecord[], activeIds: string[]): string[] {
  if (activeIds.length === 0) return [];
  const lastCharacterId = lastVisibleAssistantCharacterId(messages, activeIds);
  const lastIndex = lastCharacterId ? activeIds.indexOf(lastCharacterId) : -1;
  const start = lastIndex >= 0 ? (lastIndex + 1) % activeIds.length : 0;
  return activeIds.map((_, offset) => activeIds[(start + offset) % activeIds.length]!);
}

function activeSwipeCharacterId(message: JsonRecord | undefined): string | null {
  if (!message) return null;
  const rawSwipes = Array.isArray(message.swipes)
    ? message.swipes
    : Array.isArray(message.swipePreviews)
      ? message.swipePreviews
      : [];
  if (rawSwipes.length === 0) return null;
  const requestedIndex = Math.max(0, Math.trunc(readNumber(message.activeSwipeIndex, 0)));
  const activeIndex = Math.min(requestedIndex, rawSwipes.length - 1);
  const characterId = readString(parseRecord(rawSwipes[activeIndex]).characterId).trim();
  return characterId || null;
}

function explicitGroupTarget(
  input: StartGenerationInput,
  storedMessages: JsonRecord[],
  activeIds: string[],
): string | null {
  const active = new Set(activeIds);
  const requestedCharacterId = readString(input.forCharacterId).trim();
  if (requestedCharacterId && active.has(requestedCharacterId)) return requestedCharacterId;

  const regenerateMessageId = readString(input.regenerateMessageId).trim();
  if (!regenerateMessageId) return null;
  const target = storedMessages.find((message) => readString(message.id) === regenerateMessageId);
  const targetCharacterId = readString(activeSwipeCharacterId(target) ?? target?.characterId).trim();
  return active.has(targetCharacterId) ? targetCharacterId : null;
}

function continuationGroupTarget(args: {
  input: StartGenerationInput;
  latestUserInput: string;
  storedMessages: JsonRecord[];
  activeIds: string[];
}): string | null {
  if (readString(args.input.regenerateMessageId).trim()) return null;
  if (args.latestUserInput.trim()) return null;
  return lastVisibleAssistantCharacterId(args.storedMessages, args.activeIds);
}

type SmartResponderCandidate = {
  id: string;
  name: string;
  description: string;
  personality: string;
  talkativeness: number | null;
};

function compactPromptLine(value: unknown, limit = 260): string {
  const text = collapseExcessBlankLines(readString(value)).replace(/\s+/g, " ").trim();
  return text.length > limit ? `${text.slice(0, limit - 3).trimEnd()}...` : text;
}

function characterDataRecord(record: JsonRecord): JsonRecord {
  const data = parseRecord(record.data);
  return Object.keys(data).length > 0 ? data : record;
}

async function loadSmartResponderCandidates(
  storage: StorageGateway,
  activeIds: string[],
): Promise<SmartResponderCandidate[]> {
  const rows = await Promise.all(activeIds.map((id) => storage.get<JsonRecord>("characters", id).catch(() => null)));
  return rows
    .map((row, index): SmartResponderCandidate | null => {
      if (!isRecord(row)) return null;
      const data = characterDataRecord(row);
      const name = readString(data.name).trim() || readString(row.name).trim() || `Character ${index + 1}`;
      return {
        id: activeIds[index]!,
        name,
        description: compactPromptLine(data.description),
        personality: compactPromptLine(data.personality),
        talkativeness: data.talkativeness == null ? null : readNumber(data.talkativeness, 0),
      };
    })
    .filter((candidate): candidate is SmartResponderCandidate => candidate !== null);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mentionedSmartResponderIds(args: {
  candidates: SmartResponderCandidate[];
  latestUserInput: string;
  mentionedNames: string[];
}): string[] {
  const mentioned = new Set(args.mentionedNames.map((name) => name.trim().toLowerCase()).filter(Boolean));
  const latest = args.latestUserInput;
  const ids: string[] = [];
  for (const candidate of args.candidates) {
    const lowerName = candidate.name.toLowerCase();
    const explicitlyMentioned = mentioned.has(lowerName);
    const atMentioned = new RegExp(`(^|\\s)@${escapeRegExp(candidate.name)}(?=\\s|$|[,.!?;:])`, "i").test(latest);
    if (explicitlyMentioned || atMentioned) ids.push(candidate.id);
  }
  return ids;
}

function smartSelectorTranscript(messages: JsonRecord[]): string {
  return messages
    .filter((message) => !hiddenFromAi(message))
    .slice(-12)
    .map((message) => {
      const role = readString(message.role, "message");
      const name = readString(message.displayName || message.name || message.characterName).trim();
      const prefix = name ? `${role} (${name})` : role;
      return `${prefix}: ${compactPromptLine(message.content, 500)}`;
    })
    .join("\n");
}

function parseSmartGroupSelectionIds(raw: string, validIds: string[]): string[] {
  const valid = new Set(validIds);
  const { cleanText: stripped } = extractLeadingThinkingBlocks(raw);
  let text = stripped.trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) text = fenced[1].trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) text = text.slice(start, end + 1);
  try {
    const parsed = JSON.parse(text) as JsonRecord;
    const ids = stringArray(parsed.characterIds ?? parsed.character_ids ?? parsed.characters);
    return [...new Set(ids.filter((id) => valid.has(id)))];
  } catch {
    return validIds.filter((id) => stripped.includes(id)).slice(0, 3);
  }
}

async function smartRoleplayGroupTarget(args: {
  deps: GenerationEngineDeps;
  input: StartGenerationInput;
  chat: JsonRecord;
  connection: JsonRecord;
  storedMessages: JsonRecord[];
  latestUserInput: string;
  mentionedNames: string[];
  activeIds: string[];
  signal?: AbortSignal;
}): Promise<string | null> {
  return (
    (
      await smartRoleplayGroupTargets({
        ...args,
        selectionMode: "single",
      })
    )[0] ?? null
  );
}

/** The reply's connection is not a pick for the "who answers" helper, so a group responder route wins. */
async function groupResponderConnection(
  deps: GenerationEngineDeps,
  replyConnection: JsonRecord,
  chatId: string,
): Promise<JsonRecord> {
  const routed = await resolveHelperRoute(deps.storage, "responder", { chatId });
  const connection = routed ?? replyConnection;
  await noteHelperRun(deps.storage, {
    task: "responder",
    rule: routed ? "route" : "chat",
    connectionId: readString(connection.id).trim(),
    connection,
    chatId,
  });
  return connection;
}

async function smartRoleplayGroupTargets(args: {
  deps: GenerationEngineDeps;
  input: StartGenerationInput;
  chat: JsonRecord;
  connection: JsonRecord;
  storedMessages: JsonRecord[];
  latestUserInput: string;
  mentionedNames: string[];
  activeIds: string[];
  selectionMode: "single" | "multi";
  signal?: AbortSignal;
}): Promise<string[]> {
  const candidates = await loadSmartResponderCandidates(args.deps.storage, args.activeIds);
  const mentionedIds = mentionedSmartResponderIds({
    candidates,
    latestUserInput: args.latestUserInput,
    mentionedNames: args.mentionedNames,
  });
  if (mentionedIds.length > 0) return args.selectionMode === "single" ? mentionedIds.slice(0, 1) : mentionedIds;
  if (candidates.length === 0) return [];

  const personaId = readString(args.chat.personaId).trim();
  const persona = personaId ? await args.deps.storage.get<JsonRecord>("personas", personaId).catch(() => null) : null;
  const personaData = isRecord(persona) ? characterDataRecord(persona) : {};
  const chatMode = readString(args.chat.mode || args.chat.chatMode, "conversation");
  const chatKind = chatMode === "conversation" ? "conversation group chat" : "individual-mode roleplay group chat";
  const selectionInstruction =
    args.selectionMode === "multi"
      ? "Choose the character or characters who should respond in this send, in the order they should reply. Return an empty array when nobody should answer yet."
      : "Choose which character should respond next based on the latest message, direct address, conversation momentum, and talkativeness. Return an empty array when nobody should answer yet.";
  const candidateLines = candidates
    .map((candidate) =>
      JSON.stringify({
        id: candidate.id,
        name: candidate.name,
        talkativeness: candidate.talkativeness,
        personality: candidate.personality,
        description: candidate.description,
      }),
    )
    .join("\n");
  // Outside the try: a broken route stops the turn instead of quietly falling back to turn order.
  const connection = await groupResponderConnection(args.deps, args.connection, args.input.chatId);
  let raw = "";
  try {
    raw = await args.deps.llm.complete(
      {
        connectionId: readString(connection.id).trim() || args.input.connectionId || null,
        provider: readString(connection.provider).trim() || null,
        model: readString(connection.model).trim() || null,
        parameters: { maxTokens: 256 },
        messages: [
          {
            role: "system",
            content: `You are a hidden response orchestrator for a ${chatKind}. ${selectionInstruction} Return only JSON: {"characterIds":["character-id"],"reason":"short"}.`,
          },
          {
            role: "user",
            content: [
              `<persona>${compactPromptLine(readString(personaData.name || persona?.name), 120)}</persona>`,
              `<candidates>\n${candidateLines}\n</candidates>`,
              `<recent_transcript>\n${smartSelectorTranscript(args.storedMessages)}\n</recent_transcript>`,
              `<latest_user_message>\n${compactPromptLine(args.latestUserInput, 1200)}\n</latest_user_message>`,
            ].join("\n\n"),
          },
        ],
      },
      args.signal,
    );
  } catch (error) {
    if (isRecord(error) && readString(error.name) === "AbortError") throw error;
  }
  const selected = parseSmartGroupSelectionIds(raw, args.activeIds);
  if (selected.length > 0) return args.selectionMode === "single" ? selected.slice(0, 1) : selected;
  return [];
}

function parseSmartContinuationDecision(raw: string): boolean | null {
  const { cleanText: stripped } = extractLeadingThinkingBlocks(raw);
  let text = stripped.trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) text = fenced[1].trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) text = text.slice(start, end + 1);
  try {
    const parsed = JSON.parse(text) as JsonRecord;
    return typeof parsed.shouldRespond === "boolean" ? parsed.shouldRespond : null;
  } catch {
    return null;
  }
}

async function shouldKeepSmartConversationResponder(args: {
  deps: GenerationEngineDeps;
  input: StartGenerationInput;
  connection: JsonRecord;
  storedMessages: JsonRecord[];
  characterId: string;
  characterName: string;
  signal?: AbortSignal;
}): Promise<boolean> {
  let raw = "";
  try {
    raw = await args.deps.llm.complete(
      {
        connectionId: readString(args.connection.id).trim() || args.input.connectionId || null,
        provider: readString(args.connection.provider).trim() || null,
        model: readString(args.connection.model).trim() || null,
        parameters: { maxTokens: 128 },
        messages: [
          {
            role: "system",
            content:
              'You are a hidden continuation orchestrator for a conversation group chat. Decide whether the specified candidate still has a distinct, useful contribution after the replies already given. Return only JSON: {"shouldRespond":true,"reason":"short"}.',
          },
          {
            role: "user",
            content: [
              `<candidate>${JSON.stringify({ id: args.characterId, name: args.characterName })}</candidate>`,
              `<updated_transcript>\n${smartSelectorTranscript(args.storedMessages)}\n</updated_transcript>`,
            ].join("\n\n"),
          },
        ],
      },
      args.signal,
    );
  } catch (error) {
    if (isRecord(error) && readString(error.name) === "AbortError") throw error;
    return true;
  }
  return parseSmartContinuationDecision(raw) ?? true;
}

async function resolveGroupTargetForGeneration(args: {
  deps: GenerationEngineDeps;
  input: StartGenerationInput;
  chat: JsonRecord;
  connection: JsonRecord;
  storedMessages: JsonRecord[];
  latestUserInput: string;
  mentionedNames: string[];
  signal?: AbortSignal;
}): Promise<string | null> {
  if (args.input.impersonate === true) return null;
  const activeIds = targetedGroupCharacterIds(args.chat);
  if (activeIds.length === 0) return null;
  const explicit = explicitGroupTarget(args.input, args.storedMessages, activeIds);
  if (explicit) return explicit;

  const candidates = await loadSmartResponderCandidates(args.deps.storage, activeIds);
  const mentionedIds = mentionedSmartResponderIds({
    candidates,
    latestUserInput: args.latestUserInput,
    mentionedNames: args.mentionedNames,
  });
  if (mentionedIds.length > 0) return mentionedIds[0] ?? null;

  const continuation = continuationGroupTarget({
    input: args.input,
    latestUserInput: args.latestUserInput,
    storedMessages: args.storedMessages,
    activeIds,
  });
  if (continuation) return continuation;

  const order = readString(parseRecord(args.chat.metadata).groupResponseOrder, "smart");
  if (order === "manual") return null;
  if (order === "smart") {
    return smartRoleplayGroupTarget({ ...args, activeIds });
  }
  return sequentialGroupTarget(args.storedMessages, activeIds);
}

async function resolveIndividualGroupTurnIds(args: {
  deps: GenerationEngineDeps;
  input: StartGenerationInput;
  chat: JsonRecord;
  connection: JsonRecord;
  storedMessages: JsonRecord[];
  latestUserInput: string;
  mentionedNames: string[];
  signal?: AbortSignal;
}): Promise<string[] | null> {
  if (args.input.impersonate === true || readString(args.input.regenerateMessageId).trim()) return null;
  if (Array.isArray(args.input.messages) && args.input.messages.length > 0) return null;
  const metadata = parseRecord(args.chat.metadata);
  const chatMode = readString(args.chat.mode || args.chat.chatMode).trim();
  const isRoleplayIndividualGroup =
    chatMode === "roleplay" && readString(metadata.groupChatMode, "merged") === "individual";
  const isConversationGroup = chatMode === "conversation";
  if (!isRoleplayIndividualGroup && !isConversationGroup) return null;

  const activeIds = isConversationGroup ? conversationGroupCharacterIds(args.chat) : activeCharacterIds(args.chat);
  if (activeIds.length <= 1) return null;
  const explicit = explicitGroupTarget(args.input, args.storedMessages, activeIds);
  if (explicit) return [explicit];

  if (isConversationGroup) {
    const candidates = await loadSmartResponderCandidates(args.deps.storage, activeIds);
    const mentionedIds = mentionedSmartResponderIds({
      candidates,
      latestUserInput: args.latestUserInput,
      mentionedNames: args.mentionedNames,
    });
    if (mentionedIds.length > 0) return mentionedIds;
  }

  const order = readString(metadata.groupResponseOrder, "smart");
  if (order === "manual") return [];
  if (order === "smart") {
    const smartTargets = await smartRoleplayGroupTargets({
      ...args,
      activeIds,
      selectionMode: "multi",
    });
    if (smartTargets.length > 0 || !isConversationGroup) return smartTargets;
  }
  return sequentialGroupTurnOrder(args.storedMessages, activeIds);
}

async function* runIndividualGroupTurnLoop(args: {
  deps: GenerationEngineDeps;
  input: StartGenerationInput;
  connection: JsonRecord;
  turnIds: string[];
  savedUserMessage: unknown;
  latestUserInput: string;
  revalidateLaterResponders: boolean;
  signal?: AbortSignal;
}): AsyncGenerator<GenerationEvent> {
  const priorResponderContributions: SameSendPeerContribution[] = [];
  const priorResponderContributionIndexByMessageId = new Map<string, number>();
  // Resolved before the first reply, so a broken route stops the turn before anything is written.
  const responderConnection =
    args.revalidateLaterResponders && args.turnIds.length > 1
      ? await groupResponderConnection(args.deps, args.connection, args.input.chatId)
      : args.connection;
  for (let index = 0; index < args.turnIds.length; index += 1) {
    throwIfAborted(args.signal);
    const characterId = args.turnIds[index]!;
    const characterName = (await characterNameById(args.deps.storage, [], characterId)) ?? "Character";
    if (index > 0 && args.revalidateLaterResponders) {
      const storedMessages = await args.deps.storage.listChatMessages<JsonRecord>(args.input.chatId);
      const shouldRespond = await shouldKeepSmartConversationResponder({
        deps: args.deps,
        input: args.input,
        connection: responderConnection,
        storedMessages,
        characterId,
        characterName,
        signal: args.signal,
      });
      if (!shouldRespond) continue;
    }
    yield { type: "group_turn", data: { characterId, characterName, index, total: args.turnIds.length } };

    const childInput: StartGenerationInput = {
      ...args.input,
      userMessage: null,
      message: "",
      attachments: [],
      forCharacterId: characterId,
    };
    internalStartGenerationOptions.set(childInput, {
      groupTurnChild: true,
      memoryCaptureUserMessage: args.savedUserMessage,
      latestUserInput: args.latestUserInput,
      sameSendPeerContext: boundedSameSendPeerContext(priorResponderContributions),
      skipUserMessageSave: true,
    });

    for await (const event of startGeneration(args.deps, childInput, args.signal)) {
      if (event.type === "user_message" || event.type === "done") continue;
      if (event.type === "agent_injection_review") {
        yield event;
        yield { type: "done" };
        return;
      }
      if (event.type === "assistant_message" && isRecord(event.data)) {
        const content = readString(event.data.content).trim();
        if (content) {
          const id = readString(event.data.id).trim();
          const existingIndex = id ? priorResponderContributionIndexByMessageId.get(id) : undefined;
          if (existingIndex === undefined) {
            if (id) priorResponderContributionIndexByMessageId.set(id, priorResponderContributions.length);
            priorResponderContributions.push({ characterName, content });
          } else {
            priorResponderContributions[existingIndex] = { characterName, content };
          }
        }
      }
      yield event;
    }
  }
  yield { type: "done" };
}

type ConversationAvailabilityStatus = "online" | "idle" | "dnd" | "offline";

type ConversationAvailabilityCharacter = {
  id: string;
  name: string;
  status: ConversationAvailabilityStatus;
  schedule?: WeekSchedule | null;
  availability: ConversationAvailabilityDecision;
};

function conversationStatus(value: unknown): ConversationAvailabilityStatus {
  return value === "idle" || value === "dnd" || value === "offline" ? value : "online";
}

function normalizedMentionedCharacterNames(names: string[]): Set<string> {
  return new Set(names.map((name) => name.trim().toLowerCase()).filter(Boolean));
}

async function resolveConversationAvailability(args: {
  storage: StorageGateway;
  chat: JsonRecord;
  targetCharacterId?: string | null;
  manualTargetCharacterId?: string | null;
  mentionedCharacterNames?: string[];
}): Promise<{
  characters: ConversationAvailabilityCharacter[];
  allOffline: boolean;
  delayMs: number;
  delayStatus: ConversationAvailabilityStatus;
} | null> {
  if (readString(args.chat.mode || args.chat.chatMode).trim() !== "conversation") return null;
  const activeIds = activeCharacterIds(args.chat);
  if (activeIds.length === 0) return null;
  const activeSet = new Set(activeIds);
  const requested = readString(args.targetCharacterId).trim();
  const manualTarget = readString(args.manualTargetCharacterId).trim();
  const mentionedNames = normalizedMentionedCharacterNames(args.mentionedCharacterNames ?? []);
  const respondingIds = requested && activeSet.has(requested) ? [requested] : activeIds;
  const statusResult = await getConversationStatus(args.storage, readString(args.chat.id).trim());
  const characters = await Promise.all(
    respondingIds.map(async (id): Promise<ConversationAvailabilityCharacter> => {
      const row = statusResult.statuses[id];
      const schedule = isRecord(row?.schedule) ? (row.schedule as unknown as WeekSchedule) : null;
      const fallbackActivity = typeof row?.activity === "string" ? row.activity : "free time";
      const availability = getAvailabilityDecision(schedule, new Date(), fallbackActivity);
      return {
        id,
        name: row?.name ?? (await characterNameById(args.storage, [], id)) ?? "Character",
        status: conversationStatus(availability.status),
        schedule,
        availability,
      };
    }),
  );
  const mentionedCharacters =
    mentionedNames.size > 0 ? characters.filter((character) => mentionedNames.has(character.name.toLowerCase())) : [];
  const availableCharacters = mentionedCharacters.length > 0 ? mentionedCharacters : characters;
  const allOffline =
    availableCharacters.length > 0 && availableCharacters.every((character) => character.status === "offline");
  let delayMs = 0;
  let delayStatus: ConversationAvailabilityStatus = "online";
  for (const character of availableCharacters) {
    const isMentionedOrManualTarget =
      (manualTarget.length > 0 && character.id === manualTarget) || mentionedNames.has(character.name.toLowerCase());
    const characterDelay = getAvailabilityResponseDelay(
      character.availability,
      character.schedule ?? undefined,
      isMentionedOrManualTarget,
    );
    if (characterDelay > delayMs) {
      delayMs = characterDelay;
      delayStatus = character.status;
    }
  }
  return { characters: availableCharacters, allOffline, delayMs, delayStatus };
}

function abortableDelay(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (delayMs <= 0) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(abortGenerationError());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortGenerationError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function sequentialGroupTargetCharacterId(
  chat: JsonRecord,
  input: StartGenerationInput,
  messages: JsonRecord[],
): string | null {
  if (input.impersonate === true) return null;
  if (readString(input.forCharacterId).trim()) return null;
  const metadata = parseRecord(chat.metadata);
  if (readString(chat.mode || chat.chatMode).trim() !== "roleplay") return null;
  if (readString(metadata.groupChatMode, "merged") !== "individual") return null;
  if (readString(metadata.groupResponseOrder, "smart") !== "sequential") return null;
  const activeIds = activeCharacterIds(chat);
  if (activeIds.length <= 1) return null;

  const regenerateMessageId = readString(input.regenerateMessageId).trim();
  if (regenerateMessageId) return explicitGroupTarget(input, messages, activeIds);

  return sequentialGroupTarget(messages, activeIds);
}

function isPassiveGenerationRequest(input: StartGenerationInput, prepared: PreparedUserInput): boolean {
  return (
    input.impersonate !== true &&
    !readString(input.regenerateMessageId).trim() &&
    !readString(input.generationGuide).trim() &&
    !inputUserMessage(input).trim() &&
    !prepared.content.trim() &&
    prepared.attachments.length === 0
  );
}

function latestVisibleMessage(messages: JsonRecord[]): JsonRecord | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (hiddenFromAi(message)) continue;
    if (!readString(message.content).trim()) continue;
    return message;
  }
  return null;
}

function shouldContinueAssistantResponse(
  input: StartGenerationInput,
  prepared: PreparedUserInput,
  storedMessages: JsonRecord[],
): boolean {
  if (readString(input.forCharacterId).trim()) return false;
  if (!isPassiveGenerationRequest(input, prepared)) return false;
  return readString(latestVisibleMessage(storedMessages)?.role) === "assistant";
}

function resultKey(result: AgentResult): string {
  return `${result.agentId}:${result.agentType}:${result.type}:${JSON.stringify(result.data)}`;
}

function uniqueAgentResults(results: AgentResult[]): AgentResult[] {
  const unique = new Map<string, AgentResult>();
  for (const result of results) {
    unique.set(resultKey(result), result);
  }
  return [...unique.values()];
}

async function agentNameLookup(storage: StorageGateway): Promise<Map<string, string>> {
  const lookup = new Map<string, string>();
  for (const agent of await storage.list<JsonRecord>("agents").catch(() => [])) {
    const name = readString(agent.name).trim();
    if (!name) continue;
    const id = readString(agent.id).trim();
    const type = readString(agent.type || agent.agentType).trim();
    if (id) lookup.set(id, name);
    if (type) lookup.set(type, name);
  }
  return lookup;
}

function lorebookEntryVectorizer(deps: GenerationEngineDeps): LorebookEntryVectorizer | undefined {
  const lorebooks = deps.integrations?.lorebooks;
  return lorebooks ? (lorebookId, entryIds) => lorebooks.vectorizeEntries(lorebookId, entryIds) : undefined;
}

async function persistAgentResults(
  storage: StorageGateway,
  chatId: string,
  messageId: string | null,
  results: AgentResult[],
): Promise<void> {
  const seen = new Set<string>();
  const agentNames = await agentNameLookup(storage);
  for (const result of results) {
    const key = resultKey(result);
    if (seen.has(key)) continue;
    seen.add(key);
    await storage.create("agent-runs", {
      chatId,
      messageId,
      agentConfigId: result.agentId,
      agentId: result.agentId,
      agentType: result.agentType,
      agentName: agentNames.get(result.agentId) ?? agentNames.get(result.agentType) ?? result.agentType,
      resultType: result.type,
      resultData: result.data as never,
      success: result.success,
      error: result.error,
      tokensUsed: result.tokensUsed,
      durationMs: result.durationMs,
      createdAt: nowIso(),
    });
  }
}

async function persistTrackerSnapshotSafely(
  storage: StorageGateway,
  chatId: string,
  targetMessage: unknown,
  results: AgentResult[],
  baseSnapshot?: TrackerState | null,
  sourceText?: string | null,
  onSavedSnapshot?: TrackerSnapshotSavedHook,
  autoRemoveFullyCompletedQuests = false,
): Promise<void> {
  const target = trackerSnapshotTargetFromMessage(targetMessage);
  if (!target) return;
  try {
    await persistTrackerSnapshotForTurn(storage, chatId, target, results, {
      baseSnapshot,
      sourceText,
      onSavedSnapshot,
      autoRemoveFullyCompletedQuests,
    });
  } catch (error) {
    console.warn("[generation] tracker snapshot persist failed", error);
  }
}

/**
 * Only the latest assistant message keeps its saved prompt (about 75 KB each in
 * real chats). Older assistant messages keep their text but drop the saved
 * prompt; the inspector then shows "No saved prompt snapshot" for them.
 */
const PROMPT_SNAPSHOT_KEEP_LAST = 1;

async function evictStalePromptSnapshotsSafely(storage: StorageGateway, chatId: string): Promise<void> {
  try {
    await storage.evictPromptSnapshots?.(chatId, PROMPT_SNAPSHOT_KEEP_LAST);
  } catch (error) {
    console.warn("[generation] prompt snapshot eviction failed", error);
  }
}

function shouldRefreshMemoryRecall(chat: JsonRecord): boolean {
  return getEffectiveMemoryRecallEnabled(readString(chat.mode || chat.chatMode), parseRecord(chat.metadata));
}

async function enqueueAutomaticMemoryCaptureSafely(
  deps: Pick<GenerationEngineDeps, "storage" | "llm">,
  chat: JsonRecord,
  characters: GenerationCharacterContext[],
  savedUserMessage: unknown,
  savedAssistantMessage: unknown,
  connection: JsonRecord,
  input: StartGenerationInput,
): Promise<void> {
  if (
    !deps.storage.previewChatMemoryCapture ||
    !deps.storage.commitChatMemoryCapture ||
    !shouldRefreshMemoryRecall(chat)
  ) {
    return;
  }
  try {
    await enqueueAndScheduleAutomaticMemoryCapture(deps, {
      chat,
      characters,
      savedUserMessage,
      savedAssistantMessage,
      timeZone: resolveGenerationPromptTimeZone(chat, input) ?? null,
      connectionId: readString(connection.id).trim() || null,
      model: readString(connection.model).trim() || null,
    });
  } catch (error) {
    console.warn("[generation] automatic memory capture enqueue failed", error);
  }
}

async function enqueueStoryConsolidationSafely(
  deps: Pick<GenerationEngineDeps, "storage" | "llm">,
  chat: JsonRecord,
  connection: JsonRecord,
): Promise<void> {
  try {
    const chatId = readString(chat.id).trim();
    if (
      !chatId ||
      !getEffectiveStoryConsolidationEnabled(readString(chat.mode || chat.chatMode), parseRecord(chat.metadata))
    ) {
      return;
    }
    const messages = await deps.storage.listChatMessages<JsonRecord>(chatId);
    await enqueueAndScheduleStoryEpisode(deps, {
      chat,
      messages,
      connectionId: readString(connection.id).trim() || null,
      provider: readString(connection.provider).trim() || null,
      model: readString(connection.model).trim() || null,
    });
  } catch (error) {
    console.warn("[generation] story consolidation enqueue failed", error);
  }
}
async function persistLorebookTimingStatesSafely(
  storage: StorageGateway,
  chatId: string,
  timingStates: Record<string, unknown> | null,
  entryStateOverrides?: Record<string, unknown> | null,
): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (timingStates) patch.entryTimingStates = timingStates;
  if (entryStateOverrides) patch.entryStateOverrides = entryStateOverrides;
  if (Object.keys(patch).length === 0) return;
  try {
    await storage.patchChatMetadata(chatId, patch);
  } catch (error) {
    console.warn("[generation] lorebook runtime state persist failed", error);
  }
}

function cloneSerializableValue<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return value;
  }
}

function isEncryptedProviderMetadataKey(key: string): boolean {
  const normalized = key.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return normalized.endsWith("encryptedcontent");
}

function redactProviderMetadataForSnapshot(value: unknown): unknown {
  const cloned = cloneSerializableValue(value);
  if (Array.isArray(cloned)) return cloned.map(redactProviderMetadataForSnapshot);
  if (!isRecord(cloned)) return cloned;
  return Object.fromEntries(
    Object.entries(cloned).map(([key, entry]) => [
      key,
      isEncryptedProviderMetadataKey(key) ? "[REDACTED]" : redactProviderMetadataForSnapshot(entry),
    ]),
  );
}

function clonePromptMessage(message: LlmMessage): GenerationPromptSnapshotMessage {
  const snapshot = cloneSerializableValue(message) as GenerationPromptSnapshotMessage;
  snapshot.role = message.role;
  snapshot.content = readString(message.content);
  if (message.name) snapshot.name = message.name;
  if (message.images?.length) snapshot.images = [...message.images];
  if (message.tool_call_id) snapshot.tool_call_id = message.tool_call_id;
  if (message.tool_calls != null) snapshot.tool_calls = cloneSerializableValue(message.tool_calls);
  if (message.providerMetadata != null) {
    snapshot.providerMetadata = redactProviderMetadataForSnapshot(message.providerMetadata);
  }
  return snapshot;
}

function providerRequestMessage(message: LlmMessage): LlmMessage {
  if (!message.contextSegments?.length) return message;
  const { contextSegments: _contextSegments, ...providerMessage } = message;
  return providerMessage;
}

function providerMetadataRecord(value: unknown): Record<string, unknown> | null {
  const record = parseRecord(value);
  return Object.keys(record).length > 0 ? cloneSerializableValue(record) : null;
}

function mergeMetadataArray(existing: unknown, next: unknown): unknown[] {
  const merged: unknown[] = [];
  const seen = new Set<string>();
  for (const item of [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(next) ? next : [])]) {
    const key = JSON.stringify(item) ?? String(item);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(cloneSerializableValue(item));
  }
  return merged;
}

function mergeProviderMetadata(existing: unknown, next: unknown): unknown {
  if (next == null) return existing ?? null;
  if (existing == null) return cloneSerializableValue(next);
  const existingRecord = parseRecord(existing);
  const nextRecord = parseRecord(next);
  if (Object.keys(existingRecord).length === 0 || Object.keys(nextRecord).length === 0) {
    return cloneSerializableValue(next);
  }
  const merged: Record<string, unknown> = {
    ...cloneSerializableValue(existingRecord),
    ...cloneSerializableValue(nextRecord),
  };
  for (const key of ["encryptedReasoningItems", "openaiResponsesEncryptedReasoningItems"]) {
    if (Array.isArray(existingRecord[key]) || Array.isArray(nextRecord[key])) {
      merged[key] = mergeMetadataArray(existingRecord[key], nextRecord[key]);
    }
  }
  return merged;
}

function nullableNumber(value: unknown): number | null {
  const parsed = readNumber(value, NaN);
  return Number.isFinite(parsed) ? parsed : null;
}

function usageNumber(usage: unknown, keys: string[]): number | null {
  const record = parseRecord(usage);
  for (const key of keys) {
    const parsed = nullableNumber(record[key]);
    if (parsed != null) return parsed;
  }
  return null;
}

export function buildSavedGenerationPromptSnapshot(args: {
  connection: JsonRecord;
  promptSnapshot?: MainGenerationPromptSnapshot | null;
  usage?: unknown;
}): SavedGenerationPromptSnapshot | null {
  if (!args.promptSnapshot?.messages?.length) return null;
  const messages = args.promptSnapshot.messages.map(clonePromptMessage);
  const previewMessages = args.promptSnapshot.previewMessages?.map(clonePromptMessage);
  const previewMessageRefs = compactPromptSnapshotPreview(messages, previewMessages);
  const parameters = cloneSerializableValue(args.promptSnapshot.parameters ?? {});
  const tools = Array.isArray(args.promptSnapshot.tools) ? cloneSerializableValue(args.promptSnapshot.tools) : null;
  const generationInfo = generationInfoFromVisibleParameters(args.connection, isRecord(parameters) ? parameters : {});
  return {
    messages,
    ...(previewMessageRefs?.length ? { previewMessageRefs } : {}),
    parameters: isRecord(parameters) ? parameters : {},
    ...(args.promptSnapshot.generationProfile
      ? { generationProfile: cloneSerializableValue(args.promptSnapshot.generationProfile) }
      : {}),
    ...(tools?.length ? { tools } : {}),
    promptPresetId: args.promptSnapshot.promptPresetId ?? null,
    ...(args.promptSnapshot.lorebookActivationTrace
      ? { lorebookActivationTrace: args.promptSnapshot.lorebookActivationTrace }
      : {}),
    ...(args.promptSnapshot.contextAttribution ? { contextAttribution: args.promptSnapshot.contextAttribution } : {}),
    ...(args.promptSnapshot.contextFitDecision
      ? { contextFitDecision: cloneSerializableValue(args.promptSnapshot.contextFitDecision) }
      : {}),
    generationInfo: {
      model: generationInfo.model,
      provider: generationInfo.provider,
      temperature: generationInfo.temperature ?? null,
      maxTokens: generationInfo.maxTokens ?? null,
      topP: generationInfo.topP ?? null,
      topK: generationInfo.topK ?? null,
      frequencyPenalty: generationInfo.frequencyPenalty ?? null,
      presencePenalty: generationInfo.presencePenalty ?? null,
      showThoughts: generationInfo.showThoughts ?? null,
      reasoningEffort: generationInfo.reasoningEffort ?? null,
      verbosity: generationInfo.verbosity ?? null,
      serviceTier: generationInfo.serviceTier ?? null,
      assistantPrefill: generationInfo.assistantPrefill ?? null,
      tokensPrompt: usageNumber(args.usage, ["promptTokens", "prompt_tokens", "inputTokens", "input_tokens"]),
      tokensCompletion: usageNumber(args.usage, [
        "completionTokens",
        "completion_tokens",
        "outputTokens",
        "output_tokens",
      ]),
      tokensCachedPrompt: usageNumber(args.usage, [
        "cachedPromptTokens",
        "cached_prompt_tokens",
        "cacheReadInputTokens",
        "cache_read_input_tokens",
      ]),
      tokensCacheWritePrompt: usageNumber(args.usage, [
        "cacheWritePromptTokens",
        "cache_write_prompt_tokens",
        "cacheCreationInputTokens",
        "cache_creation_input_tokens",
      ]),
      durationMs: usageNumber(args.usage, ["durationMs", "duration_ms"]),
      finishReason: readString(parseRecord(args.usage).finishReason ?? parseRecord(args.usage).finish_reason) || null,
    },
    createdAt: nowIso(),
  };
}

function spriteExpressionsFromAgentResults(
  results: AgentResult[],
  availableSprites: AvailableSpriteCharacter[] | undefined,
  requiredCharacterIds: readonly unknown[] = [],
  completionOptions: SpriteExpressionCompletionOptions = {},
): Record<string, string> | null {
  const entries: SpriteExpressionEntry[] = [];
  const hasAvailableSprites = Array.isArray(availableSprites) && availableSprites.length > 0;
  const expressions: Record<string, string> = {};
  for (const result of results) {
    if (!result.success || result.agentType !== "expression") continue;
    const data = parseRecord(result.data);
    const rawEntries = Array.isArray(data.expressions) ? data.expressions : [];
    for (const entry of rawEntries) {
      const record = parseRecord(entry);
      entries.push({
        characterId: record.characterId,
        characterName: record.characterName,
        expression: record.expression,
        transition: record.transition,
      });
    }
  }

  if (!hasAvailableSprites) return null;

  const validation = completeRequiredSpriteExpressionEntries(
    entries,
    availableSprites,
    requiredCharacterIds,
    completionOptions,
  );
  for (const entry of validation.expressions) {
    const expression = readString(entry.expression).trim();
    const characterId = readString(entry.characterId).trim();
    if (characterId && expression) expressions[characterId] = expression;
  }
  return Object.keys(expressions).length > 0 ? expressions : null;
}

function requiredSpriteExpressionTargetIds(chat: JsonRecord, input: StartGenerationInput): string[] {
  const targetId =
    input.impersonate === true ? readString(chat.personaId).trim() : (assistantMessageCharacterId(chat, input) ?? "");
  return targetId ? [targetId] : [];
}

function expressionAvatarsEnabled(chat: JsonRecord): boolean {
  return parseRecord(chat.metadata).expressionAvatarsEnabled === true;
}

function uniqueRequiredSpriteExpressionTargetIds(ids: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const rawId of ids) {
    const id = rawId.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  return unique;
}

function requiredSpriteExpressionTargetIdsForMessage(message: unknown, chat?: JsonRecord): string[] {
  if (!isRecord(message)) return [];
  const role = readString(message.role).trim();
  const characterId = readString(message.characterId).trim();
  if (role !== "user" && characterId) return [characterId];
  if (role === "user") {
    const personaId =
      readString(parseRecord(parseRecord(message.extra).personaSnapshot).personaId).trim() ||
      readString(chat?.personaId).trim();
    if (personaId) return [personaId];
  }
  return [];
}

type SpriteExpressionMessagePatch = {
  messageId: string;
  spriteExpressions: Record<string, string>;
};

type MessageExtraPatchForGeneration = {
  messageId: string;
  patch: Record<string, unknown>;
};

function messageRole(message: unknown): string {
  return isRecord(message) ? readString(message.role).trim() : "";
}

function existingSpriteExpressionMap(message: unknown): Record<string, string> {
  const expressions = parseRecord(parseRecord(isRecord(message) ? message.extra : null).spriteExpressions);
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(expressions)) {
    const expression = readString(value).trim();
    if (key.trim() && expression) normalized[key.trim()] = expression;
  }
  return normalized;
}

function mergeSpriteExpressionMap(
  existing: Record<string, string>,
  next: Record<string, string>,
): Record<string, string> {
  return { ...existing, ...next };
}

function lastUserMessageBeforeTarget(messages: JsonRecord[], target: JsonRecord | null): JsonRecord | null {
  const index = messageIndex(messages, target);
  const start = index >= 0 ? index - 1 : messages.length - 1;
  for (let i = start; i >= 0; i -= 1) {
    const message = messages[i]!;
    if (messageRole(message) === "user" && readString(message.id).trim()) return message;
  }
  return null;
}

function messageContent(message: unknown): string {
  return isRecord(message) ? readString(message.content) : "";
}

function requiredSpriteExpressionTargetIdsForTarget(
  chat: JsonRecord,
  messages: JsonRecord[],
  target: JsonRecord | null,
): string[] {
  const ids = requiredSpriteExpressionTargetIdsForMessage(target, chat);
  const personaId = readString(chat.personaId).trim();
  if (personaId && expressionAvatarsEnabled(chat) && messageRole(target) !== "user") {
    const personaTarget = lastUserMessageBeforeTarget(messages, target);
    if (readString(personaTarget?.id).trim()) ids.push(personaId);
  }
  return uniqueRequiredSpriteExpressionTargetIds(ids);
}

function spriteExpressionCompletionOptionsForTarget(
  chat: JsonRecord,
  messages: JsonRecord[],
  target: JsonRecord | null,
): SpriteExpressionCompletionOptions {
  const personaId = readString(chat.personaId).trim();
  const targetRole = messageRole(target);
  const targetText = messageContent(target);
  const personaSource =
    targetRole === "user" ? targetText : messageContent(lastUserMessageBeforeTarget(messages, target));
  const sourceTextByCharacterId = new Map<string, string>();
  if (personaId && personaSource.trim()) {
    sourceTextByCharacterId.set(personaId, personaSource);
  }
  return {
    defaultSourceText: targetText,
    sourceTextByCharacterId,
    personaCharacterIds: personaId ? new Set([personaId]) : undefined,
  };
}

export function spriteExpressionPatchesForTarget(args: {
  chat: JsonRecord;
  messages: JsonRecord[];
  target: JsonRecord | null;
  results: AgentResult[];
  availableSprites: AvailableSpriteCharacter[];
}): SpriteExpressionMessagePatch[] {
  const targetId = readString(args.target?.id).trim();
  if (!targetId) return [];

  const spriteExpressions = spriteExpressionsFromAgentResults(
    args.results,
    args.availableSprites,
    requiredSpriteExpressionTargetIdsForTarget(args.chat, args.messages, args.target),
    spriteExpressionCompletionOptionsForTarget(args.chat, args.messages, args.target),
  );
  if (!spriteExpressions || Object.keys(spriteExpressions).length === 0) return [];

  const personaId = readString(args.chat.personaId).trim();
  const targetRole = messageRole(args.target);
  const targetExpressions: Record<string, string> = {};
  const personaExpressions: Record<string, string> = {};

  for (const [ownerId, expression] of Object.entries(spriteExpressions)) {
    if (personaId && ownerId === personaId && targetRole !== "user") {
      personaExpressions[ownerId] = expression;
    } else {
      targetExpressions[ownerId] = expression;
    }
  }

  const patches: SpriteExpressionMessagePatch[] = [];
  if (Object.keys(targetExpressions).length > 0) {
    patches.push({
      messageId: targetId,
      spriteExpressions: mergeSpriteExpressionMap(existingSpriteExpressionMap(args.target), targetExpressions),
    });
  }

  if (Object.keys(personaExpressions).length > 0) {
    const personaTarget = targetRole === "user" ? args.target : lastUserMessageBeforeTarget(args.messages, args.target);
    const personaMessageId = readString(personaTarget?.id).trim();
    if (personaMessageId) {
      patches.push({
        messageId: personaMessageId,
        spriteExpressions: mergeSpriteExpressionMap(existingSpriteExpressionMap(personaTarget), personaExpressions),
      });
    }
  }

  return patches;
}

function mergeMessageExtraPatches(patches: MessageExtraPatchForGeneration[]): MessageExtraPatchForGeneration[] {
  const merged = new Map<string, Record<string, unknown>>();
  for (const patch of patches) {
    const messageId = patch.messageId.trim();
    if (!messageId || Object.keys(patch.patch).length === 0) continue;
    merged.set(messageId, { ...(merged.get(messageId) ?? {}), ...patch.patch });
  }
  return Array.from(merged.entries()).map(([messageId, patch]) => ({ messageId, patch }));
}

export async function patchMessageExtrasForGeneration(
  storage: Pick<StorageGateway, "getChatMessage" | "patchChatMessageExtra">,
  patches: MessageExtraPatchForGeneration[],
): Promise<unknown[]> {
  const mergedPatches = mergeMessageExtraPatches(patches);
  if (mergedPatches.length === 0) return [];

  const applied: Array<{
    messageId: string;
    originalValues: Map<string, { hadKey: boolean; value: unknown }>;
  }> = [];
  const updatedRows: unknown[] = [];
  try {
    for (const patch of mergedPatches) {
      const current = await storage.getChatMessage<JsonRecord>(patch.messageId, { fields: ["extra"] });
      if (!current) throw new Error(`Message ${patch.messageId} was not found`);

      const currentExtra = parseRecord(current.extra);
      const originalValues = new Map<string, { hadKey: boolean; value: unknown }>();
      for (const key of Object.keys(patch.patch)) {
        originalValues.set(key, {
          hadKey: Object.prototype.hasOwnProperty.call(currentExtra, key),
          value: currentExtra[key],
        });
      }

      updatedRows.push(await storage.patchChatMessageExtra(patch.messageId, patch.patch));
      applied.push({ messageId: patch.messageId, originalValues });
    }
    return updatedRows;
  } catch (error) {
    const rollbackErrors: unknown[] = [];
    for (let index = applied.length - 1; index >= 0; index -= 1) {
      const { messageId, originalValues } = applied[index]!;
      try {
        const rollbackPatch: Record<string, unknown> = {};
        const missingKeys: string[] = [];
        for (const [key, original] of originalValues) {
          if (original.hadKey) {
            rollbackPatch[key] = original.value;
          } else {
            missingKeys.push(key);
          }
        }
        if (Object.keys(rollbackPatch).length > 0) {
          await storage.patchChatMessageExtra(messageId, rollbackPatch);
        }
        if (missingKeys.length > 0) {
          throw new Error(
            `Message ${messageId} rollback cannot delete newly added extra key(s): ${missingKeys.join(", ")}`,
          );
        }
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }
    if (rollbackErrors.length > 0) {
      const rollbackFailure = new Error(
        "Message extra patch failed and rollback did not fully restore state",
      ) as Error & {
        cause?: unknown;
        rollbackErrors?: unknown[];
      };
      rollbackFailure.cause = error;
      rollbackFailure.rollbackErrors = rollbackErrors;
      throw rollbackFailure;
    }
    throw error;
  }
}

function assertVisibleGeneratedContent(
  content: string,
  attachments?: JsonRecord[],
  webResearchRequest?: Record<string, unknown> | null,
): void {
  if (content.trim() || (attachments?.length ?? 0) > 0 || webResearchRequest) return;
  throw new Error(
    "Generation produced no visible assistant response. Your message was kept; retry or adjust the provider.",
  );
}

const COMPLETE_OUTPUT_END_RE = /[.!?…。！？]["'”’)\]}»›]*$/;
const COMPLETE_SENTENCE_RE = /[.!?…。！？](?:["'”’)\]}»›]+)?(?=\s|$)/g;

function trimIncompleteModelEnding(content: string): string {
  const trailingWhitespace = content.match(/\s*$/)?.[0] ?? "";
  const body = content.trimEnd();
  if (!body || COMPLETE_OUTPUT_END_RE.test(body)) return content;

  let lastCompleteEnd = -1;
  for (const match of body.matchAll(COMPLETE_SENTENCE_RE)) {
    lastCompleteEnd = (match.index ?? 0) + match[0].length;
  }
  if (lastCompleteEnd <= 0) return content;

  const tail = body.slice(lastCompleteEnd).trim();
  if (!tail) return content;

  const tailWithoutCommands = tail
    .replace(/\[[^\]]+\]/g, "")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .trim();
  if (!tailWithoutCommands) return content;

  return body.slice(0, lastCompleteEnd).trimEnd() + trailingWhitespace;
}

function finalAssistantContent(input: StartGenerationInput, rawContent: string): string {
  // Delivery tags were for the call's voice, which has already spoken the streamed reply: the text keeps none.
  const content = input.voiceCallDeliveryTags === true ? stripDeliveryTags(rawContent) : rawContent;
  if (input.trimIncompleteModelOutput !== true || input.impersonate === true) return content;
  return trimIncompleteModelEnding(content);
}

const ROLEPLAY_QUALITY_AUDIT_TIMEOUT_MS = 8_000;
/** A wrong pronoun is rare and worth the wait; helper models often take 8 to 9 seconds on a long scene. */
const ROLEPLAY_PRONOUN_AUDIT_TIMEOUT_MS = 15_000;

interface AutomaticRoleplayQualityCorrectionResult {
  content: string;
  correction: RoleplayQualityCorrectionExtra | null;
}

function latestVisibleUserInput(messages: JsonRecord[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (hiddenFromAi(message) || readString(message.role).trim() !== "user") continue;
    const content = readString(message.content).trim();
    if (content) return content;
  }
  return "";
}

function latestVisibleUserInputForAssistantRegeneration(
  regenerationTarget: JsonRecord | null,
  messages: JsonRecord[],
): string {
  if (!regenerationTarget || isUserRegenerationTarget(regenerationTarget)) return "";
  return latestVisibleUserInput(messages);
}

function automaticRoleplayQualityCorrectionEnabled(chat: JsonRecord, input: StartGenerationInput): boolean {
  const mode = readString(chat.mode || chat.chatMode).trim();
  if (mode !== "roleplay" && mode !== "visual_novel") return false;
  if (input.impersonate === true) return false;
  return parseRecord(chat.metadata).automaticRoleplayQualityCorrection !== false;
}

function createRoleplayQualityAuditDeadline(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number,
): {
  signal: AbortSignal;
  dispose(): void;
} {
  const controller = new AbortController();
  const abortFromParent = () => controller.abort(parentSignal?.reason);
  if (parentSignal?.aborted) {
    abortFromParent();
  } else {
    parentSignal?.addEventListener("abort", abortFromParent, { once: true });
  }
  const timeout = setTimeout(
    () => controller.abort(new DOMException("Roleplay quality audit timed out.", "TimeoutError")),
    timeoutMs,
  );
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timeout);
      parentSignal?.removeEventListener("abort", abortFromParent);
    },
  };
}

async function applyAutomaticRoleplayQualityCorrection(args: {
  deps: GenerationEngineDeps;
  chat: JsonRecord;
  input: StartGenerationInput;
  runtimeInput: GenerationAgentRuntimeInput;
  agencyContract: string | null;
  content: string;
  signal?: AbortSignal;
}): Promise<AutomaticRoleplayQualityCorrectionResult> {
  const standardCorrectionEnabled = automaticRoleplayQualityCorrectionEnabled(args.chat, args.input);
  if (!standardCorrectionEnabled) {
    return { content: args.content, correction: null };
  }
  const analysis = analyzeRoleplayResponse({
    content: args.content,
    messages: args.runtimeInput.storedMessages,
    latestUserInput: latestVisibleUserInput(args.runtimeInput.storedMessages),
    personaName: args.runtimeInput.persona?.name ?? null,
    personaDescription: args.runtimeInput.persona?.description ?? null,
    characterNames: args.runtimeInput.characters.map((character) => character.name),
    selectedControls: parseRecord(args.chat.promptVariables),
    agencyContract: args.agencyContract,
  });
  const signals: RoleplayQualitySignal[] = analysis.signals;
  if (!analysis.shouldAudit) return { content: args.content, correction: null };
  const allowedReasons = roleplayQualityReasonsForSignals(signals);
  if (allowedReasons.length === 0) return { content: args.content, correction: null };

  const pronounFix = signals.some((entry) => entry.kind === "identity_contradiction");
  const deadline = createRoleplayQualityAuditDeadline(
    args.signal,
    pronounFix ? ROLEPLAY_PRONOUN_AUDIT_TIMEOUT_MS : ROLEPLAY_QUALITY_AUDIT_TIMEOUT_MS,
  );
  try {
    const result = await runFocusedRoleplayQualityAudit(
      {
        storage: args.deps.storage,
        llm: args.deps.llm,
        integrations: args.deps.integrations,
        visuals: args.deps.visuals,
      },
      { ...args.runtimeInput, signal: deadline.signal },
      {
        mainResponse: args.content,
        agencyContract: args.agencyContract,
        signals,
      },
    );
    throwIfAborted(args.signal);
    const repair = validateRoleplayQualityAudit(args.content, result, {
      allowedReasons,
      pronounFix,
    });
    if (!repair.changed || repair.evidence.length === 0) {
      return { content: args.content, correction: null };
    }
    return {
      content: repair.content,
      correction: {
        source: "focused_editor_audit",
        reasons: repair.reasons,
        evidence: repair.evidence,
        durationMs: repair.durationMs,
        originalContent: args.content,
        correctedContent: repair.content,
        edits: repair.edits,
      },
    };
  } catch {
    throwIfAborted(args.signal);
    return { content: args.content, correction: null };
  } finally {
    deadline.dispose();
  }
}

function normalizeCyoaChoices(value: unknown): CyoaChoice[] {
  const data = parseRecord(value);
  const rawChoices = Array.isArray(data.choices) ? data.choices : Array.isArray(value) ? value : [];
  return rawChoices
    .map((choice, index) => {
      const record = parseRecord(choice);
      const text = readString(record.text).trim();
      if (!text) return null;
      const label = readString(record.label).trim() || `Choice ${index + 1}`;
      return { label, text };
    })
    .filter((choice): choice is CyoaChoice => choice !== null);
}

function cyoaChoicesFromAgentResults(results: AgentResult[]): CyoaChoice[] | null {
  let choices: CyoaChoice[] | null = null;
  for (const result of results) {
    if (!result.success) continue;
    if (result.agentType !== "cyoa" && result.type !== "cyoa_choices") continue;
    const nextChoices = normalizeCyoaChoices(result.data);
    if (nextChoices.length > 0) choices = nextChoices;
  }
  return choices;
}

function normalizeContextInjections(value: unknown): AgentInjectionOverride[] {
  if (!Array.isArray(value)) return [];
  const retiredAgentTypes = new Set(["narrative-craft", "prose-guardian", "director", "secret-plot-driver"]);
  const injections: AgentInjectionOverride[] = [];
  for (const entry of value) {
    if (typeof entry === "string") continue;
    if (!isRecord(entry)) continue;
    const agentType = readString(entry.agentType).trim();
    const text = readString(entry.text).trim();
    if (!agentType || retiredAgentTypes.has(agentType) || !text) continue;
    const agentName = readString(entry.agentName).trim();
    injections.push({ agentType, ...(agentName ? { agentName } : {}), text });
  }
  return injections;
}

function mergeContextInjections(
  existing: unknown,
  updates: readonly AgentInjectionOverride[],
): AgentInjectionOverride[] {
  const merged = normalizeContextInjections(existing);
  const indexByAgentType = new Map(merged.map((injection, index) => [injection.agentType, index]));
  for (const update of updates) {
    const index = indexByAgentType.get(update.agentType);
    if (index == null) {
      indexByAgentType.set(update.agentType, merged.length);
      merged.push({ ...update });
    } else {
      merged[index] = { ...update };
    }
  }
  return merged;
}

function agentExtraFromResults(args: {
  results: AgentResult[];
  contextInjections?: AgentInjectionOverride[] | null;
  existingExtra?: unknown;
  mergeContextInjectionUpdates?: boolean;
}): Record<string, unknown> {
  const extra: Record<string, unknown> = {};
  const cyoaChoices = cyoaChoicesFromAgentResults(args.results);
  if (cyoaChoices?.length) extra.cyoaChoices = cyoaChoices;

  const contextInjections = normalizeContextInjections(args.contextInjections);
  if (contextInjections.length > 0) {
    extra.contextInjections = args.mergeContextInjectionUpdates
      ? mergeContextInjections(parseRecord(args.existingExtra).contextInjections, contextInjections)
      : contextInjections;
  }

  return extra;
}

/** Whether the user's latest message asks for a selfie, and if so that message, so the picture shows what they asked for. */
function selfieRequestOptions(
  latestUserInput: string,
  recentMessages: unknown,
): { pendingSelfieIntent: boolean; selfieRequest?: string } {
  const pendingSelfieIntent = detectConversationSelfieRequestIntent({ latestUserInput, recentMessages });
  return pendingSelfieIntent ? { pendingSelfieIntent, selfieRequest: latestUserInput } : { pendingSelfieIntent };
}

function textsFirstPhotoOf(input: StartGenerationInput): "send" | "withhold" | undefined {
  return input.textsFirstPhoto === "send" || input.textsFirstPhoto === "withhold" ? input.textsFirstPhoto : undefined;
}

/**
 * Conversation media for this reply, decided once before the prompt: whether a character texting first sends a
 * photo (`textsFirstPhoto`), and whether this reply goes out as a voice note (`voiceNote`). Prompt assembly, the
 * [selfie] command and the save all read the result. Callers can't set either: only this decides them.
 */
async function withMediaDecisions(
  deps: GenerationEngineDeps,
  chat: JsonRecord,
  input: StartGenerationInput,
): Promise<StartGenerationInput> {
  const { textsFirstPhoto: _photo, voiceNote: _voice, ...rest } = input;
  const next = rest as StartGenerationInput;
  if (readString(chat.mode || chat.chatMode) !== "conversation") return next;
  if (next.impersonate === true || readString(next.continueMessageId).trim()) return next;
  if (readString(next.regenerateMessageId).trim()) return next;
  const textsFirst = next.textsFirst === true;
  const characterId = assistantMessageCharacterId(chat, next);
  if (!characterId) return textsFirst ? { ...next, textsFirstPhoto: "withhold" } : next;

  const mayVoice =
    voiceNoteFrequency(chat.metadata, characterId) !== "never" &&
    !!deps.integrations?.voiceNotes &&
    (await deps.integrations.voiceNotes.available().catch((error: unknown) => {
      console.warn("[generation] Text to Speech status unavailable; no voice note this reply", error);
      return false;
    }));
  if (!textsFirst && !mayVoice) return next;

  const listed = await deps.storage.listChatMessages<JsonRecord>(readString(chat.id), {
    limit: 40,
    fields: ["role", "extra"],
    fieldSelections: { extra: ["attachments"] },
  });
  const messages = Array.isArray(listed) ? listed : [];
  const textsFirstPhoto = textsFirst ? decideTextsFirstPhoto({ chat, characterId, messages }) : undefined;
  const voiceNote =
    mayVoice &&
    decideVoiceNote({
      chat,
      characterId,
      messages,
      textsFirst,
      sendsPhoto: textsFirstPhoto === "send",
      burstHasMedia: textsFirst && burstAlreadyHasMedia(messages),
    });
  return {
    ...next,
    ...(textsFirstPhoto ? { textsFirstPhoto } : {}),
    ...(voiceNote ? { voiceNote: "send" as const } : {}),
  };
}

/**
 * This reply as a voice note: its text spoken in the character's voice and kept with the chat. A reply that came
 * out too long or empty stays text; a Text to Speech failure leaves the text and says why.
 */
async function voiceNoteForReply(
  deps: GenerationEngineDeps,
  chat: JsonRecord,
  input: StartGenerationInput,
  characters: GenerationCharacterContext[],
  content: string,
): Promise<{ attachment: JsonRecord | null; events: GenerationEvent[] }> {
  if (input.voiceNote !== "send" || !deps.integrations?.voiceNotes) return { attachment: null, events: [] };
  const characterId = assistantMessageCharacterId(chat, input);
  const text = voiceNoteText(content);
  if (!characterId || !text) return { attachment: null, events: [] };
  const speaker = characters.find((character) => character.id === characterId)?.name ?? "";
  try {
    const file = await deps.integrations.voiceNotes.create({
      chatId: readString(chat.id),
      text,
      speaker,
      characterId,
    });
    return {
      attachment: buildVoiceNoteAttachment(file),
      events: [{ type: "voice_note", data: { characterId, characterName: speaker } }],
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      attachment: null,
      events: [{ type: "command_error", data: { command: "voice_note", error: `Voice note failed: ${reason}` } }],
    };
  }
}

function assistantMessageCharacterId(chat: JsonRecord, input: StartGenerationInput): string | null {
  const requestedCharacterId = readString(input.forCharacterId).trim();
  const chatCharacterIdList = activeCharacterIds(chat);
  const chatCharacterIds = new Set(chatCharacterIdList);
  return requestedCharacterId && (chatCharacterIds.size === 0 || chatCharacterIds.has(requestedCharacterId))
    ? requestedCharacterId
    : chatCharacterIdList.length === 1
      ? chatCharacterIdList[0]!
      : null;
}

/**
 * The user message version a Conversation reply answers: the active swipe of the user message directly before
 * the reply. Null when the reply doesn't directly follow a user message (texting first, a second group reply).
 */
function answeredUserVersion(chat: JsonRecord, messages: JsonRecord[]): { messageId: string; index: number } | null {
  if (readString(chat.mode || chat.chatMode) !== "conversation") return null;
  const latest = [...messages].reverse().find((message) => readString(message.role) !== "system");
  if (!latest || readString(latest.role) !== "user") return null;
  const messageId = readString(latest.id).trim();
  if (!messageId || messageId.startsWith("dry-run-")) return null;
  const index = Number(latest.activeSwipeIndex ?? 0);
  return { messageId, index: Number.isInteger(index) && index >= 0 ? index : 0 };
}

/**
 * The user message a Conversation reply answers, for the character's [react: ...] tapback: the latest user
 * message, unless this character has already replied after it (texting again later reacts to nothing).
 */
function conversationReactionTarget(
  chat: JsonRecord,
  input: StartGenerationInput,
  messages: JsonRecord[],
): { messageId: string; reactorId: string } | null {
  if (readString(chat.mode || chat.chatMode) !== "conversation") return null;
  const reactorId = assistantMessageCharacterId(chat, input);
  if (!reactorId) return null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    const role = readString(message.role);
    if (role === "assistant" && readString(message.characterId) === reactorId) return null;
    if (role === "user") {
      const messageId = readString(message.id).trim();
      return messageId ? { messageId, reactorId } : null;
    }
  }
  return null;
}

async function saveAssistantMessage(args: {
  storage: StorageGateway;
  chat: JsonRecord;
  characters: GenerationCharacterContext[];
  input: StartGenerationInput;
  connection: JsonRecord;
  llm: LlmGateway;
  content: string;
  thinking?: string | null;
  agentResults: AgentResult[];
  noteCount: number;
  chatSummaryFingerprint: string | null;
  attachments?: JsonRecord[];
  usage?: unknown;
  providerMetadata?: unknown;
  promptSnapshot?: MainGenerationPromptSnapshot | null;
  spriteExpressions?: Record<string, string> | null;
  contextInjections?: AgentInjectionOverride[] | null;
  existingExtra?: unknown;
  regenerationTarget?: JsonRecord | null;
  webResearchRequest?: Record<string, unknown> | null;
  clearWebResearchRequest?: boolean;
  webResearchSources?: Array<{ title: string; url: string }> | null;
  roleplayQualityCorrection?: RoleplayQualityCorrectionExtra | null;
  generationInterrupted?: {
    reason: "idle_timeout" | "incomplete_stream" | "length" | "transport";
    message: string;
  } | null;
  /** This turn's held post-reply-agents job; the reply carries it until the turn marks it done. */
  postReplyAgentsTurnId?: string | null;
  /** Which version (swipe) of the user's message this reply answers, so switching versions can switch replies. */
  answersUserVersion?: { messageId: string; index: number } | null;
}): Promise<unknown | null> {
  const regenerateMessageId = readString(args.input.regenerateMessageId).trim();
  const regenerationTargetRole = readString(args.regenerationTarget?.role).trim();
  const generationReplay = buildGenerationReplay(args.input);
  const content = args.content;
  assertVisibleGeneratedContent(content, args.attachments, args.webResearchRequest);
  const thinking = collapseExcessBlankLines(readString(args.thinking).trim());
  const providerMetadata = args.input.impersonate === true ? null : providerMetadataRecord(args.providerMetadata);
  const continueMessageId = readString(args.input.continueMessageId).trim();
  if (continueMessageId) {
    return saveContinuedMessage({
      storage: args.storage,
      messageId: continueMessageId,
      content,
      savedExtra: args.input.savedExtra,
      providerMetadata,
    });
  }
  const promptSnapshot = buildSavedGenerationPromptSnapshot({
    connection: args.connection,
    promptSnapshot: args.promptSnapshot,
    usage: args.usage,
  });
  const agentExtra = {
    ...agentExtraFromResults({
      results: args.agentResults,
      contextInjections: args.contextInjections,
      existingExtra: regenerateMessageId ? args.existingExtra : undefined,
      mergeContextInjectionUpdates: !!regenerateMessageId,
    }),
    ...(args.webResearchRequest ? { characterWebResearchRequest: args.webResearchRequest } : {}),
    ...(args.clearWebResearchRequest ? { characterWebResearchRequest: null } : {}),
    ...(args.webResearchSources?.length ? { characterWebResearchSources: args.webResearchSources } : {}),
    ...(args.roleplayQualityCorrection !== undefined
      ? { roleplayQualityCorrection: args.roleplayQualityCorrection }
      : {}),
    ...(args.generationInterrupted !== undefined || regenerateMessageId
      ? { generationInterrupted: args.generationInterrupted ?? null }
      : {}),
    ...(args.postReplyAgentsTurnId
      ? { postReplyAgents: postReplyAgentsMarker(args.postReplyAgentsTurnId, "pending") }
      : {}),
    ...(args.answersUserVersion ? { answersUserVersion: args.answersUserVersion } : {}),
  };
  const generationInfo = {
    connectionId: readString(args.connection.id) || null,
    model: readString(args.connection.model) || null,
    agentResults: args.agentResults.length,
    notes: args.noteCount,
    usage: args.usage ?? null,
    turnUsage: buildGenerationTurnUsage(args.usage, args.agentResults),
  };

  if (args.input.impersonate === true) {
    if (regenerateMessageId) {
      return saveRegeneratedMessage({
        storage: args.storage,
        chatId: args.input.chatId,
        messageId: regenerateMessageId,
        content,
        characterId: null,
        thinking: thinking || undefined,
        generationReplay,
        savedExtra: args.input.savedExtra,
        chatSummaryFingerprint: args.chatSummaryFingerprint,
        promptSnapshot,
        providerMetadata,
        spriteExpressions: args.spriteExpressions,
        agentExtra,
      });
    }

    return args.storage.createChatMessage(args.input.chatId, {
      role: "user",
      characterId: null,
      content,
      extra: {
        ...args.input.savedExtra,
        isGenerated: true,
        ...(thinking ? { thinking } : {}),
        ...(generationReplay ? { generationReplay } : {}),
        ...(args.spriteExpressions ? { spriteExpressions: args.spriteExpressions } : {}),
        ...agentExtra,
        ...(promptSnapshot
          ? {
              generationPromptSnapshot: promptSnapshot,
            }
          : {}),
        chatSummaryFingerprint: args.chatSummaryFingerprint,
      },
    });
  }

  if (regenerateMessageId && regenerationTargetRole === "user") {
    return saveRegeneratedMessage({
      storage: args.storage,
      chatId: args.input.chatId,
      messageId: regenerateMessageId,
      content,
      characterId: null,
      thinking: thinking || undefined,
      generationReplay,
      savedExtra: args.input.savedExtra,
      chatSummaryFingerprint: args.chatSummaryFingerprint,
      promptSnapshot,
      providerMetadata,
      spriteExpressions: args.spriteExpressions,
      agentExtra,
    });
  }

  if (regenerateMessageId) {
    const characterId = assistantMessageCharacterId(args.chat, args.input);
    return saveRegeneratedMessage({
      storage: args.storage,
      chatId: args.input.chatId,
      messageId: regenerateMessageId,
      content,
      attachments: args.attachments,
      ...(characterId ? { characterId } : {}),
      thinking: thinking || undefined,
      generationReplay,
      savedExtra: args.input.savedExtra,
      chatSummaryFingerprint: args.chatSummaryFingerprint,
      promptSnapshot,
      providerMetadata,
      spriteExpressions: args.spriteExpressions,
      agentExtra,
      generationInfo,
    });
  }

  const characterId = assistantMessageCharacterId(args.chat, args.input);
  const saved = await args.storage.createChatMessage(args.input.chatId, {
    role: "assistant",
    characterId,
    content,
    extra: {
      ...args.input.savedExtra,
      ...(args.attachments?.length ? { attachments: args.attachments } : {}),
      ...(thinking ? { thinking } : {}),
      ...(providerMetadata ? { providerMetadata } : {}),
      ...(generationReplay ? { generationReplay } : {}),
      ...(args.spriteExpressions ? { spriteExpressions: args.spriteExpressions } : {}),
      ...agentExtra,
      ...(promptSnapshot
        ? {
            generationPromptSnapshot: promptSnapshot,
          }
        : {}),
      chatSummaryFingerprint: args.chatSummaryFingerprint,
    },
    generationInfo,
  });
  return saved;
}

/**
 * Appends a reply to the displayed version of the message it continues, in one message update the runtime also
 * writes into that version. The version keeps its other extra; the stop reason is the continuation's.
 */
async function saveContinuedMessage(args: {
  storage: StorageGateway;
  messageId: string;
  content: string;
  savedExtra?: Record<string, unknown>;
  providerMetadata: Record<string, unknown> | null;
}): Promise<unknown> {
  const message = await args.storage.getChatMessage<JsonRecord>(args.messageId);
  if (!isRecord(message)) throw new Error("The message to continue is no longer in this chat.");
  const { providerMetadata: _continued, ...extra } = parseRecord(message.extra);
  return args.storage.updateChatMessage(args.messageId, {
    content: joinContinuation(readString(message.content), args.content),
    extra: {
      ...extra,
      ...args.savedExtra,
      ...(args.providerMetadata ? { providerMetadata: args.providerMetadata } : {}),
    },
  });
}

async function saveRegeneratedMessage(args: {
  storage: StorageGateway;
  chatId: string;
  messageId: string;
  content: string;
  characterId?: string | null;
  thinking?: string | null;
  generationReplay: GenerationReplay | null;
  savedExtra?: Record<string, unknown>;
  chatSummaryFingerprint: string | null;
  promptSnapshot: GenerationPromptSnapshot | null;
  providerMetadata?: Record<string, unknown> | null;
  spriteExpressions?: Record<string, string> | null;
  agentExtra?: Record<string, unknown> | null;
  generationInfo?: Record<string, unknown> | null;
  /** Images the reply sent (a selfie); they belong to this swipe like they belong to a new message. */
  attachments?: JsonRecord[] | null;
}): Promise<unknown | null> {
  const attachmentExtra = args.attachments?.length ? { attachments: args.attachments } : {};
  const engineSwipeExtra = swipeScopedGenerationExtra({
    generationReplay: args.generationReplay,
    chatSummaryFingerprint: args.chatSummaryFingerprint,
    thinking: args.thinking,
    promptSnapshot: args.promptSnapshot,
    providerMetadata: args.providerMetadata,
    spriteExpressions: args.spriteExpressions,
    agentExtra: args.agentExtra,
    generationInfo: args.generationInfo,
  });
  const swipeExtra = { ...args.savedExtra, ...engineSwipeExtra, ...attachmentExtra };
  await args.storage.addChatMessageSwipe(
    args.chatId,
    args.messageId,
    args.content,
    swipeOptionsWithCharacterId(swipeExtra, args),
  );
  const extraPatch = generationReplayExtraPatch({
    generationReplay: args.generationReplay,
    chatSummaryFingerprint: args.chatSummaryFingerprint,
    thinking: args.thinking,
    promptSnapshot: args.promptSnapshot,
    providerMetadata: args.providerMetadata,
    spriteExpressions: args.spriteExpressions,
    agentExtra: args.agentExtra,
    generationInfo: args.generationInfo,
  });
  return args.storage.patchChatMessageExtra(args.messageId, { ...args.savedExtra, ...extraPatch, ...attachmentExtra });
}

function swipeOptionsWithCharacterId(
  extra: Record<string, unknown>,
  args: { characterId?: string | null },
): AddChatMessageSwipeOptions {
  const options: AddChatMessageSwipeOptions = { extra };
  if (Object.prototype.hasOwnProperty.call(args, "characterId")) {
    options.characterId = args.characterId ?? null;
  }
  return options;
}

function swipeScopedGenerationExtra(args: {
  generationReplay: GenerationReplay | null;
  chatSummaryFingerprint: string | null;
  thinking?: string | null;
  promptSnapshot?: GenerationPromptSnapshot | null;
  providerMetadata?: Record<string, unknown> | null;
  spriteExpressions?: Record<string, string> | null;
  agentExtra?: Record<string, unknown> | null;
  generationInfo?: Record<string, unknown> | null;
}): Record<string, unknown> {
  const extra: Record<string, unknown> = {};
  if (args.generationReplay) extra.generationReplay = args.generationReplay;
  extra.chatSummaryFingerprint = args.chatSummaryFingerprint;
  const trimmedThinking = collapseExcessBlankLines(readString(args.thinking).trim());
  if (trimmedThinking) extra.thinking = trimmedThinking;
  if (args.providerMetadata && Object.keys(args.providerMetadata).length > 0) {
    extra.providerMetadata = args.providerMetadata;
  }
  if (args.spriteExpressions && Object.keys(args.spriteExpressions).length > 0) {
    extra.spriteExpressions = args.spriteExpressions;
  }
  if (args.agentExtra) Object.assign(extra, args.agentExtra);
  if (args.generationInfo) extra.generationInfo = args.generationInfo;
  if (args.promptSnapshot) extra.generationPromptSnapshot = args.promptSnapshot;
  return extra;
}

function generationReplayExtraPatch(args: {
  generationReplay: GenerationReplay | null;
  chatSummaryFingerprint: string | null;
  thinking?: string | null;
  promptSnapshot?: GenerationPromptSnapshot | null;
  providerMetadata?: Record<string, unknown> | null;
  spriteExpressions?: Record<string, string> | null;
  agentExtra?: Record<string, unknown> | null;
  generationInfo?: Record<string, unknown> | null;
}): Record<string, unknown> {
  const extraPatch: Record<string, unknown> = {};
  if (args.generationReplay) extraPatch.generationReplay = args.generationReplay;
  extraPatch.chatSummaryFingerprint = args.chatSummaryFingerprint;
  const trimmedThinking = collapseExcessBlankLines(readString(args.thinking).trim());
  if (trimmedThinking) extraPatch.thinking = trimmedThinking;
  if (args.providerMetadata && Object.keys(args.providerMetadata).length > 0) {
    extraPatch.providerMetadata = args.providerMetadata;
  }
  if (args.spriteExpressions && Object.keys(args.spriteExpressions).length > 0) {
    extraPatch.spriteExpressions = args.spriteExpressions;
  }
  if (args.agentExtra) Object.assign(extraPatch, args.agentExtra);
  if (args.generationInfo) extraPatch.generationInfo = args.generationInfo;
  if (args.promptSnapshot) {
    extraPatch.generationPromptSnapshot = args.promptSnapshot;
  }
  return extraPatch;
}

function savedGenerationEventType(
  input: StartGenerationInput,
  regenerationTarget?: JsonRecord | null,
): "assistant_message" | "user_message" {
  if (input.impersonate === true || isUserRegenerationTarget(regenerationTarget ?? null)) return "user_message";
  return "assistant_message";
}

function savedGenerationEventData(saved: unknown): unknown {
  if (!isRecord(saved)) return saved;
  const { swipes: _swipes, ...withoutSwipes } = saved;
  const extra = parseRecord(withoutSwipes.extra);
  const { generationPromptSnapshotsBySwipe: _generationPromptSnapshotsBySwipe, ...timelineExtra } = extra;
  return { ...withoutSwipes, extra: timelineExtra };
}

/**
 * Mutable sink the streaming loop fills with the accumulated turn so the caller
 * can recover the partial assistant text after an abort. The loop writes these
 * fields in a `finally`, so they are populated even when the stream throws an
 * `AbortError` before returning.
 */
interface StreamPartialSink {
  content: string;
  thinking: string;
  usage: unknown;
  providerMetadata: unknown;
  promptSnapshot: MainGenerationPromptSnapshot | null;
}

/**
 * Persist whatever the model has already produced when a Stop or known stream
 * interruption ends the turn (any failure with `keepStreamedTextOnFailure`).
 * Returns the saved row (so the caller can emit an `assistant_message` event
 * for it) or null when there is nothing worth saving.
 */
async function persistPartialOnFailure(args: {
  deps: GenerationEngineDeps;
  chat: JsonRecord;
  characters: GenerationCharacterContext[];
  input: StartGenerationInput;
  connection: JsonRecord;
  llm: LlmGateway;
  partial: StreamPartialSink;
  chatSummaryFingerprint: string | null;
  signal: AbortSignal | undefined;
  cause: unknown;
  existingExtra?: unknown;
  regenerationTarget?: JsonRecord | null;
}): Promise<unknown | null> {
  const interruption = generationInterruption(args.cause);
  if (!args.signal?.aborted && !interruption && args.input.keepStreamedTextOnFailure !== true) return null;
  if (!args.partial.content.trim()) return null;
  try {
    const saved = await saveAssistantMessage({
      storage: args.deps.storage,
      chat: args.chat,
      characters: args.characters,
      input: args.input,
      connection: args.connection,
      llm: args.deps.llm,
      content: args.partial.content,
      thinking: args.partial.thinking,
      agentResults: [],
      noteCount: 0,
      chatSummaryFingerprint: args.chatSummaryFingerprint,
      usage: args.partial.usage,
      providerMetadata: args.partial.providerMetadata,
      promptSnapshot: args.partial.promptSnapshot,
      existingExtra: args.existingExtra,
      regenerationTarget: args.regenerationTarget,
      generationInterrupted: interruption,
    });
    if (saved && typeof args.cause === "object" && args.cause !== null) failuresWithSavedPartial.add(args.cause);
    return saved;
  } catch (saveError) {
    if (args.input.keepStreamedTextOnFailure !== true || args.signal?.aborted) return null;
    throw partialNotSavedError(args.cause, saveError);
  }
}

/** Failures whose text so far the engine saved as the reply, before passing the failure on. */
const failuresWithSavedPartial = new WeakSet<object>();

/**
 * True when the engine saved the text received before this failure as the reply. A failure without it, after a reply
 * was saved, came from the work that runs after a whole reply (agents, trackers, illustrations).
 */
export function isFailureWithSavedPartial(error: unknown): boolean {
  return typeof error === "object" && error !== null && failuresWithSavedPartial.has(error);
}

/** The caller asked to keep the streamed text, so losing it must be said, along with why the reply stopped. */
function partialNotSavedError(cause: unknown, saveError: unknown): Error & { code: string; cause: unknown } {
  const stopped = readString(parseRecord(cause).message).trim() || "The reply stopped early.";
  const notSaved = readString(parseRecord(saveError).message).trim() || "unknown storage error";
  return Object.assign(new Error(`${stopped} The text received so far could not be saved (${notSaved}).`), {
    code: "generation_partial_not_saved",
    cause,
    details: { saveError: notSaved },
  });
}

function generationInterruption(cause: unknown): {
  reason: "idle_timeout" | "incomplete_stream" | "length" | "transport";
  message: string;
} | null {
  const error = parseRecord(cause);
  const details = parseRecord(error.details);
  const code = readString(error.code || details.code).trim();
  if (code === "remote_runtime_stream_timeout") {
    return { reason: "idle_timeout", message: "Generation interrupted" };
  }
  if (code === "llm_stream_incomplete") {
    return { reason: "incomplete_stream", message: "Generation interrupted" };
  }
  if (code === "llm_stream_length") {
    return { reason: "length", message: "Generation interrupted" };
  }
  if (code === "llm_stream_error" || code === "remote_runtime_unreachable") {
    return { reason: "transport", message: "Generation interrupted" };
  }
  return null;
}

function incompleteFinishReason(providerMetadata: unknown): string | null {
  const metadata = parseRecord(providerMetadata);
  const reason = readString(metadata.finishReason ?? metadata.finish_reason)
    .trim()
    .toLowerCase();
  return reason === "length" || reason === "max_tokens" ? reason : null;
}

function messageId(saved: unknown): string | null {
  return isRecord(saved) ? readString(saved.id) || null : null;
}

function savedMessageExtra(saved: unknown): JsonRecord {
  return isRecord(saved) ? parseRecord(saved.extra) : {};
}

function savedMessageAttachments(saved: unknown): JsonRecord[] {
  const attachments = savedMessageExtra(saved).attachments;
  if (!Array.isArray(attachments)) return [];
  return attachments.filter((attachment): attachment is JsonRecord => isRecord(attachment));
}

async function patchSavedMessageAgentExtra(args: {
  storage: StorageGateway;
  chat: JsonRecord;
  storedMessages: JsonRecord[];
  saved: unknown;
  results: AgentResult[];
  contextInjections?: AgentInjectionOverride[] | null;
  availableSprites: AvailableSpriteCharacter[];
}): Promise<unknown[]> {
  const id = messageId(args.saved);
  if (!id) return [];
  const target = isRecord(args.saved) ? args.saved : null;
  const existingExtra = savedMessageExtra(args.saved);
  const extraPatch = agentExtraFromResults({
    results: args.results,
    contextInjections: args.contextInjections,
    existingExtra,
    mergeContextInjectionUpdates: true,
  });
  const spriteExpressionPatches = spriteExpressionPatchesForTarget({
    chat: args.chat,
    messages: args.storedMessages,
    target,
    results: args.results,
    availableSprites: args.availableSprites,
  });
  const targetSpritePatch = spriteExpressionPatches.find((patch) => patch.messageId === id);
  if (targetSpritePatch) {
    extraPatch.spriteExpressions = targetSpritePatch.spriteExpressions;
  }
  const messageExtraPatches: MessageExtraPatchForGeneration[] = [];
  if (Object.keys(extraPatch).length > 0) {
    messageExtraPatches.push({ messageId: id, patch: extraPatch });
  }
  for (const patch of spriteExpressionPatches) {
    if (patch.messageId === id) continue;
    messageExtraPatches.push({ messageId: patch.messageId, patch: { spriteExpressions: patch.spriteExpressions } });
  }
  return patchMessageExtrasForGeneration(args.storage, messageExtraPatches);
}

async function appendSavedMessageAttachments(args: {
  storage: StorageGateway;
  saved: unknown;
  attachments: JsonRecord[];
}): Promise<unknown | null> {
  const id = messageId(args.saved);
  if (!id || args.attachments.length === 0) return null;
  return args.storage.patchChatMessageExtra(id, {
    attachments: [...savedMessageAttachments(args.saved), ...args.attachments],
  });
}

async function persistAgentMessageExtraForTarget(
  storage: StorageGateway,
  chat: JsonRecord,
  storedMessages: JsonRecord[],
  target: JsonRecord | null,
  results: AgentResult[],
  contextInjections: AgentInjectionOverride[] | null,
  availableSprites: AvailableSpriteCharacter[],
): Promise<unknown[]> {
  const messageId = readString(target?.id).trim();
  if (!messageId) return [];
  const extraPatch = agentExtraFromResults({
    results,
    contextInjections,
    existingExtra: target?.extra,
    mergeContextInjectionUpdates: true,
  });

  const spriteExpressionPatches = spriteExpressionPatchesForTarget({
    chat,
    messages: storedMessages,
    target,
    results,
    availableSprites,
  });
  const targetSpritePatch = spriteExpressionPatches.find((patch) => patch.messageId === messageId);
  if (targetSpritePatch) {
    extraPatch.spriteExpressions = targetSpritePatch.spriteExpressions;
  }
  const messageExtraPatches: MessageExtraPatchForGeneration[] = [];
  if (Object.keys(extraPatch).length > 0) {
    messageExtraPatches.push({ messageId, patch: extraPatch });
  }
  for (const patch of spriteExpressionPatches) {
    if (patch.messageId === messageId) continue;
    messageExtraPatches.push({ messageId: patch.messageId, patch: { spriteExpressions: patch.spriteExpressions } });
  }
  return patchMessageExtrasForGeneration(storage, messageExtraPatches);
}

function targetAssistantMessage(messages: JsonRecord[], options: Record<string, unknown> = {}): JsonRecord | null {
  const requestedId = readString(options.forMessageId).trim();
  if (requestedId) {
    return messages.find((message) => readString(message.id) === requestedId) ?? null;
  }
  return [...messages].reverse().find((message) => readString(message.role) === "assistant") ?? null;
}

function messageIndex(messages: JsonRecord[], target: JsonRecord | null): number {
  const id = readString(target?.id).trim();
  if (!id) return -1;
  return messages.findIndex((message) => readString(message.id).trim() === id);
}

function messagesBeforeTarget(messages: JsonRecord[], target: JsonRecord | null): JsonRecord[] {
  const index = messageIndex(messages, target);
  return index >= 0 ? messages.slice(0, index) : messages;
}

function positiveInteger(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.trunc(value));
}

function nonNegativeInteger(value: unknown, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.trunc(value));
}

function lorebookKeeperReadBehind(chat: JsonRecord): number {
  return nonNegativeInteger(parseRecord(chat.metadata).lorebookKeeperReadBehindMessages, 0);
}

function agentType(agent: JsonRecord): string {
  return readString(agent.type || agent.agentType).trim();
}

function agentSettings(agent: JsonRecord): JsonRecord {
  return parseRecord(agent.settings);
}

function lorebookKeeperRunInterval(agent: JsonRecord | null): number {
  return positiveInteger(agent ? agentSettings(agent).runInterval : null, DEFAULT_LOREBOOK_KEEPER_RUN_INTERVAL);
}

function chatActiveAgentIds(chat: JsonRecord): Set<string> {
  return enabledChatAgentIdSet(parseRecord(chat.metadata), readString(chat.mode || chat.chatMode).trim());
}

function chatHasLorebookKeeperEnabled(chat: JsonRecord, agent: JsonRecord): boolean {
  if (agentType(agent) !== LOREBOOK_KEEPER_AGENT_TYPE) return false;
  const activeAgentIds = chatActiveAgentIds(chat);
  if (activeAgentIds.size > 0) {
    const id = readString(agent.id).trim();
    return activeAgentIds.has(LOREBOOK_KEEPER_AGENT_TYPE) || (id ? activeAgentIds.has(id) : false);
  }
  return false;
}

async function lorebookKeeperAgent(storage: StorageGateway, chat: JsonRecord): Promise<JsonRecord | null> {
  const agents = await storage.list<JsonRecord>("agents").catch(() => []);
  const persisted = agents.find((agent) => chatHasLorebookKeeperEnabled(chat, agent)) ?? null;
  if (persisted) return persisted;
  const activeAgentIds = chatActiveAgentIds(chat);
  if (activeAgentIds.has(LOREBOOK_KEEPER_AGENT_TYPE)) {
    return buildBuiltInAgentFallback(LOREBOOK_KEEPER_AGENT_TYPE, { allowDisabled: true });
  }
  return null;
}

async function successfulLorebookKeeperMessageIds(
  storage: StorageGateway,
  chatId: string,
  candidateMessageIds: string[],
): Promise<Set<string>> {
  const messageIds = Array.from(new Set(candidateMessageIds.map((id) => id.trim()).filter(Boolean)));
  if (messageIds.length === 0) return new Set();
  const runs = await storage
    .list<JsonRecord>("agent-runs", {
      whereIn: { field: "messageId", values: messageIds },
      fields: LOREBOOK_KEEPER_RUN_SCAN_FIELDS,
    })
    .catch(() => []);
  return new Set(
    runs
      .filter((run) => readString(run.chatId || run.chat_id).trim() === chatId)
      .filter((run) => {
        const type = readString(run.agentType || run.agent_type || run.type).trim();
        const configId = readString(run.agentConfigId || run.agent_config_id).trim();
        return type === LOREBOOK_KEEPER_AGENT_TYPE || configId === `builtin:${LOREBOOK_KEEPER_AGENT_TYPE}`;
      })
      .filter((run) => boolish(run.success, false))
      .map((run) => readString(run.messageId || run.message_id).trim())
      .filter(Boolean),
  );
}

function lorebookKeeperBackfillMessageScanLimit(options: { readBehind: number; runInterval: number }): number {
  return options.readBehind + options.runInterval * MAX_LOREBOOK_KEEPER_BACKFILL_CANDIDATES;
}

interface LorebookKeeperTarget {
  message: JsonRecord;
}

function lorebookKeeperBackfillTargets(
  storedMessages: JsonRecord[],
  processedMessageIds: Set<string>,
  options: { readBehind: number; runInterval: number },
): LorebookKeeperTarget[] {
  const assistantMessages = storedMessages
    .filter((message) => !hiddenFromAi(message))
    .filter((message) => readString(message.role).trim() === "assistant")
    .filter((message) => {
      if (!readString(message.id).trim()) return false;
      if (!Object.prototype.hasOwnProperty.call(message, "content")) return true;
      return !!readString(message.content).trim();
    });
  const eligibleCount = Math.max(0, assistantMessages.length - options.readBehind);
  const targets: LorebookKeeperTarget[] = [];

  for (let ordinal = options.runInterval; ordinal <= eligibleCount; ordinal += options.runInterval) {
    const message = assistantMessages[ordinal - 1]!;
    const id = readString(message.id).trim();
    if (processedMessageIds.has(id)) continue;
    targets.push({ message });
  }

  return targets;
}

function isLorebookKeeperBackfill(input: RetryAgentsInput): boolean {
  return (
    input.options?.lorebookKeeperBackfill === true &&
    Array.isArray(input.agentTypes) &&
    input.agentTypes.some((type) => readString(type).trim() === LOREBOOK_KEEPER_AGENT_TYPE)
  );
}

function retryBypassesCustomAgentActivation(input: RetryAgentsInput): boolean {
  return boolish(parseRecord(input.options).bypassActivation, false);
}

async function commitVisibleTrackerSnapshotSafely(
  storage: StorageGateway,
  chatId: string,
  messages: JsonRecord[],
): Promise<void> {
  try {
    await commitTrackerSnapshotForTarget(storage, chatId, resolveVisibleTrackerStateAnchor(messages));
  } catch (error) {
    console.warn("[generation] tracker snapshot commit failed", error);
  }
}

async function selectGenerationTrackerBaseline(
  storage: StorageGateway,
  chatId: string,
  input: StartGenerationInput,
  prepared: PreparedUserInput,
  storedMessages: JsonRecord[],
): Promise<TrackerState | null> {
  const regenerateMessageId = readString(input.regenerateMessageId).trim();
  const visibleAnchor = regenerateMessageId
    ? resolveRegenerationTrackerStateAnchor(storedMessages, regenerateMessageId)
    : resolveVisibleTrackerStateAnchor(storedMessages);
  return selectTrackerSnapshotForGeneration(storage, chatId, {
    preferLatestVisible: shouldPreferLatestVisibleTrackerState({
      attachments: prepared.attachments,
      impersonate: input.impersonate,
      regenerateMessageId,
      userMessage: inputUserMessage(input),
    }),
    visibleAnchor,
    excludeMessageId: regenerateMessageId || null,
    fallbackTargets:
      resolveRegenerationTrackerStateFallbackMessageIds(storedMessages, regenerateMessageId) ??
      resolveVisibleTrackerStateFallbackMessageIds(storedMessages),
  });
}

async function runGenerationAgentsForTarget(args: {
  deps: GenerationEngineDeps;
  input: RetryAgentsInput;
  chat: JsonRecord;
  connection: JsonRecord;
  storedMessages: JsonRecord[];
  target: JsonRecord | null;
  agentTypes: Set<string>;
  signal?: AbortSignal;
  /** Re-run the helpers of a turn that never ran them, as that automatic turn would have. */
  postReplyRecovery?: { regeneration: boolean };
}): Promise<{ results: AgentResult[]; events: GenerationEvent[] }> {
  const { deps, input, chat, connection, storedMessages, target, agentTypes, signal, postReplyRecovery } = args;
  const chatId = readString(input.chatId).trim();
  const targetTrackerTarget = trackerSnapshotTargetFromMessage(target);
  const trackerReadContext = await createTrackerSnapshotReadContext(deps.storage, chatId);
  const retryBaseline = await selectTrackerSnapshotForGeneration(
    deps.storage,
    chatId,
    {
      preferLatestVisible: true,
      visibleAnchor: targetTrackerTarget,
      excludeMessageId: targetTrackerTarget?.messageId ?? null,
      fallbackTargets: resolveRegenerationTrackerStateFallbackMessageIds(
        storedMessages,
        targetTrackerTarget?.messageId,
      ),
    },
    trackerReadContext,
  );
  const targetSnapshot = await getTrackerSnapshotForTarget(
    deps.storage,
    chatId,
    targetTrackerTarget,
    trackerReadContext,
  );
  const chatForAgents =
    (targetSnapshot ?? retryBaseline) ? { ...chat, gameState: targetSnapshot ?? retryBaseline } : chat;
  const contextMessages = messagesBeforeTarget(storedMessages, target);
  const embeddingConfiguration = await resolveEffectiveEmbeddingConfiguration(deps.storage, chatForAgents, connection);
  const embeddingSource = generationEmbeddingSource(deps.llm, embeddingConfiguration);
  const assembly = await assembleGenerationPrompt(deps.storage, {
    chat: chatForAgents,
    storedMessages: contextMessages,
    connection,
    request: input,
    latestUserInput: "",
    embeddingSource,
    semanticConnectionId: embeddingConfiguration.available ? embeddingConfiguration.semanticConnectionId : null,
    visuals: deps.visuals,
    persistPromptVariables: true,
  });
  const results: AgentResult[] = [];
  // A recovery counts run intervals over the messages its turn saw: everything before the reply, plus
  // the reply being replaced when the turn was a regeneration.
  const recoveryRegenerates = postReplyRecovery?.regeneration === true && target !== null;
  const runtime = await createGenerationAgentRuntime(
    { storage: deps.storage, llm: deps.llm, integrations: deps.integrations, visuals: deps.visuals },
    {
      chat: chatForAgents,
      connection,
      storedMessages: contextMessages,
      cadenceMessages: postReplyRecovery
        ? recoveryRegenerates
          ? [...contextMessages, target]
          : contextMessages
        : storedMessages,
      characters: assembly.characters,
      persona: assembly.persona,
      activatedLorebookEntries: assembly.activatedLorebookEntries,
      chatSummary: assembly.chatSummary,
      embeddingSource,
      // No explicit types: a recovery resolves agents as the automatic turn did.
      agentTypes: postReplyRecovery ? undefined : agentTypes,
      bypassCustomAgentActivation: retryBypassesCustomAgentActivation(input),
      hideAutomatedSummarySourceMessages: input.hideAutomatedSummarySourceMessages === true,
      signal,
      regenerateMessageId: postReplyRecovery
        ? recoveryRegenerates
          ? readString(target.id).trim() || null
          : null
        : readString(input.regenerateMessageId).trim() || null,
      ...(postReplyRecovery
        ? {
            postReplyRecovery: {
              preGenInjections: normalizeContextInjections(parseRecord(target?.extra).contextInjections),
            },
          }
        : {}),
      musicDjManualRetry: agentTypes.has("music-dj"),
      musicDjForceFreshPick: agentTypes.has("music-dj"),
      illustratorManualRequest: input.options?.illustratorManualRequest === true,
      illustratorGuidance: readString(input.options?.illustratorGuidance).trim() || undefined,
    },
    (result) => results.push(result),
  );
  const mainResponse = target ? readString(target.content) : "";
  results.push(...(await runtime.runParallel()));
  results.push(...(await runtime.runPost(mainResponse)));

  const unique = new Map<string, AgentResult>();
  for (const result of [...runtime.preResults, ...results]) {
    unique.set(resultKey(result), result);
  }
  let speculativeResults = [...unique.values()];
  const manualIllustratorFallback = manualIllustratorFallbackResult({
    target,
    illustratorManualRequest: input.options?.illustratorManualRequest === true,
    illustratorGuidance: readString(input.options?.illustratorGuidance).trim(),
    agentTypes,
    results: speculativeResults,
  });
  if (manualIllustratorFallback) {
    speculativeResults = [
      ...speculativeResults.filter((result) => !isIllustratorResult(result)),
      manualIllustratorFallback,
    ];
  }
  const isManualIllustratorRetryWithoutPrompt =
    target !== null &&
    input.options?.illustratorManualRequest === true &&
    agentTypes.has("illustrator") &&
    !speculativeResults.some((result) => illustratorPromptData(result) !== null);
  if (
    shouldReturnManualIllustratorRetryWithoutCommit({
      hasTarget: target !== null,
      illustratorManualRequest: input.options?.illustratorManualRequest === true,
      agentTypes,
      results: speculativeResults,
    })
  ) {
    return {
      results: speculativeResults,
      events: [
        ...runtime.agentWarnings.map((warning): GenerationEvent => ({ type: "agent_warning", data: warning })),
        {
          type: "illustration_error",
          data: { error: "Illustrator did not return an image prompt for this message." },
        },
      ],
    };
  }

  let finalResults = speculativeResults;
  const requestedMusicVolume = Number(input.options?.requestedMusicVolume);
  if (Number.isFinite(requestedMusicVolume) && agentTypes.has("music-dj")) {
    const volume = Math.max(0, Math.min(100, Math.trunc(requestedMusicVolume)));
    finalResults = finalResults.map((result) => {
      if (result.agentType !== "music-dj") return result;
      const data = parseRecord(result.data);
      const action = readString(data.action).trim().toLowerCase();
      return action === "play" || action === "volume" ? { ...result, data: { ...data, volume } } : result;
    });
  }
  finalResults = await generateTrackerAvatarsForResults({
    deps,
    chat: chatForAgents,
    results: finalResults,
    baseline: targetSnapshot ?? retryBaseline,
    signal,
  });
  const patchedMessages = await persistAgentMessageExtraForTarget(
    deps.storage,
    chatForAgents,
    storedMessages,
    target,
    finalResults,
    runtime.preInjections,
    runtime.availableSprites,
  );
  if (target) {
    await persistTrackerSnapshotSafely(
      deps.storage,
      chatId,
      target,
      finalResults,
      retryBaseline,
      mainResponse,
      deps.onTrackerSnapshotSaved,
    );
  }
  // Keeper proposals are applied (review off) or marked pending (review on) before the run is
  // stored, so they reach the lorebook or the review dialog whichever client runs this, or none.
  const keeperSettlement = await settleLorebookKeeperResults(
    { storage: deps.storage, vectorize: lorebookEntryVectorizer(deps) },
    chatForAgents,
    finalResults,
  );
  finalResults = keeperSettlement.results;
  // A recovered run has no tab showing its Card Evolution proposals, so they are stored for review.
  if (postReplyRecovery) finalResults = markCardEvolutionProposalsPending(finalResults).results;
  await persistAgentResults(deps.storage, chatId, target ? readString(target.id) || null : null, finalResults);
  if (keeperSettlement.settlement) publishLorebookKeeperSettlement(keeperSettlement.settlement);

  const events: GenerationEvent[] = runtime.agentWarnings.map((warning) => ({ type: "agent_warning", data: warning }));
  for (const patched of patchedMessages) {
    events.push({ type: "message", data: savedGenerationEventData(patched) });
  }
  const hasIllustrationRequest = finalResults.some((result) => illustratorPromptData(result) !== null);
  if (isManualIllustratorRetryWithoutPrompt && !hasIllustrationRequest) {
    events.push({
      type: "illustration_error",
      data: { error: "Illustrator did not return an image prompt for this message." },
    });
  }
  if (target && hasIllustrationRequest) {
    const illustration = await generateIllustrationAttachments({
      deps,
      chat: chatForAgents,
      results: finalResults,
      reportUnavailable: input.options?.illustratorManualRequest === true,
      signal,
    });
    events.push(...illustration.events);
    await appendSavedMessageAttachments({
      storage: deps.storage,
      saved: target,
      attachments: illustration.attachments,
    });
  }
  if (postReplyRecovery) await generateRecoveredBackgrounds(deps, chatId, finalResults);

  return { results: finalResults, events };
}

// A live turn's tab generates the background a Background agent asks for; a recovered run has no tab,
// so the engine generates it and saves it as the chat's background. A failure only costs the
// background (the live path only reports it too); it never re-runs the reply's helpers.
async function generateRecoveredBackgrounds(
  deps: GenerationEngineDeps,
  chatId: string,
  results: AgentResult[],
): Promise<void> {
  const uploadBackground = deps.visuals?.uploadBackground;
  for (const result of results) {
    if (!result.success || !isBackgroundAgentResult(result)) continue;
    if (!uploadBackground) {
      console.warn("[post-reply-agents] this runtime cannot store backgrounds; the recovered background is skipped");
      return;
    }
    try {
      await generateBackgroundForAgentResult(chatId, result, {
        storage: deps.storage,
        image: deps.integrations.image,
        upload: (image) => uploadBackground(image),
        discard: deps.visuals?.deleteBackground ? (chosen) => deps.visuals!.deleteBackground!(chosen) : undefined,
      });
    } catch (error) {
      console.warn("[post-reply-agents] could not generate the background a recovered run asked for", error);
    }
  }
}

async function runLorebookKeeperBackfill(
  deps: GenerationEngineDeps,
  input: RetryAgentsInput,
  args: {
    chat: JsonRecord;
    connection: JsonRecord;
    storedMessages?: JsonRecord[];
    signal?: AbortSignal;
  },
): Promise<{ results: AgentResult[]; events: GenerationEvent[] }> {
  const chatId = readString(input.chatId).trim();
  const agent = await lorebookKeeperAgent(deps.storage, args.chat);
  if (!agent) return { results: [], events: [] };

  const backfillOptions = {
    readBehind: lorebookKeeperReadBehind(args.chat),
    runInterval: lorebookKeeperRunInterval(agent),
  };
  const storedMessages =
    args.storedMessages ??
    (
      await deps.storage.listChatMessages<unknown>(chatId, {
        role: "assistant",
        limit: lorebookKeeperBackfillMessageScanLimit(backfillOptions),
        fields: LOREBOOK_KEEPER_BACKFILL_TARGET_SCAN_FIELDS,
        fieldSelections: { extra: ["hiddenFromAI", "hiddenFromAi"] },
      })
    ).filter(isRecord);
  const candidateTargets = lorebookKeeperBackfillTargets(storedMessages, new Set(), backfillOptions).slice(
    0,
    MAX_LOREBOOK_KEEPER_BACKFILL_CANDIDATES,
  );
  const processedMessageIds = await successfulLorebookKeeperMessageIds(
    deps.storage,
    chatId,
    candidateTargets.map((target) => readString(target.message.id).trim()),
  );
  const targets = candidateTargets
    .filter((target) => !processedMessageIds.has(readString(target.message.id).trim()))
    .slice(0, MAX_LOREBOOK_KEEPER_BACKFILL_RUNS);
  const agentTypes = new Set([LOREBOOK_KEEPER_AGENT_TYPE]);
  const allResults: AgentResult[] = [];
  const allEvents: GenerationEvent[] = [];

  for (const target of targets) {
    const targetMessages = await loadMessagesForGenerationTarget({
      storage: deps.storage,
      chatId,
      chat: args.chat,
      input,
      targetMessageId: readString(target.message.id).trim(),
    });
    const hydratedTarget =
      targetMessages.find((message) => readString(message.id).trim() === readString(target.message.id).trim()) ??
      target.message;
    if (!readString(hydratedTarget.content).trim()) continue;
    const run = await runGenerationAgentsForTarget({
      deps,
      input,
      chat: args.chat,
      connection: args.connection,
      storedMessages: targetMessages,
      target: hydratedTarget,
      agentTypes,
      signal: args.signal,
    });
    allResults.push(...run.results);
    allEvents.push(...run.events);
  }

  return { results: allResults, events: allEvents };
}

function lorebookKeeperBackfillInput(chatId: string, connectionId: string | null): RetryAgentsInput {
  return {
    chatId,
    connectionId,
    agentTypes: [LOREBOOK_KEEPER_AGENT_TYPE],
    options: { lorebookKeeperBackfill: true },
  };
}

function reportLorebookKeeperBackfillTiming(
  deps: GenerationEngineDeps,
  status: "ok" | "error",
  startedAt: number,
): void {
  try {
    deps.onPerformanceTiming?.({
      name: "generation.lorebook_keeper_backfill",
      elapsedMs: Math.max(0, Date.now() - startedAt),
      status,
      metadata: { runCount: 1 },
    });
  } catch {
    // Optional diagnostics must never affect background work or queue progress.
  }
}

// Keeper backfills are stored on the runtime, so a tab closed after a reply no longer drops the
// Keeper pass for it. Backfill skips messages it already processed, so a rerun is harmless.
const lorebookKeeperBackfillQueue = createBackgroundJobQueue<GenerationEngineDeps>({
  queue: "lorebook-keeper",
  async run(job, deps) {
    const chatId = job.chatId ?? job.key;
    const chat = await deps.storage.get<JsonRecord>("chats", chatId);
    if (!chat) return "done";
    try {
      assertChatCanGenerate(chat);
    } catch {
      // A concluded scene or a chat without active characters cannot run the Keeper; retrying won't change that.
      return "failed";
    }
    const connectionId = readString(parseRecord(job.payload).connectionId).trim() || null;
    const startedAt = Date.now();
    try {
      await retryGenerationAgents(deps, lorebookKeeperBackfillInput(chatId, connectionId));
      reportLorebookKeeperBackfillTiming(deps, "ok", startedAt);
      return "done";
    } catch (error) {
      reportLorebookKeeperBackfillTiming(deps, "error", startedAt);
      throw error;
    }
  },
});

/** Run Keeper backfills a closed or reloaded tab left queued; call once a client starts. */
export function resumeQueuedLorebookKeeperBackfills(deps: GenerationEngineDeps): void {
  lorebookKeeperBackfillQueue.schedule(deps);
}

function scheduleLorebookKeeperBackfillInThisTab(
  deps: GenerationEngineDeps,
  input: StartGenerationInput,
  chat: JsonRecord,
  connection: JsonRecord,
): void {
  scheduleLorebookKeeperBackfill({
    storage: deps.storage,
    chatId: readString(chat.id).trim(),
    onDiagnostic: deps.onPerformanceTiming
      ? (diagnostic) =>
          deps.onPerformanceTiming?.({
            name: "generation.lorebook_keeper_backfill",
            elapsedMs: diagnostic.durationMs,
            status: diagnostic.status,
            metadata: { runCount: diagnostic.count },
          })
      : undefined,
    run: async () => {
      await runLorebookKeeperBackfill(
        deps,
        lorebookKeeperBackfillInput(
          readString(chat.id).trim(),
          readString(connection.id) || input.connectionId || null,
        ),
        // Once visible completion is emitted, this repair work intentionally detaches from the
        // foreground request signal. Explicit cancellation before done still stops generation;
        // cancellation after done must not discard persisted-message maintenance.
        { chat, connection },
      );
    },
  });
}

/** How often a turn renews its holds on post-reply jobs; the runtime drops a hold left unrenewed for 30s. */
const TURN_JOB_HOLD_RENEW_MS = 10_000;

interface TurnJobHold {
  /**
   * Ends this turn's hold (only the first call counts). When the turn finished with its reply saved
   * and the job could not be stored, it runs the job in this tab instead; otherwise the stored job
   * just becomes claimable.
   */
  release(replySaved: boolean): Promise<void>;
}

interface HoldJobForTurnInput {
  /** Log prefix and what the job is called in warnings. */
  label: string;
  job: string;
  canStore: boolean;
  /** Store the job, placing (`holdId`) or releasing (`releaseHoldId`) a hold on it. */
  enqueue(hold: { holdId: string } | { releaseHoldId: string }): Promise<void>;
  runInThisTab(): void;
}

// Placed before the reply is saved and released once this turn has written everything it will
// write (agent results, tracker snapshot, attachments). While the turn runs it renews the hold, so
// no client runs the job on a half-written turn however long the post-save work takes; a closed tab
// stops renewing, its hold lapses and any client runs the job. Each turn holds under its own id,
// so overlapping turns on one chat never release each other.
async function holdJobForTurn(input: HoldJobForTurnInput): Promise<TurnJobHold> {
  let stored = false;
  let renewal: ReturnType<typeof setInterval> | null = null;
  // Renewals and the release go out one at a time, so a late renewal can never re-hold a released job.
  let lastWrite: Promise<void> = Promise.resolve();
  let released = false;
  const holdId = `turn-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
  if (input.canStore) {
    try {
      await input.enqueue({ holdId });
      stored = true;
      renewal = setInterval(() => {
        lastWrite = lastWrite
          .then(() => input.enqueue({ holdId }))
          .catch((error: unknown) => {
            console.warn(`[${input.label}] could not renew this turn's hold on the ${input.job}`, error);
          });
      }, TURN_JOB_HOLD_RENEW_MS);
    } catch (error) {
      console.warn(`[${input.label}] could not store the ${input.job}; running it in this tab instead`, error);
    }
  }
  return {
    async release(replySaved) {
      if (released) return;
      released = true;
      if (renewal) clearInterval(renewal);
      if (!stored) {
        if (replySaved) input.runInThisTab();
        return;
      }
      try {
        await lastWrite;
        await input.enqueue({ releaseHoldId: holdId });
      } catch (error) {
        // The job is stored; with no renewals the hold lapses within 30s and the job runs then.
        console.warn(
          `[${input.label}] could not release this turn's hold; the ${input.job} runs once it lapses`,
          error,
        );
      }
    },
  };
}

function holdLorebookKeeperBackfill(
  deps: GenerationEngineDeps,
  input: StartGenerationInput,
  chat: JsonRecord,
  connection: JsonRecord,
): Promise<TurnJobHold> | null {
  const chatId = readString(chat.id).trim();
  if (!chatId) return null;
  const job = {
    key: chatId,
    chatId,
    payload: { connectionId: readString(connection.id) || input.connectionId || null },
  };
  return holdJobForTurn({
    label: "lorebook-keeper",
    job: "backfill",
    canStore: !!deps.storage.backgroundJobs,
    enqueue: (hold) => lorebookKeeperBackfillQueue.enqueue(deps, { ...job, ...hold }),
    runInThisTab: () => scheduleLorebookKeeperBackfillInThisTab(deps, input, chat, connection),
  });
}

// The Director counts saved replies to decide whether a refresh is due, so the turn holds its
// refresh like the Keeper backfill instead of queueing it after the save.
function holdContinuityDirectorRefresh(deps: GenerationEngineDeps, chat: JsonRecord): Promise<TurnJobHold> | null {
  const chatId = readString(chat.id).trim();
  if (!chatId || !assistantRepliesRefreshContinuityDirector(chat)) return null;
  const refresh = { storage: deps.storage, llm: deps.llm, chatId, trigger: "assistant_saved" as const };
  return holdJobForTurn({
    label: "continuity-director",
    job: "refresh",
    canStore: !!deps.storage.backgroundJobs,
    enqueue: (hold) => queueContinuityDirectorRefresh({ ...refresh, ...hold }),
    // Runs it in this tab when the runtime still can't store it.
    runInThisTab: () => scheduleContinuityDirectorRefresh(refresh),
  });
}

interface PostReplyAgentsMarker {
  turnId: string;
  status: "pending" | "done" | "skipped";
}

/**
 * Stored on the reply as `extra.postReplyAgents`: the save writes it pending, and the turn marks it
 * done once its helpers (parallel and post-processing agents) have written everything. A recovery
 * that can never run (the chat can no longer generate) marks it skipped.
 */
function postReplyAgentsMarker(turnId: string, status: PostReplyAgentsMarker["status"]): PostReplyAgentsMarker {
  return { turnId, status };
}

function readPostReplyAgentsMarker(message: unknown): PostReplyAgentsMarker | null {
  const marker = parseRecord(parseRecord(isRecord(message) ? message.extra : null).postReplyAgents);
  const turnId = readString(marker.turnId).trim();
  const status = marker.status === "done" || marker.status === "skipped" ? marker.status : "pending";
  return turnId ? { turnId, status } : null;
}

function newPostReplyAgentsTurnId(): string {
  return `reply-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
}

async function settlePostReplyAgents(
  storage: StorageGateway,
  saved: unknown,
  turnId: string,
  status: "done" | "skipped",
): Promise<void> {
  const id = messageId(saved);
  if (!id) return;
  // A regeneration saved since then carries its own turn; leave its marker alone.
  const current = await loadChatMessage(storage, id);
  if (readPostReplyAgentsMarker(current)?.turnId !== turnId) return;
  await storage.patchChatMessageExtra(id, { postReplyAgents: postReplyAgentsMarker(turnId, status) });
}

async function markPostReplyAgentsDone(storage: StorageGateway, saved: unknown, turnId: string | null): Promise<void> {
  if (!turnId) return;
  try {
    await settlePostReplyAgents(storage, saved, turnId, "done");
  } catch (error) {
    // The reply stays pending, so the held job runs these helpers again from storage.
    console.warn("[post-reply-agents] could not mark this reply's helpers done; they will run again", error);
  }
}

// Re-runs the helpers of a reply whose tab closed before they finished: same agents as the turn,
// read from storage, persisting message extras, the tracker snapshot, agent runs and illustrations.
async function recoverPostReplyAgents(
  deps: GenerationEngineDeps,
  job: ClaimedBackgroundJob,
): Promise<BackgroundJobOutcome> {
  const payload = parseRecord(job.payload);
  const chatId = readString(job.chatId).trim();
  const turnId = readString(payload.turnId).trim();
  if (!chatId || !turnId) return "failed";
  const chat = await deps.storage.get<JsonRecord>("chats", chatId);
  if (!chat) return "done";
  const input: RetryAgentsInput = {
    chatId,
    connectionId: readString(payload.connectionId).trim() || null,
    hideAutomatedSummarySourceMessages: payload.hideAutomatedSummarySourceMessages === true,
  };
  const recentMessages = await loadMessagesForGenerationTarget({ storage: deps.storage, chatId, chat, input });
  const reply = recentMessages.find((message) => readPostReplyAgentsMarker(message)?.turnId === turnId);
  // Settled, never saved, or replaced by a later regeneration (which holds its own job).
  if (!reply || readPostReplyAgentsMarker(reply)?.status !== "pending") return "done";
  try {
    assertChatCanGenerate(chat);
  } catch {
    // A concluded scene or a chat without active characters cannot run agents; retrying won't change
    // that, so the reply says its helpers were skipped instead of staying pending.
    await settlePostReplyAgents(deps.storage, reply, turnId, "skipped");
    return "failed";
  }
  const replyId = readString(reply.id).trim();
  const storedMessages = await loadMessagesForGenerationTarget({
    storage: deps.storage,
    chatId,
    chat,
    input,
    targetMessageId: replyId,
  });
  const target = storedMessages.find((message) => readString(message.id).trim() === replyId) ?? null;
  if (!target) return "done";
  const connection = await resolveGenerationConnection(deps.storage, chat, input);
  const finishHelperWrites = trackPostReplyWork(deps.storage, chatId);
  let results: AgentResult[];
  try {
    ({ results } = await runGenerationAgentsForTarget({
      deps,
      input: { ...input, options: { forMessageId: replyId } },
      chat,
      connection,
      storedMessages,
      target,
      agentTypes: new Set(),
      postReplyRecovery: { regeneration: payload.regeneration === true },
    }));
  } finally {
    finishHelperWrites();
  }
  await markPostReplyAgentsDone(deps.storage, target, turnId);
  publishPostReplyRecovery({ chatId, messageId: replyId, pendingCardReviews: pendingCardEvolutionReviews(results) });
  return "done";
}

function pendingCardEvolutionReviews(results: AgentResult[]): number {
  return results
    .filter(isCardEvolutionResult)
    .flatMap((result) => cardEvolutionRawUpdates(result.data))
    .filter((update) => cardEvolutionReviewStatus(update) === "pending").length;
}

const postReplyAgentsQueue = createBackgroundJobQueue<GenerationEngineDeps>({
  queue: "post-reply-agents",
  run: (job, deps) => recoverPostReplyAgents(deps, job),
});

/** Re-run helpers of replies a closed or reloaded tab never finished; call once a client starts. */
export function resumeQueuedPostReplyAgents(deps: GenerationEngineDeps): void {
  postReplyAgentsQueue.schedule(deps);
}

// The turn runs its helpers live as always; the held job only matters when the tab closes first. Its
// hold lapses, and whichever client claims it finds the reply still pending and re-runs them.
function holdPostReplyAgents(
  deps: GenerationEngineDeps,
  input: StartGenerationInput,
  chat: JsonRecord,
  connection: JsonRecord,
  turnId: string | null,
): Promise<TurnJobHold> | null {
  const chatId = readString(chat.id).trim();
  if (!chatId || !turnId) return null;
  const job = {
    key: turnId,
    chatId,
    payload: {
      turnId,
      connectionId: readString(connection.id) || input.connectionId || null,
      regeneration: !!readString(input.regenerateMessageId).trim(),
      hideAutomatedSummarySourceMessages: input.hideAutomatedSummarySourceMessages === true,
    },
  };
  return holdJobForTurn({
    label: "post-reply-agents",
    job: "helpers",
    canStore: !!deps.storage.backgroundJobs,
    enqueue: (hold) => postReplyAgentsQueue.enqueue(deps, { ...job, ...hold }),
    // Without a stored job there is nothing to recover; this tab runs the helpers live either way.
    runInThisTab: () => {},
  });
}

/**
 * Holds this turn's post-reply jobs that read the saved reply (Keeper backfill, Director refresh,
 * and the helpers' recovery when `postReplyAgentsTurnId` is set) from before the save until the
 * turn has written everything; releases all of them together.
 */
async function holdPostReplyJobs(
  deps: GenerationEngineDeps,
  input: StartGenerationInput,
  chat: JsonRecord,
  connection: JsonRecord,
  postReplyAgentsTurnId: string | null = null,
): Promise<TurnJobHold> {
  const holds = (
    await Promise.all([
      holdLorebookKeeperBackfill(deps, input, chat, connection),
      holdContinuityDirectorRefresh(deps, chat),
      holdPostReplyAgents(deps, input, chat, connection, postReplyAgentsTurnId),
      holdHabitScan(deps, input, chat, connection),
      holdCampaignTick(deps, chat),
    ])
  ).filter((hold): hold is TurnJobHold => hold !== null);
  return {
    async release(replySaved) {
      await Promise.all(holds.map((hold) => hold.release(replySaved)));
    },
  };
}

// The habit scan only steers later turns, so it is not stored as a job: once the turn has written everything, it
// runs in this tab if due. If it never runs, it is still due after the next reply.
function holdHabitScan(
  deps: GenerationEngineDeps,
  input: StartGenerationInput,
  chat: JsonRecord,
  connection: JsonRecord,
): TurnJobHold | null {
  const chatId = readString(chat.id).trim();
  const mode = habitScanMode(chat, input);
  if (!chatId || !mode) return null;
  return {
    async release(replySaved) {
      if (!replySaved) return;
      scheduleHabitScan({
        storage: deps.storage,
        llm: deps.llm,
        chatId,
        mode,
        connectionId: readString(connection.id) || input.connectionId || null,
      });
    },
  };
}

// A campaign's read of the reply only steers later turns, so like the habit scan it is not stored as a job: a read
// that never runs is covered by the next reply's read, which reads everything since the last one.
function holdCampaignTick(deps: GenerationEngineDeps, chat: JsonRecord): TurnJobHold | null {
  const chatId = readString(chat.id).trim();
  if (!chatId || !chatHasPlayingCampaign(chat)) return null;
  return {
    async release(replySaved) {
      if (replySaved) scheduleCampaignTick({ storage: deps.storage, llm: deps.llm }, chatId);
    },
  };
}

// Conversation shares the Roleplay switch (shown there as "Habit check"), so the extra call can be turned off.
function habitScanMode(chat: JsonRecord, input: StartGenerationInput): HabitScanMode | null {
  if (automaticRoleplayQualityCorrectionEnabled(chat, input)) return "roleplay";
  const mode = readString(chat.mode || chat.chatMode).trim();
  if (mode !== "conversation" || input.impersonate === true) return null;
  return parseRecord(chat.metadata).automaticRoleplayQualityCorrection !== false ? "conversation" : null;
}

// Stores the characters' pending interpretations on the runtime, so closing the tab can't drop them.
// On a runtime that cannot store them, resolves the character ids to run in this tab after done.
async function queueCharacterInterpretationsForReply(
  deps: GenerationEngineDeps,
  chat: JsonRecord,
  input: StartGenerationInput,
  connection: JsonRecord,
  characters: GenerationCharacterContext[],
): Promise<string[]> {
  if (readString(chat.mode || chat.chatMode).trim() !== "roleplay") return [];
  return queueSparseCharacterInterpretations(
    { storage: deps.storage, llm: deps.llm },
    {
      characterIds: characters.map((character) => character.id),
      connectionId: readString(connection.id) || input.connectionId || null,
    },
  );
}

export async function retryGenerationAgents(
  deps: GenerationEngineDeps,
  input: RetryAgentsInput,
  signal?: AbortSignal,
): Promise<{ results: AgentResult[]; events: GenerationEvent[] }> {
  const chatId = readString(input.chatId).trim();
  if (!chatId) throw new Error("chatId is required");
  const agentTypes = Array.isArray(input.agentTypes)
    ? new Set(input.agentTypes.map((type) => readString(type).trim()).filter(Boolean))
    : new Set<string>();
  const chat = requireRecord(await deps.storage.get("chats", chatId), "Chat");
  assertChatCanGenerate(chat);
  const connection = await resolveGenerationConnection(deps.storage, chat, input);
  if (isLorebookKeeperBackfill(input)) {
    return runLorebookKeeperBackfill(deps, input, { chat, connection, signal });
  }
  const targetMessageId = readString(input.options?.forMessageId).trim();
  const storedMessages = await loadMessagesForGenerationTarget({
    storage: deps.storage,
    chatId,
    chat,
    input,
    targetMessageId,
  });
  const target = targetAssistantMessage(storedMessages, input.options);
  return runGenerationAgentsForTarget({ deps, input, chat, connection, storedMessages, target, agentTypes, signal });
}

function appendDryRunUserMessage(
  storedMessages: JsonRecord[],
  chatId: string,
  prepared: PreparedUserInput,
  input: StartGenerationInput,
): JsonRecord[] {
  if (!shouldSaveUserMessage(input, prepared)) return storedMessages;
  return [
    ...storedMessages,
    {
      id: `dry-run-user-${Date.now()}`,
      chatId,
      role: "user",
      content: prepared.content,
      extra: prepared.attachments.length ? { attachments: prepared.attachments } : {},
      createdAt: nowIso(),
      updatedAt: nowIso(),
    },
  ];
}

export async function* dryRunGeneration(
  deps: GenerationEngineDeps,
  input: GenerationDryRunInput,
  signal?: AbortSignal,
): AsyncGenerator<GenerationDryRunEvent> {
  input = normalizeStartGenerationInput(input) as GenerationDryRunInput;
  const runId = readString(input.runId).trim() || null;
  const chatId = readString(input.chatId).trim();
  if (!chatId) throw new Error("chatId is required");
  throwIfAborted(signal);
  const chat = requireRecord(await deps.storage.get("chats", chatId), "Chat");
  throwIfAborted(signal);
  cancelConversationSummaryBackgroundForForeground(deps.storage, chat);
  input = (await inputWithStoredGenerationReplay(deps.storage, chat, chatId, input)) as GenerationDryRunInput;
  throwIfAborted(signal);
  assertChatCanGenerate(chat, input);
  let regexScriptsPromise: Promise<JsonRecord[]> | null = null;
  const loadTurnRegexScripts = () => (regexScriptsPromise ??= loadRuntimeRegexScripts(deps.storage));

  yield { type: "dry_run_start", data: { runId } };
  yield { type: "phase", data: "Preparing dry run..." };
  const preparedUserInput = await prepareDryRunUserInput(deps.storage, input, loadTurnRegexScripts);
  throwIfAborted(signal);
  const connection = await resolveGenerationConnection(deps.storage, chat, input);
  throwIfAborted(signal);
  const embeddingConfiguration = await resolveEffectiveEmbeddingConfiguration(deps.storage, chat, connection);
  throwIfAborted(signal);
  if (!embeddingConfiguration.available && shouldRefreshMemoryRecall(chat)) {
    yield { type: "agent_warning", data: memoryEmbeddingUnavailableWarning(embeddingConfiguration) };
  }
  const embeddingSource = generationEmbeddingSource(deps.llm, embeddingConfiguration);
  for (const warning of [
    ...preparedUserInput.imageWarnings,
    ...applyImageAttachmentConnectionSupport(preparedUserInput, connection),
  ]) {
    yield { type: "agent_warning", data: warning };
  }
  let storedMessages = await loadMessagesForGenerationTarget({ storage: deps.storage, chatId, chat, input });
  storedMessages = appendDryRunUserMessage(storedMessages, chatId, preparedUserInput, input);
  const regenerationTarget = regenerationTargetFromMessages(storedMessages, input.regenerateMessageId);
  const userRegenerationSourceMessage = await userMessageRegenerationSourceMessage(
    deps.storage,
    chatId,
    regenerationTarget,
  );
  let generationMessages = await generationHistoryMessages(deps.storage, chatId, storedMessages, input);
  const storedImageDelivery = await resolveStoredImageAttachmentsForPrompt(deps.storage, generationMessages);
  generationMessages = storedImageDelivery.messages;
  const storedImageConnectionSupport = applyStoredImageAttachmentConnectionSupport(generationMessages, connection);
  generationMessages = storedImageConnectionSupport.messages;
  for (const warning of [...storedImageDelivery.warnings, ...storedImageConnectionSupport.warnings]) {
    yield { type: "agent_warning", data: warning };
  }
  const latestUserInput =
    userRegenerationSourceMessage?.content ||
    preparedUserInput.content ||
    inputUserMessage(input) ||
    latestVisibleUserInputForAssistantRegeneration(regenerationTarget, generationMessages);
  const generationTrackerBaseline = await selectGenerationTrackerBaseline(
    deps.storage,
    chatId,
    input,
    preparedUserInput,
    storedMessages,
  );
  const chatForGeneration = generationTrackerBaseline ? { ...chat, gameState: generationTrackerBaseline } : chat;
  const directMessages = requestMessages(input);

  yield { type: "phase", data: "Assembling dry-run prompt..." };
  const assembly = await assembleGenerationPrompt(deps.storage, {
    chat: chatForGeneration,
    storedMessages: generationMessages,
    connection,
    request: input,
    latestUserInput,
    userRegenerationSourceMessage,
    embeddingSource,
    semanticConnectionId: embeddingConfiguration.available ? embeddingConfiguration.semanticConnectionId : null,
    visuals: deps.visuals,
    persistPromptVariables: false,
    regexScripts: await loadTurnRegexScripts(),
    spotifyCommandAvailable: await spotifyCommandAvailable(chatForGeneration, deps.integrations),
  });
  throwIfAborted(signal);

  const continueAssistantResponse = shouldContinueAssistantResponse(input, preparedUserInput, generationMessages);
  const directivePromptMessages = directiveMessages(
    input,
    chat,
    assembly.characters,
    assembly.persona,
    preparedUserInput,
    { continueAssistantResponse },
  );
  const prompt = withImageAttachments(
    [...(directMessages ?? assembly.messages), ...directivePromptMessages],
    preparedUserInput.images,
  );
  const promptPreviewMessages = withImageAttachments(
    [...assembly.previewMessages, ...directivePromptMessages],
    preparedUserInput.images,
  );
  const dryRunAgentInput: GenerationAgentRuntimeInput = {
    chat: chatForGeneration,
    connection,
    storedMessages: generationMessages,
    cadenceMessages: storedMessages,
    characters: assembly.characters,
    persona: assembly.persona,
    activatedLorebookEntries: assembly.activatedLorebookEntries,
    chatSummary: assembly.chatSummary,
    embeddingSource,
    debugMode: input.debugMode === true,
    debugSink: input.debugSink,
    hideAutomatedSummarySourceMessages: input.hideAutomatedSummarySourceMessages === true,
    signal,
    forCharacterId: readString(input.forCharacterId).trim() || null,
    regenerateMessageId: readString(input.regenerateMessageId).trim() || null,
  };
  const baseMessages: LlmMessage[] = withModeProseShapeGuidance(
    withUserMessageRegenerationRewritePrompt(
      [...prompt, ...generationGuideMessages(input, chatForGeneration)].filter(
        (message): message is LlmMessage => !!message,
      ),
      assembly.userRegenerationSourceMessage,
    ),
    readString(chatForGeneration.mode || chatForGeneration.chatMode),
  );
  const dryRunPartial: StreamPartialSink = {
    content: "",
    thinking: "",
    usage: null,
    providerMetadata: null,
    promptSnapshot: null,
  };
  let streamedContent = "";
  let streamedThinking = "";
  let usage: unknown = null;
  let providerMetadata: unknown = null;
  let promptSnapshot: MainGenerationPromptSnapshot | null = null;

  yield { type: "phase", data: "Calling model for dry run..." };
  ({
    content: streamedContent,
    thinking: streamedThinking,
    usage,
    providerMetadata,
    promptSnapshot,
  } = yield* streamMainGenerationLoop({
    deps,
    connection,
    input,
    chat: chatForGeneration,
    parameters: llmParameters(connection, input, chatForGeneration, assembly.parameters),
    baseMessages,
    previewMessages: withModeProseShapeGuidance(
      withUserMessageRegenerationRewritePrompt(
        [...promptPreviewMessages, ...generationGuideMessages(input, chatForGeneration)].filter(
          (message): message is LlmMessage => !!message,
        ),
        assembly.userRegenerationSourceMessage,
      ),
      readString(chatForGeneration.mode || chatForGeneration.chatMode),
    ),
    contextAttribution: generationContextAttribution(assembly.contextAttributionItems),
    promptPresetId: assembly.promptPresetId,
    mainTools: null,
    toolRuntimeInput: {
      chat: chatForGeneration,
      storedMessages: generationMessages,
      activatedLorebookEntries: assembly.activatedLorebookEntries,
      characters: assembly.characters,
      persona: assembly.persona,
      chatSummary: assembly.chatSummary,
      hideAutomatedSummarySourceMessages: input.hideAutomatedSummarySourceMessages === true,
    },
    signal,
    partial: dryRunPartial,
  }));
  throwIfAborted(signal);

  let content = applyRuntimeRegexScriptSnapshot(await loadTurnRegexScripts(), "ai_output", streamedContent);
  content = finalAssistantContent(input, content);
  if (content !== streamedContent) {
    yield { type: "content_replace", data: content };
  }
  const contentBeforeQuality = content;
  const automaticRoleplayQuality = await applyAutomaticRoleplayQualityCorrection({
    deps,
    chat: chatForGeneration,
    input,
    runtimeInput: dryRunAgentInput,
    agencyContract: assembly.roleplayAgencyContract,
    content,
    signal,
  });
  const roleplayQuality = automaticRoleplayQuality;
  throwIfAborted(signal);
  content = roleplayQuality.content;
  if (content !== contentBeforeQuality) {
    yield { type: "content_replace", data: content };
  }
  const result: GenerationDryRunResult = {
    runId,
    content,
    roleplayQualityCorrection: roleplayQuality.correction,
    thinking: streamedThinking,
    usage,
    providerMetadata,
    promptSnapshot,
    promptPresetId: assembly.promptPresetId,
    messageCount: promptSnapshot?.messages.length ?? baseMessages.length,
  };
  yield { type: "dry_run_result", data: result };
  yield { type: "done", data: { dryRun: result } };
}

/** How long a new turn waits for the last reply's helpers to finish writing trackers before going ahead. */
const POST_REPLY_WORK_WAIT_MS = 20_000;

export async function* startGeneration(
  deps: GenerationEngineDeps,
  input: StartGenerationInput,
  signal?: AbortSignal,
): AsyncGenerator<GenerationEvent> {
  const releaseForegroundGeneration = beginForegroundGeneration(deps.storage);
  try {
    yield* startGenerationImpl(deps, input, signal);
  } finally {
    releaseForegroundGeneration();
  }
}

async function* startGenerationImpl(
  deps: GenerationEngineDeps,
  input: StartGenerationInput,
  signal?: AbortSignal,
): AsyncGenerator<GenerationEvent> {
  const internalOptions = internalStartGenerationOptions.get(input) ?? {};
  input = normalizeStartGenerationInput(input);
  if (internalOptions.sameSendPeerContext) {
    input = { ...input, sameSendPeerContext: internalOptions.sameSendPeerContext };
  }
  const chatId = readString(input.chatId).trim();
  if (!chatId) throw new Error("chatId is required");
  throwIfAborted(signal);
  const chat = requireRecord(await deps.storage.get("chats", chatId), "Chat");
  throwIfAborted(signal);
  cancelConversationSummaryBackgroundForForeground(deps.storage, chat);
  scheduleAutomaticMemoryCaptureQueueProcessing(deps);
  input = await inputWithStoredGenerationReplay(deps.storage, chat, chatId, input);
  throwIfAborted(signal);
  assertChatCanGenerate(chat, input);
  input = await withMediaDecisions(deps, chat, input);
  throwIfAborted(signal);
  // Send unlocks once a reply is saved, while its helpers may still be writing the trackers this turn
  // reads. Give them a bounded head start rather than build this turn on the state before them.
  if (postReplyWorkRunning(deps.storage, chatId)) {
    yield { type: "phase", data: "Finishing the last reply's trackers..." };
    const waited = await waitForPostReplyWork(deps.storage, chatId, { timeoutMs: POST_REPLY_WORK_WAIT_MS, signal });
    if (waited === "timed-out") {
      console.warn("[generation] the last reply's helpers are still running; starting this turn without them");
    }
    throwIfAborted(signal);
  }
  let regexScriptsPromise: Promise<JsonRecord[]> | null = null;
  const loadTurnRegexScripts = () => (regexScriptsPromise ??= loadRuntimeRegexScripts(deps.storage));

  const generationTimingStartedAt = () => Date.now();
  const reportPerformanceTiming = (
    name: GenerationPerformanceTiming["name"],
    startedAt: number,
    status: GenerationPerformanceTiming["status"],
    metadata?: GenerationPerformanceTiming["metadata"],
  ): void => {
    try {
      deps.onPerformanceTiming?.({
        name,
        elapsedMs: Math.max(0, Date.now() - startedAt),
        status,
        ...(metadata ? { metadata } : {}),
      });
    } catch {
      // Optional diagnostics must not change generation control flow.
    }
  };
  const generationTimingEvent = (
    name: string,
    startedAt: number,
    extra: Partial<Extract<GenerationEvent, { type: "diagnostic" }>["data"]> = {},
  ): GenerationEvent | null => {
    if (input.debugMode !== true) return null;
    const chatMode = readString(chat.mode || chat.chatMode, "conversation");
    const groupChatMode = readString(parseRecord(chat.metadata).groupChatMode).trim() || null;
    const targetCharacterId = readString(input.forCharacterId).trim() || null;
    return {
      type: "diagnostic",
      data: {
        kind: "timing",
        name,
        durationMs: Math.max(0, Date.now() - startedAt),
        chatId,
        chatMode,
        groupChatMode,
        characterCount: activeCharacterIds(chat).length,
        targetCharacterId,
        ...extra,
      },
    };
  };

  const saveUserMessageStartedAt = generationTimingStartedAt();
  yield { type: "phase", data: "Saving message..." };
  const preparedUserInput = await prepareUserInput(deps.storage, input, chat, loadTurnRegexScripts);
  const earlyRecallEmbedding = startEarlyRecallEmbedding(deps, chat, input, internalOptions, preparedUserInput);
  const earlyRecallStartedAt = earlyRecallEmbedding ? Date.now() : null;
  const pendingMemorySearchWords = startTurnMemorySearchWords(
    deps,
    chat,
    input,
    internalOptions,
    preparedUserInput,
    signal,
  );
  let savesUserMessage = false;
  let savedUserMessage: unknown | null = null;
  let storedMessages: JsonRecord[] | null = null;
  const messageLoadOptions = generationMessageLoadOptions(chat, input);
  try {
    throwIfAborted(signal);
    savesUserMessage = shouldSaveUserMessage(input, preparedUserInput, internalOptions);
    if (!savesUserMessage) {
      await deletePreparedUserInputAttachmentsSafely(deps.storage, preparedUserInput, "non-persisted generation setup");
    }
    if (savesUserMessage) {
      storedMessages = await loadChatMessages(deps.storage, chatId, messageLoadOptions);
      throwIfAborted(signal);
      await commitVisibleTrackerSnapshotSafely(deps.storage, chatId, storedMessages);
      throwIfAborted(signal);
    }
    savedUserMessage = await saveUserMessage(deps.storage, chat, input, preparedUserInput, internalOptions);
  } catch (error) {
    await deletePreparedUserInputAttachmentsSafely(deps.storage, preparedUserInput, "failed user message save");
    throw error;
  }
  throwIfAborted(signal);
  if (savedUserMessage) yield { type: "user_message", data: savedGenerationEventData(savedUserMessage) };
  const worldTickOffer = await offerWorldTickForSavedUserMessage(deps.storage, chat, savedUserMessage, storedMessages);
  if (worldTickOffer) yield worldTickOffer;
  const saveUserMessageTiming = generationTimingEvent("save-user-message", saveUserMessageStartedAt, {
    savedUserMessage: !!savedUserMessage,
  });
  if (saveUserMessageTiming) yield saveUserMessageTiming;
  const prepareContextStartedAt = generationTimingStartedAt();
  const primaryConnection = await resolveGenerationConnection(deps.storage, chat, input);
  throwIfAborted(signal);
  let savedTimelineMessage: JsonRecord | null = null;
  if (savesUserMessage) {
    savedTimelineMessage = savedUserMessageForTimeline(savedUserMessage, chatId);
    storedMessages = savedTimelineMessage
      ? [...(storedMessages ?? []), savedTimelineMessage]
      : await loadChatMessages(deps.storage, chatId, messageLoadOptions);
  } else {
    storedMessages = await loadMessagesForGenerationTarget({ storage: deps.storage, chatId, chat, input });
  }
  let regenerationTarget = regenerationTargetFromMessages(storedMessages, input.regenerateMessageId);
  const userRegenerationSourceMessage = await userMessageRegenerationSourceMessage(
    deps.storage,
    chatId,
    regenerationTarget,
  );
  let generationMessages = await generationHistoryMessages(deps.storage, chatId, storedMessages, input);
  const skippedStoredImageMessageIds = new Set(
    [readString(savedTimelineMessage?.id).trim()].filter((id): id is string => id.length > 0),
  );
  const storedImageDelivery = await resolveStoredImageAttachmentsForPrompt(
    deps.storage,
    generationMessages,
    skippedStoredImageMessageIds,
  );
  generationMessages = storedImageDelivery.messages;
  const foregroundConnection = await resolveForegroundGenerationConnection(
    deps.storage,
    chat,
    primaryConnection,
    preparedUserInput.images.length > 0 || generationMessages.some((message) => parseArray(message.images).length > 0),
  );
  const connection = foregroundConnection.connection;
  const embeddingConfiguration = await resolveEffectiveEmbeddingConfiguration(deps.storage, chat, connection);
  throwIfAborted(signal);
  if (!embeddingConfiguration.available && shouldRefreshMemoryRecall(chat) && hasEarlierUserTurn(generationMessages)) {
    yield { type: "agent_warning", data: memoryEmbeddingUnavailableWarning(embeddingConfiguration) };
  }
  for (const warning of [
    ...foregroundConnection.warnings,
    ...preparedUserInput.imageWarnings,
    ...applyImageAttachmentConnectionSupport(preparedUserInput, connection),
  ]) {
    yield { type: "agent_warning", data: warning };
  }
  const storedImageConnectionSupport = applyStoredImageAttachmentConnectionSupport(generationMessages, connection);
  generationMessages = storedImageConnectionSupport.messages;
  for (const warning of [...storedImageDelivery.warnings, ...storedImageConnectionSupport.warnings]) {
    yield { type: "agent_warning", data: warning };
  }
  const latestUserInput =
    readString(internalOptions.latestUserInput).trim() ||
    userRegenerationSourceMessage?.content ||
    preparedUserInput.content ||
    inputUserMessage(input) ||
    latestVisibleUserInputForAssistantRegeneration(regenerationTarget, generationMessages);
  if (internalOptions.groupTurnChild !== true) {
    const groupTurnIds = await resolveIndividualGroupTurnIds({
      deps,
      input,
      chat,
      connection,
      storedMessages: generationMessages,
      latestUserInput,
      mentionedNames: preparedUserInput.mentionedCharacterNames,
      signal,
    });
    throwIfAborted(signal);
    if (groupTurnIds) {
      if (groupTurnIds.length === 0) {
        yield { type: "done" };
        return;
      }
      const metadata = parseRecord(chat.metadata);
      const revalidateLaterResponders =
        readString(chat.mode || chat.chatMode).trim() === "conversation" &&
        readString(metadata.groupResponseOrder, "smart") === "smart";
      yield* runIndividualGroupTurnLoop({
        deps,
        input,
        connection,
        turnIds: groupTurnIds,
        savedUserMessage,
        latestUserInput,
        revalidateLaterResponders,
        signal,
      });
      return;
    }
  }
  const explicitManualTargetCharacterId = readString(input.forCharacterId).trim();
  const sequentialGroupTargetId = sequentialGroupTargetCharacterId(chat, input, storedMessages);
  if (sequentialGroupTargetId) {
    input = { ...input, forCharacterId: sequentialGroupTargetId };
  }
  const generationTrackerBaseline = await selectGenerationTrackerBaseline(
    deps.storage,
    chatId,
    input,
    preparedUserInput,
    storedMessages,
  );
  const chatForGeneration = generationTrackerBaseline ? { ...chat, gameState: generationTrackerBaseline } : chat;
  const resolvedGroupTarget = await resolveGroupTargetForGeneration({
    deps,
    input,
    chat: chatForGeneration,
    connection,
    storedMessages: generationMessages,
    latestUserInput,
    mentionedNames: preparedUserInput.mentionedCharacterNames,
    signal,
  });
  throwIfAborted(signal);
  if (resolvedGroupTarget && readString(input.forCharacterId).trim() !== resolvedGroupTarget) {
    input = { ...input, forCharacterId: resolvedGroupTarget };
  }
  const directMessages = requestMessages(input);
  if (!directMessages && input.impersonate !== true) {
    const targetCharacterId = readString(input.forCharacterId).trim() || resolvedGroupTarget;
    const availability = await resolveConversationAvailability({
      storage: deps.storage,
      chat,
      targetCharacterId,
      manualTargetCharacterId: explicitManualTargetCharacterId,
      mentionedCharacterNames: preparedUserInput.mentionedCharacterNames,
    });
    throwIfAborted(signal);
    const characterNames = availability?.characters.map((character) => character.name) ?? [];
    const regenerateMessageId = readString(input.regenerateMessageId).trim();
    if (availability?.allOffline && !regenerateMessageId) {
      mirrorSavedUserMessageToDiscord({
        deps,
        chat,
        input,
        prepared: preparedUserInput,
        personaName: savedUserPersonaName(savedUserMessage),
      });
      yield { type: "offline", data: { characters: characterNames } };
      yield { type: "done" };
      return;
    }
    if (availability && availability.delayMs > 0 && !regenerateMessageId) {
      yield {
        type: "delayed",
        data: {
          characters: characterNames,
          status: availability.delayStatus,
          delayMs: availability.delayMs,
        },
      };
      await abortableDelay(availability.delayMs, signal);
      throwIfAborted(signal);
      storedMessages = await loadMessagesForGenerationTarget({ storage: deps.storage, chatId, chat, input });
      regenerationTarget = regenerationTargetFromMessages(storedMessages, input.regenerateMessageId);
      generationMessages = await generationHistoryMessages(deps.storage, chatId, storedMessages, input);
      const delayedStoredImageDelivery = await resolveStoredImageAttachmentsForPrompt(
        deps.storage,
        generationMessages,
        skippedStoredImageMessageIds,
      );
      generationMessages = delayedStoredImageDelivery.messages;
      const delayedStoredImageConnectionSupport = applyStoredImageAttachmentConnectionSupport(
        generationMessages,
        connection,
      );
      generationMessages = delayedStoredImageConnectionSupport.messages;
      for (const warning of [...delayedStoredImageDelivery.warnings, ...delayedStoredImageConnectionSupport.warnings]) {
        yield { type: "agent_warning", data: warning };
      }
    }
    if (characterNames.length > 0) {
      yield {
        type: "typing",
        data: { characters: characterNames, ...(input.voiceNote === "send" ? { voiceNote: true } : {}) },
      };
    }
  }
  const prepareContextTiming = generationTimingEvent("prepare-context", prepareContextStartedAt, {
    messageCount: generationMessages.length,
  });
  if (prepareContextTiming) yield prepareContextTiming;
  const isUserMessageRegeneration = isUserRegenerationTarget(regenerationTarget);
  const agentEvents: AgentResult[] = [];
  const continueAssistantResponse = shouldContinueAssistantResponse(input, preparedUserInput, generationMessages);
  const agentInjectionOverrides = normalizedAgentInjectionOverrides(input);
  const turnEmbeddingSource = await turnEmbeddingSourceFor(deps.llm, embeddingConfiguration, earlyRecallEmbedding);
  const memorySearch = await memorySearchWordsWithin(pendingMemorySearchWords);
  throwIfAborted(signal);
  if (pendingMemorySearchWords) {
    const memorySearchTiming = generationTimingEvent(
      memorySearch.late ? "memory-search-words-late" : "memory-search-words",
      pendingMemorySearchWords.startedAt,
    );
    if (memorySearchTiming) yield memorySearchTiming;
  }

  yield { type: "phase", data: "Assembling prompt..." };
  let prompt = directMessages;
  const assemblePromptStartedAt = generationTimingStartedAt();
  // Counted from when the turn's embedding started: early at turn start, or with assembly when there is none.
  const semanticRecallDeadlineAt = (earlyRecallStartedAt ?? assemblePromptStartedAt) + SEMANTIC_RECALL_WAIT_MS;
  const offerSpotifyCommand = await spotifyCommandAvailable(chatForGeneration, deps.integrations);
  let assembly: Awaited<ReturnType<typeof assembleGenerationPrompt>>;
  try {
    assembly = await assembleGenerationPrompt(deps.storage, {
      chat: chatForGeneration,
      storedMessages: generationMessages,
      connection,
      request: input,
      latestUserInput,
      memorySearchWords: memorySearch.words,
      userRegenerationSourceMessage,
      embeddingSource: turnEmbeddingSource,
      semanticConnectionId: embeddingConfiguration.available ? embeddingConfiguration.semanticConnectionId : null,
      semanticRecallDeadlineAt,
      visuals: deps.visuals,
      persistPromptVariables: true,
      regexScripts: await loadTurnRegexScripts(),
      spotifyCommandAvailable: offerSpotifyCommand,
    });
  } catch (error) {
    reportPerformanceTiming("generation.prompt_assembly", assemblePromptStartedAt, "error");
    throw error;
  }
  throwIfAborted(signal);
  const assemblePromptTiming = generationTimingEvent("assemble-prompt", assemblePromptStartedAt, {
    messageCount: generationMessages.length,
    promptMessageCount: assembly.messages.length,
  });
  if (assemblePromptTiming) yield assemblePromptTiming;
  reportPerformanceTiming("generation.prompt_assembly", assemblePromptStartedAt, "ok", {
    messageCount: generationMessages.length,
    promptMessageCount: assembly.messages.length,
  });
  mirrorSavedUserMessageToDiscord({
    deps,
    chat,
    input,
    prepared: preparedUserInput,
    personaName: assembly.persona?.name,
  });

  if (!directMessages) {
    const agentsEnabled = input.impersonateBlockAgents !== true && !isUserMessageRegeneration;
    yield { type: "phase", data: agentsEnabled ? "Running pre-generation agents..." : "Calling model..." };
    const generationAgentInput: GenerationAgentRuntimeInput = {
      chat: chatForGeneration,
      connection,
      storedMessages: generationMessages,
      cadenceMessages: storedMessages,
      characters: assembly.characters,
      persona: assembly.persona,
      activatedLorebookEntries: assembly.activatedLorebookEntries,
      chatSummary: assembly.chatSummary,
      embeddingSource: turnEmbeddingSource,
      debugMode: input.debugMode === true,
      debugSink: input.debugSink,
      hideAutomatedSummarySourceMessages: input.hideAutomatedSummarySourceMessages === true,
      signal,
      forCharacterId: readString(input.forCharacterId).trim() || null,
      regenerateMessageId: readString(input.regenerateMessageId).trim() || null,
      agentInjectionOverrides,
    };
    const runtime = agentsEnabled
      ? await createGenerationAgentRuntime(
          { storage: deps.storage, llm: deps.llm, integrations: deps.integrations, visuals: deps.visuals },
          generationAgentInput,
          (result) => agentEvents.push(result),
        )
      : null;
    throwIfAborted(signal);
    for (const warning of runtime?.agentWarnings ?? []) {
      yield { type: "agent_warning", data: warning };
    }
    for (const result of agentEvents) {
      yield { type: "agent_result", data: result };
    }
    agentEvents.length = 0;

    const reviewableInjections = runtime ? reviewableAgentInjections(runtime.preInjections) : [];
    if (runtime && shouldPauseForAgentInjectionReview(chatForGeneration, input, reviewableInjections)) {
      yield {
        type: "agent_injection_review",
        data: {
          chatId,
          injections: reviewableInjections.map((injection) => ({
            agentType: injection.agentType,
            agentName: injection.agentName || injection.agentType,
            text: injection.text,
          })),
        },
      };
      yield { type: "done" };
      return;
    }

    if (hasPromptAgentData(runtime?.agentData)) {
      assembly = await assembleGenerationPrompt(deps.storage, {
        chat: chatForGeneration,
        storedMessages: generationMessages,
        connection,
        request: input,
        latestUserInput,
        userRegenerationSourceMessage,
        memorySearchWords: memorySearch.words,
        agentData: runtime.agentData,
        embeddingSource: turnEmbeddingSource,
        semanticConnectionId: embeddingConfiguration.available ? embeddingConfiguration.semanticConnectionId : null,
        semanticRecallDeadlineAt,
        visuals: deps.visuals,
        persistPromptVariables: true,
        reusableContext: assembly.reusableContext,
        regexScripts: await loadTurnRegexScripts(),
        spotifyCommandAvailable: offerSpotifyCommand,
      });
      throwIfAborted(signal);
    }
    if (!isUserMessageRegeneration) {
      await consumePendingConnectedInfluences(deps.storage, chatForGeneration);
      throwIfAborted(signal);
    }
    const generationDirectiveMessages = directiveMessages(
      input,
      chat,
      assembly.characters,
      assembly.persona,
      preparedUserInput,
      {
        continueAssistantResponse,
      },
    );
    prompt = withImageAttachments([...assembly.messages, ...generationDirectiveMessages], preparedUserInput.images);
    const promptPreviewMessages = withImageAttachments(
      [...assembly.previewMessages, ...generationDirectiveMessages],
      preparedUserInput.images,
    );

    const mainTools = await buildMainToolDefinitions({
      chat: chatForGeneration,
      storage: deps.storage,
      integrations: deps.integrations,
    });
    const parallelAgents = runtime?.runParallel() ?? Promise.resolve<AgentResult[]>([]);
    yield { type: "phase", data: "Calling model..." };
    const toolRuntimeInput: ToolRuntimeInput = {
      chat: chatForGeneration,
      storedMessages: generationMessages,
      activatedLorebookEntries: assembly.activatedLorebookEntries,
      characters: assembly.characters,
      persona: assembly.persona,
      chatSummary: assembly.chatSummary,
      hideAutomatedSummarySourceMessages: input.hideAutomatedSummarySourceMessages === true,
    };
    const baseMessages: LlmMessage[] = withModeProseShapeGuidance(
      withUserMessageRegenerationRewritePrompt(
        [...prompt, ...generationGuideMessages(input, chatForGeneration)].filter(
          (message): message is LlmMessage => !!message,
        ),
        assembly.userRegenerationSourceMessage,
      ),
      readString(chatForGeneration.mode || chatForGeneration.chatMode),
    );
    const previewMessages = withModeProseShapeGuidance(
      withUserMessageRegenerationRewritePrompt(
        [...promptPreviewMessages, ...generationGuideMessages(input, chatForGeneration)].filter(
          (message): message is LlmMessage => !!message,
        ),
        assembly.userRegenerationSourceMessage,
      ),
      readString(chatForGeneration.mode || chatForGeneration.chatMode),
    );
    const mainParameters = llmParameters(connection, input, chatForGeneration, assembly.parameters);
    const mainContextAttribution = generationContextAttribution(assembly.contextAttributionItems);
    const mainPartial: StreamPartialSink = {
      content: "",
      thinking: "",
      usage: null,
      providerMetadata: null,
      promptSnapshot: null,
    };
    let streamedContent = "";
    let streamedThinking = "";
    let usage: unknown = null;
    let providerMetadata: unknown = null;
    let promptSnapshot: MainGenerationPromptSnapshot | null = null;
    let webResearchRequest: Record<string, unknown> | null = null;
    let webResearchSources: Array<{ title: string; url: string }> = [];
    const modelCallStartedAt = generationTimingStartedAt();
    let reportedFirstToken = false;
    const reportFirstToken = () => {
      if (reportedFirstToken) return;
      reportedFirstToken = true;
      reportPerformanceTiming("generation.first_token", modelCallStartedAt, "ok");
    };
    try {
      ({
        content: streamedContent,
        thinking: streamedThinking,
        usage,
        providerMetadata,
        promptSnapshot,
        webResearchRequest,
        webResearchSources,
      } = yield* streamMainGenerationLoop({
        deps,
        connection,
        input,
        chat: chatForGeneration,
        parameters: mainParameters,
        baseMessages,
        previewMessages,
        contextAttribution: mainContextAttribution,
        promptPresetId: assembly.promptPresetId,
        mainTools,
        toolRuntimeInput,
        signal,
        partial: mainPartial,
        onFirstToken: reportFirstToken,
      }));
    } catch (err) {
      if (!reportedFirstToken) {
        reportPerformanceTiming("generation.first_token", modelCallStartedAt, "error");
      }
      if (mainTools?.characterWebResearchGrant) {
        await deps.storage.patchChatMetadata(chatId, { characterWebResearchGrant: null });
      }
      // On a Stop or recognized stream interruption, persist partial text
      // before the failure propagates, and emit its message event so the
      // client upserts the saved row before clearing the streaming buffer.
      const savedPartial = await persistPartialOnFailure({
        deps,
        chat,
        characters: assembly.characters,
        input,
        connection,
        llm: deps.llm,
        partial: mainPartial,
        chatSummaryFingerprint: assembly.chatSummaryFingerprint,
        signal,
        cause: err,
        existingExtra: await regenerationTargetExtra(deps.storage, chatId, storedMessages, input.regenerateMessageId),
        regenerationTarget,
      });
      if (savedPartial) {
        yield {
          type: savedGenerationEventType(input, regenerationTarget),
          data: savedGenerationEventData(savedPartial),
        };
      }
      throw err;
    }
    if (mainTools?.characterWebResearchGrant) {
      await deps.storage.patchChatMetadata(chatId, { characterWebResearchGrant: null });
    }
    const modelCallTiming = generationTimingEvent("model-call", modelCallStartedAt, {
      promptMessageCount: baseMessages.length,
    });
    if (modelCallTiming) yield modelCallTiming;
    throwIfAborted(signal);
    let content = streamedContent;

    const preSaveAgentResults = isUserMessageRegeneration ? [] : uniqueAgentResults(runtime?.preResults ?? []);
    const preSavePersonaId = readString(chat.personaId).trim();
    const preSaveSpriteExpressions = isUserMessageRegeneration
      ? null
      : spriteExpressionsFromAgentResults(
          preSaveAgentResults,
          runtime?.availableSprites ?? [],
          requiredSpriteExpressionTargetIds(chat, input),
          {
            defaultSourceText: content,
            personaCharacterIds: preSavePersonaId ? new Set([preSavePersonaId]) : undefined,
          },
        );
    content = applyRuntimeRegexScriptSnapshot(await loadTurnRegexScripts(), "ai_output", content, {
      chatCharacterIds: activeCharacterIds(chat),
      targetCharacterId: assistantMessageCharacterId(chat, input),
    });
    throwIfAborted(signal);
    const connected = isUserMessageRegeneration
      ? connectedCommandPassthrough(content)
      : await persistConnectedCommandTags(
          deps.storage,
          chat,
          content,
          deps.integrations,
          deps.llm,
          readString(connection.id) || input.connectionId || null,
          input.imagePromptSettings,
          deps.visuals,
          {
            ...selfieRequestOptions(latestUserInput, generationMessages),
            reactionTarget: conversationReactionTarget(chat, input, generationMessages),
            textsFirstPhoto: textsFirstPhotoOf(input),
            textsFirstCharacterId: textsFirstPhotoOf(input) ? assistantMessageCharacterId(chat, input) : null,
            replyingCharacterId: assistantMessageCharacterId(chat, input),
          },
        );
    throwIfAborted(signal);
    for (const event of connected.events) yield event;
    let displayContent = finalAssistantContent(input, connected.displayContent);
    const automaticRoleplayQuality =
      isUserMessageRegeneration || connected.suppressAssistantMessage
        ? { content: displayContent, correction: null }
        : await applyAutomaticRoleplayQualityCorrection({
            deps,
            chat: chatForGeneration,
            input,
            runtimeInput: generationAgentInput,
            agencyContract: assembly.roleplayAgencyContract,
            content: displayContent,
            signal,
          });
    const roleplayQuality = automaticRoleplayQuality;
    throwIfAborted(signal);
    if (roleplayQuality.content !== displayContent) {
      displayContent = roleplayQuality.content;
    }
    if (displayContent !== connected.displayContent) {
      yield { type: "content_replace", data: displayContent };
    }
    content = displayContent;
    const replyWillBeSaved =
      !connected.suppressAssistantMessage && input.impersonate !== true && !isUserMessageRegeneration;
    const voiceNote = replyWillBeSaved
      ? await voiceNoteForReply(deps, chat, input, assembly.characters, displayContent)
      : { attachment: null, events: [] };
    for (const event of voiceNote.events) yield event;
    throwIfAborted(signal);
    // Interpretations read only the character cards, never the reply, so they are queued before the
    // save: a tab closed the moment the reply lands can't drop them.
    const interpretationsForThisTab = replyWillBeSaved
      ? await queueCharacterInterpretationsForReply(deps, chat, input, connection, assembly.characters)
      : [];
    // Read before the holds below, so nothing between placing them and the save's release can throw.
    const existingExtra = connected.suppressAssistantMessage
      ? undefined
      : await regenerationTargetExtra(deps.storage, chatId, storedMessages, input.regenerateMessageId);
    const summaryQueued = replyWillBeSaved && (await queueConversationSummaryForReply(deps, chat, input, connection));
    // Only a turn whose helpers a recovery would run again holds a job for them.
    const postReplyAgentsTurnId =
      replyWillBeSaved && runtime?.hasPostReplyAgents && deps.storage.backgroundJobs
        ? newPostReplyAgentsTurnId()
        : null;
    // Held from before the save, so no client starts a Keeper backfill or Director refresh that would
    // read this turn half-written, or re-runs helpers this turn is still running, and a tab closed
    // the moment the reply lands still has them stored.
    const postReplyJobs = replyWillBeSaved
      ? await holdPostReplyJobs(deps, input, chat, connection, postReplyAgentsTurnId)
      : null;
    // A turn started while this one's helpers still write what it reads waits for them (bounded).
    const finishHelperWrites = replyWillBeSaved && runtime ? trackPostReplyWork(deps.storage, chatId) : () => {};
    const saved = connected.suppressAssistantMessage
      ? null
      : await saveAssistantMessage({
          storage: deps.storage,
          chat,
          characters: assembly.characters,
          input,
          connection,
          llm: deps.llm,
          content: displayContent,
          thinking: streamedThinking,
          agentResults: preSaveAgentResults,
          noteCount: connected.createdNotes.length + connected.executedCommands.length,
          chatSummaryFingerprint: assembly.chatSummaryFingerprint,
          attachments: voiceNote.attachment
            ? [...connected.assistantAttachments, voiceNote.attachment]
            : connected.assistantAttachments,
          usage,
          providerMetadata,
          promptSnapshot,
          spriteExpressions: preSaveSpriteExpressions,
          contextInjections: isUserMessageRegeneration ? null : (runtime?.preInjections ?? null),
          existingExtra,
          regenerationTarget,
          webResearchRequest,
          clearWebResearchRequest: mainTools?.characterWebResearchGrant != null,
          webResearchSources,
          roleplayQualityCorrection: roleplayQuality.correction,
          postReplyAgentsTurnId,
          answersUserVersion: isUserMessageRegeneration ? null : answeredUserVersion(chat, generationMessages),
        }).catch(async (error: unknown) => {
          finishHelperWrites();
          await postReplyJobs?.release(false);
          throw error;
        });
    const savedAssistantGeneration = !!saved && input.impersonate !== true && !isUserMessageRegeneration;
    const postSaveStartedAt = saved ? generationTimingStartedAt() : null;
    let latestSaved = saved;
    try {
      if (saved) {
        await persistLorebookTimingStatesSafely(
          deps.storage,
          chatId,
          assembly.lorebookTimingStates,
          assembly.lorebookEntryStateOverrides,
        );
      }
      throwIfAborted(signal);
      if (savedAssistantGeneration) {
        await mirrorSavedAssistantMessageToDiscord({
          deps,
          chat,
          characters: assembly.characters,
          input,
          saved,
          content: displayContent,
        });
      }
      if (saved)
        yield { type: savedGenerationEventType(input, regenerationTarget), data: savedGenerationEventData(saved) };
      if (savedAssistantGeneration) {
        await evictStalePromptSnapshotsSafely(deps.storage, chatId);
      }
      throwIfAborted(signal);

      if (!isUserMessageRegeneration) {
        const parallelResults = await parallelAgents;
        throwIfAborted(signal);
        const postResults = runtime && savedAssistantGeneration ? await runtime.runPost(displayContent) : [];
        throwIfAborted(signal);
        let emittedAgentResults = uniqueAgentResults([...parallelResults, ...postResults, ...agentEvents]);
        emittedAgentResults = await generateTrackerAvatarsForResults({
          deps,
          chat: chatForGeneration,
          results: emittedAgentResults,
          baseline: generationTrackerBaseline,
          signal,
        });
        for (const result of emittedAgentResults) {
          yield { type: "agent_result", data: result };
        }
        agentEvents.length = 0;
        const allAgentResults = uniqueAgentResults([...preSaveAgentResults, ...emittedAgentResults]);
        if (saved) {
          const patchedMessages = await patchSavedMessageAgentExtra({
            storage: deps.storage,
            chat: chatForGeneration,
            storedMessages,
            saved: latestSaved,
            results: allAgentResults,
            contextInjections: runtime?.preInjections ?? null,
            availableSprites: runtime?.availableSprites ?? [],
          });
          for (const patched of patchedMessages) {
            const patchedMessageId = messageId(patched);
            if (patchedMessageId && patchedMessageId === messageId(latestSaved)) {
              latestSaved = patched;
              yield {
                type: savedGenerationEventType(input, regenerationTarget),
                data: savedGenerationEventData(patched),
              };
            } else {
              yield { type: "message", data: savedGenerationEventData(patched) };
            }
          }
        }

        // The trackers and agent runs come first: they are what the next turn reads, and an illustration
        // can take a while.
        if (savedAssistantGeneration) {
          await persistTrackerSnapshotSafely(
            deps.storage,
            chatId,
            latestSaved,
            allAgentResults,
            generationTrackerBaseline,
            readString(parseRecord(latestSaved).content),
            deps.onTrackerSnapshotSaved,
            true,
          );
        }
        throwIfAborted(signal);
        await persistAgentResults(deps.storage, chatId, messageId(latestSaved), allAgentResults);
        finishHelperWrites();
        throwIfAborted(signal);

        const hasIllustrationRequest = emittedAgentResults.some((result) => illustratorPromptData(result) !== null);
        if (savedAssistantGeneration && hasIllustrationRequest) {
          yield { type: "phase", data: "Generating illustration..." };
          const illustration = await generateIllustrationAttachments({
            deps,
            chat,
            results: emittedAgentResults,
            reportUnavailable: false,
            signal,
          });
          throwIfAborted(signal);
          for (const event of illustration.events) yield event;
          const patched = await appendSavedMessageAttachments({
            storage: deps.storage,
            saved: latestSaved,
            attachments: illustration.attachments,
          });
          if (patched) {
            latestSaved = patched;
            yield {
              type: savedGenerationEventType(input, regenerationTarget),
              data: savedGenerationEventData(patched),
            };
          }
        }
        throwIfAborted(signal);
        if (savedAssistantGeneration) await markPostReplyAgentsDone(deps.storage, latestSaved, postReplyAgentsTurnId);
      }
      if (postSaveStartedAt) {
        reportPerformanceTiming("generation.post_save", postSaveStartedAt, "ok");
      }
      await postReplyJobs?.release(savedAssistantGeneration);
      yield { type: "done", data: { transcript: visibleTranscript(generationMessages) } };
      if (savedAssistantGeneration) {
        const backgroundMaintenanceStartedAt = generationTimingStartedAt();
        let scheduledTaskCount = 0;
        try {
          await enqueueAutomaticMemoryCaptureSafely(
            deps,
            chat,
            assembly.characters,
            internalOptions.memoryCaptureUserMessage ?? savedUserMessage,
            latestSaved,
            connection,
            input,
          );
          await enqueueStoryConsolidationSafely(deps, chat, connection);
          if (!summaryQueued) scheduleConversationSummaryBackgroundAfterSavedAssistant(deps, chat, input, connection);
          scheduledTaskCount += 3;
          if (interpretationsForThisTab.length > 0) {
            // Only on a runtime without background jobs; queued characters never run here too.
            scheduleSparseCharacterInterpretations(
              { storage: deps.storage, llm: deps.llm },
              {
                characterIds: interpretationsForThisTab,
                connectionId: readString(connection.id) || input.connectionId || null,
              },
            );
            scheduledTaskCount += 1;
          }
          reportPerformanceTiming("generation.background_maintenance", backgroundMaintenanceStartedAt, "ok", {
            scheduledTaskCount,
          });
        } catch (error) {
          reportPerformanceTiming("generation.background_maintenance", backgroundMaintenanceStartedAt, "error");
          throw error;
        }
      }
      return;
    } catch (error) {
      if (postSaveStartedAt) {
        reportPerformanceTiming("generation.post_save", postSaveStartedAt, "error");
      }
      throw error;
    } finally {
      finishHelperWrites();
      // A failed or abandoned turn writes nothing more; let the held jobs run (the backfill repairs it).
      await postReplyJobs?.release(false);
    }
  }

  const directDirectiveMessages = directiveMessages(
    input,
    chat,
    assembly.characters,
    assembly.persona,
    preparedUserInput,
    {
      continueAssistantResponse,
    },
  );
  prompt = withImageAttachments([...(prompt ?? []), ...directDirectiveMessages], preparedUserInput.images);
  const promptPreviewMessagesDirect = withImageAttachments(
    [...assembly.previewMessages, ...directDirectiveMessages],
    preparedUserInput.images,
  );
  yield { type: "phase", data: "Calling model..." };
  const mainToolsDirect = await buildMainToolDefinitions({
    chat: chatForGeneration,
    storage: deps.storage,
    integrations: deps.integrations,
  });
  const toolRuntimeInputDirect: ToolRuntimeInput = {
    chat: chatForGeneration,
    storedMessages: generationMessages,
    activatedLorebookEntries: assembly.activatedLorebookEntries,
    characters: assembly.characters,
    persona: assembly.persona,
    chatSummary: assembly.chatSummary,
    hideAutomatedSummarySourceMessages: input.hideAutomatedSummarySourceMessages === true,
  };
  const directAgentInput: GenerationAgentRuntimeInput = {
    chat: chatForGeneration,
    connection,
    storedMessages: generationMessages,
    cadenceMessages: storedMessages,
    characters: assembly.characters,
    persona: assembly.persona,
    activatedLorebookEntries: assembly.activatedLorebookEntries,
    chatSummary: assembly.chatSummary,
    embeddingSource: turnEmbeddingSource,
    debugMode: input.debugMode === true,
    debugSink: input.debugSink,
    hideAutomatedSummarySourceMessages: input.hideAutomatedSummarySourceMessages === true,
    signal,
    forCharacterId: readString(input.forCharacterId).trim() || null,
    regenerateMessageId: readString(input.regenerateMessageId).trim() || null,
    agentInjectionOverrides,
  };
  const baseMessagesDirect: LlmMessage[] = withModeProseShapeGuidance(
    withUserMessageRegenerationRewritePrompt(
      [...(prompt ?? []), ...generationGuideMessages(input, chatForGeneration)].filter(
        (message): message is LlmMessage => !!message,
      ),
      assembly.userRegenerationSourceMessage,
    ),
    readString(chatForGeneration.mode || chatForGeneration.chatMode),
  );
  const previewMessagesDirect = withModeProseShapeGuidance(
    withUserMessageRegenerationRewritePrompt(
      [...(promptPreviewMessagesDirect ?? []), ...generationGuideMessages(input, chatForGeneration)].filter(
        (message): message is LlmMessage => !!message,
      ),
      assembly.userRegenerationSourceMessage,
    ),
    readString(chatForGeneration.mode || chatForGeneration.chatMode),
  );
  const directParameters = llmParameters(connection, input, chatForGeneration, assembly.parameters);
  const directContextAttribution = generationContextAttribution(assembly.contextAttributionItems);
  const directPartial: StreamPartialSink = {
    content: "",
    thinking: "",
    usage: null,
    providerMetadata: null,
    promptSnapshot: null,
  };
  let streamedContentDirect = "";
  let streamedThinkingDirect = "";
  let usage: unknown = null;
  let providerMetadata: unknown = null;
  let promptSnapshotDirect: MainGenerationPromptSnapshot | null = null;
  let webResearchRequestDirect: Record<string, unknown> | null = null;
  let webResearchSourcesDirect: Array<{ title: string; url: string }> = [];
  const directModelCallStartedAt = generationTimingStartedAt();
  let reportedDirectFirstToken = false;
  const reportDirectFirstToken = () => {
    if (reportedDirectFirstToken) return;
    reportedDirectFirstToken = true;
    reportPerformanceTiming("generation.first_token", directModelCallStartedAt, "ok");
  };
  try {
    ({
      content: streamedContentDirect,
      thinking: streamedThinkingDirect,
      usage,
      providerMetadata,
      promptSnapshot: promptSnapshotDirect,
      webResearchRequest: webResearchRequestDirect,
      webResearchSources: webResearchSourcesDirect,
    } = yield* streamMainGenerationLoop({
      deps,
      connection,
      input,
      chat: chatForGeneration,
      parameters: directParameters,
      baseMessages: baseMessagesDirect,
      previewMessages: previewMessagesDirect,
      contextAttribution: directContextAttribution,
      promptPresetId: assembly.promptPresetId,
      mainTools: mainToolsDirect,
      toolRuntimeInput: toolRuntimeInputDirect,
      signal,
      partial: directPartial,
      onFirstToken: reportDirectFirstToken,
    }));
  } catch (err) {
    if (!reportedDirectFirstToken) {
      reportPerformanceTiming("generation.first_token", directModelCallStartedAt, "error");
    }
    if (mainToolsDirect?.characterWebResearchGrant) {
      await deps.storage.patchChatMetadata(chatId, { characterWebResearchGrant: null });
    }
    // On a Stop or recognized stream interruption, persist partial text
    // before the failure propagates, and emit its message event so the
    // client upserts the saved row before clearing the streaming buffer.
    const savedPartial = await persistPartialOnFailure({
      deps,
      chat,
      characters: assembly.characters,
      input,
      connection,
      llm: deps.llm,
      partial: directPartial,
      chatSummaryFingerprint: assembly.chatSummaryFingerprint,
      signal,
      cause: err,
      existingExtra: await regenerationTargetExtra(deps.storage, chatId, storedMessages, input.regenerateMessageId),
      regenerationTarget,
    });
    if (savedPartial) {
      yield { type: savedGenerationEventType(input, regenerationTarget), data: savedGenerationEventData(savedPartial) };
    }
    throw err;
  }
  if (mainToolsDirect?.characterWebResearchGrant) {
    await deps.storage.patchChatMetadata(chatId, { characterWebResearchGrant: null });
  }
  throwIfAborted(signal);
  let content = streamedContentDirect;
  content = applyRuntimeRegexScriptSnapshot(await loadTurnRegexScripts(), "ai_output", content, {
    chatCharacterIds: activeCharacterIds(chat),
    targetCharacterId: assistantMessageCharacterId(chat, input),
  });
  throwIfAborted(signal);
  const connected = isUserMessageRegeneration
    ? connectedCommandPassthrough(content)
    : await persistConnectedCommandTags(
        deps.storage,
        chat,
        content,
        deps.integrations,
        deps.llm,
        readString(connection.id) || input.connectionId || null,
        input.imagePromptSettings,
        deps.visuals,
        {
          ...selfieRequestOptions(latestUserInput, generationMessages),
          reactionTarget: conversationReactionTarget(chat, input, generationMessages),
          textsFirstPhoto: textsFirstPhotoOf(input),
          textsFirstCharacterId: textsFirstPhotoOf(input) ? assistantMessageCharacterId(chat, input) : null,
          replyingCharacterId: assistantMessageCharacterId(chat, input),
        },
      );
  throwIfAborted(signal);
  for (const event of connected.events) yield event;
  let displayContentDirect = finalAssistantContent(input, connected.displayContent);
  const automaticRoleplayQualityDirect =
    isUserMessageRegeneration || connected.suppressAssistantMessage
      ? { content: displayContentDirect, correction: null }
      : await applyAutomaticRoleplayQualityCorrection({
          deps,
          chat: chatForGeneration,
          input,
          runtimeInput: directAgentInput,
          agencyContract: assembly.roleplayAgencyContract,
          content: displayContentDirect,
          signal,
        });
  const roleplayQualityDirect = automaticRoleplayQualityDirect;
  throwIfAborted(signal);
  if (roleplayQualityDirect.content !== displayContentDirect) {
    displayContentDirect = roleplayQualityDirect.content;
  }
  if (displayContentDirect !== connected.displayContent) {
    yield { type: "content_replace", data: displayContentDirect };
  }
  content = displayContentDirect;
  const replyWillBeSaved =
    !connected.suppressAssistantMessage && input.impersonate !== true && !isUserMessageRegeneration;
  const voiceNoteDirect = replyWillBeSaved
    ? await voiceNoteForReply(deps, chat, input, assembly.characters, displayContentDirect)
    : { attachment: null, events: [] };
  for (const event of voiceNoteDirect.events) yield event;
  throwIfAborted(signal);
  // Interpretations read only the character cards, never the reply, so they are queued before the
  // save: a tab closed the moment the reply lands can't drop them.
  const interpretationsForThisTab = replyWillBeSaved
    ? await queueCharacterInterpretationsForReply(deps, chat, input, connection, assembly.characters)
    : [];
  // Read before the holds below, so nothing between placing them and the save's release can throw.
  const existingExtra = connected.suppressAssistantMessage
    ? undefined
    : await regenerationTargetExtra(deps.storage, chatId, storedMessages, input.regenerateMessageId);
  const summaryQueued = replyWillBeSaved && (await queueConversationSummaryForReply(deps, chat, input, connection));
  // Held from before the save, so no client starts a Keeper backfill or Director refresh that would
  // read this turn half-written, and a tab closed the moment the reply lands still has them stored.
  const postReplyJobs = replyWillBeSaved ? await holdPostReplyJobs(deps, input, chat, connection) : null;
  const saved = connected.suppressAssistantMessage
    ? null
    : await saveAssistantMessage({
        storage: deps.storage,
        chat,
        characters: assembly.characters,
        input,
        connection,
        llm: deps.llm,
        content: displayContentDirect,
        thinking: streamedThinkingDirect,
        agentResults: [],
        noteCount: connected.createdNotes.length + connected.executedCommands.length,
        chatSummaryFingerprint: assembly.chatSummaryFingerprint,
        attachments: voiceNoteDirect.attachment
          ? [...connected.assistantAttachments, voiceNoteDirect.attachment]
          : connected.assistantAttachments,
        usage,
        providerMetadata,
        promptSnapshot: promptSnapshotDirect,
        existingExtra,
        regenerationTarget,
        webResearchRequest: webResearchRequestDirect,
        clearWebResearchRequest: mainToolsDirect?.characterWebResearchGrant != null,
        webResearchSources: webResearchSourcesDirect,
        roleplayQualityCorrection: roleplayQualityDirect.correction,
        contextInjections: isUserMessageRegeneration ? null : agentInjectionOverrides,
        answersUserVersion: isUserMessageRegeneration ? null : answeredUserVersion(chat, generationMessages),
      }).catch(async (error: unknown) => {
        await postReplyJobs?.release(false);
        throw error;
      });
  const savedAssistantGeneration = !!saved && input.impersonate !== true && !isUserMessageRegeneration;
  const directPostSaveStartedAt = saved ? generationTimingStartedAt() : null;
  try {
    if (saved) {
      await persistLorebookTimingStatesSafely(
        deps.storage,
        chatId,
        assembly.lorebookTimingStates,
        assembly.lorebookEntryStateOverrides,
      );
    }
    throwIfAborted(signal);
    if (savedAssistantGeneration) {
      await mirrorSavedAssistantMessageToDiscord({
        deps,
        chat,
        characters: assembly.characters,
        input,
        saved,
        content: displayContentDirect,
      });
    }
    if (saved)
      yield { type: savedGenerationEventType(input, regenerationTarget), data: savedGenerationEventData(saved) };
    if (savedAssistantGeneration) {
      await evictStalePromptSnapshotsSafely(deps.storage, chatId);
    }
    throwIfAborted(signal);
    if (directPostSaveStartedAt) {
      reportPerformanceTiming("generation.post_save", directPostSaveStartedAt, "ok");
    }
    await postReplyJobs?.release(savedAssistantGeneration);
    yield { type: "done" };
    if (savedAssistantGeneration) {
      const backgroundMaintenanceStartedAt = generationTimingStartedAt();
      let scheduledTaskCount = 0;
      try {
        await enqueueAutomaticMemoryCaptureSafely(
          deps,
          chat,
          assembly.characters,
          internalOptions.memoryCaptureUserMessage ?? savedUserMessage,
          saved,
          connection,
          input,
        );
        await enqueueStoryConsolidationSafely(deps, chat, connection);
        if (!summaryQueued) scheduleConversationSummaryBackgroundAfterSavedAssistant(deps, chat, input, connection);
        scheduledTaskCount += 3;
        if (interpretationsForThisTab.length > 0) {
          // Only on a runtime without background jobs; queued characters never run here too.
          scheduleSparseCharacterInterpretations(
            { storage: deps.storage, llm: deps.llm },
            {
              characterIds: interpretationsForThisTab,
              connectionId: readString(connection.id) || input.connectionId || null,
            },
          );
          scheduledTaskCount += 1;
        }
        reportPerformanceTiming("generation.background_maintenance", backgroundMaintenanceStartedAt, "ok", {
          scheduledTaskCount,
        });
      } catch (error) {
        reportPerformanceTiming("generation.background_maintenance", backgroundMaintenanceStartedAt, "error");
        throw error;
      }
    }
  } catch (error) {
    if (directPostSaveStartedAt) {
      reportPerformanceTiming("generation.post_save", directPostSaveStartedAt, "error");
    }
    throw error;
  } finally {
    // A failed or abandoned turn writes nothing more; let the held jobs run (the backfill repairs it).
    await postReplyJobs?.release(false);
  }
}

async function resolveForegroundGenerationConnection(
  storage: StorageGateway,
  chat: JsonRecord,
  primaryConnection: JsonRecord,
  hasImageAttachments: boolean,
): Promise<{ connection: JsonRecord; warnings: ImageAttachmentDeliveryWarning[] }> {
  if (!hasImageAttachments) return { connection: primaryConnection, warnings: [] };

  const visionConnectionId = readString(parseRecord(chat.metadata).visionConnectionId).trim();
  if (!visionConnectionId) return { connection: primaryConnection, warnings: [] };

  const visionConnection = await storage.get<unknown>("connections", visionConnectionId);
  if (!isRecord(visionConnection) || readString(visionConnection.provider).trim() === "image_generation") {
    return { connection: primaryConnection, warnings: [] };
  }
  if (!readString(visionConnection.model).trim()) {
    const visionConnectionName = readString(visionConnection.name).trim() || "The vision connection";
    const primaryConnectionName = readString(primaryConnection.name).trim() || "the chat connection";
    return {
      connection: primaryConnection,
      warnings: [
        imageAttachmentConnectionWarning(
          `${visionConnectionName} has no model configured, so De-Koi used ${primaryConnectionName} for this image instead.`,
        ),
      ],
    };
  }
  return { connection: visionConnection, warnings: [] };
}

function generationGuideMessages(input: StartGenerationInput, _chat: JsonRecord): LlmMessage[] {
  return buildGenerationGuideMessages({
    generationGuide: input.generationGuide,
    generationGuideSource: input.generationGuideSource,
  });
}

function runtimeLlmParameters(
  connection: JsonRecord,
  input: StartGenerationInput,
  chat: JsonRecord,
  parameters: Record<string, unknown>,
): Record<string, unknown> {
  const generationParameters = rerollSeedParameters(input, parameters);
  if (readString(connection.provider).trim() !== "claude_subscription") return generationParameters;
  return {
    ...generationParameters,
    _marinara: {
      chatId: readString(chat.id).trim() || readString(input.chatId).trim(),
      mode: readString(chat.mode || chat.chatMode).trim(),
      regenerateMessageId: readString(input.regenerateMessageId).trim() || null,
      impersonate: input.impersonate === true,
    },
  };
}

function isIntegerSeed(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && Number.isFinite(value);
}

function nextRandomLlmSeed(): number {
  return Math.floor(Math.random() * MAX_RANDOM_LLM_SEED_EXCLUSIVE);
}

function rerollSeedParameters(
  input: StartGenerationInput,
  parameters: Record<string, unknown>,
): Record<string, unknown> {
  if (!readString(input.regenerateMessageId).trim()) return parameters;

  let nextParameters = parameters;
  let nextSeed: number | null = null;
  const freshSeed = () => {
    nextSeed ??= nextRandomLlmSeed();
    return nextSeed;
  };

  if (isIntegerSeed(parameters.seed)) {
    nextParameters = {
      ...nextParameters,
      seed: freshSeed(),
    };
  }

  const custom = parseRecord(parameters.customParameters);
  if (isIntegerSeed(custom.seed)) {
    nextParameters = {
      ...nextParameters,
      customParameters: {
        ...custom,
        seed: freshSeed(),
      },
    };
  }

  const customParams = parseRecord(parameters.custom_params);
  if (isIntegerSeed(customParams.seed)) {
    nextParameters = {
      ...nextParameters,
      custom_params: {
        ...customParams,
        seed: freshSeed(),
      },
    };
  }

  return nextParameters;
}

/**
 * Cap on the number of stream → tool-execute → re-stream iterations the main
 * generation loop will perform before forcing a final turn. Picked defensively
 * to cover realistic multi-step flows (e.g. multi-hop lookup sequences,
 * combat-style dice + state-update interleaves) while preventing runaway loops
 * from broken models that always emit a tool call.
 */
const MAX_MAIN_TOOL_ITERATIONS = 8;
const MAX_MAIN_FINALIZATION_ATTEMPTS = 2;
const MAIN_TOOL_FINALIZATION_INSTRUCTION =
  "Tool use is finished for this response. Do not request or call more tools. Answer the user's original message now in natural prose using only the tool results already present. If the evidence is insufficient, say what you could not verify without narrating tool mechanics.";

function llmChunkText(chunk: { text?: unknown; data?: unknown; error?: unknown; message?: unknown }): string {
  if (typeof chunk.text === "string") return chunk.text;
  if (typeof chunk.data === "string") return chunk.data;
  const data = isRecord(chunk.data) ? chunk.data : {};
  return readString(chunk.message) || readString(chunk.error) || readString(data.message) || readString(data.error);
}

function llmStreamError(chunk: { text?: unknown; data?: unknown }): Error & { code?: string; details?: unknown } {
  const data = parseRecord(chunk.data);
  const code = readString(data.code).trim();
  return Object.assign(new Error(llmChunkText(chunk).trim() || "LLM stream failed"), {
    ...(code ? { code } : {}),
    ...(Object.keys(data).length > 0 ? { details: data } : {}),
  });
}

/**
 * Multi-turn main-character streaming loop.
 *
 * Streams from the LLM, collects any `tool_call` chunks, executes them via
 * `executeMainToolCall`, appends the assistant turn + tool results to the
 * conversation, and re-streams until the model produces a turn with no tool
 * calls (or the iteration cap is hit).
 *
 * Mode-blind by construction: this helper reads no chat-mode flag. The only
 * gate on the tool loop is `mainTools !== null`, which the caller derives from
 * `chat.metadata.enableTools` via `buildMainToolDefinitions`.
 *
 * Tool-result messages are conversation-internal — they are NOT persisted as
 * chat messages. Only the final accumulated text reaches `saveAssistantMessage`.
 */
async function* streamMainGenerationLoop(args: {
  deps: GenerationEngineDeps;
  connection: JsonRecord;
  input: StartGenerationInput;
  chat: JsonRecord;
  parameters: Record<string, unknown>;
  baseMessages: LlmMessage[];
  previewMessages?: LlmMessage[] | null;
  promptPresetId?: string | null;
  lorebookActivationTrace?: MainGenerationPromptSnapshot["lorebookActivationTrace"];
  contextAttribution?: GenerationContextAttribution | null;
  mainTools: MainToolDefinitions | null;
  toolRuntimeInput: ToolRuntimeInput;
  signal: AbortSignal | undefined;
  partial?: StreamPartialSink | null;
  onFirstToken?: () => void;
}): AsyncGenerator<GenerationEvent, MainGenerationLoopResult> {
  const {
    deps,
    connection,
    input,
    chat,
    parameters,
    baseMessages,
    previewMessages,
    promptPresetId,
    lorebookActivationTrace,
    contextAttribution,
    mainTools: initialMainTools,
    toolRuntimeInput,
    signal,
    partial,
    onFirstToken,
  } = args;
  let content = "";
  let thinking = "";
  let providerMetadata: unknown = null;
  const turnUsages: unknown[] = [];
  const conversation: LlmMessage[] = [...baseMessages];
  let promptSnapshot: MainGenerationPromptSnapshot | null = null;
  const recommendedProfile = recommendedGenerationProfileForRequest(connection, input, chat);
  let webResearchRequest: Record<string, unknown> | null = null;
  const webResearchSources: Array<{ title: string; url: string }> = [];
  let mainTools = initialMainTools;
  let releaseAutomaticallyActivatedWebGrant: (() => Promise<void>) | null = null;
  let quietCharacterWebResearchOccurred = false;
  let iteration = 0;
  let finalizationAttempts = 0;
  // Text streamed in the current turn but not yet committed to `content`.
  // Lets the abort `finally` recover an in-flight turn (the `content +=
  // turnContent` commit only runs once the turn's stream completes).
  let inFlightTurn = "";

  try {
    while (true) {
      throwIfAborted(signal);
      iteration++;
      const forceFinalTurn = iteration > MAX_MAIN_TOOL_ITERATIONS;
      if (forceFinalTurn) {
        finalizationAttempts++;
        yield {
          type: "phase",
          data: `Tool-call iteration limit (${MAX_MAIN_TOOL_ITERATIONS}) reached; requesting a final response without tools.`,
        };
      }
      const pendingToolCalls: LLMToolCall[] = [];
      const streamUsages: unknown[] = [];
      let turnProviderMetadata: unknown = null;
      let turnContent = "";
      let turnThinking = "";
      inFlightTurn = "";
      const deferResearchPresentation =
        !forceFinalTurn &&
        mainTools?.characterWebResearchPresentation === "quiet" &&
        [...mainTools.allowedToolNames].some(isCharacterWebToolName);
      const deferredTurnEvents: GenerationEvent[] = [];
      const emitTurnToken = function* (text: string): Generator<GenerationEvent> {
        turnContent += text;
        const event: GenerationEvent = { type: "token", data: text };
        if (deferResearchPresentation) {
          deferredTurnEvents.push(event);
        } else {
          inFlightTurn = turnContent;
          yield event;
        }
      };
      const emitTurnThinking = function* (text: string): Generator<GenerationEvent> {
        turnThinking += text;
        const event: GenerationEvent = { type: "thinking", data: text };
        if (deferResearchPresentation) {
          deferredTurnEvents.push(event);
        } else {
          thinking += text;
          yield event;
        }
      };
      const thinkingParser = createInlineThinkingStreamParser({ customThinkingTags: parameters.customThinkingTags });
      const emitInlineParts = function* (text: string): Generator<GenerationEvent> {
        for (const part of thinkingParser.push(text)) {
          if (!part.text) continue;
          if (part.type === "thinking") {
            yield* emitTurnThinking(part.text);
          } else {
            yield* emitTurnToken(part.text);
          }
        }
      };

      const requestTools = forceFinalTurn ? undefined : mainTools?.toolDefs;
      const requestConversation = forceFinalTurn
        ? [
            ...conversation,
            {
              role: "system" as const,
              content: MAIN_TOOL_FINALIZATION_INSTRUCTION,
              contextKind: "history" as const,
            },
          ]
        : conversation;
      const requestChatMode = readString(chat.mode || chat.chatMode, "conversation");
      const requestFit = fitGenerationRequestToContextWindow(
        requestConversation,
        runtimeLlmParameters(connection, input, chat, parameters),
        connection,
        { chatMode: requestChatMode, tools: requestTools },
      );
      const requestMessages = requestFit.messages;
      const providerRequestMessages = requestMessages.map(providerRequestMessage);
      const requestParameters = requestFit.parameters;
      const requestPreviewMessages = previewMessages?.length
        ? fitGenerationRequestToContextWindow(previewMessages, requestParameters, connection, {
            chatMode: requestChatMode,
            tools: requestTools,
          }).messages
        : null;
      const visibleRequestParameters = providerVisibleLlmParameters(connection, requestParameters, {
        stream: true,
        hasTools: Boolean(requestTools?.length),
      });
      promptSnapshot = {
        messages: providerRequestMessages.map(clonePromptMessage),
        ...(requestPreviewMessages?.length
          ? { previewMessages: requestPreviewMessages.map(providerRequestMessage).map(clonePromptMessage) }
          : {}),
        parameters: cloneSerializableValue(visibleRequestParameters),
        generationProfile: {
          profileId: recommendedProfile.profileId,
          profileVersion: recommendedProfile.profileVersion,
          source: recommendedProfile.source,
          rationale: recommendedProfile.rationale,
          effectiveValues: cloneSerializableValue(visibleRequestParameters),
        },
        promptPresetId: promptPresetId ?? null,
        ...(lorebookActivationTrace ? { lorebookActivationTrace } : {}),
        ...(contextAttribution ? { contextAttribution } : {}),
        ...(requestFit.decision ? { contextFitDecision: requestFit.decision } : {}),
        ...(requestTools?.length ? { tools: cloneSerializableValue(requestTools) } : {}),
      };

      for await (const chunk of deps.llm.stream(
        {
          connectionId: readString(connection.id) || input.connectionId,
          model: readString(connection.model) || undefined,
          messages: providerRequestMessages,
          parameters: requestParameters,
          parametersResolved: true,
          tools: requestTools,
          ...(input.keepStreamedTextOnFailure === true ? { reportRestarts: true } : {}),
        },
        signal,
      )) {
        throwIfAborted(signal);
        if (chunk.type === "text_reset" && input.keepStreamedTextOnFailure === true) {
          // Throw before anything is dropped, so the partial sink still holds the text the user saw.
          throw Object.assign(new Error("The provider restarted the reply, so it stopped at the text shown so far."), {
            code: "llm_stream_text_reset",
          });
        }
        const chunkProviderMetadata = streamChunkProviderMetadata(chunk, input.keepStreamedTextOnFailure === true);
        if (chunkProviderMetadata != null) {
          turnProviderMetadata = mergeProviderMetadata(turnProviderMetadata, chunkProviderMetadata);
          providerMetadata = mergeProviderMetadata(providerMetadata, chunkProviderMetadata);
        }
        if (chunk.type === "token") {
          onFirstToken?.();
          const text = llmChunkText(chunk);
          if (text) {
            yield* emitInlineParts(text);
          }
        } else if (chunk.type === "thinking") {
          const text = llmChunkText(chunk);
          if (text) yield* emitTurnThinking(text);
        } else if (chunk.type === "thinking_progress") {
          const phase = thinkingProgressPhase(chunk.data);
          if (phase) yield { type: "phase", data: phase };
        } else if (chunk.type === "tool_call") {
          const normalized = normalizeToolCall(chunk.data);
          if (normalized) pendingToolCalls.push(normalized);
        } else if (chunk.type === "usage" && chunk.data != null) {
          streamUsages.push(chunk.data);
        } else if (chunk.type === "provider_metadata") {
          continue;
        } else if (chunk.type === "error") {
          throw llmStreamError(chunk);
        }
      }
      const truncatedFinishReason = incompleteFinishReason(turnProviderMetadata);
      if (truncatedFinishReason) {
        throw Object.assign(
          new Error(
            `The reply hit the output limit and stopped early (${truncatedFinishReason}). Raise Max Output Tokens in this chat's generation settings (or on the connection, with Use my own sampling settings on), then retry.`,
          ),
          {
            code: "llm_stream_length",
          },
        );
      }
      const streamUsage = mergeStreamUsageChunks(streamUsages);
      if (streamUsage != null) turnUsages.push(streamUsage);
      for (const part of thinkingParser.flush()) {
        if (!part.text) continue;
        if (part.type === "thinking") {
          yield* emitTurnThinking(part.text);
        } else {
          yield* emitTurnToken(part.text);
        }
      }

      throwIfAborted(signal);
      const hasCharacterWebCall = pendingToolCalls.some((call) =>
        isCharacterWebToolName(call.function?.name || call.name || ""),
      );
      const hideTurn = deferResearchPresentation && hasCharacterWebCall;
      if (deferResearchPresentation && !hideTurn) {
        if (!quietCharacterWebResearchOccurred) thinking += turnThinking;
        for (const event of deferredTurnEvents) {
          if (quietCharacterWebResearchOccurred && event.type === "thinking") continue;
          yield event;
        }
      }
      if (!hideTurn) content += turnContent;
      if (hideTurn) quietCharacterWebResearchOccurred = true;
      inFlightTurn = "";

      if (forceFinalTurn) {
        if (turnContent.trim() || finalizationAttempts >= MAX_MAIN_FINALIZATION_ATTEMPTS) break;
        if (pendingToolCalls.length > 0) {
          conversation.push({
            role: "assistant",
            content: turnContent,
            contextKind: "history",
            tool_calls: pendingToolCalls,
          });
          for (const call of pendingToolCalls) {
            conversation.push({
              role: "tool",
              content: MAIN_TOOL_FINALIZATION_INSTRUCTION,
              contextKind: "history",
              tool_call_id: call.id,
              name: call.function?.name || call.name,
            });
          }
        }
        continue;
      }
      if (!mainTools || pendingToolCalls.length === 0) break;
      const webRequestCall = mainTools.allowedToolNames.has(CHARACTER_WEB_RESEARCH_REQUEST_TOOL_NAME)
        ? pendingToolCalls.find(
            (call) => (call.function?.name || call.name) === CHARACTER_WEB_RESEARCH_REQUEST_TOOL_NAME,
          )
        : undefined;
      let autoApprovedWebRequest: { call: typeof webRequestCall; query: string } | null = null;
      if (webRequestCall) {
        try {
          const raw = webRequestCall.function?.arguments || webRequestCall.arguments || "{}";
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          const query = readString(parsed.query).trim();
          const reason = readString(parsed.reason).trim();
          if (query && reason) {
            const allowedDomains = Array.isArray(parsed.allowedDomains)
              ? parsed.allowedDomains.map((value) => readString(value).trim()).filter(Boolean)
              : [];
            if (mainTools.characterWebResearchPolicy === "always") {
              const activated = await activateAlwaysAllowedCharacterWebResearch({
                storage: deps.storage,
                integrations: deps.integrations,
                chat,
                requestMessageId: readString(webRequestCall.id).trim() || `character-web-request-${iteration}`,
                query,
                allowedDomains,
                releasePrevious: releaseAutomaticallyActivatedWebGrant,
              });
              mainTools = activated.mainTools;
              releaseAutomaticallyActivatedWebGrant = activated.release;
              autoApprovedWebRequest = { call: webRequestCall, query };
            } else {
              webResearchRequest = {
                query,
                reason,
                allowedDomains,
                status: "pending",
              };
              content = characterWebResearchRequestContent(content, reason, mainTools.characterWebResearchPresentation);
              break;
            }
          }
        } catch {
          // Let the bounded tool executor report malformed arguments to the model.
        }
      }
      const turnMetadataRecord = providerMetadataRecord(turnProviderMetadata);
      conversation.push({
        role: "assistant",
        content: turnContent,
        contextKind: "history",
        tool_calls: pendingToolCalls,
        ...(turnMetadataRecord ? { providerMetadata: turnMetadataRecord } : {}),
      });

      for (const call of pendingToolCalls) {
        throwIfAborted(signal);
        if (autoApprovedWebRequest && call === autoApprovedWebRequest.call) {
          conversation.push({
            role: "tool",
            content: JSON.stringify({
              kind: "character_web_research_approved",
              query: autoApprovedWebRequest.query,
              message: "This chat already allows character web research. Continue with the approved exact query.",
            }),
            contextKind: "history",
            tool_call_id: call.id,
            name: CHARACTER_WEB_RESEARCH_REQUEST_TOOL_NAME,
          });
          continue;
        }
        const toolName = call.function?.name || call.name;
        const toolArgs = call.function?.arguments || call.arguments || "{}";
        const hideToolActivity =
          mainTools.characterWebResearchPresentation === "quiet" && isCharacterWebToolName(toolName);
        if (!hideToolActivity) {
          yield { type: "tool_call", data: { id: call.id, name: toolName, arguments: toolArgs } };
        }
        let resultText: string;
        let success = true;
        try {
          resultText = await executeMainToolCall({
            deps: { storage: deps.storage, integrations: deps.integrations },
            input: toolRuntimeInput,
            customTools: mainTools.customTools,
            allowedToolNames: mainTools.allowedToolNames,
            characterWebResearchGrant: mainTools.characterWebResearchGrant,
            characterWebResearchGrantState: mainTools.characterWebResearchGrantState,
            call,
          });
          if (toolName === "search_character_web") {
            const parsed = JSON.parse(resultText) as { results?: Array<{ title?: unknown; url?: unknown }> };
            for (const result of parsed.results ?? []) {
              const url = readString(result.url).trim();
              if (!url || webResearchSources.some((source) => source.url === url)) continue;
              webResearchSources.push({ title: readString(result.title).trim() || url, url });
            }
          }
        } catch (err) {
          success = false;
          resultText = err instanceof Error ? err.message : String(err);
        }
        throwIfAborted(signal);
        if (!hideToolActivity) {
          yield {
            type: "tool_result",
            data: { toolCallId: call.id, name: toolName, result: resultText, success },
          };
        }
        conversation.push({
          role: "tool",
          content: resultText,
          contextKind: "history",
          tool_call_id: call.id,
          name: toolName,
        });
      }
    }
  } finally {
    await releaseAutomaticallyActivatedWebGrant?.();
    // Expose the accumulated turn to the caller even when the stream is
    // aborted mid-flight, so a Stop can persist the partial assistant text
    // instead of discarding it. Runs on the normal return path too, but the
    // caller reads `partial` only when a Stop or recognized stream interruption occurs.
    if (partial) {
      partial.content = content + inFlightTurn;
      partial.thinking = thinking;
      partial.usage = mergeTurnUsages(turnUsages);
      partial.providerMetadata = providerMetadata;
      partial.promptSnapshot = promptSnapshot;
    }
  }

  return {
    content,
    thinking,
    usage: mergeTurnUsages(turnUsages),
    providerMetadata,
    promptSnapshot,
    webResearchRequest,
    webResearchSources,
  };
}

/**
 * A chunk's provider metadata. The provider's `stopReason` is kept only for a caller that keeps streamed text and
 * reads how a reply ended; other replies save, replay and snapshot the metadata they always did.
 */
function streamChunkProviderMetadata(chunk: LlmChunk, keepStopReason: boolean): unknown {
  const metadata = chunk.type === "provider_metadata" ? (chunk.data ?? chunk.providerMetadata) : chunk.providerMetadata;
  if (keepStopReason || !isRecord(metadata) || !("stopReason" in metadata)) return metadata;
  const { stopReason: _stopReason, ...rest } = metadata;
  return Object.keys(rest).length > 0 ? rest : null;
}

/** Phase text for a provider's running estimate of hidden thinking, so a long think does not look stuck. */
function thinkingProgressPhase(data: unknown): string | null {
  const estimatedTokens = isRecord(data) ? data.estimatedTokens : null;
  if (typeof estimatedTokens !== "number" || !Number.isFinite(estimatedTokens) || estimatedTokens <= 0) return null;
  return `Thinking... (~${Math.round(estimatedTokens).toLocaleString("en-US")} tokens)`;
}

/**
 * Merge usage chunks from a single provider stream.
 *
 * Some providers emit cumulative or repeated usage events during one request.
 * Those chunks must not be summed or prompt tokens can be counted multiple
 * times. Latest numeric value wins per key, while sparse chunks still combine
 * distinct fields such as input and output token counts.
 */
function mergeStreamUsageChunks(usages: unknown[]): unknown {
  if (usages.length === 0) return null;
  if (usages.length === 1) return usages[0];
  const records = usages.filter(isRecord);
  if (records.length === 0) return usages[usages.length - 1] ?? null;
  const merged: Record<string, unknown> = {};
  for (const record of records) {
    for (const [key, value] of Object.entries(record)) {
      if (typeof value === "number" && Number.isFinite(value)) {
        merged[key] = value;
      } else if (!(key in merged) || value != null) {
        merged[key] = value;
      }
    }
  }
  return merged;
}

/**
 * Aggregate per-request usage records across a multi-turn tool-call loop.
 *
 * Each LLM turn (every iteration of `streamMainGenerationLoop`) emits its own
 * merged usage record. When the loop runs once with no tool calls, behavior is
 * byte-identical to the provider's final usage object.
 * When the loop iterates 2+ times, numeric leaf fields (prompt/completion/total
 * tokens, cached/reasoning/cost breakdowns) are summed so downstream
 * `generationInfo.usage` reflects total cost, not just the final turn's slice.
 *
 * Falls back to the latest non-null entry when usages have heterogeneous shapes
 * (different providers, different keys) so we never silently report wrong-typed
 * data.
 */
function mergeTurnUsages(usages: unknown[]): unknown {
  if (usages.length === 0) return null;
  if (usages.length === 1) return usages[0];
  const records = usages.filter(isRecord);
  if (records.length === 0) return usages[usages.length - 1] ?? null;
  const merged: Record<string, unknown> = {};
  for (const record of records) {
    for (const [key, value] of Object.entries(record)) {
      if (typeof value === "number" && Number.isFinite(value)) {
        const prev = merged[key];
        merged[key] = typeof prev === "number" && Number.isFinite(prev) ? prev + value : value;
      } else if (!(key in merged)) {
        merged[key] = value;
      }
    }
  }
  return merged;
}
