import {
  createAgentConfigSchema,
  type CreateAgentConfigInput,
} from "../../../../engine/contracts/schemas/agent.schema";
import { isRecord, parseRecord } from "../../../../engine/generation/runtime-records";
import { agentCreditLabel, agentEnabledFlag, type AgentConfigRow } from "../hooks/use-agents";

export const AGENT_FOLDER_EXPORT_KIND = "marinara.agent-folder";
export const AGENT_MANIFEST_KIND = "marinara.agent";

const CUSTOM_AGENT_TYPE_PATTERN = /^custom-[a-z0-9][a-z0-9-]*$/;

const PHASE_ALIASES: Record<string, string> = {
  pre: "pre_generation",
  before_generation: "pre_generation",
  pre_generation: "pre_generation",
  during_generation: "parallel",
  parallel: "parallel",
  post: "post_processing",
  after_generation: "post_processing",
  post_processing: "post_processing",
};

function slugifySegment(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function randomUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createCustomAgentType(name: string): string {
  const slug = slugifySegment(name) || "agent";
  return `custom-${slug}-${randomUuid()}`;
}

export function agentExportFilename(agent: Pick<AgentConfigRow, "name" | "type">): string {
  const nameSlug = slugifySegment(agent.name || "agent") || "agent";
  const typeSlug = slugifySegment(agent.type || "custom-agent") || "custom-agent";
  return `${nameSlug}-${typeSlug}.json`;
}

function normalizePhase(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const normalized = value.trim().toLowerCase();
  return PHASE_ALIASES[normalized] ?? value;
}

interface AgentExportManifest {
  kind: typeof AGENT_MANIFEST_KIND;
  version: 1;
  config: CreateAgentConfigInput;
}

interface AgentFolderExportEnvelope {
  kind: typeof AGENT_FOLDER_EXPORT_KIND;
  version: 1;
  exportedAt: string;
  folderName: "Agents";
  agents: Array<{
    path: string;
    manifest: AgentExportManifest;
  }>;
}

export function buildAgentExportEnvelope(
  agent: AgentConfigRow,
  exportedAt: string = new Date().toISOString(),
): AgentFolderExportEnvelope {
  const rawType = typeof agent.type === "string" ? agent.type.trim() : "";
  if (!CUSTOM_AGENT_TYPE_PATTERN.test(rawType)) {
    throw new Error(`Only custom agent types can be exported. Received "${agent.type}".`);
  }

  const settings = parseRecord(agent.settings);
  const resultType =
    typeof agent.resultType === "string" && agent.resultType.trim()
      ? agent.resultType.trim()
      : typeof settings.resultType === "string" && settings.resultType.trim()
        ? settings.resultType.trim()
        : undefined;

  const config = createAgentConfigSchema.parse({
    type: rawType,
    name: agent.name,
    description: agent.description ?? "",
    credit: agent.credit ?? "",
    imagePath: null,
    phase: agent.phase,
    enabled: agentEnabledFlag(agent.enabled, true),
    connectionId: null,
    promptTemplate: agent.promptTemplate ?? "",
    settings,
    ...(resultType ? { resultType } : {}),
  });

  return {
    kind: AGENT_FOLDER_EXPORT_KIND,
    version: 1,
    exportedAt,
    folderName: "Agents",
    agents: [
      {
        path: `Agents/${config.type}/manifest.json`,
        manifest: {
          kind: AGENT_MANIFEST_KIND,
          version: 1,
          config,
        },
      },
    ],
  };
}

function extractRawConfigs(value: unknown): Record<string, unknown>[] {
  if (!isRecord(value)) {
    throw new Error("Agent import file must be a JSON object.");
  }

  if (value.kind === AGENT_FOLDER_EXPORT_KIND) {
    if (value.version !== 1) {
      throw new Error(`Unsupported agent folder export version: ${String(value.version)}.`);
    }
    if (!Array.isArray(value.agents) || value.agents.length === 0) {
      throw new Error("Agent folder export does not contain any agents.");
    }
    return value.agents.map((entry, index) => {
      if (!isRecord(entry) || !isRecord(entry.manifest)) {
        throw new Error(`Invalid agent manifest entry at index ${index}.`);
      }
      const manifest = entry.manifest;
      if (manifest.kind !== AGENT_MANIFEST_KIND || manifest.version !== 1 || !isRecord(manifest.config)) {
        throw new Error(`Invalid agent manifest at index ${index}.`);
      }
      return manifest.config;
    });
  }

  if (value.kind === AGENT_MANIFEST_KIND) {
    if (value.version !== 1 || !isRecord(value.config)) {
      throw new Error("Invalid agent manifest.");
    }
    return [value.config];
  }

  if ("config" in value && isRecord(value.config)) {
    return [value.config];
  }

  return [value];
}

function normalizeSingleAgentConfig(raw: Record<string, unknown>, usedTypes: Set<string>): CreateAgentConfigInput {
  const rawType = typeof raw.type === "string" ? raw.type.trim() : "";
  if (!CUSTOM_AGENT_TYPE_PATTERN.test(rawType)) {
    throw new Error(`Agent type "${rawType}" is not a valid exported custom agent type.`);
  }
  if (usedTypes.has(rawType)) {
    throw new Error(`Agent type "${rawType}" already exists.`);
  }

  const settings = parseRecord(raw.settings);
  const resultType =
    typeof raw.resultType === "string" && raw.resultType.trim()
      ? raw.resultType.trim()
      : typeof settings.resultType === "string" && settings.resultType.trim()
        ? settings.resultType.trim()
        : undefined;

  const parsed = createAgentConfigSchema.parse({
    type: rawType,
    name: raw.name,
    description: typeof raw.description === "string" ? raw.description : "",
    credit: agentCreditLabel(raw.credit),
    imagePath: null,
    phase: normalizePhase(raw.phase),
    enabled: agentEnabledFlag(raw.enabled, true),
    connectionId: null,
    promptTemplate: typeof raw.promptTemplate === "string" ? raw.promptTemplate : "",
    settings,
    ...(resultType ? { resultType } : {}),
  });

  usedTypes.add(parsed.type);
  return parsed;
}

export function normalizeAgentImportPayloads(value: unknown, existingTypes?: Set<string>): CreateAgentConfigInput[] {
  const rawConfigs = extractRawConfigs(value);
  const workingTypes = new Set<string>(existingTypes);
  const normalized = rawConfigs.map((config) => normalizeSingleAgentConfig(config, workingTypes));

  if (existingTypes) {
    for (const payload of normalized) {
      existingTypes.add(payload.type);
    }
  }
  return normalized;
}

export function normalizeAgentImportPayload(value: unknown, existingTypes?: Set<string>): CreateAgentConfigInput {
  const rawConfigs = extractRawConfigs(value);
  if (rawConfigs.length !== 1) {
    throw new Error(`Expected a single agent manifest but found ${rawConfigs.length}.`);
  }
  const workingTypes = new Set<string>(existingTypes);
  const payload = normalizeSingleAgentConfig(rawConfigs[0]!, workingTypes);
  existingTypes?.add(payload.type);
  return payload;
}
