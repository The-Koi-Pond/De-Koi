import type { ChatMLMessage } from "../../contracts/types/prompt";
import { collapseExcessBlankLines } from "../../shared/text/newlines";

type PromptContextSegment = NonNullable<ChatMLMessage["contextSegments"]>[number];

export function promptContextSegments(message: ChatMLMessage, contentOverride?: string): PromptContextSegment[] {
  if (contentOverride === undefined && Array.isArray(message.contextSegments) && message.contextSegments.length > 0) {
    return message.contextSegments.map((segment) => ({
      ...segment,
      ...(segment.images ? { images: [...segment.images] } : {}),
    }));
  }

  return [
    {
      role: message.role,
      content: contentOverride ?? message.content,
      ...(message.images?.length ? { images: [...message.images] } : {}),
      ...(message.contextKind !== undefined ? { contextKind: message.contextKind } : {}),
      ...(message.contextPriority !== undefined ? { contextPriority: message.contextPriority } : {}),
      ...(message.displayName !== undefined ? { displayName: message.displayName } : {}),
    },
  ];
}

export function mergePromptContextKind(
  left?: ChatMLMessage["contextKind"],
  right?: ChatMLMessage["contextKind"],
): ChatMLMessage["contextKind"] {
  return left !== undefined && left === right ? left : undefined;
}

export function canMergePromptMessages(previous: ChatMLMessage, next: ChatMLMessage): boolean {
  if (previous.role !== next.role) return false;
  if ((previous.contextKind === "history") !== (next.contextKind === "history")) return false;
  if ((previous.contextKind === "injection") !== (next.contextKind === "injection")) return false;
  if ((previous.characterId ?? null) !== (next.characterId ?? null)) return false;
  if ((previous.name ?? null) !== (next.name ?? null)) return false;
  return true;
}

function clonePromptMessage(message: ChatMLMessage): ChatMLMessage {
  return {
    ...message,
    ...(message.images ? { images: [...message.images] } : {}),
    ...(message.contextSegments ? { contextSegments: promptContextSegments(message) } : {}),
  };
}

export function mergeAdjacentMessages(messages: readonly ChatMLMessage[]): ChatMLMessage[] {
  const result: ChatMLMessage[] = [];

  for (const message of messages) {
    const previous = result[result.length - 1];
    if (previous && canMergePromptMessages(previous, message)) {
      const mergedSegments = [...promptContextSegments(previous), ...promptContextSegments(message)];
      previous.content = collapseExcessBlankLines(`${previous.content}\n\n${message.content}`);

      const contextKind = mergePromptContextKind(previous.contextKind, message.contextKind);
      if (contextKind) {
        previous.contextKind = contextKind;
      } else {
        delete previous.contextKind;
      }

      if ((previous.displayName ?? null) !== (message.displayName ?? null)) {
        delete previous.displayName;
      }

      if ((previous.characterId ?? null) !== (message.characterId ?? null)) {
        delete previous.characterId;
        delete previous.name;
      }

      if (message.images?.length) {
        previous.images = [...(previous.images ?? []), ...message.images];
      }

      if (previous.role === "assistant" && message.providerMetadata) {
        previous.providerMetadata = message.providerMetadata;
      }

      previous.contextSegments = mergedSegments;
      continue;
    }

    result.push(clonePromptMessage(message));
  }

  return result;
}

export function squashLeadingSystemMessages(messages: readonly ChatMLMessage[]): ChatMLMessage[] {
  let leadingCount = 0;
  while (
    leadingCount < messages.length &&
    messages[leadingCount]!.role === "system" &&
    messages[leadingCount]!.contextKind !== "history"
  ) {
    leadingCount += 1;
  }

  if (leadingCount <= 1) {
    return messages.map(clonePromptMessage);
  }

  const leading = messages.slice(0, leadingCount);
  const segments = leading.flatMap((message) => promptContextSegments(message));
  const content = collapseExcessBlankLines(leading.map((message) => message.content).join("\n\n"));
  const images = leading.flatMap((message) => message.images ?? []);

  let contextKind = leading[0]!.contextKind;
  for (let index = 1; index < leading.length; index += 1) {
    contextKind = mergePromptContextKind(contextKind, leading[index]!.contextKind);
  }

  const squashed: ChatMLMessage = {
    role: "system",
    content,
    ...(contextKind ? { contextKind } : {}),
    ...(images.length > 0 ? { images } : {}),
    contextSegments: segments,
  };

  return [squashed, ...messages.slice(leadingCount).map(clonePromptMessage)];
}
