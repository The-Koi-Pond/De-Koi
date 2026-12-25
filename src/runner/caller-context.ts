// Propagates the HTTP caller's Admin Access privilege to loopback requests the runner makes on that caller's behalf.
// When a non-admin remote caller triggers a job, every fetch targeting `de-koi-server` carries
// `x-de-koi-runner-caller-admin: 0` so `de-koi-server` disables its loopback admin exemption and enforces ADMIN_SECRET.
import { AsyncLocalStorage } from "node:async_hooks";

export interface RunnerCallerContext {
  runtimeOrigin: string;
  callerIsAdmin: boolean;
  adminSecret: string | null;
}

export const RUNNER_CALLER_ADMIN_HEADER = "x-de-koi-runner-caller-admin";

const callerStorage = new AsyncLocalStorage<RunnerCallerContext>();
const WRAPPED_FETCH = Symbol.for("de-koi.runner.callerContextFetch");

function requestUrlOrigin(input: RequestInfo | URL): string | null {
  try {
    if (typeof input === "string") return new URL(input).origin;
    if (input instanceof URL) return input.origin;
    return new URL(input.url).origin;
  } catch {
    return null;
  }
}

function applyCallerContextHeaders(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  context: RunnerCallerContext,
): [RequestInfo | URL, RequestInit | undefined] {
  if (requestUrlOrigin(input) !== context.runtimeOrigin) return [input, init];
  const headers =
    init?.headers !== undefined
      ? new Headers(init.headers)
      : input instanceof Request
        ? new Headers(input.headers)
        : new Headers();
  if (!context.callerIsAdmin) {
    headers.set(RUNNER_CALLER_ADMIN_HEADER, "0");
    headers.delete("x-admin-secret");
  } else if (context.adminSecret && !headers.has("x-admin-secret")) {
    headers.set("x-admin-secret", context.adminSecret);
  }
  return [input, { ...init, headers }];
}

function installRunnerCallerFetchBridge(): void {
  const current = globalThis.fetch as (typeof fetch & { [WRAPPED_FETCH]?: boolean }) | undefined;
  if (!current || current[WRAPPED_FETCH]) return;
  const wrapped = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const context = callerStorage.getStore();
    if (!context) return current(input, init);
    const [nextInput, nextInit] = applyCallerContextHeaders(input, init, context);
    return current(nextInput, nextInit);
  }) as typeof fetch & { [WRAPPED_FETCH]?: boolean };
  wrapped[WRAPPED_FETCH] = true;
  globalThis.fetch = wrapped;
}

export function runWithRunnerCallerContext<T>(context: RunnerCallerContext, fn: () => T): T {
  installRunnerCallerFetchBridge();
  return callerStorage.run(context, fn);
}

/**
 * Snapshots the current caller privilege tier for deferred background callbacks without
 * retaining any user-supplied `adminSecret`, preventing cross-job privilege bleed when
 * another foreground job finishes last.
 */
export function bindDeferredRunnerCallerContext(callback: () => void): () => void {
  const captured = callerStorage.getStore();
  if (!captured) return callback;
  const scoped: RunnerCallerContext = {
    runtimeOrigin: captured.runtimeOrigin,
    callerIsAdmin: captured.callerIsAdmin,
    adminSecret: null,
  };
  return () => {
    installRunnerCallerFetchBridge();
    callerStorage.run(scoped, callback);
  };
}
