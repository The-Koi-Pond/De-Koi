import { isRecord } from "../../engine/shared/value-readers";
import { ApiError } from "./api-errors";
import {
  fetchRemoteRuntime,
  isRemoteRuntimeUnreachable,
  readRemoteError,
  remoteFetchInit,
  remoteHeaders,
  remotePrivilegedHeaders,
  remoteRuntimeNotConfiguredError,
  remoteRuntimeTarget,
  streamRemoteJsonEvents,
} from "./remote-runtime";

/** A reply running on the hosted runner, as listed by GET /runner/jobs. */
export interface RunnerJobSummary {
  id: string;
  chatId: string;
  status: "running" | "done" | "error" | "cancelled";
  startedAt: number;
  finishedAt: number | null;
  /**
   * Only the input fields readers need (fanficKind, continueMessageId, regenerateMessageId, replacesVersion,
   * parentChapter, fanficBatch, notes, forCharacterId, impersonate); prompts and attachments stay on the server.
   */
  input: Record<string, unknown>;
}

const HEALTH_CACHE_MS = 60_000;
/** 1 + 2 + 4 + 8 + 15 x 7 seconds of retries, about two minutes. */
const RESUME_ATTEMPTS = 11;
export interface RunnerHealth {
  ok: boolean;
  /** The runner can send phone notifications. */
  push: boolean;
  /** The runner sends "characters text first" messages itself, so tabs should not. */
  textingFirst: boolean;
}

const NO_RUNNER: RunnerHealth = { ok: false, push: false, textingFirst: false };
let health: { baseUrl: string; value: RunnerHealth; checkedAt: number } | null = null;

/**
 * True when this app talks to a hosted runtime that has the generation runner next to it (the Pi images ship it
 * from this version on). Cached for a minute; desktop installs never use it.
 */
export async function generationRunnerAvailable(): Promise<boolean> {
  return (await generationRunnerHealth()).ok;
}

export async function generationRunnerHealth(): Promise<RunnerHealth> {
  const target = remoteRuntimeTarget();
  if (!target) return NO_RUNNER;
  const now = Date.now();
  if (health && health.baseUrl === target.baseUrl && now - health.checkedAt < HEALTH_CACHE_MS) return health.value;
  let value = NO_RUNNER;
  try {
    const response = await fetch(
      `${target.baseUrl}/runner/health`,
      remoteFetchInit({ headers: remoteHeaders(target) }),
    );
    if (response.ok) {
      const body = (await response.json()) as { ok?: unknown; push?: unknown; textingFirst?: unknown };
      const ok = body.ok === true;
      value = { ok, push: ok && body.push === true, textingFirst: ok && body.textingFirst === true };
    }
  } catch {
    // No runner (older install, or the runner container is down): replies run in the tab as before.
    value = NO_RUNNER;
  }
  health = { baseUrl: target.baseUrl, value, checkedAt: now };
  return value;
}

async function runnerFetch(path: string, init: RequestInit): Promise<Response> {
  const target = remoteRuntimeTarget();
  if (!target) throw remoteRuntimeNotConfiguredError();
  try {
    const response = await fetchRemoteRuntime(
      `${target.baseUrl}${path}`,
      remoteFetchInit({
        ...init,
        headers: remotePrivilegedHeaders(target, { "content-type": "application/json", ...init.headers }),
      }),
    );
    if (!response.ok) throw await readRemoteError(response);
    return response;
  } catch (error) {
    // The runner may have gone away since the last health check: check again before the next reply goes to it.
    health = null;
    throw error;
  }
}

function waitForBackoff(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("The operation was aborted.", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("The operation was aborted.", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export const generationRunnerApi = {
  /**
   * Starts a reply on the runner. When the chat already has one running (409), returns that job instead, marked
   * `alreadyRunning`: this input was not started.
   */
  async start(input: Record<string, unknown>): Promise<{ jobId: string; alreadyRunning: boolean }> {
    let response: Response;
    try {
      response = await runnerFetch("/runner/generate", { method: "POST", body: JSON.stringify({ input }) });
    } catch (error) {
      const running =
        error instanceof ApiError && error.status === 409 && isRecord(error.details) ? error.details.jobId : null;
      if (typeof running === "string" && running) return { jobId: running, alreadyRunning: true };
      throw error;
    }
    const body = (await response.json()) as { jobId?: unknown };
    if (typeof body.jobId !== "string" || !body.jobId) throw new ApiError("The runner did not return a job id", 500);
    return { jobId: body.jobId, alreadyRunning: false };
  },

  /**
   * Every event of the job so far, then live ones, until it ends. Throws the job's error if it failed. A dropped
   * connection (phone asleep, wifi blip) is resumed from the last event received, for up to about two minutes.
   */
  async *follow(jobId: string, signal?: AbortSignal): AsyncGenerator<{ type: string; data?: unknown }> {
    let received = 0;
    let failures = 0;
    for (;;) {
      try {
        for await (const event of streamRemoteJsonEvents(
          `/runner/jobs/${encodeURIComponent(jobId)}/stream`,
          { from: received },
          { signal },
        )) {
          if (event.type === "runner_end") return;
          received += 1;
          failures = 0;
          yield event;
        }
        // The stream closed without runner_end (a proxy or network cut): resume below.
        if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
      } catch (error) {
        // HTTP errors and the job's own error come back as ApiError: those are final. Network failures are not,
        // including a server that can't be reached for a moment (phone asleep, wifi blip).
        if (signal?.aborted || (error instanceof ApiError && !isRemoteRuntimeUnreachable(error))) throw error;
      }
      failures += 1;
      if (failures > RESUME_ATTEMPTS)
        throw new ApiError(
          "Lost the connection to the reply on the De-Koi server. It may still finish there: reopen this chat in a minute to see it.",
          503,
        );
      await waitForBackoff(Math.min(15_000, 1_000 * 2 ** (failures - 1)), signal);
    }
  },

  async cancel(jobId: string): Promise<void> {
    await runnerFetch(`/runner/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST", body: "{}" });
  },

  async list(chatId: string): Promise<RunnerJobSummary[]> {
    const response = await runnerFetch(`/runner/jobs?chatId=${encodeURIComponent(chatId)}`, { method: "GET" });
    const body = (await response.json()) as { jobs?: unknown };
    return Array.isArray(body.jobs) ? (body.jobs as RunnerJobSummary[]) : [];
  },
};
