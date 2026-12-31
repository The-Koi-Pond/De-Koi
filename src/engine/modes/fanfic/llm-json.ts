// ──────────────────────────────────────────────
// Fanfic helper calls: one-shot model requests that reply in JSON
// ──────────────────────────────────────────────
import type { LlmGateway, LlmMessage } from "../../capabilities/llm";
import { extractLeadingThinkingBlocks } from "../../generation-core/llm/inline-thinking";
import { isRecord, readString, type JsonRecord } from "../../generation/runtime-records";
import { isEmptyAnswerError } from "../../shared/empty-answer-error";
import { parseGameJsonish } from "../../shared/parsing-jsonish";
import { untilAborted } from "../../shared/until-aborted";

/** The reply didn't follow the requested format; worth one more try rather than failing outright. */
export class FanficReplyParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FanficReplyParseError";
  }
}

export function cleanFanficReply(raw: string): string {
  return extractLeadingThinkingBlocks(raw).cleanText;
}

function jsonCandidate(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1];
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}

/** The JSON object in a reply (fenced or bare), or null. */
export function parseFanficJsonReply(raw: string): JsonRecord | null {
  try {
    const parsed = parseGameJsonish(jsonCandidate(cleanFanficReply(raw)));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export interface FanficCallBudget {
  /** Reply tokens to ask for: the job's cap, or a quarter of a small window. */
  replyTokens: number;
  /** Characters of story text that fit beside the instructions and the reply. */
  proseChars: number;
}

/** Characters per token when sizing prompts: on the low side, so estimates err toward fitting. */
const CHARS_PER_TOKEN = 3;
/** Below this there's no room for a useful reply. */
const MIN_REPLY_TOKENS = 256;

/** The connection's window can't hold the instructions, the text that must go in, and a reply. */
export class FanficWindowTooSmallError extends Error {
  constructor(what: string) {
    super(`This connection's context window is too small for ${what}. Pick a connection with a larger window.`);
    this.name = "FanficWindowTooSmallError";
  }
}

/**
 * Reply ceiling for every fanfic helper call. Thinking models spend part of it before the visible reply, and a reply
 * that runs out is lost whole, so it's generous; it only costs what the model actually writes.
 */
export const FANFIC_HELPER_MAX_TOKENS = 8192;

/**
 * How much more story text one helper call can carry in a connection's window, after the prompt text that always goes
 * in (`fixedChars`, measured from the real prompt) and the reply. The reply gets the job's cap or a quarter of the
 * window, whichever is smaller, and never more than what's left. Throws when even the fixed text and a minimal reply
 * don't fit. An unknown window (0) gets the defaults.
 */
export function fanficCallBudget(
  window: number,
  options: { maxReplyTokens: number; fixedChars: number; defaultChars: number; maxChars?: number; what: string },
): FanficCallBudget {
  if (!(window > 0)) return { replyTokens: options.maxReplyTokens, proseChars: options.defaultChars };
  const free = window - Math.ceil(options.fixedChars / CHARS_PER_TOKEN);
  const replyTokens = Math.min(options.maxReplyTokens, Math.floor(window / 4), free);
  if (replyTokens < MIN_REPLY_TOKENS) throw new FanficWindowTooSmallError(options.what);
  const proseChars = Math.max(0, (free - replyTokens) * CHARS_PER_TOKEN);
  return { replyTokens, proseChars: Math.min(options.maxChars ?? Infinity, proseChars) };
}

/** Total characters across a call's messages. */
export function fanficMessageChars(messages: readonly LlmMessage[]): number {
  return messages.reduce((sum, message) => sum + (typeof message.content === "string" ? message.content.length : 0), 0);
}

/** Reply room for the second try after a model spent all of the first one thinking. */
const FANFIC_RETRY_MAX_TOKENS = 24_000;

/**
 * One helper call's raw reply. A thinking model can use up the whole reply before it answers; it then gets one more try
 * with more room and less thinking. The larger room isn't asked for up front because some models reject it.
 */
export async function completeFanficText(
  llm: LlmGateway,
  request: { connectionId: string; messages: LlmMessage[]; maxTokens: number; temperature: number },
  signal?: AbortSignal,
): Promise<string> {
  const call = (parameters: Record<string, unknown>) => {
    signal?.throwIfAborted();
    return untilAborted(
      llm.complete(
        {
          connectionId: request.connectionId,
          messages: request.messages,
          parameters: { ...parameters, temperature: request.temperature },
        },
        signal,
      ),
      signal,
    );
  };
  let emptyAnswer: unknown;
  try {
    const raw = await call({ maxTokens: request.maxTokens });
    if (cleanFanficReply(raw).trim()) return raw;
  } catch (error) {
    if (signal?.aborted || !isEmptyAnswerError(error)) throw error;
    emptyAnswer = error;
  }
  // Less than the usual ceiling means the reply was sized to a small window, which has no more room to give.
  const maxTokens = request.maxTokens < FANFIC_HELPER_MAX_TOKENS ? request.maxTokens : FANFIC_RETRY_MAX_TOKENS;
  try {
    return await call({ maxTokens, reasoningEffort: "low" });
  } catch (error) {
    // The first error names the settings to change; a refused larger request would only hide that.
    throw signal?.aborted ? error : (emptyAnswer ?? error);
  }
}

/**
 * One model call at temperature 0, parsed by `parse`. A reply that breaks the format (FanficReplyParseError) gets one
 * retry: models occasionally drift from a reply format, and the whole job shouldn't fail on that.
 */
export async function completeFanficJson<T>(
  llm: LlmGateway,
  request: { connectionId: string; messages: LlmMessage[]; maxTokens: number },
  parse: (raw: string) => T,
  signal?: AbortSignal,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    const raw = await completeFanficText(llm, { ...request, temperature: 0 }, signal);
    try {
      return parse(raw);
    } catch (error) {
      if (attempt >= 1 || !(error instanceof FanficReplyParseError)) throw error;
    }
  }
}

export const FANFIC_NO_CONNECTION = "Pick a connection for this fic first.";

/** Strips surrounding straight or curly quotes from a quoted passage. */
export function stripFanficQuotes(text: string): string {
  return text
    .trim()
    .replace(/^["“”]+|["“”]+$/g, "")
    .trim();
}

export interface FanficTextFix {
  find: string;
  replace: string;
}

/** Parses an optional `{ find, replace }` suggestion from a check reply. */
export function readFanficFix(value: unknown): FanficTextFix | null {
  if (!isRecord(value)) return null;
  const find = readString(value.find).trim();
  const replace = readString(value.replace).trim();
  if (!find || find === replace) return null;
  return { find: find.slice(0, 1200), replace: replace.slice(0, 1600) };
}

export interface FanficVerdictResult {
  confirmed: Set<number>;
  sameAs: Map<number, number>;
}

/**
 * Parses a second-read verdict reply where every note 1..noteCount must receive a boolean ruling under `rulingField`
 * and an optional `sameAs` back-reference to an earlier note.
 */
export function parseFanficVerdicts(
  raw: string,
  noteCount: number,
  rulingField: string,
  onError: (detail: string) => Error,
): FanficVerdictResult {
  const parsed = parseFanficJsonReply(raw);
  if (!parsed || !Array.isArray(parsed.verdicts)) throw onError("no verdicts list");
  const confirmed = new Set<number>();
  const sameAs = new Map<number, number>();
  const ruled = new Set<number>();
  for (const verdict of parsed.verdicts) {
    if (!isRecord(verdict) || typeof verdict[rulingField] !== "boolean") {
      throw onError("a verdict has no ruling");
    }
    const note = Number(verdict.note);
    if (!Number.isInteger(note) || note < 1 || note > noteCount || ruled.has(note)) {
      throw onError("a verdict names no note, or one twice");
    }
    ruled.add(note);
    if (verdict[rulingField]) confirmed.add(note);
    const earlier = Number(verdict.sameAs);
    if (Number.isInteger(earlier) && earlier >= 1 && earlier < note) sameAs.set(note, earlier);
  }
  if (ruled.size !== noteCount) throw onError("not every note was ruled on");
  return { confirmed, sameAs };
}

/** Keeps confirmed items and folds `sameAs` duplicates into earlier confirmed items. */
export function resolveConfirmedFanficVerdicts<T>(
  items: readonly T[],
  verdicts: FanficVerdictResult,
  onMerge?: (kept: T, duplicate: T) => void,
): { confirmed: T[]; merged: number } {
  const confirmed: T[] = [];
  let merged = 0;
  items.forEach((item, index) => {
    const note = index + 1;
    if (!verdicts.confirmed.has(note)) return;
    const earlier = verdicts.sameAs.get(note);
    if (earlier !== undefined && verdicts.confirmed.has(earlier)) {
      merged += 1;
      onMerge?.(items[earlier - 1]!, item);
      return;
    }
    confirmed.push(item);
  });
  return { confirmed, merged };
}
export const FANFIC_CONNECTION_GONE = "That connection no longer exists. Pick another connection for this fic.";
