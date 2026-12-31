import { isRecord, readString } from "./value-readers";

// The text a provider error carries when the model sent no assistant text.
const EMPTY_ANSWER_TEXT = /did not contain assistant text|empty assistant|no final assistant text/i;

function errorTexts(error: unknown, depth = 0): string[] {
  if (depth > 3 || error === null || error === undefined) return [];
  if (typeof error === "string") return [error];
  if (!isRecord(error) && !(error instanceof Error)) return [];
  const record = error as Error & { cause?: unknown; details?: unknown };
  const texts = [readString(record.message)];
  if (record.details !== undefined) {
    try {
      texts.push(typeof record.details === "string" ? record.details : JSON.stringify(record.details));
    } catch {
      // Details that can't be written out can't say the answer was empty either.
    }
  }
  return [...texts, ...errorTexts(record.cause, depth + 1)];
}

/** The provider answered without any assistant text (some models spend the whole budget on hidden reasoning). */
export function isEmptyAnswerError(error: unknown): boolean {
  return errorTexts(error).some((text) => EMPTY_ANSWER_TEXT.test(text));
}
