import type { LlmGateway, LlmMessage } from "../../../capabilities/llm";
import { isEmptyAnswerError } from "../../../shared/empty-answer-error";

/** Room the retry adds on top of the answer's own budget for a model that thinks anyway. */
const COACH_THINKING_ROOM_TOKENS = 4096;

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
