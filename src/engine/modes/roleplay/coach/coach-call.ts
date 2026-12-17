import type { LlmGateway, LlmMessage } from "../../../capabilities/llm";
import { isRecord, readString } from "../../../generation/runtime-records";

/** Room the retry adds on top of the answer's own budget for a model that thinks anyway. */
const COACH_THINKING_ROOM_TOKENS = 4096;

// The text a provider error carries when the model sent no assistant text (it spent the whole budget thinking).
const EMPTY_ANSWER_TEXT = /did not contain assistant text|empty assistant|no final assistant text/i;

function errorTexts(error: unknown, depth = 0): string[] {
  if (depth > 3 || error === null || error === undefined) return [];
  if (typeof error === "string") return [error];
  if (!isRecord(error) && !(error instanceof Error)) return [];
  const record = error as Error & { cause?: unknown; details?: unknown };
  const texts = [readString(record.message)];
  if (typeof record.details === "string") texts.push(record.details);
  return [...texts, ...errorTexts(record.cause, depth + 1)];
}

function isEmptyAnswerError(error: unknown): boolean {
  return errorTexts(error).some((text) => EMPTY_ANSWER_TEXT.test(text));
}

/**
 * One plain-text call for the scene coach and Flesh it out. Both answer in a few hundred tokens, so the request
 * asks the model not to think: on a thinking model the thinking counts against the same budget and used it all,
 * leaving no answer. Models that can't stop thinking (Claude Opus 4.7 and later, GPT-5, the o-series) get one retry
 * with room to think when the first answer comes back empty. Stop (`signal`) cancels the call itself.
 */
export async function completeCoachText(
  llm: LlmGateway,
  request: { connectionId: string; messages: LlmMessage[]; temperature: number; maxTokens: number },
  signal?: AbortSignal,
): Promise<string> {
  const call = (maxTokens: number) =>
    llm.complete(
      {
        connectionId: request.connectionId,
        messages: request.messages,
        parameters: {
          temperature: request.temperature,
          maxTokens,
          reasoningEffort: "none",
          reasoning_effort: "none",
          customParameters: { reasoning_effort: "none", reasoning: { exclude: true } },
        },
      },
      signal,
      { cancelOnAbort: true },
    );
  const retryMaxTokens = request.maxTokens + COACH_THINKING_ROOM_TOKENS;
  let answer: string;
  try {
    answer = await call(request.maxTokens);
  } catch (error) {
    if (signal?.aborted || !isEmptyAnswerError(error)) throw error;
    return call(retryMaxTokens);
  }
  if (answer.trim() || signal?.aborted) return answer;
  return call(retryMaxTokens);
}
