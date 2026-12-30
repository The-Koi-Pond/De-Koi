import { getDefaultAgentPrompt } from "../../contracts/constants/agent-prompts";
import {
  DEFAULT_AGENT_CONTEXT_SIZE,
  DEFAULT_AGENT_MAX_TOKENS,
  MAX_AGENT_MAX_TOKENS,
  MIN_AGENT_MAX_TOKENS,
  type AgentContext,
  type AgentResult,
  type AgentResultType,
} from "../../contracts/types/agent";
import type { TrackerState } from "../../contracts/types/tracker-state";
import type {
  BaseLLMProvider,
  ChatCompleteOptions,
  ChatCompleteResult,
  ChatMessage,
  LLMToolCall,
  LLMToolDefinition,
} from "../../generation-core/llm/base-provider";
import { worldStatePatchFromAgentData } from "../../generation/world-state-agent-result";
import { compactQuestProgressForContext } from "../../shared/tracker-state/player-stats";
import { createAgentRuntimeDebug, type AgentRuntimeDebugLogger } from "../debug";
import { stripAvatarPathsReplacer } from "../strip-avatar-paths";
import { loreFieldsForAgentTypes, type AgentLoreField } from "./agent-context-profile";

export interface AgentToolContext {
  tools: LLMToolDefinition[];
  executeToolCall: (call: LLMToolCall) => Promise<string>;
}

export interface AgentExecConfig {
  id: string;
  type: string;
  name: string;
  phase: string;
  promptTemplate: string;
  connectionId: string | null;
  settings: Record<string, unknown>;
  toolContext?: AgentToolContext;
}

const INDIVIDUAL_ONLY_AGENTS = new Set<string>([
  "expression",
  "echo-chamber",
  "illustrator",
  "quest",
  "lorebook-keeper",
]);

const VALID_AGENT_RESULT_TYPES = new Set<AgentResultType>([
  "game_state_update",
  "text_rewrite",
  "sprite_change",
  "echo_message",
  "quest_update",
  "image_prompt",
  "context_injection",
  "continuity_check",
  "director_event",
  "lorebook_update",
  "character_card_update",
  "prompt_review",
  "background_change",
  "character_tracker_update",
  "persona_stats_update",
  "custom_tracker_update",
  "chat_summary",
  "music_control",
  "cyoa_choices",
  "secret_plot",
]);

const AGENT_RESULT_TYPE_MAP: Record<string, AgentResultType> = {
  "world-state": "game_state_update",
  continuity: "continuity_check",
  expression: "sprite_change",
  "echo-chamber": "echo_message",
  quest: "quest_update",
  illustrator: "image_prompt",
  "lorebook-keeper": "lorebook_update",
  "card-evolution-auditor": "character_card_update",
  "prompt-reviewer": "prompt_review",
  combat: "game_state_update",
  background: "background_change",
  "character-tracker": "character_tracker_update",
  "persona-stats": "persona_stats_update",
  "custom-tracker": "custom_tracker_update",
  html: "context_injection",
  "chat-summary": "chat_summary",
  "music-dj": "music_control",
  editor: "text_rewrite",
  "knowledge-retrieval": "context_injection",
  "knowledge-router": "context_injection",
  "schedule-planner": "context_injection",
  "response-orchestrator": "context_injection",
  "autonomous-messenger": "context_injection",
  cyoa: "cyoa_choices",
  director: "director_event",
  "prose-guardian": "context_injection",
  "narrative-craft": "context_injection",
  "secret-plot-driver": "secret_plot",
};

const JSON_AGENTS = new Set<string>([
  "world-state",
  "continuity",
  "expression",
  "echo-chamber",
  "quest",
  "illustrator",
  "lorebook-keeper",
  "card-evolution-auditor",
  "prompt-reviewer",
  "combat",
  "background",
  "character-tracker",
  "persona-stats",
  "custom-tracker",
  "chat-summary",
  "music-dj",
  "editor",
  "cyoa",
]);

const MAX_TOOL_ROUNDS = 5;
const MAX_TOOL_LOG_CHARS = 400;
const SENSITIVE_KEY_PATTERN = /token|secret|password|api[_-]?key|authorization|cookie|credential/i;

const ILLUSTRATOR_GENERATE_KEYS = [
  "shouldGenerate",
  "should_generate",
  "generateImage",
  "generate_image",
  "createImage",
  "create_image",
  "generate",
] as const;

const ILLUSTRATOR_PROMPT_KEYS = [
  "prompt",
  "imagePrompt",
  "image_prompt",
  "positivePrompt",
  "positive_prompt",
  "promptText",
  "prompt_text",
] as const;

interface AvailableSpriteEntry {
  characterId: string;
  characterName: string;
  expressions: string[];
  expressionChoices?: string[];
}

interface ReferenceImageEntry {
  name?: string;
  ownerType?: string;
}

interface ExistingLorebookEntry {
  id?: string;
  name?: string;
  content?: string;
  keys?: string[];
  locked?: boolean;
}

interface ParseOutcome {
  ok: boolean;
  data: unknown;
  error: string | null;
}

export function shouldRunAgentIndividually(config: Pick<AgentExecConfig, "type">): boolean {
  return INDIVIDUAL_ONLY_AGENTS.has(config.type);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripHtmlTags(text: string): string {
  return text
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, "")
    .trim();
}

function stripLeakedAgentTags(text: string): string {
  return text
    .replace(/<committed_tracker_state>[\s\S]*?<\/committed_tracker_state>/gi, "")
    .replace(/<\/?committed_tracker_state>/gi, "")
    .replace(/<\/?assistant_response>/gi, "")
    .trim();
}

function normalizeContextSize(value: unknown): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(parsed)) return DEFAULT_AGENT_CONTEXT_SIZE;
  return Math.max(1, Math.min(200, Math.trunc(parsed)));
}

function normalizeMaxTokens(value: unknown): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(parsed)) return DEFAULT_AGENT_MAX_TOKENS;
  return Math.max(MIN_AGENT_MAX_TOKENS, Math.min(MAX_AGENT_MAX_TOKENS, Math.trunc(parsed)));
}

function applyProviderMaxTokensOverride(maxTokens: number, provider: BaseLLMProvider): number {
  const override = provider.maxTokensOverrideValue;
  if (typeof override === "number" && Number.isFinite(override) && override > 0) {
    return Math.min(maxTokens, Math.trunc(override));
  }
  return maxTokens;
}

function normalizeTemperature(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return undefined;
}

function normalizeReasoningEffort(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  return undefined;
}

function resolveAgentResultType(config: Pick<AgentExecConfig, "type" | "settings">): AgentResultType {
  const configured = config.settings?.resultType;
  if (typeof configured === "string" && VALID_AGENT_RESULT_TYPES.has(configured as AgentResultType)) {
    return configured as AgentResultType;
  }
  return AGENT_RESULT_TYPE_MAP[config.type] ?? "context_injection";
}

function isTextOnlyAgent(config: Pick<AgentExecConfig, "type" | "settings">, resultType: AgentResultType): boolean {
  return (resultType === "context_injection" || resultType === "director_event") && !JSON_AGENTS.has(config.type);
}

function resolvePromptTemplate(config: Pick<AgentExecConfig, "type" | "promptTemplate">): string {
  const configured = typeof config.promptTemplate === "string" ? config.promptTemplate.trim() : "";
  if (configured) return configured;
  return getDefaultAgentPrompt(config.type).trim();
}

function compactQuestTrackerStateForAgentContext(gameState: TrackerState, agentTypes: readonly string[]): TrackerState {
  if (!agentTypes.includes("quest") || !gameState.playerStats) {
    return gameState;
  }
  return {
    ...gameState,
    playerStats: {
      ...gameState.playerStats,
      activeQuests: compactQuestProgressForContext(gameState.playerStats.activeQuests),
    },
  };
}

function formatAvailableSpritesBlock(context: AgentContext): string {
  const rawSprites = context.memory._availableSprites;
  if (!Array.isArray(rawSprites) || rawSprites.length === 0) return "";
  const personaId = typeof context.memory._personaId === "string" ? context.memory._personaId.trim() : "";
  const lines: string[] = [];

  for (const item of rawSprites as AvailableSpriteEntry[]) {
    if (!item || typeof item !== "object") continue;
    const characterId = typeof item.characterId === "string" ? item.characterId.trim() : "";
    const characterName = typeof item.characterName === "string" ? item.characterName.trim() : "";
    if (!characterId || !characterName) continue;
    const choices =
      Array.isArray(item.expressionChoices) && item.expressionChoices.length > 0
        ? item.expressionChoices
        : Array.isArray(item.expressions)
          ? item.expressions
          : [];
    const cleaned = choices.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
    if (cleaned.length === 0) continue;
    const personaMarker = personaId && characterId === personaId ? " [active user persona]" : "";
    lines.push(`${characterName} (${characterId})${personaMarker}: ${cleaned.join(", ")}`);
  }

  if (lines.length === 0) return "";
  return `<available_sprites>\n${lines.join("\n")}\n</available_sprites>`;
}

function formatMusicDjConstraintsBlock(context: AgentContext): string {
  const constraints = context.memory._musicDjConstraints;
  if (constraints === undefined || constraints === null) return "";
  const serialized = typeof constraints === "string" ? constraints.trim() : JSON.stringify(constraints);
  if (!serialized) return "";
  return `<music_dj_constraints>\n${serialized}\n</music_dj_constraints>`;
}

function buildLoreXml(context: AgentContext, agentTypes: readonly string[]): string {
  const allowedFields = loreFieldsForAgentTypes(agentTypes);
  if (allowedFields.size === 0) return "";

  const sections: string[] = [];
  const characterFieldSpecs: ReadonlyArray<
    readonly [AgentLoreField, keyof AgentContext["characters"][number], string]
  > = [
    ["description", "description", "description"],
    ["personality", "personality", "personality"],
    ["scenario", "scenario", "scenario"],
    ["firstMes", "firstMes", "first_mes"],
    ["mesExample", "mesExample", "mes_example"],
    ["creatorNotes", "creatorNotes", "creator_notes"],
    ["systemPrompt", "systemPrompt", "system_prompt"],
    ["postHistoryInstructions", "postHistoryInstructions", "post_history_instructions"],
    ["backstory", "backstory", "backstory"],
    ["appearance", "appearance", "appearance"],
  ];

  if (Array.isArray(context.characters) && context.characters.length > 0) {
    const characterBlocks: string[] = [];
    for (const character of context.characters) {
      const fields: string[] = [];
      for (const [loreField, prop, tag] of characterFieldSpecs) {
        if (!allowedFields.has(loreField)) continue;
        const value = character[prop];
        if (typeof value === "string" && value.trim().length > 0) {
          fields.push(`<${tag}>${value}</${tag}>`);
        }
      }
      const idAttr = escapeXml(character.id);
      const nameAttr = escapeXml(character.name);
      if (fields.length > 0) {
        characterBlocks.push(`<character id="${idAttr}" name="${nameAttr}">\n${fields.join("\n")}\n</character>`);
      } else {
        characterBlocks.push(`<character id="${idAttr}" name="${nameAttr}" />`);
      }
    }
    if (characterBlocks.length > 0) {
      sections.push(`<characters>\n${characterBlocks.join("\n")}\n</characters>`);
    }
  }

  if (context.persona) {
    const persona = context.persona;
    const personaFields: string[] = [];
    const personaFieldSpecs: ReadonlyArray<
      readonly [AgentLoreField, "description" | "personality" | "backstory" | "appearance" | "scenario", string]
    > = [
      ["description", "description", "description"],
      ["personality", "personality", "personality"],
      ["backstory", "backstory", "backstory"],
      ["appearance", "appearance", "appearance"],
      ["scenario", "scenario", "scenario"],
    ];
    for (const [loreField, prop, tag] of personaFieldSpecs) {
      if (!allowedFields.has(loreField)) continue;
      const value = persona[prop];
      if (typeof value === "string" && value.trim().length > 0) {
        personaFields.push(`<${tag}>${value}</${tag}>`);
      }
    }

    if (allowedFields.has("personaStats") && persona.personaStats?.enabled && persona.personaStats.bars.length > 0) {
      const barSummary = persona.personaStats.bars
        .map((bar) => `${bar.name} (${bar.value}/${bar.max}, color: ${bar.color})`)
        .join("; ");
      personaFields.push(`<persona_stats>Configured persona stat bars: ${barSummary}</persona_stats>`);
    }

    if (allowedFields.has("rpgStats") && persona.rpgStats?.enabled) {
      const attrSummary = persona.rpgStats.attributes.map((attr) => `${attr.name}: ${attr.value}`).join(", ");
      const hpSummary = `HP: ${persona.rpgStats.hp.value}/${persona.rpgStats.hp.max}`;
      personaFields.push(`<rpg_stats>${hpSummary}${attrSummary ? `; Attributes: ${attrSummary}` : ""}</rpg_stats>`);
    }

    const personaNameAttr = escapeXml(persona.name);
    if (personaFields.length > 0) {
      sections.push(`<user_persona name="${personaNameAttr}">\n${personaFields.join("\n")}\n</user_persona>`);
    } else if (persona.name.trim()) {
      sections.push(`<user_persona name="${personaNameAttr}" />`);
    }
  }

  if (Array.isArray(context.activatedLorebookEntries) && context.activatedLorebookEntries.length > 0) {
    const entryBlocks = context.activatedLorebookEntries
      .filter((entry) => entry && typeof entry.content === "string" && entry.content.trim().length > 0)
      .map(
        (entry) =>
          `<entry id="${escapeXml(entry.id)}" name="${escapeXml(entry.name)}"${entry.tag ? ` tag="${escapeXml(entry.tag)}"` : ""}>${entry.content.trim()}</entry>`,
      );
    if (entryBlocks.length > 0) {
      sections.push(`<lorebook_entries>\n${entryBlocks.join("\n")}\n</lorebook_entries>`);
    }
  }

  if (sections.length === 0) return "";
  return `<lore>${sections.join("\n")}</lore>`;
}

function buildAgentExtras(context: AgentContext, agentTypes: readonly string[]): string {
  const parts: string[] = [];
  const memory = context.memory ?? {};

  if (context.gameState && !agentTypes.every((type) => type === "knowledge-retrieval")) {
    const compacted = compactQuestTrackerStateForAgentContext(context.gameState, agentTypes);
    const serialized = JSON.stringify(compacted, stripAvatarPathsReplacer);
    if (serialized) {
      parts.push(`<current_game_state>\n${serialized}\n</current_game_state>`);
    }
  }

  if (agentTypes.includes("expression")) {
    const spritesBlock = formatAvailableSpritesBlock(context);
    if (spritesBlock) parts.push(spritesBlock);
  }

  if (agentTypes.includes("background") && memory._backgroundGenerationEnabled === true) {
    parts.push(
      '<background_generation enabled="true">\nAutomatic background generation is enabled and no background is currently set. Always return "chosen": null and provide a scenery-only "generate" prompt when appropriate.\n</background_generation>',
    );
  }

  if (agentTypes.includes("illustrator")) {
    if (memory._illustratorManualRequest === true) {
      parts.push(
        "<manual_illustration_request>\nThis is a manual paintbrush request from the user for this message. Return shouldGenerate true and a concrete visual prompt depicting this scene.\n</manual_illustration_request>",
      );
      const rawGuidance =
        typeof memory._illustratorGuidance === "string"
          ? memory._illustratorGuidance
          : typeof memory._userIllustrationGuidance === "string"
            ? memory._userIllustrationGuidance
            : "";
      const trimmedGuidance = rawGuidance.trim();
      if (trimmedGuidance) {
        parts.push(`<user_illustration_guidance>${escapeXml(trimmedGuidance)}</user_illustration_guidance>`);
      }
    }

    const rawRefs = memory._illustratorReferenceImages;
    if (Array.isArray(rawRefs) && rawRefs.length > 0) {
      const refLines: string[] = [];
      for (const ref of rawRefs as ReferenceImageEntry[]) {
        if (!ref || typeof ref !== "object") continue;
        const name = typeof ref.name === "string" ? ref.name.trim() : "";
        if (!name) continue;
        const ownerType = typeof ref.ownerType === "string" && ref.ownerType.trim() ? ref.ownerType.trim() : "subject";
        refLines.push(`- ${name} (${ownerType})`);
      }
      if (refLines.length > 0) {
        parts.push(
          `<visual_references>\nReference images for the following subjects are passed directly to the image generator; describe their current-scene pose, expression, outfit, and environment clearly:\n${refLines.join("\n")}\n</visual_references>`,
        );
      }
    }
  }

  if (agentTypes.includes("music-dj")) {
    const musicBlock = formatMusicDjConstraintsBlock(context);
    if (musicBlock) parts.push(musicBlock);
  }

  if (agentTypes.includes("lorebook-keeper")) {
    const rawEntries = memory._existingLorebookEntries ?? memory._existingEntries;
    if (typeof rawEntries === "string" && rawEntries.trim()) {
      parts.push(`<existing_entries>\n${rawEntries.trim()}\n</existing_entries>`);
    } else if (Array.isArray(rawEntries) && rawEntries.length > 0) {
      const entryLines: string[] = [];
      for (const entry of rawEntries as ExistingLorebookEntry[]) {
        if (!entry || typeof entry !== "object") continue;
        const name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : "Unnamed";
        const idPart = typeof entry.id === "string" && entry.id.trim() ? `[${entry.id.trim()}] ` : "";
        const lockedPart = entry.locked ? " [LOCKED]" : "";
        const keysPart = Array.isArray(entry.keys) && entry.keys.length > 0 ? ` (keys: ${entry.keys.join(", ")})` : "";
        const contentPart =
          typeof entry.content === "string" && entry.content.trim() ? `: ${entry.content.trim()}` : "";
        entryLines.push(`- ${idPart}${name}${lockedPart}${keysPart}${contentPart}`);
      }
      if (entryLines.length > 0) {
        parts.push(`<existing_entries>\n${entryLines.join("\n")}\n</existing_entries>`);
      }
    }
  }

  if (typeof context.chatSummary === "string" && context.chatSummary.trim().length > 0) {
    parts.push(`<chat_summary>\n${context.chatSummary.trim()}\n</chat_summary>`);
  }

  if (typeof memory._sourceMaterial === "string" && memory._sourceMaterial.trim().length > 0) {
    parts.push(`<source_material>\n${memory._sourceMaterial.trim()}\n</source_material>`);
  }

  if (typeof memory._routerCatalog === "string" && memory._routerCatalog.trim().length > 0) {
    parts.push(`<entry_catalog>\n${memory._routerCatalog.trim()}\n</entry_catalog>`);
  }

  if (isPlainRecord(memory._chunkInfo)) {
    const current = Number(memory._chunkInfo.current);
    const total = Number(memory._chunkInfo.total);
    if (Number.isFinite(current) && Number.isFinite(total) && current >= 1 && total >= 1) {
      const suffix =
        current === total
          ? " (final chunk: consolidate all relevant extracted facts from this chunk and <previous_extractions>)"
          : "";
      parts.push(`<chunk_info>Chunk ${current} of ${total}${suffix}</chunk_info>`);
    }
  }

  const prevExtractions = memory._previousExtractions;
  if (typeof prevExtractions === "string" && prevExtractions.trim().length > 0) {
    parts.push(`<previous_extractions>\n${prevExtractions.trim()}\n</previous_extractions>`);
  } else if (Array.isArray(prevExtractions)) {
    const cleaned = prevExtractions
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((item) => item.trim());
    if (cleaned.length > 0) {
      parts.push(`<previous_extractions>\n${cleaned.join("\n\n")}\n</previous_extractions>`);
    }
  }

  const connectedDevices = memory._connectedDevices;
  if (connectedDevices !== undefined && connectedDevices !== null) {
    const serialized =
      typeof connectedDevices === "string" ? connectedDevices.trim() : JSON.stringify(connectedDevices);
    if (serialized && serialized !== "[]" && serialized !== "{}") {
      parts.push(`<connected_devices>\n${serialized}\n</connected_devices>`);
    }
  }

  const prevCyoa = memory._previousCyoaChoices;
  if (prevCyoa !== undefined && prevCyoa !== null) {
    const serialized = typeof prevCyoa === "string" ? prevCyoa.trim() : JSON.stringify(prevCyoa);
    if (serialized && serialized !== "[]" && serialized !== "{}") {
      parts.push(`<previous_cyoa_choices>\n${serialized}\n</previous_cyoa_choices>`);
    }
  }

  return parts.join("\n\n");
}

function appendOrMergeMessage(messages: ChatMessage[], role: "user" | "assistant", content: string): void {
  const trimmed = content.trim();
  if (!trimmed) return;
  const last = messages[messages.length - 1];
  if (last && last.role === role) {
    last.content = `${last.content}\n\n${trimmed}`;
  } else {
    messages.push({ role, content: trimmed });
  }
}

function buildExpressionMessages(config: AgentExecConfig, template: string, context: AgentContext): ChatMessage[] {
  const systemParts: string[] = [
    "<role>\nYou are a background roleplay expression engine. Return exactly one expression for every owner in <available_sprites>.\n</role>",
    `<agents>\n${template}\n</agents>`,
  ];
  const spritesBlock = formatAvailableSpritesBlock(context);
  if (spritesBlock) {
    systemParts.push(spritesBlock);
  }

  const recentMessages = context.recentMessages ?? [];
  let assistantText = "";
  let priorMessages = recentMessages;

  if (typeof context.mainResponse === "string" && context.mainResponse.trim().length > 0) {
    assistantText = stripHtmlTags(context.mainResponse).slice(0, 6000);
  } else {
    for (let i = recentMessages.length - 1; i >= 0; i -= 1) {
      if (recentMessages[i]?.role === "assistant") {
        assistantText = stripHtmlTags(recentMessages[i]!.content).slice(0, 6000);
        priorMessages = recentMessages.slice(0, i);
        break;
      }
    }
  }

  let latestUserMessage = "";
  for (let i = recentMessages.length - 1; i >= 0; i -= 1) {
    if (recentMessages[i]?.role === "user") {
      latestUserMessage = stripHtmlTags(recentMessages[i]!.content).slice(0, 1200);
      break;
    }
  }

  const recentContextLines = priorMessages
    .slice(-2)
    .map((msg) => {
      const cleaned = stripHtmlTags(msg.content).slice(0, 1200);
      return cleaned ? `${msg.role}: ${cleaned}` : "";
    })
    .filter(Boolean);

  const userParts: string[] = [];
  if (recentContextLines.length > 0) {
    userParts.push(`<recent_context>\n${recentContextLines.join("\n")}\n</recent_context>`);
  }
  if (latestUserMessage) {
    userParts.push(`<latest_user_message>\n${latestUserMessage}\n</latest_user_message>`);
  }
  if (assistantText) {
    userParts.push(`<assistant_response>\n${assistantText}\n</assistant_response>`);
  }
  userParts.push("Now return the requested format(s).");

  // Keep config referenced consistently even when expression uses fixed compact windowing.
  void config;

  return [
    { role: "system", content: systemParts.join("\n\n") },
    { role: "user", content: userParts.join("\n\n") },
  ];
}

function buildEchoChamberMessages(config: AgentExecConfig, template: string, context: AgentContext): ChatMessage[] {
  const systemContent = [
    "<role>\nYou are a background roleplay echo-chamber reaction generator. Output valid JSON only.\n</role>",
    `<agents>\n${template}\n</agents>`,
  ].join("\n\n");

  const configuredContextSize =
    config.settings.contextSize !== undefined ? normalizeContextSize(config.settings.contextSize) : 6;
  const limit = Math.min(configuredContextSize, 6);
  const recentMessages = context.recentMessages ?? [];

  let currentResponse = "";
  let contextPool = recentMessages;
  if (typeof context.mainResponse === "string" && context.mainResponse.trim().length > 0) {
    currentResponse = stripHtmlTags(context.mainResponse).slice(0, 6000);
  } else {
    for (let i = recentMessages.length - 1; i >= 0; i -= 1) {
      if (recentMessages[i]?.role === "assistant") {
        currentResponse = stripHtmlTags(recentMessages[i]!.content).slice(0, 6000);
        contextPool = recentMessages.slice(0, i);
        break;
      }
    }
  }

  const recentLines = contextPool
    .slice(-limit)
    .map((msg) => {
      const cleaned = stripHtmlTags(msg.content).slice(0, 1200);
      return cleaned ? `${msg.role}: ${cleaned}` : "";
    })
    .filter(Boolean);

  let speaker = "Assistant";
  if (context.mainResponseCharacterId) {
    const matched = context.characters.find((character) => character.id === context.mainResponseCharacterId);
    if (matched?.name.trim()) speaker = matched.name.trim();
  } else if (context.characters.length === 1 && context.characters[0]!.name.trim()) {
    speaker = context.characters[0]!.name.trim();
  }

  const userParts: string[] = [];
  if (recentLines.length > 0) {
    userParts.push(`<recent_context_for_continuity>\n${recentLines.join("\n")}\n</recent_context_for_continuity>`);
  }
  if (currentResponse) {
    userParts.push(`<current_response speaker="${escapeXml(speaker)}">\n${currentResponse}\n</current_response>`);
  }
  userParts.push("Now return the requested format(s).");

  return [
    { role: "system", content: systemContent },
    { role: "user", content: userParts.join("\n\n") },
  ];
}

function buildKnowledgeRetrievalMessages(
  config: AgentExecConfig,
  template: string,
  context: AgentContext,
): ChatMessage[] {
  const systemParts: string[] = [
    "<role>\nYou are a focused knowledge retrieval assistant. Extract only facts directly relevant to the current conversation.\n</role>",
    `<agents>\n${template}\n</agents>`,
  ];
  const extras = buildAgentExtras(context, ["knowledge-retrieval"]);
  if (extras) systemParts.push(extras);

  const contextSize = normalizeContextSize(config.settings.contextSize);
  const lines = (context.recentMessages ?? [])
    .slice(-contextSize)
    .map((msg) => {
      const cleaned = stripHtmlTags(msg.content).slice(0, 2000);
      return cleaned ? `${msg.role}: ${cleaned}` : "";
    })
    .filter(Boolean);

  const userContent = `<conversation_messages>\n${lines.join("\n")}\n</conversation_messages>`;

  return [
    { role: "system", content: systemParts.join("\n\n") },
    { role: "user", content: userContent },
  ];
}

function buildAgentMessages(
  systemContent: string,
  context: AgentContext,
  options: {
    contextSize: number;
    contextAgentTypes: readonly string[];
    textOnly: boolean;
  },
): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: "system", content: systemContent }];
  const sliced = (context.recentMessages ?? []).slice(-options.contextSize);

  const trackerIndices = new Set<number>();
  if (!options.textOnly) {
    const assistantStateIndices: number[] = [];
    for (let i = 0; i < sliced.length; i += 1) {
      if (sliced[i]?.role === "assistant" && sliced[i]?.gameState) {
        assistantStateIndices.push(i);
      }
    }
    for (const idx of assistantStateIndices.slice(-3)) {
      trackerIndices.add(idx);
    }
  }

  for (let i = 0; i < sliced.length; i += 1) {
    const msg = sliced[i]!;
    const role: "user" | "assistant" = msg.role === "assistant" ? "assistant" : "user";
    let body = stripHtmlTags(msg.content).slice(0, 2000);
    if (trackerIndices.has(i) && msg.gameState) {
      const compacted = compactQuestTrackerStateForAgentContext(msg.gameState, options.contextAgentTypes);
      const serialized = JSON.stringify(compacted, stripAvatarPathsReplacer);
      if (serialized) {
        const trackerBlock = `<committed_tracker_state>\n${serialized}\n</committed_tracker_state>`;
        body = body ? `${body}\n\n${trackerBlock}` : trackerBlock;
      }
    }
    appendOrMergeMessage(messages, role, body);
  }

  const finalParts: string[] = [];

  if (typeof context.mainResponse === "string" && context.mainResponse.trim().length > 0) {
    const isEditor = options.contextAgentTypes.includes("editor");
    const responseBody = isEditor ? context.mainResponse.trim() : stripHtmlTags(context.mainResponse);
    if (responseBody) {
      finalParts.push(`<assistant_response>\n${responseBody}\n</assistant_response>`);
    }
  }

  if (Array.isArray(context.preGenInjections) && context.preGenInjections.length > 0) {
    const injectionLines = context.preGenInjections
      .filter((item) => item && typeof item.text === "string" && item.text.trim().length > 0)
      .map((item) => `[${item.agentName?.trim() || item.agentType}]\n${item.text.trim()}`);
    if (injectionLines.length > 0) {
      finalParts.push(`<pre_generation_injections>\n${injectionLines.join("\n\n")}\n</pre_generation_injections>`);
    }
  }

  if (Array.isArray(context.parallelResults) && context.parallelResults.length > 0) {
    const resultLines = context.parallelResults
      .filter((item) => item && item.success && item.data !== null && item.data !== undefined)
      .map((item) => `[${item.agentType}]\n${JSON.stringify(item.data, stripAvatarPathsReplacer)}`);
    if (resultLines.length > 0) {
      finalParts.push(`<parallel_agent_results>\n${resultLines.join("\n\n")}\n</parallel_agent_results>`);
    }
  }

  const extraAgentResults = context.memory?._agentResults;
  if (extraAgentResults !== undefined && extraAgentResults !== null) {
    const serialized =
      typeof extraAgentResults === "string"
        ? extraAgentResults.trim()
        : JSON.stringify(extraAgentResults, stripAvatarPathsReplacer);
    if (serialized && serialized !== "[]" && serialized !== "{}") {
      finalParts.push(`<agent_results>\n${serialized}\n</agent_results>`);
    }
  }

  if (finalParts.length > 0 || options.contextAgentTypes.includes("echo-chamber")) {
    finalParts.push("Now return the requested format(s).");
  }

  if (finalParts.length > 0) {
    appendOrMergeMessage(messages, "user", finalParts.join("\n\n"));
  } else if (messages.length === 1 || messages[messages.length - 1]?.role !== "user") {
    appendOrMergeMessage(messages, "user", "Now return the requested format(s).");
  }

  return messages;
}

function buildStandardSingleMessages(
  config: AgentExecConfig,
  template: string,
  context: AgentContext,
  textOnly: boolean,
): ChatMessage[] {
  const agentTypes = [config.type];
  const systemParts: string[] = [
    `<role>\nYou are a background roleplay analysis agent (${config.name}). Follow the task instructions in <agents> precisely.\n</role>`,
  ];
  const loreXml = buildLoreXml(context, agentTypes);
  if (loreXml) systemParts.push(loreXml);
  systemParts.push(`<agents>\n${template}\n</agents>`);
  const extras = buildAgentExtras(context, agentTypes);
  if (extras) systemParts.push(extras);

  let systemContent = systemParts.join("\n\n");
  if (config.type === "music-dj" && !systemContent.includes("<music_dj_constraints>")) {
    const musicBlock = formatMusicDjConstraintsBlock(context);
    if (musicBlock) {
      systemContent = `${systemContent}\n\n${musicBlock}`;
    }
  }

  return buildAgentMessages(systemContent, context, {
    contextSize: normalizeContextSize(config.settings.contextSize),
    contextAgentTypes: agentTypes,
    textOnly,
  });
}

function buildMessagesForAgent(
  config: AgentExecConfig,
  template: string,
  context: AgentContext,
  textOnly: boolean,
): ChatMessage[] {
  if (config.type === "expression") {
    return buildExpressionMessages(config, template, context);
  }
  if (config.type === "echo-chamber") {
    return buildEchoChamberMessages(config, template, context);
  }
  if (config.type === "knowledge-retrieval") {
    return buildKnowledgeRetrievalMessages(config, template, context);
  }
  return buildStandardSingleMessages(config, template, context, textOnly);
}

function scrubSensitiveString(text: string): string {
  return text
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/\b(?:sk|pk|ghp|gho|xox[baprs])-[A-Za-z0-9_-]{8,}\b/g, "[REDACTED]")
    .replace(/\bAIza[0-9A-Za-z_-]{16,}\b/g, "[REDACTED]")
    .replace(
      /(["']?(?:token|secret|password|api[_-]?key|authorization|cookie|credential)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,}&]+)/gi,
      "$1[REDACTED]",
    );
}

function redactValueDeep(value: unknown, depth = 0): unknown {
  if (depth > 8) return value;
  if (typeof value === "string") return scrubSensitiveString(value);
  if (Array.isArray(value)) return value.map((item) => redactValueDeep(item, depth + 1));
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = SENSITIVE_KEY_PATTERN.test(key) ? "[REDACTED]" : redactValueDeep(entry, depth + 1);
    }
    return out;
  }
  return value;
}

function redactSensitiveForLog(raw: string): string {
  let processed = raw;
  try {
    const parsed: unknown = JSON.parse(raw);
    processed = JSON.stringify(redactValueDeep(parsed));
  } catch {
    processed = scrubSensitiveString(raw);
  }
  processed = scrubSensitiveString(processed);
  if (processed.length > MAX_TOOL_LOG_CHARS) {
    return `${processed.slice(0, MAX_TOOL_LOG_CHARS)}...`;
  }
  return processed;
}

function isAbortError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof Error) {
    if (error.name === "AbortError") return true;
    if (/\b(?:aborted|cancelled|canceled)\b/i.test(error.message)) return true;
  }
  if (typeof error === "object" && "name" in error && (error as { name?: unknown }).name === "AbortError") {
    return true;
  }
  return false;
}

function formatErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

async function callProviderOnce(
  provider: BaseLLMProvider,
  messages: ChatMessage[],
  baseOptions: ChatCompleteOptions,
): Promise<{ content: string; toolCalls: LLMToolCall[]; tokensUsed: number; rawResult: ChatCompleteResult }> {
  let streamed = "";
  const options: ChatCompleteOptions = {
    ...baseOptions,
    ...(baseOptions.stream
      ? {
          onToken: (chunk: string) => {
            streamed += chunk;
          },
        }
      : {}),
  };

  const result = await provider.chatComplete(messages, options);
  const content = typeof result.content === "string" && result.content.length > 0 ? result.content : streamed;
  const toolCalls = Array.isArray(result.toolCalls) ? result.toolCalls : [];
  const tokensUsed = typeof result.usage?.totalTokens === "number" ? result.usage.totalTokens : 0;

  return { content, toolCalls, tokensUsed, rawResult: result };
}

function repairJsonOutsideStrings(input: string): string {
  let stripped = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (inString) {
      stripped += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      stripped += ch;
      continue;
    }

    if (ch === "/" && input[i + 1] === "/") {
      i += 2;
      while (i < input.length && input[i] !== "\n") {
        i += 1;
      }
      if (i < input.length && input[i] === "\n") {
        stripped += "\n";
      }
      continue;
    }

    if (ch === "/" && input[i + 1] === "*") {
      i += 2;
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) {
        i += 1;
      }
      i += 1;
      stripped += " ";
      continue;
    }

    if (ch === "." && input[i + 1] === "." && input[i + 2] === ".") {
      i += 2;
      continue;
    }

    stripped += ch;
  }

  let repaired = "";
  inString = false;
  escaped = false;

  for (let i = 0; i < stripped.length; i += 1) {
    const ch = stripped[i]!;
    if (inString) {
      repaired += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      repaired += ch;
      continue;
    }

    if (ch === ",") {
      let j = i + 1;
      while (j < stripped.length && /\s/.test(stripped[j]!)) {
        j += 1;
      }
      const next = stripped[j];
      if (next === "}" || next === "]" || next === ",") {
        continue;
      }
    }

    repaired += ch;
  }

  return repaired;
}

function tryParseJsonCandidate(candidate: string): { ok: true; data: unknown } | { ok: false; error: string } {
  const trimmed = candidate.trim();
  if (!trimmed) {
    return { ok: false, error: "Empty JSON candidate" };
  }
  try {
    return { ok: true, data: JSON.parse(trimmed) };
  } catch (firstError) {
    const repaired = repairJsonOutsideStrings(trimmed).trim();
    if (repaired && repaired !== trimmed) {
      try {
        return { ok: true, data: JSON.parse(repaired) };
      } catch {
        // Fall through to report the original error.
      }
    }
    return { ok: false, error: formatErrorMessage(firstError) };
  }
}

function extractFirstBalancedJson(text: string): string | null {
  let start = -1;
  let openChar = "";
  let closeChar = "";

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "{" || ch === "[") {
      start = i;
      openChar = ch;
      closeChar = ch === "{" ? "}" : "]";
      break;
    }
  }
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }

  return null;
}

function extractAndParseJson(rawText: string): ParseOutcome {
  const trimmed = rawText.trim();
  const candidates: string[] = [trimmed];

  const outerFenceMatch = trimmed.match(/^```(?:[a-zA-Z0-9_-]+)?\s*\r?\n([\s\S]*?)\r?\n?```$/);
  if (outerFenceMatch?.[1]) {
    candidates.push(outerFenceMatch[1].trim());
  }

  const innerFenceRegex = /```(?:[a-zA-Z0-9_-]+)?\s*([\s\S]*?)```/g;
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = innerFenceRegex.exec(trimmed)) !== null) {
    if (fenceMatch[1]?.trim()) {
      candidates.push(fenceMatch[1].trim());
    }
  }

  const balanced = extractFirstBalancedJson(trimmed);
  if (balanced) {
    candidates.push(balanced);
  }

  const objStart = trimmed.indexOf("{");
  const objEnd = trimmed.lastIndexOf("}");
  if (objStart !== -1 && objEnd > objStart) {
    candidates.push(trimmed.slice(objStart, objEnd + 1));
  }

  const arrStart = trimmed.indexOf("[");
  const arrEnd = trimmed.lastIndexOf("]");
  if (arrStart !== -1 && arrEnd > arrStart) {
    candidates.push(trimmed.slice(arrStart, arrEnd + 1));
  }

  const seen = new Set<string>();
  let lastError = "Unable to parse JSON";

  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    const attempt = tryParseJsonCandidate(candidate);
    if (attempt.ok) {
      return { ok: true, data: attempt.data, error: null };
    }
    lastError = attempt.error;
  }

  return { ok: false, data: null, error: lastError };
}

function parseEchoChamberFallback(
  rawText: string,
): { reactions: Array<{ characterName: string; reaction: string }> } | null {
  const lines = rawText
    .replace(/```(?:[a-zA-Z0-9_-]+)?/g, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const reactions: Array<{ characterName: string; reaction: string }> = [];
  for (const line of lines) {
    const cleaned = line.replace(/^(?:[-*•]+|\d+[.)])\s*/, "").trim();
    const match = cleaned.match(/^\*{0,2}([^:\n*]{1,60})\*{0,2}\s*:\s*(.+)$/);
    if (!match) continue;
    const characterName = match[1]!.trim();
    const reaction = match[2]!.trim();
    if (characterName && reaction) {
      reactions.push({ characterName, reaction });
    }
  }

  return reactions.length > 0 ? { reactions } : null;
}

function parseAgentResponse(
  config: Pick<AgentExecConfig, "type" | "settings">,
  resultType: AgentResultType,
  rawContent: string,
  context: AgentContext,
): ParseOutcome {
  if (isTextOnlyAgent(config, resultType)) {
    return {
      ok: true,
      data: { text: stripLeakedAgentTags(rawContent) },
      error: null,
    };
  }

  const parsed = extractAndParseJson(rawContent);
  if (parsed.ok) {
    return parsed;
  }

  if (config.type === "world-state") {
    const patch = worldStatePatchFromAgentData(rawContent, {
      allowFreeform: true,
      sourceText: context.mainResponse,
      previousWorldState: context.gameState,
    });
    if (patch && Object.keys(patch).length > 0) {
      return { ok: true, data: patch, error: null };
    }
  }

  if (config.type === "echo-chamber") {
    const coerced = parseEchoChamberFallback(rawContent);
    if (coerced) {
      return { ok: true, data: coerced, error: null };
    }
  }

  return parsed;
}

function isTruthyFlag(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) && value !== 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    return normalized === "true" || normalized === "1" || normalized === "yes" || normalized === "on";
  }
  return false;
}

function hasUsableIllustratorPrompt(data: unknown): boolean {
  if (!isPlainRecord(data)) return false;
  const shouldGenerate = ILLUSTRATOR_GENERATE_KEYS.some((key) => isTruthyFlag(data[key]));
  if (!shouldGenerate) return false;
  return ILLUSTRATOR_PROMPT_KEYS.some((key) => typeof data[key] === "string" && data[key].trim().length > 0);
}

async function runToolAwareCompletion(
  config: AgentExecConfig,
  messages: ChatMessage[],
  provider: BaseLLMProvider,
  baseOptions: ChatCompleteOptions,
  toolContext: AgentToolContext | undefined,
  context: AgentContext,
  debug: AgentRuntimeDebugLogger,
): Promise<{ content: string; tokensUsed: number; conversation: ChatMessage[] }> {
  const conversation: ChatMessage[] = messages.map((msg) => ({ ...msg }));
  let totalTokens = 0;

  if (!toolContext || toolContext.tools.length === 0) {
    const single = await callProviderOnce(provider, conversation, baseOptions);
    totalTokens += single.tokensUsed;
    return { content: single.content, tokensUsed: totalTokens, conversation };
  }

  const optionsWithTools: ChatCompleteOptions = {
    ...baseOptions,
    tools: toolContext.tools,
  };

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const response = await callProviderOnce(provider, conversation, optionsWithTools);
    totalTokens += response.tokensUsed;

    if (response.toolCalls.length === 0) {
      return { content: response.content, tokensUsed: totalTokens, conversation };
    }

    conversation.push({
      role: "assistant",
      content: response.content,
      tool_calls: response.toolCalls,
    });

    for (const call of response.toolCalls) {
      if (context.signal?.aborted) {
        const abortError = new Error("Agent tool execution aborted");
        abortError.name = "AbortError";
        throw abortError;
      }

      const callName = call.name || call.function?.name || "unknown_tool";
      const rawArgs = typeof call.arguments === "string" ? call.arguments : (call.function?.arguments ?? "");
      const redactedArgs = redactSensitiveForLog(rawArgs);

      debug.debug(`[agent:${config.type}] tool call ${callName}`, redactedArgs);
      debug.emit({
        level: "info",
        phase: config.phase,
        toolCall: { name: callName, arguments: redactedArgs, allowed: true },
      });

      let toolOutput: string;
      let toolSuccess = true;
      try {
        toolOutput = await toolContext.executeToolCall(call);
      } catch (toolError) {
        if (context.signal?.aborted || isAbortError(toolError)) {
          throw toolError;
        }
        toolSuccess = false;
        toolOutput = JSON.stringify({ error: formatErrorMessage(toolError) });
      }

      const redactedResult = redactSensitiveForLog(toolOutput);
      debug.debug(`[agent:${config.type}] tool result ${callName}`, redactedResult);
      debug.emit({
        level: toolSuccess ? "info" : "warn",
        phase: config.phase,
        toolResult: { name: callName, result: redactedResult, success: toolSuccess },
      });

      conversation.push({
        role: "tool",
        tool_call_id: call.id ?? callName,
        name: callName,
        content: toolOutput,
      });
    }
  }

  const finalResponse = await callProviderOnce(provider, conversation, baseOptions);
  totalTokens += finalResponse.tokensUsed;
  return { content: finalResponse.content, tokensUsed: totalTokens, conversation };
}

export async function executeAgent(
  config: AgentExecConfig,
  context: AgentContext,
  provider: BaseLLMProvider,
  model: string,
  toolContext?: AgentToolContext,
): Promise<AgentResult> {
  const startTime = Date.now();
  const resultType = resolveAgentResultType(config);
  const template = resolvePromptTemplate(config);

  if (!template) {
    return {
      agentId: config.id,
      agentType: config.type,
      type: resultType,
      data: null,
      tokensUsed: 0,
      durationMs: Date.now() - startTime,
      success: false,
      error: "No prompt template configured",
    };
  }

  const debug = createAgentRuntimeDebug(context);
  const textOnly = isTextOnlyAgent(config, resultType);
  const effectiveToolContext = toolContext ?? config.toolContext;
  const maxTokens = applyProviderMaxTokensOverride(normalizeMaxTokens(config.settings.maxTokens), provider);
  const temperature = normalizeTemperature(config.settings.temperature);
  const reasoningEffort = normalizeReasoningEffort(config.settings.reasoningEffort);
  const messages = buildMessagesForAgent(config, template, context, textOnly);

  const baseOptions: ChatCompleteOptions = {
    model,
    maxTokens,
    stream: context.streaming !== false,
    ...(temperature !== undefined ? { temperature } : {}),
    ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
    ...(context.signal ? { signal: context.signal } : {}),
  };

  debug.emit({
    level: "debug",
    phase: config.phase,
    message: `Executing agent ${config.name} (${config.type})`,
    agents: [{ type: config.type, name: config.name, model, maxTokens }],
  });

  let totalTokens = 0;

  try {
    const completion = await runToolAwareCompletion(
      config,
      messages,
      provider,
      baseOptions,
      effectiveToolContext,
      context,
      debug,
    );
    totalTokens += completion.tokensUsed;
    let rawContent = completion.content;

    if (!rawContent.trim()) {
      return {
        agentId: config.id,
        agentType: config.type,
        type: resultType,
        data: null,
        tokensUsed: totalTokens,
        durationMs: Date.now() - startTime,
        success: false,
        error: `${config.name} returned an empty response.`,
      };
    }

    let parsed = parseAgentResponse(config, resultType, rawContent, context);

    if (!parsed.ok && !textOnly && !context.signal?.aborted) {
      debug.warn(`[agent:${config.type}] invalid JSON response; retrying once`, parsed.error);
      const retryMessages: ChatMessage[] = [
        ...completion.conversation,
        { role: "assistant", content: rawContent },
        {
          role: "user",
          content:
            "Your previous response was not valid JSON. Return valid JSON only matching the requested schema, with no markdown fences, comments, or extra prose.",
        },
      ];
      const retryCall = await callProviderOnce(provider, retryMessages, baseOptions);
      totalTokens += retryCall.tokensUsed;
      rawContent = retryCall.content;
      if (rawContent.trim()) {
        parsed = parseAgentResponse(config, resultType, rawContent, context);
      }
    }

    if (!parsed.ok) {
      return {
        agentId: config.id,
        agentType: config.type,
        type: resultType,
        data: null,
        tokensUsed: totalTokens,
        durationMs: Date.now() - startTime,
        success: false,
        error: `${config.name} returned malformed JSON: ${parsed.error ?? "Invalid JSON"}`,
      };
    }

    if (
      config.type === "illustrator" &&
      context.memory?._illustratorManualRequest === true &&
      !context.signal?.aborted &&
      !hasUsableIllustratorPrompt(parsed.data)
    ) {
      debug.info("[agent:illustrator] manual request lacked usable prompt; retrying once for repair");
      const repairMessages: ChatMessage[] = [
        ...completion.conversation,
        { role: "assistant", content: rawContent },
        {
          role: "user",
          content:
            'This is a manual illustration request from the user. Do not decline. Respond with valid JSON containing "shouldGenerate": true and a concrete, detailed visual "prompt" depicting the current scene.',
        },
      ];
      const repairCall = await callProviderOnce(provider, repairMessages, baseOptions);
      totalTokens += repairCall.tokensUsed;
      if (repairCall.content.trim()) {
        const repaired = parseAgentResponse(config, resultType, repairCall.content, context);
        if (repaired.ok && hasUsableIllustratorPrompt(repaired.data)) {
          parsed = repaired;
        }
      }
    }

    const result: AgentResult = {
      agentId: config.id,
      agentType: config.type,
      type: resultType,
      data: parsed.data,
      tokensUsed: totalTokens,
      durationMs: Date.now() - startTime,
      success: true,
      error: null,
    };

    debug.emit({
      level: "debug",
      phase: config.phase,
      message: `Completed agent ${config.name} (${config.type})`,
      results: [result],
    });

    return result;
  } catch (error) {
    const message = formatErrorMessage(error);
    debug.error(`[agent:${config.type}] execution failed`, message);
    return {
      agentId: config.id,
      agentType: config.type,
      type: resultType,
      data: null,
      tokensUsed: totalTokens,
      durationMs: Date.now() - startTime,
      success: false,
      error: message,
    };
  }
}

function extractBatchResultBlock(content: string, agentType: string): string | null {
  const escapedType = escapeRegex(agentType);

  const resultTagRegex = new RegExp(
    `<result\\s+agent\\s*=\\s*(?:"${escapedType}"|'${escapedType}'|${escapedType})(?:\\s+[^>]*)?>([\\s\\S]*?)<\\/result>`,
    "i",
  );
  const directMatch = content.match(resultTagRegex);
  if (directMatch?.[1] && directMatch[1].trim().length > 0) {
    return directMatch[1].trim();
  }

  const legacyPrefixedRegex = new RegExp(`<result_${escapedType}>([\\s\\S]*?)<\\/result_${escapedType}>`, "i");
  const legacyPrefixedMatch = content.match(legacyPrefixedRegex);
  if (legacyPrefixedMatch?.[1] && legacyPrefixedMatch[1].trim().length > 0) {
    return legacyPrefixedMatch[1].trim();
  }

  const legacyDirectRegex = new RegExp(`<${escapedType}>([\\s\\S]*?)<\\/${escapedType}>`, "i");
  const legacyDirectMatch = content.match(legacyDirectRegex);
  if (legacyDirectMatch?.[1] && legacyDirectMatch[1].trim().length > 0) {
    return legacyDirectMatch[1].trim();
  }

  return null;
}

async function runCombinedBatch(
  batchConfigs: AgentExecConfig[],
  context: AgentContext,
  provider: BaseLLMProvider,
  model: string,
): Promise<AgentResult[]> {
  const startTime = Date.now();
  const debug = createAgentRuntimeDebug(context);
  const resultsByIndex = new Map<number, AgentResult>();
  const runnableEntries: Array<{ index: number; config: AgentExecConfig; template: string }> = [];

  for (let i = 0; i < batchConfigs.length; i += 1) {
    const config = batchConfigs[i]!;
    const template = resolvePromptTemplate(config);
    if (!template) {
      resultsByIndex.set(i, {
        agentId: config.id,
        agentType: config.type,
        type: resolveAgentResultType(config),
        data: null,
        tokensUsed: 0,
        durationMs: Date.now() - startTime,
        success: false,
        error: "No prompt template configured",
      });
    } else {
      runnableEntries.push({ index: i, config, template });
    }
  }

  if (runnableEntries.length === 0) {
    return batchConfigs.map((_, index) => resultsByIndex.get(index)!);
  }

  if (runnableEntries.length === 1) {
    const only = runnableEntries[0]!;
    resultsByIndex.set(only.index, await executeAgent(only.config, context, provider, model, only.config.toolContext));
    return batchConfigs.map((_, index) => resultsByIndex.get(index)!);
  }

  const agentTypes = runnableEntries.map((entry) => entry.config.type);
  const taskBlocks = runnableEntries.map(
    ({ config, template }) =>
      `<agent_task id="${escapeXml(config.type)}" name="${escapeXml(config.name)}">\n${template}\n</agent_task>`,
  );
  const expectedResultTags = runnableEntries
    .map(({ config }) => `<result agent="${config.type}">...</result>`)
    .join("\n");

  const systemParts: string[] = [
    `<role>\nYou are executing multiple independent roleplay analysis agents in a single response. For EVERY <agent_task> in <agents>, wrap that agent's output inside its own <result agent="...">...</result> block matching the exact task id.\n\nRequired output blocks:\n${expectedResultTags}\n</role>`,
  ];
  const loreXml = buildLoreXml(context, agentTypes);
  if (loreXml) systemParts.push(loreXml);
  systemParts.push(`<agents>\n${taskBlocks.join("\n\n")}\n</agents>`);
  const extras = buildAgentExtras(context, agentTypes);
  if (extras) systemParts.push(extras);

  const batchContextSize = Math.max(
    ...runnableEntries.map(({ config }) => normalizeContextSize(config.settings.contextSize)),
  );
  const allTextOnly = runnableEntries.every(({ config }) => isTextOnlyAgent(config, resolveAgentResultType(config)));
  const messages = buildAgentMessages(systemParts.join("\n\n"), context, {
    contextSize: batchContextSize,
    contextAgentTypes: agentTypes,
    textOnly: allTextOnly,
  });

  const finiteTemperatures = runnableEntries
    .map(({ config }) => normalizeTemperature(config.settings.temperature))
    .filter((value): value is number => value !== undefined);
  const temperature = finiteTemperatures.length > 0 ? Math.min(...finiteTemperatures) : undefined;
  const sumMaxTokens = runnableEntries.reduce(
    (sum, { config }) => sum + normalizeMaxTokens(config.settings.maxTokens),
    0,
  );
  const batchMaxTokens = applyProviderMaxTokensOverride(Math.min(sumMaxTokens, MAX_AGENT_MAX_TOKENS), provider);
  const reasoningEffort = runnableEntries
    .map(({ config }) => normalizeReasoningEffort(config.settings.reasoningEffort))
    .find((value): value is string => value !== undefined);

  const options: ChatCompleteOptions = {
    model,
    maxTokens: batchMaxTokens,
    stream: context.streaming !== false,
    ...(temperature !== undefined ? { temperature } : {}),
    ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
    ...(context.signal ? { signal: context.signal } : {}),
  };

  debug.emit({
    level: "debug",
    phase: runnableEntries[0]!.config.phase,
    message: `Executing agent batch (${agentTypes.join(", ")})`,
    batchMaxTokens,
    agents: runnableEntries.map(({ config }) => ({
      type: config.type,
      name: config.name,
      model,
      maxTokens: normalizeMaxTokens(config.settings.maxTokens),
    })),
  });

  try {
    const response = await callProviderOnce(provider, messages, options);
    const batchDuration = Date.now() - startTime;
    const perAgentTokens = runnableEntries.length > 0 ? Math.round(response.tokensUsed / runnableEntries.length) : 0;
    const fallbackEntries: Array<{ index: number; config: AgentExecConfig }> = [];

    for (const entry of runnableEntries) {
      const resultType = resolveAgentResultType(entry.config);
      const block = extractBatchResultBlock(response.content, entry.config.type);
      if (block === null) {
        fallbackEntries.push({ index: entry.index, config: entry.config });
        continue;
      }

      const parsed = parseAgentResponse(entry.config, resultType, block, context);
      if (!parsed.ok) {
        fallbackEntries.push({ index: entry.index, config: entry.config });
        continue;
      }

      resultsByIndex.set(entry.index, {
        agentId: entry.config.id,
        agentType: entry.config.type,
        type: resultType,
        data: parsed.data,
        tokensUsed: perAgentTokens,
        durationMs: batchDuration,
        success: true,
        error: null,
      });
    }

    if (fallbackEntries.length > 0) {
      if (context.signal?.aborted) {
        for (const entry of fallbackEntries) {
          resultsByIndex.set(entry.index, {
            agentId: entry.config.id,
            agentType: entry.config.type,
            type: resolveAgentResultType(entry.config),
            data: null,
            tokensUsed: 0,
            durationMs: Date.now() - startTime,
            success: false,
            error: "Aborted before individual fallback",
          });
        }
      } else {
        debug.warn(
          `[agent-batch] falling back to individual execution for: ${fallbackEntries.map((entry) => entry.config.type).join(", ")}`,
        );
        const fallbackResults = await Promise.all(
          fallbackEntries.map((entry) =>
            executeAgent(entry.config, context, provider, model, entry.config.toolContext),
          ),
        );
        for (let i = 0; i < fallbackEntries.length; i += 1) {
          resultsByIndex.set(fallbackEntries[i]!.index, fallbackResults[i]!);
        }
      }
    }

    const orderedResults = batchConfigs.map((_, index) => resultsByIndex.get(index)!);
    debug.emit({
      level: "debug",
      phase: runnableEntries[0]!.config.phase,
      message: `Completed agent batch (${agentTypes.join(", ")})`,
      results: orderedResults,
    });
    return orderedResults;
  } catch (error) {
    const message = formatErrorMessage(error);
    debug.error(`[agent-batch] batch execution failed`, message);
    const durationMs = Date.now() - startTime;
    for (const entry of runnableEntries) {
      resultsByIndex.set(entry.index, {
        agentId: entry.config.id,
        agentType: entry.config.type,
        type: resolveAgentResultType(entry.config),
        data: null,
        tokensUsed: 0,
        durationMs,
        success: false,
        error: message,
      });
    }
    return batchConfigs.map((_, index) => resultsByIndex.get(index)!);
  }
}

export async function executeAgentBatch(
  configs: AgentExecConfig[],
  context: AgentContext,
  provider: BaseLLMProvider,
  model: string,
): Promise<AgentResult[]> {
  if (configs.length === 0) return [];
  if (configs.length === 1) {
    const only = configs[0]!;
    return [await executeAgent(only, context, provider, model, only.toolContext)];
  }

  const individualEntries: Array<{ index: number; config: AgentExecConfig }> = [];
  const batchEntries: Array<{ index: number; config: AgentExecConfig }> = [];

  for (let i = 0; i < configs.length; i += 1) {
    const config = configs[i]!;
    if (shouldRunAgentIndividually(config)) {
      individualEntries.push({ index: i, config });
    } else {
      batchEntries.push({ index: i, config });
    }
  }

  const results = new Array<AgentResult>(configs.length);

  const individualPromise = Promise.all(
    individualEntries.map(async ({ index, config }) => {
      results[index] = await executeAgent(config, context, provider, model, config.toolContext);
    }),
  );

  const batchPromise =
    batchEntries.length === 0
      ? Promise.resolve()
      : batchEntries.length === 1
        ? (async () => {
            const only = batchEntries[0]!;
            results[only.index] = await executeAgent(only.config, context, provider, model, only.config.toolContext);
          })()
        : (async () => {
            const batchResults = await runCombinedBatch(
              batchEntries.map((entry) => entry.config),
              context,
              provider,
              model,
            );
            for (let i = 0; i < batchEntries.length; i += 1) {
              results[batchEntries[i]!.index] = batchResults[i]!;
            }
          })();

  await Promise.all([individualPromise, batchPromise]);
  return results;
}
