import { ApiError } from "./api-errors";
import {
  fetchRemoteRuntime,
  isRemoteRuntimeUnreachable,
  readRemoteError,
  remoteHeaders,
  remotePrivilegedHeaders,
  remoteRuntimeNotConfiguredError,
  remoteRuntimeTarget,
  streamRemoteJsonEvents,
} from "./remote-runtime";

export interface RunnerJobSummary {
  id: string;
  chatId: string;
  status: "running" | "done" | "error" | "cancelled";
  startedAt: number;
  finishedAt?: number | null;
  input: Record<string, string | number | boolean>;
}

export interface RunnerHealth {
  ok: boolean;
  push: boolean;
  textingFirst: boolean;
}

const HEALTH_CACHE_TTL_MS = 60_000;
const RESUME_ATTEMPTS = 11;
const MAX_BACKOFF_MS = 15_000;
const UNAVAILABLE_HEALTH: RunnerHealth = { ok: false, push: false, textingFirst: false };

let cachedHealth: { baseUrl: string; value: RunnerHealth; expiresAt: number } | null = null;

function clearHealthCache(): void {
  cachedHealth = null;
}

function isAbortError(error: unknown): boolean {
  return Boolean(error) && typeof error === "object" && (error as { name?: unknown }).name === "AbortError";
}

function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error && reason.name === "AbortError") return reason;
  if (typeof DOMException === "function") {
    return new DOMException("The operation was aborted.", "AbortError");
  }
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal.reason));
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError(signal?.reason));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function generationRunnerHealth(): Promise<RunnerHealth> {
  let target;
  try {
    target = remoteRuntimeTarget();
  } catch {
    return UNAVAILABLE_HEALTH;
  }
  if (!target) return UNAVAILABLE_HEALTH;

  const now = Date.now();
  if (cachedHealth && cachedHealth.baseUrl === target.baseUrl && now < cachedHealth.expiresAt) {
    return cachedHealth.value;
  }

  try {
    const response = await fetchRemoteRuntime(`${target.baseUrl}/runner/health`, {
      method: "GET",
      headers: remoteHeaders(target),
    });
    if (!response.ok) {
      cachedHealth = { baseUrl: target.baseUrl, value: UNAVAILABLE_HEALTH, expiresAt: now + HEALTH_CACHE_TTL_MS };
      return UNAVAILABLE_HEALTH;
    }
    const body = (await response.json()) as { ok?: unknown; push?: unknown; textingFirst?: unknown } | null;
    const ok = body?.ok === true;
    const value: RunnerHealth = {
      ok,
      push: ok && body?.push === true,
      textingFirst: ok && body?.textingFirst === true,
    };
    cachedHealth = { baseUrl: target.baseUrl, value, expiresAt: now + HEALTH_CACHE_TTL_MS };
    return value;
  } catch {
    cachedHealth = { baseUrl: target.baseUrl, value: UNAVAILABLE_HEALTH, expiresAt: now + HEALTH_CACHE_TTL_MS };
    return UNAVAILABLE_HEALTH;
  }
}

export async function generationRunnerAvailable(): Promise<boolean> {
  return (await generationRunnerHealth()).ok;
}

export const generationRunnerApi = {
  async start(input: Record<string, unknown>): Promise<{ jobId: string; alreadyRunning: boolean }> {
    const target = remoteRuntimeTarget();
    if (!target) throw remoteRuntimeNotConfiguredError();

    const headers = remotePrivilegedHeaders(target, { "Content-Type": "application/json" });

    let response: Response;
    try {
      response = await fetchRemoteRuntime(`${target.baseUrl}/runner/generate`, {
        method: "POST",
        headers,
        body: JSON.stringify({ input }),
      });
    } catch (error) {
      clearHealthCache();
      throw error;
    }

    if (response.status === 409) {
      const error = await readRemoteError(response);
      const jobId =
        error.details && typeof error.details === "object" && !Array.isArray(error.details)
          ? (error.details as { jobId?: unknown }).jobId
          : undefined;
      if (typeof jobId === "string" && jobId.trim()) {
        return { jobId: jobId.trim(), alreadyRunning: true };
      }
      throw error;
    }

    if (!response.ok) {
      clearHealthCache();
      throw await readRemoteError(response);
    }

    const body = (await response.json()) as { jobId?: unknown } | null;
    if (typeof body?.jobId !== "string" || !body.jobId.trim()) {
      throw new ApiError("Runner did not return a jobId.", 500, body);
    }
    return { jobId: body.jobId.trim(), alreadyRunning: false };
  },

  async *follow(jobId: string, signal?: AbortSignal): AsyncGenerator<{ type: string; data?: unknown }> {
    let from = 0;
    let attempts = 0;
    const path = `/runner/jobs/${encodeURIComponent(jobId)}/stream`;

    while (true) {
      if (signal?.aborted) {
        throw createAbortError(signal.reason);
      }
      try {
        for await (const event of streamRemoteJsonEvents(path, { from }, { signal })) {
          attempts = 0;
          if (event.type === "runner_end") {
            return;
          }
          from += 1;
          if (typeof event.type === "string") {
            yield {
              type: event.type,
              ...("data" in event ? { data: event.data } : {}),
            };
          }
        }
        if (signal?.aborted) {
          throw createAbortError(signal.reason);
        }
        if (attempts >= RESUME_ATTEMPTS) {
          throw new ApiError("Lost connection to the De-Koi server before the reply finished.", 503, {
            code: "remote_runtime_unreachable",
          });
        }
        attempts += 1;
        await sleepWithAbort(Math.min(1_000 * 2 ** (attempts - 1), MAX_BACKOFF_MS), signal);
      } catch (error) {
        if (signal?.aborted || isAbortError(error)) {
          throw createAbortError(signal?.reason ?? error);
        }
        if ((isRemoteRuntimeUnreachable(error) || error instanceof TypeError) && attempts < RESUME_ATTEMPTS) {
          attempts += 1;
          await sleepWithAbort(Math.min(1_000 * 2 ** (attempts - 1), MAX_BACKOFF_MS), signal);
          continue;
        }
        throw error;
      }
    }
  },

  async cancel(jobId: string): Promise<void> {
    const target = remoteRuntimeTarget();
    if (!target) throw remoteRuntimeNotConfiguredError();
    const response = await fetchRemoteRuntime(`${target.baseUrl}/runner/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: "POST",
      headers: remotePrivilegedHeaders(target, { "Content-Type": "application/json" }),
      body: "{}",
    });
    if (!response.ok) {
      throw await readRemoteError(response);
    }
  },

  async list(chatId?: string): Promise<RunnerJobSummary[]> {
    const target = remoteRuntimeTarget();
    if (!target) throw remoteRuntimeNotConfiguredError();
    const query = chatId?.trim() ? `?chatId=${encodeURIComponent(chatId.trim())}` : "";
    const response = await fetchRemoteRuntime(`${target.baseUrl}/runner/jobs${query}`, {
      method: "GET",
      headers: remotePrivilegedHeaders(target),
    });
    if (!response.ok) {
      throw await readRemoteError(response);
    }
    const body = (await response.json()) as { jobs?: unknown } | null;
    if (!Array.isArray(body?.jobs)) return [];
    return (
      body.jobs as Array<Partial<RunnerJobSummary> & Pick<RunnerJobSummary, "id" | "chatId" | "status" | "startedAt">>
    ).map((job) => ({
      ...job,
      input: job.input && typeof job.input === "object" ? job.input : {},
    }));
  },
};
