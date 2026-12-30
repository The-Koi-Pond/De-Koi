import { BUILT_IN_AGENT_IDS } from "../../contracts/types/agent";

export interface AgentCostInput {
  type: string;
  phase: string;
  connectionId: string | null;
  promptTemplate: string;
}

export interface AgentLoadCost {
  instructionTokens: number;
  extraCalls: number;
  level: "normal" | "high";
}

export const AGENT_COST_HIGH_CALLS = 4;
export const AGENT_COST_HIGH_TOKENS = 4000;

export function estimateAgentLoadCost(
  enabled: readonly AgentCostInput[],
  defaultConnectionId?: string | null,
): AgentLoadCost {
  let instructionTokens = 0;
  const callBatches = new Set<string>();

  for (const agent of enabled) {
    instructionTokens += Math.ceil(agent.promptTemplate.length / 4);
    if (agent.type === BUILT_IN_AGENT_IDS.HTML) continue;
    const connectionKey = agent.connectionId ?? defaultConnectionId ?? "default";
    callBatches.add(`${agent.phase}::${connectionKey}`);
  }

  const extraCalls = callBatches.size;
  const level: AgentLoadCost["level"] =
    extraCalls >= AGENT_COST_HIGH_CALLS || instructionTokens >= AGENT_COST_HIGH_TOKENS ? "high" : "normal";

  return {
    instructionTokens,
    extraCalls,
    level,
  };
}
