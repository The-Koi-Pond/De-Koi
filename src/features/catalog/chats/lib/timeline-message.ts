import type { ChatMessageListOptions } from "../../../../engine/capabilities/storage";
import { isRecord } from "../../../../engine/shared/value-readers";

const TIMELINE_MESSAGE_FIELDS = [
  "id",
  "chatId",
  "role",
  "content",
  "characterId",
  "name",
  "displayName",
  "characterName",
  "activeSwipeIndex",
  "swipeCount",
  "swipePreviews",
  "rowid",
  "extra",
  "createdAt",
] as const;

const TIMELINE_MESSAGE_EXTRA_FIELDS = [
  "generationInterrupted",
  "reactions",
  "roleplayQualityCorrection",
  "memoryCapture",
  "characterWebResearchRequest",
  "characterWebResearchSources",
  "displayText",
  "isGenerated",
  "tokenCount",
  "generationInfo",
  "thinking",
  "reasoning",
  "reasoning_content",
  "spriteExpressions",
  "cyoaChoices",
  "contextInjections",
  "chatSummaryFingerprint",
  "generationReplay",
  "generationPromptSnapshot",
  "attachments",
  "personaSnapshot",
  "hiddenFromUser",
  "hiddenFromAI",
  "hiddenFromAi",
  "isConversationStart",
  "generationError",
  "translation",
  "fanficVersion",
  "fanficExtra",
  "fanficPolish",
] as const;

const STRIPPED_EXTRA_FIELDS = [
  "generationPromptSnapshotsBySwipe",
  "dialogueAttributions",
  "dialogueAttribution",
  "speakerAttributions",
  "speakerAttribution",
] as const;

function parseExtraObject(value: unknown): Record<string, unknown> | null {
  if (isRecord(value)) return value;
  if (typeof value !== "string") return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function timelineMessageProjection(options: ChatMessageListOptions = {}): ChatMessageListOptions {
  const fields = options.fields
    ? Array.from(new Set([...TIMELINE_MESSAGE_FIELDS, ...options.fields]))
    : [...TIMELINE_MESSAGE_FIELDS];
  const extraSelection = options.fieldSelections?.extra
    ? Array.from(new Set([...TIMELINE_MESSAGE_EXTRA_FIELDS, ...options.fieldSelections.extra]))
    : [...TIMELINE_MESSAGE_EXTRA_FIELDS];

  return {
    ...options,
    fields,
    fieldSelections: {
      ...options.fieldSelections,
      extra: extraSelection,
    },
  };
}

export function sanitizeTimelineMessageRecord<T extends Record<string, unknown>>(record: T): T {
  const next: Record<string, unknown> = { ...record };
  if ("swipes" in next) {
    delete next.swipes;
  }
  if ("extra" in next) {
    const parsedExtra = parseExtraObject(next.extra);
    if (parsedExtra) {
      const cleanedExtra: Record<string, unknown> = { ...parsedExtra };
      for (const field of STRIPPED_EXTRA_FIELDS) {
        if (field in cleanedExtra) {
          delete cleanedExtra[field];
        }
      }
      next.extra = cleanedExtra;
    }
  }
  return next as T;
}

export function sanitizeTimelineMessage<T>(message: T): T {
  if (!isRecord(message)) return message;
  return sanitizeTimelineMessageRecord(message) as T;
}
