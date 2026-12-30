import { BUILT_IN_AGENTS, DEFAULT_AGENT_TOOLS, getDefaultBuiltInAgentSettings } from "../contracts/types/agent";
import { readString, type JsonRecord } from "./runtime-records";

export const BUILT_IN_AGENT_TYPES = new Set(BUILT_IN_AGENTS.map((agent) => agent.id));

export function builtInAgentType(agent: { type?: unknown; agentType?: unknown } | null | undefined): string {
  const primary = readString(agent?.type).trim();
  if (primary) return primary;
  return readString(agent?.agentType).trim();
}

export function isBuiltInAgent(agent: { type?: unknown; agentType?: unknown } | null | undefined): boolean {
  return BUILT_IN_AGENT_TYPES.has(builtInAgentType(agent));
}

export function buildBuiltInAgentFallback(
  type: string,
  { allowDisabled = false }: { allowDisabled?: boolean } = {},
): JsonRecord | null {
  const normalizedType = type.trim();
  const meta = BUILT_IN_AGENTS.find((agent) => agent.id === normalizedType);
  if (!meta) return null;
  if (!meta.enabledByDefault && !allowDisabled) return null;
  return {
    id: `builtin:${normalizedType}`,
    type: normalizedType,
    name: meta.name,
    description: meta.description,
    enabled: true,
    phase: meta.phase,
    connectionId: null,
    promptTemplate: "",
    settings: {
      ...getDefaultBuiltInAgentSettings(normalizedType),
      enabledTools: [...(DEFAULT_AGENT_TOOLS[normalizedType] ?? [])],
    },
  };
}
