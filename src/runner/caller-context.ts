import { AsyncLocalStorage } from "node:async_hooks";

export const RUNNER_CALLER_ADMIN_HEADER = "x-de-koi-runner-caller-admin";

export interface RunnerCallerContext {
  runtimeOrigin: string;
  callerIsAdmin: boolean;
  adminSecret: string | null;
}

const CALLER_CONTEXT_FETCH_SYMBOL = Symbol.for("de-koi.runner.callerContextFetch");

type TaggedFetch = typeof fetch & { [CALLER_CONTEXT_FETCH_SYMBOL]?: boolean };

const callerContextStorage = new AsyncLocalStorage<RunnerCallerContext>();

function requestOrigin(input: RequestInfo | URL): string | null {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

function ensureCallerContextFetchWrapped(): void {
  const current = globalThis.fetch as TaggedFetch | undefined;
  if (typeof current !== "function" || current[CALLER_CONTEXT_FETCH_SYMBOL]) {
    return;
  }

  const baseFetch = current;
  const wrappedFetch: TaggedFetch = function runnerCallerContextFetch(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const context = callerContextStorage.getStore();
    if (!context || requestOrigin(input) !== context.runtimeOrigin) {
      return baseFetch(input, init);
    }

    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => {
        headers.set(key, value);
      });
    }

    if (!context.callerIsAdmin) {
      headers.set(RUNNER_CALLER_ADMIN_HEADER, "0");
      headers.delete("x-admin-secret");
    } else if (context.adminSecret && !headers.has("x-admin-secret")) {
      headers.set("x-admin-secret", context.adminSecret);
    }

    return baseFetch(input, { ...init, headers });
  };

  wrappedFetch[CALLER_CONTEXT_FETCH_SYMBOL] = true;
  globalThis.fetch = wrappedFetch;
}

ensureCallerContextFetchWrapped();

export function runWithRunnerCallerContext<T>(context: RunnerCallerContext, fn: () => T): T {
  ensureCallerContextFetchWrapped();
  return callerContextStorage.run(context, fn);
}

export function bindDeferredRunnerCallerContext(callback: () => void): () => void {
  const captured = callerContextStorage.getStore();
  if (!captured) {
    return () => callerContextStorage.exit(callback);
  }
  const scrubbed: RunnerCallerContext = {
    runtimeOrigin: captured.runtimeOrigin,
    callerIsAdmin: captured.callerIsAdmin,
    adminSecret: null,
  };
  return () => runWithRunnerCallerContext(scrubbed, callback);
}
