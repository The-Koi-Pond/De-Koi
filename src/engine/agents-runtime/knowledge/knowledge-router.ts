import type { AgentContext, AgentResult } from "../../contracts/types/agent";
import type { LorebookEntry } from "../../contracts/types/lorebook";
import type { BaseLLMProvider } from "../../generation-core/llm/base-provider";
import {
  semanticShortlistLorebookEntries,
  type LorebookEmbeddingOptions,
} from "../../generation-core/lorebooks/embeddings";
import {
  scanForActivatedEntries,
  type ScanMessage,
  type ScanOptions,
} from "../../generation-core/lorebooks/keyword-scanner";
import { createAgentRuntimeDebug } from "../debug";
import { executeAgent, type AgentExecConfig } from "../executor/agent-executor";
import { stripAvatarPathsReplacer } from "../strip-avatar-paths";

export interface KnowledgeRouterCandidateOptions extends LorebookEmbeddingOptions {
  semanticTopK?: unknown;
  scanMessages?: ScanMessage[];
  scanOptions?: Pick<
    ScanOptions,
    | "gameState"
    | "activeCharacterIds"
    | "activeCharacterTags"
    | "generationTriggers"
    | "additionalMatchingSourceText"
    | "random"
  >;
  activatedEntries?: LorebookEntry[];
  keywordScanEntries?: LorebookEntry[];
}

const DEFAULT_SEMANTIC_TOP_K = 40;
const MAX_ROUTER_CANDIDATES = 400;
const MAX_ROUTER_SUMMARY_CHARS = 60 * 4;
const MAX_CATALOG_KEYS = 3;
const RECENT_MESSAGES_FOR_QUERY = 10;

function normalizePositiveInteger(value: unknown, fallback: number): number {
  const numeric = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(numeric) && numeric > 0 ? Math.trunc(numeric) : fallback;
}

function mergeUniqueEntries(...groups: LorebookEntry[][]): LorebookEntry[] {
  const seen = new Set<string>();
  const merged: LorebookEntry[] = [];
  for (const group of groups) {
    for (const entry of group) {
      if (!entry || !entry.id || seen.has(entry.id)) {
        continue;
      }
      seen.add(entry.id);
      merged.push(entry);
    }
  }
  return merged;
}

function buildSemanticQuery(context: AgentContext): string {
  const parts: string[] = [];
  if (context.chatSummary?.trim()) {
    parts.push(context.chatSummary.trim());
  }

  const recentMessages = context.recentMessages.slice(-RECENT_MESSAGES_FOR_QUERY);
  for (const message of recentMessages) {
    const content = message.content?.trim();
    if (content) {
      parts.push(`${message.role}: ${content}`);
    }
  }

  if (context.gameState) {
    try {
      const serialized = JSON.stringify(context.gameState, stripAvatarPathsReplacer);
      if (serialized && serialized !== "{}") {
        parts.push(serialized);
      }
    } catch {
      // Skip non-serializable tracker state in semantic query construction.
    }
  }

  return parts.join("\n\n");
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function summarizeEntry(entry: LorebookEntry): string {
  const description = entry.description?.trim();
  if (description) {
    return description;
  }
  const content = entry.content?.trim();
  if (content) {
    return content.slice(0, MAX_ROUTER_SUMMARY_CHARS).trim();
  }
  return "(no description)";
}

function buildEntryCatalog(entries: LorebookEntry[]): string {
  return entries
    .map((entry) => {
      const keys = Array.isArray(entry.keys)
        ? entry.keys
            .filter((key): key is string => typeof key === "string" && key.trim().length > 0)
            .slice(0, MAX_CATALOG_KEYS)
            .join(", ")
        : "";
      const summary = summarizeEntry(entry);
      return `<entry id="${escapeXml(entry.id)}" name="${escapeXml(entry.name)}" keys="${escapeXml(keys)}">${escapeXml(summary)}</entry>`;
    })
    .join("\n");
}

function extractEntryIdsFromObject(parsed: unknown): string[] | null {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const entryIds = (parsed as { entryIds?: unknown }).entryIds;
  if (!Array.isArray(entryIds)) {
    return null;
  }
  return entryIds.filter((value): value is string => typeof value === "string");
}

function tryParseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseSelectedEntryIds(data: unknown): string[] {
  const direct = extractEntryIdsFromObject(data);
  if (direct) {
    return direct;
  }

  let rawText = "";
  if (typeof data === "string") {
    rawText = data;
  } else if (data && typeof data === "object" && typeof (data as { text?: unknown }).text === "string") {
    rawText = (data as { text: string }).text;
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    return [];
  }

  const candidatesToParse: string[] = [trimmed];

  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = fenceRegex.exec(trimmed)) !== null) {
    const inner = fenceMatch[1]?.trim();
    if (inner) {
      candidatesToParse.push(inner);
    }
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidatesToParse.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidatesToParse) {
    const ids = extractEntryIdsFromObject(tryParseJson(candidate));
    if (ids) {
      return ids;
    }
  }

  for (let start = 0; start < trimmed.length; start += 1) {
    if (trimmed[start] !== "{") continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let end = start; end < trimmed.length; end += 1) {
      const ch = trimmed[end]!;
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
      } else if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          const ids = extractEntryIdsFromObject(tryParseJson(trimmed.slice(start, end + 1)));
          if (ids) {
            return ids;
          }
          break;
        }
      }
    }
  }

  return [];
}

async function prepareCandidateEntries(
  config: AgentExecConfig,
  baseContext: AgentContext,
  entries: LorebookEntry[],
  options: KnowledgeRouterCandidateOptions,
  debug: ReturnType<typeof createAgentRuntimeDebug>,
): Promise<LorebookEntry[]> {
  const preActivated = options.activatedEntries ?? [];
  const entriesToScan =
    options.keywordScanEntries !== undefined
      ? options.keywordScanEntries
      : options.activatedEntries !== undefined
        ? []
        : entries;

  let keywordScanned: LorebookEntry[] = [];
  if (entriesToScan.length > 0) {
    const scanMessages: ScanMessage[] =
      options.scanMessages ??
      baseContext.recentMessages.map((message) => ({
        role: message.role,
        content: message.content,
      }));
    const scanOptions: ScanOptions = {
      ...options.scanOptions,
      gameState: options.scanOptions?.gameState ?? (baseContext.gameState as ScanOptions["gameState"]),
      scanDepth: 0,
      ignoreTiming: true,
    };

    try {
      const activated = await scanForActivatedEntries(scanMessages, entriesToScan, scanOptions);
      keywordScanned = activated.map((item) => item.entry);
    } catch (error) {
      debug.warn("[knowledge-router] Keyword scan failed, continuing with available entries:", error);
    }
  }

  const keywordActivated = mergeUniqueEntries(preActivated, keywordScanned);
  const query = buildSemanticQuery(baseContext);
  const topK = normalizePositiveInteger(options.semanticTopK ?? config.settings.semanticTopK, DEFAULT_SEMANTIC_TOP_K);

  let semanticMatches: LorebookEntry[] | null = null;
  try {
    const shortlist = await semanticShortlistLorebookEntries(entries, query, {
      ...options,
      topK,
      localEmbedder: options.localEmbedder,
      embeddingSource: options.embeddingSource,
    });
    semanticMatches = shortlist ? shortlist.map((match) => match.entry) : null;
  } catch (error) {
    debug.warn("[knowledge-router] Semantic shortlist failed, falling back to candidate merge:", error);
    semanticMatches = null;
  }

  let candidates: LorebookEntry[];
  if (semanticMatches === null) {
    candidates = mergeUniqueEntries(preActivated, keywordScanned, entries);
  } else {
    const merged = mergeUniqueEntries(semanticMatches, keywordActivated);
    candidates = merged.length > 0 ? merged : mergeUniqueEntries(entries);
  }

  if (candidates.length > MAX_ROUTER_CANDIDATES) {
    const totalCandidates = candidates.length;
    candidates = candidates.slice(0, MAX_ROUTER_CANDIDATES);
    debug.warn(
      `[knowledge-router] Candidate catalog truncated from ${totalCandidates} to ${MAX_ROUTER_CANDIDATES} entries.`,
    );
    debug.emit({
      level: "warn",
      phase: "knowledge-router-truncated",
      message: `Truncated knowledge router candidates from ${totalCandidates} to ${MAX_ROUTER_CANDIDATES}.`,
      args: [{ totalCandidates, maxCandidates: MAX_ROUTER_CANDIDATES }],
    });
  }

  return candidates;
}

export async function executeKnowledgeRouter(
  config: AgentExecConfig,
  baseContext: AgentContext,
  provider: BaseLLMProvider,
  model: string,
  entries: LorebookEntry[],
  options: KnowledgeRouterCandidateOptions = {},
): Promise<AgentResult> {
  if (entries.length === 0) {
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

  const debug = createAgentRuntimeDebug(baseContext);
  const candidates = await prepareCandidateEntries(config, baseContext, entries, options, debug);
  const catalog = buildEntryCatalog(candidates);

  const routerContext: AgentContext = {
    ...baseContext,
    memory: {
      ...baseContext.memory,
      _routerCatalog: catalog,
    },
  };

  const result = await executeAgent(config, routerContext, provider, model, config.toolContext);
  if (!result.success) {
    debug.warn(`[knowledge-router] Agent execution failed: ${result.error ?? "unknown error"}`);
    debug.emit({
      level: "warn",
      phase: "knowledge-router",
      message: result.error ?? "Knowledge router execution failed.",
      results: [result],
    });
    return result;
  }

  const candidateById = new Map<string, LorebookEntry>(candidates.map((entry) => [entry.id, entry]));
  const rawSelectedIds = parseSelectedEntryIds(result.data);
  const seenIds = new Set<string>();
  const selectedEntries: LorebookEntry[] = [];

  for (const rawId of rawSelectedIds) {
    const id = rawId.trim();
    if (!id || seenIds.has(id)) {
      continue;
    }
    seenIds.add(id);
    const matched = candidateById.get(id);
    if (matched) {
      selectedEntries.push(matched);
    }
  }

  const formattedText = selectedEntries.map((entry) => `### ${entry.name}\n${entry.content}`).join("\n\n");

  return {
    ...result,
    type: "context_injection",
    data: { text: formattedText },
  };
}
