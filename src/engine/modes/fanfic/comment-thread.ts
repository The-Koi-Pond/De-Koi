// A fanfic chapter comment thread's own metadata, kept apart from comments.ts so the reply's parameter step can
// recognise a thread without loading the comment prompts.
import type { FanficCommentThread } from "../../contracts/types/fanfic";
import { parseRecord, readString, type JsonRecord } from "../../generation/runtime-records";

export function readFanficCommentThread(metadata: unknown): FanficCommentThread | null {
  const raw = parseRecord(parseRecord(metadata).fanficComment);
  const ficChatId = readString(raw.ficChatId).trim();
  const chapterMessageId = readString(raw.chapterMessageId).trim();
  if (raw.version !== 1 || !ficChatId || !chapterMessageId) return null;
  return {
    version: 1,
    ficChatId,
    chapterMessageId,
    chapterLabel: readString(raw.chapterLabel).trim(),
    textKey: readString(raw.textKey),
  };
}

/**
 * A thread's reply would otherwise get the chat default's output budget, which a thinking model can spend before the
 * comment is done. Same as the fanfic helper calls' budget. A higher budget from the user's own settings still wins,
 * and the context-window fit still applies.
 */
const FANFIC_COMMENT_REPLY_MAX_TOKENS = 8192;

export function withFanficCommentReplyBudget(
  parameters: Record<string, unknown>,
  chat: JsonRecord | null | undefined,
): Record<string, unknown> {
  if (!readFanficCommentThread(chat?.metadata)) return parameters;
  const own = typeof parameters.maxTokens === "number" ? parameters.maxTokens : 0;
  return own >= FANFIC_COMMENT_REPLY_MAX_TOKENS
    ? parameters
    : { ...parameters, maxTokens: FANFIC_COMMENT_REPLY_MAX_TOKENS };
}
