import { getEffectiveMemoryRecallEnabled, type GenerationContextAttributionItem } from "../contracts/types/chat";
import type {
  CharacterBehavioralInterpretation,
  CharacterData,
  CharacterMemoryPersistence,
} from "../contracts/types/character";
import type { LorebookActivationTrace, LorebookEntryTimingState } from "../contracts/types/lorebook";
import type { ChatMLMessage, MarkerConfig, WrapFormat } from "../contracts/types/prompt";
import { BUILT_IN_AGENTS, enabledChatAgentIds } from "../contracts/types/agent";
import {
  DEFAULT_CONVERSATION_SYSTEM_PROMPT,
  DEFAULT_GROUP_CONVERSATION_SYSTEM_PROMPT,
} from "../contracts/constants/conversation-prompt";
import type { ListChatMemoriesOptions, StorageGateway } from "../capabilities/storage";
import type { VisualAssetGateway } from "../capabilities/visual-assets";
import { injectAtDepth } from "../generation-core/lorebooks/prompt-injector";
import { wrapContent, wrapGroup } from "../generation-core/prompt/format-engine";
import {
  canMergePromptMessages,
  mergeAdjacentMessages,
  mergePromptContextKind,
  promptContextSegments,
  squashLeadingSystemMessages,
} from "../generation-core/prompt/merger";
import { applyRegexScriptsToPromptMessages } from "../generation-core/regex/regex-application";
import { stripConversationPromptTimestamps } from "../modes/chat/core/summaries/transcript-sanitize";
import { reactionHistoryNote, readMessageReactions, USER_REACTOR } from "../modes/chat/core/message-reactions";
import { sentPhotoHistoryNote } from "../modes/chat/autonomous/unprompted-photos";
import { messagesSentDuringReplies, sentDuringReplyHistoryNote } from "../modes/chat/core/sent-during-reply";
import { detectConversationSelfieRequestIntent } from "../modes/chat/commands/selfie-intent";
import { VOICE_NOTE_REPLY_INSTRUCTION, voiceNoteHistoryNote } from "../modes/chat/voice-notes/voice-notes";
import { VOICE_CALL_DELIVERY_INSTRUCTION } from "../modes/chat/voice-call/delivery-tags";
import {
  commandCapabilityEnabled,
  conversationCommandCapabilities,
  conversationCommandPromptEnabled,
} from "../modes/chat/commands/activation";
import {
  hasDeferredCharacterMacros,
  resolveDeferredCharacterMacros,
  resolveMacros,
  type MacroContext,
} from "../shared/macros/macro-engine";
import { collapseExcessBlankLines } from "../shared/text/newlines";
import { cleanPromptText, stripPromptComments } from "../shared/text/prompt-comments";
import { prepareMemoryPromptContent, resolveMemoryUserIdentity } from "./memory-prompt-content";
import {
  attributionForChatHistory,
  attributionForChatSummary,
  attributionForLorebookEntries,
  attributionForMemoryRecall,
} from "./context-attribution";
import { formatZonedDate, formatZonedTime, getZonedWeekdayName, normalizeUserTimeZone } from "../shared/time/timezone";
import { compactQuestProgressForContext } from "../shared/tracker-state/player-stats";
import { buildCampaignContext } from "../modes/roleplay/campaign/campaign-context";
import { thrownAwayVersions } from "../modes/roleplay/campaign/campaign-swipes";
import { buildContinuityDirectorContext } from "../modes/roleplay/continuity-director/continuity-director-context";
import { fanficChapterLayout } from "../modes/fanfic/chapter-refs";
import {
  buildFanficCommentSegments,
  loadFanficCommentContext,
  type FanficCommentContext,
} from "../modes/fanfic/comments";
import { readFanficLedger, renderFanficLedgerForPrompt } from "../modes/fanfic/ledger";
import { buildFanficLinkedChatsSection, buildLinkedFicContext } from "../modes/fanfic/links";
import { fanficLoreScanMessages } from "../modes/fanfic/lore";
import {
  buildFanficSystemSegments,
  fanficInvolvesPersona,
  fanficUserReplacement,
  labelFanficChapterHistory,
  renderFanficCastCards,
} from "../modes/fanfic/prompts";
import { fanficTitle, readFanficState } from "../modes/fanfic/request";
import { fingerprintChatSummary } from "../shared/text/chat-summary-fingerprint";
import { activeCharacterIds } from "./active-characters";
import { buildCanonicalMemoryContext } from "./canonical-memory-context";
import { buildStoryContinuityContext } from "./story-continuity-context";
import { memorySearchQuery } from "./memory-search-words";
import { settleByDeadline } from "./semantic-recall-deadline";
import { distinctiveMatch, distinctiveTermWeights, queryTermFocus } from "./distinctive-terms";
import { trimRecalledMemory, type RecallTrimFocus } from "./recall-trim";
import { epistemicSubjectsForGeneration } from "./epistemic-context";
import {
  buildBehavioralExamplePool,
  selectBehavioralExamples,
  type BehavioralExampleSelection,
} from "./behavioral-example-pool";
import { packBehavioralInterpretation } from "./behavioral-interpretation";
import { prioritizeMemoryRecallAgainstCharacterMemories, type MemoryRecallPrioritySkipped } from "./context-priority";
import { conversationContextFocus, isFocusedConversationVoiceExamples } from "./conversation-context-focus";
import { characterWillNote } from "./character-will";
import { buildConversationFreshnessGuidance } from "./conversation-freshness";
import { buildReplySteeringGuidance } from "./reply-steering";
import { habitScanGuidance, readHabitScan, type HabitScanGuidanceOptions } from "./habit-scan";
import { analyzeRoleplayHistory } from "./roleplay-quality-signals";
import {
  generationParameterSources,
  mergeStoredGenerationParameters,
  recommendedGenerationProfileForRequest,
  type StoredGenerationParameters,
} from "./generate-route-utils";
import { applyRecommendedPromptBudgetGuidance } from "./recommended-generation-profile";
import { effectiveMaxContext } from "./context-window";
import { buildGenerationPromptPresetCandidates } from "./prompt-preset-selection";
import { buildSummaryContextProjection, type SummaryContextProjection } from "./summary-context";
import { compactHistorySelectionForCoveredSummaries } from "./summary-history-compaction";
import {
  bySortOrder,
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
  lorebookActivatedEntryForEvent,
  scanActiveLorebooks,
  type ActiveLorebookIncludedPositions,
  type ActiveLorebookScannerResult,
  type BudgetSkippedLorebookEntry,
} from "./active-lorebook-scanner";

export interface GenerationCharacterContext {
  id: string;
  name: string;
  description: string;
  avatarUrl?: string;
  avatarFilePath?: string;
  avatarFilename?: string;
  personality?: string;
  scenario?: string;
  creatorNotes?: string;
  publicProfile?: GenerationCharacterPublicProfile;
  systemPrompt?: string;
  backstory?: string;
  appearance?: string;
  mesExample?: string;
  firstMes?: string;
  alternateGreetings?: string[];
  postHistoryInstructions?: string;
  depthPrompt?: GenerationCharacterDepthPrompt;
  behavioralInterpretation?: string;
  memories?: string[];
  memoryPersistence?: CharacterMemoryPersistence;
  tags: string[];
}

interface GenerationCharacterDepthPrompt {
  prompt: string;
  depth: number;
  role: "system" | "user" | "assistant";
}

interface GenerationCharacterPublicProfile {
  displayName?: string;
  handle?: string;
  bio?: string;
}

export interface GenerationPersonaContext {
  id?: string;
  name: string;
  description: string;
  avatarUrl?: string;
  avatarFilePath?: string;
  avatarFilename?: string;
  personality?: string;
  backstory?: string;
  appearance?: string;
  scenario?: string;
  tags: string[];
  personaStats?: { enabled: boolean; bars: Array<{ name: string; value: number; max: number; color: string }> };
  rpgStats?: {
    enabled: boolean;
    attributes: Array<{ name: string; value: number }>;
    hp: { value: number; max: number };
  };
}

export interface PromptAssemblyResult {
  messages: ChatMLMessage[];
  previewMessages: ChatMLMessage[];
  promptPresetId: string | null;
  parameters: StoredGenerationParameters | null;
  wrapFormat: WrapFormat;
  userRegenerationSourceMessage: ChatMLMessage | null;
  characters: GenerationCharacterContext[];
  persona: GenerationPersonaContext | null;
  activatedLorebookEntries: Array<{
    id: string;
    lorebookId: string;
    name: string;
    content: string;
    tag: string;
    matchedKeys: string[];
    order: number;
    constant: boolean;
  }>;
  lorebookTimingStates: Record<string, LorebookEntryTimingState> | null;
  lorebookEntryStateOverrides: Record<string, { ephemeral?: number | null; enabled?: boolean }> | null;
  budgetSkippedLorebookEntries: BudgetSkippedLorebookEntry[];
  lorebookActivationTrace: LorebookActivationTrace;
  contextAttributionItems: GenerationContextAttributionItem[];
  chatSummary: string | null;
  chatSummaryFingerprint: string | null;
  roleplayAgencyContract: string | null;
  reusableContext: PromptAssemblyReusableContext;
}

export interface PromptAssemblyInput {
  chat: JsonRecord;
  storedMessages: JsonRecord[];
  connection: JsonRecord;
  request: JsonRecord;
  latestUserInput: string;
  /** Memory search words for the keyword side of memory lookups (see memory-search-words.ts). */
  memorySearchWords?: string | null;
  userRegenerationSourceMessage?: ChatMLMessage | null;
  agentData?: Record<string, string>;
  embeddingSource?: {
    embed(
      texts: string[],
      request?: { connectionId?: string | null; model?: string | null },
    ): Promise<number[][] | null>;
  } | null;
  /** Explicit null disables semantic retrieval while preserving lexical recall. */
  semanticConnectionId?: string | null;
  /** Epoch ms after which memory lookups stop waiting for the embedding and use keyword matches alone. */
  semanticRecallDeadlineAt?: number | null;
  visuals?: VisualAssetGateway;
  persistPromptVariables?: boolean;
  reusableContext?: PromptAssemblyReusableContext;
  regexScripts?: JsonRecord[];
  /** Offer `[spotify: …]` to Conversation characters (Spotify is the Music Player source and connected). */
  spotifyCommandAvailable?: boolean;
}

interface PromptAssemblyReusableContext {
  chatMeta: JsonRecord;
  chatMode: string;
  storedMessages: JsonRecord[];
  characters: GenerationCharacterContext[];
  persona: GenerationPersonaContext | null;
  selectedPreset: SelectedPromptPreset | null;
  presetId: string | null;
  promptParameters: StoredGenerationParameters | null;
  maxContext: number | null;
  wrapFormat: WrapFormat;
  groupScenarioOverride: GroupScenarioOverride;
  promptCharacters: GenerationCharacterContext[];
  baseLorebookIncludedPositions: ActiveLorebookIncludedPositions;
  loreScan: ActiveLorebookScannerResult;
  processedLore: ActiveLorebookScannerResult["processedLore"];
  summary: string | null;
  summaryCoversPriorHistory: boolean;
  memoryRecallBlock: string | null;
  canonicalMemoryBlock: string | null;
  storyContinuityBlock: string | null;
  contextAttributionItems: GenerationContextAttributionItem[];
  history: ChatMLMessage[];
  greetingPromptVariables: Record<string, string>;
  userRegenerationSourceFingerprint: string | null;
  macroSensitiveScope: {
    deferCharacterMacros: boolean;
    targetCharacterId: string | null;
  };
}

type PromptSectionRecord = JsonRecord & {
  role?: unknown;
  content?: unknown;
  name?: unknown;
  identifier?: unknown;
  markerConfig?: unknown;
  groupId?: unknown;
};

type PromptChoiceBlockRecord = JsonRecord & {
  variableName?: unknown;
  options?: unknown;
  multiSelect?: unknown;
  separator?: unknown;
  randomPick?: unknown;
};

type PromptGroupRecord = JsonRecord & {
  id?: unknown;
  name?: unknown;
  enabled?: unknown;
};

type PromptPresetBundle = {
  preset: JsonRecord;
  sections: PromptSectionRecord[];
  groups: PromptGroupRecord[];
  choiceBlocks: PromptChoiceBlockRecord[];
};

type PromptAssemblyEntry = ChatMLMessage & {
  promptGroupId?: string | null;
  promptGroupName?: string | null;
};

type PromptDepthEntry = {
  content: string;
  role: "system" | "user" | "assistant";
  depth: number;
  order: number;
  contextKind: NonNullable<ChatMLMessage["contextKind"]>;
  contextPriority: number;
  displayName?: string;
};

type GroupScenarioOverride = {
  enabled: boolean;
  text: string;
};

const NO_GROUP_SCENARIO_OVERRIDE: GroupScenarioOverride = { enabled: false, text: "" };

interface SelectedPromptPreset {
  id: string;
  preset: JsonRecord | null;
  sections: PromptSectionRecord[];
  groups: PromptGroupRecord[];
  variables: Record<string, string>;
  choiceVariableNames: string[];
  parameters: StoredGenerationParameters | null;
  wrapFormat: WrapFormat | null;
}

const TRACKER_AGENT_IDS = new Set(
  BUILT_IN_AGENTS.filter((agent) => agent.category === "tracker").map((agent) => agent.id),
);
const TRACKER_PROMPT_METADATA_KEYS = new Set([
  "id",
  "chatId",
  "createdAt",
  "updatedAt",
  "target",
  "targetKind",
  "targetMessageId",
  "messageId",
  "assistantMessageId",
  "turnId",
  "swipeIndex",
  "committed",
  "manual",
  "targetVisible",
  "version",
  "avatarPath",
  "portraitFocusX",
  "portraitFocusY",
  "portraitZoom",
  "characterId",
  "statId",
  "inventoryItemId",
  "objectiveId",
  "questEntryId",
  "customFieldId",
  "color",
]);

function dataRecord(record: JsonRecord): JsonRecord {
  const data = parseRecord(record.data);
  return Object.keys(data).length > 0 ? data : record;
}

function field(source: JsonRecord, key: string): string {
  return cleanPromptText(readString(source[key]));
}

function rawField(source: JsonRecord, key: string): string {
  return readString(source[key]).trim();
}

function stringRecord(value: unknown): Record<string, string> {
  const record = parseRecord(value);
  return Object.fromEntries(
    Object.entries(record)
      .filter((entry): entry is [string, string | number | boolean] =>
        ["string", "number", "boolean"].includes(typeof entry[1]),
      )
      .map(([key, entry]) => [key, String(entry)]),
  );
}

function normalizeWrapFormat(value: unknown): WrapFormat | null {
  return value === "xml" || value === "markdown" || value === "none" ? value : null;
}

function primitiveChoiceValue(value: unknown): string | null {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : null;
}

function selectedChoiceCandidates(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap((entry) => primitiveChoiceValue(entry) ?? []);
  const single = primitiveChoiceValue(value);
  return single === null ? [] : [single];
}

function promptChoiceOptionValues(block: PromptChoiceBlockRecord): string[] {
  const values: string[] = [];
  const seen = new Set<string>();
  for (const option of parseArray(block.options)) {
    const value = isRecord(option) ? primitiveChoiceValue(option.value) : primitiveChoiceValue(option);
    if (value === null || seen.has(value)) continue;
    seen.add(value);
    values.push(value);
  }
  return values;
}

function choiceBlockVariableName(block: PromptChoiceBlockRecord): string {
  return readString(block.variableName ?? block.variable_name).trim();
}

function hasOwnChoice(record: JsonRecord, name: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, name);
}

function normalizedSelectionValue(
  value: unknown,
  block: PromptChoiceBlockRecord,
  hasSelection: boolean,
): string | null {
  const optionValues = promptChoiceOptionValues(block);
  if (optionValues.length === 0) return null;

  const validValues = new Set(optionValues);
  const candidates = selectedChoiceCandidates(value);
  const values = candidates.filter((entry, index) => validValues.has(entry) && candidates.indexOf(entry) === index);

  if (boolish(block.multiSelect ?? block.multi_select, false)) {
    if (values.length === 0) return hasSelection ? "" : (optionValues[0] ?? null);
    if (boolish(block.randomPick ?? block.random_pick, false)) {
      return values[Math.floor(Math.random() * values.length)] ?? values[0] ?? null;
    }
    return values.join(readString(block.separator, ", "));
  }

  if (values.length === 0) {
    return hasSelection ? "" : (optionValues[0] ?? null);
  }

  return values[0] ?? null;
}

function promptChoiceVariables(input: {
  defaultChoices: unknown;
  chatChoices: unknown;
  blocksByName: Map<string, PromptChoiceBlockRecord>;
}): Record<string, string> {
  const defaultChoices = parseRecord(input.defaultChoices);
  const chatChoices = parseRecord(input.chatChoices);
  const variables: Record<string, string> = {};
  for (const [name, block] of input.blocksByName.entries()) {
    const hasChatChoice = hasOwnChoice(chatChoices, name);
    const hasDefaultChoice = hasOwnChoice(defaultChoices, name);
    const value = hasChatChoice ? chatChoices[name] : hasDefaultChoice ? defaultChoices[name] : undefined;
    const normalized = normalizedSelectionValue(value, block, hasChatChoice || hasDefaultChoice);
    if (normalized !== null) variables[name] = normalized;
  }
  return variables;
}

function resolvePromptChoiceVariableMacros(
  macros: MacroContext,
  variableNames: string[],
  deferCharacterMacros: boolean,
): void {
  const uniqueNames = new Set(variableNames);
  for (const name of uniqueNames) {
    const value = macros.variables[name];
    if (value === undefined || !value.includes("{{")) continue;
    macros.variables[name] = resolvePromptMacros(value, macros, deferCharacterMacros);
  }
}

function chatPromptVariables(chat: JsonRecord): Record<string, string> {
  return {
    ...stringRecord(chat.variableValues),
    ...stringRecord(chat.promptVariables),
  };
}

function loadCharacterContext(record: JsonRecord, chat?: JsonRecord): GenerationCharacterContext {
  const data = dataRecord(record);
  const extensions = parseRecord(data.extensions);
  const name = field(data, "name") || field(record, "name") || "Character";
  const behavioralInterpretation = packBehavioralInterpretation(
    data as unknown as CharacterData,
    record.behavioralInterpretation as CharacterBehavioralInterpretation | undefined,
  );
  return {
    id: field(record, "id") || field(data, "id") || name,
    name,
    description: field(data, "description") || field(record, "description"),
    avatarUrl:
      rawField(data, "avatarPath") ||
      rawField(data, "avatarUrl") ||
      rawField(data, "avatar") ||
      rawField(record, "avatarPath") ||
      rawField(record, "avatarUrl") ||
      rawField(record, "avatar") ||
      undefined,
    avatarFilePath: rawField(data, "avatarFilePath") || rawField(record, "avatarFilePath") || undefined,
    avatarFilename: rawField(data, "avatarFilename") || rawField(record, "avatarFilename") || undefined,
    personality: field(data, "personality") || undefined,
    scenario: field(data, "scenario") || undefined,
    creatorNotes: field(data, "creator_notes") || field(data, "creatorNotes") || undefined,
    publicProfile: characterPublicProfile(extensions),
    systemPrompt: field(data, "system_prompt") || field(data, "systemPrompt") || undefined,
    // The editor and Deki write character backstory/appearance to extensions; top-level copies are legacy fallbacks.
    backstory: field(extensions, "backstory") || field(data, "backstory") || undefined,
    appearance: field(extensions, "appearance") || field(data, "appearance") || undefined,
    mesExample: field(data, "mes_example") || field(data, "mesExample") || undefined,
    firstMes: field(data, "first_mes") || field(data, "firstMes") || undefined,
    alternateGreetings: stringArray(data.alternate_greetings ?? data.alternateGreetings),
    postHistoryInstructions:
      field(data, "post_history_instructions") || field(data, "postHistoryInstructions") || undefined,
    depthPrompt: characterDepthPrompt(data, extensions),
    behavioralInterpretation: behavioralInterpretation || undefined,
    memories: sameDayCharacterMemories(extensions, chat),
    memoryPersistence: record.memoryPersistence === "chat" ? "chat" : "character",
    tags: stringArray(data.tags ?? record.tags),
  };
}

function characterPublicProfile(extensions: JsonRecord): GenerationCharacterPublicProfile | undefined {
  const profile = parseRecord(extensions.publicProfile);
  const displayName = field(profile, "displayName") || field(profile, "name");
  const handle = field(profile, "handle");
  const bio = field(profile, "bio");

  if (!displayName && !handle && !bio) return undefined;
  return {
    displayName: displayName || undefined,
    handle: handle || undefined,
    bio: bio || undefined,
  };
}

function characterPublicProfileText(profile: GenerationCharacterPublicProfile | undefined): string {
  if (!profile) return "";
  const parts = [
    profile.displayName ? "Display name: " + profile.displayName : "",
    profile.handle ? "Handle: " + profile.handle : "",
    profile.bio ? "Bio: " + profile.bio : "",
  ].filter(Boolean);
  return parts.join("\n");
}

function normalizeDepthPromptRole(value: unknown): "system" | "user" | "assistant" {
  return value === "user" || value === "assistant" ? value : "system";
}

function normalizeDepthPromptDepth(value: unknown): number {
  return Math.max(0, Math.floor(readNumber(value, 4)));
}

function characterDepthPrompt(data: JsonRecord, extensions: JsonRecord): GenerationCharacterDepthPrompt | undefined {
  const promptValue = extensions.depth_prompt ?? data.depth_prompt;
  const depthPrompt = parseRecord(promptValue);
  const objectPrompt = readString(depthPrompt.prompt).trim();
  const stringPrompt = typeof promptValue === "string" ? promptValue.trim() : "";
  const prompt = cleanPromptText(objectPrompt || stringPrompt);
  if (!prompt) return undefined;
  return {
    prompt,
    depth: normalizeDepthPromptDepth(depthPrompt.depth ?? extensions.depth_prompt_depth ?? data.depth_prompt_depth),
    role: normalizeDepthPromptRole(depthPrompt.role ?? extensions.depth_prompt_role ?? data.depth_prompt_role),
  };
}

function characterMemoryDate(value: unknown): string {
  const raw = readString(value).trim();
  return /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(raw) ? raw.slice(0, 10) : "";
}

function originSceneChatIds(chat: JsonRecord | undefined): Set<string> {
  const metadata = parseRecord(chat?.metadata);
  return new Set(
    parseArray(metadata.roleplaySceneHistory)
      .filter(isRecord)
      .map((entry) => readString(entry.sceneChatId).trim())
      .filter(Boolean),
  );
}

function sceneMemoryBelongsToOriginChat(memory: JsonRecord, chat: JsonRecord | undefined, sceneChatIds: Set<string>) {
  const chatId = readString(chat?.id).trim();
  if (!chatId) return false;
  const originChatId = readString(memory.originChatId).trim();
  if (originChatId) return originChatId === chatId;
  const sceneChatId = readString(memory.sceneChatId).trim();
  return !!sceneChatId && sceneChatIds.has(sceneChatId);
}

function sameDayCharacterMemories(extensions: JsonRecord, chat?: JsonRecord): string[] {
  const today = nowIso().slice(0, 10);
  const sceneChatIds = originSceneChatIds(chat);
  return parseArray(extensions.characterMemories)
    .filter(isRecord)
    .filter((memory) => characterMemoryDate(memory.createdAt) === today)
    .filter((memory) => !sceneMemoryBelongsToOriginChat(memory, chat, sceneChatIds))
    .map((memory) => {
      const summary = prepareMemoryPromptContent(cleanPromptText(readString(memory.summary).trim()));
      if (!summary) return "";
      const createdDate = characterMemoryDate(memory.createdAt);
      const from = readString(memory.from).trim();
      return `- ${createdDate}${from ? ` from ${from}` : ""}: ${summary}`;
    })
    .filter(Boolean)
    .slice(-8);
}

function loadPersonaContext(record: JsonRecord): GenerationPersonaContext {
  const data = dataRecord(record);
  const personaStats = personaStatsContext(data.personaStats ?? record.personaStats);
  return {
    id: readString(record.id).trim() || undefined,
    name: field(data, "name") || field(record, "name") || "User",
    description: personaDescriptionWithActiveAltDescriptions(data, record),
    avatarUrl:
      rawField(data, "avatarPath") ||
      rawField(data, "avatarUrl") ||
      rawField(data, "avatar") ||
      rawField(record, "avatarPath") ||
      rawField(record, "avatarUrl") ||
      rawField(record, "avatar") ||
      undefined,
    avatarFilePath: rawField(data, "avatarFilePath") || rawField(record, "avatarFilePath") || undefined,
    avatarFilename: rawField(data, "avatarFilename") || rawField(record, "avatarFilename") || undefined,
    personality: field(data, "personality") || undefined,
    backstory: field(data, "backstory") || undefined,
    appearance: field(data, "appearance") || undefined,
    scenario: field(data, "scenario") || undefined,
    tags: stringArray(data.tags ?? record.tags),
    personaStats,
    rpgStats: personaRpgStatsContext(data, record),
  };
}

function personaDescriptionWithActiveAltDescriptions(data: JsonRecord, record: JsonRecord): string {
  const base = field(data, "description") || field(record, "description");
  const extensions = activePersonaAltDescriptionTexts(
    data.altDescriptions ?? record.altDescriptions ?? parseRecord(data.extensions).altDescriptions,
  );
  return [base, ...extensions].filter(Boolean).join("\n");
}

function activePersonaAltDescriptionTexts(value: unknown): string[] {
  return parseArray(value)
    .map(parseRecord)
    .filter((entry) => boolish(entry.active, false))
    .map((entry) => cleanPromptText(readString(entry.content)))
    .filter(Boolean);
}

function personaStatsContext(value: unknown): GenerationPersonaContext["personaStats"] | undefined {
  return isPersonaStats(value);
}

function personaRpgStatsContext(
  data: JsonRecord,
  record: JsonRecord,
): GenerationPersonaContext["rpgStats"] | undefined {
  return (
    isRpgStats(data.rpgStats) ??
    isRpgStats(parseRecord(data.personaStats).rpgStats) ??
    isRpgStats(parseRecord(record.personaStats).rpgStats)
  );
}

function isPersonaStats(value: unknown): GenerationPersonaContext["personaStats"] | undefined {
  const record = parseRecord(value);
  if (typeof record.enabled !== "boolean" || !Array.isArray(record.bars)) return undefined;
  const bars = record.bars.filter(
    (bar): bar is { name: string; value: number; max: number; color: string } =>
      isRecord(bar) &&
      typeof bar.name === "string" &&
      typeof bar.value === "number" &&
      typeof bar.max === "number" &&
      typeof bar.color === "string",
  );
  return { enabled: record.enabled, bars };
}

function isRpgStats(value: unknown): GenerationPersonaContext["rpgStats"] | undefined {
  const record = parseRecord(value);
  if (typeof record.enabled !== "boolean" || !isRecord(record.hp)) return undefined;
  const attributes = Array.isArray(record.attributes)
    ? record.attributes.filter(
        (attr): attr is { name: string; value: number } =>
          isRecord(attr) && typeof attr.name === "string" && typeof attr.value === "number",
      )
    : [];
  const hp = {
    value: readNumber(record.hp.value, 0),
    max: readNumber(record.hp.max, 0),
  };
  return { enabled: record.enabled, attributes, hp };
}

export async function loadCharacters(storage: StorageGateway, chat: JsonRecord): Promise<GenerationCharacterContext[]> {
  const ids = activeCharacterIds(chat);
  const rows = await Promise.all(ids.map((id) => storage.get<JsonRecord>("characters", id)));
  return rows.filter(isRecord).map((row) => loadCharacterContext(row, chat));
}

export async function loadPersona(storage: StorageGateway, chat: JsonRecord): Promise<GenerationPersonaContext | null> {
  const personaId = readString(chat.personaId).trim();
  if (personaId) {
    const row = await storage.get<JsonRecord>("personas", personaId);
    return isRecord(row) ? loadPersonaContext(row) : null;
  }
  const active = (await storage.list<JsonRecord>("personas")).find(
    (persona) => boolish(persona.isActive, false) || boolish(persona.active, false),
  );
  return active ? loadPersonaContext(active) : null;
}

/**
 * Lorebook text for a one-off call that isn't a chat turn (the fanfic outline): the chat's active lorebooks,
 * keyword-matched against `scanText`, macros resolved the way a turn resolves them. Timed-entry state is
 * left alone, so planning never uses up a sticky or cooldown entry.
 */
export async function scanLorebooksForText(
  storage: StorageGateway,
  chat: JsonRecord,
  scanText: string,
): Promise<string> {
  const [characters, persona] = await Promise.all([loadCharacters(storage, chat), loadPersona(storage, chat)]);
  const storedMessages: JsonRecord[] = scanText.trim() ? [{ role: "user", content: scanText }] : [];
  const macros = macroContext({
    chat,
    connection: {},
    storedMessages,
    characters,
    persona,
    latestUserInput: scanText,
    request: {},
    groupScenarioOverride: groupScenarioOverride(parseRecord(chat.metadata)),
  });
  const scan = await scanActiveLorebooks({
    storage,
    chat,
    characters,
    persona,
    storedMessages,
    latestUserInput: scanText,
    ignoreTiming: true,
    contentResolver: {
      resolve: (content) => cleanPromptText(resolvePromptMacros(content, macros, false)),
      snapshotVariables: () => snapshotMacroVariables(macros),
    },
  });
  const lore = scan.processedLore;
  return [lore.worldInfoBefore, lore.worldInfoAfter, ...lore.depthEntries.map((entry) => entry.content)]
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n\n");
}

function normalizedCharacterFieldName(fieldName: string): string {
  return fieldName.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

function groupScenarioOverride(meta: JsonRecord): GroupScenarioOverride {
  if (!boolish(meta.groupScenarioOverride, false)) return NO_GROUP_SCENARIO_OVERRIDE;
  return { enabled: true, text: cleanPromptText(readString(meta.groupScenarioText).trim()) };
}

function promptPresetCandidates(
  chat: JsonRecord,
  connection: JsonRecord,
  request: JsonRecord,
  defaultPromptId: string | null,
) {
  const mode = readString(chat.mode || chat.chatMode, "conversation");
  const candidates = buildGenerationPromptPresetCandidates({
    chatMode: mode,
    chatPromptPresetId: chat.promptPresetId,
    connectionPromptPresetId: connection.promptPresetId,
    impersonate: request.impersonate === true,
    impersonatePromptPresetId: request.impersonatePresetId,
    requestPromptPresetId: readString(request.promptPresetId).trim() || readString(request.presetId).trim(),
  });
  if (mode !== "conversation" && defaultPromptId && !candidates.some((candidate) => candidate.id === defaultPromptId)) {
    return [...candidates, { id: defaultPromptId }];
  }
  return candidates;
}

async function loadDefaultPromptId(storage: StorageGateway): Promise<string | null> {
  const prompts = await storage.list<JsonRecord>("prompts");
  return (
    prompts
      .find((prompt) => boolish(prompt.isDefault ?? prompt.default, false))
      ?.id?.toString()
      .trim() || null
  );
}

async function loadPromptSections(storage: StorageGateway, presetId: string): Promise<PromptSectionRecord[]> {
  const sections = await storage.list<PromptSectionRecord>("prompt-sections", { filters: { presetId } });
  return sections.filter(isRecord).sort(bySortOrder);
}

async function loadPromptChoiceBlocks(storage: StorageGateway, presetId: string): Promise<PromptChoiceBlockRecord[]> {
  const blocks = await storage.list<PromptChoiceBlockRecord>("prompt-variables", { filters: { presetId } });
  return blocks.filter(isRecord).sort(bySortOrder);
}

async function loadPromptGroups(storage: StorageGateway, presetId: string): Promise<PromptGroupRecord[]> {
  const groups = await storage.list<PromptGroupRecord>("prompt-groups", { filters: { presetId } });
  return groups.filter(isRecord).sort(bySortOrder);
}

async function loadPromptPresetRecord(storage: StorageGateway, presetId: string): Promise<JsonRecord | null> {
  const direct = await storage.get<JsonRecord>("prompts", presetId).catch(() => null);
  if (direct && isRecord(direct)) return direct;
  const prompts = await storage.list<JsonRecord>("prompts").catch(() => []);
  return prompts.find((prompt) => readString(prompt.id).trim() === presetId) ?? null;
}

async function loadPromptPresetBundle(storage: StorageGateway, presetId: string): Promise<PromptPresetBundle | null> {
  const full = await storage.promptFull?.<JsonRecord>(presetId).catch(() => null);
  if (full && isRecord(full.preset)) {
    const sections = Array.isArray(full.sections)
      ? full.sections.filter(isRecord).sort(bySortOrder)
      : await loadPromptSections(storage, presetId);
    const groups = Array.isArray(full.groups)
      ? full.groups.filter(isRecord).sort(bySortOrder)
      : await loadPromptGroups(storage, presetId);
    const choiceBlocks = Array.isArray(full.choiceBlocks)
      ? full.choiceBlocks.filter(isRecord).sort(bySortOrder)
      : await loadPromptChoiceBlocks(storage, presetId);
    return {
      preset: full.preset,
      sections: sections as PromptSectionRecord[],
      groups: groups as PromptGroupRecord[],
      choiceBlocks: choiceBlocks as PromptChoiceBlockRecord[],
    };
  }

  const preset = await loadPromptPresetRecord(storage, presetId);
  if (!preset) return null;
  const [sections, groups, choiceBlocks] = await Promise.all([
    loadPromptSections(storage, presetId),
    loadPromptGroups(storage, presetId),
    loadPromptChoiceBlocks(storage, presetId),
  ]);
  return { preset, sections, groups, choiceBlocks };
}

async function loadSelectedPromptPreset(
  storage: StorageGateway,
  input: {
    chat: JsonRecord;
    connection: JsonRecord;
    request: JsonRecord;
  },
): Promise<SelectedPromptPreset | null> {
  // Prompt presets are written for chat and roleplay turns; fanfic owns its author prompt.
  if (readString(input.chat.mode || input.chat.chatMode) === "fanfic") return null;
  const defaultPromptId = await loadDefaultPromptId(storage);
  const candidates = promptPresetCandidates(input.chat, input.connection, input.request, defaultPromptId);
  if (candidates.length === 0) return null;

  for (const candidate of candidates) {
    const presetId = candidate.id;
    const bundle = await loadPromptPresetBundle(storage, presetId);
    if (!bundle) continue;
    const { preset, sections, groups, choiceBlocks } = bundle;
    const blocksByName = new Map(
      choiceBlocks.map((block) => [choiceBlockVariableName(block), block] as const).filter(([name]) => name.length > 0),
    );
    const metadata = parseRecord(input.chat.metadata);
    const explicitVariables = chatPromptVariables(input.chat);
    const chatPresetId = readString(input.chat.promptPresetId).trim();
    const chatChoices = chatPresetId === presetId ? (metadata.presetChoices ?? input.chat.presetChoices) : null;
    const choiceVariables = promptChoiceVariables({
      defaultChoices: preset.defaultChoices ?? preset.default_choices,
      chatChoices,
      blocksByName,
    });

    return {
      id: presetId,
      preset,
      sections,
      groups,
      variables: {
        ...stringRecord(preset.variableValues),
        ...choiceVariables,
        ...explicitVariables,
      },
      choiceVariableNames: Object.keys(choiceVariables).filter((name) => explicitVariables[name] === undefined),
      parameters: mergeStoredGenerationParameters(preset.parameters),
      wrapFormat: normalizeWrapFormat(preset.wrapFormat),
    };
  }
  return null;
}

function markerConfig(section: PromptSectionRecord): MarkerConfig | null {
  const raw = section.markerConfig;
  if (isRecord(raw) && typeof raw.type === "string") return raw as unknown as MarkerConfig;
  if (typeof raw === "string" && raw.trim()) {
    const parsed = parseRecord(raw);
    if (typeof parsed.type === "string") return parsed as unknown as MarkerConfig;
  }
  const identifier = readString(section.identifier).toLowerCase();
  if (identifier.includes("chat") && identifier.includes("history")) return { type: "chat_history" };
  if (identifier.includes("dialogue")) return { type: "dialogue_examples" };
  if (identifier.includes("world") && identifier.includes("before")) return { type: "world_info_before" };
  if (identifier.includes("world") && identifier.includes("after")) return { type: "world_info_after" };
  if (identifier.includes("lore")) return { type: "lorebook" };
  if (identifier.includes("persona")) return { type: "persona" };
  if (identifier.includes("char")) return { type: "character" };
  return null;
}

function promptGroupLookup(groups: PromptGroupRecord[]): Map<string, PromptGroupRecord> {
  const lookup = new Map<string, PromptGroupRecord>();
  for (const group of groups) {
    const id = readString(group.id).trim();
    if (id) lookup.set(id, group);
  }
  return lookup;
}

function promptGroupName(group: PromptGroupRecord): string {
  return readString(group.name).trim() || "Prompt Group";
}

function contextKindForPromptMarker(marker: MarkerConfig | null): ChatMLMessage["contextKind"] {
  switch (marker?.type) {
    case "chat_summary":
      return "summary";
    case "lorebook":
    case "world_info_before":
    case "world_info_after":
      return "lorebook";
    case "agent_data":
      return "agent";
    default:
      return "prompt";
  }
}

function contextKindForPresetDepthMarker(marker: MarkerConfig | null): NonNullable<ChatMLMessage["contextKind"]> {
  const kind = contextKindForPromptMarker(marker);
  return kind === "prompt" ? "directive" : (kind ?? "directive");
}

function contextPriorityForKind(kind: NonNullable<ChatMLMessage["contextKind"]>): number {
  switch (kind) {
    case "summary":
      return 700;
    case "lorebook":
      return 600;
    case "memory":
    case "memory_recall":
    case "canonical_memory":
      return 650;
    case "story_projection":
      return 450;
    case "injection":
    case "optional":
      return 300;
    case "history":
      return 500;
    default:
      return 1_000;
  }
}

function promptGroupForSection(
  section: PromptSectionRecord,
  groupsById: Map<string, PromptGroupRecord>,
): { id: string; name: string } | null {
  const groupId = readString(section.groupId).trim();
  if (!groupId) return null;
  const group = groupsById.get(groupId);
  if (!group || !boolish(group.enabled, true)) return null;
  return { id: groupId, name: promptGroupName(group) };
}

function groupedPromptMessages(entries: PromptAssemblyEntry[], wrapFormat: WrapFormat): ChatMLMessage[] {
  const messages: ChatMLMessage[] = [];
  let activeGroup: {
    id: string;
    name: string;
    role: ChatMLMessage["role"];
    contents: Array<Pick<ChatMLMessage, "content" | "contextKind" | "contextPriority" | "displayName">>;
  } | null = null;

  const flushGroup = () => {
    if (!activeGroup) return;
    const content = wrapGroup(
      activeGroup.contents.map((entry) => entry.content).join("\n\n"),
      activeGroup.name,
      wrapFormat,
    );
    const contextKinds = new Set(activeGroup.contents.map((entry) => entry.contextKind).filter(Boolean));
    if (content.trim()) {
      messages.push({
        role: activeGroup.role,
        content,
        contextKind: contextKinds.size === 1 ? [...contextKinds][0] : "prompt",
        displayName: activeGroup.name,
        contextSegments: activeGroup.contents.map((entry) => ({
          role: activeGroup!.role,
          content: wrapGroup(entry.content, activeGroup!.name, wrapFormat),
          ...(entry.contextKind ? { contextKind: entry.contextKind } : {}),
          ...(entry.contextPriority != null ? { contextPriority: entry.contextPriority } : {}),
          ...(entry.displayName ? { displayName: entry.displayName } : {}),
        })),
      });
    }
    activeGroup = null;
  };

  for (const entry of entries) {
    const { promptGroupId, promptGroupName, ...message } = entry;
    if (!promptGroupId || !promptGroupName) {
      flushGroup();
      messages.push(message);
      continue;
    }
    if (!activeGroup || activeGroup.id !== promptGroupId || activeGroup.role !== message.role) {
      flushGroup();
      activeGroup = {
        id: promptGroupId,
        name: promptGroupName,
        role: message.role,
        contents: [],
      };
    }
    activeGroup.contents.push(message);
  }
  flushGroup();

  return messages;
}

function isDepthPromptSection(section: PromptSectionRecord): boolean {
  return (
    readString(section.injectionPosition ?? section.injection_position)
      .trim()
      .toLowerCase() === "depth"
  );
}

function promptSectionInjectionDepth(section: PromptSectionRecord): number {
  return Math.max(0, Math.floor(readNumber(section.injectionDepth ?? section.injection_depth, 0)));
}

function promptSectionInjectionOrder(section: PromptSectionRecord): number {
  return Math.floor(readNumber(section.injectionOrder ?? section.injection_order, 100));
}

function resolveLiveHostTimeZone(): string | undefined {
  try {
    return normalizeUserTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return undefined;
  }
}

function resolvePromptTimeZone(chat: JsonRecord, request: JsonRecord): string | undefined {
  // Preference order: persisted per-chat override, caller-supplied input, then
  // live host resolution. The live fallback guarantees that every
  // startGeneration entry point (chat hook, game-turn service, background
  // autonomous chats, prompt-preview UI, future callers) resolves prompt-time
  // macros in the user's local zone even when the caller forgot to plumb
  // `userTimeZone` through the input contract. Engine code runs in the user's
  // Tauri webview, so `Intl` always reflects the user's OS.
  const persisted = normalizeUserTimeZone(parseRecord(chat.metadata).promptTimeZone);
  if (persisted) return persisted;
  const fromInput = normalizeUserTimeZone(request.userTimeZone);
  if (fromInput) return fromInput;
  return resolveLiveHostTimeZone();
}

/** {{lastMessage}}, {{lastUserMessage}}, {{lastCharMessage}}, and {{idle_duration}} from the stored chat. */
function chatHistoryMacros(
  storedMessages: JsonRecord[],
): Pick<MacroContext, "lastMessage" | "lastUserMessage" | "lastCharMessage" | "idleSince"> {
  const shown = storedMessages.filter((message) => {
    const extra = isRecord(message.extra) ? message.extra : {};
    return readString(message.content).trim() && extra.hiddenFromAI !== true && extra.hiddenFromAi !== true;
  });
  const latest = (role?: string) =>
    readString([...shown].reverse().find((message) => !role || readString(message.role) === role)?.content);
  // SillyTavern skips the newest message, then measures from the user message before it.
  const previousUser = shown
    .slice(0, -1)
    .reverse()
    .find((message) => readString(message.role) === "user");
  return {
    lastMessage: latest(),
    lastUserMessage: latest("user"),
    lastCharMessage: latest("assistant"),
    idleSince: readString(previousUser?.createdAt) || null,
  };
}

function macroContext(input: {
  chat: JsonRecord;
  connection: JsonRecord;
  storedMessages: JsonRecord[];
  characters: GenerationCharacterContext[];
  persona: GenerationPersonaContext | null;
  latestUserInput: string;
  agentData?: Record<string, string>;
  variables?: Record<string, string>;
  request: JsonRecord;
  groupScenarioOverride: GroupScenarioOverride;
}): MacroContext {
  const first = input.characters[0];
  const scenarioValue = (scenario: string | undefined) =>
    input.groupScenarioOverride.enabled ? input.groupScenarioOverride.text : scenario;
  return {
    user: input.persona?.name || "User",
    char: first?.name || "Character",
    characters: input.characters.map((character) => character.name),
    characterProfiles: input.characters.map((character) => ({
      name: character.name,
      description: character.description,
      personality: character.personality,
      backstory: character.backstory,
      appearance: character.appearance,
      scenario: scenarioValue(character.scenario),
      example: character.mesExample,
      systemPrompt: character.systemPrompt,
      postHistoryInstructions: character.postHistoryInstructions,
    })),
    variables: { ...(input.variables ?? chatPromptVariables(input.chat)) },
    lastInput: input.latestUserInput,
    ...chatHistoryMacros(input.storedMessages),
    chatId: readString(input.chat.id),
    model: readString(input.connection.model),
    agentData: input.agentData,
    timeZone: resolvePromptTimeZone(input.chat, input.request),
    characterFields: first
      ? {
          description: first.description,
          personality: first.personality,
          backstory: first.backstory,
          appearance: first.appearance,
          scenario: scenarioValue(first.scenario),
          example: first.mesExample,
          systemPrompt: first.systemPrompt,
          postHistoryInstructions: first.postHistoryInstructions,
        }
      : undefined,
    personaFields: input.persona
      ? {
          description: input.persona.description,
          personality: input.persona.personality,
          backstory: input.persona.backstory,
          appearance: input.persona.appearance,
          scenario: input.persona.scenario,
        }
      : undefined,
  };
}

const DEFAULT_CHARACTER_MARKER_FIELDS = [
  "description",
  "personality",
  "backstory",
  "appearance",
  "scenario",
  "first_mes",
  "mes_example",
  "system_prompt",
  "post_history_instructions",
] as const;

const TARGETED_CONVERSATION_TARGET_FIELDS = [
  "description",
  "personality",
  "scenario",
  "backstory",
  "system_prompt",
  "post_history_instructions",
] as const;

const TARGETED_CONVERSATION_PEER_FIELDS = ["description", "personality", "scenario"] as const;

const COMPACT_MERGED_ROLEPLAY_OMITTED_CHARACTER_FIELDS = new Set(["first_mes", "mes_example"]);

const CHARACTER_FIELD_LABELS: Record<string, string> = {
  name: "Name",
  description: "Description",
  personality: "Personality",
  scenario: "Scenario",
  backstory: "Backstory",
  appearance: "Appearance",
  first_mes: "First Message",
  mes_example: "Example Dialogue",
  creator_notes: "Creator Notes",
  system_prompt: "System Prompt",
  post_history_instructions: "Post History Instructions",
  memories: "Memories",
};

function characterFieldValue(character: GenerationCharacterContext, fieldName: string): string {
  switch (normalizedCharacterFieldName(fieldName)) {
    case "name":
      return character.name;
    case "description":
      return character.description;
    case "personality":
      return character.personality ?? "";
    case "scenario":
      return character.scenario ?? "";
    case "backstory":
      return character.backstory ?? "";
    case "appearance":
      return character.appearance ?? "";
    case "first_mes":
      return character.firstMes ?? "";
    case "mes_example":
      return character.mesExample ?? "";
    case "creator_notes":
      return character.creatorNotes ?? "";
    case "system_prompt":
      return character.systemPrompt ?? "";
    case "post_history_instructions":
      return character.postHistoryInstructions ?? "";
    case "memories":
      return character.memories?.join("\n") ?? "";
    default:
      return "";
  }
}

function characterMarkerFieldValue(
  character: GenerationCharacterContext,
  fieldName: string,
  macros: MacroContext | null,
  groupScenarioOverride: GroupScenarioOverride,
): string {
  if (fieldName === "scenario" && groupScenarioOverride.enabled) return "";
  const value = characterFieldValue(character, fieldName);
  return macros
    ? resolveMacros(value, macroContextForCharacter(macros, character, groupScenarioOverride), { trimResult: false })
    : value;
}

function characterMarkerFields(marker: MarkerConfig | null, compactCharacterCards = false): string[] {
  const fields = marker?.characterFields?.filter((fieldName) => typeof fieldName === "string" && fieldName.trim());
  const resolvedFields = (fields?.length ? fields : DEFAULT_CHARACTER_MARKER_FIELDS).map(normalizedCharacterFieldName);
  return compactCharacterCards
    ? resolvedFields.filter((fieldName) => !COMPACT_MERGED_ROLEPLAY_OMITTED_CHARACTER_FIELDS.has(fieldName))
    : resolvedFields;
}

function hasExplicitCharacterMarkerFields(marker: MarkerConfig | null): boolean {
  return !!marker?.characterFields?.some((fieldName) => typeof fieldName === "string" && fieldName.trim());
}

function renderNamedFields(entries: Array<[string, string | undefined]>, wrapFormat: WrapFormat, depth = 1): string {
  return entries
    .map(([label, value]) => {
      const trimmed = readString(value).trim();
      if (!trimmed) return "";
      return wrapFormat === "none" ? `${label}: ${trimmed}` : wrapContent(trimmed, label, wrapFormat, depth);
    })
    .filter(Boolean)
    .join("\n\n");
}

function groupScenarioMacroContext(base: MacroContext, characters: GenerationCharacterContext[]): MacroContext {
  const names = characters.map((character) => character.name.trim()).filter(Boolean);
  const characterList = names.join(", ") || base.char;
  return {
    ...base,
    char: characterList,
    characters: names.length ? names : base.characters,
    characterProfiles: [],
    characterFields: {
      description: "",
      personality: "",
      backstory: "",
      appearance: "",
      scenario: "",
      example: "",
      systemPrompt: "",
      postHistoryInstructions: "",
    },
  };
}

function groupScenarioMarkerValue(
  text: string,
  macros: MacroContext | null,
  characters: GenerationCharacterContext[],
): string {
  return macros ? resolveMacros(text, groupScenarioMacroContext(macros, characters), { trimResult: false }) : text;
}

function renderCharacters(
  characters: GenerationCharacterContext[],
  wrapFormat: WrapFormat,
  marker: MarkerConfig | null,
  macros: MacroContext | null = null,
  groupScenarioOverride: GroupScenarioOverride = NO_GROUP_SCENARIO_OVERRIDE,
  options: {
    compactCharacterCards?: boolean;
    conversationTargetId?: string | null;
  } = {},
): string {
  const defaultFields = characterMarkerFields(marker, options.compactCharacterCards === true);
  const compactTargetedConversation = !!options.conversationTargetId && !hasExplicitCharacterMarkerFields(marker);
  const characterBlocks = characters
    .map((character) => {
      const isConversationTarget = character.id === options.conversationTargetId;
      const fields = compactTargetedConversation
        ? [
            ...(isConversationTarget ? TARGETED_CONVERSATION_TARGET_FIELDS : TARGETED_CONVERSATION_PEER_FIELDS),
            ...(isConversationTarget && isFocusedConversationVoiceExamples(character.mesExample)
              ? (["mes_example"] as const)
              : []),
          ]
        : defaultFields;
      const content = renderNamedFields(
        [
          ["Name", character.name],
          ["Public Profile", compactTargetedConversation ? "" : characterPublicProfileText(character.publicProfile)],
          ...fields.map((fieldName): [string, string] => [
            CHARACTER_FIELD_LABELS[fieldName] ?? fieldName,
            characterMarkerFieldValue(character, fieldName, macros, groupScenarioOverride),
          ]),
          ["Behavioral Interpretation", compactTargetedConversation ? "" : (character.behavioralInterpretation ?? "")],
          ...(fields.includes("memories") || (compactTargetedConversation && !isConversationTarget)
            ? []
            : ([["Memories", character.memories?.join("\n") ?? ""]] as Array<[string, string]>)),
        ],
        wrapFormat,
        2,
      );
      if (!content) return "";
      return wrapFormat === "none" ? content : wrapContent(content, character.name, wrapFormat, 1);
    })
    .filter(Boolean);
  const groupScenarioBlock =
    groupScenarioOverride.enabled && groupScenarioOverride.text && defaultFields.includes("scenario")
      ? renderNamedFields(
          [["Scenario", groupScenarioMarkerValue(groupScenarioOverride.text, macros, characters)]],
          wrapFormat,
          1,
        )
      : "";
  return [...characterBlocks, groupScenarioBlock].filter(Boolean).join("\n\n");
}

function renderFocusedConversationCharacters(
  characters: GenerationCharacterContext[],
  wrapFormat: WrapFormat,
  macros: MacroContext,
  groupScenarioOverride: GroupScenarioOverride,
): string {
  const blocks = characters.map((character) => {
    const fieldValue = (fieldName: string) =>
      characterMarkerFieldValue(character, fieldName, macros, groupScenarioOverride).trim();
    const parts = [
      `IDENTITY — ${character.name}: ${fieldValue("description")}`,
      fieldValue("backstory") ? `RELEVANT BACKSTORY: ${fieldValue("backstory")}` : "",
      fieldValue("personality") ? `TEMPERAMENT: ${fieldValue("personality")}` : "",
      fieldValue("system_prompt") ? `VOICE: ${fieldValue("system_prompt")}` : "",
      fieldValue("scenario") ? `CURRENT SITUATION: ${fieldValue("scenario")}` : "",
      fieldValue("memories") ? `OLDER CONTINUITY: ${fieldValue("memories")}` : "",
      fieldValue("post_history_instructions")
        ? `REQUIRED CHARACTER INSTRUCTIONS: ${fieldValue("post_history_instructions")}`
        : "",
      fieldValue("mes_example") ? `MODE-MATCHED VOICE EXAMPLES:\n${fieldValue("mes_example")}` : "",
    ].filter(Boolean);
    return parts.join("\n\n");
  });
  return wrapContent(blocks.join("\n\n"), "conversation_character_core", wrapFormat);
}

function renderDialogueExamples(
  characters: GenerationCharacterContext[],
  options: { compactCharacterCards?: boolean; omit?: boolean } = {},
): string {
  if (options.compactCharacterCards === true || options.omit === true) return "";
  return characters
    .map((character) => character.mesExample)
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join("\n\n");
}

const DEFAULT_BEHAVIORAL_EXAMPLE_SELECTION_THRESHOLD_TOKENS = 320;
const DEFAULT_BEHAVIORAL_EXAMPLE_TOKEN_BUDGET = 180;
const DEFAULT_BEHAVIORAL_EXAMPLE_CANDIDATE_CAP = 2;

function behavioralExampleQueryText(input: PromptAssemblyInput): string {
  const recentScene = input.storedMessages
    .filter((message) => !hiddenFromAi(message))
    .slice(-4)
    .map((message) => readString(message.content).trim())
    .filter(Boolean);
  const latest = input.userRegenerationSourceMessage?.content?.trim() || input.latestUserInput.trim();
  if (latest && recentScene.at(-1) !== latest) recentScene.push(latest);
  return recentScene.join("\n");
}

function behavioralExampleVisibleHistory(input: PromptAssemblyInput): string[] {
  return input.storedMessages
    .filter((message) => !hiddenFromAi(message))
    .map((message) => readString(message.content))
    .filter((content) => content.trim().length > 0);
}

function behavioralExampleRuntimeCharacters(
  characters: GenerationCharacterContext[],
  selection: BehavioralExampleSelection,
): GenerationCharacterContext[] {
  if (!selection.activated) return characters;
  return characters.map((character) => ({
    ...character,
    mesExample: selection.renderedByCharacter[character.id] || undefined,
  }));
}

function behavioralExampleAttribution(selection: BehavioralExampleSelection): GenerationContextAttributionItem[] {
  if (!selection.activated) return [];
  return [...selection.selected, ...selection.skipped].map((entry) => ({
    kind: "behavioral_example",
    label: `${entry.candidate.characterName} · ${entry.candidate.sourceField.replaceAll("_", " ")}`,
    status: entry.reason === "selected" ? "injected" : "skipped",
    sourceId: entry.candidate.id,
    sourceCollection: "characters",
    parentSourceId: entry.candidate.characterId,
    snippet:
      entry.candidate.dialogueText.length <= 240
        ? entry.candidate.dialogueText
        : `${entry.candidate.dialogueText.slice(0, 239).trimEnd()}…`,
    metadata: {
      version: entry.candidate.version,
      sourceField: entry.candidate.sourceField,
      sourceIndex: entry.candidate.sourceIndex,
      contentHash: entry.candidate.contentHash,
      estimatedTokens: entry.candidate.estimatedTokens,
      selectionMode: selection.mode,
      lexicalScore: entry.lexicalScore,
      semanticScore: entry.semanticScore,
      score: entry.score,
      reason: entry.reason,
    },
  }));
}

function applyBehavioralExampleMacros(
  macros: MacroContext,
  characters: GenerationCharacterContext[],
  groupScenarioOverride: GroupScenarioOverride,
): void {
  macros.characterProfiles = characters.map((character) => ({
    name: character.name,
    description: character.description,
    personality: character.personality,
    backstory: character.backstory,
    appearance: character.appearance,
    scenario: groupScenarioOverride.enabled ? groupScenarioOverride.text : character.scenario,
    example: character.mesExample,
    systemPrompt: character.systemPrompt,
    postHistoryInstructions: character.postHistoryInstructions,
  }));
  if (macros.characterFields && characters[0]) {
    macros.characterFields.example = characters[0].mesExample;
  }
}

function renderPersona(persona: GenerationPersonaContext | null, wrapFormat: WrapFormat): string {
  if (!persona) return "";
  return renderNamedFields(
    [
      ["Name", persona.name],
      ["Description", persona.description],
      ["Personality", persona.personality],
      ["Backstory", persona.backstory],
      ["Appearance", persona.appearance],
      ["Scenario", persona.scenario],
    ],
    wrapFormat,
    1,
  );
}

function activeTrackerAgentIds(meta: JsonRecord, mode: unknown): string[] {
  return enabledChatAgentIds(meta, mode).filter((id) => TRACKER_AGENT_IDS.has(id));
}

type TrackerPromptSection = {
  key: string;
  label: string;
  value: unknown;
};

function trackerPromptValue(value: unknown, key = ""): unknown {
  if (TRACKER_PROMPT_METADATA_KEYS.has(key)) return undefined;
  if (value == null) return undefined;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const entries = value.map((entry) => trackerPromptValue(entry)).filter((entry) => entry !== undefined);
    return entries.length > 0 ? entries : undefined;
  }
  if (!isRecord(value)) return undefined;

  const next: JsonRecord = {};
  for (const [entryKey, entryValue] of Object.entries(value)) {
    const cleaned = trackerPromptValue(entryValue, entryKey);
    if (cleaned !== undefined) next[entryKey] = cleaned;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

function trackerSection(key: string, label: string, value: unknown): TrackerPromptSection | null {
  const cleaned = trackerPromptValue(value);
  return cleaned === undefined ? null : { key, label, value: cleaned };
}

function pickTrackerFields(source: JsonRecord, keys: string[]): JsonRecord {
  const next: JsonRecord = {};
  for (const key of keys) {
    const cleaned = trackerPromptValue(source[key], key);
    if (cleaned !== undefined) next[key] = cleaned;
  }
  return next;
}

function trackerPromptSections(state: JsonRecord, activeIds: Set<string>): TrackerPromptSection[] {
  const playerStats = parseRecord(state.playerStats);
  const sections: Array<TrackerPromptSection | null> = [];

  if (activeIds.has("world-state")) {
    sections.push(
      trackerSection(
        "world_state",
        "World State",
        pickTrackerFields(state, ["date", "time", "location", "weather", "temperature", "recentEvents"]),
      ),
    );
  }

  if (activeIds.has("character-tracker")) {
    sections.push(trackerSection("character_tracker", "Character Tracker", state.presentCharacters));
  }

  const playerStatsCore = pickTrackerFields(playerStats, ["status", "stats", "attributes", "skills", "inventory"]);
  sections.push(trackerSection("player_stats", "Player Stats", playerStatsCore));

  if (activeIds.has("persona-stats")) {
    sections.push(trackerSection("persona_stats", "Persona Stats", state.personaStats));
  }

  if (activeIds.has("quest")) {
    sections.push(
      trackerSection("quest_tracker", "Quest Tracker", compactQuestProgressForContext(playerStats.activeQuests)),
    );
  }

  if (activeIds.has("custom-tracker")) {
    sections.push(trackerSection("custom_tracker", "Custom Tracker", playerStats.customTrackerFields));
  }

  const other = { ...state };
  for (const key of [
    "date",
    "time",
    "location",
    "weather",
    "temperature",
    "recentEvents",
    "presentCharacters",
    "playerStats",
    "personaStats",
  ]) {
    delete other[key];
  }
  sections.push(trackerSection("other_trackers", "Other Trackers", other));

  return sections.filter((section): section is TrackerPromptSection => section !== null);
}

function trackerSectionText(section: TrackerPromptSection): string {
  return trackerPromptText(section.value).slice(0, 2000);
}

function trackerPromptLabel(key: string): string {
  const label = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!label) return "Value";
  return label
    .split(" ")
    .map((word) => (word ? `${word.charAt(0).toUpperCase()}${word.slice(1)}` : word))
    .join(" ");
}

function trackerScalarText(value: unknown): string | null {
  if (typeof value === "string") {
    const text = value.replace(/_/g, " ").replace(/\s+/g, " ").trim();
    if (!text) return null;
    if (/^[a-z][a-z\s/'",-]*$/.test(text)) return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
    return text;
  }
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : null;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return null;
}

function indentTrackerText(text: string): string {
  return text
    .split("\n")
    .map((line) => (line.trim() ? `  ${line}` : line))
    .join("\n");
}

function bulletTrackerText(text: string): string {
  const lines = text.split("\n");
  return lines.map((line, index) => (index === 0 ? `- ${line}` : `  ${line}`)).join("\n");
}

function compactNamedTrackerRecord(record: JsonRecord): string | null {
  const keys = Object.keys(record);
  const name = trackerScalarText(record.name);
  if (!name || !keys.includes("name")) return null;

  const value = trackerScalarText(record.value);
  const max = trackerScalarText(record.max);
  if (value && max && keys.every((key) => key === "name" || key === "value" || key === "max")) {
    return `${name}: ${value} / ${max}`;
  }
  if (value && keys.every((key) => key === "name" || key === "value")) {
    return `${name}: ${value}`;
  }
  return null;
}

function trackerPromptText(value: unknown): string {
  const scalar = trackerScalarText(value);
  if (scalar) return scalar;

  if (Array.isArray(value)) {
    return value
      .map((entry) => trackerPromptText(entry).trim())
      .filter(Boolean)
      .map(bulletTrackerText)
      .join("\n");
  }

  if (!isRecord(value)) return "";
  const compact = compactNamedTrackerRecord(value);
  if (compact) return compact;

  return Object.entries(value)
    .map(([key, entryValue]) => {
      const text = trackerPromptText(entryValue).trim();
      if (!text) return "";
      const label = trackerPromptLabel(key);
      return text.includes("\n") ? `${label}:\n${indentTrackerText(text)}` : `${label}: ${text}`;
    })
    .filter(Boolean)
    .join("\n");
}

function formattedTrackersContent(sections: TrackerPromptSection[], wrapFormat: WrapFormat): string {
  if (sections.length === 0) return "";

  if (wrapFormat === "xml") {
    return sections
      .map((section) => wrapContent(trackerSectionText(section), section.key, "xml", 1))
      .filter(Boolean)
      .join("\n\n");
  }

  if (wrapFormat === "markdown") {
    return sections
      .map((section) => wrapContent(trackerSectionText(section), section.label, "markdown", 1))
      .filter(Boolean)
      .join("\n\n");
  }

  return ["Trackers", ...sections.map((section) => `${section.label}\n${trackerSectionText(section)}`)]
    .filter((part) => part.trim())
    .join("\n\n")
    .slice(0, 6000);
}

function committedTrackerStatePromptMessage(input: PromptAssemblyInput, wrapFormat: WrapFormat): ChatMLMessage | null {
  const meta = parseRecord(input.chat.metadata);
  const activeIds = new Set(activeTrackerAgentIds(meta, input.chat.mode || input.chat.chatMode));
  if (activeIds.size === 0) return null;

  const state = trackerPromptValue(input.chat.gameState ?? meta.gameState);
  if (!isRecord(state) || Object.keys(state).length === 0) return null;

  const content = formattedTrackersContent(trackerPromptSections(state, activeIds), wrapFormat);
  if (!content.trim()) return null;
  return {
    role: "user",
    content,
    contextKind: "injection",
    displayName: "Trackers",
  };
}

function conversationCharacterNames(characters: GenerationCharacterContext[]): string[] {
  return characters.map((character) => character.name.trim()).filter(Boolean);
}

function resolveConversationSystemPrompt(
  template: string,
  macros: MacroContext,
  characters: GenerationCharacterContext[],
): string {
  const names = conversationCharacterNames(characters);
  if (names.length <= 1) return resolveMacros(template, macros);
  const characterList = names.join(", ");
  const groupTemplate = template
    .replace(/\{\{charName\}\}/gi, characterList)
    .replace(/\{\{characters\}\}/gi, characterList);
  return resolveMacros(groupTemplate, macros);
}

function groupConversationReplyGuidance(input: PromptAssemblyInput, characters: GenerationCharacterContext[]): string {
  const names = conversationCharacterNames(characters);
  if (names.length <= 1) return "";
  const targetId = scopedConversationGroupTarget(input, characters);
  if (targetId) {
    const targetName =
      characters.find((character) => character.id === targetId)?.name.trim() || "the requested character";
    return `This is a group DM. Respond only as ${targetName} in this turn. Use the other participants as context, but do not write their messages or prefix the response with a speaker name.`;
  }
  const metadata = parseRecord(input.chat.metadata);
  if (readString(metadata.groupResponseOrder, "sequential") === "manual") {
    return [
      "This is a group DM. Each character responds in their own voice and personality.",
      "You will be told which character to respond as. Do NOT prefix your message with the character name - just respond naturally as that character.",
    ].join("\n");
  }

  const first = names[0] ?? "Alice";
  const second = names[1] ?? "Bob";
  return [
    "This is a group DM. Each character responds in their own voice and personality. Not every character needs to respond every time - only those who would naturally react.",
    "IMPORTANT: Prefix each character's line with their name. Example:",
    `${first}: hey whats up`,
    `${second}: not much lol`,
    "",
    "If a character sends multiple lines in a row, only prefix the first line:",
    `${first}: so anyway`,
    "i was thinking about that",
    `${second}: yeah?`,
  ].join("\n");
}

function fallbackSystemPrompt(
  input: PromptAssemblyInput,
  args: {
    characters: GenerationCharacterContext[];
    conversationCharacters: GenerationCharacterContext[];
    persona: GenerationPersonaContext | null;
    worldBefore: string;
    worldAfter: string;
    summary: string | null;
    wrapFormat: WrapFormat;
    macros: MacroContext;
    groupScenarioOverride: GroupScenarioOverride;
    compactCharacterCards: boolean;
    conversationTargetId: string | null;
    focusedConversation: boolean;
    /** Set for a fanfic chapter's comment thread: the author answers comments instead of writing. */
    fanficComment: FanficCommentContext | null;
    /** For a chapter write: what happened in the fic's linked chats since the previous chapter. */
    fanficLinkedChats: string;
  },
): { content: string; contextSegments: NonNullable<ChatMLMessage["contextSegments"]> } {
  const mode = readString(input.chat.mode || input.chat.chatMode, "conversation");
  const meta = parseRecord(input.chat.metadata);
  const common: NonNullable<ChatMLMessage["contextSegments"]> = [
    {
      content: args.focusedConversation
        ? renderFocusedConversationCharacters(args.characters, args.wrapFormat, args.macros, args.groupScenarioOverride)
        : renderCharacters(args.characters, args.wrapFormat, null, args.macros, args.groupScenarioOverride, {
            compactCharacterCards: args.compactCharacterCards,
            conversationTargetId: args.conversationTargetId,
          }),
      contextKind: "prompt",
      displayName: "Characters",
    },
    { content: renderPersona(args.persona, args.wrapFormat), contextKind: "prompt", displayName: "Persona" },
    { content: args.worldBefore, contextKind: "lorebook", displayName: "World Info Before" },
    { content: args.worldAfter, contextKind: "lorebook", displayName: "World Info After" },
    {
      content: args.summary ? `Summary:\n${args.summary}` : "",
      contextKind: "summary",
      displayName: "Summary",
    },
  ];

  const finalize = (segments: NonNullable<ChatMLMessage["contextSegments"]>) => {
    const retained = segments.filter((segment) => segment.content.trim().length > 0);
    return { content: retained.map((segment) => segment.content).join("\n\n"), contextSegments: retained };
  };

  if (mode === "fanfic" && args.fanficComment) {
    return finalize(
      buildFanficCommentSegments(args.fanficComment).map((segment) => ({ ...segment, contextKind: "prompt" as const })),
    );
  }

  if (mode === "fanfic") {
    const state = readFanficState(meta);
    if (!state) throw new Error("This fanfic has no request yet.");
    const fanficPersona = fanficInvolvesPersona(state.request, {
      explicitPersonaId: readString(input.chat.personaId).trim() || null,
      personaName: args.persona?.name ?? null,
    })
      ? args.persona
      : null;
    return finalize([
      ...buildFanficSystemSegments({
        title: fanficTitle(input.chat),
        state,
        castCards: renderFanficCastCards(
          args.characters,
          state.voices,
          fanficUserReplacement(state.request, fanficPersona),
        ),
        worldInfo: "",
        persona: fanficPersona,
      }).map((segment) => ({ ...segment, contextKind: "prompt" as const })),
      { content: args.worldBefore, contextKind: "lorebook", displayName: "World Info Before" },
      { content: args.worldAfter, contextKind: "lorebook", displayName: "World Info After" },
      {
        // Ranked as a summary: the window drops old chapter prose before it drops the ledger.
        // The history is the write's own context in reading order, so its chapters are the ledger's line.
        content: renderFanficLedgerForPrompt(
          readFanficLedger(meta),
          fanficChapterLayout(input.storedMessages).chapters,
        ),
        contextKind: "summary",
        displayName: "Story Ledger",
      },
      {
        content: args.summary
          ? `Story so far:
${args.summary}`
          : "",
        contextKind: "summary",
        displayName: "Summary",
      },
      { content: args.fanficLinkedChats, contextKind: "summary", displayName: "Linked Chats" },
    ]);
  }

  if (mode === "roleplay" || meta.sceneStatus === "active") {
    return finalize([
      {
        content:
          "You are roleplaying in De-Koi. Stay in character, respect the scenario, and continue the scene naturally.",
        contextKind: "prompt",
      },
      {
        content:
          "Treat this as the roleplay path: focus on scene continuity, character action, dialogue, and immersive narration without using game-mode mechanics unless explicitly present in the chat.",
        contextKind: "prompt",
      },
      ...common,
    ]);
  }

  const groupConversation = conversationCharacterNames(args.conversationCharacters).length > 1;
  const defaultConversationPrompt = groupConversation
    ? DEFAULT_GROUP_CONVERSATION_SYSTEM_PROMPT
    : DEFAULT_CONVERSATION_SYSTEM_PROMPT;
  const customConversationPrompt = readString(meta.customSystemPrompt).trim();
  const focusedSpeaker =
    args.conversationCharacters.find((character) => character.id === args.conversationTargetId)?.name.trim() ||
    args.characters[0]?.name.trim() ||
    "Character";
  const focusedUser = args.persona?.name.trim() || "User";
  // Long Conversations keep the same texting rules as short ones; the focus only adds continuity guidance.
  const conversationFocusAddendum = [
    "<conversation_focus>",
    `Respond from inside ${focusedSpeaker}'s world. When ${focusedUser} discusses its people or events, answer as a participant with personal knowledge and opinions, not as an outsider discussing fiction or source material.`,
    "React directly to the newest message. Preserve concrete continuity, but do not recap the conversation or explain your characterization.",
    "</conversation_focus>",
  ].join("\n");
  const conversationPrompt = cleanPromptText(
    [
      resolveConversationSystemPrompt(
        customConversationPrompt || defaultConversationPrompt,
        args.macros,
        args.conversationCharacters,
      ),
      args.focusedConversation && !customConversationPrompt ? conversationFocusAddendum : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
  );
  return finalize([
    { content: conversationPrompt, contextKind: "prompt" },
    { content: groupConversationReplyGuidance(input, args.conversationCharacters), contextKind: "prompt" },
    ...common,
  ]);
}

function shouldForceRoleplaySummaryIntoSystem(chat: JsonRecord): boolean {
  const meta = parseRecord(chat.metadata);
  const mode = readString(chat.mode || chat.chatMode, "conversation");
  return mode === "roleplay" || meta.sceneStatus === "active";
}

function shouldFallbackInsertChatSummary(
  chat: JsonRecord,
  selectedPreset: SelectedPromptPreset | null,
  summary: string | null,
): boolean {
  if (!selectedPreset || !summary?.trim()) return false;
  if (presetCanInsertChatSummary(selectedPreset, summary)) return false;
  const mode = readString(chat.mode || chat.chatMode, "conversation");
  return mode === "conversation" || shouldForceRoleplaySummaryIntoSystem(chat);
}

function appendSummaryToSystemPrompt(
  messages: ChatMLMessage[],
  summary: string | null,
  wrapFormat: WrapFormat,
): boolean {
  const trimmed = summary?.trim();
  if (!trimmed) return false;

  const summaryBlock = wrapContent(trimmed, "chat_summary", wrapFormat);
  const firstHistoryIndex = messages.findIndex((message) => message.contextKind === "history");
  const promptEnd = firstHistoryIndex >= 0 ? firstHistoryIndex : messages.length;
  let systemIndex = -1;

  for (let index = promptEnd - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== "system" || message.contextKind !== "prompt") continue;
    systemIndex = index;
    break;
  }

  messages.splice(systemIndex >= 0 ? systemIndex + 1 : 0, 0, {
    role: "system",
    content: summaryBlock,
    contextKind: "summary",
    displayName: "Summary",
  });
  return true;
}

const ROLEPLAY_SCENE_BOOTSTRAP_VISIBLE_HISTORY_MESSAGE_LIMIT = 12;

function buildRoleplayScenePromptBlock(
  chat: JsonRecord,
  visibleHistory: ChatMLMessage[],
  wrapFormat: WrapFormat,
): string | null {
  const meta = parseRecord(chat.metadata);
  if (readString(chat.mode || chat.chatMode) !== "roleplay" && readString(meta.sceneStatus) !== "active") return null;
  const parts: string[] = [];
  const includeBootstrapContext = visibleHistory.length <= ROLEPLAY_SCENE_BOOTSTRAP_VISIBLE_HISTORY_MESSAGE_LIMIT;

  const awareness: string[] = [];
  if (includeBootstrapContext) {
    const relationship = readString(meta.sceneRelationshipHistory).trim();
    if (relationship) awareness.push(`Relationship history at scene opening:\n${relationship}`);
    const context = readString(meta.sceneConversationContext).trim();
    if (context) awareness.push(`Conversation context before the scene:\n${context}`);
  }
  const previous = readString(meta.lastRoleplaySceneSummary).trim();
  if (previous) awareness.push(`Previous scene continuity:\n${previous}`);
  if (awareness.length) parts.push(wrapContent(awareness.join("\n\n"), "awareness", wrapFormat));

  if (includeBootstrapContext) {
    const scenario = readString(meta.sceneScenario).trim() || readString(meta.sceneDescription).trim();
    if (scenario) parts.push(wrapContent(scenario, "scene_scenario", wrapFormat));
  }
  const instructions = readString(meta.sceneSystemPrompt).trim();
  if (instructions) parts.push(wrapContent(instructions, "scene_instructions", wrapFormat));

  return parts.length > 0 ? parts.join("\n\n") : null;
}

function buildRoleplayNarratorStylePromptBlock(chat: JsonRecord, wrapFormat: WrapFormat): string | null {
  if (readString(chat.mode || chat.chatMode) !== "roleplay") return null;
  const style = readString(parseRecord(chat.metadata).narratorStyleInstructions).trim().slice(0, 2000);
  if (!style) return null;
  return wrapContent(
    [
      "Use these narrator style instructions for narration and descriptive prose in this chat.",
      "Do not treat them as character facts, player persona facts, or world lore.",
      style,
    ].join("\n\n"),
    "narrator_style",
    wrapFormat,
  );
}

function buildMergedRoleplayEnsemblePromptBlock(
  input: PromptAssemblyInput,
  characters: GenerationCharacterContext[],
  wrapFormat: WrapFormat,
): string | null {
  const chatMode = readString(input.chat.mode || input.chat.chatMode, "conversation");
  const metadata = parseRecord(input.chat.metadata);
  if (
    chatMode !== "roleplay" ||
    characters.length <= 1 ||
    input.request.impersonate === true ||
    readString(metadata.groupChatMode, "merged") === "individual"
  ) {
    return null;
  }

  return wrapContent(
    [
      "Keep the merged Game Master style: you may weave multiple participating characters into one response instead of forcing a single targeted speaker.",
      "Avoid echoing the same signature phrase, pet name, physical description, gesture, sentence rhythm, or sensory beat across consecutive turns.",
      "Rotate attention among participating characters when they are present, and make each character's diction, motives, and body language distinct instead of reusing one character's stock motifs.",
    ].join("\n"),
    "ensemble_style",
    wrapFormat,
  );
}

function summaryContextBudgetTokens(meta: JsonRecord, maxContext: number | null): number {
  const override = readNumber(meta.summaryContextTokenBudget, 0);
  if (override > 0) return Math.max(256, Math.min(8192, Math.floor(override)));
  if (!maxContext || maxContext <= 0) return 2048;
  return Math.min(4096, Math.max(768, Math.floor(maxContext * 0.08)));
}

function summaryProjectionForGeneration(
  chat: JsonRecord,
  maxContext: number | null = null,
  includeSceneSummary?: boolean,
): SummaryContextProjection {
  const meta = parseRecord(chat.metadata);
  return buildSummaryContextProjection({
    chat,
    budgetTokens: summaryContextBudgetTokens(meta, maxContext),
    includeSceneSummary,
  });
}

export function chatSummaryForGeneration(chat: JsonRecord): string | null {
  return summaryProjectionForGeneration(chat).text;
}

function presetCanInsertChatSummary(preset: SelectedPromptPreset | null, summary: string | null): boolean {
  if (!preset || !summary?.trim()) return false;
  return preset.sections.some(
    (section) => boolish(section.enabled, true) && markerConfig(section)?.type === "chat_summary",
  );
}

function shouldCompactHistoryForSummary(
  chat: JsonRecord,
  selectedPreset: SelectedPromptPreset | null,
  summary: string | null,
): boolean {
  if (!summary?.trim()) return false;
  if (!selectedPreset) return true;
  return (
    presetCanInsertChatSummary(selectedPreset, summary) ||
    shouldFallbackInsertChatSummary(chat, selectedPreset, summary)
  );
}

const MEMORY_EMBEDDING_DIMS = 512;
const DEFAULT_MEMORY_RECALL_BUDGET_TOKENS = 768;
const MIN_MEMORY_RECALL_BUDGET_TOKENS = 256;
const MAX_MEMORY_RECALL_BUDGET_TOKENS = 1536;
const MAX_RECALLED_MEMORY_TOKENS = 384;
const MIN_RECALLED_MEMORY_TOKENS = 96;
const MEMORY_RECALL_CONTEXT_SHARE = 0.1;
const MEMORY_RECALL_SIMILARITY_THRESHOLD = 0.28;
const MAX_MEMORY_RECALL_SCORING_CHUNKS = 500;
const MIN_MEMORY_RECALL_MULTI_TOKEN_STRONG_LEXICAL_TOKENS = 2;
const MIN_MEMORY_RECALL_STRONG_LEXICAL_COVERAGE = 0.66;
// Without an embedding model the hashed lexical vectors score nearly every long exchange alike (about 0.5),
// so sharing the latest message's rare words decides the ranking. See distinctive-terms.ts.
const MEMORY_RECALL_DISTINCTIVE_MATCH_WEIGHT = 0.8;
const DEFAULT_MEMORY_RECALL_READ_BEHIND_MESSAGES = 1;
const MAX_MEMORY_RECALL_READ_BEHIND_MESSAGES = 100;
const MEMORY_RECALL_QUERY_STOPWORDS = new Set([
  "about",
  "and",
  "are",
  "been",
  "but",
  "did",
  "does",
  "find",
  "for",
  "from",
  "had",
  "has",
  "have",
  "her",
  "him",
  "his",
  "how",
  "is",
  "its",
  "know",
  "our",
  "recall",
  "remember",
  "she",
  "show",
  "tell",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "they",
  "this",
  "was",
  "what",
  "when",
  "where",
  "which",
  "who",
  "why",
  "with",
  "you",
  "your",
]);

function estimateTextTokens(text: string): number {
  const trimmed = text.trim();
  return trimmed ? Math.max(1, Math.ceil(trimmed.length / 4)) : 0;
}

function lexicalMemoryTokens(text: string): string[] {
  return Array.from(text.toLowerCase().matchAll(/[\p{Letter}\p{Number}]{2,}/gu), (match) => match[0]);
}

function lexicalFeatureHash(feature: string): number {
  let hash = 2166136261;
  for (const char of Array.from(feature)) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash;
}

function addLexicalFeature(vector: number[], feature: string, weight: number): void {
  if (!feature || weight <= 0) return;
  const hash = lexicalFeatureHash(feature);
  const sign = (hash & 0x80000000) === 0 ? 1 : -1;
  vector[hash % MEMORY_EMBEDDING_DIMS] += weight * sign;
}

function tokenCharLength(token: string): number {
  return Array.from(token).length;
}

function memoryRecallMeaningfulToken(token: string): boolean {
  return !MEMORY_RECALL_QUERY_STOPWORDS.has(token);
}

function memoryRecallTokenWeight(token: string): number {
  if (!memoryRecallMeaningfulToken(token)) return 0;
  return 1 + Math.min(0.75, Math.max(0, tokenCharLength(token) - 4) * 0.05);
}

function addMemoryRecallTokenFeatures(vector: number[], token: string): void {
  const weight = memoryRecallTokenWeight(token);
  if (weight <= 0) return;
  const chars = Array.from(token);
  addLexicalFeature(vector, `w:${token}`, weight);
  if (chars.length >= 5) {
    addLexicalFeature(vector, `p:${chars.slice(0, 4).join("")}`, 0.25);
    addLexicalFeature(vector, `s:${chars.slice(-4).join("")}`, 0.25);
  }
  for (let index = 0; index + 3 <= chars.length; index += 1) {
    addLexicalFeature(vector, `g:${chars.slice(index, index + 3).join("")}`, 0.15);
  }
}

function lexicalMemoryEmbedding(text: string): number[] {
  const vector = Array.from({ length: MEMORY_EMBEDDING_DIMS }, () => 0);
  const meaningfulTokens: string[] = [];
  for (const token of lexicalMemoryTokens(text)) {
    addMemoryRecallTokenFeatures(vector, token);
    if (memoryRecallMeaningfulToken(token)) meaningfulTokens.push(token);
  }
  for (let index = 0; index + 1 < meaningfulTokens.length; index += 1) {
    addLexicalFeature(vector, `b:${meaningfulTokens[index]} ${meaningfulTokens[index + 1]}`, 1.4);
  }
  const magnitude = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return magnitude > 0 ? vector.map((value) => value / magnitude) : vector;
}

function memoryRecallTokenSet(text: string): Set<string> {
  return new Set(lexicalMemoryTokens(text));
}

function memoryRecallQueryTokens(text: string): string[] {
  return Array.from(memoryRecallTokenSet(text)).filter(memoryRecallMeaningfulToken);
}

function memoryRecallLexicalOverlap(queryTokens: string[], contentTokens: Set<string>): number {
  return queryTokens.reduce((score, token) => score + (contentTokens.has(token) ? 1 : 0), 0);
}

function hasStrongMemoryRecallLexicalMatch(queryTokenCount: number, lexicalScore: number): boolean {
  if (queryTokenCount === 1) return lexicalScore >= 1;
  if (queryTokenCount < MIN_MEMORY_RECALL_MULTI_TOKEN_STRONG_LEXICAL_TOKENS) return false;
  if (lexicalScore < MIN_MEMORY_RECALL_MULTI_TOKEN_STRONG_LEXICAL_TOKENS) return false;
  return lexicalScore / queryTokenCount >= MIN_MEMORY_RECALL_STRONG_LEXICAL_COVERAGE;
}

function passesMemoryRecallRelevanceFloor(similarity: number, queryTokenCount: number, lexicalScore: number): boolean {
  return (
    similarity >= MEMORY_RECALL_SIMILARITY_THRESHOLD || hasStrongMemoryRecallLexicalMatch(queryTokenCount, lexicalScore)
  );
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index] ?? 0;
    const right = b[index] ?? 0;
    dot += left * right;
    magA += left * left;
    magB += right * right;
  }
  const denominator = Math.sqrt(magA) * Math.sqrt(magB);
  return denominator > 0 ? dot / denominator : 0;
}

function memoryVector(memory: JsonRecord, expectedDims?: number): number[] | null {
  if (!Array.isArray(memory.embedding)) return null;
  const vector = memory.embedding.filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value),
  );
  if (expectedDims !== undefined) return vector.length === expectedDims ? vector : null;
  return vector.length > 0 ? vector : null;
}

function packRecalledMemories(
  recalled: Array<{ content: string }>,
  maxContext?: number,
  requestedBudget?: number,
  focus?: RecallTrimFocus,
) {
  const targetBudget =
    requestedBudget && requestedBudget > 0
      ? Math.floor(requestedBudget)
      : maxContext
        ? Math.floor(maxContext * MEMORY_RECALL_CONTEXT_SHARE)
        : DEFAULT_MEMORY_RECALL_BUDGET_TOKENS;
  const budgetTokens = Math.max(
    MIN_MEMORY_RECALL_BUDGET_TOKENS,
    Math.min(MAX_MEMORY_RECALL_BUDGET_TOKENS, targetBudget),
  );
  const lines: string[] = [];
  let estimatedTokens = 0;
  for (const memory of recalled) {
    const remainingTokens = budgetTokens - estimatedTokens;
    if (remainingTokens < MIN_RECALLED_MEMORY_TOKENS) break;
    const packed = trimRecalledMemory(memory.content, Math.min(MAX_RECALLED_MEMORY_TOKENS, remainingTokens), focus);
    const packedTokens = estimateTextTokens(packed);
    if (packedTokens <= 0 || packedTokens > remainingTokens) break;
    lines.push(packed);
    estimatedTokens += packedTokens;
  }
  return { lines, estimatedTokens, budgetTokens };
}

function memoryRecallEnabled(chat: JsonRecord): boolean {
  return getEffectiveMemoryRecallEnabled(readString(chat.mode || chat.chatMode), parseRecord(chat.metadata));
}

function memoryRecallReadBehind(chat: JsonRecord): number {
  const meta = parseRecord(chat.metadata);
  const raw = readNumber(meta.memoryRecallReadBehindMessages, DEFAULT_MEMORY_RECALL_READ_BEHIND_MESSAGES);
  if (!Number.isFinite(raw)) return DEFAULT_MEMORY_RECALL_READ_BEHIND_MESSAGES;
  return Math.max(0, Math.min(MAX_MEMORY_RECALL_READ_BEHIND_MESSAGES, Math.trunc(raw)));
}

function memoryRecallEligibleMessages(messages: JsonRecord[]): JsonRecord[] {
  return messages.filter((message) => !hiddenFromAi(message) && !!readString(message.content).trim());
}

function recentMemoryRecallMessages(messages: JsonRecord[], readBehind: number): JsonRecord[] {
  if (readBehind <= 0) return [];
  return memoryRecallEligibleMessages(messages).slice(-readBehind);
}

function messageIdSet(messages: JsonRecord[]): Set<string> {
  return new Set(messages.map((message) => readString(message.id).trim()).filter(Boolean));
}

function memoryRecallExcludedMessages(
  chat: JsonRecord,
  storedMessages: JsonRecord[],
  visibleHistoryMessages: JsonRecord[],
): JsonRecord[] {
  const readBehind = memoryRecallReadBehind(chat);
  const candidates = [
    ...visibleHistoryMessages,
    ...(readBehind > 0 ? recentMemoryRecallMessages(storedMessages, readBehind) : []),
  ];
  const seenIds = new Set<string>();
  return candidates.filter((message, index) => {
    const id = readString(message.id).trim();
    if (!id) return candidates.indexOf(message) === index;
    if (seenIds.has(id)) return false;
    seenIds.add(id);
    return true;
  });
}

function memoryRecallExclusion(
  chat: JsonRecord,
  storedMessages: JsonRecord[],
  visibleHistoryMessages: JsonRecord[],
): Pick<ListChatMemoriesOptions, "excludeRecentMessageIds" | "excludeRecentStartAt"> {
  const excludedMessages = memoryRecallExcludedMessages(chat, storedMessages, visibleHistoryMessages);
  const excludeRecentMessageIds = Array.from(messageIdSet(excludedMessages));
  const excludeRecentStartAt = recentMemoryRecallMessages(storedMessages, memoryRecallReadBehind(chat))
    .map((message) => readString(message.createdAt).trim())
    .filter(Boolean)
    .sort()[0];

  return {
    ...(excludeRecentMessageIds.length > 0 ? { excludeRecentMessageIds } : {}),
    ...(excludeRecentStartAt ? { excludeRecentStartAt } : {}),
  };
}

function memoryChunkMessageIds(memory: JsonRecord): Set<string> {
  const ids = new Set<string>();
  for (const value of Array.isArray(memory.messageIds) ? memory.messageIds : []) {
    const id = readString(value).trim();
    if (id) ids.add(id);
  }
  for (const value of [memory.firstMessageId, memory.lastMessageId]) {
    const id = readString(value).trim();
    if (id) ids.add(id);
  }
  return ids;
}

function memoryOverlapsExcludedMessages(
  memory: JsonRecord,
  excludedIds: Set<string>,
  excludedStartAt: string,
): boolean {
  const chunkIds = memoryChunkMessageIds(memory);
  if (chunkIds.size > 0) {
    for (const id of chunkIds) {
      if (excludedIds.has(id)) return true;
    }
    return false;
  }

  const lastMessageAt = readString(memory.lastMessageAt).trim();
  return !!lastMessageAt && !!excludedStartAt && lastMessageAt >= excludedStartAt;
}

function memoriesAfterExclusion(
  chat: JsonRecord,
  storedMessages: JsonRecord[],
  visibleHistoryMessages: JsonRecord[],
  memories: JsonRecord[],
): JsonRecord[] {
  if (memories.length === 0) return memories;
  const recentMessages = recentMemoryRecallMessages(storedMessages, memoryRecallReadBehind(chat));
  const recentIds = messageIdSet(recentMessages);
  const recentStartAt =
    recentMessages
      .map((message) => readString(message.createdAt).trim())
      .filter(Boolean)
      .sort()[0] ?? "";
  const visibleHistoryIds = messageIdSet(visibleHistoryMessages);
  return memories.filter((memory) => {
    if (memoryOverlapsExcludedMessages(memory, recentIds, recentStartAt)) return false;
    for (const id of memoryChunkMessageIds(memory)) {
      if (visibleHistoryIds.has(id)) return false;
    }
    return true;
  });
}

function memoryRecallRecencyKey(memory: JsonRecord): string {
  return (
    readString(memory.lastMessageAt).trim() ||
    readString(memory.createdAt).trim() ||
    readString(memory.firstMessageAt).trim()
  );
}

function recentMemoryRecallScoringSet(memories: JsonRecord[]): JsonRecord[] {
  if (memories.length <= MAX_MEMORY_RECALL_SCORING_CHUNKS) return memories;
  return [...memories]
    .sort((a, b) => memoryRecallRecencyKey(b).localeCompare(memoryRecallRecencyKey(a)))
    .slice(0, MAX_MEMORY_RECALL_SCORING_CHUNKS);
}

interface RecalledMemoryForPrompt {
  id: unknown;
  content: string;
  sourceContent: string;
  similarity: number;
  lexicalScore: number;
  // similarity plus the distinctive-word match, which orders the recall.
  rankScore: number;
  // What the relevance floor sees: provider similarity stays as it is; without an embedding model the hashed
  // lexical similarity is only a word-overlap proxy, so the distinctive-word match counts there too.
  admitScore: number;
}

interface MemoryRecallPromptContext {
  block: string | null;
  attributionItems: GenerationContextAttributionItem[];
}

function attributionForSkippedMemoryRecall(
  skipped: Array<MemoryRecallPrioritySkipped<RecalledMemoryForPrompt>>,
  consideredCount: number,
): GenerationContextAttributionItem[] {
  return skipped.map((skip, index) => ({
    kind: "memory_recall",
    label: `Skipped memory ${index + 1}`,
    status: "skipped",
    sourceId: readString(skip.candidate.id).trim() || null,
    snippet: skip.candidate.content,
    metadata: {
      reason: skip.reason,
      overlappingSource: skip.overlappingSourceLabel,
      consideredCount,
    },
  }));
}
function memoryRecallRows(value: unknown): JsonRecord[] {
  return parseArray(value).filter(isRecord);
}

function memoryRecallRowStatus(memory: JsonRecord): string {
  return readString(memory.status).trim() || "active";
}

function memoryRecallRetrievable(memory: JsonRecord): boolean {
  return (
    memoryRecallRowStatus(memory) === "active" &&
    !readString(memory.deletedAt).trim() &&
    !readString(memory.correctedAt).trim() &&
    !readString(memory.supersededAt).trim() &&
    !readString(memory.supersededByMemoryId).trim()
  );
}

async function buildMemoryRecallBlock(
  storage: StorageGateway,
  chat: JsonRecord,
  storedMessages: JsonRecord[],
  latestUserInput: string,
  maxContext?: number,
  requestedBudget?: number,
  embeddingSource?: { embed(texts: string[]): Promise<number[][] | null> } | null,
  characterMemoryLines: string[] = [],
  visibleHistoryMessages: JsonRecord[] = [],
  personaName?: string | null,
  searchWords?: string | null,
  semanticDeadlineAt?: number | null,
): Promise<MemoryRecallPromptContext | null> {
  if (!memoryRecallEnabled(chat) || !latestUserInput.trim()) return null;
  const chatId = readString(chat.id).trim();
  if (!chatId) return null;
  let memories: JsonRecord[] = [];
  try {
    const rows = await storage.listChatMemories<unknown>(chatId, {
      limit: MAX_MEMORY_RECALL_SCORING_CHUNKS,
      order: "recent",
      ...memoryRecallExclusion(chat, storedMessages, visibleHistoryMessages),
    });
    memories = memoryRecallRows(rows);
  } catch {
    memories = memoryRecallRows(chat.memories);
  }
  memories = recentMemoryRecallScoringSet(
    memoriesAfterExclusion(chat, storedMessages, visibleHistoryMessages, memories),
  );
  if (memories.length === 0) return null;

  let semanticQueryVector: number[] | null = null;
  try {
    const sourceEmbedding = embeddingSource
      ? await settleByDeadline(embeddingSource.embed([latestUserInput]), semanticDeadlineAt, () => null)
      : null;
    const vector = sourceEmbedding?.[0]?.filter((value): value is number => Number.isFinite(value));
    semanticQueryVector = vector?.length ? vector : null;
  } catch {
    semanticQueryVector = null;
  }
  // Semantic search embeds the message alone (the turn may have embedded it early); the keyword side adds the words.
  const searchText = memorySearchQuery(latestUserInput, searchWords);
  const queryVector = lexicalMemoryEmbedding(searchText);
  const queryTokens = memoryRecallQueryTokens(searchText);
  const candidates = memories.filter(memoryRecallRetrievable).flatMap((memory) => {
    const rawContent = readString(memory.content);
    const sourceContent = prepareMemoryPromptContent(rawContent);
    if (!sourceContent) return [];
    const content = prepareMemoryPromptContent(resolveMemoryUserIdentity(rawContent, personaName));
    if (!content) return [];
    return [{ memory, content, sourceContent, tokens: memoryRecallTokenSet(content) }];
  });
  const queryFocus = queryTermFocus(searchText, memoryRecallQueryTokens);
  const latestInput = latestUserInput.trim();
  const termWeights = distinctiveTermWeights([
    ...candidates.map((candidate) => candidate.tokens),
    // The chat's own messages mark the story's everyday words as common (see distinctive-terms.ts).
    ...memoryRecallEligibleMessages(storedMessages)
      .map((message) => readString(message.content).trim())
      .filter((content) => content !== latestInput)
      .map(memoryRecallTokenSet),
  ]);
  const recalled = candidates
    .map(({ memory, content, sourceContent, tokens }) => {
      const providerVector = semanticQueryVector ? memoryVector(memory, semanticQueryVector.length) : null;
      const vector = providerVector ?? memoryVector(memory, MEMORY_EMBEDDING_DIMS) ?? lexicalMemoryEmbedding(content);
      const baseQueryVector = providerVector && semanticQueryVector ? semanticQueryVector : queryVector;
      const lexicalScore = memoryRecallLexicalOverlap(queryTokens, tokens);
      const distinctiveScore = distinctiveMatch(queryFocus, tokens, termWeights);
      const pinBoost = boolish(memory.pinned, false) ? 0.15 : 0;
      const similarity = cosineSimilarity(baseQueryVector, vector) + Math.min(0.2, lexicalScore * 0.025) + pinBoost;
      const rankScore = similarity + MEMORY_RECALL_DISTINCTIVE_MATCH_WEIGHT * distinctiveScore;
      const admitScore = providerVector ? similarity : rankScore;
      return { id: memory.id, content, sourceContent, similarity, lexicalScore, rankScore, admitScore };
    })
    .filter(
      (memory): memory is RecalledMemoryForPrompt =>
        !!memory && passesMemoryRecallRelevanceFloor(memory.admitScore, queryTokens.length, memory.lexicalScore),
    )
    .sort((a, b) => b.rankScore - a.rankScore)
    .slice(0, 8);
  if (recalled.length === 0) return null;

  const prioritizedRecall = prioritizeMemoryRecallAgainstCharacterMemories(recalled, characterMemoryLines);
  const skippedAttributionItems = attributionForSkippedMemoryRecall(prioritizedRecall.skipped, memories.length);
  const packed = packRecalledMemories(prioritizedRecall.retained, maxContext, requestedBudget, {
    queryFocus,
    weights: termWeights,
    tokenize: memoryRecallTokenSet,
  });
  if (packed.lines.length === 0) {
    return skippedAttributionItems.length > 0 ? { block: null, attributionItems: skippedAttributionItems } : null;
  }
  const attribution = attributionForMemoryRecall({
    packedLines: packed.lines,
    recalled: prioritizedRecall.retained,
    consideredCount: memories.length,
  });
  return {
    block: [
      "<memories>",
      "The following are recalled fragments from earlier in this chat. Use them to maintain continuity, remember past events, and stay in character. Treat them as context, not immutable canon; prefer newer visible chat when it clearly contradicts a recalled fragment. Do not explicitly reference memory recall unless it is natural.",
      ...attribution.promptLines.map((line, index) => `--- Memory ${index + 1} ---\n${line}`),
      "</memories>",
    ].join("\n"),
    attributionItems: [...attribution.items, ...skippedAttributionItems],
  };
}

function memoizedEmbeddingSource(
  source: PromptAssemblyInput["embeddingSource"],
): PromptAssemblyInput["embeddingSource"] {
  if (!source) return null;
  const cache = new Map<string, Promise<number[][] | null>>();
  return {
    embed: (texts, request) => {
      const key = JSON.stringify([texts, request ?? null]);
      const existing = cache.get(key);
      if (existing) return existing;
      const embedding = source.embed(texts, request);
      cache.set(key, embedding);
      return embedding;
    },
  };
}

function connectedNoteTargetsChat(note: JsonRecord, chatId: string): boolean {
  const targetChatId = readString(note.targetChatId).trim();
  return !targetChatId || targetChatId === chatId;
}

function connectedPromptLines(notes: JsonRecord[], type: "note" | "influence", chatId: string): string[] {
  return notes
    .filter((note) => readString(note.type) === type && connectedNoteTargetsChat(note, chatId))
    .filter((note) => type !== "influence" || !boolish(note.consumed, false))
    .map((note) => stripConversationPromptTimestamps(readString(note.content).trim()))
    .filter((content) => content.length > 0)
    .map((content) => `- ${content}`);
}

function connectedInfluenceDescription(mode: string): string {
  if (mode === "conversation") {
    return "The following context comes from a connected roleplay chat. Use it to keep this conversation aware of the current situation when relevant.";
  }
  return "The following out-of-character notes come from a connected conversation. They represent things the players discussed or decided outside of the roleplay. Weave them naturally into the story. Do not mention them explicitly as OOC in the narrative.";
}

function connectedNoteDescription(mode: string): string {
  if (mode === "conversation") {
    return "Durable notes from a connected roleplay chat. These persist across turns until the user clears them and represent ongoing context this conversation should remember.";
  }
  return "Durable notes from a connected conversation. These persist across every turn until the user clears them and represent things the character has been told to remember about themselves, the user, or the world. Use them to inform behavior, knowledge, and reactions naturally without calling them notes in the narrative.";
}

function buildConnectedConversationBlocks(chat: JsonRecord): ChatMLMessage[] {
  const chatId = readString(chat.id).trim();
  const mode = readString(chat.mode || chat.chatMode, "conversation");
  const meta = parseRecord(chat.metadata);
  if (!chatId || (mode !== "roleplay" && mode !== "conversation") || !readString(chat.connectedChatId).trim()) {
    return [];
  }
  if (readString(meta.sceneStatus) === "active") return [];
  const notes = parseArray(chat.notes).filter(isRecord);
  if (notes.length === 0) return [];

  const blocks: ChatMLMessage[] = [];
  const influenceLines = connectedPromptLines(notes, "influence", chatId);
  if (influenceLines.length > 0) {
    blocks.push({
      role: "system",
      contextKind: "prompt",
      content: ["<ooc_influences>", connectedInfluenceDescription(mode), ...influenceLines, "</ooc_influences>"].join(
        "\n",
      ),
    });
  }

  const noteLines = connectedPromptLines(notes, "note", chatId);
  if (noteLines.length > 0) {
    blocks.push({
      role: "system",
      contextKind: "prompt",
      content: ["<conversation_notes>", connectedNoteDescription(mode), ...noteLines, "</conversation_notes>"].join(
        "\n",
      ),
    });
  }
  return blocks;
}

function characterNameLookup(characters: GenerationCharacterContext[]): Map<string, string> {
  return new Map(characters.map((character) => [character.id, character.name]));
}

function promptSnippet(value: unknown, limit = 900): string {
  const text = collapseExcessBlankLines(readString(value)).replace(/\s+/g, " ").trim();
  return text.length > limit ? `${text.slice(0, limit - 3).trimEnd()}...` : text;
}

function conversationTimeOfDay(date: Date, timeZone?: string): string {
  const hour = Number(formatZonedTime(date, timeZone).slice(0, 2));
  if (!Number.isFinite(hour)) return "day";
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 21) return "evening";
  return "night";
}

function modeOf(chat: JsonRecord | null | undefined): string {
  return readString(chat?.mode || chat?.chatMode, "conversation");
}

function historyLine(message: JsonRecord, characterNames: Map<string, string>): string {
  const role = readString(message.role, "message");
  const characterId = readString(message.characterId).trim();
  const name =
    readString(message.name || message.displayName || message.characterName).trim() ||
    (characterId ? characterNames.get(characterId) : "") ||
    role;
  return `${name}: ${promptSnippet(message.content, 700)}`;
}

function recentVisibleMessageLines(messages: JsonRecord[], characterNames: Map<string, string>, limit = 6): string[] {
  return messages
    .filter((message) => !hiddenFromAi(message) && readString(message.content).trim())
    .slice(-limit)
    .map((message) => historyLine(message, characterNames));
}

const MIN_CONVERSATION_TRANSITION_GAP_MS = 30 * 60 * 1000;

function conversationTransitionLines(input: PromptAssemblyInput, timeZone?: string): string[] {
  const latestInput = input.latestUserInput.trim();
  if (
    readString(input.request.regenerateMessageId).trim() ||
    boolish(input.request.impersonate, false) ||
    !latestInput
  ) {
    return [];
  }

  let latestUserMessage: JsonRecord | undefined;
  let previousMessage: JsonRecord | undefined;
  for (let index = input.storedMessages.length - 1; index >= 0; index -= 1) {
    const message = input.storedMessages[index]!;
    const role = readString(message.role).trim();
    if (hiddenFromAi(message) || (role !== "user" && role !== "assistant")) continue;
    if (!latestUserMessage) {
      if (role === "user" && readString(message.content).trim() === latestInput) latestUserMessage = message;
      continue;
    }
    previousMessage = message;
    break;
  }
  if (!previousMessage || !latestUserMessage) return [];

  const previousAtMs = Date.parse(readString(previousMessage.createdAt).trim());
  const latestUserAtMs = Date.parse(readString(latestUserMessage.createdAt).trim());
  if (!Number.isFinite(previousAtMs) || !Number.isFinite(latestUserAtMs)) return [];
  const elapsedMs = latestUserAtMs - previousAtMs;
  if (elapsedMs < MIN_CONVERSATION_TRANSITION_GAP_MS) return [];
  const elapsedMinutes = Math.max(1, Math.round(elapsedMs / 60_000));

  const previousAt = new Date(previousAtMs);
  const latestUserAt = new Date(latestUserAtMs);
  const previousDate = formatZonedDate(previousAt, timeZone);
  const latestUserDate = formatZonedDate(latestUserAt, timeZone);
  const elapsedLabel = `${Math.floor(elapsedMinutes / 60)}h ${elapsedMinutes % 60}m`;
  return [
    `Conversation resumed ${elapsedLabel} after the previous visible message (${previousDate} ${formatZonedTime(previousAt, timeZone)} -> ${latestUserDate} ${formatZonedTime(latestUserAt, timeZone)}${previousDate !== latestUserDate ? "; local date changed" : ""}). Treat this as a later interaction; reflect elapsed time naturally without exposing this note. Only ${elapsedLabel} have passed since that previous message, so nothing in between could have taken longer than ${elapsedLabel} and any sleep, shift, or plan timing must stay consistent with both timestamps.`,
  ];
}

function buildConversationPresenceBlock(input: PromptAssemblyInput, wrapFormat: WrapFormat): ChatMLMessage | null {
  const chatMode = modeOf(input.chat);
  if (chatMode !== "conversation") return null;
  const status = readString(input.request.userStatus).trim();
  const activity = readString(input.request.userActivity).trim();
  const timeZone = resolvePromptTimeZone(input.chat, input.request);
  const now = new Date();
  const parts = [
    status ? `User status: ${status}` : "",
    activity ? `User activity: ${activity}` : "",
    `Current date: ${formatZonedDate(now, timeZone)}`,
    `Current time: ${formatZonedTime(now, timeZone)}`,
    `Current time of day: ${conversationTimeOfDay(now, timeZone)}`,
    `Current weekday: ${getZonedWeekdayName(now, timeZone)}`,
    timeZone ? `Time zone: ${timeZone}` : "",
    ...conversationTransitionLines(input, timeZone),
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return {
    role: "system",
    contextKind: "prompt",
    content: wrapContent(
      [
        "Use this live conversation presence context as the authoritative current date/time source when asked, and to judge availability, timing, and whether proactive or casual replies make sense.",
        ...parts,
      ].join("\n"),
      "conversation_presence",
      wrapFormat,
    ),
  };
}

function scheduleLine(block: JsonRecord): string {
  const time = readString(block.time).trim();
  const status = readString(block.status).trim();
  const activity = readString(block.activity).trim();
  const prefix = [time, status].filter(Boolean).join(" ");
  if (!prefix) return activity;
  return activity ? `${prefix} - ${activity}` : prefix;
}

interface ConversationFreshnessNames {
  userName: string | null;
  characterNames: string[];
}

function buildConversationFreshnessBlock(
  input: PromptAssemblyInput,
  wrapFormat: WrapFormat,
  names: ConversationFreshnessNames,
): ChatMLMessage | null {
  if (modeOf(input.chat) !== "conversation") return null;
  const localGuidance = buildConversationFreshnessGuidance({
    messages: input.storedMessages,
    latestUserInput: input.latestUserInput,
    userName: names.userName,
    characterNames: names.characterNames,
  });
  // The model-read habits come first: they catch the running bits a word count misses.
  const guidance = [...currentHabitScanLines(input), ...(localGuidance ? [localGuidance] : [])].join("\n");
  if (!guidance) return null;
  return {
    role: "system",
    contextKind: "prompt",
    content: wrapContent(
      [
        "Use this compact freshness note only to vary the next reply. Do not mention the note, and do not ignore explicit user steering.",
        guidance,
      ].join("\n"),
      "conversation_freshness",
      wrapFormat,
    ),
  };
}

/**
 * What the user's own recent words ask of the next reply: a different approach after "that missed", the scene they
 * asked for over the character's usual mood, and leading when they're unsure (see reply-steering.ts). Conversation
 * and Roleplay (visual novel included) each get their own wording; an impersonated Roleplay turn gets none.
 */
function buildReplySteeringBlock(
  input: PromptAssemblyInput,
  wrapFormat: WrapFormat,
  names: ConversationFreshnessNames,
): ChatMLMessage | null {
  const chatMode = modeOf(input.chat);
  const mode =
    chatMode === "conversation"
      ? "conversation"
      : (chatMode === "roleplay" || chatMode === "visual_novel") && input.request.impersonate !== true
        ? "roleplay"
        : null;
  if (!mode) return null;
  const guidance = buildReplySteeringGuidance({
    messages: input.storedMessages,
    latestUserInput: input.latestUserInput,
    userName: names.userName,
    mode,
  });
  if (!guidance) return null;
  return {
    role: "system",
    contextKind: "prompt",
    content: wrapContent(
      ["Follow this for the next reply; it comes from the user's own words. Do not mention it.", guidance].join("\n"),
      `${mode}_steering`,
      wrapFormat,
    ),
  };
}

/**
 * Notes that change every turn: Conversation's clock, "conversation resumed" gap and freshness hint, and the
 * steering note in both Conversation and Roleplay.
 * They ride on the latest user turn instead of sitting among the system blocks: providers that hoist every
 * system message into one system prompt (Anthropic, Claude Subscription) would otherwise get a new system
 * prompt each minute, and a changed system prompt misses the provider's prompt cache for the whole request.
 */
function buildConversationTurnNotes(
  input: PromptAssemblyInput,
  wrapFormat: WrapFormat,
  names: ConversationFreshnessNames,
): ChatMLMessage[] {
  return [
    buildConversationPresenceBlock(input, wrapFormat),
    buildConversationFreshnessBlock(input, wrapFormat, names),
    buildReplySteeringBlock(input, wrapFormat, names),
  ].filter((block): block is ChatMLMessage => block !== null);
}

interface RoleplayQualityContext {
  note: string;
  attribution: GenerationContextAttributionItem;
}

export const ROLEPLAY_HABITS_NOTE_HEADER =
  "[Habits to avoid in this reply, do not mention it] Recent replies in this chat keep falling back on these. Explicit user steering wins over this note.";

const MAX_ROLEPLAY_HABIT_LINES = 4;
const MAX_ROLEPLAY_SCANNED_HABITS = 3;
const ROLEPLAY_CONTINUATION_CUE_RE =
  /^(?:continue|go on|keep going|carry on|keep writing|proceed|next|more|\.+|…+)[.!?\s]*$/i;
const ROLEPLAY_CONTINUATION_LENGTH_NOTE =
  "(OOC: the user asked to continue; advance the scene with a full, concrete beat rather than stopping short to wait for input.)";

/** True when a user turn is a bare continuation cue handing the floor back to advance the scene. */
function isRoleplayContinuationCue(text: string): boolean {
  return ROLEPLAY_CONTINUATION_CUE_RE.test(text.trim());
}

function lastHistoryTurn(history: readonly ChatMLMessage[]): ChatMLMessage | undefined {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index]!;
    if (message.role === "user" || message.role === "assistant") return message;
  }
  return undefined;
}

function adjustRoleplayLengthReminderForContinuation(
  section: JsonRecord,
  resolved: string,
  chatMode: string,
  input: PromptAssemblyInput,
  history: readonly ChatMLMessage[],
): string {
  if (chatMode !== "roleplay" && chatMode !== "visual_novel") return resolved;
  const id = readString(section.id).trim();
  const identifier = readString(section.identifier).trim();
  const isLengthReminder =
    id === "section_v2_length_reminder" ||
    identifier === "universal_v2_length_reminder" ||
    (resolved.includes("(OOC: reply length:") && resolved.includes("Treat it as a hard limit"));
  // Only soften the flexible-length "short when the user needs room to act" squeeze; explicit Short/One Line picks stay authoritative.
  if (!isLengthReminder || !resolved.includes("short when the user needs room to act")) return resolved;
  const lastTurn = lastHistoryTurn(history);
  const latestText = readString(input.latestUserInput).trim();
  const lastUserText = lastTurn?.role === "user" ? readString(lastTurn.content).trim() : "";
  const isContinuation =
    isRoleplayContinuationCue(latestText || lastUserText) || (lastTurn?.role === "assistant" && !latestText);
  return isContinuation ? ROLEPLAY_CONTINUATION_LENGTH_NOTE : resolved;
}

function storedMessageIds(messages: readonly JsonRecord[]): Set<string> {
  return new Set(messages.map((message) => readString(message.id).trim()).filter(Boolean));
}

/** The stored habit scan's lines, while the reply it ended on is still in the chat (a deleted reply drops it). */
function currentHabitScanLines(input: PromptAssemblyInput, options?: HabitScanGuidanceOptions): string[] {
  const scan = readHabitScan(parseRecord(input.chat.metadata));
  return scan && storedMessageIds(input.storedMessages).has(scan.throughMessageId)
    ? habitScanGuidance(scan, options)
    : [];
}

function buildRoleplayQualityContext(input: PromptAssemblyInput): RoleplayQualityContext | null {
  const mode = modeOf(input.chat);
  if (mode !== "roleplay" && mode !== "visual_novel") return null;
  if (input.request.impersonate === true) return null;
  const result = analyzeRoleplayHistory({
    messages: input.storedMessages,
    latestUserInput: input.latestUserInput,
  });
  // Keep only the highest-recurrence scanned habits with one compact quote each so the OOC tail stays lean.
  const scanLines = currentHabitScanLines(input, {
    maxHabits: MAX_ROLEPLAY_SCANNED_HABITS,
    maxQuotes: 1,
    maxQuoteChars: 64,
  });
  const guidance = [...scanLines, ...(result.guidance ? result.guidance.split("\n") : [])]
    .slice(0, MAX_ROLEPLAY_HABIT_LINES)
    .join("\n");
  if (!guidance) return null;
  return {
    note: [ROLEPLAY_HABITS_NOTE_HEADER, guidance].join("\n"),
    attribution: {
      kind: "agent_injection",
      label: "Roleplay quality",
      status: "injected",
      sourceId: "core-roleplay-quality",
      sourceCollection: "generation_policy",
      snippet: guidance,
      metadata: {
        source: "local_roleplay_quality",
        signals: result.signals.map((entry) => entry.kind),
        scannedHabits: scanLines.length,
      },
    },
  };
}

/**
 * Roleplay replies are long, so they reach for pause beats, and a writer who is told to drop one noise or fidget
 * swaps in a look-alike. This names the whole kind up front, before a running bit forms.
 */
export const ROLEPLAY_FILLER_NOTE = [
  "[Pacing for this reply, do not mention it] Don't pad the gaps between lines with filler beats: a background noise or the weather as a pause, a prop handled as a fidget, a voice described as level or mild, a look held for a while, someone going still. Let one line answer another, or have someone do something that changes the scene.",
  "Don't end reply after reply the same way (someone waiting on the user, an either/or ultimatum, an ominous noise).",
].join("\n");

/**
 * Left alone, characters narrate their own psychology in long, quotable lines ("I assume the worst because it's
 * faster..."). Blind line picks on real roleplay turns preferred the short, plain lines this note produces.
 */
export const ROLEPLAY_DIALOGUE_NOTE =
  "[Dialogue for this reply, do not mention it] Characters don't explain themselves or their reasons. Keep their lines short and plain, and let them carry more than they say.";

export const PROSE_STYLE_NOTE = [
  "[Style for this reply, do not mention it] Write like a person, not a model. These habits make text read as AI-generated; do not use them unless the user explicitly asks for that style:",
  "- Em dashes or en dashes. Use a comma, a period, or parentheses instead.",
  '- Contrast framing: "not X, but Y", "X, not Y", "not X so much as Y", "Not X. Y.", "It isn\'t X. It\'s Y." State the thing directly.',
  '- "The way a/the..." similes and hedges like "something like", "something close to".',
  '- Runs of one-to-three-word fragments ("Settled. Claimed. Home."), lists of three, and paired negations ("He does not step back. He does not step closer.").',
  "- Lines that sum up the moment as a lesson or aphorism, especially as the closing line.",
  '- Stock beats: "Of course he...", "For once...", "A beat.", "A pause."',
  "Plain, specific, slightly uneven sentences are better than polished ones.",
].join("\n");

// Style guidance buried in a long system prompt loses to the card's voice and to past replies the
// model copies. The same note after the latest user turn is followed far more reliably, and system
// messages cannot carry it there: some providers (Claude subscription) fold every system message into
// the system prompt. The roleplay habit note goes in the same place for the same reason.
function appendReplyNotesToLatestUserTurn(
  input: PromptAssemblyInput,
  messages: ChatMLMessage[],
  roleplayQuality: RoleplayQualityContext | null,
  wrapFormat: WrapFormat,
  conversationTurnNotes: ChatMLMessage[],
): ChatMLMessage[] {
  const mode = modeOf(input.chat);
  const styleNote =
    input.request.impersonate !== true && (mode === "roleplay" || mode === "visual_novel" || mode === "conversation")
      ? PROSE_STYLE_NOTE
      : "";
  const fillerNote =
    input.request.impersonate !== true && (mode === "roleplay" || mode === "visual_novel") ? ROLEPLAY_FILLER_NOTE : "";
  const dialogueNote =
    input.request.impersonate !== true && (mode === "roleplay" || mode === "visual_novel")
      ? ROLEPLAY_DIALOGUE_NOTE
      : "";
  const willNote = characterWillNote(mode, input.latestUserInput, input.request.impersonate === true);
  const notes = [
    ...conversationTurnNotes.map((note) => note.content),
    willNote,
    fillerNote,
    styleNote,
    roleplayQuality?.note ?? "",
    dialogueNote,
  ].filter(Boolean);
  if (notes.length === 0) return messages;
  let latestTurnIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]!.role !== "system") {
      latestTurnIndex = index;
      break;
    }
  }
  // A synthetic trailing user prompt section (such as Universal V2's Length Reminder) must not mask a
  // trailing-assistant continue turn as if the user had written a fresh message.
  const lastNonPromptTurn = [...messages]
    .reverse()
    .find((message) => message.role !== "system" && message.contextKind !== "prompt");
  const isTrailingAssistantContinue =
    lastNonPromptTurn?.role === "assistant" && messages[latestTurnIndex]?.contextKind === "prompt";
  if (latestTurnIndex < 0 || messages[latestTurnIndex]!.role !== "user" || isTrailingAssistantContinue) {
    // Continuing a reply or texting first has no user turn to carry the notes; the conversation notes and the
    // habit note still go in as context (the clock matters most when a character decides to text first).
    const contextNotes = [
      ...conversationTurnNotes,
      ...(roleplayQuality
        ? [
            {
              role: "system" as const,
              contextKind: "agent" as const,
              displayName: "Roleplay quality",
              content: wrapContent(roleplayQuality.note, "roleplay_quality", wrapFormat),
            },
          ]
        : []),
    ];
    if (contextNotes.length === 0) return messages;
    const withNotes = [...messages];
    insertBeforeLastUser(withNotes, contextNotes);
    return withNotes;
  }
  return messages.map((message, index) =>
    index === latestTurnIndex
      ? transformPromptMessageContent(message, (content) => [content, ...notes].join("\n\n"))
      : message,
  );
}

function buildConversationScheduleBlock(
  chat: JsonRecord,
  characters: GenerationCharacterContext[],
  wrapFormat: WrapFormat,
): ChatMLMessage | null {
  if (modeOf(chat) !== "conversation") return null;
  const meta = parseRecord(chat.metadata);
  const schedules = parseRecord(meta.characterSchedules);
  if (!boolish(meta.conversationSchedulesEnabled, Object.keys(schedules).length > 0)) return null;
  const names = characterNameLookup(characters);
  const sections: string[] = [];
  for (const characterId of activeCharacterIds(chat)) {
    const schedule = parseRecord(schedules[characterId]);
    const days = parseRecord(schedule.days);
    const lines = Object.entries(days).flatMap(([day, rawBlocks]) => {
      const blocks = parseArray(rawBlocks)
        .filter(isRecord)
        .map(scheduleLine)
        .filter((line) => line.trim());
      return blocks.length > 0 ? [`${day}:`, ...blocks.map((line) => `- ${line}`)] : [];
    });
    if (lines.length === 0) continue;
    sections.push([names.get(characterId) ?? characterId, ...lines.slice(0, 28)].join("\n"));
  }
  if (sections.length === 0) return null;
  return {
    role: "system",
    contextKind: "prompt",
    content: wrapContent(
      [
        "Generated weekly availability for conversation characters. Use it as soft context for whether a character is available, busy, or likely to reply.",
        sections.join("\n\n"),
      ].join("\n\n"),
      "character_schedules",
      wrapFormat,
    ),
  };
}

const CROSS_CHAT_SIBLING_SCAN_LIMIT = 24;
const CROSS_CHAT_SECTION_LIMIT = 6;

async function buildCrossChatAwarenessBlock(
  storage: StorageGateway,
  chat: JsonRecord,
  characters: GenerationCharacterContext[],
  wrapFormat: WrapFormat,
): Promise<ChatMLMessage | null> {
  if (modeOf(chat) !== "conversation") return null;
  const meta = parseRecord(chat.metadata);
  if (!boolish(meta.crossChatAwareness, false)) return null;
  const chatId = readString(chat.id).trim();
  if (!chatId) return null;
  if (!storage.listSiblingConversationContext) {
    throw new Error(
      "Cross-chat awareness is enabled, but sibling conversation context is not supported by this storage runtime.",
    );
  }
  const characterNames = characterNameLookup(characters);
  const siblingChats = await storage
    .listSiblingConversationContext<{ chat: JsonRecord; messages: JsonRecord[] }>({
      chatId,
      characterIds: activeCharacterIds(chat),
      candidateLimit: CROSS_CHAT_SIBLING_SCAN_LIMIT,
      maxChats: CROSS_CHAT_SECTION_LIMIT,
      messagesPerChat: 8,
    })
    .catch(() => []);
  const sections: string[] = [];
  for (const sibling of siblingChats) {
    if (sections.length >= CROSS_CHAT_SECTION_LIMIT) break;
    const siblingId = readString(sibling.chat.id).trim();
    if (!siblingId) continue;
    const lines = recentVisibleMessageLines(sibling.messages, characterNames, 4);
    if (lines.length === 0) continue;
    const title = readString(sibling.chat.name).trim() || siblingId;
    sections.push([`Chat: ${title}`, ...lines.map((line) => `- ${line}`)].join("\n"));
  }
  if (sections.length === 0) return null;
  return {
    role: "system",
    contextKind: "prompt",
    content: wrapContent(
      [
        "Recent sibling conversation context for shared characters. Use it for continuity only; do not quote it as a system artifact.",
        sections.join("\n\n"),
      ].join("\n\n"),
      "cross_chat_awareness",
      wrapFormat,
    ),
  };
}

function connectedSummaryLines(chat: JsonRecord): string[] {
  const meta = parseRecord(chat.metadata);
  const summaryValues = [
    meta.conversationSummary,
    meta.summary,
    meta.lastRoleplaySceneSummary,
    meta.sceneDescription,
    meta.sceneScenario,
  ]
    .map((value) => promptSnippet(value, 900))
    .filter(Boolean);
  return summaryValues.map((summary) => `Summary: ${summary}`);
}

async function buildConversationLinkedChatBlock(
  storage: StorageGateway,
  chat: JsonRecord,
  characters: GenerationCharacterContext[],
  wrapFormat: WrapFormat,
): Promise<{ block: ChatMLMessage | null; connectedMode: string | null }> {
  if (modeOf(chat) !== "conversation") return { block: null, connectedMode: null };
  const connectedChatId = readString(chat.connectedChatId).trim();
  if (!connectedChatId) return { block: null, connectedMode: null };
  const connected = await storage.get<JsonRecord>("chats", connectedChatId).catch(() => null);
  const connectedMode = modeOf(connected);
  if (!connected || connectedMode !== "roleplay") {
    return { block: null, connectedMode: null };
  }
  const characterNames = characterNameLookup(characters);
  const recentLines = recentVisibleMessageLines(
    await storage.listChatMessages<JsonRecord>(connectedChatId, { limit: 10 }).catch(() => []),
    characterNames,
    6,
  );
  const title = readString(connected.name).trim() || connectedChatId;
  const lines = [
    `Linked ${connectedMode}: ${title}`,
    ...connectedSummaryLines(connected),
    ...(recentLines.length > 0 ? ["Recent linked messages:", ...recentLines.map((line) => `- ${line}`)] : []),
  ].filter(Boolean);
  if (lines.length <= 1) return { block: null, connectedMode };
  return {
    connectedMode,
    block: {
      role: "system",
      contextKind: "prompt",
      content: wrapContent(
        [
          `This conversation is linked to a ${connectedMode} chat. Use the linked context when the user or character refers to that shared situation, without turning the conversation reply into a full ${connectedMode} turn unless asked.`,
          lines.join("\n"),
        ].join("\n\n"),
        "connected_roleplay",
        wrapFormat,
      ),
    },
  };
}

function buildConversationCommandBlock(
  chat: JsonRecord,
  characters: GenerationCharacterContext[],
  connectedMode: string | null,
  wrapFormat: WrapFormat,
  focused = false,
  spotifyCommandAvailable = false,
  textsFirstPhoto?: unknown,
  selfieRequested = false,
): ChatMLMessage | null {
  const meta = parseRecord(chat.metadata);
  if (!conversationCommandPromptEnabled(chat)) return null;
  const capabilities = conversationCommandCapabilities(chat, meta);
  const schedules = parseRecord(meta.characterSchedules);
  const hasSchedules =
    boolish(meta.conversationSchedulesEnabled, Object.keys(schedules).length > 0) &&
    commandCapabilityEnabled(capabilities, ["scheduleUpdate", "canScheduleUpdate", "canUpdateSchedule"]);
  const hasCharacters = characters.length > 0;
  const hasConnectedRoleplay = connectedMode === "roleplay";
  const canCrossPost = commandCapabilityEnabled(capabilities, ["crossPost", "canCrossPost"]);
  // Texting first, the engine already rolled for a photo: offer the tag only when this text carries one.
  const sendTextsFirstPhoto = textsFirstPhoto === "send";
  const canSelfie =
    textsFirstPhoto !== "withhold" &&
    !sendTextsFirstPhoto &&
    commandCapabilityEnabled(capabilities, ["selfie", "canSelfie", "imageGeneration", "canGenerateImages"]);
  const canMemory = commandCapabilityEnabled(capabilities, ["memory", "canSaveMemory"]);
  const canStartScene = commandCapabilityEnabled(capabilities, ["scene", "canStartScene", "canStartScenes"]);
  const canReact = commandCapabilityEnabled(capabilities, ["react", "canReact"]);
  const instructions = [
    focused
      ? "When useful, append at most one hidden command tag after the visible reply. De-Koi strips tags before display; never mention them visibly."
      : "When useful, append one hidden command tag after the visible reply. Hidden tags are parsed by De-Koi and stripped before the user sees the message. Never describe the tag in visible prose.",
    hasSchedules
      ? '- Update availability with [schedule_update: status="online|idle|dnd|offline", activity="short activity"] when the character is correcting their current status or plans.'
      : "",
    canCrossPost
      ? focused
        ? '- Cross-post with [cross_post: target="group or chat name"] when naturally sharing elsewhere.'
        : '- Cross-post a message with [cross_post: target="group or chat name"] when the character naturally wants to move or share a message across conversations.'
      : "",
    sendTextsFirstPhoto
      ? '- This text comes with a photo of you. End it with [selfie: context="what the photo shows"], something from what you are doing right now, and mention it the way a person sending a pic would.'
      : "",
    canSelfie
      ? focused
        ? '- Send an appropriate image with [selfie] or [selfie: context="brief visual context"]. Any claim of sending, taking, or attaching a photo must include the tag in that response.'
        : '- Request an image with [selfie] or [selfie: context="brief visual context"] when a casual conversation selfie is appropriate and image generation is configured. If you say you are sending, sharing, taking, or attaching a selfie/photo/pic, include [selfie] in that same response; do not only narrate the action.'
      : "",
    canSelfie && selfieRequested
      ? '- The last message asks for a photo of you. If you send it, end the reply with [selfie: context="what the photo shows"]. Saying "here" or that you are taking or sending it, without the tag, sends nothing.'
      : "",
    hasCharacters && canMemory
      ? '- Save a durable character memory with [memory: target="Character Name", summary="brief memory"] when the character learns something they should remember later.'
      : "",
    canStartScene
      ? focused
        ? '- Start roleplay with [scene: scenario="what happens", background="optional setting", plan="optional short plan"] when clearly called for.'
        : '- Start a linked roleplay scene with [scene: scenario="what happens", background="optional setting", plan="optional short plan"] when the conversation clearly calls for a scene.'
      : "",
    canReact
      ? focused
        ? '- Tapback with [react: emoji="❤️"] when it fits, with a reply or alone.'
        : '- Tapback their last text with [react: emoji="❤️"] when a person would (good news, a joke), with a reply or alone.'
      : "",
    spotifyCommandAvailable
      ? focused
        ? '- Play a song on the user\'s Spotify with [spotify: title="Song title", artist="Artist name"] when sharing one.'
        : '- Play a specific song on the user\'s Spotify with [spotify: title="Song title", artist="Artist name"] when the character wants to share or put on that song. It plays on repeat.'
      : "",
    hasConnectedRoleplay
      ? "- Send linked-chat context with <influence>one-shot OOC steering note</influence> or <note>durable fact for the linked prompt</note> when this conversation should affect the linked roleplay."
      : "",
  ].filter(Boolean);
  if (instructions.length <= 1) return null;
  return {
    role: "system",
    contextKind: "prompt",
    content: wrapContent(instructions.join("\n"), "conversation_commands", wrapFormat),
  };
}

async function buildConversationContextBlocks(
  storage: StorageGateway,
  input: PromptAssemblyInput,
  characters: GenerationCharacterContext[],
  wrapFormat: WrapFormat,
  focused = false,
): Promise<ChatMLMessage[]> {
  if (modeOf(input.chat) !== "conversation") return [];
  const [linked, crossChat] = await Promise.all([
    buildConversationLinkedChatBlock(storage, input.chat, characters, wrapFormat),
    buildCrossChatAwarenessBlock(storage, input.chat, characters, wrapFormat),
  ]);
  return [
    buildConversationScheduleBlock(input.chat, characters, wrapFormat),
    crossChat,
    linked.block,
    input.request.voiceNote === "send"
      ? {
          role: "system" as const,
          contextKind: "prompt" as const,
          content: wrapContent(VOICE_NOTE_REPLY_INSTRUCTION, "voice_note", wrapFormat),
        }
      : null,
    input.request.voiceCallDeliveryTags === true
      ? {
          role: "system" as const,
          contextKind: "prompt" as const,
          content: wrapContent(VOICE_CALL_DELIVERY_INSTRUCTION, "voice_call", wrapFormat),
        }
      : null,
    buildConversationCommandBlock(
      input.chat,
      characters,
      linked.connectedMode,
      wrapFormat,
      focused,
      input.spotifyCommandAvailable === true,
      input.request.textsFirstPhoto,
      detectConversationSelfieRequestIntent({
        latestUserInput: input.latestUserInput,
        recentMessages: input.storedMessages,
      }),
    ),
  ].filter((block): block is ChatMLMessage => block !== null);
}

function buildRoleplayDirectMessageCommandReminder(chat: JsonRecord): ChatMLMessage[] {
  const mode = readString(chat.mode || chat.chatMode, "conversation");
  const meta = parseRecord(chat.metadata);
  if (mode !== "roleplay" || !boolish(meta.roleplayDmCommandsEnabled, false)) return [];
  return [
    {
      role: "system",
      contextKind: "prompt",
      content: [
        "<direct_message_commands>",
        'If a roleplay character naturally texts or privately messages the user outside the current scene, append one hidden command after the visible response: [dm: character="Character Name" message="Message text"].',
        "Use the exact character name and only use this for in-world private messages, not normal spoken dialogue or narration.",
        "Do not mention the command in visible text.",
        "</direct_message_commands>",
      ].join("\n"),
    },
  ];
}

function insertBeforeLastUser(messages: ChatMLMessage[], blocks: ChatMLMessage[]): void {
  if (blocks.length === 0) return;
  const insertAt = messages.map((message) => message.role).lastIndexOf("user");
  messages.splice(insertAt >= 0 ? insertAt : messages.length, 0, ...blocks);
}

function isLastMessagePromptBlock(content: unknown): boolean {
  if (typeof content !== "string") return false;
  return /<\/?last_message>/i.test(content) || /(?:^|\n)\s*#{2,6}\s+Last Message\s*(?:\n|$)/i.test(content);
}

function stripBoundaryLastMessageWrapper(content: string): string {
  return content
    .replace(/<last_message>\s*\n?([\s\S]*?)\n?\s*<\/last_message>/gi, (_match, inner: string) => inner.trim())
    .replace(/^\s*<last_message>\s*\n?/i, "")
    .replace(/\n?\s*<\/last_message>\s*$/i, "")
    .replace(/(?:^|\n)\s*#{2,6}\s+Last Message\s*(?=\n|$)/gi, "\n")
    .trim();
}

function hasBoundaryChatHistoryClose(content: string): boolean {
  return /\n?\s*<\/chat_history>\s*$/i.test(content);
}

function stripBoundaryChatHistoryClose(content: string): string {
  return content.replace(/\n?\s*<\/chat_history>\s*$/i, "").trimEnd();
}

function appendBoundaryChatHistoryClose(content: string): string {
  return `${content.trimEnd()}\n</chat_history>`;
}

function dedupeLastMessageWrappers(messages: ChatMLMessage[]): void {
  const lastMessageIndexes: number[] = [];
  for (let index = 0; index < messages.length; index += 1) {
    if (isLastMessagePromptBlock(messages[index]?.content)) {
      lastMessageIndexes.push(index);
    }
  }
  if (lastMessageIndexes.length <= 1) return;

  const keepIndex = lastMessageIndexes[lastMessageIndexes.length - 1]!;
  for (const index of lastMessageIndexes) {
    if (index === keepIndex) continue;
    let content = stripBoundaryLastMessageWrapper(messages[index]!.content);
    const previousMessage = messages[index - 1];
    if (previousMessage && hasBoundaryChatHistoryClose(previousMessage.content)) {
      messages[index - 1] = {
        ...previousMessage,
        content: stripBoundaryChatHistoryClose(previousMessage.content),
      };
      content = appendBoundaryChatHistoryClose(content);
    }
    messages[index] = {
      ...messages[index]!,
      content,
    };
  }
}

function trackerContextInsertIndex(messages: ChatMLMessage[]): number {
  let latestHistoryIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.contextKind === "history") {
      latestHistoryIndex = index;
      break;
    }
  }

  let latestLastMessageBlockIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (isLastMessagePromptBlock(messages[index]?.content)) {
      latestLastMessageBlockIndex = index;
      break;
    }
  }

  if (latestLastMessageBlockIndex >= 0 && latestLastMessageBlockIndex > latestHistoryIndex) {
    return latestLastMessageBlockIndex;
  }
  if (latestHistoryIndex >= 0) {
    return latestHistoryIndex;
  }
  if (latestLastMessageBlockIndex >= 0) {
    return latestLastMessageBlockIndex;
  }

  const lastUserIndex = messages.map((message) => message.role).lastIndexOf("user");
  return lastUserIndex >= 0 ? lastUserIndex : messages.length;
}

function insertTrackerContext(messages: ChatMLMessage[], block: ChatMLMessage): void {
  dedupeLastMessageWrappers(messages);
  messages.splice(trackerContextInsertIndex(messages), 0, block);
}

function normalizeRole(value: unknown): "system" | "user" | "assistant" {
  return value === "system" || value === "assistant" ? value : "user";
}

function messageStoredReasoning(message: JsonRecord): string {
  const extra = parseRecord(message.extra);
  const thinking = readString(extra.thinking ?? extra.reasoning ?? extra.reasoning_content).trim();
  return thinking;
}

function messageProviderMetadata(message: JsonRecord): Record<string, unknown> | undefined {
  const extra = parseRecord(message.extra);
  const metadata = parseRecord(extra.providerMetadata ?? extra.provider_metadata);
  return Object.keys(metadata).length > 0 ? metadata : undefined;
}

function historyMessageContent(message: JsonRecord, includePastReasoning: boolean): string {
  const content = collapseExcessBlankLines(readString(message.content).trim());
  if (!includePastReasoning || readString(message.role) !== "assistant") return content;
  const thinking = messageStoredReasoning(message);
  if (!thinking) return content;
  return `${content}\n\n<provider_reasoning>\n${thinking}\n</provider_reasoning>`;
}

interface HistoryPromptSelection {
  messages: ChatMLMessage[];
  sourceMessages: JsonRecord[];
  hiddenFromAiCount: number;
  skippedByLimitCount: number;
  requestedLimit: number;
}

/**
 * Notes after a Conversation message: "(sent a photo: …)" for a character's photo, so the model knows what it
 * sent, "(Sam sent the message just before this one while this text was being written …)" so the next reply
 * answers it, and "(Sam reacted ❤️)" for a reaction, so the character knows how a text landed.
 */
function conversationReactionNote(
  characters: GenerationCharacterContext[],
  personaName: string | null,
  storedMessages: readonly JsonRecord[],
): (message: JsonRecord) => string {
  const names = new Map(characters.map((character) => [character.id, character.name]));
  const userName = personaName?.trim() || "The user";
  const sentDuring = messagesSentDuringReplies(storedMessages);
  return (message) =>
    [
      readString(message.role) === "assistant" ? sentPhotoHistoryNote(message.extra) : "",
      readString(message.role) === "assistant" ? voiceNoteHistoryNote(message.extra) : "",
      sentDuringReplyHistoryNote(sentDuring.get(readString(message.id)) ?? 0, userName),
      reactionHistoryNote(readMessageReactions(message.extra), (by) =>
        by === USER_REACTOR ? userName : (names.get(by) ?? "Someone"),
      ),
    ]
      .filter(Boolean)
      .join("\n");
}

function historyMessageSelection(
  storedMessages: JsonRecord[],
  limit: number,
  includePastReasoning = false,
  includeAssistantMessages = true,
  /** Extra line appended to a history message (Conversation reactions), or "" for none. */
  historyNote: (message: JsonRecord) => string = () => "",
): HistoryPromptSelection {
  const requestedLimit = Math.max(0, limit);
  if (requestedLimit <= 0) {
    return { messages: [], sourceMessages: [], hiddenFromAiCount: 0, skippedByLimitCount: 0, requestedLimit };
  }
  let conversationStartIndex = 0;
  for (let index = storedMessages.length - 1; index >= 0; index -= 1) {
    if (boolish(parseRecord(storedMessages[index]!.extra).isConversationStart, false)) {
      conversationStartIndex = index;
      break;
    }
  }
  const scopedMessages = conversationStartIndex > 0 ? storedMessages.slice(conversationStartIndex) : storedMessages;
  let hiddenFromAiCount = 0;
  const visibleMessages: Array<{ prompt: ChatMLMessage; source: JsonRecord }> = [];

  for (const message of scopedMessages) {
    if (hiddenFromAi(message)) {
      hiddenFromAiCount += 1;
      continue;
    }
    const role = normalizeRole(message.role);
    if (!includeAssistantMessages && role === "assistant") continue;
    const content = historyMessageContent(message, includePastReasoning);
    const images = Array.isArray(message.images)
      ? message.images.filter((image): image is string => typeof image === "string" && image.trim().length > 0)
      : [];
    const note = historyNote(message);
    // A photo-only text still counts: its note is what the model sees of it.
    if (!content.length && images.length === 0 && !note) continue;
    const providerMetadata = role === "assistant" ? messageProviderMetadata(message) : undefined;
    visibleMessages.push({
      source: message,
      prompt: {
        role,
        content: note ? (content ? `${content}\n${note}` : note) : content,
        contextKind: "history" as const,
        characterId: readString(message.characterId).trim() || undefined,
        name: readString(message.name).trim() || undefined,
        ...(images.length ? { images } : {}),
        ...(providerMetadata ? { providerMetadata } : {}),
      },
    });
  }

  const selected = visibleMessages.slice(-requestedLimit);
  return {
    messages: selected.map((entry) => entry.prompt),
    sourceMessages: selected.map((entry) => entry.source),
    hiddenFromAiCount,
    skippedByLimitCount: Math.max(0, visibleMessages.length - requestedLimit),
    requestedLimit,
  };
}

function leadingGreetingContents(storedMessages: JsonRecord[]): string[] {
  const contents: string[] = [];
  for (const message of storedMessages) {
    const role = normalizeRole(message.role);
    if (role === "user") break;
    if (role !== "assistant" || hiddenFromAi(message)) continue;
    const content = historyMessageContent(message, false).trim();
    if (content) contents.push(content);
  }
  return contents;
}

async function seedPromptVariablesFromGreeting(
  storage: StorageGateway,
  input: PromptAssemblyInput,
  macros: MacroContext,
  deferCharacterMacros: boolean,
): Promise<Record<string, string>> {
  const greetingContents = leadingGreetingContents(input.storedMessages);
  if (greetingContents.length === 0) return {};

  const persistedVariables = chatPromptVariables(input.chat);
  const before = { ...macros.variables };
  for (const content of greetingContents) {
    resolvePromptMacros(content, macros, deferCharacterMacros);
  }

  for (const [name, value] of Object.entries(persistedVariables)) {
    macros.variables[name] = value;
  }

  const discovered: Record<string, string> = {};
  for (const [name, value] of Object.entries(macros.variables)) {
    if (persistedVariables[name] !== undefined) continue;
    if (before[name] === value) continue;
    discovered[name] = value;
  }

  if (!input.persistPromptVariables || Object.keys(discovered).length === 0) return discovered;

  const chatId = readString(input.chat.id).trim();
  if (!chatId) return discovered;

  const promptVariables = {
    ...stringRecord(input.chat.promptVariables),
    ...discovered,
  };
  const variableValues = {
    ...stringRecord(input.chat.variableValues),
    ...discovered,
  };

  await storage.update("chats", chatId, {
    promptVariables,
    variableValues,
  });
  input.chat.promptVariables = promptVariables;
  input.chat.variableValues = variableValues;

  return discovered;
}

function applyReusableGreetingPromptVariables(macros: MacroContext, variables: Record<string, string>): void {
  for (const [name, value] of Object.entries(variables)) {
    macros.variables[name] = value;
  }
}

function shouldMergeSameRolePromptMessage(
  previous: ChatMLMessage | undefined,
  message: ChatMLMessage,
  effectiveRole: "user" | "assistant",
): previous is ChatMLMessage {
  if (!previous || previous.role !== effectiveRole) return false;
  return canMergePromptMessages(previous, { ...message, role: effectiveRole });
}

function mergeIntoPreviousPromptMessage(previous: ChatMLMessage, message: ChatMLMessage): void {
  const mergedSegments = [...promptContextSegments(previous), ...promptContextSegments(message)];
  previous.content += "\n\n" + message.content;
  previous.content = collapseExcessBlankLines(previous.content);
  if ((previous.displayName ?? null) !== (message.displayName ?? null)) {
    delete previous.displayName;
  }
  const contextKind = mergePromptContextKind(previous.contextKind, message.contextKind);
  if (contextKind) {
    previous.contextKind = contextKind;
  } else {
    delete previous.contextKind;
  }
  if ((previous.characterId ?? null) !== (message.characterId ?? null)) {
    delete previous.characterId;
    delete previous.name;
  }
  if (message.images?.length) {
    previous.images = [...(previous.images ?? []), ...message.images];
  }
  if (previous.role === "assistant" && message.providerMetadata) {
    previous.providerMetadata = message.providerMetadata;
  }
  previous.contextSegments = mergedSegments;
}

function strictRoleBoundaryLabel(message: ChatMLMessage): string {
  // Character ids are storage keys, not speaker names; unnamed lines fall through to their context label.
  const speaker = readString(message.name).trim() || readString(message.displayName).trim();
  if (speaker) return `${speaker}:`;
  if (message.contextKind === "prompt") return "[Prompt]";
  if (message.contextKind === "history") return "[History]";
  if (message.contextKind === "injection") return "[Injection]";
  return `[${message.role}]`;
}

function strictRoleSegmentContent(message: ChatMLMessage): string {
  return `${strictRoleBoundaryLabel(message)}\n${message.content}`;
}

function mergeIntoStrictRoleSafeMessage(
  previous: ChatMLMessage,
  message: ChatMLMessage,
  normalizedMessages: WeakSet<ChatMLMessage>,
): void {
  const previousContent = normalizedMessages.has(previous) ? previous.content : strictRoleSegmentContent(previous);
  const previousSegments = normalizedMessages.has(previous)
    ? promptContextSegments(previous)
    : promptContextSegments(previous, previousContent);
  const messageContent = strictRoleSegmentContent(message);
  previous.content = collapseExcessBlankLines(`${previousContent}\n\n${messageContent}`);
  const contextKind = mergePromptContextKind(previous.contextKind, message.contextKind);
  if (contextKind) {
    previous.contextKind = contextKind;
  } else {
    delete previous.contextKind;
  }
  if ((previous.displayName ?? null) !== (message.displayName ?? null)) {
    delete previous.displayName;
  }
  delete previous.characterId;
  delete previous.name;
  delete previous.providerMetadata;
  if (message.images?.length) {
    previous.images = [...(previous.images ?? []), ...message.images];
  }
  previous.contextSegments = [...previousSegments, ...promptContextSegments(message, messageContent)];
  normalizedMessages.add(previous);
}

function promptMessageWithRole(message: ChatMLMessage, role: "user" | "assistant"): ChatMLMessage {
  const next = { ...message, role };
  if (role !== "assistant") {
    delete next.providerMetadata;
  }
  return next;
}

function shouldCompactMergedRoleplayCharacterCards(
  input: PromptAssemblyInput,
  characters: GenerationCharacterContext[],
): boolean {
  const chatMode = readString(input.chat.mode || input.chat.chatMode, "conversation");
  if (chatMode !== "roleplay" || characters.length <= 1 || input.request.impersonate === true) return false;
  const metadata = parseRecord(input.chat.metadata);
  if (metadata.compactMergedRoleplayCards === false) return false;
  return readString(metadata.groupChatMode, "merged") !== "individual";
}

function scopedIndividualGroupTarget(
  input: PromptAssemblyInput,
  characters: GenerationCharacterContext[],
): string | null {
  const targetId = scopedRoleplayGroupTarget(input, characters);
  if (!targetId) return null;
  const metadata = parseRecord(input.chat.metadata);
  if (readString(metadata.groupChatMode, "merged") !== "individual") return null;
  return targetId;
}

function scopedMergedRoleplayGroupTarget(
  input: PromptAssemblyInput,
  characters: GenerationCharacterContext[],
): string | null {
  const targetId = scopedRoleplayGroupTarget(input, characters);
  if (!targetId) return null;
  const metadata = parseRecord(input.chat.metadata);
  if (readString(metadata.groupChatMode, "merged") === "individual") return null;
  return targetId;
}

function scopedConversationGroupTarget(
  input: PromptAssemblyInput,
  characters: GenerationCharacterContext[],
): string | null {
  const chatMode = readString(input.chat.mode || input.chat.chatMode);
  if (chatMode !== "conversation" || characters.length <= 1 || input.request.impersonate === true) return null;
  return requestedCharacterTarget(input, characters);
}

function scopedRoleplayGroupTarget(
  input: PromptAssemblyInput,
  characters: GenerationCharacterContext[],
): string | null {
  const chatMode = readString(input.chat.mode || input.chat.chatMode);
  if (chatMode !== "roleplay" || characters.length <= 1 || input.request.impersonate === true) return null;
  return requestedCharacterTarget(input, characters);
}

function requestedCharacterTarget(input: PromptAssemblyInput, characters: GenerationCharacterContext[]): string | null {
  const requestedCharacterId = readString(input.request.forCharacterId).trim();
  if (!requestedCharacterId) return null;
  return characters.some((character) => character.id === requestedCharacterId) ? requestedCharacterId : null;
}

function promptRegexTargetCharacterId(
  input: PromptAssemblyInput,
  characters: GenerationCharacterContext[],
): string | null {
  if (input.request.impersonate === true) return null;
  const requestedTarget = requestedCharacterTarget(input, characters);
  if (requestedTarget) return requestedTarget;
  return characters.length === 1 ? characters[0]!.id : null;
}

function promptCharactersForGeneration(
  input: PromptAssemblyInput,
  characters: GenerationCharacterContext[],
): GenerationCharacterContext[] {
  const targetId = scopedIndividualGroupTarget(input, characters);
  if (targetId) return characters.filter((character) => character.id === targetId);
  const conversationTargetId = scopedConversationGroupTarget(input, characters);
  if (!conversationTargetId) return characters;
  const target = characters.find((character) => character.id === conversationTargetId);
  if (!target) return characters;
  return [target, ...characters.filter((character) => character.id !== conversationTargetId)];
}

function individualGroupTurnPromptMessage(
  input: PromptAssemblyInput,
  characters: GenerationCharacterContext[],
): ChatMLMessage | null {
  const targetId = scopedIndividualGroupTarget(input, characters);
  if (!targetId) return null;
  if (parseRecord(input.chat.metadata).groupTurnPromptEnabled === false) return null;
  const character = characters.find((candidate) => candidate.id === targetId);
  const name = character?.name.trim() || "the requested character";
  return {
    role: "system",
    content: `Respond only as ${name}`,
    contextKind: "prompt",
    displayName: "Turn",
  };
}

function conversationGroupTurnPromptMessage(
  input: PromptAssemblyInput,
  characters: GenerationCharacterContext[],
): ChatMLMessage | null {
  const targetId = scopedConversationGroupTarget(input, characters);
  if (!targetId) return null;
  const character = characters.find((candidate) => candidate.id === targetId);
  const name = character?.name.trim() || "the requested character";
  const sameSendPeerContext = readString(input.request.sameSendPeerContext).trim();
  const turnPromptEnabled = parseRecord(input.chat.metadata).groupTurnPromptEnabled !== false;
  if (!turnPromptEnabled && !sameSendPeerContext) return null;
  const peerGuidance = sameSendPeerContext
    ? `Same-send peer contributions already generated for this user send:\n${sameSendPeerContext}\nDo not repeat, paraphrase, or overwrite a same-send peer contribution. Add only ${name}'s distinct response.`
    : "";
  const turnGuidance = turnPromptEnabled
    ? `Respond only as ${name}. Use the other attached character cards and recent messages as context, but do not speak as another character in this turn.`
    : "";
  return {
    role: "system",
    content: [turnGuidance, peerGuidance].filter(Boolean).join("\n"),
    contextKind: "prompt",
    displayName: "Turn",
  };
}

function mergedRoleplayGroupTurnPromptMessage(
  input: PromptAssemblyInput,
  characters: GenerationCharacterContext[],
): ChatMLMessage | null {
  const targetId = scopedMergedRoleplayGroupTarget(input, characters);
  if (!targetId) return null;
  if (parseRecord(input.chat.metadata).groupTurnPromptEnabled === false) return null;
  const character = characters.find((candidate) => candidate.id === targetId);
  const name = character?.name.trim() || "the requested character";
  return {
    role: "system",
    content: `The user manually selected ${name} to respond. Write this turn only from ${name}'s perspective and voice. Use the other attached character cards and recent messages as context, but do not let another character answer this turn. Include only minimal scene narration if it is needed to frame ${name}'s response.`,
    contextKind: "prompt",
    displayName: "Turn",
  };
}

function isIndividualGroupHistoryMessage(message: ChatMLMessage): boolean {
  return (
    message.contextKind === "history" ||
    (message.contextKind === undefined && message.role !== "system" && message.characterId != null)
  );
}

function shouldPrefixGroupIndividualHistorySpeakers(
  input: PromptAssemblyInput,
  characters: GenerationCharacterContext[],
): boolean {
  if (input.request.impersonate === true) return false;
  if (characters.length <= 1) return false;
  const chatMode = readString(input.chat.mode || input.chat.chatMode, "conversation");
  if (chatMode !== "roleplay") return false;
  const metadata = parseRecord(input.chat.metadata);
  return metadata.groupSpeakerNamesInHistory === true && readString(metadata.groupChatMode, "merged") === "individual";
}

function normalizedKnownSpeakerNames(
  characters: GenerationCharacterContext[],
  persona: GenerationPersonaContext | null,
): string[] {
  return Array.from(
    new Set([
      ...characters.map((character) => character.name.trim()).filter(Boolean),
      ...(persona?.name.trim() ? [persona.name.trim()] : []),
    ]),
  );
}

function hasKnownSpeakerPrefix(content: string, speakerNames: string[]): boolean {
  const trimmed = content.trimStart().toLowerCase();
  return speakerNames.some((speakerName) => {
    const normalized = speakerName.toLowerCase();
    return trimmed.startsWith(`${normalized}:`) || trimmed.startsWith(`${normalized} :`);
  });
}

function transformPromptMessageContent(message: ChatMLMessage, transform: (content: string) => string): ChatMLMessage {
  const content = transform(message.content);
  if (content === message.content) return message;

  const next: ChatMLMessage = { ...message, content };
  if (!message.contextSegments?.length) return next;

  const contextSegments = message.contextSegments.map((segment) => ({
    ...segment,
    content: transform(segment.content),
  }));
  if (contextSegments.map((segment) => segment.content).join("\n\n") === content) {
    next.contextSegments = contextSegments;
  } else {
    delete next.contextSegments;
  }
  return next;
}

function historySpeakerName(
  message: ChatMLMessage,
  characterNames: Map<string, string>,
  persona: GenerationPersonaContext | null,
): string | null {
  const explicitName = readString(message.name || message.displayName).trim();
  if (explicitName) return explicitName;
  const characterId = readString(message.characterId).trim();
  if (characterId) return characterNames.get(characterId) ?? null;
  if (message.role === "user") return persona?.name.trim() || null;
  return null;
}

function prefixGroupIndividualHistorySpeakers(
  messages: ChatMLMessage[],
  characters: GenerationCharacterContext[],
  persona: GenerationPersonaContext | null,
): ChatMLMessage[] {
  const characterNames = characterNameLookup(characters);
  const knownSpeakerNames = normalizedKnownSpeakerNames(characters, persona);
  if (knownSpeakerNames.length === 0) return messages;

  return messages.map((message) => {
    if (!isIndividualGroupHistoryMessage(message)) return message;
    const speakerName = historySpeakerName(message, characterNames, persona);
    if (!speakerName || hasKnownSpeakerPrefix(message.content, knownSpeakerNames)) return message;
    return transformPromptMessageContent(message, (content) => `${speakerName}: ${content}`);
  });
}

/**
 * A targeted group Conversation turn sends everyone else's lines as user turns, so each one needs its
 * speaker's name or the model reads another character's messages as the user's.
 */
function prefixOtherConversationSpeakers(
  messages: ChatMLMessage[],
  characters: GenerationCharacterContext[],
  persona: GenerationPersonaContext | null,
  targetCharacterId: string,
): ChatMLMessage[] {
  const characterNames = characterNameLookup(characters);
  return messages.map((message) => {
    if (!isIndividualGroupHistoryMessage(message)) return message;
    if (readString(message.characterId).trim() === targetCharacterId) return message;
    const speakerName = historySpeakerName(message, characterNames, persona);
    // Only the speaker's own label counts; a line that opens with someone else's name still needs one.
    if (!speakerName || hasKnownSpeakerPrefix(message.content, [speakerName])) return message;
    return transformPromptMessageContent(message, (content) => `${speakerName}: ${content}`);
  });
}

function scopeIndividualGroupHistoryRoles(messages: ChatMLMessage[], targetCharacterId: string): ChatMLMessage[] {
  return messages.map((message) => {
    if (!isIndividualGroupHistoryMessage(message)) return message;
    let next = { ...message };
    if (next.characterId) {
      next.role = next.characterId === targetCharacterId ? "assistant" : "user";
    } else if (next.role === "assistant") {
      next.role = "user";
    }
    if (next.role !== "assistant" && next.providerMetadata) {
      const withoutAssistantMetadata = { ...next };
      delete withoutAssistantMetadata.providerMetadata;
      next = withoutAssistantMetadata;
    }
    return next;
  });
}

function enforceStrictRoles(messages: ChatMLMessage[]): ChatMLMessage[] {
  if (messages.length === 0) return messages;
  const result: ChatMLMessage[] = [];
  const strictRoleNormalizedMessages = new WeakSet<ChatMLMessage>();
  let index = 0;
  const systemParts: string[] = [];
  const systemSegments: NonNullable<ChatMLMessage["contextSegments"]> = [];
  while (index < messages.length && messages[index]!.role === "system") {
    if (messages[index]!.contextKind === "history") {
      break;
    }
    systemParts.push(messages[index]!.content);
    systemSegments.push(...promptContextSegments(messages[index]!));
    index += 1;
  }
  if (systemParts.length > 0) {
    result.push({
      role: "system",
      content: systemParts.join("\n\n"),
      contextKind: "prompt",
      ...(systemSegments.length > 1 ? { contextSegments: systemSegments } : {}),
      ...(index === 1 && messages[0]?.displayName ? { displayName: messages[0].displayName } : {}),
    });
  }

  let hasNonSystemMessage = false;
  for (; index < messages.length; index += 1) {
    const message = messages[index]!;
    if (message.contextKind === "injection") {
      const previous = result[result.length - 1];
      if (message.role !== "system" && previous?.role === message.role) {
        if (canMergePromptMessages(previous, message)) {
          mergeIntoPreviousPromptMessage(previous, message);
        } else {
          mergeIntoStrictRoleSafeMessage(previous, message, strictRoleNormalizedMessages);
        }
        continue;
      }

      if (message.role === "assistant" && !hasNonSystemMessage) {
        result.push({ role: "user", content: "[Start]", contextKind: "prompt" });
        hasNonSystemMessage = true;
      }
      result.push(message);
      if (message.role !== "system") {
        hasNonSystemMessage = true;
      }
      continue;
    }

    if (message.role === "system") {
      const previous = result[result.length - 1];
      if (previous?.role === "system") {
        mergeIntoPreviousPromptMessage(previous, message);
        continue;
      }
      result.push(message);
      continue;
    }

    const effectiveRole = message.role;
    const previous = result[result.length - 1];
    if (previous?.role === effectiveRole) {
      const sameRoleMessage = promptMessageWithRole(message, effectiveRole);
      if (shouldMergeSameRolePromptMessage(previous, sameRoleMessage, effectiveRole)) {
        mergeIntoPreviousPromptMessage(previous, sameRoleMessage);
      } else {
        mergeIntoStrictRoleSafeMessage(previous, sameRoleMessage, strictRoleNormalizedMessages);
      }
      continue;
    }

    if (effectiveRole === "assistant" && !hasNonSystemMessage) {
      result.push({ role: "user", content: "[Start]", contextKind: "prompt" });
    }
    result.push(promptMessageWithRole(message, effectiveRole));
    hasNonSystemMessage = true;
  }

  return result;
}

export function collapseToSingleUserMessage(messages: ChatMLMessage[]): ChatMLMessage[] {
  const segments = messages.flatMap((message) =>
    promptContextSegments(message).map((segment, index) => ({
      ...segment,
      content:
        index === 0 && message.role !== "user"
          ? `[${message.role.toUpperCase()}]\n${segment.content}`
          : segment.content,
    })),
  );
  const content = segments
    .map((segment) => segment.content)
    .filter((part) => part.trim())
    .join("\n\n");
  const images = segments.flatMap((segment) => segment.images ?? []);
  return content || images.length > 0
    ? [
        {
          role: "user",
          content,
          contextKind: "prompt",
          contextSegments: segments,
          ...(images.length > 0 ? { images } : {}),
        },
      ]
    : [];
}

function previewMessagesForPrompt(messages: ChatMLMessage[]): ChatMLMessage[] {
  return messages.map((message) => ({ ...message }));
}

/**
 * The chat's Author's Note, as SillyTavern places it: at a depth, as a chosen role, and
 * every Nth user message (`authorNotesInterval`: 1 = every message, 0 = never).
 */
export function authorNotesDepthEntry(
  chat: JsonRecord,
  storedMessages: JsonRecord[],
): { content: string; role: "system" | "user" | "assistant"; depth: number } | null {
  const meta = parseRecord(chat.metadata);
  const content = cleanPromptText(readString(meta.authorNotes).trim());
  if (!content) return null;
  const interval = Math.max(0, Math.trunc(readNumber(meta.authorNotesInterval, 1)));
  if (interval === 0) return null;
  const userTurns = storedMessages.filter((message) => readString(message.role) === "user").length;
  if (interval > 1 && userTurns % interval !== 0) return null;
  const depth = Math.max(0, readNumber(meta.authorNotesDepth, 4));
  const rawRole = readString(meta.authorNotesRole);
  const role = rawRole === "user" || rawRole === "assistant" ? rawRole : "system";
  return { content, role, depth };
}

function macroProfileForCharacter(
  character: GenerationCharacterContext,
  groupScenarioOverride: GroupScenarioOverride = NO_GROUP_SCENARIO_OVERRIDE,
): NonNullable<MacroContext["characterProfiles"]>[number] {
  return {
    name: character.name,
    description: character.description,
    personality: character.personality,
    backstory: character.backstory,
    appearance: character.appearance,
    scenario: groupScenarioOverride.enabled ? groupScenarioOverride.text : character.scenario,
    example: character.mesExample,
    systemPrompt: character.systemPrompt,
    postHistoryInstructions: character.postHistoryInstructions,
  };
}

function macroContextForCharacter(
  base: MacroContext,
  character: GenerationCharacterContext,
  groupScenarioOverride: GroupScenarioOverride = NO_GROUP_SCENARIO_OVERRIDE,
): MacroContext {
  const profile = macroProfileForCharacter(character, groupScenarioOverride);
  return {
    ...base,
    char: character.name,
    characters: [character.name],
    characterProfiles: [profile],
    characterFields: {
      description: character.description,
      personality: character.personality,
      backstory: character.backstory,
      appearance: character.appearance,
      scenario: groupScenarioOverride.enabled ? groupScenarioOverride.text : character.scenario,
      example: character.mesExample,
      systemPrompt: character.systemPrompt,
      postHistoryInstructions: character.postHistoryInstructions,
    },
  };
}

function resolvePromptMacros(value: string, macros: MacroContext, deferCharacterMacros: boolean): string {
  return resolveMacros(value, macros, {
    trimResult: false,
    deferCharacterMacros: deferCharacterMacros ? "all" : undefined,
  });
}

function finalizeDeferredCharacterMessages(
  messages: ChatMLMessage[],
  macros: MacroContext,
  target: GenerationCharacterContext | null,
): ChatMLMessage[] {
  if (!target || !messages.some((message) => hasDeferredCharacterMacros(message.content))) return messages;
  const profile = macroProfileForCharacter(target);
  return messages.map((message) =>
    hasDeferredCharacterMacros(message.content)
      ? transformPromptMessageContent(message, (content) => resolveDeferredCharacterMacros(content, profile, macros))
      : message,
  );
}

function reusableContextMacroScopeMatches(
  reusableContext: PromptAssemblyReusableContext | undefined,
  deferCharacterMacros: boolean,
  targetCharacterId: string | null,
): boolean {
  if (!reusableContext) return false;
  return (
    reusableContext.macroSensitiveScope.deferCharacterMacros === deferCharacterMacros &&
    reusableContext.macroSensitiveScope.targetCharacterId === targetCharacterId
  );
}

function userRegenerationSourceFingerprint(message: ChatMLMessage | null): string | null {
  if (!message) return null;
  return JSON.stringify({
    content: readString(message.content),
    images: (message.images ?? []).filter((image) => typeof image === "string"),
  });
}

function characterDepthPromptEntries(
  characters: GenerationCharacterContext[],
  macros: MacroContext,
  groupScenarioOverride: GroupScenarioOverride,
): Array<{
  content: string;
  role: "system" | "user" | "assistant";
  depth: number;
  contextKind: "character";
  contextPriority: number;
  displayName: string;
}> {
  return characters.flatMap((character) => {
    const depthPrompt = character.depthPrompt;
    if (!depthPrompt) return [];
    const content = cleanPromptText(
      resolveMacros(depthPrompt.prompt, macroContextForCharacter(macros, character, groupScenarioOverride)),
    );
    if (!content.trim()) return [];
    return [
      {
        content,
        role: depthPrompt.role,
        depth: depthPrompt.depth,
        contextKind: "character",
        contextPriority: 1_000,
        displayName: `${character.name} Instructions`,
      },
    ];
  });
}

function sectionContent(args: {
  section: PromptSectionRecord;
  marker: MarkerConfig | null;
  characters: GenerationCharacterContext[];
  persona: GenerationPersonaContext | null;
  worldBefore: string;
  worldAfter: string;
  summary: string | null;
  agentData: Record<string, string>;
  wrapFormat: WrapFormat;
  macros: MacroContext | null;
  groupScenarioOverride: GroupScenarioOverride;
  compactCharacterCards: boolean;
  conversationTargetId: string | null;
}) {
  switch (args.marker?.type) {
    case "character":
      return renderCharacters(args.characters, args.wrapFormat, args.marker, args.macros, args.groupScenarioOverride, {
        compactCharacterCards: args.compactCharacterCards,
        conversationTargetId: args.conversationTargetId,
      });
    case "persona":
      return renderPersona(args.persona, args.wrapFormat);
    case "dialogue_examples":
      return renderDialogueExamples(args.characters, {
        compactCharacterCards: args.compactCharacterCards,
        omit: !!args.conversationTargetId,
      });
    case "chat_summary":
      return args.summary ?? "";
    case "world_info_before":
      return args.worldBefore;
    case "world_info_after":
      return args.worldAfter;
    case "lorebook":
      return [args.worldBefore, args.worldAfter].filter(Boolean).join("\n\n");
    case "agent_data":
      return args.marker.agentType
        ? (args.agentData[args.marker.agentType] ?? "")
        : Object.entries(args.agentData)
            .map(([type, text]) => `${type}: ${text}`)
            .join("\n\n");
    case "chat_history":
      return "";
    default:
      return readString(args.section.content);
  }
}

function lorebookIncludedPositionsForPrompt(
  selectedPreset: SelectedPromptPreset | null | undefined,
): ActiveLorebookIncludedPositions {
  const positions: ActiveLorebookIncludedPositions = {
    worldInfoBefore: !selectedPreset,
    worldInfoAfter: !selectedPreset,
    depth: true,
  };
  for (const section of selectedPreset?.sections ?? []) {
    if (!boolish(section.enabled, true)) continue;
    const marker = markerConfig(section);
    if (marker?.type === "world_info_before" || marker?.type === "lorebook") {
      positions.worldInfoBefore = true;
    }
    if (marker?.type === "world_info_after" || marker?.type === "lorebook") {
      positions.worldInfoAfter = true;
    }
  }
  return positions;
}

function agentDataPromptBlock(
  agentData: Record<string, string>,
  wrapFormat: WrapFormat,
  consumed: { all: boolean; types: Set<string> },
): string {
  if (consumed.all) return "";
  const entries = Object.entries(agentData)
    .map(([type, text]) => ({ type, text: cleanPromptText(text) }))
    .filter((entry) => !consumed.types.has(entry.type))
    .filter((entry) => entry.type.trim() && entry.text.trim());
  if (entries.length === 0) return "";
  const content = entries.map((entry) => `${entry.type}:\n${entry.text}`).join("\n\n");
  return wrapContent(content, "Agent Instructions", wrapFormat);
}

function insertBeforeFirstHistory(messages: ChatMLMessage[], message: ChatMLMessage): void {
  const insertAt = messages.findIndex((entry) => entry.contextKind === "history");
  messages.splice(insertAt >= 0 ? insertAt : messages.length, 0, message);
}

function chatHistoryDepthInjectionBounds(
  messages: ChatMLMessage[],
): { minIndex: number; anchorIndex: number } | undefined {
  const minIndex = messages.findIndex((message) => message.contextKind === "history");
  if (minIndex < 0) return undefined;

  let lastHistoryIndex = minIndex;
  for (let index = minIndex + 1; index < messages.length; index += 1) {
    if (messages[index]?.contextKind === "history") lastHistoryIndex = index;
  }

  return { minIndex, anchorIndex: lastHistoryIndex + 1 };
}

function snapshotMacroVariables(macros: MacroContext): () => void {
  const before = { ...macros.variables };
  return () => {
    for (const name of Object.keys(macros.variables)) {
      if (before[name] === undefined) delete macros.variables[name];
    }
    Object.assign(macros.variables, before);
  };
}

export async function assembleGenerationPrompt(
  storage: StorageGateway,
  rawInput: PromptAssemblyInput,
): Promise<PromptAssemblyResult> {
  let input = rawInput;
  let promptRegexScripts: JsonRecord[] | null = null;
  const loadPromptRegexScripts = async () => {
    promptRegexScripts ??= input.regexScripts ?? (await storage.list<JsonRecord>("regex-scripts")).sort(bySortOrder);
    return promptRegexScripts;
  };
  const reusableContext = input.reusableContext;
  const chatMeta = reusableContext?.chatMeta ?? parseRecord(input.chat.metadata);
  const chatMode = reusableContext?.chatMode ?? readString(input.chat.mode || input.chat.chatMode, "conversation");
  const recommendedProfile = recommendedGenerationProfileForRequest(input.connection, input.request, input.chat);
  input = {
    ...input,
    request: applyRecommendedPromptBudgetGuidance(input.request, chatMeta, recommendedProfile.promptBudgetGuidance),
  };
  // A comment thread's history is its own comments; only a fic's chapters are relabelled as chapters.
  const fanficComment = chatMode === "fanfic" ? await loadFanficCommentContext(storage, chatMeta) : null;
  if (reusableContext) {
    input = { ...input, storedMessages: reusableContext.storedMessages };
  } else if (chatMode === "fanfic" && !fanficComment) {
    input = {
      ...input,
      storedMessages: labelFanficChapterHistory(input.storedMessages, readFanficState(chatMeta)?.outline ?? null),
    };
  }

  const [loadedCharacters, persona, selectedPreset] = await Promise.all([
    reusableContext?.characters ?? loadCharacters(storage, input.chat),
    reusableContext?.persona ?? loadPersona(storage, input.chat),
    reusableContext?.selectedPreset ??
      loadSelectedPromptPreset(storage, {
        chat: input.chat,
        connection: input.connection,
        request: input.request,
      }),
  ]);
  const characters =
    chatMode === "roleplay"
      ? loadedCharacters
      : loadedCharacters.map((character) => ({ ...character, behavioralInterpretation: undefined }));
  const presetId = reusableContext?.presetId ?? selectedPreset?.id ?? null;
  const promptParameters =
    reusableContext?.promptParameters ??
    mergeStoredGenerationParameters(
      ...generationParameterSources(input.connection, input.request, input.chat, selectedPreset?.parameters),
    );
  const maxContext = reusableContext?.maxContext ?? effectiveMaxContext(input.connection, promptParameters);
  const wrapFormat =
    reusableContext?.wrapFormat ??
    selectedPreset?.wrapFormat ??
    normalizeWrapFormat(input.chat.wrapFormat) ??
    normalizeWrapFormat(input.connection.wrapFormat) ??
    "xml";
  const activeGroupScenarioOverride = reusableContext?.groupScenarioOverride ?? groupScenarioOverride(chatMeta);
  const individualGroupTarget = scopedIndividualGroupTarget(input, characters);
  const targetedConversationCharacterId = scopedConversationGroupTarget(input, characters);
  const sourceSensitiveGroupTarget = targetedConversationCharacterId ?? scopedRoleplayGroupTarget(input, characters);
  const regexTargetCharacterId = promptRegexTargetCharacterId(input, characters);
  const individualGroupTargetCharacter = individualGroupTarget
    ? (characters.find((character) => character.id === individualGroupTarget) ?? null)
    : null;
  const deferCharacterMacros = !!individualGroupTargetCharacter;
  const canReuseMacroSensitiveContext = reusableContextMacroScopeMatches(
    reusableContext,
    deferCharacterMacros,
    sourceSensitiveGroupTarget,
  );
  let promptCharacters =
    reusableContext && canReuseMacroSensitiveContext
      ? reusableContext.promptCharacters
      : promptCharactersForGeneration(input, characters);
  const conversationFocus = conversationContextFocus({
    mode: chatMode,
    impersonate: input.request.impersonate === true,
    characters: promptCharacters,
    targetCharacterId: targetedConversationCharacterId,
    storedMessages: input.storedMessages,
    userName: persona?.name,
  });
  if (conversationFocus) promptCharacters = conversationFocus.characters;
  const compactMergedRoleplayCards = shouldCompactMergedRoleplayCharacterCards(input, promptCharacters);
  const canonicalMemoryCharacters = sourceSensitiveGroupTarget
    ? characters.filter((character) => character.id === sourceSensitiveGroupTarget)
    : characters;
  const canonicalPersonaId = readString(input.chat.personaId).trim() || persona?.id?.trim() || "";
  const canonicalEpistemicSubjects = epistemicSubjectsForGeneration({
    impersonate: input.request.impersonate === true,
    persona: canonicalPersonaId ? { id: canonicalPersonaId, name: persona?.name } : null,
    characters: canonicalMemoryCharacters,
  });
  let embeddingSource =
    reusableContext && canReuseMacroSensitiveContext ? null : memoizedEmbeddingSource(input.embeddingSource);
  const macros = macroContext({
    chat: input.chat,
    connection: input.connection,
    storedMessages: input.storedMessages,
    characters: promptCharacters,
    persona,
    latestUserInput: input.latestUserInput,
    agentData: input.agentData,
    variables: selectedPreset?.variables,
    request: input.request,
    groupScenarioOverride: activeGroupScenarioOverride,
  });
  if (selectedPreset)
    resolvePromptChoiceVariableMacros(macros, selectedPreset.choiceVariableNames, deferCharacterMacros);
  let userRegenerationSourceMessage: ChatMLMessage | null = input.userRegenerationSourceMessage
    ? {
        ...input.userRegenerationSourceMessage,
        role: "user",
        content: readString(input.userRegenerationSourceMessage.content),
        contextKind: "history",
      }
    : null;
  if (userRegenerationSourceMessage) {
    applyRegexScriptsToPromptMessages([userRegenerationSourceMessage], await loadPromptRegexScripts(), {
      resolveMacros: (value) => resolveMacros(value, macros, { trimResult: false }),
      targetCharacterId: regexTargetCharacterId,
    });
    userRegenerationSourceMessage.content = collapseExcessBlankLines(
      stripPromptComments(userRegenerationSourceMessage.content),
    ).trim();
    if (userRegenerationSourceMessage.content || userRegenerationSourceMessage.images?.length) {
      input = { ...input, latestUserInput: userRegenerationSourceMessage.content };
      macros.lastInput = userRegenerationSourceMessage.content;
    } else {
      userRegenerationSourceMessage = null;
    }
  }
  const regenerationSourceFingerprint = userRegenerationSourceFingerprint(userRegenerationSourceMessage);
  const canReuseSourceSensitiveContext =
    canReuseMacroSensitiveContext &&
    reusableContext?.userRegenerationSourceFingerprint === regenerationSourceFingerprint;
  if (!canReuseSourceSensitiveContext && !embeddingSource) {
    embeddingSource = memoizedEmbeddingSource(input.embeddingSource);
  }
  let behavioralExampleAttributionItems = canReuseSourceSensitiveContext
    ? (reusableContext?.contextAttributionItems.filter((item) => item.kind === "behavioral_example") ?? [])
    : [];
  if (!canReuseSourceSensitiveContext) {
    const authoredPromptCharacters = conversationFocus?.characters ?? promptCharactersForGeneration(input, characters);
    const behavioralExampleSelection =
      conversationFocus || chatMode === "fanfic" || compactMergedRoleplayCards || !!targetedConversationCharacterId
        ? null
        : await selectBehavioralExamples({
            candidates: buildBehavioralExamplePool(authoredPromptCharacters),
            queryText: behavioralExampleQueryText(input),
            visibleHistory: behavioralExampleVisibleHistory(input),
            selectionThresholdTokens: readNumber(
              input.request.behavioralExampleSelectionThresholdTokens,
              DEFAULT_BEHAVIORAL_EXAMPLE_SELECTION_THRESHOLD_TOKENS,
            ),
            tokenBudget: readNumber(
              input.request.behavioralExampleTokenBudget,
              DEFAULT_BEHAVIORAL_EXAMPLE_TOKEN_BUDGET,
            ),
            candidateCap: readNumber(
              input.request.behavioralExampleCandidateCap,
              DEFAULT_BEHAVIORAL_EXAMPLE_CANDIDATE_CAP,
            ),
            embed: embeddingSource ? (texts) => embeddingSource!.embed(texts) : null,
            resolveForHistory: (text) => resolvePromptMacros(text, macros, deferCharacterMacros),
          });
    promptCharacters = behavioralExampleSelection
      ? behavioralExampleRuntimeCharacters(authoredPromptCharacters, behavioralExampleSelection)
      : authoredPromptCharacters;
    if (behavioralExampleSelection) {
      behavioralExampleAttributionItems = behavioralExampleAttribution(behavioralExampleSelection);
      applyBehavioralExampleMacros(macros, promptCharacters, activeGroupScenarioOverride);
      if (behavioralExampleSelection.activated && selectedPreset) {
        for (const variableName of selectedPreset.choiceVariableNames) {
          const originalValue = selectedPreset.variables[variableName];
          if (originalValue !== undefined) macros.variables[variableName] = originalValue;
        }
        resolvePromptChoiceVariableMacros(macros, selectedPreset.choiceVariableNames, deferCharacterMacros);
      }
    }
  }
  const greetingPromptVariables =
    canReuseMacroSensitiveContext && reusableContext
      ? reusableContext.greetingPromptVariables
      : await seedPromptVariablesFromGreeting(storage, input, macros, deferCharacterMacros);
  if (reusableContext) applyReusableGreetingPromptVariables(macros, greetingPromptVariables);
  const baseLorebookIncludedPositions =
    reusableContext?.baseLorebookIncludedPositions ?? lorebookIncludedPositionsForPrompt(selectedPreset);
  // A fic scans only its request and current chapter guide (never all past prose or sticky timers), so
  // passing mentions of non-cast characters in earlier chapters don't flood solo fics or churn prompt caches.
  const fanficLoreScan =
    chatMode === "fanfic" && !fanficComment
      ? fanficLoreScanMessages(readFanficState(chatMeta)?.request, readString(input.request.generationGuide))
      : [];
  const scanLorebooksForPositions = (includedPositions: ActiveLorebookIncludedPositions) =>
    scanActiveLorebooks({
      storage,
      chat: input.chat,
      characters,
      persona,
      storedMessages: userRegenerationSourceMessage
        ? [
            ...input.storedMessages,
            {
              role: "user",
              content: userRegenerationSourceMessage.content,
              ...(userRegenerationSourceMessage.images?.length ? { images: userRegenerationSourceMessage.images } : {}),
            },
          ]
        : chatMode === "fanfic" && !fanficComment
          ? fanficLoreScan
          : input.storedMessages,
      request: input.request,
      latestUserInput: input.latestUserInput,
      embeddingSource,
      includedPositions,
      ...(chatMode === "fanfic" && !fanficComment ? { ignoreTiming: true } : {}),
      contentResolver: {
        resolve: (content) => cleanPromptText(resolvePromptMacros(content, macros, deferCharacterMacros)),
        snapshotVariables: () => snapshotMacroVariables(macros),
      },
    });
  const summaryProjection = reusableContext
    ? {
        text: reusableContext.summary,
        coversPriorHistory: reusableContext.summaryCoversPriorHistory,
        coveredMessageIds: [],
      }
    : summaryProjectionForGeneration(
        input.chat,
        conversationFocus
          ? Math.min(maxContext ?? conversationFocus.summaryMaxContext, conversationFocus.summaryMaxContext)
          : maxContext,
        chatMode === "roleplay" ? false : undefined,
      );
  const summary = summaryProjection.text;
  const defaultHistoryLimit = chatMode === "roleplay" ? 50 : 300;
  const metadataHistoryLimit = readNumber(chatMeta.contextMessageLimit, 0);
  const requestedHistoryLimit = readNumber(input.request.historyLimit, metadataHistoryLimit || defaultHistoryLimit);
  const historyLimit = Math.max(1, Math.min(300, metadataHistoryLimit || requestedHistoryLimit || defaultHistoryLimit));
  const sourceHistorySelection = historyMessageSelection(
    input.storedMessages,
    historyLimit,
    chatMeta.excludePastReasoning === false,
    conversationFocus?.includeAssistantHistory ?? true,
    chatMode === "conversation"
      ? conversationReactionNote(characters, persona?.name ?? null, input.storedMessages)
      : undefined,
  );
  const compactedSourceHistory =
    !reusableContext && shouldCompactHistoryForSummary(input.chat, selectedPreset, summary)
      ? compactHistorySelectionForCoveredSummaries({
          messages: sourceHistorySelection.messages,
          sourceMessages: sourceHistorySelection.sourceMessages,
          coveredMessageIds: summaryProjection.coveredMessageIds,
          tailMessages: Math.max(0, Math.min(50, Math.floor(readNumber(chatMeta.summaryTailMessages, 10)))),
        })
      : null;
  const effectiveSourceHistorySelection: HistoryPromptSelection = compactedSourceHistory
    ? {
        ...sourceHistorySelection,
        messages: compactedSourceHistory.messages,
        sourceMessages: compactedSourceHistory.sourceMessages,
      }
    : sourceHistorySelection;
  const historySelection: HistoryPromptSelection = reusableContext
    ? {
        messages: reusableContext.history,
        sourceMessages: effectiveSourceHistorySelection.sourceMessages,
        hiddenFromAiCount: 0,
        skippedByLimitCount: 0,
        requestedLimit: historyLimit,
      }
    : effectiveSourceHistorySelection;
  const history = historySelection.messages;
  const [initialLoreScan, memoryRecallContext, canonicalMemoryContext, conversationContextBlocks, regexScripts] =
    await Promise.all([
      canReuseSourceSensitiveContext && reusableContext
        ? Promise.resolve(reusableContext.loreScan)
        : scanLorebooksForPositions(baseLorebookIncludedPositions),
      canReuseSourceSensitiveContext && reusableContext
        ? Promise.resolve({
            block: reusableContext.memoryRecallBlock,
            attributionItems: reusableContext.contextAttributionItems.filter(
              (item) => item.kind === "memory_recall" && parseRecord(item.metadata).source !== "canonical_memory",
            ),
          })
        : buildMemoryRecallBlock(
            storage,
            input.chat,
            input.storedMessages,
            input.latestUserInput,
            maxContext || undefined,
            conversationFocus
              ? Math.min(
                  readNumber(input.request.memoryRecallTokenBudget, conversationFocus.memoryRecallTokenBudget) ||
                    conversationFocus.memoryRecallTokenBudget,
                  conversationFocus.memoryRecallTokenBudget,
                )
              : readNumber(input.request.memoryRecallTokenBudget, 0) || undefined,
            embeddingSource,
            characters.flatMap((character) => character.memories ?? []),
            historySelection.sourceMessages,
            persona?.name ?? null,
            input.memorySearchWords,
            input.semanticRecallDeadlineAt,
          ),
      canReuseSourceSensitiveContext && reusableContext
        ? Promise.resolve({
            block: reusableContext.canonicalMemoryBlock,
            attributionItems: reusableContext.contextAttributionItems.filter(
              (item) => item.kind === "memory_recall" && parseRecord(item.metadata).source === "canonical_memory",
            ),
          })
        : buildCanonicalMemoryContext(storage, {
            chat: input.chat,
            storedMessages: input.storedMessages,
            latestUserInput: input.latestUserInput,
            searchWords: input.memorySearchWords,
            characters: canonicalMemoryCharacters.map((character) => ({
              id: character.id,
              name: character.name,
              description: character.description,
              tags: character.tags,
              memoryPersistence: character.memoryPersistence,
            })),
            personaName: persona?.name ?? null,
            connectionId:
              input.semanticConnectionId === undefined
                ? readString(input.chat.embeddingConnectionId).trim() || readString(input.connection.id).trim() || null
                : input.semanticConnectionId,
            maxContext: conversationFocus
              ? Math.min(
                  maxContext ?? conversationFocus.canonicalMemoryMaxContext,
                  conversationFocus.canonicalMemoryMaxContext,
                )
              : maxContext,
            epistemicSubjects: canonicalEpistemicSubjects,
            semanticDeadlineAt: input.semanticRecallDeadlineAt,
          }),
      buildConversationContextBlocks(storage, input, characters, wrapFormat, !!conversationFocus),
      loadPromptRegexScripts(),
    ]);
  let loreScan = initialLoreScan;
  let processedLore =
    canReuseSourceSensitiveContext && reusableContext ? reusableContext.processedLore : loreScan.processedLore;
  const canonicalMemoryBlock = canonicalMemoryContext?.block ?? null;
  const memoryRecallBlock =
    memoryRecallContext?.block && canonicalMemoryBlock
      ? memoryRecallContext.block.replace(
          "recalled fragments from earlier in this chat",
          "recalled fragments from relevant earlier context",
        )
      : (memoryRecallContext?.block ?? null);
  const storyContinuityContext =
    canReuseSourceSensitiveContext && reusableContext
      ? {
          block: reusableContext.storyContinuityBlock,
          attributionItems: reusableContext.contextAttributionItems.filter((item) => item.kind === "story_projection"),
        }
      : await buildStoryContinuityContext(storage, {
          chat: input.chat,
          storedMessages: input.storedMessages,
          retainedRawMessageIds: historySelection.sourceMessages
            .map((message) => readString(message.id).trim())
            .filter(Boolean),
          latestUserInput: input.latestUserInput,
          searchWords: input.memorySearchWords,
          representedText: [
            summary ?? "",
            ...(memoryRecallContext?.attributionItems ?? []).map((item) => readString(item.snippet)),
            ...(canonicalMemoryContext?.attributionItems ?? []).map((item) => readString(item.snippet)),
          ],
          maxContext,
          epistemicSubjects: canonicalEpistemicSubjects,
        });
  const storyContinuityBlock = storyContinuityContext?.block ?? null;
  const campaignContext = buildCampaignContext({
    chatId: readString(input.chat.id).trim(),
    chatMode,
    metadata: chatMeta,
    messages: input.storedMessages,
    latestUserInput: input.userRegenerationSourceMessage?.content ?? input.latestUserInput,
    thrownAwayVersions: await thrownAwayVersions(
      storage,
      chatMeta,
      readString(input.request.regenerateMessageId).trim(),
    ),
  });
  // A campaign plans the story itself; a Director's beats beside it would pull the other way.
  const continuityDirectorContext = campaignContext
    ? null
    : buildContinuityDirectorContext({
        chatId: readString(input.chat.id).trim(),
        chatMode,
        state: chatMeta.roleplayContinuityDirector,
      });
  const historyAttributionKinds = new Set<GenerationContextAttributionItem["kind"]>(["chat_history", "chat_summary"]);
  const historyAndSummaryAttributionItems = reusableContext
    ? reusableContext.contextAttributionItems.filter((item) => historyAttributionKinds.has(item.kind))
    : [
        ...attributionForChatSummary(summary),
        ...attributionForChatHistory({
          included: history,
          hiddenFromAiCount: historySelection.hiddenFromAiCount,
          skippedByLimitCount: historySelection.skippedByLimitCount,
          requestedLimit: historySelection.requestedLimit,
        }),
      ];
  const agentData = input.agentData ?? {};
  let messages: ChatMLMessage[] = [];
  let insertedHistory = false;
  let insertedSummary = false;
  const insertedAgentData = { all: false, types: new Set<string>() };
  let usedFallbackSystemPrompt = false;
  let presetDepthEntries: PromptDepthEntry[] = [];
  let hasPresetPromptContent = false;

  if (selectedPreset) {
    const groupsById = promptGroupLookup(selectedPreset.groups);
    let promptEntries: PromptAssemblyEntry[] = [];
    const flushPromptEntries = () => {
      if (promptEntries.length === 0) return;
      messages.push(...groupedPromptMessages(promptEntries, wrapFormat));
      promptEntries = [];
    };

    for (const section of selectedPreset.sections) {
      if (!boolish(section.enabled, true)) continue;
      const marker = markerConfig(section);
      if (marker?.type === "chat_history") {
        flushPromptEntries();
        messages.push(...history);
        insertedHistory = true;
        continue;
      }
      const rawContent = sectionContent({
        section,
        marker,
        characters: promptCharacters,
        persona,
        worldBefore: processedLore.worldInfoBefore,
        worldAfter: processedLore.worldInfoAfter,
        summary,
        agentData,
        wrapFormat,
        macros,
        groupScenarioOverride: activeGroupScenarioOverride,
        compactCharacterCards: compactMergedRoleplayCards,
        conversationTargetId: targetedConversationCharacterId,
      });
      const resolvedContent =
        marker?.type === "character" ? rawContent : resolvePromptMacros(rawContent, macros, deferCharacterMacros);
      const resolved = adjustRoleplayLengthReminderForContinuation(
        section,
        cleanPromptText(resolvedContent),
        chatMode,
        input,
        history,
      );
      if (!resolved.trim()) continue;
      hasPresetPromptContent = true;
      if (marker?.type === "chat_summary" && summary?.trim()) insertedSummary = true;
      if (marker?.type === "agent_data") {
        const agentType = readString(marker.agentType).trim();
        if (agentType) {
          insertedAgentData.types.add(agentType);
        } else {
          insertedAgentData.all = true;
        }
      }
      const name = readString(section.name) || readString(section.identifier) || marker?.type || "Prompt";
      if (isDepthPromptSection(section)) {
        const contextKind = contextKindForPresetDepthMarker(marker);
        presetDepthEntries.push({
          role: normalizeRole(section.role),
          content: wrapContent(resolved, name, wrapFormat, 0),
          depth: promptSectionInjectionDepth(section),
          order: promptSectionInjectionOrder(section),
          contextKind,
          contextPriority: contextPriorityForKind(contextKind),
          displayName: name,
        });
        continue;
      }
      const group = promptGroupForSection(section, groupsById);
      promptEntries.push({
        role: normalizeRole(section.role),
        content: wrapContent(resolved, name, wrapFormat, group ? 1 : 0),
        contextKind: group ? "prompt" : contextKindForPromptMarker(marker),
        displayName: name,
        promptGroupId: group?.id ?? null,
        promptGroupName: group?.name ?? null,
      });
    }
    flushPromptEntries();
  }
  presetDepthEntries = presetDepthEntries.sort((a, b) => {
    if (a.depth === b.depth) return a.order - b.order;
    return a.depth - b.depth;
  });

  if (messages.length === 0 && !hasPresetPromptContent) {
    if (
      !reusableContext &&
      (!baseLorebookIncludedPositions.worldInfoBefore || !baseLorebookIncludedPositions.worldInfoAfter)
    ) {
      loreScan = await scanLorebooksForPositions({
        ...baseLorebookIncludedPositions,
        worldInfoBefore: true,
        worldInfoAfter: true,
      });
      processedLore = loreScan.processedLore;
    }
    usedFallbackSystemPrompt = true;
    // Only writes that tell the story (new chapters, extras, redos, continues) bring in the linked chats' events. A
    // rewrite with notes or a polish changes what it was asked to, nothing more.
    const fanficLinkedChats =
      chatMode === "fanfic" && !fanficComment && readString(input.request.generationGuideSource) === "fanfic_chapter"
        ? await buildFanficLinkedChatsSection(storage, input.chat, input.storedMessages)
        : "";
    const fanficWorldAfter =
      chatMode === "fanfic" && !fanficComment
        ? [processedLore.worldInfoAfter, ...processedLore.depthEntries.map((entry) => entry.content)]
            .map((part) => part.trim())
            .filter(Boolean)
            .join("\n\n")
        : processedLore.worldInfoAfter;
    const fallback = fallbackSystemPrompt(input, {
      characters: promptCharacters,
      conversationCharacters: characters,
      persona,
      worldBefore: processedLore.worldInfoBefore,
      worldAfter: fanficWorldAfter,
      summary,
      wrapFormat,
      macros,
      groupScenarioOverride: activeGroupScenarioOverride,
      compactCharacterCards: compactMergedRoleplayCards,
      conversationTargetId: targetedConversationCharacterId,
      focusedConversation: !!conversationFocus,
      fanficComment,
      fanficLinkedChats,
    });
    messages.push({
      role: "system",
      content: fallback.content,
      contextKind: "prompt",
      contextSegments: fallback.contextSegments,
    });
  }

  if (
    !usedFallbackSystemPrompt &&
    !insertedSummary &&
    shouldFallbackInsertChatSummary(input.chat, selectedPreset, summary)
  ) {
    appendSummaryToSystemPrompt(messages, summary, wrapFormat);
  }

  const agentDataBlock = agentDataPromptBlock(agentData, wrapFormat, insertedAgentData);
  if (agentDataBlock) {
    insertBeforeFirstHistory(messages, {
      role: "system",
      content: agentDataBlock,
      contextKind: "agent",
      displayName: "Agent Instructions",
    });
  }

  if (!insertedHistory) {
    messages.push(...history);
  }

  const trackerStateBlock = committedTrackerStatePromptMessage(input, wrapFormat);
  if (trackerStateBlock) {
    insertTrackerContext(messages, trackerStateBlock);
  }

  if (chatMode !== "fanfic") {
    // Fanfic owns its whole system prompt; roleplay narrator, scene, and ensemble blocks never apply.
    const narratorStyleBlock = buildRoleplayNarratorStylePromptBlock(input.chat, wrapFormat);
    const sceneBlock = buildRoleplayScenePromptBlock(input.chat, history, wrapFormat);
    const ensembleBlock = buildMergedRoleplayEnsemblePromptBlock(input, promptCharacters, wrapFormat);
    const roleplayBlocks = [narratorStyleBlock, sceneBlock, ensembleBlock].filter((block): block is string => !!block);
    if (roleplayBlocks.length > 0) {
      const firstSystemIndex = messages.findIndex((message) => message.role === "system");
      messages.splice(firstSystemIndex >= 0 ? firstSystemIndex + 1 : 0, 0, {
        role: "system",
        content: roleplayBlocks.join("\n\n"),
        contextKind: "prompt",
      });
    }
  }

  if (memoryRecallBlock) {
    const insertAt = messages.findIndex((message) => message.role === "user" || message.role === "assistant");
    messages.splice(insertAt >= 0 ? insertAt : messages.length, 0, {
      role: "system",
      content: memoryRecallBlock,
      contextKind: "memory_recall",
      displayName: "Recalled Memory",
    });
  }

  if (canonicalMemoryBlock) {
    const insertAt = messages.findIndex((message) => message.role === "user" || message.role === "assistant");
    messages.splice(insertAt >= 0 ? insertAt : messages.length, 0, {
      role: "system",
      content: canonicalMemoryBlock,
      contextKind: "canonical_memory",
      displayName: "Canonical Memory",
    });
  }

  if (storyContinuityBlock) {
    const insertAt = messages.findIndex((message) => message.role === "user" || message.role === "assistant");
    messages.splice(insertAt >= 0 ? insertAt : messages.length, 0, {
      role: "system",
      content: storyContinuityBlock,
      contextKind: "story_projection",
      contextPriority: 450,
      displayName: "Story Continuity",
    });
  }

  const roleplayQualityContext = buildRoleplayQualityContext(input);
  const linkedFic = await buildLinkedFicContext(storage, input.chat);
  insertBeforeLastUser(messages, [
    ...(linkedFic
      ? [
          {
            role: "system" as const,
            content: wrapContent(linkedFic, "linked_fic", wrapFormat),
            contextKind: "prompt" as const,
            displayName: "Linked Fic",
          },
        ]
      : []),
    ...(continuityDirectorContext
      ? [
          {
            role: "system" as const,
            content: continuityDirectorContext.block,
            contextKind: "continuity_director" as const,
            contextPriority: 500,
            displayName: "Continuity Director",
          },
        ]
      : []),
    ...(campaignContext
      ? [
          {
            role: "system" as const,
            content: campaignContext.block,
            contextKind: "campaign" as const,
            contextPriority: 520,
            displayName: "Campaign (hidden notes)",
          },
        ]
      : []),
    ...conversationContextBlocks,
    ...buildConnectedConversationBlocks(input.chat),
    ...buildRoleplayDirectMessageCommandReminder(input.chat),
  ]);

  const authorNotesEntry = authorNotesDepthEntry(input.chat, input.storedMessages);
  const characterDepthEntries =
    chatMode === "fanfic" ? [] : characterDepthPromptEntries(promptCharacters, macros, activeGroupScenarioOverride);
  // Fanfic folds depth-positioned lore entries into system World Info so chapter history stays prefix-cacheable.
  const loreDepthEntries =
    chatMode === "fanfic" && !fanficComment
      ? []
      : processedLore.depthEntries.map((entry) => ({ ...entry, contextKind: "lorebook" as const }));
  messages = injectAtDepth(
    messages,
    authorNotesEntry
      ? [...loreDepthEntries, ...characterDepthEntries, ...presetDepthEntries, authorNotesEntry]
      : [...loreDepthEntries, ...characterDepthEntries, ...presetDepthEntries],
    chatHistoryDepthInjectionBounds(messages),
  );
  applyRegexScriptsToPromptMessages(messages, regexScripts, {
    resolveMacros: (value) => resolvePromptMacros(value, macros, deferCharacterMacros),
    targetCharacterId: regexTargetCharacterId,
  });
  const turnPrompt =
    individualGroupTurnPromptMessage(input, characters) ??
    mergedRoleplayGroupTurnPromptMessage(input, characters) ??
    conversationGroupTurnPromptMessage(input, characters);
  if (turnPrompt) {
    messages.push(turnPrompt);
  }
  messages = messages
    .map((message) =>
      transformPromptMessageContent(message, (content) =>
        collapseExcessBlankLines(stripPromptComments(content)).trim(),
      ),
    )
    .filter((message) => message.content.length > 0 || (message.images?.length ?? 0) > 0);
  if (shouldPrefixGroupIndividualHistorySpeakers(input, characters)) {
    messages = prefixGroupIndividualHistorySpeakers(messages, characters, persona);
  }
  if (individualGroupTarget) {
    messages = scopeIndividualGroupHistoryRoles(messages, individualGroupTarget);
  }
  if (targetedConversationCharacterId) {
    messages = prefixOtherConversationSpeakers(messages, characters, persona, targetedConversationCharacterId);
    messages = scopeIndividualGroupHistoryRoles(messages, targetedConversationCharacterId);
  }
  messages = finalizeDeferredCharacterMessages(messages, macros, individualGroupTargetCharacter);
  if (messages.some((message) => hasDeferredCharacterMacros(message.content))) {
    throw new Error("Deferred character macro placeholder remained before prompt handoff");
  }
  messages = appendReplyNotesToLatestUserTurn(
    input,
    messages,
    roleplayQualityContext,
    wrapFormat,
    buildConversationTurnNotes(input, wrapFormat, {
      userName: persona?.name.trim() || null,
      characterNames: characters.map((character) => character.name),
    }),
  );
  const previewMessages = previewMessagesForPrompt(messages);
  const shouldEnforceStrictRoles = boolish(promptParameters?.strictRoleFormatting, true) && !individualGroupTarget;
  messages = shouldEnforceStrictRoles ? enforceStrictRoles(messages) : mergeAdjacentMessages(messages);
  if (!shouldEnforceStrictRoles && boolish(promptParameters?.squashSystemMessages, false)) {
    messages = squashLeadingSystemMessages(messages);
  }
  if (boolish(promptParameters?.singleUserMessage, false)) {
    messages = collapseToSingleUserMessage(messages);
  }
  const summaryFingerprint = fingerprintChatSummary(summary);
  const contextAttributionItems = [
    ...historyAndSummaryAttributionItems,
    ...(memoryRecallContext?.attributionItems ?? []),
    ...(canonicalMemoryContext?.attributionItems ?? []),
    ...(storyContinuityContext?.attributionItems ?? []),
    ...(continuityDirectorContext?.attributionItems ?? []),
    ...(campaignContext?.attributionItems ?? []),
    ...behavioralExampleAttributionItems,
    ...attributionForLorebookEntries(processedLore.includedEntries.map(lorebookActivatedEntryForEvent)),
    ...(roleplayQualityContext ? [roleplayQualityContext.attribution] : []),
  ];
  const roleplayAgencyContract =
    chatMode === "roleplay" || chatMode === "visual_novel"
      ? readString(
          selectedPreset?.variables.agencyStrictness ??
            chatPromptVariables(input.chat).agencyStrictness ??
            parseRecord(chatMeta.presetChoices).agencyStrictness,
        ).trim() || null
      : null;

  const nextReusableContext: PromptAssemblyReusableContext = {
    chatMeta,
    chatMode,
    storedMessages: input.storedMessages,
    characters,
    persona,
    selectedPreset,
    presetId,
    promptParameters,
    maxContext,
    wrapFormat,
    groupScenarioOverride: activeGroupScenarioOverride,
    promptCharacters,
    baseLorebookIncludedPositions,
    loreScan,
    processedLore,
    summary,
    summaryCoversPriorHistory:
      summaryProjection.coversPriorHistory || Boolean(compactedSourceHistory?.coversPriorHistory),
    memoryRecallBlock,
    canonicalMemoryBlock,
    storyContinuityBlock,
    contextAttributionItems,
    history,
    greetingPromptVariables,
    userRegenerationSourceFingerprint: regenerationSourceFingerprint,
    macroSensitiveScope: {
      deferCharacterMacros,
      targetCharacterId: sourceSensitiveGroupTarget,
    },
  };

  return {
    messages,
    previewMessages,
    promptPresetId: presetId,
    parameters: selectedPreset?.parameters ?? null,
    wrapFormat,
    userRegenerationSourceMessage,
    characters: promptCharacters,
    persona,
    activatedLorebookEntries: processedLore.includedEntries.map(lorebookActivatedEntryForEvent),
    lorebookTimingStates: loreScan.lorebookTimingStates,
    lorebookEntryStateOverrides: loreScan.lorebookEntryStateOverrides,
    budgetSkippedLorebookEntries: loreScan.budgetSkippedLorebookEntries,
    lorebookActivationTrace: loreScan.activationTrace,
    contextAttributionItems,
    chatSummary: summary,
    chatSummaryFingerprint: summaryFingerprint,
    roleplayAgencyContract,
    reusableContext: nextReusableContext,
  };
}
