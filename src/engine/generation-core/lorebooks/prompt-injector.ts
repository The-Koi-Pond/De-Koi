import type { LorebookEntry } from "../../contracts/types/lorebook";
import type { ChatMLMessage } from "../../contracts/types/prompt";
import type { ActivatedEntry } from "./keyword-scanner";

export type PromptMessage = ChatMLMessage;

export interface InjectAtDepthOptions {
  minIndex?: number;
  anchorIndex?: number;
}

export interface BudgetSkippedActivatedEntry {
  entry: LorebookEntry;
  matchedKeys: string[];
  estimatedTokens: number;
}

export interface LorebookContentResolver {
  resolve(content: string): string;
  snapshotVariables?: () => () => void;
}

interface DepthEntryInput {
  role: "system" | "user" | "assistant";
  content: string;
  depth: number;
  order?: number;
  contextKind?: ChatMLMessage["contextKind"];
  contextPriority?: number;
  displayName?: string;
}

interface ProcessedDepthEntry {
  content: string;
  role: "system" | "user" | "assistant";
  depth: number;
  order: number;
}

export function injectAtDepth(
  messages: readonly PromptMessage[],
  depthEntries: readonly DepthEntryInput[],
  options?: InjectAtDepthOptions,
): PromptMessage[] {
  if (depthEntries.length === 0) {
    return [...messages];
  }

  const length = messages.length;
  const minIndex = Math.max(0, Math.min(length, Math.floor(options?.minIndex ?? 0)));
  const anchorIndex =
    options?.anchorIndex !== undefined ? Math.max(minIndex, Math.min(length, Math.floor(options.anchorIndex))) : length;

  const buckets = new Map<number, DepthEntryInput[]>();
  for (const entry of depthEntries) {
    const normalizedDepth = Number.isFinite(entry.depth) ? Math.max(0, Math.floor(entry.depth)) : 0;
    const targetIndex = Math.max(minIndex, Math.min(anchorIndex, anchorIndex - normalizedDepth));
    const bucket = buckets.get(targetIndex);
    if (bucket) {
      bucket.push(entry);
    } else {
      buckets.set(targetIndex, [entry]);
    }
  }

  for (const bucket of buckets.values()) {
    bucket.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }

  const result: PromptMessage[] = [];
  const pushBucket = (index: number) => {
    const bucket = buckets.get(index);
    if (!bucket) return;
    for (const entry of bucket) {
      result.push({
        role: entry.role,
        content: entry.content,
        contextKind: entry.contextKind ?? "injection",
        ...(entry.contextPriority !== undefined ? { contextPriority: entry.contextPriority } : {}),
        ...(entry.displayName ? { displayName: entry.displayName } : {}),
      });
    }
  };

  for (let index = 0; index < length; index += 1) {
    pushBucket(index);
    result.push(messages[index]!);
  }
  pushBucket(length);

  return result;
}

function budgetPriorityOrder(a: ActivatedEntry, b: ActivatedEntry): number {
  if (a.entry.constant && !b.entry.constant) return -1;
  if (!a.entry.constant && b.entry.constant) return 1;
  if (a.matchedLatestUserMessage && !b.matchedLatestUserMessage) return -1;
  if (!a.matchedLatestUserMessage && b.matchedLatestUserMessage) return 1;
  return a.injectionOrder - b.injectionOrder;
}

export function processActivatedEntries(
  activatedEntries: readonly ActivatedEntry[],
  tokenBudget = 0,
  contentResolver?: LorebookContentResolver,
  maxEntries = 0,
): {
  worldInfoBefore: string;
  worldInfoAfter: string;
  depthEntries: ProcessedDepthEntry[];
  includedEntries: ActivatedEntry[];
  budgetSkippedEntries: BudgetSkippedActivatedEntry[];
  totalTokensUsed: number;
  budgetExhausted: boolean;
} {
  const effectiveBudget = Number.isFinite(tokenBudget) && tokenBudget > 0 ? Math.floor(tokenBudget) : 0;
  const effectiveMaxEntries = Number.isFinite(maxEntries) && maxEntries > 0 ? Math.floor(maxEntries) : 0;

  const prioritized = [...activatedEntries].sort(budgetPriorityOrder);
  const includedEntries: ActivatedEntry[] = [];
  const budgetSkippedEntries: BudgetSkippedActivatedEntry[] = [];
  let totalTokensUsed = 0;
  let budgetExhausted = false;

  for (const candidate of prioritized) {
    if (effectiveMaxEntries > 0 && includedEntries.length >= effectiveMaxEntries) {
      break;
    }

    const restore = contentResolver?.snapshotVariables?.();
    const rawContent = candidate.rawContent ?? candidate.entry.content;
    const resolvedContent = contentResolver ? contentResolver.resolve(rawContent) : candidate.entry.content;
    const estimatedTokens = Math.ceil(resolvedContent.length / 4);

    if (effectiveBudget > 0 && totalTokensUsed + estimatedTokens > effectiveBudget) {
      restore?.();
      budgetExhausted = true;
      budgetSkippedEntries.push({
        entry: candidate.entry,
        matchedKeys: candidate.matchedKeys,
        estimatedTokens,
      });
      continue;
    }

    totalTokensUsed += estimatedTokens;
    includedEntries.push(
      contentResolver
        ? {
            ...candidate,
            rawContent,
            entry: {
              ...candidate.entry,
              content: resolvedContent,
            },
          }
        : candidate,
    );
  }

  includedEntries.sort((a, b) => a.injectionOrder - b.injectionOrder);

  const worldBeforeParts: string[] = [];
  const worldAfterParts: string[] = [];
  const depthEntries: ProcessedDepthEntry[] = [];

  for (const item of includedEntries) {
    const content = item.entry.content.trim();
    if (!content) continue;

    if (item.entry.position <= 0) {
      worldBeforeParts.push(content);
    } else if (item.entry.position === 1) {
      worldAfterParts.push(content);
    } else if (item.entry.position >= 2 && item.entry.depth >= 0) {
      depthEntries.push({
        content,
        role: item.entry.role,
        depth: item.entry.depth,
        order: item.injectionOrder,
      });
    }
  }

  depthEntries.sort((a, b) => a.depth - b.depth || a.order - b.order);

  return {
    worldInfoBefore: worldBeforeParts.join("\n\n"),
    worldInfoAfter: worldAfterParts.join("\n\n"),
    depthEntries,
    includedEntries,
    budgetSkippedEntries,
    totalTokensUsed,
    budgetExhausted,
  };
}
