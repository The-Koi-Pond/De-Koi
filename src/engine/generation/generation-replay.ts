import {
  GENERATION_GUIDE_SOURCES,
  stripGenerationGuideInstruction,
  type GenerationGuideSource,
} from "../shared/text/generation-guide";
import { isRecord, parseRecord, readString } from "./runtime-records";
import type { AgentInjectionOverride } from "./start-generation-input";

const GENERATION_GUIDE_SOURCE_SET = new Set<string>(GENERATION_GUIDE_SOURCES);
const EXCLUDED_CACHED_INJECTION_AGENT_TYPES = new Set([
  "narrative-craft",
  "prose-guardian",
  "director",
  "secret-plot-driver",
]);

export interface GenerationReplay {
  impersonate?: true;
  userMessage?: string | null;
  generationGuide?: string | null;
  generationGuideSource?: GenerationGuideSource | null;
  impersonatePresetId?: string | null;
  impersonateConnectionId?: string | null;
  impersonateBlockAgents?: boolean;
  impersonatePromptTemplate?: string | null;
}

export interface GenerationReplayInput {
  userMessage?: string | null;
  generationGuide?: string | null;
  generationGuideSource?: GenerationGuideSource | null;
  impersonate?: boolean;
  impersonatePresetId?: string | null;
  impersonateConnectionId?: string | null;
  impersonateBlockAgents?: boolean;
  impersonatePromptTemplate?: string | null;
  agentInjectionOverrides?: AgentInjectionOverride[];
}

function normalizeGenerationGuideSource(value: unknown): GenerationGuideSource | null {
  const source = readString(value).trim();
  return GENERATION_GUIDE_SOURCE_SET.has(source) ? (source as GenerationGuideSource) : null;
}

export function applyCachedContextInjectionsToRegenerateInput(
  input: GenerationReplayInput | Record<string, unknown>,
  contextInjections: unknown,
): boolean {
  if (Array.isArray(input.agentInjectionOverrides) && input.agentInjectionOverrides.length > 0) {
    return false;
  }
  if (!Array.isArray(contextInjections) || contextInjections.length === 0) {
    return false;
  }

  const overrides: AgentInjectionOverride[] = [];
  for (const entry of contextInjections) {
    if (!isRecord(entry)) continue;
    const agentType = readString(entry.agentType).trim();
    const text = readString(entry.text).trim();
    if (!agentType || !text || EXCLUDED_CACHED_INJECTION_AGENT_TYPES.has(agentType)) continue;
    const agentName = readString(entry.agentName).trim();
    overrides.push(agentName ? { agentType, agentName, text } : { agentType, text });
  }

  if (overrides.length === 0) return false;
  input.agentInjectionOverrides = overrides;
  return true;
}

export function normalizeGenerationReplay(value: unknown): GenerationReplay | null {
  const raw = parseRecord(value);
  const replay: GenerationReplay = {};

  const generationGuide = readString(raw.generationGuide).trim();
  const generationGuideSource = normalizeGenerationGuideSource(raw.generationGuideSource);
  if (generationGuide) {
    replay.generationGuide = generationGuide;
    if (generationGuideSource) {
      replay.generationGuideSource = generationGuideSource;
    }
  }

  if (raw.impersonate === true) {
    replay.impersonate = true;
    const userMessage = readString(raw.userMessage).trim();
    if (userMessage) replay.userMessage = userMessage;
    const impersonatePresetId = readString(raw.impersonatePresetId).trim();
    if (impersonatePresetId) replay.impersonatePresetId = impersonatePresetId;
    const impersonateConnectionId = readString(raw.impersonateConnectionId).trim();
    if (impersonateConnectionId) replay.impersonateConnectionId = impersonateConnectionId;
    if (typeof raw.impersonateBlockAgents === "boolean") {
      replay.impersonateBlockAgents = raw.impersonateBlockAgents;
    }
    const impersonatePromptTemplate = readString(raw.impersonatePromptTemplate).trim();
    if (impersonatePromptTemplate) replay.impersonatePromptTemplate = impersonatePromptTemplate;
  }

  return Object.keys(replay).length > 0 ? replay : null;
}

export function buildGenerationReplay(input: GenerationReplayInput | null | undefined): GenerationReplay | null {
  return normalizeGenerationReplay(input);
}

export function applyGenerationReplayToRegenerateInput(
  input: GenerationReplayInput | Record<string, unknown>,
  replay: GenerationReplay | null | undefined,
): boolean {
  if (!replay) return false;
  let changed = false;

  if (replay.impersonate === true) {
    if (input.impersonate !== true) {
      input.impersonate = true;
      changed = true;
    }

    const explicitGuide = readString(input.generationGuide).trim();
    if (explicitGuide) {
      input.userMessage = stripGenerationGuideInstruction(explicitGuide);
      input.generationGuide = null;
      input.generationGuideSource = null;
      changed = true;
    } else if (!readString(input.userMessage).trim() && replay.userMessage) {
      input.userMessage = replay.userMessage;
      changed = true;
    }

    if (!readString(input.impersonatePresetId).trim() && replay.impersonatePresetId) {
      input.impersonatePresetId = replay.impersonatePresetId;
      changed = true;
    }
    if (!readString(input.impersonateConnectionId).trim() && replay.impersonateConnectionId) {
      input.impersonateConnectionId = replay.impersonateConnectionId;
      changed = true;
    }
    if (replay.impersonateBlockAgents === true && input.impersonateBlockAgents !== true) {
      input.impersonateBlockAgents = true;
      changed = true;
    }
    if (!readString(input.impersonatePromptTemplate).trim() && replay.impersonatePromptTemplate) {
      input.impersonatePromptTemplate = replay.impersonatePromptTemplate;
      changed = true;
    }

    return changed;
  }

  if (!readString(input.generationGuide).trim() && replay.generationGuide) {
    input.generationGuide = replay.generationGuide;
    input.generationGuideSource = replay.generationGuideSource ?? "guide";
    changed = true;
  }

  return changed;
}
