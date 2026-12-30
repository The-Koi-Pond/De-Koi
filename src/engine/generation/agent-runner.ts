import { matchCustomAgentActivation } from "../agents-runtime/activation";
import { executeAgent, type AgentExecConfig, type AgentToolContext } from "../agents-runtime/executor/agent-executor";
import {
  createAgentPipeline,
  type AgentInjection,
  type AgentResultCallback,
  type ResolvedAgent,
} from "../agents-runtime/pipeline/agent-pipeline";
import type { IntegrationGateway } from "../capabilities/integrations";
import type { LlmGateway, LlmMessage } from "../capabilities/llm";
import type { StorageGateway } from "../capabilities/storage";
import type { VisualAssetGateway, SpriteAssetInfo } from "../capabilities/visual-assets";
import {
  getDefaultAgentPrompt,
  musicDjPromptForSpotify,
  ROLEPLAY_QUALITY_EDITOR_PROMPT,
} from "../contracts/constants/agent-prompts";
import {
  BUILT_IN_AGENTS,
  BUILT_IN_AGENT_RUN_INTERVAL_DEFAULTS,
  chatAgentsEnabled,
  enabledChatAgentIdSet,
  filterAgentIdsForChatMode,
  getDefaultBuiltInAgentSettings,
  isBuiltInAgentAvailableInChatMode,
  type AgentContext,
  type AgentResult,
} from "../contracts/types/agent";
import type { LorebookEntry } from "../contracts/types/lorebook";
import { LOCAL_SIDECAR_CONNECTION_ID, LOCAL_SIDECAR_MODEL } from "../contracts/types/sidecar";
import type { TrackerState } from "../contracts/types/tracker-state";
import type {
  BaseLLMProvider,
  ChatCompleteOptions,
  ChatCompleteResult,
  ChatMessage,
  LLMToolCall,
  LLMToolDefinition,
} from "../generation-core/llm/base-provider";
import { createInlineThinkingStreamParser } from "../generation-core/llm/inline-thinking";
import { resolveLorebookKeeperTarget } from "../generation-core/lorebooks/lorebook-keeper-target";
import type { TrackerStateForScanning } from "../generation-core/lorebooks/keyword-scanner";
import type { KnowledgeRouterCandidateOptions } from "../agents-runtime/knowledge/knowledge-router";
import { activeCharacterIds } from "./active-characters";
import { lorebookAppliesToContext, type LorebookActivationPersonaContext } from "./active-lorebook-scanner";
import { loadAgentMemory } from "./agent-memory-runtime";
import {
  BUILT_IN_AGENT_TYPES,
  buildBuiltInAgentFallback,
  builtInAgentType,
  isBuiltInAgent,
} from "./built-in-agent-fallback";
import {
  avatarReferenceImage,
  characterImageReferenceSubject,
  fullBodySpriteReferenceImage,
} from "./character-image-references";
import { illustratorAvatarReferencesEnabled } from "./illustrator-settings";
import type { GenerationCharacterContext, GenerationPersonaContext } from "./prompt-assembly";
import type { RoleplayQualitySignal } from "./roleplay-quality-signals";
import {
  boolish,
  hiddenFromAi,
  isRecord,
  parseRecord,
  readNumber,
  readString,
  stringArray,
  type JsonRecord,
} from "./runtime-records";
import {
  buildAvailableSpriteCharacter,
  normalizeSpriteDisplayModes,
  type AvailableSpriteCharacter,
  type SpriteDisplayMode,
} from "./sprite-expression-validation";
import type { AgentInjectionOverride } from "./start-generation-input";
import {
  AGENT_ONLY_TOOL_NAMES,
  BUILT_IN_TOOL_MAP,
  LOREBOOK_WRITE_TOOL_NAME,
  builtInToolDefinition,
  customToolDefinition,
  customToolExecutor,
  executeBuiltInTool,
  loadCustomTools,
  normalizeToolCall,
  stringifyToolResult,
  type CustomToolRecord,
  type ToolRuntimeInput,
} from "./tools-runtime";

export interface AgentDeps {
  storage: StorageGateway;
  llm: LlmGateway;
  integrations: IntegrationGateway;
  visuals?: VisualAssetGateway;
}

export type AgentConnectionWarning =
  | {
      severity: "warning" | "info";
      message: string;
      agentNames: string[];
      code: "default_agent_connection_active";
      connectionId: string | null;
      connectionName: string;
      model: string;
      dismissalKey: string;
    }
  | {
      severity: "warning" | "info";
      message: string;
      agentNames: string[];
      code: "local_sidecar_unavailable";
    };

export interface GenerationAgentRuntimeInput {
  chat: JsonRecord;
  connection: JsonRecord;
  storedMessages: JsonRecord[];
  cadenceMessages?: JsonRecord[];
  characters: GenerationCharacterContext[];
  persona: GenerationPersonaContext | null;
  activatedLorebookEntries: Array<{
    id: string;
    lorebookId?: string;
    name: string;
    content: string;
    tag: string;
    matchedKeys?: string[];
    keys?: string[];
    secondaryKeys?: string[];
    order?: number;
    constant?: boolean;
  }>;
  chatSummary: string | null;
  embeddingSource?: {
    embed(
      texts: string[],
      request?: { connectionId?: string | null; model?: string | null },
    ): Promise<number[][] | null>;
  } | null;
  debugMode?: boolean;
  debugSink?: AgentContext["debugSink"];
  hideAutomatedSummarySourceMessages?: boolean;
  agentTypes?: Set<string>;
  bypassCustomAgentActivation?: boolean;
  signal?: AbortSignal;
  forCharacterId?: string | null;
  regenerateMessageId?: string | null;
  agentInjectionOverrides?: AgentInjectionOverride[];
  postReplyRecovery?: {
    preGenInjections: AgentInjection[];
  };
  musicDjManualRetry?: boolean;
  musicDjForceFreshPick?: boolean;
  illustratorManualRequest?: boolean;
  illustratorGuidance?: string;
}

export interface GenerationAgentRuntime {
  preInjections: AgentInjection[];
  preResults: AgentResult[];
  agentData: Record<string, string>;
  agentWarnings: AgentConnectionWarning[];
  availableSprites: AvailableSpriteCharacter[];
  hasPostReplyAgents: boolean;
  runParallel: () => Promise<AgentResult[]>;
  runPost: (mainResponse: string) => Promise<AgentResult[]>;
}

export interface FocusedRoleplayQualityAuditInput {
  mainResponse: string;
  agencyContract?: string | null;
  signals: RoleplayQualitySignal[];
}

const RECOVERY_SKIPPED_AGENT_TYPES = new Set([
  "music-dj",
  "echo-chamber",
  "cyoa",
  "knowledge-retrieval",
  "knowledge-router",
]);

const MANUAL_TRACKER_SUPPRESSED_TYPES = new Set([
  "world-state",
  "quest",
  "character-tracker",
  "persona-stats",
  "custom-tracker",
  "expression",
  "background",
  "combat",
]);

const ASSISTANT_CADENCE_AGENT_TYPES = new Set(["illustrator", "card-evolution-auditor"]);
const USER_CADENCE_BUILT_IN_AGENT_TYPES = new Set(["chat-summary"]);

const BUILT_IN_META_BY_ID = new Map(BUILT_IN_AGENTS.map((agent) => [agent.id, agent]));

function syntheticSidecarConnection(): JsonRecord {
  return {
    id: LOCAL_SIDECAR_CONNECTION_ID,
    name: "Local Model",
    provider: "sidecar",
    model: LOCAL_SIDECAR_MODEL,
    enabled: true,
  };
}

function normalizeMaxParallelJobs(connection: JsonRecord): number {
  const raw = readNumber(connection.maxParallelJobs ?? connection.agentMaxParallelJobs, 1);
  if (!Number.isFinite(raw) || raw < 1) return 1;
  return Math.max(1, Math.min(16, Math.trunc(raw)));
}

function toLlmMessages(messages: ChatMessage[]): LlmMessage[] {
  return messages.map((message) => {
    const role =
      message.role === "system" || message.role === "user" || message.role === "assistant" || message.role === "tool"
        ? message.role
        : "user";
    return {
      role,
      content: message.content,
      ...(message.name ? { name: message.name } : {}),
      ...(message.tool_call_id ? { tool_call_id: message.tool_call_id } : {}),
      ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}),
      ...(message.contextKind ? { contextKind: message.contextKind } : {}),
    };
  });
}

function createLlmProvider(llm: LlmGateway, connection: JsonRecord): BaseLLMProvider {
  const connectionId = readString(connection.id).trim();
  const providerName = readString(connection.provider).trim() || null;
  const maxTokensOverride = readNumber(connection.maxTokensOverride, 0);
  const maxTokensOverrideValue = maxTokensOverride > 0 ? Math.trunc(maxTokensOverride) : null;

  return {
    maxTokensOverrideValue,
    async chatComplete(messages: ChatMessage[], options: ChatCompleteOptions): Promise<ChatCompleteResult> {
      const parameters: Record<string, unknown> = {};
      if (typeof options.temperature === "number" && Number.isFinite(options.temperature)) {
        parameters.temperature = options.temperature;
      }
      if (typeof options.maxTokens === "number" && Number.isFinite(options.maxTokens)) {
        parameters.maxTokens =
          maxTokensOverrideValue !== null
            ? Math.min(Math.trunc(options.maxTokens), maxTokensOverrideValue)
            : Math.trunc(options.maxTokens);
      }
      if (typeof options.reasoningEffort === "string" && options.reasoningEffort.trim()) {
        parameters.reasoningEffort = options.reasoningEffort.trim();
      }

      const rawTools = Array.isArray(options.tools) ? (options.tools as LLMToolDefinition[]) : undefined;
      const request = {
        connectionId: connectionId || null,
        provider: providerName,
        model: options.model || readString(connection.model).trim() || null,
        messages: toLlmMessages(messages),
        ...(Object.keys(parameters).length > 0 ? { parameters } : {}),
        ...(rawTools && rawTools.length > 0 ? { tools: rawTools } : {}),
      };

      const thinkingParser = createInlineThinkingStreamParser();
      let content = "";
      const toolCalls: LLMToolCall[] = [];
      let usage: ChatCompleteResult["usage"];
      let finishReason: string | null = null;
      let providerMetadata: Record<string, unknown> | undefined;

      for await (const chunk of llm.stream(request, options.signal)) {
        if (chunk.type === "error") {
          const message =
            typeof chunk.text === "string" && chunk.text.trim()
              ? chunk.text.trim()
              : isRecord(chunk.data) && typeof chunk.data.message === "string"
                ? chunk.data.message
                : "LLM stream failed";
          throw new Error(message);
        }
        if (chunk.type === "text_reset") {
          content = "";
          continue;
        }
        if (chunk.type === "token" && typeof chunk.text === "string") {
          for (const piece of thinkingParser.push(chunk.text)) {
            if (piece.type === "content" && piece.text) {
              content += piece.text;
              options.onToken?.(piece.text);
            }
          }
          continue;
        }
        if (chunk.type === "tool_call" && chunk.data !== undefined) {
          const normalized = normalizeToolCall(chunk.data);
          if (normalized) toolCalls.push(normalized);
          continue;
        }
        if (chunk.type === "usage" && isRecord(chunk.data)) {
          const promptTokens = readNumber(chunk.data.promptTokens ?? chunk.data.input_tokens, 0);
          const completionTokens = readNumber(chunk.data.completionTokens ?? chunk.data.output_tokens, 0);
          const totalTokens = readNumber(
            chunk.data.totalTokens ?? chunk.data.total_tokens,
            promptTokens + completionTokens,
          );
          usage = { promptTokens, completionTokens, totalTokens };
          continue;
        }
        if (chunk.type === "provider_metadata" && isRecord(chunk.data)) {
          providerMetadata = chunk.data;
          continue;
        }
        if (chunk.type === "done") {
          if (typeof chunk.finishReason === "string") finishReason = chunk.finishReason;
          if (isRecord(chunk.providerMetadata)) providerMetadata = chunk.providerMetadata;
        }
      }

      for (const piece of thinkingParser.flush()) {
        if (piece.type === "content" && piece.text) {
          content += piece.text;
          options.onToken?.(piece.text);
        }
      }

      return {
        content,
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
        ...(usage ? { usage } : {}),
        finishReason,
        ...(providerMetadata ? { providerMetadata } : {}),
      };
    },
  };
}

interface ConnectionLookup {
  byId: Map<string, JsonRecord>;
  defaultAgentConnection: JsonRecord | null;
  writerConnection: JsonRecord;
}

function buildConnectionLookup(storedConnections: JsonRecord[], writerConnection: JsonRecord): ConnectionLookup {
  const byId = new Map<string, JsonRecord>();
  for (const conn of storedConnections) {
    const id = readString(conn.id).trim();
    if (id) byId.set(id, conn);
  }
  const writerId = readString(writerConnection.id).trim();
  if (writerId && !byId.has(writerId)) {
    byId.set(writerId, writerConnection);
  }
  if (!byId.has(LOCAL_SIDECAR_CONNECTION_ID)) {
    byId.set(LOCAL_SIDECAR_CONNECTION_ID, syntheticSidecarConnection());
  }

  const defaultAgentConnection =
    storedConnections.find(
      (conn) =>
        boolish(conn.defaultForAgents, false) &&
        boolish(conn.enabled, true) &&
        readString(conn.provider).trim() !== "image_generation",
    ) ?? null;

  return { byId, defaultAgentConnection, writerConnection };
}

type ResolvedConnectionOutcome =
  | {
      ok: true;
      connection: JsonRecord;
      connectionId: string;
      model: string;
      usedDefaultAgentConnection: boolean;
    }
  | {
      ok: false;
      danglingConnectionId: string;
    };

function resolveAgentConnection(
  agent: { id: string; type: string; connectionId: string | null; model: string },
  chatMeta: JsonRecord,
  lookup: ConnectionLookup,
): ResolvedConnectionOutcome {
  const overrides = parseRecord(chatMeta.agentConnectionOverrides);
  const hasIdOverride = Object.prototype.hasOwnProperty.call(overrides, agent.id);
  const hasTypeOverride = Object.prototype.hasOwnProperty.call(overrides, agent.type);
  const hasOverride = hasIdOverride || hasTypeOverride;
  const overrideValue = hasIdOverride ? overrides[agent.id] : overrides[agent.type];

  let chosenConnection: JsonRecord | null = null;
  let usedDefaultAgentConnection = false;

  if (hasOverride) {
    if (overrideValue === null || overrideValue === "") {
      if (lookup.defaultAgentConnection) {
        chosenConnection = lookup.defaultAgentConnection;
        usedDefaultAgentConnection = true;
      } else {
        chosenConnection = lookup.writerConnection;
      }
    } else {
      const overrideId = readString(overrideValue).trim();
      const found = lookup.byId.get(overrideId) ?? null;
      if (!found) return { ok: false, danglingConnectionId: overrideId };
      chosenConnection = found;
    }
  } else if (agent.connectionId) {
    const found = lookup.byId.get(agent.connectionId) ?? null;
    if (!found) return { ok: false, danglingConnectionId: agent.connectionId };
    chosenConnection = found;
  } else if (lookup.defaultAgentConnection) {
    chosenConnection = lookup.defaultAgentConnection;
    usedDefaultAgentConnection = true;
  } else {
    chosenConnection = lookup.writerConnection;
  }

  const connectionId = readString(chosenConnection.id).trim();
  const model =
    agent.model ||
    readString(chosenConnection.model).trim() ||
    (connectionId === LOCAL_SIDECAR_CONNECTION_ID ? LOCAL_SIDECAR_MODEL : "");

  return {
    ok: true,
    connection: chosenConnection,
    connectionId,
    model,
    usedDefaultAgentConnection,
  };
}

function hydrateAgentRecord(raw: JsonRecord): {
  id: string;
  type: string;
  name: string;
  phase: string;
  enabled: boolean;
  connectionId: string | null;
  model: string;
  promptTemplate: string;
  settings: Record<string, unknown>;
} {
  const type = builtInAgentType(raw) || readString(raw.id).trim();
  const meta = BUILT_IN_META_BY_ID.get(type);
  const rawSettings = parseRecord(raw.settings);
  const settings: Record<string, unknown> = meta
    ? { ...getDefaultBuiltInAgentSettings(type), ...rawSettings }
    : { ...rawSettings };
  const connId = readString(raw.connectionId).trim();

  return {
    id: readString(raw.id).trim() || `builtin:${type}`,
    type,
    name: readString(raw.name).trim() || meta?.name || type,
    phase: readString(raw.phase).trim() || meta?.phase || "post_processing",
    enabled: boolish(raw.enabled, true),
    connectionId: connId || null,
    model: readString(raw.model ?? settings.model).trim(),
    promptTemplate: readString(raw.promptTemplate),
    settings,
  };
}

function positiveInt(value: unknown): number | null {
  const parsed = readNumber(value, NaN);
  if (!Number.isFinite(parsed) || parsed < 1) return null;
  return Math.trunc(parsed);
}

interface AutomaticRunIntervalConfig {
  messageRole: "assistant" | "user";
  includePendingMessage: boolean;
  runInterval: number;
}

function automaticRunIntervalConfig(
  agent: { id: string; type: string; settings: Record<string, unknown> },
  chatMeta: JsonRecord,
): AutomaticRunIntervalConfig | null {
  let messageRole: "assistant" | "user";
  let includePendingMessage: boolean;
  let maxInterval: number;
  let defaultInterval: number;

  if (ASSISTANT_CADENCE_AGENT_TYPES.has(agent.type)) {
    messageRole = "assistant";
    includePendingMessage = true;
    maxInterval = 100;
    defaultInterval = BUILT_IN_AGENT_RUN_INTERVAL_DEFAULTS[agent.type] ?? 5;
  } else if (USER_CADENCE_BUILT_IN_AGENT_TYPES.has(agent.type)) {
    messageRole = "user";
    includePendingMessage = false;
    maxInterval = 200;
    defaultInterval = BUILT_IN_AGENT_RUN_INTERVAL_DEFAULTS[agent.type] ?? 5;
  } else if (!BUILT_IN_AGENT_TYPES.has(agent.type)) {
    messageRole = "user";
    includePendingMessage = false;
    maxInterval = 200;
    defaultInterval = 1;
  } else {
    return null;
  }

  const overrides = parseRecord(chatMeta.agentRunIntervalOverrides);
  const rawInterval =
    positiveInt(overrides[agent.id]) ??
    positiveInt(overrides[agent.type]) ??
    positiveInt(agent.settings.runInterval) ??
    defaultInterval;
  const runInterval = Math.max(1, Math.min(maxInterval, rawInterval));

  return { messageRole, includePendingMessage, runInterval };
}

function isIllustratorAnchorRun(run: JsonRecord): boolean {
  const resultType = readString(run.resultType).trim();
  if (resultType && resultType !== "image_prompt") return false;
  const data = parseRecord(run.resultData ?? run.data);
  if (data.parseError) return false;
  if (!boolish(data.shouldGenerate ?? data.should_generate, false)) return false;
  return readString(data.prompt ?? data.imagePrompt ?? data.image_prompt).trim().length > 0;
}

function passesRunInterval(
  agent: { id: string; type: string; settings: Record<string, unknown> },
  chatMeta: JsonRecord,
  cadenceMessages: JsonRecord[],
  successfulRuns: JsonRecord[],
  regenerateMessageId: string,
): boolean {
  const config = automaticRunIntervalConfig(agent, chatMeta);
  if (!config || config.runInterval <= 1) return true;

  const cadenceIndexById = new Map<string, number>();
  cadenceMessages.forEach((message, index) => {
    const id = readString(message.id).trim();
    if (id) cadenceIndexById.set(id, index);
  });

  const matchingRuns = successfulRuns.filter((run) => {
    const matchesAgent = readString(run.agentId).trim() === agent.id || readString(run.agentType).trim() === agent.type;
    if (!matchesAgent) return false;
    if (agent.type === "illustrator" && !isIllustratorAnchorRun(run)) return false;
    return true;
  });

  // Pick the most recent matching run whose messageId appears in cadenceMessages,
  // independent of whether agent-runs were returned newest-first or oldest-first.
  let anchorMessageId = "";
  let anchorIndex = -1;
  let anchorCreatedAt = "";
  for (const candidate of matchingRuns) {
    const msgId = readString(candidate.messageId).trim();
    if (!msgId) continue;
    const msgIndex = cadenceIndexById.get(msgId);
    if (msgIndex === undefined) continue;
    const createdAt = readString(candidate.createdAt);
    if (msgIndex > anchorIndex || (msgIndex === anchorIndex && createdAt >= anchorCreatedAt)) {
      anchorMessageId = msgId;
      anchorIndex = msgIndex;
      anchorCreatedAt = createdAt;
    }
  }
  if (anchorIndex < 0 || !anchorMessageId) return true;
  if (regenerateMessageId && regenerateMessageId === anchorMessageId) return true;

  const count = cadenceMessages
    .slice(anchorIndex + 1)
    .filter((message) => readString(message.role) === config.messageRole).length;
  return count + (config.includePendingMessage ? 1 : 0) >= config.runInterval;
}

function mapSpriteExpressions(
  sprites: readonly SpriteAssetInfo[],
  displayModes: readonly SpriteDisplayMode[],
): string[] {
  const includeExpressions = displayModes.includes("expressions");
  const includeFullBody = displayModes.includes("full-body");
  const mapped: string[] = [];

  for (const sprite of sprites) {
    const raw = readString(sprite.expression).trim();
    if (!raw) continue;
    if (raw.toLowerCase().startsWith("full_")) {
      if (includeFullBody) {
        const stripped = raw.slice("full_".length).trim();
        if (stripped) mapped.push(stripped);
      }
    } else if (includeExpressions) {
      mapped.push(raw);
    }
  }
  return mapped;
}

async function loadAvailableSprites(
  visuals: VisualAssetGateway | undefined,
  chat: JsonRecord,
  chatMeta: JsonRecord,
  characters: GenerationCharacterContext[],
  persona: GenerationPersonaContext | null,
): Promise<AvailableSpriteCharacter[]> {
  if (!visuals) return [];
  const displayModes = normalizeSpriteDisplayModes(chatMeta.spriteDisplayModes);
  const rawFilter = stringArray(chatMeta.spriteCharacterIds);
  const filterSet = new Set(rawFilter.map((entry) => entry.trim()));
  const hasFilter = filterSet.size > 0;

  const isOwnerAllowed = (ownerType: "character" | "persona", id: string): boolean => {
    if (!hasFilter) return true;
    return filterSet.has(id) || filterSet.has(`${ownerType}:${id}`);
  };

  const results: AvailableSpriteCharacter[] = [];
  for (const character of characters) {
    if (!character.id || !isOwnerAllowed("character", character.id)) continue;
    const rawSprites: SpriteAssetInfo[] = await visuals.listSprites(character.id, "character").catch(() => []);
    const built = buildAvailableSpriteCharacter(
      character.id,
      character.name,
      mapSpriteExpressions(rawSprites, displayModes),
    );
    if (built) results.push(built);
  }

  const personaId = readString(chat.personaId).trim() || readString(persona?.id).trim();
  const includePersona =
    Boolean(personaId && persona) &&
    (boolish(chatMeta.expressionAvatarsEnabled, false) || !hasFilter || isOwnerAllowed("persona", personaId));
  if (includePersona && persona) {
    const rawSprites: SpriteAssetInfo[] = await visuals.listSprites(personaId, "persona").catch(() => []);
    const built = buildAvailableSpriteCharacter(
      personaId,
      persona.name,
      mapSpriteExpressions(rawSprites, displayModes),
    );
    if (built) results.push(built);
  }

  return results;
}

async function loadIllustratorReferences(
  visuals: VisualAssetGateway | undefined,
  characters: GenerationCharacterContext[],
  persona: GenerationPersonaContext | null,
  chat: JsonRecord,
): Promise<Array<{ name: string; ownerType: string; image: string }>> {
  const refs: Array<{ name: string; ownerType: string; image: string }> = [];

  for (const character of characters) {
    const subject = characterImageReferenceSubject(
      {
        id: character.id,
        name: character.name,
        avatarUrl: character.avatarUrl,
        avatarFilePath: character.avatarFilePath,
        avatarFilename: character.avatarFilename,
      },
      "character",
      character.id,
    );
    const image =
      (await fullBodySpriteReferenceImage(visuals, subject)) || (await avatarReferenceImage(visuals, subject));
    if (image) {
      refs.push({ name: character.name, ownerType: "character", image });
    }
  }

  const personaId = readString(chat.personaId).trim() || readString(persona?.id).trim();
  if (persona && personaId) {
    const subject = characterImageReferenceSubject(
      {
        id: personaId,
        name: persona.name,
        avatarUrl: persona.avatarUrl,
        avatarFilePath: persona.avatarFilePath,
        avatarFilename: persona.avatarFilename,
      },
      "persona",
      personaId,
    );
    const image =
      (await fullBodySpriteReferenceImage(visuals, subject)) || (await avatarReferenceImage(visuals, subject));
    if (image) {
      refs.push({ name: persona.name, ownerType: "persona", image });
    }
  }

  return refs;
}

function agentWritableLorebookIds(settings: Record<string, unknown>, keeperTargetId: string | null): string[] {
  const ids = new Set<string>();
  const single = readString(settings.writableLorebookId ?? settings.targetLorebookId).trim();
  if (single) ids.add(single);
  for (const id of stringArray(settings.writableLorebookIds)) ids.add(id);
  if (keeperTargetId) ids.add(keeperTargetId);
  return [...ids];
}

function buildAgentToolContext(args: {
  deps: AgentDeps;
  input: GenerationAgentRuntimeInput;
  agent: { id: string; type: string; name: string; settings: Record<string, unknown> };
  chatMeta: JsonRecord;
  customTools: Map<string, CustomToolRecord>;
  keeperTargetId: string | null;
}): AgentToolContext | undefined {
  const explicitTools = Array.isArray(args.agent.settings.enabledTools)
    ? stringArray(args.agent.settings.enabledTools)
    : [];
  if (explicitTools.length === 0) return undefined;

  const enableTools = boolish(args.chatMeta.enableTools, false);
  const rawActiveToolIds = Array.isArray(args.chatMeta.activeToolIds)
    ? new Set(stringArray(args.chatMeta.activeToolIds))
    : null;
  const toolSelectionMode = readString(args.chatMeta.toolSelectionMode).trim();
  const useSubset = rawActiveToolIds !== null && toolSelectionMode !== "all";

  const writableIds = agentWritableLorebookIds(args.agent.settings, args.keeperTargetId);
  const lorebookWriteAllowed = boolish(args.agent.settings.lorebookWriteEnabled, false) && writableIds.length > 0;

  const customByName = args.customTools;
  const customById = new Map(Array.from(args.customTools.values(), (tool) => [tool.id, tool]));

  const tools: LLMToolDefinition[] = [];
  const allowedBuiltIns = new Set<string>();
  const allowedCustom = new Map<string, CustomToolRecord>();

  for (const rawName of explicitTools) {
    const name = rawName.trim();
    if (!name) continue;

    if (AGENT_ONLY_TOOL_NAMES.has(name)) {
      if (name === LOREBOOK_WRITE_TOOL_NAME && !lorebookWriteAllowed) continue;
      if (!enableTools && args.chatMeta.enableTools === false) continue;
      const def = builtInToolDefinition(name);
      if (def && !allowedBuiltIns.has(def.name)) {
        allowedBuiltIns.add(def.name);
        tools.push(def);
      }
      continue;
    }

    if (!enableTools) continue;
    if (useSubset && !rawActiveToolIds.has(name)) continue;

    if (BUILT_IN_TOOL_MAP.has(name)) {
      const def = builtInToolDefinition(name);
      if (def && !allowedBuiltIns.has(def.name)) {
        allowedBuiltIns.add(def.name);
        tools.push(def);
      }
      continue;
    }

    const custom = customByName.get(name) ?? customById.get(name);
    if (custom && !allowedBuiltIns.has(custom.name) && !allowedCustom.has(custom.name)) {
      allowedCustom.set(custom.name, custom);
      tools.push(customToolDefinition(custom));
    }
  }

  if (tools.length === 0) return undefined;

  const toolInput: ToolRuntimeInput = {
    chat: args.input.chat,
    activatedLorebookEntries: args.input.activatedLorebookEntries,
    characters: args.input.characters,
    persona: args.input.persona,
    chatSummary: args.input.chatSummary,
    hideAutomatedSummarySourceMessages: args.input.hideAutomatedSummarySourceMessages,
  };

  return {
    tools,
    async executeToolCall(call: LLMToolCall): Promise<string> {
      if (allowedBuiltIns.has(call.name)) {
        const result = await executeBuiltInTool(
          { storage: args.deps.storage, integrations: args.deps.integrations },
          toolInput,
          args.agent as unknown as JsonRecord,
          call,
        );
        return stringifyToolResult(result);
      }
      const custom = allowedCustom.get(call.name);
      if (custom) {
        const result = await customToolExecutor(args.deps.integrations, call, custom);
        return stringifyToolResult(result);
      }
      return stringifyToolResult({ error: `Tool "${call.name}" is not enabled for this agent.` });
    },
  };
}

function buildRecentContextMessages(storedMessages: JsonRecord[]): AgentContext["recentMessages"] {
  return storedMessages
    .filter((message) => !hiddenFromAi(message))
    .map((message) => ({
      role: readString(message.role, "user"),
      content: readString(message.content),
      ...(readString(message.characterId).trim() ? { characterId: readString(message.characterId).trim() } : {}),
      gameState: isRecord(message.gameState) ? (message.gameState as unknown as TrackerState) : null,
    }));
}

function toAgentCharacters(characters: GenerationCharacterContext[]): AgentContext["characters"] {
  return characters.map((character) => ({
    id: character.id,
    name: character.name,
    description: character.description,
    avatarUrl: character.avatarUrl,
    avatarFilePath: character.avatarFilePath,
    avatarFilename: character.avatarFilename,
    personality: character.personality,
    scenario: character.scenario,
    creatorNotes: character.creatorNotes,
    systemPrompt: character.systemPrompt,
    backstory: character.backstory,
    appearance: character.appearance,
    mesExample: character.mesExample,
    firstMes: character.firstMes,
    postHistoryInstructions: character.postHistoryInstructions,
  }));
}

function toAgentPersona(persona: GenerationPersonaContext | null): AgentContext["persona"] {
  if (!persona) return null;
  return {
    name: persona.name,
    description: persona.description,
    avatarUrl: persona.avatarUrl,
    avatarFilePath: persona.avatarFilePath,
    avatarFilename: persona.avatarFilename,
    personality: persona.personality,
    backstory: persona.backstory,
    appearance: persona.appearance,
    scenario: persona.scenario,
    personaStats: persona.personaStats,
    rpgStats: persona.rpgStats,
  };
}

function buildAgentDataMap(injections: readonly AgentInjection[]): Record<string, string> {
  const data: Record<string, string> = {};
  for (const injection of injections) {
    const text = injection.text.trim();
    if (!text) continue;
    data[injection.agentType] = data[injection.agentType] ? `${data[injection.agentType]}\n\n${text}` : text;
  }
  return data;
}

export async function runFocusedRoleplayQualityAudit(
  deps: AgentDeps,
  input: GenerationAgentRuntimeInput,
  audit: FocusedRoleplayQualityAuditInput,
): Promise<AgentResult> {
  const hasAgencySignal = audit.signals.some((signal) => signal.kind === "agency_candidate");
  const trimmedAgencyContract = readString(audit.agencyContract).trim();

  if (hasAgencySignal && !trimmedAgencyContract) {
    return {
      agentId: "editor",
      agentType: "editor",
      type: "text_rewrite",
      data: {
        code: "missing_agency_contract",
        agentId: "editor",
        agentType: "editor",
        failure: "Authoritative agency contract is missing for focused Roleplay quality audit.",
      },
      tokensUsed: 0,
      durationMs: 0,
      success: false,
      error: "Authoritative agency contract is missing for focused Roleplay quality audit.",
    };
  }

  const [storedAgents, storedConnections] = await Promise.all([
    deps.storage.list<JsonRecord>("agents"),
    deps.storage.list<JsonRecord>("connections"),
  ]);

  const storedEditor =
    storedAgents.find((row) => builtInAgentType(row) === "editor" || readString(row.id).trim() === "editor") ??
    buildBuiltInAgentFallback("editor", { allowDisabled: true });

  const hydrated = hydrateAgentRecord(
    storedEditor ?? { id: "editor", type: "editor", name: "Consistency Editor", phase: "post_processing" },
  );
  const chatMeta = parseRecord(input.chat.metadata);
  const lookup = buildConnectionLookup(storedConnections, input.connection);
  const resolved = resolveAgentConnection(hydrated, chatMeta, lookup);

  if (!resolved.ok || !resolved.model) {
    return {
      agentId: "editor",
      agentType: "editor",
      type: "text_rewrite",
      data: {
        code: "missing_editor_model",
        agentId: "editor",
        agentType: "editor",
        failure: "No runnable model is available for the focused Roleplay quality audit.",
      },
      tokensUsed: 0,
      durationMs: 0,
      success: false,
      error: "No runnable model is available for the focused Roleplay quality audit.",
    };
  }

  const policyPayload = {
    agencyContract: hasAgencySignal ? trimmedAgencyContract : null,
    signals: audit.signals.map((signal) => ({
      kind: signal.kind,
      severity: signal.severity,
      evidence: signal.evidence,
      guidance: signal.guidance,
    })),
  };
  const escapedPolicy = JSON.stringify(policyPayload).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
  const promptTemplate = `${ROLEPLAY_QUALITY_EDITOR_PROMPT}\n\nFocused audit policy:\n${escapedPolicy}`;

  const config: AgentExecConfig = {
    id: hydrated.id || "editor",
    type: "editor",
    name: hydrated.name || "Consistency Editor",
    phase: "post_processing",
    promptTemplate,
    connectionId: resolved.connectionId || null,
    settings: {
      temperature: 0,
      maxTokens: 1200,
      reasoningEffort: "low",
      contextSize: 4,
    },
  };

  const context: AgentContext = {
    chatId: readString(input.chat.id).trim(),
    chatMode: readString(input.chat.mode || input.chat.chatMode, "roleplay").trim() || "roleplay",
    recentMessages: buildRecentContextMessages(input.storedMessages),
    mainResponse: audit.mainResponse,
    mainResponseCharacterId: input.forCharacterId ?? null,
    gameState: null,
    characters: toAgentCharacters(input.characters),
    persona: toAgentPersona(input.persona),
    memory: {},
    debugSink: input.debugSink,
    activatedLorebookEntries: input.activatedLorebookEntries,
    writableLorebookIds: null,
    chatSummary: input.chatSummary,
    streaming: true,
    debugMode: input.debugMode === true,
    signal: input.signal,
  };

  const provider = createLlmProvider(deps.llm, resolved.connection);
  return executeAgent(config, context, provider, resolved.model);
}

export async function createGenerationAgentRuntime(
  deps: AgentDeps,
  input: GenerationAgentRuntimeInput,
  onResult?: AgentResultCallback,
): Promise<GenerationAgentRuntime & { agentWarnings: AgentConnectionWarning[] }> {
  const chatId = readString(input.chat.id).trim();
  const chatMode = readString(input.chat.mode || input.chat.chatMode, "roleplay").trim() || "roleplay";
  const chatMeta = parseRecord(input.chat.metadata);
  const isExplicitRequest = input.agentTypes !== undefined;
  const isPostReplyRecovery = input.postReplyRecovery !== undefined;
  const isRegeneration = Boolean(readString(input.regenerateMessageId).trim());

  const [storedAgents, storedConnections] = await Promise.all([
    deps.storage.list<JsonRecord>("agents"),
    deps.storage.list<JsonRecord>("connections"),
  ]);

  // Filter stored rows, ignoring legacy "spotify" rows.
  const nonLegacyStored = storedAgents.filter((row) => {
    const type = builtInAgentType(row);
    return type !== "spotify" && readString(row.id).trim() !== "spotify";
  });

  // Determine requested agent IDs / types.
  let targetIds: Set<string>;
  if (isExplicitRequest) {
    targetIds = filterAgentIdsForChatMode(input.agentTypes, chatMode);
  } else if (!chatAgentsEnabled(chatMeta)) {
    targetIds = new Set();
  } else {
    targetIds = enabledChatAgentIdSet(chatMeta, chatMode);
    if (
      (chatMode === "roleplay" || chatMode === "visual_novel") &&
      !isPostReplyRecovery &&
      deps.integrations?.music?.isEnabled
    ) {
      const musicEnabled = await deps.integrations.music.isEnabled().catch(() => false);
      if (musicEnabled) targetIds.add("music-dj");
    }
  }

  // Select candidate agents, deduplicating built-in types so duplicate configs don't double-run.
  const selectedRaw: Array<ReturnType<typeof hydrateAgentRecord>> = [];
  const seenBuiltInTypes = new Set<string>();
  const seenAgentIds = new Set<string>();

  for (const row of nonLegacyStored) {
    const hydrated = hydrateAgentRecord(row);
    if (!isBuiltInAgentAvailableInChatMode(chatMode, hydrated.type)) continue;

    const matchesTarget = targetIds.has(hydrated.type) || targetIds.has(hydrated.id);
    if (!matchesTarget) continue;

    // On automatic runs, skip disabled agents; on explicit retries, disabled rows still run.
    if (!isExplicitRequest && !hydrated.enabled) continue;

    if (isBuiltInAgent(hydrated)) {
      if (seenBuiltInTypes.has(hydrated.type)) continue;
      seenBuiltInTypes.add(hydrated.type);
    } else if (seenAgentIds.has(hydrated.id)) {
      continue;
    }
    seenAgentIds.add(hydrated.id);
    selectedRaw.push(hydrated);
  }

  // Hydrate built-in fallbacks for requested built-in types that have no stored row.
  const storedBuiltInTypes = new Set(
    nonLegacyStored.map((row) => builtInAgentType(row)).filter((type) => BUILT_IN_AGENT_TYPES.has(type)),
  );
  for (const id of targetIds) {
    if (!BUILT_IN_AGENT_TYPES.has(id)) continue;
    if (seenBuiltInTypes.has(id)) continue;
    // On automatic runs, if a stored row existed and was disabled, do not resurrect via fallback.
    if (!isExplicitRequest && storedBuiltInTypes.has(id)) continue;
    if (!isBuiltInAgentAvailableInChatMode(chatMode, id)) continue;
    const fallback = buildBuiltInAgentFallback(id, { allowDisabled: true });
    if (!fallback) continue;
    seenBuiltInTypes.add(id);
    selectedRaw.push(hydrateAgentRecord(fallback));
  }

  // Apply suppression rules: regeneration echo-chamber, manualTrackers, postReplyRecovery.
  const manualTrackersActive =
    !isExplicitRequest && chatMode !== "conversation" && boolish(chatMeta.manualTrackers, false);
  const filteredByModeRules = selectedRaw.filter((agent) => {
    if (isRegeneration && !isExplicitRequest && agent.type === "echo-chamber") return false;
    if (manualTrackersActive && MANUAL_TRACKER_SUPPRESSED_TYPES.has(agent.type)) return false;
    if (isPostReplyRecovery) {
      if (agent.phase === "pre_generation") return false;
      if (RECOVERY_SKIPPED_AGENT_TYPES.has(agent.type)) return false;
    }
    return true;
  });

  // Load lorebook-keeper target & existing entries if lorebook-keeper is selected.
  let keeperTargetId: string | null = null;
  let existingLorebookEntries: LorebookEntry[] = [];
  const hasLorebookKeeper = filteredByModeRules.some((agent) => agent.type === "lorebook-keeper");
  if (hasLorebookKeeper) {
    const lorebooks = await deps.storage.list<JsonRecord>("lorebooks").catch(() => []);
    const target = resolveLorebookKeeperTarget(lorebooks, {
      chat: input.chat,
      characters: input.characters,
      persona: input.persona,
    });
    if (target) {
      keeperTargetId = target.id;
      existingLorebookEntries = await deps.storage.listLorebookEntries<LorebookEntry>(target.id).catch(() => []);
    }
  }

  const afterKeeperCheck = filteredByModeRules.filter((agent) => {
    if (agent.type === "lorebook-keeper" && !keeperTargetId) return false;
    return true;
  });

  // Cadence & custom-agent keyword activation gating.
  const bypassAutomaticRunInterval = isExplicitRequest && (input.agentTypes?.size ?? 0) > 0;
  const regenerateMessageId = readString(input.regenerateMessageId).trim();
  const cadenceMessages = (input.cadenceMessages ?? input.storedMessages).filter((message) => !hiddenFromAi(message));
  const needsRunHistory =
    !bypassAutomaticRunInterval &&
    afterKeeperCheck.some((agent) => {
      const config = automaticRunIntervalConfig(agent, chatMeta);
      return config !== null && config.runInterval > 1;
    });
  const successfulRuns = needsRunHistory
    ? (await deps.storage.list<JsonRecord>("agent-runs", { filters: { chatId } }).catch(() => [])).filter(
        (run) => readString(run.chatId).trim() === chatId && boolish(run.success, true),
      )
    : [];

  const gatedAgents = afterKeeperCheck.filter((agent) => {
    if (
      !bypassAutomaticRunInterval &&
      !passesRunInterval(agent, chatMeta, cadenceMessages, successfulRuns, regenerateMessageId)
    ) {
      return false;
    }
    if (!input.bypassCustomAgentActivation && !BUILT_IN_AGENT_TYPES.has(agent.type)) {
      const match = matchCustomAgentActivation(agent.settings, cadenceMessages);
      if (!match.matched) return false;
    }
    return true;
  });

  // Separate static HTML injection agents from LLM-backed agents.
  const preResults: AgentResult[] = [];
  const preInjections: AgentInjection[] = [];
  const staticHtmlAgents = gatedAgents.filter((agent) => agent.type === "html");
  const llmCandidateAgents = gatedAgents.filter((agent) => agent.type !== "html");

  const safeOnResult: AgentResultCallback = (result) => {
    try {
      onResult?.(result);
    } catch {
      /* swallow callback errors */
    }
  };

  if (!isPostReplyRecovery && !input.agentInjectionOverrides?.length) {
    for (const htmlAgent of staticHtmlAgents) {
      const text = htmlAgent.promptTemplate.trim() || getDefaultAgentPrompt("html");
      if (!text) continue;
      const result: AgentResult = {
        agentId: htmlAgent.id,
        agentType: "html",
        type: "context_injection",
        data: { text },
        tokensUsed: 0,
        durationMs: 0,
        success: true,
        error: null,
      };
      preResults.push(result);
      preInjections.push({ agentType: "html", agentName: htmlAgent.name, text });
      safeOnResult(result);
    }
  }

  // Load custom tools once if any candidate agent requests tools.
  const anyNeedsTools = llmCandidateAgents.some(
    (agent) => Array.isArray(agent.settings.enabledTools) && stringArray(agent.settings.enabledTools).length > 0,
  );
  const customTools = anyNeedsTools
    ? await loadCustomTools(deps.storage).catch(() => new Map<string, CustomToolRecord>())
    : new Map<string, CustomToolRecord>();

  // Check if Spotify is ready for Music Player prompt wording.
  const hasMusicDj = llmCandidateAgents.some((agent) => agent.type === "music-dj");
  const spotifyReadyForMusicDj =
    hasMusicDj && deps.integrations?.music?.spotify?.isReady
      ? await deps.integrations.music.spotify.isReady().catch(() => false)
      : false;

  // Load game state early so knowledge-router scan options and AgentContext share it.
  const gameState =
    typeof deps.storage.getWorldState === "function"
      ? ((await deps.storage.getWorldState<TrackerState>(chatId).catch(() => null)) ?? null)
      : null;

  // Load lorebook entries for knowledge-retrieval / knowledge-router agents when present.
  const needsKnowledgeLorebooks = llmCandidateAgents.some(
    (agent) => agent.type === "knowledge-retrieval" || agent.type === "knowledge-router",
  );
  const allLorebooksForKnowledge = needsKnowledgeLorebooks
    ? await deps.storage.list<JsonRecord>("lorebooks").catch(() => [])
    : [];
  const lorebookPersonaContext: LorebookActivationPersonaContext | null = input.persona
    ? {
        name: input.persona.name,
        description: input.persona.description,
        personality: input.persona.personality,
        backstory: input.persona.backstory,
        appearance: input.persona.appearance,
        scenario: input.persona.scenario,
        tags: input.persona.tags,
      }
    : null;

  const selectKnowledgeLorebookEntries = async (settings: Record<string, unknown>): Promise<LorebookEntry[]> => {
    const useChatActive = boolish(settings.useChatActiveLorebooks, true);
    const configuredIds = new Set(stringArray(settings.lorebookIds));
    const selectedLorebooks = allLorebooksForKnowledge.filter((lorebook) => {
      const id = readString(lorebook.id).trim();
      if (!id) return false;
      if (configuredIds.size > 0 && configuredIds.has(id)) return true;
      return useChatActive && lorebookAppliesToContext(lorebook, input.chat, input.characters, lorebookPersonaContext);
    });
    const entries: LorebookEntry[] = [];
    for (const lorebook of selectedLorebooks) {
      const id = readString(lorebook.id).trim();
      const loaded = await deps.storage.listLorebookEntries<LorebookEntry>(id).catch(() => []);
      entries.push(...loaded);
    }
    return entries;
  };

  // Resolve connections, warnings, dangling skips, and tool contexts.
  const lookup = buildConnectionLookup(storedConnections, input.connection);
  const warnedDefaultAgents: string[] = [];
  const runnableAgents: ResolvedAgent[] = [];

  for (const agent of llmCandidateAgents) {
    const outcome = resolveAgentConnection(agent, chatMeta, lookup);
    if (!outcome.ok) {
      const skipResult: AgentResult = {
        agentId: agent.id,
        agentType: agent.type,
        type: "context_injection",
        data: {
          code: "dangling_agent_connection",
          connectionId: outcome.danglingConnectionId,
        },
        tokensUsed: 0,
        durationMs: 0,
        success: false,
        error: `Agent "${agent.name}" points to missing connection "${outcome.danglingConnectionId}".`,
      };
      preResults.push(skipResult);
      safeOnResult(skipResult);
      continue;
    }

    if (
      outcome.usedDefaultAgentConnection &&
      outcome.connectionId !== LOCAL_SIDECAR_CONNECTION_ID &&
      readString(outcome.connection.provider).trim() !== "sidecar"
    ) {
      warnedDefaultAgents.push(agent.name);
    }

    const toolContext = buildAgentToolContext({
      deps,
      input,
      agent,
      chatMeta,
      customTools,
      keeperTargetId,
    });

    let promptTemplate = agent.promptTemplate;
    if (agent.type === "music-dj" && spotifyReadyForMusicDj) {
      promptTemplate = musicDjPromptForSpotify(promptTemplate || getDefaultAgentPrompt("music-dj"));
    }

    let knowledgeSourceMaterial: string | undefined;
    let knowledgeRouterEntries: LorebookEntry[] | undefined;
    let knowledgeRouterOptions: KnowledgeRouterCandidateOptions | undefined;

    if (agent.type === "knowledge-retrieval") {
      const entries = await selectKnowledgeLorebookEntries(agent.settings);
      const entryText = entries
        .map((entry) => {
          const title = readString(entry.name).trim();
          const body = readString(entry.content).trim();
          return title ? `## ${title}\n${body}` : body;
        })
        .filter(Boolean)
        .join("\n\n");
      const manualSource = readString(agent.settings.sourceMaterial).trim();
      knowledgeSourceMaterial = [manualSource, entryText].filter(Boolean).join("\n\n");
    } else if (agent.type === "knowledge-router") {
      knowledgeRouterEntries = await selectKnowledgeLorebookEntries(agent.settings);
      const scanGameState: TrackerStateForScanning | null = isRecord(gameState)
        ? (gameState as unknown as TrackerStateForScanning)
        : null;
      knowledgeRouterOptions = {
        semanticTopK: agent.settings.semanticTopK,
        embeddingSource: input.embeddingSource ?? undefined,
        scanMessages: buildRecentContextMessages(input.storedMessages),
        scanOptions: {
          gameState: scanGameState,
          activeCharacterIds: activeCharacterIds(input.chat),
          activeCharacterTags: input.characters.flatMap((character) => character.tags),
        },
      };
    }

    runnableAgents.push({
      id: agent.id,
      type: agent.type,
      name: agent.name,
      phase: agent.phase,
      promptTemplate,
      connectionId: outcome.connectionId || null,
      settings: agent.settings,
      provider: createLlmProvider(deps.llm, outcome.connection),
      model: outcome.model,
      maxParallelJobs: normalizeMaxParallelJobs(outcome.connection),
      ...(toolContext ? { toolContext } : {}),
      ...(knowledgeSourceMaterial !== undefined ? { knowledgeSourceMaterial } : {}),
      ...(knowledgeRouterEntries !== undefined ? { knowledgeRouterEntries } : {}),
      ...(knowledgeRouterOptions !== undefined ? { knowledgeRouterOptions } : {}),
    });
  }

  const agentWarnings: AgentConnectionWarning[] = [];
  if (warnedDefaultAgents.length > 0 && lookup.defaultAgentConnection) {
    const connId = readString(lookup.defaultAgentConnection.id).trim();
    const connName = readString(lookup.defaultAgentConnection.name).trim() || connId;
    const connModel = readString(lookup.defaultAgentConnection.model).trim();
    agentWarnings.push({
      code: "default_agent_connection_active",
      severity: "warning",
      connectionId: connId || null,
      connectionName: connName,
      model: connModel,
      dismissalKey: `default_agent_connection_active:${connId}`,
      agentNames: warnedDefaultAgents,
      message: `${warnedDefaultAgents.join(", ")} ${warnedDefaultAgents.length === 1 ? "is" : "are"} using the default agent connection (${connName}).`,
    });
  }

  // Load visual/sprite/background/illustrator context.
  const hasExpressionAgent = runnableAgents.some((agent) => agent.type === "expression");
  const availableSprites = hasExpressionAgent
    ? await loadAvailableSprites(deps.visuals, input.chat, chatMeta, input.characters, input.persona)
    : [];

  const backgroundAgent = runnableAgents.find((agent) => agent.type === "background");
  const backgroundGenerationEnabled = Boolean(
    backgroundAgent &&
    (boolish(backgroundAgent.settings.autoGenerateBackgrounds, false) ||
      boolish(chatMeta.autoGenerateBackgrounds, false)),
  );

  const illustratorAgent = runnableAgents.find((agent) => agent.type === "illustrator");
  const illustratorRefs =
    illustratorAgent && illustratorAvatarReferencesEnabled(illustratorAgent.settings, chatMeta)
      ? await loadIllustratorReferences(deps.visuals, input.characters, input.persona, input.chat)
      : [];

  // Load persisted agent-memory entries.
  const mergedMemory: Record<string, unknown> = {};
  if (chatId) {
    for (const agent of runnableAgents) {
      const memory = await loadAgentMemory(deps.storage, agent.id, chatId).catch(() => ({}));
      Object.assign(mergedMemory, memory);
    }
  }

  const personaId = readString(input.chat.personaId).trim() || readString(input.persona?.id).trim();
  if (personaId) mergedMemory._personaId = personaId;
  if (availableSprites.length > 0) mergedMemory._availableSprites = availableSprites;
  if (backgroundGenerationEnabled) mergedMemory._backgroundGenerationEnabled = true;
  if (chatMeta.currentBackground !== undefined) mergedMemory._currentBackground = chatMeta.currentBackground;
  if (input.illustratorManualRequest === true) mergedMemory._illustratorManualRequest = true;
  if (input.illustratorGuidance?.trim()) mergedMemory._illustratorGuidance = input.illustratorGuidance.trim();
  if (illustratorRefs.length > 0) mergedMemory._illustratorReferenceImages = illustratorRefs;
  if (input.musicDjManualRetry || input.musicDjForceFreshPick) {
    mergedMemory._musicDjConstraints = {
      ...(input.musicDjManualRetry ? { manualRetry: true } : {}),
      ...(input.musicDjForceFreshPick ? { forceFreshPick: true } : {}),
    };
  }
  if (existingLorebookEntries.length > 0) {
    mergedMemory._existingLorebookEntries = existingLorebookEntries;
  }

  const writableLorebookIds = keeperTargetId ? [keeperTargetId] : null;

  const baseContext: AgentContext = {
    chatId,
    chatMode,
    recentMessages: buildRecentContextMessages(input.storedMessages),
    mainResponse: null,
    mainResponseCharacterId: input.forCharacterId ?? null,
    gameState,
    characters: toAgentCharacters(input.characters),
    persona: toAgentPersona(input.persona),
    memory: mergedMemory,
    debugSink: input.debugSink,
    activatedLorebookEntries: input.activatedLorebookEntries,
    writableLorebookIds,
    chatSummary: input.chatSummary,
    streaming: true,
    debugMode: input.debugMode === true,
    signal: input.signal,
  };

  const pipeline = createAgentPipeline(runnableAgents, baseContext, (result) => {
    safeOnResult(result);
  });

  // Pre-generation phase handling.
  if (isPostReplyRecovery) {
    preInjections.push(...input.postReplyRecovery!.preGenInjections);
  } else if (input.agentInjectionOverrides && input.agentInjectionOverrides.length > 0) {
    for (const override of input.agentInjectionOverrides) {
      const text = override.text;
      preInjections.push({
        agentType: override.agentType,
        agentName: override.agentName || override.agentType,
        text,
      });
      const cachedResult: AgentResult = {
        agentId: override.agentType,
        agentType: override.agentType,
        type: "context_injection",
        data: { text },
        tokensUsed: 0,
        durationMs: 0,
        success: true,
        error: null,
      };
      preResults.push(cachedResult);
      safeOnResult(cachedResult);
    }
  } else {
    const generatedInjections = await pipeline.preGenerate();
    preInjections.push(...generatedInjections);
    preResults.push(...pipeline.results);
  }

  const hasPostReplyAgents = runnableAgents.some(
    (agent) =>
      (agent.phase === "parallel" || agent.phase === "post_processing") &&
      !RECOVERY_SKIPPED_AGENT_TYPES.has(agent.type),
  );

  return {
    preInjections,
    preResults,
    agentData: buildAgentDataMap(preInjections),
    agentWarnings,
    availableSprites,
    hasPostReplyAgents,
    runParallel: () => pipeline.runParallel(),
    runPost: (mainResponse: string) =>
      pipeline.postGenerate(mainResponse, {
        ...(isPostReplyRecovery ? { preGenInjections: input.postReplyRecovery!.preGenInjections } : {}),
      }),
  };
}
