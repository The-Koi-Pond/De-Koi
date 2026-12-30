export class ApiError extends Error {
  constructor(
    message: string,
    public status = 0,
    public details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }

  get payload(): unknown {
    return this.details;
  }
}

export function isDuplicateCreateError(error: unknown, entity: string, id: string): boolean {
  return (
    error instanceof Error &&
    error.name === "ApiError" &&
    (error as ApiError).status === 400 &&
    error.message.trim() === `${entity}/${id} already exists`
  );
}

export function parseRetryAfterMs(value: string | null | undefined): number | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds)) {
    return Math.max(0, Math.ceil(seconds * 1000));
  }
  const retryAt = Date.parse(trimmed);
  if (Number.isFinite(retryAt)) {
    return Math.max(0, retryAt - Date.now());
  }
  return null;
}

export function getApiErrorRetryAfterMs(error: unknown): number | null {
  if (!(error instanceof ApiError) || !error.details || typeof error.details !== "object") {
    return null;
  }
  const retryAfterMs = (error.details as { retryAfterMs?: unknown }).retryAfterMs;
  if (typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs)) {
    return Math.max(0, retryAfterMs);
  }
  return null;
}
