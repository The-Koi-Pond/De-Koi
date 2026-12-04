const TERMINAL_HTTP_STATUSES = new Set([400, 401, 403, 404]);

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "object" && error !== null && typeof (error as { message?: unknown }).message === "string"
    ? (error as { message: string }).message
    : "";
}

function explicitHttpStatus(error: unknown): number | null {
  const message = errorText(error);
  const messageStatus = /\bHTTP\s+(\d{3})\b/i.exec(message)?.[1];
  if (messageStatus) return Number(messageStatus);
  if (typeof error !== "object" || error === null) return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" && Number.isFinite(status) ? status : null;
}

export function isTerminalBackgroundGenerationError(error: unknown): boolean {
  const status = explicitHttpStatus(error);
  return status !== null && TERMINAL_HTTP_STATUSES.has(status);
}

// Wording providers use when the account has no money left (NanoGPT "Insufficient USD balance",
// OpenRouter "insufficient credits", OpenAI "insufficient_quota").
const OUT_OF_CREDIT_TEXT = /\binsufficient[\s_-]+(?:usd\s+)?(?:balance|credits?|funds|quota)\b/i;

/** The provider refused because the account is out of money. Retrying won't help until someone adds credit. */
export function isOutOfCreditError(error: unknown): boolean {
  if (typeof error === "string") return /\bHTTP\s+402\b/i.test(error) || OUT_OF_CREDIT_TEXT.test(error);
  return explicitHttpStatus(error) === 402 || OUT_OF_CREDIT_TEXT.test(errorText(error));
}
