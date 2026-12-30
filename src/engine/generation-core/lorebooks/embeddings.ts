import type { LorebookEntry } from "../../contracts/types/lorebook";

export interface LorebookEmbeddingOptions {
  topK?: number;
  threshold?: number;
  chatEmbedding?: number[] | null;
  localEmbedder?: {
    embed(texts: string[]): Promise<number[][] | null>;
  } | null;
  embeddingSource?: {
    embed(
      texts: string[],
      request?: { connectionId?: string | null; model?: string | null },
    ): Promise<number[][] | null>;
  } | null;
}

export interface SemanticLorebookMatch {
  entry: LorebookEntry;
  score: number;
}

const DEFAULT_TOP_K = 40;
const DEFAULT_THRESHOLD = 0;

function isValidVector(vector: unknown): vector is number[] {
  return (
    Array.isArray(vector) &&
    vector.length > 0 &&
    vector.every((value) => typeof value === "number" && Number.isFinite(value))
  );
}

function cosineSimilarity(left: readonly number[], right: readonly number[]): number {
  if (left.length === 0 || left.length !== right.length) return 0;

  let dot = 0;
  let leftNormSq = 0;
  let rightNormSq = 0;

  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    dot += a * b;
    leftNormSq += a * a;
    rightNormSq += b * b;
  }

  if (leftNormSq <= 0 || rightNormSq <= 0) return 0;
  return dot / (Math.sqrt(leftNormSq) * Math.sqrt(rightNormSq));
}

function resolveUniformEmbeddingRequest(
  entries: readonly LorebookEntry[],
): { connectionId: string | null; model: string | null } | undefined {
  const targets = new Set<string>();
  let first: { connectionId: string | null; model: string | null } | null = null;

  for (const entry of entries) {
    const connectionId = entry.embeddingConnectionId?.trim() || null;
    const model = entry.embeddingModel?.trim() || null;
    const key = `${connectionId ?? ""}\u0000${model ?? ""}`;
    targets.add(key);
    if (!first) first = { connectionId, model };
    if (targets.size > 1) return undefined;
  }

  if (!first || (!first.connectionId && !first.model)) return undefined;
  return first;
}

async function resolveQueryEmbedding(
  entries: readonly LorebookEntry[],
  query: string | undefined,
  options: LorebookEmbeddingOptions | undefined,
): Promise<number[] | null> {
  if (isValidVector(options?.chatEmbedding)) {
    return options.chatEmbedding;
  }

  const trimmedQuery = query?.trim() ?? "";
  if (!trimmedQuery) return null;

  if (options?.embeddingSource) {
    const request = resolveUniformEmbeddingRequest(entries);
    const embedded = await options.embeddingSource.embed([trimmedQuery], request);
    const first = embedded?.[0];
    if (isValidVector(first)) return first;
  }

  if (options?.localEmbedder) {
    const embedded = await options.localEmbedder.embed([trimmedQuery]);
    const first = embedded?.[0];
    if (isValidVector(first)) return first;
  }

  return null;
}

export async function semanticShortlistLorebookEntries(
  entries: readonly LorebookEntry[],
  query?: string,
  options?: LorebookEmbeddingOptions,
): Promise<SemanticLorebookMatch[] | null> {
  const candidates = entries.filter(
    (entry) => entry.enabled && !entry.excludeFromVectorization && isValidVector(entry.embedding),
  );
  if (candidates.length === 0) return null;

  const queryEmbedding = await resolveQueryEmbedding(candidates, query, options);
  if (!queryEmbedding) return null;

  const threshold =
    typeof options?.threshold === "number" && Number.isFinite(options.threshold)
      ? options.threshold
      : DEFAULT_THRESHOLD;
  const topK =
    typeof options?.topK === "number" && Number.isFinite(options.topK)
      ? Math.max(0, Math.trunc(options.topK))
      : DEFAULT_TOP_K;

  if (topK === 0) return null;

  const matches: SemanticLorebookMatch[] = [];
  for (const entry of candidates) {
    const score = cosineSimilarity(queryEmbedding, entry.embedding!);
    if (score >= threshold) {
      matches.push({ entry, score });
    }
  }

  if (matches.length === 0) return null;

  matches.sort((a, b) => b.score - a.score || a.entry.order - b.entry.order);
  return matches.slice(0, topK);
}
