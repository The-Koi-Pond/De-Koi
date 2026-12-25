// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { generationRunnerApi } from "./generation-runner-api";
import { useUIStore } from "../stores/ui.store";

function sse(lines: string[]): Response {
  return new Response(lines.map((line) => `data: ${line}\n\n`).join(""), {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

describe("generationRunnerApi.follow", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    useUIStore.setState({ remoteRuntimeUrl: "" });
  });

  it("keeps following a reply after the server is briefly unreachable", async () => {
    vi.useFakeTimers();
    useUIStore.setState({ remoteRuntimeUrl: "http://runtime.test" });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(sse(['{"type":"token","data":"Hi"}', '{"type":"runner_end"}']));
    vi.stubGlobal("fetch", fetchMock);

    const events: unknown[] = [];
    const following = (async () => {
      for await (const event of generationRunnerApi.follow("job-1")) events.push(event);
    })();
    await vi.advanceTimersByTimeAsync(1_000);
    await following;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(events).toEqual([{ type: "token", data: "Hi" }]);
  });

  it("aborts immediately during retry backoff when signal is aborted", async () => {
    vi.useFakeTimers();
    useUIStore.setState({ remoteRuntimeUrl: "http://runtime.test" });
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    const followPromise = (async () => {
      for await (const _event of generationRunnerApi.follow("job-1", controller.signal)) {
        // wait for abort
      }
    })();

    await vi.advanceTimersByTimeAsync(10);
    controller.abort();

    await expect(followPromise).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("generationRunnerApi.start", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useUIStore.setState({ remoteRuntimeUrl: "" });
  });

  it("hands back the job already running for the chat when the runner answers 409", async () => {
    useUIStore.setState({ remoteRuntimeUrl: "http://runtime.test" });
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          Response.json({ error: "A reply is already running for this chat", jobId: "job-running" }, { status: 409 }),
        ),
    );

    await expect(generationRunnerApi.start({ chatId: "chat-1" })).resolves.toEqual({
      jobId: "job-running",
      alreadyRunning: true,
    });
  });

  it("returns a new job as not already running", async () => {
    useUIStore.setState({ remoteRuntimeUrl: "http://runtime.test" });
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ jobId: "job-new" })));

    await expect(generationRunnerApi.start({ chatId: "chat-1" })).resolves.toEqual({
      jobId: "job-new",
      alreadyRunning: false,
    });
  });
});

describe("generationRunnerAvailable", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    useUIStore.setState({ remoteRuntimeUrl: "" });
  });

  it("checks the runner again after it refuses a reply instead of trusting the cached health", async () => {
    useUIStore.setState({ remoteRuntimeUrl: "http://runtime.test" });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(new Response("Bad Gateway", { status: 502 }))
      .mockResolvedValueOnce(new Response("Bad Gateway", { status: 502 }));
    vi.stubGlobal("fetch", fetchMock);
    const api = await import("./generation-runner-api");

    await expect(api.generationRunnerAvailable()).resolves.toBe(true);
    await expect(api.generationRunnerApi.start({ chatId: "chat-1" })).rejects.toThrow();

    // The runner went away: the next reply should see that and run in the tab.
    await expect(api.generationRunnerAvailable()).resolves.toBe(false);
  });
});
