// ──────────────────────────────────────────────
// Generation runner: who may use it
// ──────────────────────────────────────────────
// The runner admits exactly the callers de-koi-server admits. The rules (TRUSTED_PROXIES, IP_ALLOWLIST, Basic Auth
// and its opt-outs, CSRF, rate limit) live only in Rust: for each request the runner sends de-koi-server the address
// its caller connected from plus the caller's access headers, and de-koi-server answers with the verdict its own gate
// would give that caller (src-tauri/src/http_server/runner_gate.rs). Anything but a clear answer refuses the request.
import type http from "node:http";

export const RUNNER_AUTHORIZE_PATH = "/internal/runner/authorize";

const ACCESS_CHECK_TIMEOUT_MS = 5_000;

/** The caller headers de-koi-server's gate reads; nothing else (cookies, bodies) is sent. */
const ACCESS_HEADERS = new Set([
  "authorization",
  "x-forwarded-for",
  "forwarded",
  "x-real-ip",
  "origin",
  "referer",
  "sec-fetch-site",
  "x-marinara-csrf",
  "x-admin-secret",
]);

export interface RunnerAccessRequest {
  /** The address the caller connected from (for nginx in front, nginx's address). */
  peer: string;
  method: string;
  /** The caller's access headers as [name, value] pairs, repeats kept. */
  headers: [string, string][];
}

export type RunnerAccessVerdict =
  { allowed: true; isAdmin?: boolean } | { allowed: false; status: number; message: string };

export type RunnerAccessCheck = (access: RunnerAccessRequest) => Promise<RunnerAccessVerdict>;

export function runnerAccessRequest(req: http.IncomingMessage): RunnerAccessRequest {
  const headers: [string, string][] = [];
  for (let index = 0; index + 1 < req.rawHeaders.length; index += 2) {
    const name = req.rawHeaders[index]!.toLowerCase();
    if (ACCESS_HEADERS.has(name)) headers.push([name, req.rawHeaders[index + 1]!]);
  }
  return { peer: req.socket.remoteAddress ?? "", method: req.method ?? "GET", headers };
}

function refused(message: string): RunnerAccessVerdict {
  return { allowed: false, status: 503, message };
}

/**
 * Asks de-koi-server at `runtimeUrl` for its verdict. `runtimeAuth` is the runner's own Authorization header for that
 * call (credentials in the URL are moved there, since fetch refuses them in the URL).
 */
export async function checkRunnerAccess(
  runtimeUrl: string,
  runtimeAuth: string | null,
  access: RunnerAccessRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<RunnerAccessVerdict> {
  const url = new URL(RUNNER_AUTHORIZE_PATH, runtimeUrl);
  url.username = "";
  url.password = "";
  let body: unknown;
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(runtimeAuth ? { authorization: runtimeAuth } : {}) },
      body: JSON.stringify(access),
      signal: AbortSignal.timeout(ACCESS_CHECK_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.error(`[runner] de-koi-server refused the access check (HTTP ${response.status})`);
      return refused("The De-Koi server couldn't check this request");
    }
    body = await response.json();
  } catch (error) {
    console.error("[runner] couldn't reach de-koi-server to check access:", error);
    return refused("The De-Koi server couldn't be reached to check this request");
  }
  const verdict = body as { allowed?: unknown; isAdmin?: unknown; status?: unknown; message?: unknown } | null;
  if (verdict?.allowed === true) {
    return typeof verdict.isAdmin === "boolean" ? { allowed: true, isAdmin: verdict.isAdmin } : { allowed: true };
  }
  if (verdict?.allowed === false && typeof verdict.status === "number") {
    return {
      allowed: false,
      status: verdict.status,
      message: typeof verdict.message === "string" ? verdict.message : "Forbidden",
    };
  }
  return refused("The De-Koi server gave no access verdict");
}
