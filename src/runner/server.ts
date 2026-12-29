// ──────────────────────────────────────────────
// Generation runner (hosted installs)
// ──────────────────────────────────────────────
// Runs replies on the server instead of in the browser tab, so a reply keeps going (and gets saved) when the tab
// closes or the phone locks. It runs the same engine code as the app (startGeneration) against the de-koi-server
// runtime API, with the same storage/LLM adapters the web app uses in remote mode. Fanfic chapter writes run here
// too (startFanficGeneration); a chapter's auto-polish and a "write all" run's next chapter chain as jobs finish, and
// a chapter that finishes with no screen following it gets its ledger update and re-plan here (fanfic-steps.ts).
//
//   GET  /runner/health
//   POST /runner/generate            { input }  -> { jobId }   (409 + jobId when the chat already has one running)
//   POST /runner/jobs/{id}/stream    { from? } server-sent events from event #from (default 0), live ones, then runner_end
//   POST /runner/jobs/{id}/cancel
//   GET  /runner/jobs?chatId=...     running and recently finished jobs
//
// Every route but /runner/health admits exactly the callers de-koi-server admits: de-koi-server judges each request
// (see access.ts), so IP_ALLOWLIST, TRUSTED_PROXIES, Basic Auth and the trusted-network opt-ins all apply here too.
//
// Env: DE_KOI_RUNTIME_URL (default http://de-koi-server:8787), DE_KOI_RUNNER_ADDR (default 0.0.0.0:8790),
// BASIC_AUTH_USER / BASIC_AUTH_PASS (sent on the runner's own calls to de-koi-server).
import http from "node:http";
import { randomUUID } from "node:crypto";
import { checkRunnerAccess, runnerAccessRequest, type RunnerAccessCheck } from "./access";
import { runWithRunnerCallerContext, type RunnerCallerContext } from "./caller-context";
import { JobRegistry, type RunnerEvent, type RunnerJob } from "./jobs";
import { runGenerationJob, configureRuntime, fanficStepRunners, isFanficJobInput, nextRunnerJobInput } from "./engine";
import { LOCAL_SIDECAR_CONNECTION_ID } from "../engine/contracts/types/sidecar";
import { FANFIC_STEPS_ON_SERVER_EVENT, fanficWriteSavedFinished } from "../engine/modes/fanfic/batch";
import {
  FanficStepQueue,
  fanficStepsAfterFailedJob,
  fanficStepsAfterJob,
  fanficStepsAfterStoppedJob,
} from "./fanfic-steps";
import { sentMediaFromEvents, sentMediaTitle, type SentMediaKind } from "../engine/modes/chat/core/sent-media";
import { startAutonomousScheduler, type PresenceStatus } from "./autonomous";
import { PushStore } from "./push-store";
import { storageApi } from "../shared/api/storage-api";

const VERSION = 1;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
/** How often finished jobs past their TTL are freed, whether or not anyone lists them. */
const PRUNE_INTERVAL_MS = 60_000;

interface RunnerConfig {
  runtimeUrl: string;
  addr: string;
  /** The runner's own Authorization header for its calls to de-koi-server. */
  basicAuth: string | null;
}

function readConfig(env: NodeJS.ProcessEnv): RunnerConfig {
  const user = env.BASIC_AUTH_USER?.trim() ?? "";
  const pass = env.BASIC_AUTH_PASS ?? "";
  const runtime = new URL(env.DE_KOI_RUNTIME_URL?.trim() || "http://de-koi-server:8787");
  if (user) {
    runtime.username = encodeURIComponent(user);
    runtime.password = encodeURIComponent(pass);
  }
  return {
    runtimeUrl: runtime.toString(),
    addr: env.DE_KOI_RUNNER_ADDR?.trim() || "0.0.0.0:8790",
    basicAuth: user ? `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}` : null,
  };
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "Request body too large");
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new HttpError(400, "Expected a JSON object");
  return parsed as Record<string, unknown>;
}

/**
 * The input fields the app reads back from GET /runner/jobs (reattaching to a reply or a fanfic write, fanfic Retry).
 * Prompts, messages and attachments stay on the server.
 */
const LISTED_INPUT_KEYS = [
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

function jobSummary(job: RunnerJob) {
  const input: Record<string, string | number | boolean> = {};
  for (const key of LISTED_INPUT_KEYS) {
    const value = job.input[key];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") input[key] = value;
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

interface RunnerFeatures {
  /** Phone notifications; null when the runner can't keep its key file. */
  push: PushStore | null;
  /** Run "characters text first" here instead of in the tabs. */
  textingFirst: boolean;
}

/** A screen counts as watching for this long after it last said it was visible. */
const WATCHING_MS = 90_000;
/** Reported status counts for this long; after that the user is treated as away ("idle"). */
const PRESENCE_MS = 5 * 60_000;

async function characterName(characterId: unknown): Promise<string> {
  if (typeof characterId !== "string" || !characterId) return "A character";
  const row = await storageApi.get<{ name?: unknown; data?: { name?: unknown } }>("characters", characterId);
  const name = row?.data?.name ?? row?.name;
  return typeof name === "string" && name.trim() ? name.trim() : "A character";
}

async function chatName(chatId: string): Promise<string> {
  const row = await storageApi.get<{ name?: unknown }>("chats", chatId);
  return typeof row?.name === "string" && row.name.trim() ? `"${row.name.trim()}"` : "your fic";
}

/** The job to chain after `job` (a polish, or the next "write all" chapter); a failed lookup ends the run instead. */
async function nextJobAfter(job: RunnerJob): Promise<Record<string, unknown> | null> {
  try {
    return await nextRunnerJobInput(job.input, job.events);
  } catch (error) {
    console.error(`[runner] couldn't check for the next chapter of chat ${job.chatId}:`, error);
    return null;
  }
}

function savedReplyCharacterId(job: RunnerJob): string | null | undefined {
  const saved = [...job.events].reverse().find((event) => event.type === "assistant_message");
  if (!saved) return undefined;
  const data = saved.data as { characterId?: unknown } | null | undefined;
  return typeof data?.characterId === "string" ? data.characterId : null;
}

export function createRunnerServer(
  config: RunnerConfig,
  registry = new JobRegistry(),
  features: RunnerFeatures = { push: null, textingFirst: false },
  checkAccess: RunnerAccessCheck = (access) => checkRunnerAccess(config.runtimeUrl, config.basicAuth, access),
): http.Server {
  configureRuntime(config.runtimeUrl);
  const presence = { status: "idle" as PresenceStatus, reportedAt: 0, visibleAt: 0 };
  const someoneWatching = () => Date.now() - presence.visibleAt < WATCHING_MS;
  const presenceStatus = (): PresenceStatus =>
    Date.now() - presence.reportedAt < PRESENCE_MS ? presence.status : "idle";
  const fanficSteps = new FanficStepQueue(fanficStepRunners);

  const notify = (
    chatId: string,
    name: string,
    reason: "texted" | "replied" | "chapter" | "all-chapters",
    /** A text that was a voice note or carried a photo says so (never its content). */
    media: SentMediaKind | null = null,
  ) => {
    if (!features.push || features.push.count === 0 || someoneWatching()) return;
    const titles = {
      texted: `${name} texted you`,
      replied: `${name} replied`,
      chapter: `New chapter of ${name}`,
      "all-chapters": `${name}: every chapter is written`,
    };
    void features.push
      .notifyAll({
        title: sentMediaTitle(name, media) ?? titles[reason],
        body: "Open De-Koi to read it.",
        chatId,
        tag: `de-koi-chat-${chatId}`,
      })
      .then((counts) => {
        if (counts.failed) console.warn(`[runner] ${counts.failed} notification(s) failed to send`);
      })
      .catch((error) => {
        console.warn("[runner] push notification failed:", error);
      });
  };

  const runtimeOrigin = new URL(config.runtimeUrl).origin;

  const requestAdminSecret = (req: http.IncomingMessage): string | null => {
    const raw = req.headers["x-admin-secret"];
    const value = Array.isArray(raw) ? raw[0] : raw;
    const trimmed = value?.trim() ?? "";
    return trimmed ? trimmed : null;
  };

  const inputTargetsLocalSidecar = (input: Record<string, unknown>): boolean => {
    if (input.connectionId === LOCAL_SIDECAR_CONNECTION_ID) return true;
    const overrides = input.agentConnectionOverrides;
    if (overrides && typeof overrides === "object" && !Array.isArray(overrides)) {
      for (const value of Object.values(overrides as Record<string, unknown>)) {
        if (value === LOCAL_SIDECAR_CONNECTION_ID) return true;
      }
    }
    return false;
  };

  const authorize = async (req: http.IncomingMessage): Promise<RunnerCallerContext> => {
    const verdict = await checkAccess(runnerAccessRequest(req));
    if (!verdict.allowed) throw new HttpError(verdict.status, verdict.message);
    // Every POST here starts, stops or changes something: always ask for the header a cross-site form can't send.
    if (req.method === "POST" && req.headers["x-marinara-csrf"] !== "1") {
      throw new HttpError(403, "Missing CSRF header");
    }
    const callerIsAdmin = verdict.isAdmin === true;
    return {
      runtimeOrigin,
      callerIsAdmin,
      adminSecret: callerIsAdmin ? requestAdminSecret(req) : null,
    };
  };

  const serverOwnedCallerContext: RunnerCallerContext = {
    runtimeOrigin,
    callerIsAdmin: true,
    adminSecret: null,
  };

  const startJob = (
    input: Record<string, unknown>,
    autonomous = false,
    callerContext: RunnerCallerContext = serverOwnedCallerContext,
  ): RunnerJob => {
    const chatId = typeof input.chatId === "string" ? input.chatId.trim() : "";
    if (!chatId) throw new HttpError(400, "input.chatId is required");
    if (!callerContext.callerIsAdmin && inputTargetsLocalSidecar(input)) {
      throw new HttpError(403, "Local AI sidecar requires Admin Access on this server.");
    }
    const running = registry.runningForChat(chatId);
    if (running) throw new HttpError(409, "A reply is already running for this chat", { jobId: running.id });
    const job = registry.create(randomUUID(), chatId, input, autonomous);
    void runWithRunnerCallerContext(callerContext, async () => {
      try {
        for await (const event of runGenerationJob(input, job.controller.signal)) registry.push(job, event);
        // Decided before this job ends, so a screen that sees it end finds the next chapter already running.
        const next = job.controller.signal.aborted ? null : await nextJobAfter(job);
        const watched = registry.followers(job) > 0;
        // A fanfic chapter no screen is following gets its after-chapter steps here. The event goes in before the
        // job ends, so a screen that catches up on the job later sees the runner has them and leaves them be.
        const steps = job.controller.signal.aborted || watched ? null : fanficStepsAfterJob(input, job.events, next);
        if (steps) {
          registry.push(job, { type: FANFIC_STEPS_ON_SERVER_EVENT });
          void fanficSteps.run(steps);
        }
        registry.finish(job, job.controller.signal.aborted ? "cancelled" : "done");
        if (next && job.status === "done") {
          try {
            startJob(next, false, callerContext);
            return;
          } catch (error) {
            console.error(`[runner] couldn't start the next chapter for chat ${chatId}:`, error);
          }
        }
        // A reply that finished with no screen following it: tell the phone (texting-first jobs notify themselves).
        const replyCharacter = savedReplyCharacterId(job);
        if (
          job.status === "done" &&
          !watched &&
          replyCharacter !== undefined &&
          !job.autonomous &&
          features.push &&
          features.push.count > 0 &&
          !someoneWatching()
        ) {
          try {
            if (isFanficJobInput(input)) {
              // A run that ends on a finished chapter ran out of planned ones; one cut off just has a new chapter.
              const allWritten = input.fanficBatch === true && fanficWriteSavedFinished(job.events);
              notify(chatId, await chatName(chatId), allWritten ? "all-chapters" : "chapter");
            } else {
              notify(chatId, await characterName(replyCharacter), "replied", sentMediaFromEvents(job.events));
            }
          } catch (notifyError) {
            console.warn(`[runner] couldn't send notification for chat ${chatId}:`, notifyError);
          }
        }
      } catch (error) {
        const cancelled = job.controller.signal.aborted;
        // A failed write a screen follows leaves its steps to that screen.
        const endSteps = cancelled
          ? fanficStepsAfterStoppedJob(input, job.events)
          : registry.followers(job) > 0
            ? null
            : fanficStepsAfterFailedJob(input);
        if (endSteps) {
          registry.push(job, { type: FANFIC_STEPS_ON_SERVER_EVENT });
          void fanficSteps.run(endSteps);
        }
        if (!cancelled) {
          // The code lets the screen offer the right fix (for example Open Connections for a provider failure).
          const rawCode = (error as { code?: unknown } | null)?.code;
          const detailsCode = (error as { details?: { code?: unknown } | null } | null)?.details?.code;
          const code = typeof rawCode === "string" && rawCode ? rawCode : detailsCode;
          registry.push(job, {
            type: "error",
            data: {
              message: error instanceof Error ? error.message : String(error),
              ...(typeof code === "string" && code ? { code } : {}),
            },
          });
          console.error(`[runner] job ${job.id} for chat ${chatId} failed:`, error);
        }
        registry.finish(job, cancelled ? "cancelled" : "error");
      }
    });
    return job;
  };

  const streamJob = async (res: http.ServerResponse, job: RunnerJob, from: number) => {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    const closed = new AbortController();
    // The response closes when the screen goes away (the request's own close fired once its body was read), so the
    // job stops counting it as a follower right then.
    res.on("close", () => closed.abort());
    const keepAlive = setInterval(() => res.write(": keep-alive\n\n"), 15_000);
    const write = (event: RunnerEvent) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    try {
      for await (const event of registry.follow(job, closed.signal, from)) write(event);
      if (!closed.signal.aborted) write({ type: "runner_end", data: { status: job.status } });
    } finally {
      clearInterval(keepAlive);
      res.end();
    }
  };

  if (features.textingFirst) {
    startAutonomousScheduler({
      startJob: (input) => startJob(input, true),
      runningForChat: (chatId) => registry.runningForChat(chatId),
      waitForJob: async (job) => (await registry.wait(job)) === "done" && savedReplyCharacterId(job) !== undefined,
      presence: presenceStatus,
      onTexted: async (chat, character, sent) => notify(chat.id, character.name, "texted", sent.media),
    });
  }

  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? "/", "http://runner");
        const path = url.pathname.replace(/\/+$/, "");
        if (req.method === "GET" && path === "/runner/health") {
          sendJson(res, 200, {
            ok: true,
            version: VERSION,
            running: registry.list().filter((j) => j.status === "running").length,
            push: features.push !== null,
            textingFirst: features.textingFirst,
          });
          return;
        }
        const callerContext = await authorize(req);
        if (req.method === "POST" && path === "/runner/presence") {
          const body = await readJson(req);
          const status = body.status === "active" || body.status === "dnd" ? body.status : "idle";
          presence.status = status;
          presence.reportedAt = Date.now();
          if (body.visible === true) presence.visibleAt = Date.now();
          sendJson(res, 200, { ok: true });
          return;
        }
        if (path.startsWith("/runner/push/")) {
          const push = features.push;
          if (!push) throw new HttpError(503, "Phone notifications aren't available on this server");
          if (req.method === "GET" && path === "/runner/push/public-key") {
            sendJson(res, 200, { publicKey: push.publicKey });
            return;
          }
          if (req.method === "POST" && path === "/runner/push/subscribe") {
            const body = await readJson(req);
            try {
              push.subscribe(body.subscription, typeof body.label === "string" ? body.label : "");
            } catch (error) {
              throw new HttpError(400, error instanceof Error ? error.message : "Invalid subscription");
            }
            sendJson(res, 200, { ok: true });
            return;
          }
          if (req.method === "POST" && path === "/runner/push/unsubscribe") {
            const body = await readJson(req);
            sendJson(res, 200, { ok: push.unsubscribe(typeof body.endpoint === "string" ? body.endpoint : "") });
            return;
          }
          if (req.method === "POST" && path === "/runner/push/test") {
            const body = await readJson(req);
            const payload = {
              title: "De-Koi notifications are on",
              body: "You'll get one when a character texts you while De-Koi is closed.",
              tag: "de-koi-test",
            };
            // With an endpoint, test just that device and say what happened to it; without one (older apps), all.
            if (typeof body.endpoint === "string" && body.endpoint) {
              sendJson(res, 200, { result: await push.notifyOne(body.endpoint, payload) });
            } else {
              sendJson(res, 200, await push.notifyAll(payload));
            }
            return;
          }
        }
        if (req.method === "POST" && path === "/runner/generate") {
          const body = await readJson(req);
          const input = body.input && typeof body.input === "object" ? (body.input as Record<string, unknown>) : null;
          if (!input) throw new HttpError(400, "Expected { input }");
          sendJson(res, 202, { jobId: startJob(input, false, callerContext).id });
          return;
        }
        if (req.method === "GET" && path === "/runner/jobs") {
          const chatId = url.searchParams.get("chatId")?.trim() || undefined;
          sendJson(res, 200, { jobs: registry.list(chatId).map(jobSummary) });
          return;
        }
        const match = path.match(/^\/runner\/jobs\/([A-Za-z0-9-]+)\/(stream|cancel)$/);
        if (req.method === "POST" && match) {
          const job = registry.get(match[1]!);
          if (!job) throw new HttpError(404, "No such reply (it may have finished a while ago)");
          if (match[2] === "cancel") {
            job.controller.abort();
            sendJson(res, 200, { status: job.status === "running" ? "cancelling" : job.status });
            return;
          }
          const body = await readJson(req);
          const from = typeof body.from === "number" && Number.isFinite(body.from) ? body.from : 0;
          await streamJob(res, job, from);
          return;
        }
        throw new HttpError(404, "Not found");
      } catch (error) {
        if (res.headersSent) {
          res.end();
          return;
        }
        if (error instanceof HttpError) {
          sendJson(res, error.status, { error: error.message, ...error.extra });
          return;
        }
        if (error instanceof SyntaxError) {
          sendJson(res, 400, { error: "Invalid JSON" });
          return;
        }
        console.error("[runner] request failed:", error);
        sendJson(res, 500, { error: error instanceof Error ? error.message : "Runner error" });
      }
    })();
  });
  // Finished jobs are freed on a schedule, not only when someone lists them (texting-first and "write all" jobs can
  // pile up with no tab open).
  server.on("close", registry.pruneEvery(PRUNE_INTERVAL_MS));
  return server;
}

export function startRunner(env: NodeJS.ProcessEnv = process.env): http.Server {
  const config = readConfig(env);
  let push: PushStore | null = null;
  try {
    push = PushStore.forEnv(env);
  } catch (error) {
    console.warn("[runner] phone notifications are off: can't keep the notification key file", error);
  }
  const textingFirst = env.DE_KOI_RUNNER_TEXTING_FIRST?.trim() !== "0";
  const server = createRunnerServer(config, new JobRegistry(), { push, textingFirst });
  const separator = config.addr.lastIndexOf(":");
  const host = config.addr.slice(0, separator) || "0.0.0.0";
  const port = Number(config.addr.slice(separator + 1));
  server.listen(port, host, () =>
    console.log(`[runner] listening on ${host}:${port}, runtime ${new URL(config.runtimeUrl).origin}`),
  );
  return server;
}
