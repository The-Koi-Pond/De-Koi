import type http from "node:http";

export const RUNNER_AUTHORIZE_PATH = "/internal/runner/authorize";

export interface RunnerAccessRequest {
  peer: string;
  method: string;
  headers: Array<[string, string]>;
}

export type RunnerAccessVerdict =
  { allowed: true; isAdmin?: boolean } | { allowed: false; status: number; message: string };

export type RunnerAccessCheck = (access: RunnerAccessRequest) => Promise<RunnerAccessVerdict>;

const FORWARDED_ACCESS_HEADERS = new Set([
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

const ACCESS_CHECK_TIMEOUT_MS = 5_000;

export function runnerAccessRequest(req: http.IncomingMessage): RunnerAccessRequest {
  const headers: Array<[string, string]> = [];
  const raw = req.rawHeaders ?? [];
  for (let index = 0; index + 1 < raw.length; index += 2) {
    const name = raw[index]!.toLowerCase();
    if (FORWARDED_ACCESS_HEADERS.has(name)) {
      headers.push([name, raw[index + 1]!]);
    }
  }
  return {
    peer: req.socket?.remoteAddress ?? "",
    method: req.method ?? "GET",
    headers,
  };
}

function failClosed(message: string): RunnerAccessVerdict {
  return { allowed: false, status: 503, message };
}

export async function checkRunnerAccess(
  runtimeUrl: string,
  runtimeAuth: string | null,
  access: RunnerAccessRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<RunnerAccessVerdict> {
  const target = new URL(RUNNER_AUTHORIZE_PATH, runtimeUrl);
  target.username = "";
  target.password = "";

  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (runtimeAuth) {
    headers.authorization = runtimeAuth;
  }

  let response: Response;
  try {
    response = await fetchImpl(target.toString(), {
      method: "POST",
      headers,
      body: JSON.stringify(access),
      signal: AbortSignal.timeout(ACCESS_CHECK_TIMEOUT_MS),
    });
  } catch (error) {
    console.error("[runner/access] failed to reach runtime authorization endpoint:", error);
    return failClosed("Runtime authorization check failed");
  }

  if (!response.ok) {
    console.error(`[runner/access] runtime authorization endpoint returned HTTP ${response.status}`);
    return failClosed("Runtime authorization check unavailable");
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    console.error("[runner/access] runtime authorization endpoint returned invalid JSON:", error);
    return failClosed("Runtime authorization returned invalid response");
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    console.error("[runner/access] runtime authorization verdict was not an object");
    return failClosed("Runtime authorization returned invalid verdict");
  }

  const verdict = body as Record<string, unknown>;
  if (verdict.allowed === true) {
    return typeof verdict.isAdmin === "boolean" ? { allowed: true, isAdmin: verdict.isAdmin } : { allowed: true };
  }

  if (
    verdict.allowed === false &&
    typeof verdict.status === "number" &&
    Number.isInteger(verdict.status) &&
    verdict.status >= 400 &&
    verdict.status <= 599 &&
    typeof verdict.message === "string" &&
    verdict.message.length > 0
  ) {
    return {
      allowed: false,
      status: verdict.status,
      message: verdict.message,
    };
  }

  console.error("[runner/access] runtime authorization returned malformed verdict");
  return failClosed("Runtime authorization returned invalid verdict");
}
