import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunnerAccessRequest } from "./access";
import { RUNNER_CALLER_ADMIN_HEADER, runWithRunnerCallerContext } from "./caller-context";
import { JobRegistry } from "./jobs";
import { createRunnerServer } from "./server";

let server: http.Server | null = null;

afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

describe("following a job's stream", () => {
  it("stops counting a screen as following once its connection drops", async () => {
    const registry = new JobRegistry();
    const job = registry.create("job-1", "chat-1", { chatId: "chat-1" });
    server = createRunnerServer(
      { runtimeUrl: "http://127.0.0.1:1/", addr: "127.0.0.1:0", basicAuth: null },
      registry,
      undefined,
      async () => ({ allowed: true }),
    );
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    const request = http.request({
      host: "127.0.0.1",
      port,
      method: "POST",
      path: `/runner/jobs/${job.id}/stream`,
      headers: { "content-type": "application/json", "x-marinara-csrf": "1" },
    });
    request.on("error", () => {});
    const firstEvent = new Promise<void>((resolve) =>
      request.on("response", (res) => res.once("data", () => resolve())),
    );
    request.end("{}");
    registry.push(job, { type: "token", data: "Snow." });
    await firstEvent;
    expect(registry.followers(job)).toBe(1);

    // The phone sleeps or the tab closes mid-write: its connection goes away while the job keeps running.
    request.destroy();
    for (let tries = 0; tries < 50 && registry.followers(job) > 0; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    expect(registry.followers(job)).toBe(0);
    expect(job.status).toBe("running");
  });
});

async function listen(created: http.Server): Promise<number> {
  server = created;
  await new Promise<void>((resolve) => created.listen(0, "127.0.0.1", resolve));
  return (created.address() as AddressInfo).port;
}

async function get(port: number, path: string, headers: Record<string, string> = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, { headers });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

// Finding 7: the runner admits exactly the callers de-koi-server admits, and lists no prompts or attachments.
describe("who may use the runner", () => {
  const config = { runtimeUrl: "http://127.0.0.1:1/", addr: "127.0.0.1:0", basicAuth: null };

  it("asks de-koi-server about each request with the caller's address and access headers", async () => {
    const asked: RunnerAccessRequest[] = [];
    const port = await listen(
      createRunnerServer(config, new JobRegistry(), undefined, async (access) => {
        asked.push(access);
        return { allowed: false, status: 403, message: "Client IP is not allowed to access this runtime" };
      }),
    );

    const refused = await get(port, "/runner/jobs", {
      authorization: "Basic dXNlcjpwYXNz",
      "x-forwarded-for": "203.0.113.10",
      cookie: "session=secret",
    });

    expect(refused).toEqual({ status: 403, body: { error: "Client IP is not allowed to access this runtime" } });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.peer).toMatch(/127\.0\.0\.1$/);
    expect(asked[0]!.method).toBe("GET");
    expect(asked[0]!.headers).toEqual([
      ["authorization", "Basic dXNlcjpwYXNz"],
      ["x-forwarded-for", "203.0.113.10"],
    ]);
    // Health stays open (the app checks it before anything else) and needs no verdict.
    expect((await get(port, "/runner/health")).status).toBe(200);
    expect(asked).toHaveLength(1);
  });

  it("refuses everything but health when de-koi-server can't be reached", async () => {
    const port = await listen(createRunnerServer(config, new JobRegistry()));
    const refused = await get(port, "/runner/jobs");
    expect(refused.status).toBe(503);
    expect((await get(port, "/runner/health")).status).toBe(200);
  });

  it("lists jobs without their prompts or attachments", async () => {
    const registry = new JobRegistry();
    registry.create("job-1", "chat-1", {
      chatId: "chat-1",
      fanficKind: "revise",
      regenerateMessageId: "msg-1",
      replacesVersion: 2,
      parentChapter: 3,
      fanficBatch: true,
      notes: "Slower, please.",
      forCharacterId: "char-1",
      impersonate: false,
      userMessage: "a private prompt",
      attachments: [{ type: "image", data: "aGVsbG8=" }],
      messages: [{ role: "user", content: "private" }],
    });
    const port = await listen(createRunnerServer(config, registry, undefined, async () => ({ allowed: true })));

    const listed = await get(port, "/runner/jobs?chatId=chat-1");

    expect((listed.body.jobs as Array<{ input: unknown }>)[0]!.input).toEqual({
      fanficKind: "revise",
      regenerateMessageId: "msg-1",
      replacesVersion: 2,
      parentChapter: 3,
      fanficBatch: true,
      notes: "Slower, please.",
      forCharacterId: "char-1",
      impersonate: false,
    });
  });

  it("refuses local sidecar generation when the caller does not have Admin Access", async () => {
    const port = await listen(
      createRunnerServer(config, new JobRegistry(), undefined, async () => ({ allowed: true, isAdmin: false })),
    );

    const response = await fetch(`http://127.0.0.1:${port}/runner/generate`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-marinara-csrf": "1" },
      body: JSON.stringify({ input: { chatId: "chat-1", connectionId: "sidecar:local" } }),
    });

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: "Local AI sidecar requires Admin Access on this server.",
    });
  });

  it("propagates non-admin caller markers only to runtime-origin fetches", async () => {
    const seen: Array<{ url: string; nonAdmin: string | null; adminSecret: string | null }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const headers = new Headers(init?.headers);
        seen.push({
          url: String(input),
          nonAdmin: headers.get(RUNNER_CALLER_ADMIN_HEADER),
          adminSecret: headers.get("x-admin-secret"),
        });
        return new Response("{}", { status: 200 });
      }),
    );

    try {
      await runWithRunnerCallerContext(
        { runtimeOrigin: "http://127.0.0.1:8787", callerIsAdmin: false, adminSecret: null },
        async () => {
          await fetch("http://127.0.0.1:8787/api/llm/stream", {
            method: "POST",
            headers: { "x-admin-secret": "should-be-stripped" },
          });
          await fetch("https://example.com/other", { method: "GET" });
        },
      );
    } finally {
      vi.unstubAllGlobals();
    }

    expect(seen).toEqual([
      { url: "http://127.0.0.1:8787/api/llm/stream", nonAdmin: "0", adminSecret: null },
      { url: "https://example.com/other", nonAdmin: null, adminSecret: null },
    ]);
  });
});
