import type { AgentContext, AgentResult } from "../../contracts/types/agent";
import type { BaseLLMProvider } from "../../generation-core/llm/base-provider";
import { createAgentRuntimeDebug } from "../debug";
import { executeAgent, type AgentExecConfig } from "../executor/agent-executor";

const DEFAULT_SOURCE_CONTEXT_BUDGET = 6000;
const NO_RELEVANT_INFO_MARKER = "no relevant information found.";
const MIN_CONSOLIDATION_LINE_LENGTH = 12;

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function normalizeContextBudget(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  return DEFAULT_SOURCE_CONTEXT_BUDGET;
}

function splitSourceIntoChunks(text: string, contextBudget: number): string[] {
  const paragraphs = text
    .split(/\n\n+/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  if (paragraphs.length <= 1) {
    return [text];
  }

  const chunks: string[] = [];
  let currentParts: string[] = [];
  let currentLength = 0;

  for (const paragraph of paragraphs) {
    const candidateLength = currentParts.length > 0 ? currentLength + 2 + paragraph.length : paragraph.length;
    if (currentParts.length > 0 && Math.ceil(candidateLength / 4) > contextBudget) {
      chunks.push(currentParts.join("\n\n"));
      currentParts = [paragraph];
      currentLength = paragraph.length;
    } else {
      currentParts.push(paragraph);
      currentLength = candidateLength;
    }
  }

  if (currentParts.length > 0) {
    chunks.push(currentParts.join("\n\n"));
  }

  return chunks.length > 0 ? chunks : [text];
}

function extractResultText(result: AgentResult): string {
  if (!result.success) {
    return "";
  }
  const data = result.data as { text?: unknown } | null | undefined;
  if (data && typeof data.text === "string") {
    return data.text.trim();
  }
  if (typeof result.data === "string") {
    return result.data.trim();
  }
  return "";
}

function isRelevantExtraction(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) {
    return false;
  }
  const normalized = trimmed.toLowerCase();
  return normalized !== NO_RELEVANT_INFO_MARKER && normalized !== "no relevant information found";
}

function mergeExtractionsSafely(extractions: string[], totalChunks: number): string {
  if (extractions.length === 0) {
    return "";
  }
  if (extractions.length < totalChunks) {
    return extractions.join("\n\n");
  }

  const consolidated = extractions[extractions.length - 1]!;
  const priorExtractions = extractions.slice(0, -1);
  const consolidatedLower = consolidated.toLowerCase();

  const priorContentLines = priorExtractions.flatMap((extraction) =>
    extraction
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length >= MIN_CONSOLIDATION_LINE_LENGTH),
  );

  const isSuperset = priorContentLines.every((line) => consolidatedLower.includes(line.toLowerCase()));
  if (isSuperset) {
    return consolidated;
  }

  const seen = new Set<string>();
  const deduplicated: string[] = [];
  for (const item of [consolidated, ...priorExtractions]) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduplicated.push(trimmed);
  }
  return deduplicated.join("\n\n");
}

export async function executeKnowledgeRetrieval(
  config: AgentExecConfig,
  baseContext: AgentContext,
  provider: BaseLLMProvider,
  model: string,
  sourceMaterial: string,
): Promise<AgentResult> {
  const trimmed = sourceMaterial.trim();
  if (!trimmed) {
    return {
      agentId: config.id,
      agentType: config.type,
      type: "context_injection",
      data: { text: "" },
      tokensUsed: 0,
      durationMs: 0,
      success: true,
      error: null,
    };
  }

  const contextBudget = normalizeContextBudget(config.settings.sourceContextBudget);
  if (estimateTokens(trimmed) <= contextBudget) {
    const singlePassContext: AgentContext = {
      ...baseContext,
      memory: {
        ...baseContext.memory,
        _sourceMaterial: trimmed,
      },
    };
    return executeAgent(config, singlePassContext, provider, model, config.toolContext);
  }

  const debug = createAgentRuntimeDebug(baseContext);
  const chunks = splitSourceIntoChunks(trimmed, contextBudget);
  const extractions: string[] = [];
  let totalTokens = 0;
  let totalDurationMs = 0;
  let anySucceeded = false;
  let lastError: string | null = null;

  for (let index = 0; index < chunks.length; index += 1) {
    const isLastChunk = index === chunks.length - 1;
    const chunkMemory: Record<string, unknown> = {
      ...baseContext.memory,
      _sourceMaterial: chunks[index],
      _chunkInfo: { current: index + 1, total: chunks.length },
    };
    if (isLastChunk && extractions.length > 0) {
      chunkMemory._previousExtractions = extractions.join("\n\n");
    }

    const chunkContext: AgentContext = {
      ...baseContext,
      memory: chunkMemory,
    };

    const chunkResult = await executeAgent(config, chunkContext, provider, model, config.toolContext);
    totalTokens += chunkResult.tokensUsed;
    totalDurationMs += chunkResult.durationMs;

    if (!chunkResult.success) {
      lastError = chunkResult.error ?? "Knowledge retrieval chunk failed.";
      debug.warn(`[knowledge-retrieval] Chunk ${index + 1}/${chunks.length} failed:`, lastError);
      if (baseContext.signal?.aborted) {
        return {
          agentId: config.id,
          agentType: config.type,
          type: "context_injection",
          data: null,
          tokensUsed: totalTokens,
          durationMs: totalDurationMs,
          success: false,
          error: lastError,
        };
      }
      continue;
    }

    anySucceeded = true;
    const extractedText = extractResultText(chunkResult);
    if (isRelevantExtraction(extractedText)) {
      extractions.push(extractedText);
    }
  }

  if (!anySucceeded && lastError !== null) {
    return {
      agentId: config.id,
      agentType: config.type,
      type: "context_injection",
      data: null,
      tokensUsed: totalTokens,
      durationMs: totalDurationMs,
      success: false,
      error: lastError,
    };
  }

  const finalText = mergeExtractionsSafely(extractions, chunks.length);
  return {
    agentId: config.id,
    agentType: config.type,
    type: "context_injection",
    data: { text: finalText },
    tokensUsed: totalTokens,
    durationMs: totalDurationMs,
    success: true,
    error: null,
  };
}
