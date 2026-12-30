import type { LlmMessage, LlmToolDefinition } from "../capabilities/llm";
import { MODEL_LISTS } from "../contracts/constants/model-lists";
import { boolish, readNumber, readString } from "./runtime-records";

const DEFAULT_RESPONSE_TOKENS = 4_096;
const CONTEXT_SAFETY_TOKENS = 256;
const IMAGE_TOKEN_ESTIMATE = 512;
const MESSAGE_OVERHEAD_TOKENS = 8;
const MIN_TRUNCATED_CHARS = 128;
const OUTPUT_FLOOR_MIN_TOKENS = 256;
const OUTPUT_FLOOR_RATIO = 0.08;

const OPTIONAL_CONTEXT_KINDS = new Set([
  "summary",
  "canonical_memory",
  "story_projection",
  "memory",
  "memory_recall",
  "lorebook",
  "history",
  "injection",
  "optional",
]);

export interface ContextFitOptions {
  tools?: LlmToolDefinition[] | null;
  maxContextOverride?: number | null;
}

export interface ContextFitDecision {
  removedMessages: Array<{
    contextKind: string;
    displayName?: string;
    estimatedTokens: number;
  }>;
  truncatedMessages: Array<{
    contextKind: string;
    removedEstimatedTokens: number;
  }>;
  originalEstimatedTokens: number;
  fittedEstimatedTokens: number;
  inputBudgetTokens: number;
  softLimitTokens?: number;
  softLimitFallbackUsed?: boolean;
}

export interface ContextWindowFit {
  messages: LlmMessage[];
  parameters: Record<string, unknown>;
  decision: ContextFitDecision | null;
}

export class ContextWindowOverflowError extends Error {
  constructor(
    message = "Generation context exceeds the selected model window; reduce required prompt sections or choose a larger-context model.",
  ) {
    super(message);
    this.name = "ContextWindowOverflowError";
  }
}

type PackingOrigin =
  { type: "message"; containerIndex: number } | { type: "segment"; containerIndex: number; segmentIndex: number };

interface PackingItem {
  index: number;
  message: LlmMessage;
  origin: PackingOrigin;
  estimatedTokens: number;
  priority: number;
  optional: boolean;
}

interface PackingGroup {
  index: number;
  items: PackingItem[];
  estimatedTokens: number;
  priority: number;
  isHistory: boolean;
  isToolRoundtrip: boolean;
  required: boolean;
}

function lookupKnownModelContext(connection: Record<string, unknown> | null | undefined): number {
  const provider = readString(connection?.provider).trim();
  const model = readString(connection?.model).trim();
  if (!provider || !model) return 0;
  const list = MODEL_LISTS[provider as keyof typeof MODEL_LISTS];
  if (!Array.isArray(list)) return 0;
  const exact = list.find((entry) => entry.id === model);
  if (exact && exact.context > 0) return exact.context;
  const lowered = model.toLowerCase();
  const caseInsensitive = list.find((entry) => entry.id.toLowerCase() === lowered);
  return caseInsensitive && caseInsensitive.context > 0 ? caseInsensitive.context : 0;
}

export function effectiveMaxContext(
  connection: Record<string, unknown> | null | undefined,
  parameters?: Record<string, unknown> | null,
): number {
  const limits: number[] = [];
  const connectionContext = readNumber(connection?.maxContext, 0);
  if (connectionContext > 0) limits.push(connectionContext);

  const knownModelContext = lookupKnownModelContext(connection);
  if (knownModelContext > 0) limits.push(knownModelContext);

  const useMaxContext = boolish(parameters?.useMaxContext, false);
  const paramContext = useMaxContext ? knownModelContext : readNumber(parameters?.maxContext, 0);
  if (paramContext > 0) limits.push(paramContext);

  if (limits.length === 0) return 0;
  return Math.min(...limits);
}

function hasToolCalls(message: LlmMessage): boolean {
  if (message.tool_calls == null) return false;
  if (Array.isArray(message.tool_calls)) return message.tool_calls.length > 0;
  return true;
}

export function estimateLlmMessageTokens(message: LlmMessage): number {
  const contentLength = typeof message.content === "string" ? message.content.length : 0;
  const contentTokens = Math.ceil(contentLength / 4);
  const imageCount = Array.isArray(message.images) ? message.images.length : 0;
  const imageTokens = imageCount * IMAGE_TOKEN_ESTIMATE;
  let toolCallTokens = 0;
  if (hasToolCalls(message)) {
    try {
      toolCallTokens = Math.ceil(JSON.stringify(message.tool_calls).length / 4);
    } catch {
      toolCallTokens = 0;
    }
  }
  return Math.max(1, contentTokens + imageTokens + toolCallTokens + MESSAGE_OVERHEAD_TOKENS);
}

function estimateToolDefinitionsTokens(tools: LlmToolDefinition[] | null | undefined): number {
  if (!Array.isArray(tools) || tools.length === 0) return 0;
  let total = 0;
  for (const tool of tools) {
    try {
      total += Math.ceil(JSON.stringify(tool).length / 4) + MESSAGE_OVERHEAD_TOKENS;
    } catch {
      total += MESSAGE_OVERHEAD_TOKENS;
    }
  }
  return total;
}

function defaultPriorityForKind(kind: string | undefined): number {
  switch (kind) {
    case "summary":
    case "canonical_memory":
      return 700;
    case "memory":
    case "memory_recall":
      return 650;
    case "lorebook":
      return 600;
    case "history":
      return 500;
    case "story_projection":
      return 450;
    case "injection":
    case "optional":
      return 300;
    default:
      return 1_000;
  }
}

function messagePriority(message: LlmMessage): number {
  if (typeof message.contextPriority === "number" && Number.isFinite(message.contextPriority)) {
    return message.contextPriority;
  }
  return defaultPriorityForKind(message.contextKind);
}

function isOptionalContextKind(kind: string | undefined): boolean {
  return !!kind && OPTIONAL_CONTEXT_KINDS.has(kind);
}

function outputFloor(maxContext: number, requestedMaxTokens: number): number {
  return Math.min(requestedMaxTokens, Math.max(OUTPUT_FLOOR_MIN_TOKENS, Math.floor(maxContext * OUTPUT_FLOOR_RATIO)));
}

function expandMessagesForPacking(messages: readonly LlmMessage[]): PackingItem[] {
  const items: PackingItem[] = [];
  for (let containerIndex = 0; containerIndex < messages.length; containerIndex += 1) {
    const container = messages[containerIndex]!;
    if (Array.isArray(container.contextSegments) && container.contextSegments.length > 0) {
      const containerHasUnattachedImages =
        Array.isArray(container.images) &&
        container.images.length > 0 &&
        !container.contextSegments.some((segment) => Array.isArray(segment.images) && segment.images.length > 0);
      for (let segmentIndex = 0; segmentIndex < container.contextSegments.length; segmentIndex += 1) {
        const segment = container.contextSegments[segmentIndex]!;
        const isLastSegment = segmentIndex === container.contextSegments.length - 1;
        const segmentImages = segment.images?.length
          ? [...segment.images]
          : containerHasUnattachedImages && isLastSegment && container.images?.length
            ? [...container.images]
            : undefined;
        const contextKind = segment.contextKind ?? container.contextKind;
        const contextPriority = segment.contextPriority ?? container.contextPriority;
        const displayName = segment.displayName ?? container.displayName;
        const segmentMessage: LlmMessage = {
          role: segment.role ?? container.role,
          content: segment.content,
          ...(segmentImages ? { images: segmentImages } : {}),
          ...(contextKind ? { contextKind } : {}),
          ...(contextPriority != null ? { contextPriority } : {}),
          ...(displayName ? { displayName } : {}),
        };
        items.push({
          index: items.length,
          message: segmentMessage,
          origin: { type: "segment", containerIndex, segmentIndex },
          estimatedTokens: estimateLlmMessageTokens(segmentMessage),
          priority: messagePriority(segmentMessage),
          optional: isOptionalContextKind(segmentMessage.contextKind),
        });
      }
    } else {
      items.push({
        index: items.length,
        message: container,
        origin: { type: "message", containerIndex },
        estimatedTokens: estimateLlmMessageTokens(container),
        priority: messagePriority(container),
        optional: isOptionalContextKind(container.contextKind),
      });
    }
  }
  return items;
}

function buildPackingGroups(items: readonly PackingItem[]): PackingGroup[] {
  const groups: PackingGroup[] = [];
  let index = 0;

  while (index < items.length) {
    const current = items[index]!;

    if (current.message.role === "assistant" && hasToolCalls(current.message)) {
      const grouped: PackingItem[] = [current];
      let nextIndex = index + 1;
      while (nextIndex < items.length && items[nextIndex]!.message.role === "tool") {
        grouped.push(items[nextIndex]!);
        nextIndex += 1;
      }
      groups.push({
        index: groups.length,
        items: grouped,
        estimatedTokens: grouped.reduce((sum, item) => sum + item.estimatedTokens, 0),
        priority: Math.max(...grouped.map((item) => item.priority)),
        isHistory: grouped.every((item) => item.message.contextKind === "history"),
        isToolRoundtrip: true,
        required: grouped.some((item) => !item.optional),
      });
      index = nextIndex;
      continue;
    }

    const next = items[index + 1];
    if (
      current.message.contextKind === "history" &&
      current.message.role === "user" &&
      next &&
      next.message.contextKind === "history" &&
      next.message.role === "assistant" &&
      !hasToolCalls(next.message)
    ) {
      const grouped = [current, next];
      groups.push({
        index: groups.length,
        items: grouped,
        estimatedTokens: current.estimatedTokens + next.estimatedTokens,
        priority: Math.max(current.priority, next.priority),
        isHistory: true,
        isToolRoundtrip: false,
        required: grouped.some((item) => !item.optional),
      });
      index += 2;
      continue;
    }

    groups.push({
      index: groups.length,
      items: [current],
      estimatedTokens: current.estimatedTokens,
      priority: current.priority,
      isHistory: current.message.contextKind === "history",
      isToolRoundtrip: false,
      required: !current.optional,
    });
    index += 1;
  }

  const nonToolHistoryGroups = groups.filter((group) => group.isHistory && !group.isToolRoundtrip);
  for (const recentHistory of nonToolHistoryGroups.slice(-2)) {
    recentHistory.required = true;
  }

  let lastNonToolHistoryIndex = -1;
  let lastToolRoundtripIndex = -1;
  for (const group of groups) {
    if (group.isHistory && !group.isToolRoundtrip) {
      lastNonToolHistoryIndex = group.index;
    }
    if (group.isToolRoundtrip) {
      lastToolRoundtripIndex = group.index;
    }
  }
  if (lastToolRoundtripIndex > lastNonToolHistoryIndex && lastToolRoundtripIndex >= 0) {
    groups[lastToolRoundtripIndex]!.required = true;
  }

  return groups;
}

function tryTruncateOptionalItem(
  item: PackingItem,
  remainingBudget: number,
): { content: string; estimatedTokens: number } | null {
  if (item.message.contextKind === "history") return null;
  if (remainingBudget <= 0) return null;
  const originalContent = typeof item.message.content === "string" ? item.message.content : "";
  if (originalContent.length <= MIN_TRUNCATED_CHARS) return null;

  const paragraphs = originalContent.split(/\n\s*\n/);
  if (paragraphs.length < 2) return null;

  for (let keepCount = paragraphs.length - 1; keepCount >= 1; keepCount -= 1) {
    const candidate = paragraphs.slice(0, keepCount).join("\n\n");
    if (candidate.length < MIN_TRUNCATED_CHARS || candidate.length >= originalContent.length) {
      continue;
    }
    const candidateTokens = estimateLlmMessageTokens({
      ...item.message,
      content: candidate,
    });
    if (candidateTokens <= remainingBudget) {
      return { content: candidate, estimatedTokens: candidateTokens };
    }
  }

  return null;
}

function rebuildFittedMessages(
  originalMessages: readonly LlmMessage[],
  items: readonly PackingItem[],
  retainedItemIndices: ReadonlySet<number>,
  truncatedContentByItemIndex: ReadonlyMap<number, string>,
): LlmMessage[] {
  const segmentItemsByContainer = new Map<number, PackingItem[]>();
  const messageItemByContainer = new Map<number, PackingItem>();

  for (const item of items) {
    if (item.origin.type === "segment") {
      const list = segmentItemsByContainer.get(item.origin.containerIndex) ?? [];
      list.push(item);
      segmentItemsByContainer.set(item.origin.containerIndex, list);
    } else {
      messageItemByContainer.set(item.origin.containerIndex, item);
    }
  }

  const rebuilt: LlmMessage[] = [];
  for (let containerIndex = 0; containerIndex < originalMessages.length; containerIndex += 1) {
    const original = originalMessages[containerIndex]!;
    const segmentItems = segmentItemsByContainer.get(containerIndex);

    if (segmentItems) {
      const keptSegments = segmentItems.filter((item) => retainedItemIndices.has(item.index));
      if (keptSegments.length === 0) continue;

      const anyTruncated = keptSegments.some((item) => truncatedContentByItemIndex.has(item.index));
      if (keptSegments.length === segmentItems.length && !anyTruncated) {
        rebuilt.push(original);
        continue;
      }

      const nextSegments = keptSegments.map((item) => {
        const truncatedContent = truncatedContentByItemIndex.get(item.index);
        const content = truncatedContent ?? item.message.content;
        const origSeg = original.contextSegments?.[item.origin.type === "segment" ? item.origin.segmentIndex : -1];
        return {
          ...(origSeg ?? {}),
          role: item.message.role,
          content,
          ...(item.message.images?.length ? { images: [...item.message.images] } : {}),
          ...(item.message.contextKind ? { contextKind: item.message.contextKind } : {}),
          ...(item.message.contextPriority != null ? { contextPriority: item.message.contextPriority } : {}),
          ...(item.message.displayName ? { displayName: item.message.displayName } : {}),
        };
      });

      const content = nextSegments
        .map((segment) => segment.content)
        .filter((part) => part.trim().length > 0)
        .join("\n\n");
      const images = nextSegments.flatMap((segment) => segment.images ?? []);
      const { images: _droppedImages, ...baseWithoutImages } = original;
      rebuilt.push({
        ...baseWithoutImages,
        content,
        ...(images.length > 0 ? { images } : {}),
        contextSegments: nextSegments,
      });
      continue;
    }

    const item = messageItemByContainer.get(containerIndex);
    if (!item || !retainedItemIndices.has(item.index)) continue;
    const truncatedContent = truncatedContentByItemIndex.get(item.index);
    if (truncatedContent !== undefined) {
      rebuilt.push({
        ...original,
        content: truncatedContent,
      });
    } else {
      rebuilt.push(original);
    }
  }

  return rebuilt;
}

export function fitLlmRequestToContextWindow(
  messages: LlmMessage[],
  parameters: Record<string, unknown>,
  connection?: Record<string, unknown> | null,
  options?: ContextFitOptions,
): ContextWindowFit {
  const baseMaxContext = effectiveMaxContext(connection, parameters);
  const override =
    typeof options?.maxContextOverride === "number" &&
    Number.isFinite(options.maxContextOverride) &&
    options.maxContextOverride > 0
      ? Math.floor(options.maxContextOverride)
      : 0;
  const maxContext =
    baseMaxContext > 0 && override > 0 ? Math.min(baseMaxContext, override) : override > 0 ? override : baseMaxContext;

  if (maxContext <= 0) {
    return { messages, parameters, decision: null };
  }

  const requestedMaxTokens = Math.max(1, Math.floor(readNumber(parameters?.maxTokens, DEFAULT_RESPONSE_TOKENS)));
  const toolTokens = estimateToolDefinitionsTokens(options?.tools);
  const originalEstimatedTokens = messages.reduce((sum, msg) => sum + estimateLlmMessageTokens(msg), 0);

  if (originalEstimatedTokens + requestedMaxTokens + CONTEXT_SAFETY_TOKENS + toolTokens <= maxContext) {
    return { messages, parameters, decision: null };
  }

  const minimumOutputTokens = outputFloor(maxContext, requestedMaxTokens);
  const inputBudgetTokens = maxContext - CONTEXT_SAFETY_TOKENS - toolTokens - minimumOutputTokens;

  const items = expandMessagesForPacking(messages);
  const groups = buildPackingGroups(items);

  const retainedItemIndices = new Set<number>();
  const truncatedContentByItemIndex = new Map<number, string>();
  const removedMessages: ContextFitDecision["removedMessages"] = [];
  const truncatedMessages: ContextFitDecision["truncatedMessages"] = [];

  let usedTokens = 0;
  for (const group of groups) {
    if (!group.required) continue;
    usedTokens += group.estimatedTokens;
    for (const item of group.items) {
      retainedItemIndices.add(item.index);
    }
  }

  if (inputBudgetTokens <= 0 || usedTokens > inputBudgetTokens) {
    throw new ContextWindowOverflowError();
  }

  const packingBudgetTokens = Math.min(
    inputBudgetTokens,
    Math.max(usedTokens, Math.max(0, maxContext - CONTEXT_SAFETY_TOKENS - toolTokens - requestedMaxTokens)),
  );

  const optionalGroups = groups
    .filter((group) => !group.required)
    .sort((a, b) => b.priority - a.priority || b.index - a.index);

  for (const group of optionalGroups) {
    const remainingBudget = packingBudgetTokens - usedTokens;
    if (group.estimatedTokens <= remainingBudget) {
      usedTokens += group.estimatedTokens;
      for (const item of group.items) {
        retainedItemIndices.add(item.index);
      }
      continue;
    }

    if (group.items.length === 1) {
      const item = group.items[0]!;
      const truncated = tryTruncateOptionalItem(item, remainingBudget);
      if (truncated) {
        usedTokens += truncated.estimatedTokens;
        retainedItemIndices.add(item.index);
        truncatedContentByItemIndex.set(item.index, truncated.content);
        truncatedMessages.push({
          contextKind: item.message.contextKind ?? "optional",
          removedEstimatedTokens: Math.max(0, item.estimatedTokens - truncated.estimatedTokens),
        });
        continue;
      }
    }

    for (const item of group.items) {
      removedMessages.push({
        contextKind: item.message.contextKind ?? "optional",
        displayName: item.message.displayName,
        estimatedTokens: item.estimatedTokens,
      });
    }
  }

  const fittedMessages = rebuildFittedMessages(messages, items, retainedItemIndices, truncatedContentByItemIndex);
  const fittedEstimatedTokens = fittedMessages.reduce((sum, msg) => sum + estimateLlmMessageTokens(msg), 0);
  const availableOutputTokens = maxContext - CONTEXT_SAFETY_TOKENS - toolTokens - fittedEstimatedTokens;

  if (availableOutputTokens < minimumOutputTokens) {
    throw new ContextWindowOverflowError();
  }

  const nextParameters =
    availableOutputTokens < requestedMaxTokens ? { ...parameters, maxTokens: availableOutputTokens } : parameters;

  return {
    messages: fittedMessages,
    parameters: nextParameters,
    decision: {
      removedMessages,
      truncatedMessages,
      originalEstimatedTokens,
      fittedEstimatedTokens,
      inputBudgetTokens,
    },
  };
}
