import type { AgentContext, AgentPhase, AgentResult, AgentResultType } from "../../contracts/types/agent";
import type { LorebookEntry } from "../../contracts/types/lorebook";
import type { BaseLLMProvider } from "../../generation-core/llm/base-provider";
import { createAgentRuntimeDebug } from "../debug";
import {
  executeAgent,
  executeAgentBatch,
  shouldRunAgentIndividually,
  type AgentExecConfig,
  type AgentToolContext,
} from "../executor/agent-executor";
import { executeKnowledgeRetrieval } from "../knowledge/knowledge-retrieval";
import { executeKnowledgeRouter, type KnowledgeRouterCandidateOptions } from "../knowledge/knowledge-router";

export interface ResolvedAgent extends AgentExecConfig {
  provider: BaseLLMProvider;
  model: string;
  maxParallelJobs: number;
  toolContext?: AgentToolContext;
  knowledgeSourceMaterial?: string;
  knowledgeRouterEntries?: LorebookEntry[];
  knowledgeRouterOptions?: KnowledgeRouterCandidateOptions;
}

export interface AgentInjection {
  agentType: string;
  agentName?: string;
  text: string;
}

export type AgentResultCallback = (result: AgentResult) => void;

interface PostGenerateOptions {
  signal?: AbortSignal;
  preGenInjections?: AgentInjection[];
  parallelResults?: AgentResult[];
  agentTypeFilter?: (agentType: string) => boolean;
}

interface ExecutionGroup {
  connectionKey: string;
  provider: BaseLLMProvider;
  model: string;
  maxParallelJobs: number;
  includePreGenInjections: boolean;
  includeParallelResults: boolean;
  agents: ResolvedAgent[];
}

const MIN_PARALLEL_JOBS = 1;
const MAX_PARALLEL_JOBS = 16;

function clampParallelJobs(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) {
    return MIN_PARALLEL_JOBS;
  }
  return Math.max(MIN_PARALLEL_JOBS, Math.min(MAX_PARALLEL_JOBS, Math.trunc(numeric)));
}

function getPostProcessingDataAccessKey(phase: AgentPhase, settings: Record<string, unknown>): string {
  if (phase !== "post_processing") {
    return "turn-data:off";
  }
  const includePre = settings.includePreGenInjections === true ? 1 : 0;
  const includeParallel = settings.includeParallelResults === true ? 1 : 0;
  return `pre:${includePre}:parallel:${includeParallel}`;
}

function requiresIndividualExecution(agent: ResolvedAgent): boolean {
  return (
    shouldRunAgentIndividually(agent) ||
    agent.type === "knowledge-retrieval" ||
    agent.type === "knowledge-router" ||
    Boolean(agent.toolContext?.tools.length)
  );
}

function buildExecutionGroups(phaseAgents: ResolvedAgent[], phase: AgentPhase): ExecutionGroup[] {
  const buckets = new Map<string, ExecutionGroup>();

  for (const agent of phaseAgents) {
    const connectionKey = agent.connectionId ?? "default";
    const maxParallelJobs = clampParallelJobs(agent.maxParallelJobs);
    const dataAccessKey = getPostProcessingDataAccessKey(phase, agent.settings);
    const bucketKey = `${connectionKey}\0${agent.model}\0${dataAccessKey}\0${maxParallelJobs}`;

    let bucket = buckets.get(bucketKey);
    if (!bucket) {
      bucket = {
        connectionKey,
        provider: agent.provider,
        model: agent.model,
        maxParallelJobs,
        includePreGenInjections: phase === "post_processing" && agent.settings.includePreGenInjections === true,
        includeParallelResults: phase === "post_processing" && agent.settings.includeParallelResults === true,
        agents: [],
      };
      buckets.set(bucketKey, bucket);
    }
    bucket.agents.push(agent);
  }

  const executionGroups: ExecutionGroup[] = [];

  for (const bucket of buckets.values()) {
    const individualAgents: ResolvedAgent[] = [];
    const batchableAgents: ResolvedAgent[] = [];

    for (const agent of bucket.agents) {
      if (requiresIndividualExecution(agent)) {
        individualAgents.push(agent);
      } else {
        batchableAgents.push(agent);
      }
    }

    if (individualAgents.length > 0) {
      if (batchableAgents.length > 0) {
        executionGroups.push({
          ...bucket,
          agents: batchableAgents,
        });
      }
      for (const individual of individualAgents) {
        executionGroups.push({
          ...bucket,
          agents: [individual],
        });
      }
      continue;
    }

    const chunkCount = Math.min(bucket.maxParallelJobs, batchableAgents.length);
    if (chunkCount <= 1) {
      executionGroups.push({
        ...bucket,
        agents: batchableAgents,
      });
      continue;
    }

    const chunks: ResolvedAgent[][] = Array.from({ length: chunkCount }, () => []);
    for (let index = 0; index < batchableAgents.length; index += 1) {
      chunks[index % chunkCount]!.push(batchableAgents[index]!);
    }
    for (const chunk of chunks) {
      if (chunk.length > 0) {
        executionGroups.push({
          ...bucket,
          agents: chunk,
        });
      }
    }
  }

  return executionGroups;
}

function buildGroupContext(phaseContext: AgentContext, phase: AgentPhase, group: ExecutionGroup): AgentContext {
  if (phase === "post_processing") {
    return {
      ...phaseContext,
      preGenInjections: group.includePreGenInjections ? phaseContext.preGenInjections : undefined,
      parallelResults: group.includeParallelResults ? phaseContext.parallelResults : undefined,
    };
  }
  return {
    ...phaseContext,
    preGenInjections: undefined,
    parallelResults: undefined,
  };
}

function fallbackResultType(agent: ResolvedAgent): AgentResultType {
  const configured = agent.settings.resultType;
  if (typeof configured === "string" && configured.trim().length > 0) {
    return configured as AgentResultType;
  }
  return "context_injection";
}

function extractInjectionText(result: AgentResult): string {
  const data = result.data as { text?: unknown } | null | undefined;
  if (data && typeof data.text === "string") {
    return data.text.trim();
  }
  if (typeof result.data === "string") {
    return result.data.trim();
  }
  return "";
}

async function runWithConcurrencyCap(
  groups: ExecutionGroup[],
  concurrencyCap: number,
  execute: (group: ExecutionGroup) => Promise<AgentResult[]>,
): Promise<AgentResult[]> {
  if (groups.length === 0) {
    return [];
  }
  const workerCount = Math.max(1, Math.min(concurrencyCap, groups.length));
  const outputs: AgentResult[][] = new Array(groups.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < groups.length) {
      const index = cursor;
      cursor += 1;
      outputs[index] = await execute(groups[index]!);
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return outputs.flat();
}

export function createAgentPipeline(
  agents: ResolvedAgent[],
  baseContext: AgentContext,
  onResult?: AgentResultCallback,
) {
  const debug = createAgentRuntimeDebug(baseContext);
  const allResults: AgentResult[] = [];
  let preGenerationInjections: AgentInjection[] = baseContext.preGenInjections ? [...baseContext.preGenInjections] : [];
  let parallelPhaseResults: AgentResult[] = baseContext.parallelResults ? [...baseContext.parallelResults] : [];

  function recordResult(result: AgentResult): void {
    allResults.push(result);
    if (!onResult) {
      return;
    }
    try {
      onResult(result);
    } catch (error) {
      debug.warn(`[agent-pipeline] onResult callback threw for ${result.agentType}:`, error);
    }
  }

  async function executeGroup(
    group: ExecutionGroup,
    phase: AgentPhase,
    phaseContext: AgentContext,
  ): Promise<AgentResult[]> {
    const startTime = Date.now();
    const groupContext = buildGroupContext(phaseContext, phase, group);

    try {
      let groupResults: AgentResult[];
      if (group.agents.length === 1) {
        const agent = group.agents[0]!;
        let singleResult: AgentResult;
        if (agent.type === "knowledge-retrieval") {
          singleResult = await executeKnowledgeRetrieval(
            agent,
            groupContext,
            agent.provider,
            agent.model,
            agent.knowledgeSourceMaterial ?? "",
          );
        } else if (agent.type === "knowledge-router") {
          singleResult = await executeKnowledgeRouter(
            agent,
            groupContext,
            agent.provider,
            agent.model,
            agent.knowledgeRouterEntries ?? [],
            agent.knowledgeRouterOptions,
          );
        } else {
          singleResult = await executeAgent(agent, groupContext, agent.provider, agent.model, agent.toolContext);
        }
        groupResults = [singleResult];
      } else {
        groupResults = await executeAgentBatch(group.agents, groupContext, group.provider, group.model);
      }

      for (const result of groupResults) {
        recordResult(result);
      }
      return groupResults;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      debug.warn(`[agent-pipeline] Group execution failed in phase ${phase}:`, errorMessage);
      const errorResults: AgentResult[] = group.agents.map((agent) => ({
        agentId: agent.id,
        agentType: agent.type,
        type: fallbackResultType(agent),
        data: null,
        tokensUsed: 0,
        durationMs: Date.now() - startTime,
        success: false,
        error: errorMessage,
      }));
      for (const result of errorResults) {
        recordResult(result);
      }
      return errorResults;
    }
  }

  async function runPhase(
    phase: AgentPhase,
    phaseContext: AgentContext,
    agentTypeFilter?: (agentType: string) => boolean,
  ): Promise<AgentResult[]> {
    const phaseAgents = agents.filter(
      (agent) => agent.phase === phase && (!agentTypeFilter || agentTypeFilter(agent.type)),
    );
    if (phaseAgents.length === 0) {
      return [];
    }

    const groups = buildExecutionGroups(phaseAgents, phase);
    const groupsByConnection = new Map<string, ExecutionGroup[]>();
    for (const group of groups) {
      const existing = groupsByConnection.get(group.connectionKey);
      if (existing) {
        existing.push(group);
      } else {
        groupsByConnection.set(group.connectionKey, [group]);
      }
    }

    const connectionRuns = Array.from(groupsByConnection.values()).map((connectionGroups) => {
      const concurrencyCap = connectionGroups.reduce(
        (max, group) => Math.max(max, group.maxParallelJobs),
        MIN_PARALLEL_JOBS,
      );
      return runWithConcurrencyCap(connectionGroups, concurrencyCap, (group) =>
        executeGroup(group, phase, phaseContext),
      );
    });

    const settled = await Promise.all(connectionRuns);
    return settled.flat();
  }

  return {
    async preGenerate(agentTypeFilter?: (agentType: string) => boolean): Promise<AgentInjection[]> {
      const phaseResults = await runPhase("pre_generation", baseContext, agentTypeFilter);
      const injections: AgentInjection[] = [];

      for (const result of phaseResults) {
        if (!result.success) continue;
        if (result.type !== "context_injection" && result.type !== "director_event") continue;
        const text = extractInjectionText(result);
        if (!text) continue;
        const matchedAgent =
          agents.find((agent) => agent.id === result.agentId) ??
          agents.find((agent) => agent.type === result.agentType);
        injections.push({
          agentType: result.agentType,
          ...(matchedAgent?.name ? { agentName: matchedAgent.name } : {}),
          text,
        });
      }

      preGenerationInjections = injections;
      return injections;
    },

    async runParallel(): Promise<AgentResult[]> {
      const phaseResults = await runPhase("parallel", baseContext);
      parallelPhaseResults = phaseResults;
      return phaseResults;
    },

    async postGenerate(mainResponse: string, options?: PostGenerateOptions): Promise<AgentResult[]> {
      const phaseContext: AgentContext = {
        ...baseContext,
        mainResponse,
        signal: options?.signal ?? baseContext.signal,
        preGenInjections: options?.preGenInjections ?? preGenerationInjections,
        parallelResults: options?.parallelResults ?? parallelPhaseResults,
      };
      return runPhase("post_processing", phaseContext, options?.agentTypeFilter);
    },

    get results(): AgentResult[] {
      return allResults;
    },
  };
}
