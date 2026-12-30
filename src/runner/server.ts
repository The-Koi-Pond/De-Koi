// HTTP server for the hosted generation runner: streams replies, runs fanfic follow-ups, autonomous texts, and push.
import { randomUUID } from "node:crypto";
import http from "node:http";
import { LOCAL_SIDECAR_CONNECTION_ID } from "../engine/contracts/types/sidecar";
import { sentMediaFromEvents, sentMediaTitle } from "../engine/modes/chat/core/sent-media";
import { FANFIC_STEPS_ON_SERVER_EVENT } from "../engine/modes/fanfic/batch";
import { errorMessage } from "../engine/shared/error-text";
import { isRecord } from "../engine/shared/value-readers";
import { ApiError } from "../shared/api/api-errors";
import { storageApi } from "../shared/api/storage-api";
import { checkRunnerAccess, runnerAccessRequest, type RunnerAccessCheck } from "./access";
import { startAutonomousScheduler, type PresenceStatus } from "./autonomous";
import { runWithRunnerCallerContext, type RunnerCallerContext } from "./caller-context";
import { configureRuntime, fanficStepRunners, isFanficJobInput, nextRunnerJobInput, runGenerationJob } from "./engine";
import {
  FanficStepQueue,
  fanficStepsAfterFailedJob,
  fanficStepsAfterJob,
  fanficStepsAfterStoppedJob,
} from "./fanfic-steps";
import { JobRegistry, type RunnerJob } from "./jobs";
import { PushStore } from "./push-store";

interface RunnerConfig {
  runtimeUrl: string;
  addr: string;
  basicAuth: string | null;
}

interface RunnerFeatures {
  push: PushStore | null;
  textingFirst: boolean;
}

class HttpRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const MAX_BODY_BYTES = 8 * 1024 * 1024;
const PRUNE_INTERVAL_MS = 60_000;
const SSE_KEEPALIVE_MS = 15_000;
const SCREEN_WATCHING_MS = 90_000;

const PUBLIC_JOB_INPUT_KEYS = [
  "fanficKind",
  "continueMessageId",
  "regenerateMessageId",
  "replacesVersion",
  "parentChapter",
  "fanficBatch",
  "fanficPlanAfterPolish",
  "notes",
  "forCharacterId",
  "impersonate",
] as const;

function originOf(rawUrl: string): string {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return "";
  }
}

function firstHeader(req: http.IncomingMessage, name: string): string | null {
  const value = req.headers[name];
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return null;
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded) return;
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let rejected = false;

    req.on("data", (chunk: Buffer | string) => {
      if (rejected) return;
      const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      total += buf.length;
      if (total > MAX_BODY_BYTES) {
        rejected = true;
        reject(new HttpRequestError(413, "Request body too large"));
        return;
      }
      chunks.push(buf);
    });

    req.on("error", (error) => {
      if (rejected) return;
      rejected = true;
      reject(error);
    });

    req.on("end", () => {
      if (rejected) return;
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) {
        resolve({});
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        reject(new HttpRequestError(400, "Invalid JSON body"));
        return;
      }
      if (!isRecord(parsed)) {
        reject(new HttpRequestError(400, "Request body must be a JSON object"));
        return;
      }
      resolve(parsed);
    });
  });
}

function jobSummary(job: RunnerJob) {
  const input: Record<string, unknown> = {};
  for (const key of PUBLIC_JOB_INPUT_KEYS) {
    if (key in job.input && job.input[key] !== undefined) {
      input[key] = job.input[key];
    }
  }
  return {
    id: job.id,
    chatId: job.chatId,
    status: job.status,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    input,
  };
}

function inputUsesLocalSidecar(input: Record<string, unknown>): boolean {
  if (input.connectionId === LOCAL_SIDECAR_CONNECTION_ID) return true;
  if (isRecord(input.agentConnectionOverrides)) {
    for (const value of Object.values(input.agentConnectionOverrides)) {
      if (value === LOCAL_SIDECAR_CONNECTION_ID) return true;
    }
  }
  return false;
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function extractErrorCode(error: unknown): string | null {
  if (error instanceof ApiError && isRecord(error.details) && typeof error.details.code === "string") {
    return error.details.code || null;
  }
  if (isRecord(error) && typeof error.code === "string" && error.code) {
    return error.code;
  }
  if (isRecord(error) && isRecord(error.details) && typeof error.details.code === "string" && error.details.code) {
    return error.details.code;
  }
  return null;
}

async function resolveChatName(chatId: string): Promise<string> {
  try {
    const chat = await storageApi.get<Record<string, unknown>>("chats", chatId);
    if (isRecord(chat) && typeof chat.name === "string" && chat.name.trim()) {
      return chat.name.trim();
    }
  } catch {
    // Fall back to app title if chat name lookup fails.
  }
  return "De-Koi";
}

function parseListenAddr(addr: string): { host: string; port: number } {
  const trimmed = addr.trim();
  if (trimmed.startsWith("[")) {
    const closing = trimmed.indexOf("]");
    if (closing !== -1) {
      const host = trimmed.slice(1, closing);
      const port = Number(trimmed.slice(closing + 1).replace(/^:/, ""));
      if (Number.isInteger(port) && port >= 0 && port <= 65535) return { host, port };
    }
  }
  const lastColon = trimmed.lastIndexOf(":");
  if (lastColon !== -1) {
    const host = trimmed.slice(0, lastColon) || "0.0.0.0";
    const port = Number(trimmed.slice(lastColon + 1));
    if (Number.isInteger(port) && port >= 0 && port <= 65535) return { host, port };
  }
  return { host: "0.0.0.0", port: 8790 };
}

export function createRunnerServer(
  config: RunnerConfig,
  registry: JobRegistry = new JobRegistry(),
  features: RunnerFeatures = { push: null, textingFirst: false },
  checkAccess: RunnerAccessCheck = (access) => checkRunnerAccess(config.runtimeUrl, config.basicAuth, access),
): http.Server {
  configureRuntime(config.runtimeUrl);

  const runtimeOrigin = originOf(config.runtimeUrl);
  const fanficStepQueue = new FanficStepQueue(fanficStepRunners);
  const openStreams = new Set<AbortController>();
  const presence: { status: PresenceStatus; visibleAt: number } = { status: "idle", visibleAt: 0 };

  const screenWatching = () => Date.now() - presence.visibleAt < SCREEN_WATCHING_MS;
  const effectivePresence = (): PresenceStatus => {
    if (presence.status === "dnd") return "dnd";
    if (presence.status === "active" && screenWatching()) return "active";
    return "idle";
  };

  const notifyReplyFinished = async (job: RunnerJob): Promise<void> => {
    if (!features.push || job.autonomous || registry.followers(job) > 0 || screenWatching()) return;
    if (!job.events.some((event) => event.type === "assistant_message")) return;
    const chatName = await resolveChatName(job.chatId);
    const fanfic = isFanficJobInput(job.input);
    const media = fanfic ? null : sentMediaFromEvents(job.events);
    const title = fanfic ? `${chatName} — chapter ready` : (sentMediaTitle(chatName, media) ?? chatName);
    const body = fanfic ? "Open De-Koi to read it." : media ? "Open De-Koi to see it." : "Your reply is ready.";
    await features.push.notifyAll({ title, body, chatId: job.chatId, tag: `chat:${job.chatId}` }).catch((error) => {
      console.warn(`[runner] Failed to send reply-ready push for chat ${job.chatId}:`, error);
    });
  };

  const startJob = (
    chatId: string,
    input: Record<string, unknown>,
    callerContext: RunnerCallerContext,
    autonomous = false,
  ): RunnerJob => {
    const job = registry.create(randomUUID(), chatId, input, autonomous);

    void runWithRunnerCallerContext(callerContext, async () => {
      let finalStatus: "done" | "error" | "cancelled" = "done";
      let nextInput: Record<string, unknown> | null = null;
      try {
        for await (const event of runGenerationJob(job.input, job.controller.signal)) {
          registry.push(job, event);
        }
        if (job.controller.signal.aborted) {
          finalStatus = "cancelled";
        } else {
          nextInput = await nextRunnerJobInput(job.input, job.events).catch((error: unknown) => {
            console.warn(`[runner] Failed to compute follow-up fanfic job for chat ${chatId}:`, error);
            return null;
          });
          if (registry.followers(job) === 0) {
            const steps = fanficStepsAfterJob(job.input, job.events, nextInput);
            if (steps) {
              registry.push(job, { type: FANFIC_STEPS_ON_SERVER_EVENT });
              void fanficStepQueue.run(steps);
            }
          }
        }
      } catch (error) {
        if (job.controller.signal.aborted || isAbortError(error)) {
          finalStatus = "cancelled";
        } else {
          finalStatus = "error";
          const code = extractErrorCode(error);
          registry.push(job, {
            type: "error",
            data: {
              message: errorMessage(error),
              ...(code ? { code } : {}),
            },
          });
          if (registry.followers(job) === 0) {
            const steps = fanficStepsAfterFailedJob(job.input);
            if (steps) {
              registry.push(job, { type: FANFIC_STEPS_ON_SERVER_EVENT });
              void fanficStepQueue.run(steps);
            }
          }
        }
      } finally {
        if (finalStatus === "cancelled" && registry.followers(job) === 0) {
          const steps = fanficStepsAfterStoppedJob(job.input, job.events);
          if (steps) {
            registry.push(job, { type: FANFIC_STEPS_ON_SERVER_EVENT });
            void fanficStepQueue.run(steps);
          }
        }
        registry.finish(job, finalStatus);
        if (finalStatus === "done" && nextInput) {
          startJob(chatId, nextInput, callerContext, false);
        } else if (finalStatus === "done") {
          void notifyReplyFinished(job);
        }
      }
    });

    return job;
  };

  const authorize = async (
    req: http.IncomingMessage,
  ): Promise<{ ok: true; callerContext: RunnerCallerContext } | { ok: false; status: number; message: string }> => {
    const verdict = await checkAccess(runnerAccessRequest(req));
    if (!verdict.allowed) {
      return { ok: false, status: verdict.status, message: verdict.message };
    }
    if (req.method === "POST" && firstHeader(req, "x-marinara-csrf")?.trim() !== "1") {
      return { ok: false, status: 403, message: "Missing CSRF header" };
    }
    const callerIsAdmin = verdict.isAdmin === true;
    const rawAdminSecret = firstHeader(req, "x-admin-secret")?.trim() || null;
    return {
      ok: true,
      callerContext: {
        runtimeOrigin,
        callerIsAdmin,
        adminSecret: callerIsAdmin ? rawAdminSecret : null,
      },
    };
  };

  const handleRequest = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", "http://runner.local");
    const pathname = url.pathname;

    if (method === "GET" && pathname === "/runner/health") {
      const running = registry.list().filter((job) => job.status === "running").length;
      sendJson(res, 200, {
        ok: true,
        version: 1,
        running,
        push: features.push !== null,
        textingFirst: features.textingFirst,
      });
      return;
    }

    const auth = await authorize(req);
    if (!auth.ok) {
      sendJson(res, auth.status, { error: auth.message });
      return;
    }

    if (method === "POST" && pathname === "/runner/presence") {
      const body = await readJsonBody(req);
      if (body.status === "active" || body.status === "dnd" || body.status === "idle") {
        presence.status = body.status;
      }
      if (body.visible === true) {
        presence.visibleAt = Date.now();
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (pathname.startsWith("/runner/push/")) {
      if (!features.push) {
        sendJson(res, 503, { error: "Phone notifications are not enabled on this runner" });
        return;
      }
      if (method === "GET" && pathname === "/runner/push/public-key") {
        sendJson(res, 200, { publicKey: features.push.publicKey });
        return;
      }
      if (method === "POST" && pathname === "/runner/push/subscribe") {
        const body = await readJsonBody(req);
        try {
          features.push.subscribe(body.subscription, typeof body.label === "string" ? body.label : "");
        } catch (error) {
          sendJson(res, 400, { error: errorMessage(error) });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }
      if (method === "POST" && pathname === "/runner/push/unsubscribe") {
        const body = await readJsonBody(req);
        if (typeof body.endpoint === "string" && body.endpoint.trim()) {
          features.push.unsubscribe(body.endpoint);
        }
        sendJson(res, 200, { ok: true });
        return;
      }
      if (method === "POST" && pathname === "/runner/push/test") {
        const body = await readJsonBody(req);
        const payload = {
          title: "De-Koi",
          body: "Phone notifications are working.",
          tag: "de-koi-test",
        };
        if (typeof body.endpoint === "string" && body.endpoint.trim()) {
          const result = await features.push.notifyOne(body.endpoint, payload);
          sendJson(res, 200, { result });
        } else {
          const counts = await features.push.notifyAll(payload);
          sendJson(res, 200, counts);
        }
        return;
      }
    }

    if (method === "POST" && pathname === "/runner/generate") {
      const body = await readJsonBody(req);
      if (!isRecord(body.input)) {
        sendJson(res, 400, { error: "Missing generation input" });
        return;
      }
      const chatId = typeof body.input.chatId === "string" ? body.input.chatId.trim() : "";
      if (!chatId) {
        sendJson(res, 400, { error: "Missing chatId" });
        return;
      }
      if (!auth.callerContext.callerIsAdmin && inputUsesLocalSidecar(body.input)) {
        sendJson(res, 403, { error: "Local AI sidecar requires Admin Access on this server." });
        return;
      }
      const running = registry.runningForChat(chatId);
      if (running) {
        sendJson(res, 409, { error: "A reply is already running for this chat", jobId: running.id });
        return;
      }
      const job = startJob(chatId, body.input, auth.callerContext, false);
      sendJson(res, 202, { jobId: job.id });
      return;
    }

    if (method === "GET" && pathname === "/runner/jobs") {
      const chatId = url.searchParams.get("chatId")?.trim() || undefined;
      sendJson(res, 200, { jobs: registry.list(chatId).map(jobSummary) });
      return;
    }

    const cancelMatch = method === "POST" ? pathname.match(/^\/runner\/jobs\/([^/]+)\/cancel$/) : null;
    if (cancelMatch) {
      await readJsonBody(req);
      const job = registry.get(decodeURIComponent(cancelMatch[1]!));
      if (!job) {
        sendJson(res, 404, { error: "Job not found" });
        return;
      }
      job.controller.abort();
      sendJson(res, 200, { status: job.status });
      return;
    }

    const streamMatch = method === "POST" ? pathname.match(/^\/runner\/jobs\/([^/]+)\/stream$/) : null;
    if (streamMatch) {
      const body = await readJsonBody(req);
      const job = registry.get(decodeURIComponent(streamMatch[1]!));
      if (!job) {
        sendJson(res, 404, { error: "Job not found" });
        return;
      }
      const from =
        typeof body.from === "number" && Number.isFinite(body.from) && body.from >= 0 ? Math.floor(body.from) : 0;

      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      });
      res.flushHeaders?.();

      const streamAbort = new AbortController();
      openStreams.add(streamAbort);
      let clientClosed = false;
      const onClose = () => {
        if (!res.writableEnded) clientClosed = true;
        streamAbort.abort();
      };
      res.on("close", onClose);
      req.socket?.on("close", onClose);

      const keepAlive = setInterval(() => {
        if (!clientClosed && !res.writableEnded) {
          res.write(": keep-alive\n\n");
        }
      }, SSE_KEEPALIVE_MS);
      keepAlive.unref();

      try {
        for await (const event of registry.follow(job, streamAbort.signal, from)) {
          if (clientClosed || res.writableEnded) break;
          res.write(`data: ${JSON.stringify(event)}\n\n`);
        }
        if (!clientClosed && !res.writableEnded) {
          res.write(`data: ${JSON.stringify({ type: "runner_end" })}\n\n`);
          res.end();
        }
      } finally {
        clearInterval(keepAlive);
        openStreams.delete(streamAbort);
        res.off("close", onClose);
        req.socket?.off("close", onClose);
      }
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  };

  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch((error: unknown) => {
      if (error instanceof HttpRequestError) {
        sendJson(res, error.status, { error: error.message });
        return;
      }
      console.error("[runner] Unhandled request error:", error);
      sendJson(res, 500, { error: "Internal runner error" });
    });
  });

  const stopPrune = registry.pruneEvery(PRUNE_INTERVAL_MS);
  const autonomousCallerContext: RunnerCallerContext = {
    runtimeOrigin,
    callerIsAdmin: false,
    adminSecret: null,
  };
  const stopAutonomous = features.textingFirst
    ? startAutonomousScheduler({
        startJob: (input) => startJob(String(input.chatId ?? ""), input, autonomousCallerContext, true),
        runningForChat: (chatId) => registry.runningForChat(chatId),
        waitForJob: async (job) => {
          const status = await registry.wait(job);
          return status === "done" && job.events.some((event) => event.type === "assistant_message");
        },
        presence: effectivePresence,
        onTexted: async (chat, character, details) => {
          if (!features.push || screenWatching()) return;
          const title = sentMediaTitle(character.name, details.media) ?? character.name;
          const body = details.media ? "Open De-Koi to see it." : `New message in ${chat.name}`;
          await features.push.notifyAll({ title, body, chatId: chat.id, tag: `chat:${chat.id}` });
        },
      })
    : null;

  server.on("close", () => {
    stopPrune();
    stopAutonomous?.();
    for (const controller of openStreams) controller.abort();
    openStreams.clear();
  });

  return server;
}

export function startRunner(env: NodeJS.ProcessEnv = process.env): http.Server {
  const rawRuntimeUrl = env.DE_KOI_RUNTIME_URL?.trim() || "http://de-koi-server:8787";
  const addr = env.DE_KOI_RUNNER_ADDR?.trim() || "0.0.0.0:8790";
  const user = env.BASIC_AUTH_USER?.trim() ?? "";
  const pass = env.BASIC_AUTH_PASS ?? "";

  let runtimeUrl = rawRuntimeUrl;
  let basicAuth: string | null = null;
  if (user || pass) {
    basicAuth = `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
    try {
      const parsed = new URL(rawRuntimeUrl);
      if (!parsed.username && !parsed.password) {
        parsed.username = user;
        parsed.password = pass;
        runtimeUrl = parsed.toString();
      }
    } catch {
      // Keep raw runtime URL if it could not be parsed.
    }
  } else {
    try {
      const parsed = new URL(rawRuntimeUrl);
      if (parsed.username || parsed.password) {
        const decodedUser = decodeURIComponent(parsed.username);
        const decodedPass = decodeURIComponent(parsed.password);
        basicAuth = `Basic ${Buffer.from(`${decodedUser}:${decodedPass}`).toString("base64")}`;
      }
    } catch {
      // Ignore unparseable URL credentials.
    }
  }

  const textingFirst = env.DE_KOI_RUNNER_TEXTING_FIRST !== "0";
  let push: PushStore | null = null;
  try {
    push = PushStore.forEnv(env);
  } catch (error) {
    console.warn("[runner] Phone notifications disabled (could not initialize push store):", error);
  }

  const server = createRunnerServer({ runtimeUrl, addr, basicAuth }, new JobRegistry(), { push, textingFirst });
  const { host, port } = parseListenAddr(addr);
  server.listen(port, host, () => {
    console.log(`[runner] listening on ${host}:${port}`);
  });
  return server;
}
